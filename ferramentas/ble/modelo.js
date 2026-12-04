// Navi — análise fora do app dos pacotes do modo de testes BLE (fases 2 e 3). Lógica pura, sem dependências.
// Mantém separados: MEDIDO (vem das amostras), AJUSTADO (parâmetros estimados a partir do medido) e HIPÓTESE
// (extrapolação sem medição). Nunca troca ausência de sinal por RSSI zero e devolve "amostra_insuficiente"
// em vez de uma precisão aparente.
'use strict';
const path = require('node:path');
const T = require(path.join(__dirname, '../../app-android/modo-testes/js/testes-ble-nucleo.js'));

const INSUF = 'amostra_insuficiente';
const num = v => (typeof v === 'number' && isFinite(v) ? v : null);

/** Distância 3D ao beacon: a direta medida, se houver; senão √(horizontal² + vertical²). */
function distancia3d(ponto, idBeacon) {
  const d = (ponto.distancias || {})[idBeacon] || {};
  if (num(d.d) !== null) return { m: d.d, origem: 'direta medida' };
  if (num(d.h) !== null) return { m: Math.hypot(d.h, num(d.v) || 0), origem: num(d.v) !== null ? 'horizontal e vertical medidas' : 'horizontal medida (vertical não informada: tratada como 0)' };
  return null;
}

/** Linhas por ponto × beacon (unidade de análise: o ponto inteiro, nunca a amostra solta). */
function linhasPorPonto(pacotes) {
  const out = [];
  for (const d of pacotes) {
    const an = T.analisar(d);
    for (const r of an.resumoPontos) {
      const p = d.pontos.find(x => x.id === r.id_ponto);
      const dist = distancia3d(p, r.id_beacon);
      out.push({
        sessao: d.sessao.id, ficticio: !!d.sessao.ficticio, ambiente: d.sessao.ambiente || T.NI,
        aparelho: [d.sessao.aparelho && d.sessao.aparelho.fabricante, d.sessao.aparelho && d.sessao.aparelho.modelo].filter(Boolean).join(' ') || T.NI,
        rodada: r.id_rodada, ponto: r.id_ponto, cenario: r.cenario, rotulo: r.rotulo, beacon: r.id_beacon,
        ligado: !p.beacons_ligados || p.beacons_ligados === T.NI || String(p.beacons_ligados).split(';').includes(r.id_beacon),
        obstaculo: p.obstaculo || 'nenhum', material: p.material || null, movimento: p.movimento || null, posicao_celular: p.posicao_celular || null,
        distancia_m: dist ? dist.m : null, distancia_origem: dist ? dist.origem : 'sem distância medida',
        altura_celular_m: num(p.altura_celular_m),
        n: r.n_amostras, mediana: num(r.rssi_mediana_dbm), pct_janelas: num(r.pct_janelas_com_deteccao)
      });
    }
  }
  return out;
}

/** Mínimos quadrados de RSSI = A + n·x, com x = −10·log10(d / 1 m). */
function ajustarLinha(pontos) {
  const ok = pontos.filter(p => p.mediana !== null && p.distancia_m > 0);
  const distintas = new Set(ok.map(p => Math.round(p.distancia_m * 100))).size;
  if (ok.length < 3 || distintas < 3) return { status: INSUF, pontos: ok.length, distancias_distintas: distintas };
  const xs = ok.map(p => -10 * Math.log10(p.distancia_m)), ys = ok.map(p => p.mediana);
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length, my = ys.reduce((s, y) => s + y, 0) / ys.length;
  const sxx = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
  if (sxx === 0) return { status: INSUF, pontos: ok.length, distancias_distintas: distintas };
  const n = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / sxx;
  const A = my - n * mx;
  const res = ys.map((y, i) => y - (A + n * xs[i]));
  const sigma = ok.length > 2 ? Math.sqrt(res.reduce((s, r) => s + r * r, 0) / (ok.length - 2)) : null;
  return { status: 'ok', A_ref_1m_dbm: A, n, desvio_residual_db: sigma, pontos: ok.length, distancias_distintas: distintas };
}
const prever = (m, d) => m.A_ref_1m_dbm - 10 * m.n * Math.log10(d);
const inverter = (m, rssi) => Math.pow(10, (m.A_ref_1m_dbm - rssi) / (10 * m.n));

