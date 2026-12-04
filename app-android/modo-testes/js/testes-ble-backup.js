/* Navi — modo de testes BLE: backup verificável, restauração e projeções para a planilha.
   - Arquivos CANÔNICOS (JSON, todos os campos, precisão original): a fonte oficial. A planilha é só uma cópia para análise.
   - Manifesto com contagens e SHA-256 de cada arquivo; o SHA-256 do ZIP inteiro é calculado fora dele.
   - validarPacote() trata o ZIP como não confiável e confere tudo ANTES de qualquer gravação no banco.
   Funciona no navegador (window.NaviBleBackup) e no Node (require), para os testes e o script de análise. */
(function (raiz) {
  'use strict';
  const T = raiz.NaviBleTestes || (typeof require === 'function' ? require('./testes-ble-nucleo.js') : null);
  const Z = raiz.NaviZip || (typeof require === 'function' ? require('./testes-ble-zip.js') : null);

  const FORMATO = 'navi-ble-backup/1';
  const ESQUEMA = T.ESQUEMA;
  const ARQ = {
    sessao: 'canonico/sessao.json', pontos: 'canonico/pontos.json', amostras: 'canonico/amostras.jsonl',
    eventos: 'canonico/eventos.json', lacunas: 'canonico/lacunas.json', decisoes: 'canonico/decisoes.json'
  };
  const BRUTOS = [ARQ.sessao, ARQ.pontos, ARQ.amostras, ARQ.eventos, ARQ.lacunas];  // identidade do conteúdo bruto
  const OBRIGATORIOS = ['manifesto.json', ...BRUTOS, ARQ.decisoes];
  const PLANILHA = { pontos: 'planilha/pontos_sheets.csv', decisoes: 'planilha/decisoes_sheets.csv', amostras: 'planilha/amostras_sheets.csv' };
  const REGRA_ATUAL = 'atual-v1';
  const ID_SESSAO = /^S[0-9A-Za-z\-]{1,60}$/, ID_PACOTE = /^PK[0-9A-Za-z\-]{1,60}$/;

  /* ---------------- utilidades ---------------- */
  /** JSON com as chaves em ordem alfabética: o mesmo conteúdo gera sempre os mesmos bytes (e o mesmo SHA-256). */
  function estavel(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(x => (x === undefined ? 'null' : estavel(x))).join(',') + ']';
    return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + estavel(v[k])).join(',') + '}';
  }
  const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  async function sha256(dados) {
    const b = typeof dados === 'string' ? Z.utf8(dados) : dados;
    return hex(await raiz.crypto.subtle.digest('SHA-256', b));
  }
  const p2 = n => String(n).padStart(2, '0');
  function carimbo(ms) { const d = new Date(ms); return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}-${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}`; }
  const novoPacoteId = (ms = Date.now()) => `PK${carimbo(ms)}-${Math.random().toString(16).slice(2, 6).padEnd(4, '0')}`;
  const idAmostra = seq => 'AM' + String(seq).padStart(6, '0');
  const iso = ms => (typeof ms === 'number' && isFinite(ms) ? new Date(ms).toISOString() : '');
  const copia = o => JSON.parse(JSON.stringify(o));

  /* ---------------- forma canônica ---------------- */
  /** Estado da coleta: "em_andamento", "completa" ou "interrompida" (sessões antigas sem o campo são deduzidas). */
  function estadoDe(s) { return s.estado || (s.finalizada_utc_ms ? 'completa' : 'em_andamento'); }

  /** Sessão no formato canônico, sem mudar nenhum valor bruto. Aceita sessões antigas (esquema 1). */
  function normalizar(dados) {
    const d = copia(dados);
    const s = d.sessao || {};
    const lacunas = Array.isArray(s.lacunas) ? s.lacunas : [];
    delete s.lacunas;
    s.estado = estadoDe(s);
    if (d.esquema && d.esquema !== ESQUEMA && !s.esquema_original) s.esquema_original = d.esquema;
    const amostras = (d.amostras || []).map(a => {
      const { id_sessao, _recebida, ...x } = a;
      return { amostra_id: idAmostra(x.seq), ...x };
    }).sort((x, y) => x.seq - y.seq);
    return { esquema: ESQUEMA, sessao: s, beacons: d.beacons || [], rodadas: d.rodadas || [], pontos: d.pontos || [], eventos: d.eventos || [], lacunas, amostras };
  }
  /** Volta da forma normalizada para a sessão como o app guarda (lacunas dentro de "sessao"). */
  function paraSessao(n) {
    return { esquema: ESQUEMA, sessao: { ...n.sessao, lacunas: n.lacunas }, beacons: n.beacons, rodadas: n.rodadas, pontos: n.pontos, eventos: n.eventos, amostras: n.amostras };
  }
  function canonicos(dados) {
    const n = normalizar(dados);
    return {
      [ARQ.sessao]: estavel({ esquema: n.esquema, sessao: n.sessao, beacons: n.beacons, rodadas: n.rodadas }) + '\n',
      [ARQ.pontos]: estavel(n.pontos) + '\n',
      [ARQ.amostras]: n.amostras.map(estavel).join('\n') + (n.amostras.length ? '\n' : ''),
      [ARQ.eventos]: estavel(n.eventos) + '\n',
      [ARQ.lacunas]: estavel(n.lacunas) + '\n'
    };
  }
  /** SHA-256 que identifica o conteúdo BRUTO (sessão, pontos, amostras, eventos, lacunas), sem as análises. */
  async function conteudoBrutoSha(dados) {
    const c = canonicos(dados);
    const partes = [];
    for (const nome of BRUTOS) partes.push(nome + ' ' + await sha256(c[nome]));
    return sha256(partes.join('\n'));
  }

  /* ---------------- decisões por janela (regra atual e linha de base em sombra) ---------------- */
  const versaoSombra = p => `sombra-v1:${p.janela_s}s/${p.margem_db}dB/${p.persistencia_janelas}j`;
  function regras(parametros) {
    return [
      { versao_regra: REGRA_ATUAL, descricao: `regra "perto de" do app (js/beacons.js): média móvel 0,3, expoente 2,5, potência padrão −59 dBm, 2 leituras, raio 2 m, 8 s sem leitura, folga de 0,5 m para trocar; corte de ${T.CORTE_NAVEGACAO_MS} ms por beacon; o andar vem do beacon escolhido` },
      { versao_regra: versaoSombra(parametros), descricao: `linha de base EXPERIMENTAL em modo sombra: maior mediana de RSSI na janela móvel de ${parametros.janela_s} s; diferença abaixo de ${parametros.margem_db} dB entre andares = indefinido; confirma depois de ${parametros.persistencia_janelas} janelas seguidas (hipótese, não calibrada)` }
    ];
  }
  const fmtBR = (v, casas = 1) => (typeof v === 'number' && isFinite(v) ? String(Math.round(v * 10 ** casas) / 10 ** casas).replace('.', ',') : '');
  /** Uma linha por janela e por regra. "sem_sinal" (nada ouvido) e "indefinido" (ouviu, mas não decide) são estados diferentes. */
  function decisoes(dados, an) {
    const beacons = dados.beacons || [];
    const andarDe = id => { const b = beacons.find(x => x.id === id); return b && b.andar != null ? String(b.andar).trim() : ''; };
    const p = an.parametros, vs = versaoSombra(p), linhas = [];
    for (const j of an.janelas) {
      const base = { janela_id: j.id_janela, ponto_id: j.id_ponto, rodada_id: j.id_rodada, inicio_ms: j.inicio_mono_ms, fim_ms: j.fim_mono_ms, andar_real: j.andar_real || null, parcial: !!j.parcial, beacons_ouvidos: j.ouvidos };
      const pausada = j.situacao === 'scan_pausado';
      // regra atual
      {
        let estado = pausada ? 'scan_pausado' : (j.ouvidos.length ? 'com_sinal' : 'sem_sinal'), andar = null, cand = null, motivo;
        if (pausada) motivo = 'scan pausado durante a janela (fora das porcentagens)';
        else if (estado === 'sem_sinal') motivo = 'nenhum anúncio de A ou B na janela';
        else if (j.regra_atual_beacon === 'sem_decisao') { andar = 'indefinido'; motivo = 'ouviu, mas nenhum beacon confirmado a até 2 m (2 leituras)'; }
        else {
          cand = j.regra_atual_beacon;
          andar = andarDe(cand) || 'indefinido';
          motivo = `perto de ${cand} (distância estimada ${fmtBR(j.regra_atual_distancia_estimada_m, 2)} m)` + (andarDe(cand) ? '' : '; andar do beacon não informado');
        }
        linhas.push({ ...base, andar_estimado: andar, estado_sinal: estado, candidato_beacon_id: cand, versao_regra: REGRA_ATUAL, motivo });
      }
      // linha de base em sombra
      {
        let estado = pausada ? 'scan_pausado' : (j.sombra_proposta === 'sem_sinal' ? 'sem_sinal' : 'com_sinal'), andar = null, motivo;
        const cand = j.sombra_candidato && j.sombra_candidato !== 'nenhum' ? j.sombra_candidato : null;
        if (pausada) motivo = 'scan pausado durante a janela (fora das porcentagens)';
        else if (estado === 'sem_sinal') motivo = `nenhum anúncio na janela móvel de ${p.janela_s} s`;
        else if (j.sombra_decisao !== 'indefinido') { andar = j.sombra_decisao; motivo = `maior mediana: ${cand}; confirmado por ${p.persistencia_janelas} janelas seguidas`; }
        else {
          andar = 'indefinido';
          if (j.sombra_proposta === 'indefinido' && typeof j.sombra_margem_db === 'number') motivo = `diferença de ${fmtBR(j.sombra_margem_db)} dB entre andares, abaixo de ${p.margem_db} dB`;
          else if (j.sombra_proposta === 'indefinido') motivo = 'andar do beacon mais forte não informado';
          else motivo = `proposta ${j.sombra_proposta}, aguardando ${p.persistencia_janelas} janelas seguidas`;
        }
        linhas.push({ ...base, andar_estimado: andar, estado_sinal: estado, candidato_beacon_id: cand, versao_regra: vs, motivo });
      }
    }
    return linhas;
  }

  /* ---------------- projeções para o Google Planilhas ---------------- */
  // Campos de texto que começam com = + - @ viram fórmula numa planilha: ganham um apóstrofo na frente.
  // O valor original fica intacto no ZIP. Números nunca são alterados (−45 dBm continua número).
  function textoPlanilha(v) {
    if (v === null || v === undefined) return '';
    let s = String(v).replace(/\r\n|\r|\n|\t/g, ' ');
    if (/^[=+\-@]/.test(s.trimStart())) s = "'" + s;
    return s;
  }
  function numeroPlanilha(v) {
    if (typeof v !== 'number' || !isFinite(v)) return '';
    let s = String(v);
    if (/e/i.test(s)) s = v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    return s.replace('.', ',');
  }
  const celulaCSV = s => (/[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
  const linhaCSV = valores => valores.map(celulaCSV).join(';');
  const arquivoCSV = linhas => linhas.map(linhaCSV).join('\n') + (linhas.length ? '\n' : '');
  const COLUNAS = {
    pontos: ['sessao_id', 'ponto_id', 'rodada_id', 'cenario', 'andar_real', 'distancia_m', 'obstaculo', 'material', 'orientacao', 'movimento', 'inicio_ms', 'fim_ms', 'observacoes'],
    decisoes: ['sessao_id', 'janela_id', 'ponto_id', 'inicio_ms', 'fim_ms', 'andar_real', 'andar_estimado', 'estado_sinal', 'beacons_ouvidos', 'candidato_beacon_id', 'versao_regra', 'motivo'],
    amostras: ['sessao_id', 'amostra_id', 'ponto_id', 'rodada_id', 'beacon_id', 'tempo_ms', 'rssi_dbm', 'tipo_anuncio'],
    sessao: ['sessao_id', 'pacote_id', 'inicio_utc', 'fim_utc', 'estado_coleta', 'versao_app', 'dispositivo_teste', 'android', 'versao_esquema', 'qtd_pontos', 'qtd_amostras', 'qtd_janelas', 'sha256_zip', 'link_drive', 'segunda_copia_local', 'verificado_utc', 'observacoes']
  };
  /** Beacon de referência do ponto (padrão A; se A não está na sessão, o primeiro cadastrado). */
  function referenciaDe(p, beacons) {
    const ids = (beacons || []).map(b => b.id);
    if (p.beacon_referencia && ids.includes(p.beacon_referencia)) return p.beacon_referencia;
    return ids.includes('A') ? 'A' : (ids[0] || 'A');
  }
  /** Distância 3D até o beacon de referência: a direta medida; senão √(h²+v²); senão só a horizontal. */
  function distanciaReferencia(p, beacons) {
    const d = (p.distancias || {})[referenciaDe(p, beacons)] || {};
    const ok = x => typeof x === 'number' && isFinite(x);
    if (ok(d.d)) return d.d;
    if (ok(d.h) && ok(d.v)) return Math.round(Math.hypot(d.h, d.v) * 1000) / 1000;
    if (ok(d.h)) return d.h;
    return null;
  }
  function planilha(dados, an, decs) {
    const n = normalizar(dados), sid = n.sessao.id;
    const pontos = n.pontos.map(p => [
      textoPlanilha(sid), textoPlanilha(p.id), textoPlanilha(p.id_rodada), textoPlanilha(p.cenario), textoPlanilha(p.andar_real),
      numeroPlanilha(distanciaReferencia(p, n.beacons)), textoPlanilha(p.obstaculo), textoPlanilha(p.material), textoPlanilha(p.orientacao_celular),
      textoPlanilha(p.movimento), numeroPlanilha(p.inicio_mono_ms), numeroPlanilha(p.fim_mono_ms), textoPlanilha(p.observacoes)
    ]);
    const ds = (decs || decisoes(n, an)).map(x => [
      textoPlanilha(sid), textoPlanilha(x.janela_id), textoPlanilha(x.ponto_id), numeroPlanilha(x.inicio_ms), numeroPlanilha(x.fim_ms),
      textoPlanilha(x.andar_real), textoPlanilha(x.andar_estimado), textoPlanilha(x.estado_sinal), textoPlanilha((x.beacons_ouvidos || []).join(',')),
      textoPlanilha(x.candidato_beacon_id), textoPlanilha(x.versao_regra), textoPlanilha(x.motivo)
    ]);
    const am = n.amostras.map(a => [
      textoPlanilha(sid), textoPlanilha(a.amostra_id), textoPlanilha(a.id_ponto), textoPlanilha(a.id_rodada), textoPlanilha(a.id_beacon),
      numeroPlanilha(a.mono_ms), numeroPlanilha(a.rssi_dbm), textoPlanilha(a.formato || 'ibeacon')
    ]);
    return { [PLANILHA.pontos]: arquivoCSV(pontos), [PLANILHA.decisoes]: arquivoCSV(ds), [PLANILHA.amostras]: arquivoCSV(am) };
  }
  /** Resumo guardado com cada exportação; basta para a "linha da sessão" sem reabrir o pacote. */
  function resumoParaPlanilha(manifesto) {
    const s = manifesto.sessao_resumo || {};
    return { sessao_id: manifesto.sessao_id, pacote_id: manifesto.pacote_id, esquema: manifesto.esquema, estado: manifesto.estado, contagens: manifesto.contagens, ...s };
  }
  /** Linha da aba Sessões, separada por tabulação. link_drive, segunda_copia_local e verificado_utc ficam em branco para a equipe. */
  function linhaSessao(resumo, sha256Zip) {
    const c = resumo.contagens || {};
    return [
      textoPlanilha(resumo.sessao_id), textoPlanilha(resumo.pacote_id), textoPlanilha(resumo.inicio_utc), textoPlanilha(resumo.fim_utc),
      textoPlanilha(resumo.estado), textoPlanilha(resumo.versao_app), textoPlanilha(resumo.dispositivo), textoPlanilha(resumo.android),
      textoPlanilha(resumo.esquema), numeroPlanilha(c.pontos), numeroPlanilha(c.amostras), numeroPlanilha(c.janelas),
      textoPlanilha(sha256Zip), '', '', '', textoPlanilha(resumo.observacoes)
    ].join('\t');
  }

  /* ---------------- pacote ---------------- */
  function leiaMe(m) {
    return [
      m.ficticio ? '*** DADOS FICTÍCIOS, gerados para testar o código. Não são medições. ***\n' : '',
      'Navi — backup do modo de testes BLE (APK interno)',
      `Sessão ${m.sessao_id} · pacote ${m.pacote_id} · gerado ${m.gerado_utc} · estado da coleta: ${m.estado}`,
      '',
      'manifesto.json        identificação, contagens e SHA-256 de cada arquivo (confira antes de usar)',
      'canonico/             FONTE OFICIAL: todos os campos, precisão original, nada suavizado',
      '  sessao.json         metadados, aparelho, app, scan, cadastro de A e B, rodadas, contagens seladas',
      '  pontos.json         pontos, travessias e chegadas, com a verdade de campo informada',
      '  amostras.jsonl      um anúncio recebido de A ou B por linha (RSSI original; ausente = null)',
      '  eventos.json        início e fim, pausas do scan, erros, pausas da gravação',
      '  lacunas.json        períodos sem coleta ou sem gravação (app fechou, falha de armazenamento)',
      '  decisoes.json       decisões por janela de cada regra, com a versão da regra (reprocessável)',
      'analise/              CSVs de análise (projeções: vírgula, decimal com ponto)',
      'planilha/             CSVs para ACRESCENTAR na planilha Google (sem cabeçalho, ";", decimal com vírgula)',
      '',
      'mono_ms / tempo_ms / inicio_ms / fim_ms = milissegundos desde o início DESTA sessão (relógio monotônico, um trecho',
      'contínuo). Se o app fechou, a sessão foi lacrada como "interrompida" e a coleta seguiu numa sessão nova ligada',
      '(sessao_anterior). Horários UTC em ISO 8601 com Z.',
      'A planilha é uma cópia para análise: nunca restaure a partir dela. Restaure só a partir deste ZIP.',
      ''
    ].join('\n');
  }
  function contarLinhas(nome, texto) {
    if (nome.endsWith('.jsonl') || nome.endsWith('.csv')) return texto ? texto.split('\n').filter(Boolean).length : 0;
    if (nome.endsWith('.json')) { try { const v = JSON.parse(texto); return Array.isArray(v) ? v.length : (v && Array.isArray(v.linhas) ? v.linhas.length : 1); } catch (e) { return null; } }
    return null;
  }

  /**
   * Monta o pacote completo e o manifesto. Não grava nada.
   * @returns {Promise<{arquivos: {nome: string, dados: string}[], manifesto: object}>}
   */
  async function montarPacote(dados, op = {}) {
    const n = normalizar(dados), sd = paraSessao(n);
    const an = op.analise || T.analisar(sd);
    const decs = decisoes(sd, an);
    const S = n.sessao, ap = S.aparelho || {};
    const geradoMs = op.geradoUtcMs || Date.now();
    const pacoteId = op.pacoteId || novoPacoteId(geradoMs);
    const conteudo = {
      ...canonicos(sd),
      [ARQ.decisoes]: estavel({ regras: regras(an.parametros), parametros: an.parametros, linhas: decs }) + '\n'
    };
    const analise = T.arquivosCSV(sd, an);
    for (const k of Object.keys(analise)) conteudo['analise/' + k] = analise[k];
    Object.assign(conteudo, planilha(sd, an, decs));
    const contagens = {
      beacons: n.beacons.length, rodadas: n.rodadas.length, pontos: n.pontos.length, amostras: n.amostras.length,
      eventos: n.eventos.length, lacunas: n.lacunas.length, janelas: an.janelas.length, decisoes: decs.length
    };
    const base = {
      formato: FORMATO, esquema: ESQUEMA, sessao_id: S.id, pacote_id: pacoteId, gerado_utc: iso(geradoMs), estado: S.estado,
      parcial: S.estado === 'em_andamento', ficticio: !!S.ficticio, sessao_anterior: S.sessao_anterior || null
    };
    conteudo['LEIA-ME.txt'] = leiaMe(base);
    const arquivos = [];
    for (const nome of Object.keys(conteudo)) {
      const bytes = Z.utf8(conteudo[nome]);
      arquivos.push({ nome, bytes: bytes.length, sha256: await sha256(bytes), linhas: contarLinhas(nome, conteudo[nome]), canonico: nome.startsWith('canonico/') });
    }
    const manifesto = {
      ...base,
      versao_app: (S.app && S.app.versao_app) || '',
      configuracao_experimento: { janela_s: an.parametros.janela_s, linha_base: S.linha_base || null, scan: S.scan || null, gravacao: S.gravacao || null, regras: regras(an.parametros) },
      sessao_resumo: {
        inicio_utc: iso(S.criada_utc_ms), fim_utc: iso(S.finalizada_utc_ms || S.fim_coleta_utc_ms),
        versao_app: (S.app && S.app.versao_app) || '', dispositivo: [ap.fabricante, ap.modelo].filter(Boolean).join(' '),
        android: ap.android != null ? String(ap.android) : '', observacoes: S.observacoes || ''
      },
      arquivos_obrigatorios: OBRIGATORIOS,
      arquivos,
      contagens,
      contagens_seladas: S.contagens || null,
      conteudo_bruto_sha256: await conteudoBrutoSha(sd)
    };
    return { arquivos: [{ nome: 'manifesto.json', dados: JSON.stringify(manifesto, null, 2) + '\n' }, ...Object.keys(conteudo).map(nome => ({ nome, dados: conteudo[nome] }))], manifesto };
  }

  /* ---------------- validação (ZIP não confiável) ---------------- */
  const ehNum = x => typeof x === 'number' && isFinite(x);
  function conferirCampos(d, erros) {
    const max = 12, erro = m => { if (erros.length < max) erros.push(m); };
    const s = d.sessao;
    if (!s || typeof s !== 'object') { erro('sessao.json sem "sessao".'); return; }
    if (!['em_andamento', 'completa', 'interrompida'].includes(s.estado)) erro(`Estado da sessão inválido: ${s.estado}.`);
    if (!ehNum(s.criada_utc_ms)) erro('Sessão sem criada_utc_ms.');
    for (const k of ['beacons', 'rodadas', 'pontos', 'eventos', 'lacunas', 'amostras']) if (!Array.isArray(d[k])) erro(`"${k}" não é uma lista.`);
    if (erros.length) return;
    const beacons = new Set(), rodadas = new Set(), pontos = new Set();
    for (const b of d.beacons) { if (!b || typeof b.id !== 'string' || beacons.has(b.id)) erro('Beacon sem id ou repetido.'); else beacons.add(b.id); }
    for (const r of d.rodadas) { if (!r || typeof r.id !== 'string' || rodadas.has(r.id)) erro('Rodada sem id ou repetida.'); else rodadas.add(r.id); }
    for (const p of d.pontos) {
      if (!p || typeof p.id !== 'string' || pontos.has(p.id)) { erro('Ponto sem id ou repetido.'); continue; }
      pontos.add(p.id);
      if (!rodadas.has(p.id_rodada)) erro(`Ponto ${p.id} aponta para rodada inexistente (${p.id_rodada}).`);
      if (!ehNum(p.inicio_mono_ms)) erro(`Ponto ${p.id} sem início.`);
      if (p.fim_mono_ms != null && (!ehNum(p.fim_mono_ms) || p.fim_mono_ms < p.inicio_mono_ms)) erro(`Ponto ${p.id} com fim antes do início.`);
    }
    let ant = 0;
    for (const a of d.amostras) {
      if (!a || !Number.isInteger(a.seq) || a.seq <= ant) { erro(`Amostra com seq inválido ou fora de ordem (${a && a.seq}).`); continue; }
      ant = a.seq;
      if (a.amostra_id !== idAmostra(a.seq)) erro(`Amostra ${a.seq} com amostra_id incoerente.`);
      if (!beacons.has(a.id_beacon)) erro(`Amostra ${a.seq} de beacon não cadastrado (${a.id_beacon}).`);
      if (!rodadas.has(a.id_rodada)) erro(`Amostra ${a.seq} de rodada inexistente (${a.id_rodada}).`);
      if (a.id_ponto != null && !pontos.has(a.id_ponto)) erro(`Amostra ${a.seq} aponta para ponto inexistente (${a.id_ponto}).`);
      if (!ehNum(a.mono_ms) || a.mono_ms < 0) erro(`Amostra ${a.seq} sem tempo monotônico.`);
      if (!ehNum(a.utc_ms)) erro(`Amostra ${a.seq} sem horário UTC.`);
      if (a.rssi_dbm !== null && !(ehNum(a.rssi_dbm) && a.rssi_dbm >= -140 && a.rssi_dbm <= 30)) erro(`Amostra ${a.seq} com RSSI impossível (${a.rssi_dbm}).`);
    }
  }

  /**
   * Confere um ZIP sem gravar nada. Nunca lança erro por conteúdo ruim: devolve {ok:false, erros}.
   * @returns {Promise<{ok:boolean, erros:string[], legado?:boolean, manifesto?:object, dados?:object, sha256_zip:string, decisoes?:object}>}
   */
  async function validarPacote(bytes, limites = {}) {
    const out = { ok: false, erros: [], sha256_zip: '' };
    try { out.sha256_zip = bytes && bytes.length ? await sha256(bytes) : ''; } catch (e) { /* */ }
    let entradas;
    try { entradas = Z.deszipar(bytes, limites); } catch (e) { out.erros.push(e.message); return out; }
    const porNome = new Map(entradas.map(a => [a.nome, a.dados]));
    if (!porNome.has('manifesto.json')) {
      if (porNome.has('dados.json')) {
        try {
          out.dados = T.lerPacote(entradas.map(a => ({ nome: a.nome, texto: Z.deUtf8(a.dados) })));
          out.legado = true;
          out.erros.push('Pacote do formato antigo (sem manifesto nem SHA-256 por arquivo): dá para revisar, mas não para restaurar.');
        } catch (e) { out.erros.push(e.message); }
      } else out.erros.push('O ZIP não tem manifesto.json: não é um backup do modo de testes BLE.');
      return out;
    }
    let m;
    try { m = JSON.parse(Z.deUtf8(porNome.get('manifesto.json'))); } catch (e) { out.erros.push('manifesto.json ilegível.'); return out; }
    out.manifesto = m;
    if (!m || m.formato !== FORMATO) { out.erros.push(`Formato desconhecido: ${m && m.formato}.`); return out; }
    if (m.esquema !== ESQUEMA) { out.erros.push(`Esquema ${m.esquema} não suportado por esta versão do app (espera ${ESQUEMA}).`); return out; }
    if (!ID_SESSAO.test(String(m.sessao_id)) || !ID_PACOTE.test(String(m.pacote_id))) { out.erros.push('IDs de sessão ou de pacote inválidos no manifesto.'); return out; }
    if (!Array.isArray(m.arquivos)) { out.erros.push('Manifesto sem a lista de arquivos.'); return out; }
    const listados = new Map(m.arquivos.map(a => [a && a.nome, a]));
    for (const ob of OBRIGATORIOS) if (!porNome.has(ob)) out.erros.push(`Falta o arquivo obrigatório ${ob}.`);
    for (const nome of porNome.keys()) if (nome !== 'manifesto.json' && !listados.has(nome)) out.erros.push(`Arquivo inesperado no ZIP (fora do manifesto): ${nome}.`);
    for (const a of m.arquivos) {
      if (!a || !porNome.has(a.nome)) { out.erros.push(`Arquivo do manifesto ausente no ZIP: ${a && a.nome}.`); continue; }
      const b = porNome.get(a.nome);
      if (b.length !== a.bytes) out.erros.push(`${a.nome}: tamanho ${b.length}, manifesto diz ${a.bytes}.`);
      if (await sha256(b) !== a.sha256) out.erros.push(`${a.nome}: SHA-256 não confere (arquivo alterado).`);
    }
    if (out.erros.length) return out;
    let n;
    try {
      const txt = nome => Z.deUtf8(porNome.get(nome));
      const s = JSON.parse(txt(ARQ.sessao));
      n = {
        esquema: s.esquema, sessao: s.sessao, beacons: s.beacons, rodadas: s.rodadas,
        pontos: JSON.parse(txt(ARQ.pontos)), eventos: JSON.parse(txt(ARQ.eventos)), lacunas: JSON.parse(txt(ARQ.lacunas)),
        amostras: txt(ARQ.amostras).split('\n').filter(Boolean).map(l => JSON.parse(l))
      };
      out.decisoes = JSON.parse(txt(ARQ.decisoes));
    } catch (e) { out.erros.push('Arquivo canônico ilegível (JSON inválido).'); return out; }
    if (n.esquema !== ESQUEMA) out.erros.push('sessao.json com esquema diferente do manifesto.');
    if (!n.sessao || n.sessao.id !== m.sessao_id) out.erros.push('sessao.json é de outra sessão.');
    conferirCampos(n, out.erros);
    if (out.erros.length) return out;
    const c = m.contagens || {};
    for (const [k, v] of [['pontos', n.pontos.length], ['amostras', n.amostras.length], ['eventos', n.eventos.length], ['lacunas', n.lacunas.length], ['beacons', n.beacons.length], ['rodadas', n.rodadas.length]]) {
      if (c[k] !== v) out.erros.push(`Contagem de ${k}: ${v} no arquivo, ${c[k]} no manifesto.`);
    }
    if (!out.decisoes || !Array.isArray(out.decisoes.linhas) || out.decisoes.linhas.length !== c.decisoes) out.erros.push('decisoes.json não confere com o manifesto.');
    const dados = paraSessao(n);
    if (await conteudoBrutoSha(dados) !== m.conteudo_bruto_sha256) out.erros.push('O conteúdo bruto não confere com o manifesto.');
    if (out.erros.length) return out;
    out.dados = dados;
    out.ok = true;
    return out;
  }

  const api = {
    FORMATO, ESQUEMA, ARQ, OBRIGATORIOS, PLANILHA, COLUNAS, REGRA_ATUAL,
    estavel, sha256, novoPacoteId, idAmostra, estadoDe, normalizar, paraSessao, canonicos, conteudoBrutoSha,
    regras, versaoSombra, decisoes, textoPlanilha, numeroPlanilha, planilha, linhaSessao, resumoParaPlanilha,
    referenciaDe, distanciaReferencia, montarPacote, validarPacote
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NaviBleBackup = api;
})(typeof window !== 'undefined' ? window : globalThis);
