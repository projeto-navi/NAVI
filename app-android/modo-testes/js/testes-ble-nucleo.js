/* Navi — modo de testes BLE (só no APK interno): cálculo puro sobre a sessão gravada.
   Janelas de duração fixa, decisão da regra atual refeita sobre o bruto, linha de base experimental
   em modo sombra, resumos, confusão entre andares, transições e o pacote exportado (CSV + JSON).
   Nada aqui comanda a navegação nem estima um dado que não foi recebido ou informado.
   Funciona no navegador (window.NaviBleTestes) e no Node (require), para os testes e o script de análise. */
(function (raiz) {
  'use strict';
  const NB = raiz.NaviBeacons || (typeof require === 'function' ? require('../../../site-acessivel/js/beacons.js') : null);

  const ESQUEMA = 'navi-ble-testes/2';          // sessões novas: estado, lacunas e contagens seladas
  const ESQUEMAS_ACEITOS = ['navi-ble-testes/1', 'navi-ble-testes/2'];
  const ND = 'nao_disponivel';     // o Android, o plugin ou o hardware não expõem esse dado
  const NI = 'nao_informado';      // o operador não preencheu
  const SEM = 'sem_deteccao';      // nenhuma amostra no período: não há valor a calcular
  // Parâmetros da linha de base experimental: HIPÓTESES iniciais, não calibradas. Gravados na sessão.
  const LINHA_BASE_PADRAO = { janela_s: 5, margem_db: 5, persistencia_janelas: 2 };
  // Como a navegação usa hoje (js/beacons-app.js e js/beacons-ui.js): no máximo 1 leitura por beacon a cada 0,5 s.
  const CORTE_NAVEGACAO_MS = 500;

  /* ---------------- estatística ---------------- */
  /** Quantil com interpolação linear entre amostras ordenadas (tipo 7, o mesmo do R e da planilha). */
  function quantil(valores, p) {
    const v = valores.filter(x => typeof x === 'number' && isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const h = (v.length - 1) * p, i = Math.floor(h);
    return i + 1 < v.length ? v[i] + (h - i) * (v[i + 1] - v[i]) : v[i];
  }
  const mediana = v => quantil(v, 0.5);
  function desvioPadrao(v) {
    if (v.length < 2) return null;
    const m = v.reduce((s, x) => s + x, 0) / v.length;
    return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
  }

  /* ---------------- identidade e cadastro ---------------- */
  const texto = v => (v == null ? '' : String(v).trim());
  function identidade(b) {
    if (!b) return '';
    if ((b.formato || 'ibeacon') === 'ibeacon') return `ibeacon:${texto(b.uuid).toUpperCase()}:${b.major}:${b.minor}`;
    return `${b.formato}:${texto(b.chave)}`;
  }
  const temIdentidade = b => !!b && ((b.formato || 'ibeacon') === 'ibeacon'
    ? /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(texto(b.uuid)) && Number.isInteger(b.major) && Number.isInteger(b.minor)
    : !!texto(b.chave));
  /** Só os beacons com identidade completa entram na sessão (dá para testar com um beacon só). */
  const cadastrados = beacons => (beacons || []).filter(temIdentidade);
  function validarCadastro(beacons) {
    const erros = [], avisos = [];
    const por = id => (beacons || []).find(b => b && b.id === id);
    const ok = cadastrados(beacons);
    if (!ok.length) erros.push('Cadastre pelo menos um beacon: ligue só ele, toque em "Procurar beacons" e escolha "Usar como A".');
    for (const id of ['A', 'B']) {
      const b = por(id);
      if (!temIdentidade(b)) { if (ok.length) avisos.push(`Beacon ${id} sem identidade: a sessão vai coletar só o ${ok.map(x => x.id).join(' e ')}.`); continue; }
      if (!texto(b.andar)) avisos.push(`Beacon ${id}: andar onde está instalado não informado (a análise de andares fica sem esse beacon).`);
    }
    const a = por('A'), b = por('B');
    if (temIdentidade(a) && temIdentidade(b) && identidade(a) === identidade(b)) erros.push('A e B têm a mesma identidade (UUID, major e minor). Não dá para distingui-los: a rodada fica bloqueada até reconfigurar uma unidade.');
    return { erros, avisos };
  }

  /* ---------------- análise ---------------- */
  function pausasDe(eventos) {
    const out = [];
    let ini = null;
    for (const e of [...(eventos || [])].sort((x, y) => x.mono_ms - y.mono_ms)) {
      if (e.tipo === 'scan_pausado' && ini === null) ini = e.mono_ms;
      if (e.tipo === 'scan_retomado' && ini !== null) { out.push([ini, e.mono_ms]); ini = null; }
    }
    if (ini !== null) out.push([ini, Infinity]);
    return out;
  }
  const temDuracao = p => p.tipo !== 'chegada';

  /**
   * @param {object} dados sessão gravada (esquema navi-ble-testes/1)
   * @param {{janela_s?: number, margem_db?: number, persistencia_janelas?: number}} [op]
   */
  function analisar(dados, op = {}) {
    const lb = { ...LINHA_BASE_PADRAO, ...((dados.sessao && dados.sessao.linha_base) || {}), ...op };
    if (dados.sessao && dados.sessao.janela_s && op.janela_s == null) lb.janela_s = dados.sessao.janela_s;
    const W = lb.janela_s * 1000;
    const beacons = (dados.beacons || []).filter(b => b && b.id);
    const ids = beacons.map(b => b.id);
    const andarDe = id => { const b = beacons.find(x => x.id === id); return b ? texto(b.andar) : ''; };
    const amostras = [...(dados.amostras || [])].sort((x, y) => x.mono_ms - y.mono_ms || x.seq - y.seq);
    const pausas = pausasDe(dados.eventos);
    const ultimaAmostra = amostras.length ? amostras[amostras.length - 1].mono_ms : 0;
    const pontos = (dados.pontos || []).map(p => ({ ...p, _fim: p.fim_mono_ms != null ? p.fim_mono_ms : Math.max(p.inicio_mono_ms, ultimaAmostra) }));
    const entre = (a, b) => amostras.filter(x => x.mono_ms >= a && x.mono_ms < b);

    // 1. janelas de duração fixa, a partir do início de cada ponto (inclui as vazias)
    const janelas = [];
    for (const p of pontos.filter(temDuracao)) {
      for (let k = 0; ; k++) {
        const ini = p.inicio_mono_ms + k * W, fim = Math.min(ini + W, p._fim);
        if (fim <= ini) break;
        const dentro = entre(ini, fim);
        const j = {
          id_janela: `${p.id}-J${k + 1}`, id_ponto: p.id, id_rodada: p.id_rodada, tipo: p.tipo, cenario: p.cenario, rotulo: p.rotulo,
          inicio_mono_ms: ini, fim_mono_ms: fim, inicio_rel_s: (k * W) / 1000, duracao_s: (fim - ini) / 1000, parcial: fim - ini < W,
          situacao: pausas.some(([a, b]) => a < fim && b > ini) ? 'scan_pausado' : 'valida',
          andar_real: texto(p.andar_real), ponto_finalizado: p.fim_mono_ms != null
        };
        for (const id of ids) {
          const r = dentro.filter(x => x.id_beacon === id).map(x => x.rssi_dbm);
          j['n_' + id] = r.length;
          j['mediana_' + id] = r.length ? mediana(r) : SEM;
        }
        j.ouvidos = ids.filter(id => j['n_' + id] > 0);
        janelas.push(j);
      }
    }
    const cronologia = [...janelas].sort((x, y) => x.fim_mono_ms - y.fim_mono_ms);

    // 2. regra atual ("perto de") refeita sobre o bruto, com o mesmo corte de 0,5 s da navegação
    const detalhe = new Map();
    const a0 = beacons.find(b => b.id === 'A') || beacons[0];
    let tAgora = 0;
    const rastreador = NB && a0 ? NB.criarRastreador({
      uuid: a0.uuid, raioPadrao: 2, agora: () => tAgora,
      lista: beacons.filter(b => texto(b.uuid).toUpperCase() === texto(a0.uuid).toUpperCase()).map(b => ({ major: b.major, minor: b.minor, lugar: b.id }))
    }) : null;
    const ultimaUsada = new Map();
    let ia = 0;
    const consumirAte = t => {
      for (; ia < amostras.length && amostras[ia].mono_ms < t; ia++) {
        const s = amostras[ia], b = beacons.find(x => x.id === s.id_beacon);
        const antes = ultimaUsada.get(s.id_beacon);
        const usada = !!(rastreador && b && (antes === undefined || s.mono_ms - antes >= CORTE_NAVEGACAO_MS));
        const d = { usada_pela_regra_atual: usada ? 'sim' : 'nao', rssi_filtrado: null, distancia: null };
        if (usada) {
          ultimaUsada.set(s.id_beacon, s.mono_ms);
          tAgora = s.mono_ms;
          rastreador.registrar({ uuid: b.uuid, major: b.major, minor: b.minor, rssi: s.rssi_dbm, potencia: s.potencia_1m_anunciada_dbm });
          const e = rastreador.todos().find(x => x.major === b.major && x.minor === b.minor && x.uuid === texto(b.uuid).toUpperCase());
          if (e) {
            const p = typeof s.potencia_1m_anunciada_dbm === 'number' && s.potencia_1m_anunciada_dbm < 0 && s.potencia_1m_anunciada_dbm > -128 ? s.potencia_1m_anunciada_dbm : NB.POTENCIA_PADRAO;
            d.distancia = e.distancia;
            d.rssi_filtrado = p - 25 * Math.log10(e.distancia); // inverso exato da conversão de js/beacons.js (expoente 2,5)
          }
        }
        detalhe.set(s, d);
      }
    };

    // 3. linha de base experimental em modo sombra (maior mediana na janela móvel, margem e persistência)
    let candidato = null, sequencia = 0, confirmado = null;
    for (const j of cronologia) {
      consumirAte(j.fim_mono_ms);
      tAgora = j.fim_mono_ms;
      const dec = rastreador ? rastreador.atual() : null;
      j.regra_atual_beacon = dec ? dec.lugar : 'sem_decisao';
      j.regra_atual_andar = dec ? (andarDe(dec.lugar) || NI) : 'sem_decisao';
      j.regra_atual_distancia_estimada_m = dec ? dec.distancia : null;

      const movel = entre(j.fim_mono_ms - W, j.fim_mono_ms);
      const meds = ids.map(id => ({ id, andar: andarDe(id), med: mediana(movel.filter(x => x.id_beacon === id).map(x => x.rssi_dbm)) }))
        .filter(x => x.med !== null).sort((x, y) => y.med - x.med);
      let proposta, margem = null;
      if (!meds.length) proposta = 'sem_sinal';
      else if (!meds[0].andar) proposta = 'indefinido';
      else {
        const outro = meds.find(x => x.andar !== meds[0].andar);
        margem = outro ? meds[0].med - outro.med : null;
        proposta = outro && margem < lb.margem_db ? 'indefinido' : meds[0].andar;
      }
      j.sombra_candidato = meds.length ? meds[0].id : 'nenhum';
      j.sombra_margem_db = margem;
      j.sombra_proposta = proposta;
      if (proposta !== 'sem_sinal' && proposta !== 'indefinido') {
        if (proposta === candidato) sequencia++; else { candidato = proposta; sequencia = 1; }
        if (sequencia >= lb.persistencia_janelas) confirmado = proposta;
      } else { candidato = null; sequencia = 0; }
      j.sombra_andar_confirmado = confirmado || 'nenhum';
      j.sombra_decisao = proposta === 'sem_sinal' ? 'sem_sinal' : (proposta !== 'indefinido' && proposta === confirmado ? confirmado : 'indefinido');
    }
    consumirAte(Infinity);

    const amostrasDet = amostras.map(s => {
      const d = detalhe.get(s) || { usada_pela_regra_atual: 'nao', rssi_filtrado: null, distancia: null };
      return { ...s, usada_pela_regra_atual: d.usada_pela_regra_atual, rssi_filtrado_regra_atual_dbm: d.rssi_filtrado, distancia_estimada_regra_atual_m: d.distancia };
    });

    // 4. resumo por ponto e beacon
    const resumoPontos = [];
    for (const p of pontos.filter(temDuracao)) {
      const dur = (p._fim - p.inicio_mono_ms) / 1000;
      for (const id of ids) {
        const s = entre(p.inicio_mono_ms, p._fim).filter(x => x.id_beacon === id);
        const r = s.map(x => x.rssi_dbm);
        const tempos = [p.inicio_mono_ms, ...s.map(x => x.mono_ms), p._fim];
        let gap = 0;
        for (let i = 1; i < tempos.length; i++) gap = Math.max(gap, tempos[i] - tempos[i - 1]);
        const js = janelas.filter(j => j.id_ponto === p.id && !j.parcial && j.situacao === 'valida');
        const ligados = texto(p.beacons_ligados);
        const q1 = quantil(r, 0.25), q3 = quantil(r, 0.75);
        resumoPontos.push({
          id_ponto: p.id, id_rodada: p.id_rodada, tipo: p.tipo, cenario: p.cenario, rotulo: p.rotulo, id_beacon: id,
          n_amostras: r.length, duracao_s: dur, amostras_por_s: dur > 0 ? r.length / dur : null,
          rssi_mediana_dbm: r.length ? mediana(r) : SEM, rssi_p10_dbm: r.length ? quantil(r, 0.1) : SEM,
          rssi_p90_dbm: r.length ? quantil(r, 0.9) : SEM, rssi_iqr_db: r.length ? q3 - q1 : SEM,
          tempo_ate_primeira_deteccao_s: r.length ? (s[0].mono_ms - p.inicio_mono_ms) / 1000 : SEM,
          maior_intervalo_sem_anuncio_s: gap / 1000,
          janelas_inteiras: js.length, janelas_com_deteccao: js.filter(j => j['n_' + id] > 0).length,
          pct_janelas_com_deteccao: js.length ? 100 * js.filter(j => j['n_' + id] > 0).length / js.length : null,
          beacons_ligados: ligados || NI,
          deteccao_com_beacon_desligado: ligados && ligados !== NI && !ligados.split(/[^A-Z]+/i).includes(id) && r.length ? 'sim' : (ligados ? 'nao' : NI),
          andar_real: texto(p.andar_real) || NI, andar_beacon: andarDe(id) || NI,
          dist_horizontal_m: num(p, id, 'h'), dist_vertical_m: num(p, id, 'v'), dist_direta_m: num(p, id, 'd'),
          obstaculo: texto(p.obstaculo) || NI, ponto_finalizado: p.fim_mono_ms != null ? 'sim' : 'nao'
        });
      }
    }

    // 5. resumo por cenário (rótulo e beacon), com a variação entre rodadas
    const grupos = new Map();
    for (const r of resumoPontos) {
      const k = [r.cenario, r.rotulo, r.id_beacon].join('\u0001');
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(r);
    }
    const resumoCenarios = [...grupos.values()].map(rs => {
      const meds = rs.map(r => r.rssi_mediana_dbm).filter(x => typeof x === 'number');
      const inteiras = rs.reduce((s, r) => s + r.janelas_inteiras, 0), com = rs.reduce((s, r) => s + r.janelas_com_deteccao, 0);
      return {
        cenario: rs[0].cenario, rotulo: rs[0].rotulo, id_beacon: rs[0].id_beacon,
        pontos: rs.length, rodadas: new Set(rs.map(r => r.id_rodada)).size, n_amostras: rs.reduce((s, r) => s + r.n_amostras, 0),
        pontos_com_deteccao: meds.length,
        mediana_das_medianas_dbm: meds.length ? mediana(meds) : SEM,
        menor_mediana_dbm: meds.length ? Math.min(...meds) : SEM, maior_mediana_dbm: meds.length ? Math.max(...meds) : SEM,
        desvio_entre_pontos_db: meds.length >= 2 ? desvioPadrao(meds) : (meds.length ? 'amostra_insuficiente' : SEM),
        janelas_inteiras: inteiras, janelas_com_deteccao: com, pct_janelas_com_deteccao: inteiras ? 100 * com / inteiras : null
      };
    });

    // 6. confusão entre andares (janelas inteiras e válidas, com andar real informado; vazias contam)
    const confusao = [];
    for (const regra of ['atual', 'sombra']) {
      const g = new Map();
      for (const j of janelas) {
        if (j.parcial || j.situacao !== 'valida' || !j.andar_real || j.tipo === 'transicao') continue;
        const k = j.cenario + '\u0001' + j.andar_real;
        if (!g.has(k)) g.set(k, []);
        g.get(k).push(j);
      }
      for (const js of g.values()) {
        const c = { regra, cenario: js[0].cenario, andar_real: js[0].andar_real, janelas_validas: js.length, acerto: 0, andar_errado: 0, indefinido: 0, sem_sinal: 0, ambos: 0, outroMaisForte: 0, soOutro: 0 };
        for (const j of js) {
          const vazia = j.ouvidos.length === 0;
          let d = regra === 'sombra' ? j.sombra_decisao : (vazia ? 'sem_sinal' : (j.regra_atual_beacon === 'sem_decisao' ? 'indefinido' : j.regra_atual_andar));
          if (d === 'sem_sinal') c.sem_sinal++;
          else if (d === 'indefinido' || d === NI) c.indefinido++;
          else if (d === j.andar_real) c.acerto++;
          else c.andar_errado++;
          const mesmo = j.ouvidos.filter(id => andarDe(id) === j.andar_real), outro = j.ouvidos.filter(id => andarDe(id) && andarDe(id) !== j.andar_real);
          if (mesmo.length && outro.length) {
            c.ambos++;
            if (Math.max(...outro.map(id => j['mediana_' + id])) > Math.max(...mesmo.map(id => j['mediana_' + id]))) c.outroMaisForte++;
          } else if (outro.length) c.soOutro++;
        }
        const pct = n => 100 * n / c.janelas_validas;
        confusao.push({
          regra: c.regra, cenario: c.cenario, andar_real: c.andar_real, janelas_validas: c.janelas_validas,
          acerto: c.acerto, andar_errado: c.andar_errado, indefinido: c.indefinido, sem_sinal: c.sem_sinal,
          pct_acerto: pct(c.acerto), pct_andar_errado: pct(c.andar_errado), pct_indefinido: pct(c.indefinido), pct_sem_sinal: pct(c.sem_sinal),
          pct_ambos_audiveis: pct(c.ambos), pct_outro_andar_mais_forte_quando_ambos: c.ambos ? 100 * c.outroMaisForte / c.ambos : null,
          pct_so_outro_andar_audivel: pct(c.soOutro)
        });
      }
    }

    // 7. travessias entre andares, com a chegada marcada à mão
    const transicoes = [];
    for (const t of pontos.filter(p => p.tipo === 'transicao')) {
      const chegada = pontos.find(p => p.tipo === 'chegada' && p.inicio_mono_ms >= t.inicio_mono_ms && p.inicio_mono_ms <= t._fim);
      const js = janelas.filter(j => j.id_ponto === t.id).sort((x, y) => x.fim_mono_ms - y.fim_mono_ms);
      const destino = texto(t.andar_destino) || (chegada ? texto(chegada.andar_real) : '');
      for (const regra of ['atual', 'sombra']) {
        const dec = j => (regra === 'sombra' ? j.sombra_decisao : j.regra_atual_andar);
        let trocas = 0;
        for (let i = 1; i < js.length; i++) if (dec(js[i]) !== dec(js[i - 1])) trocas++;
        const base = { regra, id_transicao: t.id, id_rodada: t.id_rodada, rotulo: t.rotulo, andar_origem: texto(t.andar_origem) || NI, andar_destino: destino || NI, janelas: js.length, trocas_de_decisao: trocas };
        if (!chegada || !destino) { transicoes.push({ ...base, chegada_marcada: chegada ? 'sim' : 'nao', janelas_com_destino_antes_da_chegada: SEM, tempo_ate_confirmar_destino_s: SEM, confirmou_destino: SEM }); continue; }
        const tc = chegada.inicio_mono_ms;
        const antes = js.filter(j => j.fim_mono_ms <= tc && dec(j) === destino).length;
        const depois = js.find(j => j.fim_mono_ms > tc && dec(j) === destino);
        transicoes.push({ ...base, chegada_marcada: 'sim', chegada_rel_s: (tc - t.inicio_mono_ms) / 1000,
          janelas_com_destino_antes_da_chegada: antes,
          tempo_ate_confirmar_destino_s: depois ? (depois.fim_mono_ms - tc) / 1000 : SEM,
          confirmou_destino: depois ? 'sim' : 'nao' });
      }
    }

    return { parametros: { ...lb, corte_regra_atual_ms: CORTE_NAVEGACAO_MS }, janelas, amostras: amostrasDet, resumoPontos, resumoCenarios, confusao, transicoes };
  }
  function num(p, id, eixo) {
    const d = p.distancias && p.distancias[id];
    const v = d ? d[eixo] : null;
    return typeof v === 'number' && isFinite(v) ? v : NI;
  }

  /* ---------------- exportação ---------------- */
  const iso = ms => (typeof ms === 'number' && isFinite(ms) ? new Date(ms).toISOString() : NI);
  function celula(v, vazio = NI) {
    if (v === null || v === undefined || v === '') return vazio;
    if (typeof v === 'boolean') return v ? 'sim' : 'nao';
    if (typeof v === 'number') return isFinite(v) ? String(Math.round(v * 1000) / 1000) : vazio;
    if (Array.isArray(v)) return v.length ? v.join(';') : 'nenhum';
    const s = String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csv(colunas, linhas) {
    const cab = colunas.map(c => c[0]).join(',');
    return [cab, ...linhas.map(l => colunas.map(([, f, vazio]) => celula(f(l), vazio)).join(','))].join('\n') + '\n';
  }
  const campo = (nome, vazio) => [nome, l => l[nome], vazio];

  function arquivosCSV(dados, an) {
    const S = dados.sessao || {}, idS = S.id;
    const ids = (dados.beacons || []).map(b => b.id);
    const comSessao = cols => [['id_sessao', () => idS], ...cols];
    const pontos = csv(comSessao([
      campo('id_ponto'), campo('id_rodada'), campo('tipo'), campo('cenario'), campo('rotulo'),
      ['inicio_utc', p => iso(p.inicio_utc_ms)], campo('inicio_mono_ms'), ['fim_utc', p => iso(p.fim_utc_ms)], campo('fim_mono_ms'),
      campo('duracao_planejada_s'), ['duracao_real_s', p => (p.fim_mono_ms != null ? (p.fim_mono_ms - p.inicio_mono_ms) / 1000 : 'ponto_nao_finalizado')],
      campo('beacons_ligados'), campo('andar_real'), campo('andar_origem'), campo('andar_destino'),
      ...ids.flatMap(id => [['dist_horizontal_' + id.toLowerCase() + '_m', p => num(p, id, 'h')], ['dist_vertical_' + id.toLowerCase() + '_m', p => num(p, id, 'v')], ['dist_direta_' + id.toLowerCase() + '_m', p => num(p, id, 'd')]]),
      campo('altura_celular_m'), campo('obstaculo'), campo('material'), campo('espessura_cm'), campo('orientacao_celular'),
      campo('posicao_celular'), campo('movimento'), campo('observacoes'), ['interrompido_app_fechou', p => p.interrompido === 'sim'], ['ficticio', () => !!S.ficticio]
    ]), dados.pontos || []);
    const amostras = csv(comSessao([
      campo('seq'), campo('id_rodada'), ['id_ponto', s => s.id_ponto || 'fora_de_ponto'], campo('id_beacon'),
      ['utc', s => iso(s.utc_ms)], campo('mono_ms'), ['segmento', s => s.segmento || 1], campo('rssi_dbm'),
      campo('potencia_1m_anunciada_dbm', ND), campo('tx_power_level_dbm', ND), ['formato', s => s.formato || 'ibeacon'],
      ['anuncio_legado_ou_estendido', () => ND], ['conectavel', () => ND], ['phy', () => ND], ['horario_do_radio', () => ND],
      campo('usada_pela_regra_atual'), campo('rssi_filtrado_regra_atual_dbm', 'nao_usada'), campo('distancia_estimada_regra_atual_m', 'nao_usada')
    ]), an.amostras);
    const janelas = csv(comSessao([
      campo('id_janela'), campo('id_ponto'), campo('id_rodada'), campo('tipo'), campo('cenario'), campo('rotulo'),
      campo('inicio_mono_ms'), campo('fim_mono_ms'), campo('inicio_rel_s'), campo('duracao_s'), campo('parcial'), campo('situacao'), campo('andar_real'),
      ...ids.flatMap(id => [['n_' + id.toLowerCase(), j => j['n_' + id]], ['mediana_' + id.toLowerCase() + '_dbm', j => j['mediana_' + id]]]),
      campo('ouvidos'), campo('regra_atual_beacon'), campo('regra_atual_andar'), campo('regra_atual_distancia_estimada_m', 'sem_decisao'),
      campo('sombra_candidato'), campo('sombra_margem_db', 'sem_comparacao'), campo('sombra_proposta'), campo('sombra_andar_confirmado'), campo('sombra_decisao')
    ]), an.janelas);
    const eventos = csv(comSessao([campo('seq'), campo('tipo'), ['utc', e => iso(e.utc_ms)], campo('mono_ms'), campo('detalhe', '')]), dados.eventos || []);
    const beacons = csv(comSessao([
      campo('id'), campo('formato'), ['identidade', b => identidade(b)], campo('uuid'), campo('major'), campo('minor'),
      campo('potencia_1m_anunciada_dbm', ND), campo('tx_power_level_dbm', ND), campo('andar'), campo('posicao'), campo('altura_m'),
      campo('modelo'), campo('potencia_configurada'), campo('intervalo_anuncio_ms'), campo('bateria'), campo('observacoes')
    ]), dados.beacons || []);
    const rodadas = csv(comSessao([campo('id'), ['inicio_utc', r => iso(r.inicio_utc_ms)], campo('inicio_mono_ms'), campo('observacoes')]), dados.rodadas || []);
    const chaves = linhas => (linhas.length ? Object.keys(linhas[0]).map(k => campo(k)) : []);
    const resumoPontos = csv(comSessao(chaves(an.resumoPontos)), an.resumoPontos);
    const resumoCenarios = csv(comSessao(chaves(an.resumoCenarios)), an.resumoCenarios);
    const confusao = csv(comSessao(chaves(an.confusao).length ? chaves(an.confusao) : [campo('regra')]), an.confusao);
    const transicoes = csv(comSessao(chaves(an.transicoes).length ? chaves(an.transicoes) : [campo('regra')]), an.transicoes);
    return {
      'pontos.csv': pontos, 'amostras.csv': amostras, 'janelas.csv': janelas, 'eventos.csv': eventos, 'beacons.csv': beacons,
      'rodadas.csv': rodadas, 'resumo_pontos.csv': resumoPontos, 'resumo_cenarios.csv': resumoCenarios,
      'confusao_andares.csv': confusao, 'transicoes.csv': transicoes
    };
  }

  function leiaMe(dados, an) {
    const S = dados.sessao || {};
    return [
      S.ficticio ? '*** DADOS FICTÍCIOS, gerados para testar o código. Não são medições. ***\n' : '',
      'Navi — pacote do modo de testes BLE (APK interno)',
      `Sessão: ${S.id}  |  esquema: ${ESQUEMA}  |  criada (UTC): ${iso(S.criada_utc_ms)}  |  finalizada (UTC): ${iso(S.finalizada_utc_ms)}`,
      `Ambiente: ${S.ambiente || NI}`,
      '',
      'Arquivos (UTF-8, separador vírgula, decimal com ponto; os IDs ligam um arquivo ao outro):',
      '  dados.json            sessão completa e bruta; é o que o app reabre na revisão',
      '  sessao.json           metadados: aparelho, app, configuração do scan, parâmetros',
      '  beacons.csv           cadastro de A e B (identidade, andar, montagem, configuração conhecida)',
      '  rodadas.csv           rodadas e mudanças anotadas (montagem, bateria)',
      '  pontos.csv            pontos, transições e chegadas, com a verdade de campo informada',
      '  amostras.csv          cada anúncio recebido de A ou B, antes de qualquer filtro do app',
      '  janelas.csv           janelas de duração fixa por ponto, com quem foi ouvido e as decisões',
      '  eventos.csv           início e fim, pausas do scan, erros, exportações',
      '  resumo_pontos.csv     por ponto e beacon: mediana, P10/P90, IIQ, amostras/s, 1ª detecção, maior intervalo, % de janelas',
      '  resumo_cenarios.csv   por cenário, rótulo e beacon: variação entre pontos e rodadas',
      '  confusao_andares.csv  por andar real: acerto, andar errado, indefinido, sem sinal',
      '  transicoes.csv        travessias: decisões antes da chegada marcada, tempo até confirmar',
      '',
      'Unidades: RSSI em dBm; diferenças em dB; distâncias e alturas em metros (m); espessura em cm;',
      'mono_ms = milissegundos desde o início da sessão (relógio monotônico); utc = horário UTC (ISO 8601).',
      `Janela de análise: ${an.parametros.janela_s} s, contadas a partir do início de cada ponto. A última de cada ponto pode`,
      'ser parcial (parcial=sim) e fica fora das porcentagens. Janelas vazias contam. Janelas que cruzam uma pausa do',
      'scan ficam com situacao=scan_pausado e fora das porcentagens.',
      'Percentis: interpolação linear entre amostras ordenadas (tipo 7). IIQ = P75 − P25.',
      '"% de janelas com detecção" NÃO é perda de pacotes: não se sabe quantos anúncios os beacons enviaram.',
      '',
      'Três potências diferentes, que não se confundem:',
      '  rssi_dbm                    força do sinal RECEBIDA pelo celular',
      '  potencia_1m_anunciada_dbm   RSSI de referência a 1 m gravado de fábrica dentro do pacote iBeacon',
      '  tx_power_level_dbm          campo Tx Power Level do anúncio (o Android informa 127 quando não vem; aqui: nao_disponivel)',
      '  potencia_configurada        (beacons.csv) potência de transmissão configurada no beacon, se o operador informou',
      '',
      'Decisões em janelas.csv:',
      `  regra_atual_*   regra "perto de" do app (js/beacons.js), refeita sobre o bruto com o mesmo corte de ${CORTE_NAVEGACAO_MS} ms`,
      '                  por beacon da navegação, avaliada no fim de cada janela. Não existe regra de andar no app; o andar',
      '                  vem do andar onde o beacon escolhido foi instalado. A regra aceita um UUID por local: se A e B',
      '                  tiverem UUIDs diferentes, ela considera só os beacons com o UUID de A.',
      `  sombra_*        linha de base EXPERIMENTAL, em modo sombra (não comanda nada): maior mediana de RSSI na janela`,
      `                  móvel de ${an.parametros.janela_s} s; empate abaixo de ${an.parametros.margem_db} dB entre andares = indefinido; o andar só é confirmado`,
      `                  depois de ${an.parametros.persistencia_janelas} janelas seguidas. Parâmetros são hipóteses, não calibrados.`,
      '',
      `Valores especiais: ${ND} = o Android, o plugin ou o hardware não expõem; ${NI} = o operador não preencheu;`,
      `${SEM} = nenhuma amostra no período (não há valor a calcular); sem_decisao / sem_sinal / indefinido = ver acima.`,
      '',
      'Limitações desta versão: o horário de cada amostra é o de chegada ao app (o Android não repassa o horário do rádio',
      'por este plugin); só anúncios iBeacon são registrados; anúncio conectável, legado/estendido e PHY não são expostos;',
      'o endereço do rádio (MAC) não é gravado. Com o app em segundo plano ou a tela apagada, o scan pausa (ver eventos.csv).',
      ''
    ].join('\n');
  }

  /** Arquivos do pacote: [{nome, dados (texto)}]. */
  function pacote(dados, op = {}) {
    const an = analisar(dados, op);
    const S = dados.sessao || {};
    const meta = { esquema: ESQUEMA, sessao: S, beacons: dados.beacons, parametros_analise: an.parametros, gerado_utc: new Date().toISOString() };
    const arq = arquivosCSV(dados, an);
    return [
      { nome: 'LEIA-ME.txt', dados: leiaMe(dados, an) },
      { nome: 'sessao.json', dados: JSON.stringify(meta, null, 2) },
      { nome: 'dados.json', dados: JSON.stringify(dados) },
      ...Object.keys(arq).map(n => ({ nome: n, dados: arq[n] }))
    ];
  }

  /** Reabre um pacote do formato 1 (legado, sem manifesto): [{nome, texto}] → dados. Só para revisar. */
  function lerPacote(arquivos) {
    const a = (arquivos || []).find(x => x.nome === 'dados.json');
    if (!a) throw new Error('O pacote não tem dados.json: não é um pacote do modo de testes.');
    let d;
    try { d = JSON.parse(a.texto); } catch (e) { throw new Error('dados.json ilegível.'); }
    if (!d || !ESQUEMAS_ACEITOS.includes(d.esquema)) throw new Error('Este arquivo não é um pacote do modo de testes BLE (esquema diferente).');
    for (const k of ['sessao', 'beacons', 'pontos', 'amostras', 'eventos']) if (!d[k]) throw new Error(`dados.json sem "${k}".`);
    return d;
  }

  const api = { ESQUEMA, ESQUEMAS_ACEITOS, ND, NI, SEM, LINHA_BASE_PADRAO, CORTE_NAVEGACAO_MS, quantil, mediana, desvioPadrao, identidade, validarCadastro, cadastrados, analisar, arquivosCSV, pacote, lerPacote, celula };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NaviBleTestes = api;
})(typeof window !== 'undefined' ? window : globalThis);