/** Validação com grupos inteiros reservados: por rodada se houver ≥ 2; senão por ponto (rótulo). */
function validar(pontos) {
  const rodadas = [...new Set(pontos.map(p => p.sessao + '/' + p.rodada))];
  const porRodada = rodadas.length >= 2;
  const chave = p => (porRodada ? p.sessao + '/' + p.rodada : p.sessao + '/' + p.rotulo);
  const grupos = [...new Set(pontos.map(chave))];
  if (grupos.length < 2) return { status: INSUF, motivo: 'precisa de pelo menos 2 rodadas ou 2 pontos diferentes' };
  const errosDb = [], errosM = [];
  let dobras = 0;
  for (const g of grupos) {
    const treino = pontos.filter(p => chave(p) !== g), teste = pontos.filter(p => chave(p) === g && p.mediana !== null && p.distancia_m > 0);
    const m = ajustarLinha(treino);
    if (m.status !== 'ok' || !teste.length) continue;
    dobras++;
    for (const p of teste) {
      errosDb.push(Math.abs(p.mediana - prever(m, p.distancia_m)));
      errosM.push(Math.abs(inverter(m, p.mediana) - p.distancia_m));
    }
  }
  if (!errosDb.length) return { status: INSUF, motivo: 'nenhuma dobra com ajuste possível (faltam distâncias distintas no treino)' };
  return {
    status: 'ok', reservado_por: porRodada ? 'rodada inteira' : 'ponto inteiro (rótulo)', dobras, pontos_validados: errosDb.length,
    mae_db: T.mediana(errosDb) === null ? null : errosDb.reduce((s, x) => s + x, 0) / errosDb.length, p90_erro_abs_db: T.quantil(errosDb, 0.9),
    mae_m: errosM.reduce((s, x) => s + x, 0) / errosM.length, p90_erro_abs_m: T.quantil(errosM, 0.9),
    aviso: 'Erro medido nos MESMOS ambiente, celular e beacons; não vale para outros locais. Repetições do mesmo ponto não são testes independentes em outros lugares.'
  };
}

/** Atenuação aparente: mediana sem obstáculo − mediana com obstáculo, no mesmo beacon e na mesma distância (±5 cm). */
function atenuacoes(linhas) {
  const com = linhas.filter(l => l.ligado && l.obstaculo && l.obstaculo !== 'nenhum' && l.distancia_m !== null);
  const sem = linhas.filter(l => l.ligado && (!l.obstaculo || l.obstaculo === 'nenhum') && l.distancia_m !== null);
  const grupos = new Map();
  for (const c of com) {
    const pares = sem.filter(s => s.beacon === c.beacon && s.ambiente === c.ambiente && Math.abs(s.distancia_m - c.distancia_m) <= 0.05 && s.aparelho === c.aparelho);
    const k = [c.ambiente, c.obstaculo, c.material || '', c.beacon, c.distancia_m.toFixed(2)].join('|');
    if (!grupos.has(k)) grupos.set(k, { c: [], s: [], geometria: [] });
    const g = grupos.get(k);
    g.c.push(c);
    g.s.push(...pares.filter(p => !g.s.includes(p)));
    for (const p of pares) if (p.altura_celular_m !== c.altura_celular_m) g.geometria.push(`altura do celular diferente (${p.altura_celular_m} × ${c.altura_celular_m})`);
  }
  return [...grupos.values()].map(({ c, s, geometria }) => {
    const mc = T.mediana(c.map(x => x.mediana).filter(x => x !== null)), ms = T.mediana(s.map(x => x.mediana).filter(x => x !== null));
    const pc = c.map(x => x.pct_janelas).filter(x => x !== null), ps = s.map(x => x.pct_janelas).filter(x => x !== null);
    return {
      ambiente: c[0].ambiente, obstaculo: c[0].obstaculo, material: c[0].material || T.NI, beacon: c[0].beacon, distancia_m: c[0].distancia_m,
      pontos_com: c.length, pontos_sem: s.length,
      atenuacao_aparente_db: !s.length ? 'sem_controle_sem_obstaculo' : (mc === null || ms === null ? 'sem_deteccao_em_um_dos_lados' : ms - mc),
      pct_janelas_com_deteccao_sem: ps.length ? T.mediana(ps) : null, pct_janelas_com_deteccao_com: pc.length ? T.mediana(pc) : null,
      aviso: geometria.length ? 'geometria diferente entre os pontos: o resultado mistura obstáculo e ambiente (' + [...new Set(geometria)].join('; ') + ')' : null,
      leitura: c[0].obstaculo.startsWith('porta') ? 'efeito da porta, não da parede inteira' : null
    };
  });
}

/** Diferença entre unidades: mediana(A) − mediana(B) no mesmo ambiente, aparelho e distância, sem obstáculo. */
function diferencaEntreUnidades(linhas) {
  const sem = linhas.filter(l => l.ligado && l.obstaculo === 'nenhum' && l.distancia_m !== null && l.mediana !== null);
  const out = [];
  for (const a of sem.filter(l => l.beacon === 'A')) {
    const bs = sem.filter(b => b.beacon === 'B' && b.ambiente === a.ambiente && b.aparelho === a.aparelho && Math.abs(b.distancia_m - a.distancia_m) <= 0.05);
    if (bs.length) out.push(a.mediana - T.mediana(bs.map(b => b.mediana)));
  }
  return out.length ? { pares: out.length, mediana_a_menos_b_db: T.mediana(out), p10: T.quantil(out, 0.1), p90: T.quantil(out, 0.9) } : { status: INSUF };
}

/** Relatório completo a partir dos pacotes. */
function analisarPacotes(pacotes, op = {}) {
  const linhas = linhasPorPonto(pacotes);
  // comparação EXPLORATÓRIA da linha de base com outras margens (replay sobre o mesmo bruto; não calibra nada sozinha)
  const margens = op.margens || [3, 5, 8];
  const exploracao = margens.map(margem_db => {
    const tot = { margem_db, janelas_validas: 0, acerto: 0, andar_errado: 0, indefinido: 0, sem_sinal: 0 };
    for (const d of pacotes) for (const c of T.analisar(d, { margem_db }).confusao.filter(x => x.regra === 'sombra')) for (const k of ['janelas_validas', 'acerto', 'andar_errado', 'indefinido', 'sem_sinal']) tot[k] += c[k];
    return tot;
  });
  const ambientes = [...new Set(linhas.map(l => l.ambiente))];
  const modelos = ambientes.map(amb => {
    const base = linhas.filter(l => l.ambiente === amb && l.ligado && l.obstaculo === 'nenhum' && ['bancada', 'distancia'].includes(l.cenario) && (!l.movimento || l.movimento === 'parado'));
    const semDet = base.filter(l => l.mediana === null && l.distancia_m !== null).map(l => ({ beacon: l.beacon, distancia_m: l.distancia_m, rodada: l.rodada }));
    return {
      ambiente: amb, ajuste: ajustarLinha(base), validacao: validar(base),
      dispersao_entre_rodadas_db: dispersaoPorDistancia(base),
      pontos_sem_deteccao: semDet,
      observacao: 'Pontos sem detecção ficam FORA do ajuste (não viram RSSI zero) e aparecem em pontos_sem_deteccao.'
    };
  });
  const andares = [];
  for (const d of pacotes) for (const c of T.analisar(d).confusao) andares.push({ sessao: d.sessao.id, ambiente: d.sessao.ambiente, ...c });
  const controle = linhas.filter(l => !l.ligado && l.n > 0).map(l => ({ sessao: l.sessao, ponto: l.ponto, beacon: l.beacon, amostras: l.n }));
  return {
    ficticio: pacotes.some(p => p.sessao.ficticio),
    exploracao_margens_linha_de_base: exploracao,
    medido: { linhas_por_ponto: linhas, confusao_andares: andares, deteccoes_com_beacon_desligado: controle, atenuacoes: atenuacoes(linhas), diferenca_entre_unidades: diferencaEntreUnidades(linhas) },
    ajustado: { modelos_por_ambiente: modelos },
    hipoteses: [
      'O modelo log-distância vale só para o ambiente, o celular e a montagem em que foi medido.',
      'Fora da faixa de distâncias medida, qualquer previsão é extrapolação.',
      'Efeito de parede ou laje só existe onde houve comparação com e sem obstáculo, por tipo de cenário.',
      'Dois beacons não validam cobertura do prédio inteiro, interferência de muitos beacons nem localização 2D.'
    ]
  };
}
function dispersaoPorDistancia(base) {
  const g = new Map();
  for (const l of base) {
    if (l.mediana === null || l.distancia_m === null) continue;
    const k = l.beacon + '@' + l.distancia_m.toFixed(2);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(l.mediana);
  }
  return [...g.entries()].map(([k, v]) => ({ beacon_distancia: k, pontos: v.length, desvio_db: v.length >= 2 ? T.desvioPadrao(v) : INSUF, amplitude_db: v.length >= 2 ? Math.max(...v) - Math.min(...v) : INSUF }));
}

/**
 * Simulação por zonas: para cada zona (x, y, z em metros, andar), prevê a mediana de RSSI de cada beacon com o
 * modelo AJUSTADO do ambiente indicado e marca o que não tem evidência. Não confirma andar nem publica rota.
 * @param {object} relatorio saída de analisarPacotes
 * @param {{ambiente: string, beacons: {id, andar, x, y, z}[], zonas: {id, andar, x, y, z}[], faixa_medida_m?: [number, number]}} planta
 */
function simularZonas(relatorio, planta) {
  const mod = relatorio.ajustado.modelos_por_ambiente.find(m => m.ambiente === planta.ambiente);
  const ajuste = mod && mod.ajuste.status === 'ok' ? mod.ajuste : null;
  const dists = relatorio.medido.linhas_por_ponto.filter(l => l.ambiente === planta.ambiente && l.distancia_m !== null && l.mediana !== null).map(l => l.distancia_m);
  const faixa = planta.faixa_medida_m || (dists.length ? [Math.min(...dists), Math.max(...dists)] : null);
  const temLaje = relatorio.medido.atenuacoes.some(a => a.obstaculo === 'laje' && typeof a.atenuacao_aparente_db === 'number');
  const zonas = planta.zonas.map(z => {
    const porBeacon = planta.beacons.map(b => {
      const d = Math.hypot(z.x - b.x, z.y - b.y, (z.z || 0) - (b.z || 0));
      const outroAndar = String(b.andar) !== String(z.andar);
      let evidencia = 'medida_no_ambiente';
      if (!ajuste) evidencia = 'sem_modelo_ajustado';
      else if (!faixa || d < faixa[0] - 0.05 || d > faixa[1] + 0.05) evidencia = 'extrapolado_fora_da_faixa_medida';
      if (outroAndar && !temLaje) evidencia = 'sem_evidencia_entre_andares';
      return { beacon: b.id, distancia_3d_m: d, rssi_previsto_dbm: ajuste ? prever(ajuste, Math.max(d, 0.1)) : null, desvio_db: ajuste ? ajuste.desvio_residual_db : null, evidencia, entre_andares: outroAndar };
    });
    const semEvidencia = porBeacon.some(p => p.evidencia !== 'medida_no_ambiente');
    return { zona: z.id, andar: z.andar, previsoes: porBeacon, situacao: semEvidencia ? 'area_sem_evidencia' : 'coberta_por_medicao', pode_confirmar_andar: false };
  });
  const proximos = zonas.filter(z => z.situacao === 'area_sem_evidencia').map(z => ({ zona: z.zona, andar: z.andar, motivo: [...new Set(z.previsoes.filter(p => p.evidencia !== 'medida_no_ambiente').map(p => p.evidencia))].join(', ') }));
  return { ambiente: planta.ambiente, faixa_medida_m: faixa, modelo: ajuste ? 'ajustado' : INSUF, zonas, proximos_pontos_para_medir: proximos,
    aviso: 'Simulação para comparar hipóteses de posicionamento. Não autoriza publicar rotas nem confirmar andar.' };
}

module.exports = { INSUF, distancia3d, linhasPorPonto, ajustarLinha, validar, atenuacoes, diferencaEntreUnidades, analisarPacotes, simularZonas, prever, inverter };
