/* Navi — tela do modo de testes BLE (testes-ble.html), só no APK interno.
   Cadastro de A e B → sessão com um scan contínuo → pontos e travessias com a verdade de campo → ao vivo →
   finalização (fila drenada e contagens seladas) → revisão → backup ZIP verificável, conferência e planilha.
   Gravação durável no aparelho; se o app fecha, a sessão é recuperada como "interrompida", com a lacuna explícita,
   e a coleta continua numa sessão nova ligada. Não muda a navegação. Nada é enviado: tudo fica no aparelho até exportar. */
(async function () {
  'use strict';
  const T = window.NaviBleTestes, Z = window.NaviZip, B = window.NaviBleBackup, ARM = window.NaviBleArmazem;
  const $ = id => document.getElementById(id);
  const tela = $('tb-tela');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const anunciar = t => { const r = $('anuncio'); r.textContent = ''; setTimeout(() => { r.textContent = t; }, 50); };
  const CHAVE_MODO = 'navi-modo-testes', CHAVE_CADASTRO = 'navi-testes-ble-cadastro';
  const lerLS = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const gravarLS = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* bloqueado */ } };
  const C = window.Capacitor;
  const nativo = C && typeof C.isNativePlatform === 'function' && C.isNativePlatform();
  const arquivos = nativo && C.Plugins ? C.Plugins.NaviArquivos : null;

  // ---------- portas de entrada ----------
  if (!window.NAVI_MODO_TESTES) {
    tela.innerHTML = '<p>O modo de testes BLE só existe no APK interno de testes.</p><a class="btn-texto" href="index.html">Voltar ao Navi</a>';
    return;
  }
  if (lerLS(CHAVE_MODO) !== '1') {
    tela.innerHTML = `<p>O modo de testes está desativado. Para ativar: <b>Preferências → Beacons por perto</b> e toque 7 vezes em "Versão do app".</p>
      <a class="btn" href="beacons.html">Ir para Beacons por perto</a>`;
    return;
  }

  const armazem = await ARM.abrir();
  gravarLS('navi-testes-ble-aberta', null); // chave da versão anterior: agora a sessão aberta é conhecida pelo próprio banco

  // ---------- estado ----------
  const st = {
    cadastro: carregarCadastro(), descobertos: [], pararDescoberta: null, diagnostico: null,
    situacao: null, erro: '', dados: null, ponto: null, recentes: [], porPonto: {}, seq: 0,
    relogio: null, gravador: null, falha: null, revisao: null, ocupado: false,
    pacote: null, conferencia: null, importacao: null, continuarDe: null, espaco: null, persistencia: 'nao_disponivel'
  };
  const coletor = window.NaviBleColetor.criar({ relogio: { mono: () => (st.relogio ? st.relogio.mono() : performance.now()), utc: () => Date.now() } });
  function carregarCadastro() {
    try { const c = JSON.parse(lerLS(CHAVE_CADASTRO) || 'null'); if (Array.isArray(c)) return c; } catch (e) { /* */ }
    return [{ id: 'A', formato: 'ibeacon' }, { id: 'B', formato: 'ibeacon' }];
  }
  const salvarCadastro = () => gravarLS(CHAVE_CADASTRO, JSON.stringify(st.cadastro));
  const beacon = id => st.cadastro.find(b => b.id === id);
  const numero = v => { const s = String(v == null ? '' : v).trim().replace(',', '.'); if (!s) return null; const n = Number(s); return isFinite(n) ? n : null; };
  const txt = v => String(v == null ? '' : v).trim();
  const fmt = (v, casas = 1) => (typeof v === 'number' && isFinite(v) ? v.toLocaleString('pt-BR', { maximumFractionDigits: casas }) : esc(v == null ? '—' : v));

  // ---------- relógio da sessão: UTC de referência + monotônico desde o início (um trecho contínuo) ----------
  function criarRelogio() { const p0 = performance.now(); return { mono: () => performance.now() - p0, utc: () => Date.now() }; }

  // ---------- gravação durável ----------
  let salvandoMeta = false, timerContagem = null;
  async function salvarMeta() {
    if (!st.dados) return true;
    try { await armazem.salvarSessao(st.dados); return true; }
    catch (e) { pausarGravacao('falha_ao_gravar_metadados', e); return false; }
  }
  function evento(tipo, detalhe) {
    if (!st.dados) return;
    const r = st.relogio;
    st.dados.eventos.push({ seq: st.dados.eventos.length + 1, tipo, mono_ms: r ? Math.round(r.mono()) : null, utc_ms: Date.now(), detalhe: detalhe || '' });
    if (!salvandoMeta) salvarMeta();
  }
  const MOTIVOS = {
    espaco_insuficiente: 'o celular está sem espaço para gravar',
    falha_ao_gravar: 'o banco do aparelho recusou a gravação',
    falha_ao_gravar_metadados: 'o banco do aparelho recusou gravar os pontos e eventos',
    fila_cheia: 'há amostras demais esperando gravação'
  };
  /** Falha de armazenamento: pausa a coleta, preserva o que já foi confirmado e abre uma lacuna. Nada é descartado. */
  function pausarGravacao(motivo, e) {
    if (!st.dados || st.falha) return;
    const g = st.gravador ? st.gravador.estado() : { na_fila: 0 };
    const msg = String((e && (e.message || e.name)) || e || '');
    st.falha = { motivo, detalhe: msg, inicio_mono_ms: Math.round(st.relogio.mono()) };
    const lacuna = { id: 'LC' + (st.dados.sessao.lacunas.length + 1), tipo: 'gravacao_pausada', motivo: MOTIVOS[motivo] || motivo, detalhe: msg,
      inicio_mono_ms: st.falha.inicio_mono_ms, inicio_utc_ms: Date.now(), fim_mono_ms: null, fim_utc_ms: null, amostras_na_fila_ao_pausar: g.na_fila };
    st.dados.sessao.lacunas.push(lacuna);
    salvandoMeta = true;
    evento('gravacao_pausada', `${lacuna.motivo} (${msg}); ${g.na_fila} amostras na fila, guardadas na memória`);
    salvandoMeta = false;
    coletor.parar().catch(() => {});
    anunciar('Atenção: a gravação parou e a coleta foi pausada.');
    render();
  }
  async function retomarGravacao() {
    if (!st.falha) return;
    const ok = st.gravador ? await st.gravador.tentarDeNovo() : true;
    if (!ok) { anunciar('Ainda não deu para gravar.'); render(); return; }
    const lac = st.dados.sessao.lacunas[st.dados.sessao.lacunas.length - 1];
    lac.fim_mono_ms = Math.round(st.relogio.mono()); lac.fim_utc_ms = Date.now();
    st.falha = null;
    salvandoMeta = true; evento('gravacao_retomada', `lacuna ${lac.id}: sem coleta entre ${lac.inicio_mono_ms} e ${lac.fim_mono_ms} ms`); salvandoMeta = false;
    if (!(await salvarMeta())) { render(); return; }
    try { await coletor.iniciar({ beacons: st.dados.beacons, aoAmostra, aoEvento: evento, aoAmbiguidade }); } catch (e) { st.erro = e.message; }
    anunciar('Gravação retomada.');
    render();
  }
  function aoAmostra(s) {
    const d = st.dados;
    if (!d) return;
    const a = {
      seq: ++st.seq, id_rodada: d.rodadas[d.rodadas.length - 1].id, id_ponto: st.ponto ? st.ponto.id : null, id_beacon: s.id_beacon,
      mono_ms: Math.round(s.mono_ms * 10) / 10, utc_ms: s.utc_ms,
      rssi_dbm: s.rssi_dbm, potencia_1m_anunciada_dbm: s.potencia_1m_anunciada_dbm, tx_power_level_dbm: s.tx_power_level_dbm, formato: s.formato
    };
    st.gravador.receber(a);
    st.recentes.push(a);
    if (st.ponto) st.porPonto[st.ponto.id + ':' + a.id_beacon] = (st.porPonto[st.ponto.id + ':' + a.id_beacon] || 0) + 1;
  }
  function aoAmbiguidade(id, radios) {
    st.dados.sessao.bloqueios.push({ tipo: 'identidade_ambigua', beacon: id, radios, rodada: st.dados.rodadas[st.dados.rodadas.length - 1].id, mono_ms: Math.round(st.relogio.mono()) });
    evento('identidade_ambigua', `Beacon ${id}: a mesma identidade veio de ${radios} rádios diferentes. Rodada bloqueada até conferir.`);
    anunciar(`Atenção: identidade ambígua no beacon ${id}.`);
    render();
  }

  // ---------- sessão ----------
  function novoId() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `S${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${Math.random().toString(16).slice(2, 6)}`;
  }
  async function aparelho() {
    if (arquivos && arquivos.informacoes) {
      try { const i = await arquivos.informacoes(); return { ...i, origem: 'plugin nativo NaviArquivos' }; } catch (e) { /* cai no userAgent */ }
    }
    return { user_agent: navigator.userAgent, origem: 'userAgent (plugin nativo indisponível)' };
  }
  async function iniciarSessao() {
    const v = T.validarCadastro(st.cadastro);
    if (v.erros.length) { st.erro = v.erros.join(' '); render(); return; }
    if (st.pararDescoberta) await pararDescoberta();
    const id = novoId(), agoraUtc = Date.now();
    st.relogio = criarRelogio();
    st.seq = 0; st.recentes = []; st.porPonto = {}; st.ponto = null; st.falha = null; st.erro = '';
    st.dados = {
      esquema: T.ESQUEMA,
      sessao: {
        id, estado: 'em_andamento', ficticio: !!window.NAVI_TESTES_FICTICIOS, criada_utc_ms: agoraUtc, finalizada_utc_ms: null,
        sessao_anterior: st.continuarDe || null,
        relogio: { referencia_utc_ms: agoraUtc, descricao: 'mono_ms = ms desde o início desta sessão (relógio monotônico, um trecho contínuo); se o app fechar, a sessão é lacrada como interrompida e a coleta segue numa sessão nova ligada' },
        janela_s: T.LINHA_BASE_PADRAO.janela_s,
        linha_base: { ...T.LINHA_BASE_PADRAO, observacao: 'hipótese inicial, não calibrada' },
        ambiente: txt($('tb-ambiente').value) || null, observacoes: txt($('tb-obs-sessao').value) || null,
        aparelho: await aparelho(), app: { versao_app: window.NAVI_VERSAO_APP || 'desconhecida', modo_testes: T.ESQUEMA },
        scan: { plugin: '@capacitor-community/bluetooth-le 8', modo: 'SCAN_MODE_LOW_LATENCY (2)', allow_duplicates: true,
          filtro_android: 'manufacturerData Apple 0x004C, prefixo 02 15 + UUID de A e B', corte_no_app: 'nenhum (todas as leituras são gravadas)',
          horario: 'chegada ao app (o plugin não repassa o horário do rádio)' },
        gravacao: { banco: armazem.persistente ? `IndexedDB do app, versão ${armazem.versao}, durabilidade strict` : 'só memória: ' + armazem.motivo, limite_fila: 5000, intervalo_ms: 250, armazenamento_persistente: st.persistencia },
        tela_sempre_ligada: 'nao_disponivel', bloqueios: [], lacunas: [], contagem_parcial: null, contagens: null
      },
      beacons: JSON.parse(JSON.stringify(T.cadastrados(st.cadastro))), // só quem tem identidade (um beacon só também vale)
      rodadas: [{ id: 'R1', inicio_mono_ms: 0, inicio_utc_ms: agoraUtc, observacoes: txt($('tb-obs-rodada') && $('tb-obs-rodada').value) || null }],
      pontos: [], eventos: []
    };
    // a sessão é gravada ANTES de ligar o scan: se o app fechar logo depois, ela já pode ser recuperada
    st.dados.eventos.push({ seq: 1, tipo: 'sessao_iniciada', mono_ms: 0, utc_ms: agoraUtc, detalhe: st.continuarDe ? `continua a sessão ${st.continuarDe}` : '' });
    try { await armazem.salvarSessao(st.dados); }
    catch (e) { st.erro = 'Não deu para gravar a sessão no aparelho (' + (e.message || e) + '). Libere espaço e tente de novo.'; st.dados = null; render(); return; }
    st.continuarDe = null;
    st.gravador = ARM.criarGravador({ armazem, sessaoId: id, aoFalha: (m, e) => pausarGravacao(m, e) });
    if (arquivos && arquivos.manterTelaLigada) {
      try { await arquivos.manterTelaLigada({ ligada: true }); st.dados.sessao.tela_sempre_ligada = 'ativa'; } catch (e) { /* */ }
    }
    try { await coletor.iniciar({ beacons: st.dados.beacons, aoAmostra, aoEvento: evento, aoAmbiguidade }); }
    catch (e) { st.erro = e.message; evento('erro_scan', e.message); }
    await salvarMeta();
    timerContagem = setInterval(() => { if (st.dados && !st.falha) { st.dados.sessao.contagem_parcial = { ...contagem(), utc_ms: Date.now() }; salvarMeta(); } }, 5000);
    anunciar('Sessão iniciada.');
    render();
  }
  const contagem = () => { const g = st.gravador.estado(); return { recebidas: g.recebidas, gravadas: g.gravadas, na_fila: g.na_fila }; };
  async function finalizarSessao() {
    const d = st.dados;
    if (st.ponto) encerrarPonto();
    await coletor.parar();
    if (!(await st.gravador.drenar())) {
      st.erro = `Ainda há ${st.gravador.estado().na_fila} amostras sem gravar. Resolva a gravação ("Tentar gravar de novo") antes de finalizar.`;
      render(); return;
    }
    const g = st.gravador.estado();
    let noBanco;
    try { noBanco = await armazem.contarAmostras(d.sessao.id); } catch (e) { noBanco = null; }
    d.sessao.estado = 'completa';
    d.sessao.finalizada_utc_ms = Date.now();
    salvandoMeta = true; evento('sessao_finalizada', ''); salvandoMeta = false;
    d.sessao.contagens = {
      recebidas: g.recebidas, gravadas: g.gravadas, amostras_no_banco: noBanco, pontos: d.pontos.length, eventos: d.eventos.length, lacunas: d.sessao.lacunas.length,
      conferido: g.recebidas === g.gravadas && g.gravadas === noBanco ? 'sim' : 'nao'
    };
    d.sessao.gravacao_medida = { lotes: g.lotes, atraso_ms_mediana: g.atraso_ms_mediana, atraso_ms_p95: g.atraso_ms_p95, atraso_ms_max: g.atraso_ms_max, meta_ms: 1000 };
    if (!(await salvarMeta())) { d.sessao.estado = 'em_andamento'; d.sessao.finalizada_utc_ms = null; st.erro = 'Não deu para selar a sessão no aparelho. Tente finalizar de novo.'; render(); return; }
    clearInterval(timerContagem); timerContagem = null;
    st.gravador.parar();
    if (arquivos && arquivos.manterTelaLigada) { try { await arquivos.manterTelaLigada({ ligada: false }); } catch (e) { /* */ } }
    const id = d.sessao.id;
    st.dados = null; st.ponto = null; st.relogio = null; st.gravador = null;
    anunciar('Sessão finalizada. Exporte o backup.');
    await abrirRevisao(id);
  }
  /** Sessão que ficou "em andamento" porque o app fechou: lacrada como interrompida, com a lacuna explícita. */
  async function recuperar(id) {
    const d = await armazem.carregar(id);
    if (!d) return;
    const s = d.sessao;
    const maior = (ini, lista, f) => lista.reduce((m, x) => { const v = f(x); return typeof v === 'number' && isFinite(v) && v > m ? v : m; }, ini);
    // reduce, não Math.max(...): uma sessão longa tem amostras demais para virar argumentos
    const ultimo = maior(maior(maior(0, d.amostras, a => a.mono_ms), d.eventos, e => e.mono_ms), d.pontos, p => p.inicio_mono_ms);
    const ultimoUtc = maior(maior(s.criada_utc_ms, d.amostras, a => a.utc_ms), d.eventos, e => e.utc_ms);
    // ponto aberto: termina 1 ms depois do último registro (intervalo [início, fim)) e fica marcado como interrompido
    for (const p of d.pontos) if (p.fim_mono_ms == null) { p.fim_mono_ms = Math.floor(ultimo) + 1; p.fim_utc_ms = null; p.interrompido = 'sim'; }
    s.lacunas = s.lacunas || [];
    for (const l of s.lacunas) if (l.fim_mono_ms == null) l.observacao = 'a coleta não foi retomada antes do app fechar';
    const cp = s.contagem_parcial;
    s.lacunas.push({
      id: 'LC' + (s.lacunas.length + 1), tipo: 'app_fechou', motivo: 'o app fechou ou o celular reiniciou durante a coleta',
      inicio_mono_ms: ultimo, inicio_utc_ms: ultimoUtc, fim_mono_ms: null, fim_utc_ms: null,
      amostras_perdidas: 'desconhecido: anúncios recebidos e ainda na fila no momento da queda não foram gravados',
      ultima_contagem_salva: cp || null
    });
    s.estado = 'interrompida';
    s.fim_coleta_utc_ms = ultimoUtc;
    s.lacrada_utc_ms = Date.now();
    s.contagens = { recebidas: 'desconhecido', gravadas: d.amostras.length, amostras_no_banco: d.amostras.length, pontos: d.pontos.length, eventos: d.eventos.length + 1, lacunas: s.lacunas.length, conferido: 'nao (sessão interrompida)' };
    d.eventos.push({ seq: d.eventos.length + 1, tipo: 'sessao_recuperada', mono_ms: null, utc_ms: Date.now(), detalhe: 'lacrada como interrompida depois que o app fechou; o relógio monotônico não continua nesta sessão' });
    try { await armazem.salvarSessao(d); } catch (e) { st.erro = 'Não deu para lacrar a sessão: ' + e.message; render(); return; }
    anunciar(`Sessão ${id} recuperada como interrompida.`);
    await abrirRevisao(id);
  }
  function continuarEmNova(id, ambiente) {
    st.continuarDe = id;
    st.revisao = null;
    render().then(() => { const a = $('tb-ambiente'); if (a && ambiente && !a.value) a.value = ambiente; const h = $('tb-ses-t'); if (h) h.focus(); });
  }
  function novaRodada() {
    const d = st.dados;
    if (st.ponto) encerrarPonto();
    const n = d.rodadas.length + 1;
    d.rodadas.push({ id: 'R' + n, inicio_mono_ms: Math.round(st.relogio.mono()), inicio_utc_ms: Date.now(), observacoes: txt($('tb-obs-rodada').value) || null });
    $('tb-obs-rodada').value = '';
    evento('rodada_iniciada', 'R' + n);
    anunciar(`Rodada ${n} iniciada.`);
    render();
  }

  // ---------- pontos ----------
  const CAMPOS = ['cenario', 'rotulo', 'beacons_ligados', 'beacon_referencia', 'andar_real', 'andar_origem', 'andar_destino', 'duracao_planejada_s', 'altura_celular_m', 'obstaculo', 'material', 'espessura_cm', 'orientacao_celular', 'posicao_celular', 'movimento', 'observacoes'];
  const NUMERICOS = ['duracao_planejada_s', 'altura_celular_m', 'espessura_cm'];
  function lerFormulario() {
    const p = {};
    for (const c of CAMPOS) { const el = $('tb-' + c); if (el) p[c] = NUMERICOS.includes(c) ? numero(el.value) : (txt(el.value) || null); }
    p.distancias = {};
    for (const id of ['A', 'B']) p.distancias[id] = { h: numero($(`tb-dh-${id}`).value), v: numero($(`tb-dv-${id}`).value), d: numero($(`tb-dd-${id}`).value) };
    return p;
  }
  function preencherFormulario(p) {
    for (const c of CAMPOS) { const el = $('tb-' + c); if (el && c !== 'observacoes') el.value = p[c] == null ? '' : String(p[c]); }
    for (const id of ['A', 'B']) { const d = (p.distancias || {})[id] || {}; $(`tb-dh-${id}`).value = d.h ?? ''; $(`tb-dv-${id}`).value = d.v ?? ''; $(`tb-dd-${id}`).value = d.d ?? ''; }
  }
  function proximoId(prefixo) {
    const n = st.dados.pontos.filter(p => p.id.startsWith(prefixo)).length + 1;
    return prefixo + String(n).padStart(3, '0');
  }
  function marcar(tipo) {
    const d = st.dados;
    if (st.ponto) encerrarPonto();
    const f = lerFormulario();
    const agora = Math.round(st.relogio.mono());
    const p = { ...f, id: proximoId(tipo === 'ponto' ? 'P' : tipo === 'transicao' ? 'T' : 'C'), tipo, id_rodada: d.rodadas[d.rodadas.length - 1].id,
      inicio_mono_ms: agora, inicio_utc_ms: Date.now(), fim_mono_ms: null, fim_utc_ms: null };
    if (tipo === 'transicao') p.cenario = p.cenario || 'transicao';
    if (tipo === 'chegada') { p.fim_mono_ms = agora; p.fim_utc_ms = p.inicio_utc_ms; p.andar_real = f.andar_destino || f.andar_real; }
    d.pontos.push(p);
    if (tipo !== 'chegada') st.ponto = p;
    evento(tipo === 'chegada' ? 'chegada_marcada' : tipo + '_iniciado', p.id + (p.rotulo ? ' ' + p.rotulo : ''));
    anunciar(tipo === 'chegada' ? `Chegada ao andar ${p.andar_real || ''} marcada.` : `${p.id} iniciado.`);
    render();
  }
  function encerrarPonto() {
    const p = st.ponto;
    if (!p) return;
    p.fim_mono_ms = Math.round(st.relogio.mono()); p.fim_utc_ms = Date.now();
    const obs = txt($('tb-observacoes') && $('tb-observacoes').value);
    if (obs) p.observacoes = obs;
    st.ponto = null;
    evento('ponto_encerrado', `${p.id}: ${((p.fim_mono_ms - p.inicio_mono_ms) / 1000).toFixed(1)} s`);
    render();
  }

  // ---------- cadastro ----------
  async function comecarDescoberta() {
    st.erro = ''; st.descobertos = [];
    try { st.pararDescoberta = await coletor.descobrir(l => { st.descobertos = l; desenharDescobertos(); }); }
    catch (e) { st.erro = e.message; }
    render();
  }
  async function pararDescoberta() { if (st.pararDescoberta) { const p = st.pararDescoberta; st.pararDescoberta = null; await p(); } render(); }
  function usarComo(id, i) {
    const v = st.descobertos[i];
    if (!v) return;
    const b = beacon(id);
    Object.assign(b, { formato: 'ibeacon', uuid: v.uuid.toUpperCase(), major: v.major, minor: v.minor, potencia_1m_anunciada_dbm: v.potencia_1m_anunciada_dbm, tx_power_level_dbm: v.tx_power_level_dbm });
    salvarCadastro();
    anunciar(`Beacon ${id}: major ${v.major}, minor ${v.minor}.`);
    render();
  }
  function lerCadastroDaTela() {
    for (const b of st.cadastro) {
      for (const c of ['andar', 'posicao', 'modelo', 'potencia_configurada', 'bateria', 'observacoes']) { const el = $(`tb-${b.id}-${c}`); if (el) b[c] = txt(el.value) || null; }
      for (const c of ['altura_m', 'intervalo_anuncio_ms']) { const el = $(`tb-${b.id}-${c}`); if (el) b[c] = numero(el.value); }
    }
    salvarCadastro();
  }
  async function diagnosticar() {
    st.erro = ''; st.diagnostico = 'rodando'; render();
    try { st.diagnostico = await coletor.diagnosticarFormatos(10000); } catch (e) { st.erro = e.message; st.diagnostico = null; }
    render();
  }

  // ---------- revisão ----------
  async function abrirRevisao(id) {
    const d = await armazem.carregar(id);
    if (!d) { st.erro = 'Sessão não encontrada no aparelho.'; render(); return; }
    const an = T.analisar(d);
    st.revisao = { dados: d, analise: an, importada: false, copias: [], analises: 0 };
    // replay: as decisões ficam guardadas à parte, com a versão da regra, sem tocar no bruto
    try {
      const sha = await B.conteudoBrutoSha(d);
      const decs = B.decisoes(d, an);
      const versoes = [B.REGRA_ATUAL, B.versaoSombra(an.parametros)];
      await armazem.salvarAnalise({ id: `AN-${id}-${sha.slice(0, 16)}-${versoes.join('+')}`, sessao_id: id, versoes_regra: versoes, parametros: an.parametros,
        conteudo_bruto_sha256: sha, origem: 'replay sobre o bruto guardado neste aparelho', gerada_utc_ms: Date.now(), decisoes: decs });
    } catch (e) { /* a análise é refeita na próxima abertura */ }
    await atualizarCopias();
    render();
    const h = $('tb-revisao-titulo'); if (h) h.focus();
  }
  async function atualizarCopias() {
    const r = st.revisao;
    if (!r || r.importada) return;
    try { r.copias = await armazem.listarCopias(r.dados.sessao.id); r.analises = (await armazem.listarAnalises(r.dados.sessao.id)).length; } catch (e) { /* */ }
  }

  // ---------- backup ----------
  async function sha256(bytes) { return B.sha256(bytes); }
  function base64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  /** Retrato consistente da sessão. Se ela está coletando, primeiro grava tudo o que está na fila. */
  async function retrato(id) {
    if (st.dados && st.dados.sessao.id === id) {
      if (!(await st.gravador.drenar())) throw new Error('há amostras na fila que não puderam ser gravadas; resolva a gravação primeiro');
      if (!(await salvarMeta())) throw new Error('não deu para gravar os metadados');
    }
    const d = await armazem.carregar(id);
    if (!d) throw new Error('sessão não encontrada no aparelho');
    return d;
  }
  /** Gera o ZIP, confere o ZIP inteiro e só então oferece para copiar pelo seletor do Android. */
  async function exportarBackup(id) {
    if (st.ocupado) return;
    if (!arquivos || !arquivos.salvar) { st.erro = 'Exportar só funciona no app Android (seletor de arquivos do sistema).'; render(); return; }
    st.ocupado = true; st.erro = ''; render();
    try {
      const d = await retrato(id);
      const { arquivos: arqs, manifesto } = await B.montarPacote(d);
      const bytes = Z.zipar(arqs);
      const v = await B.validarPacote(bytes);
      if (!v.ok) throw new Error('o pacote gerado não passou na conferência: ' + v.erros.join(' '));
      const nome = `navi-ble-${manifesto.sessao_id}-${manifesto.pacote_id}.zip`;
      const resumo = B.resumoParaPlanilha(manifesto);
      await armazem.registrarCopia({ sessao_id: id, pacote_id: manifesto.pacote_id, sha256_zip: v.sha256_zip, bytes: bytes.length, nome_arquivo: nome, estado: 'gerado', parcial: manifesto.parcial, utc_ms: Date.now(), resumo });
      st.pacote = { sessao_id: id, pacote_id: manifesto.pacote_id, nome, bytes, sha256_zip: v.sha256_zip, resumo };
      st.ocupado = false;
      await salvarCopia();
    } catch (e) { st.erro = 'Backup não gerado: ' + ((e && e.message) || e); st.ocupado = false; render(); }
  }
  /** Copia o MESMO pacote para um destino escolhido no seletor; o arquivo salvo é reaberto e conferido. */
  async function salvarCopia() {
    const pk = st.pacote;
    if (!pk || st.ocupado) return;
    st.ocupado = true; render();
    let res;
    try { res = await arquivos.salvar({ nome: pk.nome, mime: 'application/zip', base64: base64(pk.bytes) }); }
    catch (e) { st.erro = 'A cópia falhou (' + (e.message || e) + '). O backup gerado continua no celular; tente outro destino.'; st.ocupado = false; render(); return; }
    st.ocupado = false;
    if (!res || !res.salvo) { anunciar('Cópia cancelada: ainda não verificada fora do app.'); await atualizarCopias(); render(); return; }
    const ok = res.sha256Lido === pk.sha256_zip && res.bytesLidos === pk.bytes.length;
    try {
      await armazem.registrarCopia({ sessao_id: pk.sessao_id, pacote_id: pk.pacote_id, sha256_zip: pk.sha256_zip, bytes: pk.bytes.length, nome_arquivo: res.nome || pk.nome,
        estado: ok ? 'destino_conferido' : 'destino_nao_confere', sha256_lido: res.sha256Lido || null, utc_ms: Date.now(), resumo: pk.resumo });
    } catch (e) { /* a conferência continua valendo na tela */ }
    anunciar(ok ? 'Cópia salva, reaberta e conferida.' : 'Atenção: a cópia salva não confere com o backup. Salve de novo.');
    await atualizarCopias();
    render();
  }
  async function copiarTexto(t, rotulo) {
    let ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; } catch (e) {
      const a = document.createElement('textarea'); a.value = t; a.setAttribute('readonly', ''); a.style.position = 'fixed'; a.style.opacity = '0';
      document.body.appendChild(a); a.select();
      try { ok = document.execCommand('copy'); } catch (x) { ok = false; }
      a.remove();
    }
    anunciar(ok ? `${rotulo} copiado.` : `Não deu para copiar ${rotulo}; selecione o texto na tela.`);
  }
  async function exportarPlanilha(qual) {
    const r = st.revisao;
    if (!r || st.ocupado) return;
    if (!arquivos || !arquivos.salvar) { st.erro = 'Exportar só funciona no app Android (seletor de arquivos do sistema).'; render(); return; }
    st.ocupado = true; st.erro = '';
    const arq = B.planilha(r.dados, r.analise)[B.PLANILHA[qual]];
    const bytes = Z.utf8(arq), nome = `navi-${r.dados.sessao.id}-${qual}_sheets.csv`;
    let res;
    try { res = await arquivos.salvar({ nome, mime: 'text/csv', base64: base64(bytes) }); }
    catch (e) { st.erro = e.message || String(e); st.ocupado = false; render(); return; }
    st.ocupado = false;
    if (!res || !res.salvo) { anunciar('Exportação cancelada.'); render(); return; }
    const ok = res.sha256Lido === await sha256(bytes) && res.bytesLidos === bytes.length;
    r.planilha = { ...(r.planilha || {}), [qual]: ok ? 'conferido' : 'nao_confere' };
    anunciar(ok ? `${qual}_sheets.csv salvo e conferido.` : `Atenção: ${qual}_sheets.csv salvo não confere. Exporte de novo.`);
    render();
  }

  // ---------- conferir e importar ----------
  async function lerArquivo(arquivo) { return new Uint8Array(await arquivo.arrayBuffer()); }
  /** Confere um ZIP escolhido pelo seletor, sem restaurar. A origem (Drive, computador) é a que a pessoa declara. */
  async function conferirZip(arquivo) {
    st.erro = ''; st.importacao = null;
    const origem = ($('tb-origem') && $('tb-origem').value) || 'outro';
    const v = await B.validarPacote(await lerArquivo(arquivo));
    const c = { ok: v.ok, erros: v.erros, sha256_zip: v.sha256_zip, origem, arquivo: arquivo.name, legado: !!v.legado };
    if (v.ok) {
      c.sessao_id = v.manifesto.sessao_id; c.pacote_id = v.manifesto.pacote_id; c.amostras = v.manifesto.contagens.amostras; c.estado = v.manifesto.estado;
      const conhecidas = await armazem.copiasPorSha(v.sha256_zip).catch(() => []);
      c.conhecido = conhecidas.length > 0;
      if (c.conhecido) {
        await armazem.registrarCopia({ sessao_id: c.sessao_id, pacote_id: c.pacote_id, sha256_zip: v.sha256_zip, bytes: null, nome_arquivo: arquivo.name,
          estado: origem === 'drive' ? 'drive_conferido' : 'copia_conferida', origem_declarada: origem, utc_ms: Date.now(), resumo: B.resumoParaPlanilha(v.manifesto) }).catch(() => {});
      }
    }
    st.conferencia = c;
    anunciar(v.ok ? 'ZIP conferido: íntegro.' : 'ZIP com problema: veja os detalhes.');
    if (st.revisao) await atualizarCopias();
    render();
  }
  /** Restaura um backup: tudo é conferido antes; grava numa transação só; nunca sobrescreve nem duplica. */
  async function importar(arquivo) {
    st.erro = ''; st.conferencia = null;
    const v = await B.validarPacote(await lerArquivo(arquivo));
    if (v.legado && v.dados) {
      st.importacao = { tipo: 'legado', mensagem: v.erros[0] };
      st.revisao = { dados: v.dados, analise: T.analisar(v.dados), importada: true, copias: [] };
      render(); return;
    }
    if (!v.ok) { st.importacao = { tipo: 'invalido', mensagem: 'Nada foi gravado. O backup não passou na conferência:', erros: v.erros }; render(); return; }
    const id = v.manifesto.sessao_id;
    const local = await armazem.carregar(id);
    if (local) {
      const shaLocal = await B.conteudoBrutoSha(local);
      st.importacao = shaLocal === v.manifesto.conteudo_bruto_sha256
        ? { tipo: 'ja_existe', mensagem: `A sessão ${id} já está neste celular com o mesmo conteúdo. Nada foi duplicado.` }
        : { tipo: 'conflito', mensagem: `Conflito: a sessão ${id} já existe neste celular com conteúdo diferente. Nada foi alterado. Confira as duas cópias antes de decidir.`,
          erros: [`SHA-256 do bruto neste celular: ${shaLocal}`, `SHA-256 do bruto no pacote ${v.manifesto.pacote_id}: ${v.manifesto.conteudo_bruto_sha256}`] };
      render(); return;
    }
    const d = v.dados, an = T.analisar(d), decs = B.decisoes(d, an), versoes = [B.REGRA_ATUAL, B.versaoSombra(an.parametros)];
    const { amostras, ...meta } = d;
    try {
      await armazem.restaurar({
        meta, amostras,
        analise: { id: `AN-${id}-${v.manifesto.conteudo_bruto_sha256.slice(0, 16)}-${versoes.join('+')}`, sessao_id: id, versoes_regra: versoes, parametros: an.parametros,
          conteudo_bruto_sha256: v.manifesto.conteudo_bruto_sha256, origem: `replay sobre o bruto restaurado do pacote ${v.manifesto.pacote_id}`, gerada_utc_ms: Date.now(), decisoes: decs },
        pacote: { pacote_id: v.manifesto.pacote_id, sessao_id: id, sha256_zip: v.sha256_zip, conteudo_bruto_sha256: v.manifesto.conteudo_bruto_sha256, restaurado_utc_ms: Date.now(), arquivo: arquivo.name }
      });
    } catch (e) { st.importacao = { tipo: 'invalido', mensagem: 'A restauração falhou e o banco ficou como estava: ' + ((e && e.message) || e) }; render(); return; }
    // demonstração: relê do banco e confere contagens e o conteúdo bruto com o manifesto
    const depois = await armazem.carregar(id);
    const shaDepois = depois ? await B.conteudoBrutoSha(depois) : '';
    const confere = shaDepois === v.manifesto.conteudo_bruto_sha256 && depois.amostras.length === v.manifesto.contagens.amostras;
    st.importacao = confere
      ? { tipo: 'restaurada', mensagem: `Sessão ${id} restaurada e conferida: ${depois.amostras.length} amostras e ${depois.pontos.length} pontos; o conteúdo bruto relido do banco é idêntico ao do pacote (SHA-256 ${shaDepois.slice(0, 16)}…). A análise foi refeita sobre o bruto restaurado.` }
      : { tipo: 'invalido', mensagem: `Atenção: a sessão ${id} foi gravada, mas a releitura não confere com o pacote. Não use esta cópia; mantenha o ZIP.` };
    await abrirRevisao(id);
  }
  async function apagarSessao(id) {
    const cs = await armazem.listarCopias(id).catch(() => []);
    const d = await armazem.carregar(id).catch(() => null);
    const fora = d && copiasAtuais(cs, d).some(c => c.estado === 'drive_conferido' || c.estado === 'copia_conferida');
    if (!window.confirm(`Apagar a sessão ${id} deste celular?${fora ? '' : '\n\nATENÇÃO: nenhuma cópia fora do celular foi conferida ainda.'} Só faça isso depois de exportar e conferir as cópias.`)) return;
    await armazem.apagar(id);
    if (st.revisao && st.revisao.dados.sessao.id === id) st.revisao = null;
    if (st.pacote && st.pacote.sessao_id === id) st.pacote = null;
    render();
  }
  async function sairDoModo() {
    if (st.dados) { await finalizarSessao(); if (st.dados) return; }
    if (st.pararDescoberta) await pararDescoberta();
    await coletor.parar();
    gravarLS(CHAVE_MODO, null);
    location.href = 'beacons.html';
  }

  // ---------- desenho ----------
  function htmlGravacao() {
    if (!st.gravador) return '';
    const g = st.gravador.estado();
    return `<li><span>Gravação desta sessão</span><b class="${g.pausado ? 'tb-erro' : 'tb-ok'}">${g.pausado ? 'PAUSADA' : 'gravando'}</b></li>
      <li><span>Recebidas</span><b>${g.recebidas}</b></li>
      <li><span>Gravadas no aparelho</span><b>${g.gravadas}</b></li>
      <li><span>Na fila (ainda NÃO gravadas)</span><b class="${g.na_fila ? 'tb-erro' : ''}">${g.na_fila}</b></li>
      <li><span>Atraso até gravar (medido)</span><b>${g.atraso_ms_ultimo == null ? '—' : `último ${fmt(g.atraso_ms_ultimo, 0)} ms · máx ${fmt(g.atraso_ms_max, 0)} ms`}</b></li>`;
  }
  function htmlSituacao() {
    const s = st.situacao || {}, e = coletor.estado();
    const linha = (rot, ok, txtOk, txtNao) => `<li><span>${rot}</span><b class="${ok ? 'tb-ok' : 'tb-erro'}">${ok ? txtOk : txtNao}</b></li>`;
    const livre = st.espaco ? Math.max(0, st.espaco.cota - st.espaco.usado) / 1048576 : null;
    return `<section class="tb-cartao" aria-labelledby="tb-sit-t"><h2 id="tb-sit-t">Situação</h2>
      <ul class="tb-linhas">
        ${linha('Bluetooth', s.bluetooth, 'ligado', 'desligado')}
        ${linha('Localização do celular', s.localizacao, 'ligada', 'desligada')}
        ${linha('Permissão', s.permissao === 'permitida', 'permitida', s.permissao === 'negada' ? 'negada' : 'ainda não pedida')}
        ${linha('Scan', e.escaneando && !e.pausado, e.coletando ? 'coletando' : 'ligado', e.pausado ? 'pausado: ' + esc(e.motivos.join(', ')) : 'desligado')}
        <li><span>Banco do aparelho</span><b class="${armazem.persistente ? 'tb-ok' : 'tb-erro'}">${armazem.persistente ? 'IndexedDB do app (gravação confirmada em disco)' : 'só memória: ' + esc(armazem.motivo)}</b></li>
        ${livre != null ? `<li><span>Espaço disponível para o app</span><b class="${livre < 50 ? 'tb-erro' : ''}">~${fmt(livre, 0)} MB</b></li>` : ''}
        ${htmlGravacao()}
      </ul>
      <p class="texto-2">Anúncios de A/B ouvidos pelo scan: ${e.recebidos} · outros iBeacons (não gravados): ${e.terceiros} · erros: ${e.erros}${e.ultimoErro ? ' (' + esc(e.ultimoErro) + ')' : ''}</p>
      <p class="texto-2"><b>Os dados ficam só neste celular.</b> Desinstalar o app ou "Limpar dados" apaga todas as sessões. Antes disso, ou de trocar de celular, tenha pelo menos uma cópia do backup fora do aparelho, conferida.</p>
      ${livre != null && livre < 50 ? '<p class="tb-erro">Pouco espaço livre: libere espaço antes de coletar.</p>' : ''}
      <div class="tb-botoes">
        ${s.permissao !== 'permitida' ? '<button type="button" class="btn" data-acao="permitir">Pedir permissão</button>' : ''}
        ${!s.bluetooth ? '<button type="button" class="btn" data-acao="bluetooth">Ligar o Bluetooth</button>' : ''}
        ${!s.localizacao ? '<button type="button" class="btn" data-acao="localizacao">Ligar a localização</button>' : ''}
      </div></section>`;
  }
  function htmlFalha() {
    if (!st.falha) return '';
    const g = st.gravador ? st.gravador.estado() : { na_fila: 0 };
    return `<div class="faixa-aviso" role="alert"><p><b>A gravação parou: ${esc(MOTIVOS[st.falha.motivo] || st.falha.motivo)}.</b> A coleta foi pausada e a lacuna ficou registrada.
      O que já estava gravado está preservado. <span id="tb-na-fila">${g.na_fila}</span> amostras recebidas estão na memória, ainda NÃO gravadas: não feche o app.
      ${st.falha.motivo === 'espaco_insuficiente' ? 'Libere espaço no celular e toque em "Tentar gravar de novo".' : 'Toque em "Tentar gravar de novo".'}</p>
      <p class="texto-2">Detalhe técnico: ${esc(st.falha.detalhe)}</p>
      <button type="button" class="btn btn-primario" data-acao="tentar-gravar">Tentar gravar de novo</button></div>`;
  }
  function htmlRecuperar(lista, restauradas) {
    const pendentes = lista.filter(s => B.estadoDe(s) === 'em_andamento' && (!st.dados || s.id !== st.dados.sessao.id) && !restauradas.has(s.id));
    if (!pendentes.length) return '';
    return `<section class="tb-cartao" aria-labelledby="tb-rec-t"><h2 id="tb-rec-t">Sessão não finalizada</h2>
      ${pendentes.map(s => `<div class="faixa-aviso" role="alert"><p>A sessão <b>${esc(s.id)}</b>${s.ambiente ? ' (' + esc(s.ambiente) + ')' : ''} não foi finalizada: o app provavelmente fechou durante a coleta.
        O que foi gravado está guardado. Recupere para lacrá-la como <b>interrompida</b>, com a lacuna explícita; depois dá para continuar numa sessão nova ligada a ela.</p>
        <button type="button" class="btn btn-primario" data-acao="recuperar" data-sessao="${esc(s.id)}">Recuperar ${esc(s.id)} como interrompida</button></div>`).join('')}
    </section>`;
  }
  function htmlBeaconCadastro(b) {
    const campo = (c, rot, tipo = 'text', extra = '') => `<label class="tb-campo"><span>${rot}</span><input id="tb-${b.id}-${c}" type="${tipo}" ${extra} value="${esc(b[c] == null ? '' : b[c])}"></label>`;
    return `<fieldset class="tb-beacon"><legend>Beacon ${b.id}</legend>
      <p class="tb-id">${b.uuid ? `UUID ${esc(b.uuid)}<br>major ${b.major} · minor ${b.minor} · potência a 1 m anunciada ${fmt(b.potencia_1m_anunciada_dbm, 0)} dBm` : '<b>Sem identidade.</b> Ligue só este beacon, toque em "Procurar beacons" e escolha "Usar como ' + b.id + '".'}</p>
      ${campo('andar', 'Andar onde está instalado')}
      ${campo('posicao', 'Posição (descrição ou ponto da planta)')}
      ${campo('altura_m', 'Altura do beacon (m)', 'text', 'inputmode="decimal"')}
      ${campo('modelo', 'Modelo')}
      ${campo('potencia_configurada', 'Potência de transmissão configurada (se souber)')}
      ${campo('intervalo_anuncio_ms', 'Intervalo de anúncio configurado (ms, se souber)', 'text', 'inputmode="numeric"')}
      ${campo('bateria', 'Bateria / estado')}
      ${campo('observacoes', 'Observações')}
    </fieldset>`;
  }
  function htmlCadastro() {
    if (st.dados) {
      const linhas = st.dados.beacons.map(b => `<li><b>${b.id}</b>: major ${b.major}, minor ${b.minor}, andar ${esc(b.andar || 'não informado')}</li>`).join('');
      return `<section class="tb-cartao" aria-labelledby="tb-cad-t"><h2 id="tb-cad-t">Beacons A e B</h2><ul>${linhas}</ul><p class="texto-2">O cadastro fica travado durante a sessão. Mudou montagem ou bateria? Anote numa nova rodada.</p></section>`;
    }
    const v = T.validarCadastro(st.cadastro);
    return `<section class="tb-cartao" aria-labelledby="tb-cad-t"><h2 id="tb-cad-t">1. Cadastrar A e B</h2>
      <p>Na bancada, ligue <b>um beacon por vez</b>, procure e escolha "Usar como A" ou "Usar como B". Depois, ligue os dois e confira se aparecem duas identidades diferentes.</p>
      <div class="tb-botoes">${st.pararDescoberta ? '<button type="button" class="btn" data-acao="parar-descoberta">Parar de procurar</button>' : '<button type="button" class="btn btn-primario" data-acao="descobrir">Procurar beacons</button>'}</div>
      <div id="tb-descobertos"></div>
      ${st.cadastro.map(htmlBeaconCadastro).join('')}
      <button type="button" class="btn" data-acao="salvar-cadastro">Salvar dados de A e B</button>
      ${v.erros.length ? `<div class="faixa-aviso" role="alert"><p>${v.erros.map(esc).join('<br>')}</p></div>` : (T.cadastrados(st.cadastro).length === 2 ? '<p class="tb-ok">A e B têm identidades diferentes.</p>' : '')}
      ${v.avisos.length ? `<p class="texto-2">${v.avisos.map(esc).join('<br>')}</p>` : ''}
      <details class="tb-detalhes"><summary>Os beacons não aparecem? Diagnóstico de outros formatos</summary>
        <p class="texto-2">Procura por 10 s <b>sem filtro</b> e mostra só aparelhos bem perto (sinal acima de −65 dBm), sem gravar nada. Use com só um beacon ligado e perto do celular, para ver se ele anuncia em outro formato (ex.: Eddystone). Em celulares mais simples pode pesar.</p>
        <button type="button" class="btn" data-acao="diagnosticar" ${st.diagnostico === 'rodando' ? 'disabled' : ''}>${st.diagnostico === 'rodando' ? 'Procurando…' : 'Diagnosticar por 10 s'}</button>
        ${Array.isArray(st.diagnostico) ? (st.diagnostico.length ? `<ul class="tb-lista">${st.diagnostico.map(x => `<li>Rádio ${x.radio}: ${x.rssi_dbm} dBm, ${x.n} anúncios${x.ibeacon ? ', <b>iBeacon</b>' : ''}${x.nome ? ', nome "' + esc(x.nome) + '"' : ''}${x.empresas.length ? ', empresa(s) ' + esc(x.empresas.join(', ')) : ''}${x.servicos.length ? ', serviço(s) ' + esc(x.servicos.join(', ')) : ''}</li>`).join('')}</ul>` : '<p>Nenhum aparelho perto.</p>') : ''}
      </details>
    </section>`;
  }
  function desenharDescobertos() {
    const el = $('tb-descobertos');
    if (!el) return;
    el.innerHTML = st.descobertos.length ? `<ul class="tb-lista" aria-label="iBeacons ouvidos agora (não gravados)">${st.descobertos.map((v, i) => `<li>
        <span>UUID ${esc(v.uuid)}<br><b>major ${v.major} · minor ${v.minor}</b> · ${v.rssi_dbm} dBm · 1 m anunciado ${fmt(v.potencia_1m_anunciada_dbm, 0)} dBm${v.radios > 1 ? ` · <b class="tb-erro">${v.radios} rádios com esta identidade</b>` : ''}</span>
        <span class="tb-botoes"><button type="button" class="btn" data-acao="usar" data-id="A" data-i="${i}">Usar como A</button><button type="button" class="btn" data-acao="usar" data-id="B" data-i="${i}">Usar como B</button></span></li>`).join('')}</ul>`
      : (st.pararDescoberta ? '<p class="texto-2">Procurando iBeacons…</p>' : '');
  }
  function htmlFormulario() {
    const sel = (c, rot, ops) => `<label class="tb-campo"><span>${rot}</span><select id="tb-${c}">${ops.map(o => `<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('')}</select></label>`;
    const inp = (c, rot, extra = '') => `<label class="tb-campo"><span>${rot}</span><input id="tb-${c}" type="text" ${extra}></label>`;
    const dist = id => `<fieldset class="tb-dist"><legend>Até o beacon ${id} (m, medido com trena)</legend>
      <label class="tb-campo"><span>Horizontal</span><input id="tb-dh-${id}" type="text" inputmode="decimal"></label>
      <label class="tb-campo"><span>Vertical</span><input id="tb-dv-${id}" type="text" inputmode="decimal"></label>
      <label class="tb-campo"><span>Direta (se mediu)</span><input id="tb-dd-${id}" type="text" inputmode="decimal"></label></fieldset>`;
    return `<fieldset class="tb-form"><legend>Verdade de campo do próximo ponto</legend>
      ${sel('cenario', 'Cenário', [['bancada', 'Bancada'], ['controle_sem_beacons', 'Controle: beacons de teste desligados'], ['distancia', 'Distância sem obstáculo'], ['parede', 'Parede / porta / obstáculo'], ['andar', 'Andares'], ['transicao', 'Travessia entre andares'], ['extra', 'Extra (mão, bolso, corpo, outro celular, andando)']])}
      ${inp('rotulo', 'Rótulo do ponto (ex.: "A 2 m", "B andar 2 lateral")')}
      ${sel('beacons_ligados', 'Beacons de teste ligados', [['A;B', 'A e B'], ['A', 'Só A'], ['B', 'Só B'], ['nenhum', 'Nenhum']])}
      ${inp('andar_real', 'Andar real do celular')}
      ${inp('andar_origem', 'Travessia: andar de origem')}
      ${inp('andar_destino', 'Travessia: andar de destino')}
      ${inp('duracao_planejada_s', 'Duração planejada (s)', 'inputmode="numeric" value="30"')}
      ${sel('beacon_referencia', 'Beacon de referência do ponto (vai para distancia_m na planilha)', [['A', 'A'], ['B', 'B']])}
      ${dist('A')}${dist('B')}
      ${inp('altura_celular_m', 'Altura do celular (m)', 'inputmode="decimal"')}
      ${sel('obstaculo', 'Obstáculo entre beacon e celular', [['nenhum', 'Nenhum'], ['porta aberta', 'Porta aberta'], ['porta fechada', 'Porta fechada'], ['parede', 'Parede'], ['laje', 'Laje'], ['corpo', 'Corpo de uma pessoa'], ['outro', 'Outro (descreva)']])}
      ${inp('material', 'Material do obstáculo (se souber)')}
      ${inp('espessura_cm', 'Espessura (cm, se souber)', 'inputmode="decimal"')}
      ${inp('orientacao_celular', 'Orientação do celular (ex.: tela para cima, topo para o beacon)')}
      ${sel('posicao_celular', 'Onde está o celular', [['mesa ou tripé', 'Mesa ou tripé'], ['mão', 'Na mão'], ['bolso', 'No bolso'], ['outro', 'Outro']])}
      ${sel('movimento', 'Movimento', [['parado', 'Parado'], ['andando', 'Andando']])}
      <label class="tb-campo"><span>Observações (podem ser completadas até encerrar o ponto)</span><textarea id="tb-observacoes" rows="2"></textarea></label>
      <button type="button" class="btn" data-acao="repetir-dados">Repetir dados do ponto anterior</button>
    </fieldset>`;
  }
  function htmlSessao() {
    if (!st.dados) {
      return `<section class="tb-cartao" aria-labelledby="tb-ses-t"><h2 id="tb-ses-t" tabindex="-1">2. Sessão de coleta</h2>
        ${st.continuarDe ? `<p class="tb-ok">A nova sessão vai ficar ligada à sessão interrompida ${esc(st.continuarDe)}.</p>` : ''}
        <label class="tb-campo"><span>Ambiente (ex.: corredor do 1º andar, bloco 5)</span><input id="tb-ambiente" type="text"></label>
        <label class="tb-campo"><span>Observações da sessão</span><input id="tb-obs-sessao" type="text"></label>
        <label class="tb-campo"><span>Montagem inicial / bateria (rodada 1)</span><input id="tb-obs-rodada" type="text"></label>
        <p class="texto-2">Durante a sessão, deixe o app aberto e a tela ligada: o scan pausa em segundo plano (a pausa fica registrada). Funciona sem internet.</p>
        <button type="button" class="btn btn-primario" data-acao="iniciar">Iniciar sessão</button></section>`;
    }
    const d = st.dados, rod = d.rodadas[d.rodadas.length - 1];
    const bloq = d.sessao.bloqueios.filter(b => b.rodada === rod.id);
    return `<section class="tb-cartao" aria-labelledby="tb-ses-t"><h2 id="tb-ses-t">Sessão ${esc(d.sessao.id)}</h2>
      ${d.sessao.sessao_anterior ? `<p class="texto-2">Continua a sessão interrompida ${esc(d.sessao.sessao_anterior)}.</p>` : ''}
      ${bloq.length ? `<div class="faixa-aviso" role="alert"><p><b>Rodada ${rod.id} bloqueada:</b> ${bloq.map(b => `identidade de ${b.beacon} veio de ${b.radios} rádios`).join('; ')}. Confira na bancada com um beacon por vez (um beacon que troca de endereço também causa isso).</p></div>` : ''}
      <p>Rodada atual: <b>${rod.id}</b>. Pontos marcados: ${d.pontos.length}.</p>
      <div id="tb-ao-vivo" class="tb-ao-vivo"></div>
      <div id="tb-ponto-atual"></div>
      <div class="tb-botoes">
        <button type="button" class="btn btn-primario" data-acao="ponto" ${st.falha ? 'disabled' : ''}>${st.ponto ? 'Encerrar e marcar novo ponto' : 'Marcar início do ponto'}</button>
        ${st.ponto ? '<button type="button" class="btn" data-acao="encerrar">Encerrar ponto</button>' : ''}
        <button type="button" class="btn" data-acao="transicao" ${st.falha ? 'disabled' : ''}>Marcar início da travessia</button>
        <button type="button" class="btn" data-acao="chegada" ${st.falha ? 'disabled' : ''}>Marcar chegada ao andar</button>
      </div>
      ${htmlFormulario()}
      <label class="tb-campo"><span>Mudou montagem, posição ou bateria? Anote e abra uma nova rodada</span><input id="tb-obs-rodada" type="text"></label>
      <div class="tb-botoes"><button type="button" class="btn" data-acao="rodada">Nova rodada</button>
      <button type="button" class="btn" data-acao="backup" data-sessao="${esc(d.sessao.id)}" ${st.ocupado || st.falha ? 'disabled' : ''}>Exportar backup parcial agora</button>
      <button type="button" class="btn" data-acao="finalizar">Finalizar sessão</button></div>
      ${st.pacote && st.pacote.sessao_id === d.sessao.id ? htmlPacote(st.pacote, []) : ''}
    </section>`;
  }
  function desenharAoVivo() {
    const el = $('tb-ao-vivo');
    if (!el || !st.dados) return;
    const agora = st.relogio.mono();
    st.recentes = st.recentes.filter(a => agora - a.mono_ms <= 10000);
    el.innerHTML = st.dados.beacons.map(b => {
      const r = st.recentes.filter(a => a.id_beacon === b.id), ult = r[r.length - 1];
      const em5 = r.filter(a => agora - a.mono_ms <= 5000).map(a => a.rssi_dbm).filter(x => typeof x === 'number');
      return `<div class="tb-vivo ${ult && agora - ult.mono_ms < 3000 ? 'tb-vivo-ok' : 'tb-vivo-sem'}"><b>${b.id}</b>
        <span>${ult ? `${ult.rssi_dbm == null ? 'sem RSSI' : ult.rssi_dbm + ' dBm'}, há ${((agora - ult.mono_ms) / 1000).toFixed(1)} s` : 'sem sinal nos últimos 10 s'}</span>
        <span>últimos 5 s: ${em5.length} amostras${em5.length ? `, mediana ${fmt(T.mediana(em5))} dBm` : ''}</span></div>`;
    }).join('');
    const sit = $('tb-sit-t') && $('tb-sit-t').parentElement.querySelector('.tb-linhas');
    const nf = $('tb-na-fila'); if (nf && st.gravador) nf.textContent = st.gravador.estado().na_fila;
    if (sit && st.gravador) { const g = st.gravador.estado(); const lis = sit.querySelectorAll('li'); const n = lis.length; if (n >= 4) { lis[n - 4].lastElementChild.textContent = g.recebidas; lis[n - 3].lastElementChild.textContent = g.gravadas; lis[n - 2].lastElementChild.textContent = g.na_fila; lis[n - 1].lastElementChild.textContent = g.atraso_ms_ultimo == null ? '—' : `último ${fmt(g.atraso_ms_ultimo, 0)} ms · máx ${fmt(g.atraso_ms_max, 0)} ms`; } }
    const pa = $('tb-ponto-atual');
    if (pa) {
      const p = st.ponto;
      if (!p) { pa.innerHTML = '<p class="texto-2">Nenhum ponto aberto. As amostras continuam gravadas como "fora de ponto".</p>'; return; }
      const dur = (agora - p.inicio_mono_ms) / 1000, plan = p.duracao_planejada_s || 0;
      const ligados = (p.beacons_ligados || '').split(';').filter(x => x && x !== 'nenhum');
      const poucas = plan && dur >= plan && ligados.some(id => (st.porPonto[p.id + ':' + id] || 0) < 10);
      pa.innerHTML = `<p class="tb-ponto"><b>${esc(p.id)}</b> ${esc(p.rotulo || '')}: ${dur.toFixed(0)} s${plan ? ' de ' + plan + ' s planejados' : ''} ·
        ${st.dados.beacons.map(b => `${b.id}: ${st.porPonto[p.id + ':' + b.id] || 0} amostras`).join(' · ')}${plan && dur >= plan ? ' · <b>tempo planejado atingido</b>' : ''}</p>
        ${poucas ? '<p class="tb-erro">Poucas amostras: prolongue o ponto. A duração real fica registrada; não descarte janelas vazias.</p>' : ''}`;
    }
  }
  const ROTULO_COPIA = {
    gerado: () => 'backup gerado e conferido no celular (ainda não verificado fora dele)',
    destino_conferido: c => `cópia salva em "${esc(c.nome_arquivo)}", reaberta e conferida (SHA-256 igual)`,
    destino_nao_confere: c => `<b class="tb-erro">cópia em "${esc(c.nome_arquivo)}" NÃO confere: salve de novo</b>`,
    copia_conferida: c => `cópia ${c.origem_declarada === 'computador' ? 'no computador ou mídia' : 'em outro lugar'} conferida ao abrir "${esc(c.nome_arquivo)}" (origem declarada por você)`,
    drive_conferido: c => `<b class="tb-ok">cópia no Drive conferida</b> ao abrir "${esc(c.nome_arquivo)}" pelo Drive (origem declarada por você)`
  };
  function htmlPacote(pk, copias) {
    const linha = B.linhaSessao(pk.resumo, pk.sha256_zip);
    const doPacote = copias.filter(c => c.pacote_id === pk.pacote_id);
    return `<div class="tb-pacote" aria-label="Backup ${esc(pk.pacote_id)}">
      <p><b>Backup ${esc(pk.pacote_id)}</b>${pk.resumo && pk.resumo.estado === 'em_andamento' ? ' (parcial)' : ''} · ${pk.bytes.length} bytes</p>
      <p class="texto-2">SHA-256 do ZIP (calculado fora dele):</p><p class="tb-id"><code id="tb-sha">${esc(pk.sha256_zip)}</code></p>
      <div class="tb-botoes">
        <button type="button" class="btn" data-acao="copiar-sha">Copiar SHA-256</button>
        <button type="button" class="btn" data-acao="outra-copia" ${st.ocupado ? 'disabled' : ''}>Salvar outra cópia deste backup</button>
        <button type="button" class="btn" data-acao="copiar-linha">Copiar linha da sessão</button>
      </div>
      <label class="tb-campo"><span>Linha da sessão (aba Sessões; separada por tabulação)</span><textarea id="tb-linha-sessao" rows="2" readonly>${esc(linha)}</textarea></label>
      ${doPacote.length ? `<ul>${doPacote.map(c => `<li>${(ROTULO_COPIA[c.estado] || (() => esc(c.estado)))(c)}</li>`).join('')}</ul>` : ''}
    </div>`;
  }
  /** Só valem as cópias de um backup com o conteúdo ATUAL da sessão (um backup parcial antigo não cobre o que veio depois). */
  const copiasAtuais = (copias, d) => copias.filter(c => c.resumo && c.resumo.estado === B.estadoDe(d.sessao) && c.resumo.contagens && c.resumo.contagens.amostras === d.amostras.length && c.resumo.contagens.pontos === d.pontos.length);
  function htmlProximosPassos(todas, d) {
    const copias = copiasAtuais(todas, d);
    const tem = e => copias.some(c => c.estado === e);
    const item = (ok, t) => `<li>${ok ? '<b class="tb-ok">feito:</b>' : '<b class="tb-erro">falta:</b>'} ${t}</li>`;
    return `<h3>Próximos passos</h3><ol class="tb-passos">
      ${item(copias.length > 0, 'Exportar o backup ZIP.')}
      ${item(tem('drive_conferido'), 'Salvar no Drive privado autorizado e conferir: "Conferir um ZIP", escolhendo o arquivo pelo Drive.')}
      ${item(tem('copia_conferida'), 'Salvar outra cópia num computador ou mídia (pendrive, HD) e conferir também.')}
      <li>Copiar a linha da sessão para a aba Sessões e acrescentar os CSVs nas abas da planilha (a planilha é só cópia para análise).</li>
    </ol>
    <p class="texto-2">Pelo menos uma cópia precisa estar fora do celular, conferida, antes de desinstalar, limpar os dados ou trocar de celular.${todas.length > copias.length ? ' Backups parciais ou de antes da recuperação não contam aqui: exporte de novo.' : ''}</p>`;
  }
  function htmlRevisao() {
    const r = st.revisao;
    if (!r) return '';
    const d = r.dados, an = r.analise, S = d.sessao, estado = B.estadoDe(S);
    const linhas = an.resumoPontos.map(x => `<tr><td>${esc(x.id_ponto)}</td><td>${esc(x.rotulo || '')}</td><td>${x.id_beacon}</td><td>${x.n_amostras}</td><td>${fmt(x.rssi_mediana_dbm)}</td><td>${fmt(x.pct_janelas_com_deteccao, 0)}${typeof x.pct_janelas_com_deteccao === 'number' ? '%' : ''}</td><td>${x.deteccao_com_beacon_desligado === 'sim' ? '<b class="tb-erro">sim</b>' : esc(x.deteccao_com_beacon_desligado)}</td></tr>`).join('');
    const conf = an.confusao.map(c => `<tr><td>${c.regra === 'atual' ? 'regra atual' : 'linha de base (sombra)'}</td><td>${esc(c.cenario)}</td><td>${esc(c.andar_real)}</td><td>${c.janelas_validas}</td><td>${c.acerto}</td><td>${c.andar_errado}</td><td>${c.indefinido}</td><td>${c.sem_sinal}</td></tr>`).join('');
    const lac = (S.lacunas || []).map(l => `<li>${esc(l.id)}: ${esc(l.motivo)} · de ${fmt(l.inicio_mono_ms, 0)} ms até ${l.fim_mono_ms == null ? 'o fim da sessão' : fmt(l.fim_mono_ms, 0) + ' ms'}${l.amostras_perdidas ? ' · amostras perdidas: ' + esc(l.amostras_perdidas) : ''}</li>`).join('');
    const c = S.contagens;
    const pk = st.pacote && st.pacote.sessao_id === S.id ? st.pacote : null;
    const nomeEstado = { completa: 'completa', interrompida: 'interrompida', em_andamento: 'em andamento (parcial)' }[estado] || estado;
    return `<section class="tb-cartao" aria-labelledby="tb-revisao-titulo"><h2 id="tb-revisao-titulo" tabindex="-1">Revisão: ${esc(S.id)}${r.importada ? ' (pacote antigo, só leitura)' : ''}</h2>
      ${S.ficticio ? '<p class="tb-erro"><b>DADOS FICTÍCIOS</b></p>' : ''}
      <p>Estado da coleta: <b>${nomeEstado}</b>${S.sessao_anterior ? ` · continua ${esc(S.sessao_anterior)}` : ''}</p>
      <p>${d.pontos.length} pontos/marcações · ${d.amostras.length} amostras · ${an.janelas.length} janelas de ${an.parametros.janela_s} s · bloqueios: ${(S.bloqueios || []).length}</p>
      ${c ? `<p class="texto-2">Contagens seladas: recebidas ${esc(c.recebidas)} · gravadas ${esc(c.gravadas)} · no banco ${esc(c.amostras_no_banco)} · conferido: ${esc(c.conferido)}${S.gravacao_medida && S.gravacao_medida.atraso_ms_max != null ? ` · atraso até gravar: mediana ${fmt(S.gravacao_medida.atraso_ms_mediana, 0)} ms, máx ${fmt(S.gravacao_medida.atraso_ms_max, 0)} ms (meta 1000 ms)` : ''}</p>` : ''}
      ${lac ? `<div class="faixa-aviso"><p><b>Lacunas:</b></p><ul>${lac}</ul></div>` : ''}
      ${estado === 'interrompida' && !st.dados && !r.importada ? `<button type="button" class="btn btn-primario" data-acao="continuar" data-sessao="${esc(S.id)}">Continuar coleta numa nova sessão ligada</button>` : ''}
      <div class="tb-tabela"><table><caption>Por ponto e beacon</caption><thead><tr><th>Ponto</th><th>Rótulo</th><th>Beacon</th><th>Amostras</th><th>Mediana (dBm)</th><th>Janelas com detecção</th><th>Detecção com beacon desligado</th></tr></thead><tbody>${linhas || '<tr><td colspan="7">Nenhum ponto.</td></tr>'}</tbody></table></div>
      ${conf ? `<div class="tb-tabela"><table><caption>Andares (janelas válidas, inclusive vazias)</caption><thead><tr><th>Regra</th><th>Cenário</th><th>Andar real</th><th>Janelas</th><th>Acerto</th><th>Errado</th><th>Indefinido</th><th>Sem sinal</th></tr></thead><tbody>${conf}</tbody></table></div>` : ''}
      ${r.importada ? '<p class="texto-2">Pacote do formato antigo: revise e, se precisar de backup verificável, exporte de novo a partir do celular que tem a sessão.</p>' : `
      ${htmlProximosPassos(r.copias || [], d)}
      <h3>Backup</h3>
      <p class="texto-2">O ZIP é montado e conferido inteiro antes de o Android perguntar onde salvar. Cada exportação tem nome único e não apaga nada. "Documentos" do celular não é backup: fica no mesmo aparelho.</p>
      <button type="button" class="btn btn-primario" data-acao="backup" data-sessao="${esc(S.id)}" ${st.ocupado ? 'disabled' : ''}>Exportar backup ZIP</button>
      ${pk ? htmlPacote(pk, r.copias || []) : ''}
      ${(r.copias || []).filter(x => !pk || x.pacote_id !== pk.pacote_id).length ? `<details class="tb-detalhes"><summary>Backups anteriores desta sessão</summary><ul>${(r.copias || []).filter(x => !pk || x.pacote_id !== pk.pacote_id).map(x => `<li>${esc(x.pacote_id)}: ${(ROTULO_COPIA[x.estado] || (() => esc(x.estado)))(x)}</li>`).join('')}</ul></details>` : ''}
      <h3>Exportar para planilha</h3>
      <p class="texto-2">CSVs SEM cabeçalho, para acrescentar linhas (Arquivo → Importar → Acrescentar à página atual), separador ponto e vírgula, decimal com vírgula. São cópia para análise: nunca restaure a partir da planilha.</p>
      <div class="tb-botoes">
        ${['pontos', 'decisoes', 'amostras'].map(q => `<button type="button" class="btn" data-acao="planilha" data-qual="${q}" ${st.ocupado ? 'disabled' : ''}>Exportar ${q}_sheets.csv${q === 'amostras' ? ' (opcional)' : ''}</button>`).join('')}
      </div>
      ${r.planilha ? `<ul>${Object.entries(r.planilha).map(([q, e]) => `<li>${q}_sheets.csv: ${e === 'conferido' ? '<b class="tb-ok">salvo e conferido</b>' : '<b class="tb-erro">NÃO confere</b>'}</li>`).join('')}</ul>` : ''}`}
      <button type="button" class="btn-texto" data-acao="fechar-revisao">Fechar revisão</button>
    </section>`;
  }
  function htmlResultado() {
    const c = st.conferencia, i = st.importacao;
    let h = '';
    if (c) {
      h += `<div class="${c.ok ? 'tb-resultado' : 'faixa-aviso'}" role="status"><p>${c.ok
        ? `<b class="tb-ok">ZIP íntegro</b>: sessão ${esc(c.sessao_id)}, backup ${esc(c.pacote_id)}, ${c.amostras} amostras, estado ${esc(c.estado)}. ${c.conhecido ? `Registrado como ${c.origem === 'drive' ? '<b>cópia no Drive conferida</b>' : 'cópia conferida'}.` : 'Este backup não foi gerado neste celular (ou o registro foi apagado): nada foi registrado.'}`
        : `<b class="tb-erro">ZIP com problema</b>: ${c.erros.map(esc).join(' ')}`}</p><p class="texto-2">SHA-256 do arquivo: ${esc(c.sha256_zip || '—')}. Nada foi restaurado.</p></div>`;
    }
    if (i) {
      const ok = i.tipo === 'restaurada' || i.tipo === 'ja_existe';
      h += `<div class="${ok ? 'tb-resultado' : 'faixa-aviso'}" role="${ok ? 'status' : 'alert'}"><p>${ok ? '<b class="tb-ok">' + esc(i.mensagem) + '</b>' : esc(i.mensagem)}</p>${i.erros ? `<ul>${i.erros.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}</div>`;
    }
    return h;
  }
  async function htmlSessoesGuardadas(lista, restauradas) {
    const ativa = st.dados && st.dados.sessao.id;
    const rot = s => {
      const e = B.estadoDe(s);
      if (s.id === ativa) return '<b class="tb-ok">(coletando agora)</b>';
      if (e === 'em_andamento') return restauradas.has(s.id) ? '(parcial, restaurada de backup)' : '<b class="tb-erro">(não finalizada)</b>';
      return `(${e}${restauradas.has(s.id) ? ', restaurada de backup' : ''})`;
    };
    const itens = lista.filter(s => s.id !== ativa).map(s => `<li><span>${esc(s.id)} · ${esc(s.ambiente || '')} ${rot(s)}</span>
      <span class="tb-botoes"><button type="button" class="btn" data-acao="revisar" data-sessao="${esc(s.id)}">Revisar e exportar</button>
      <button type="button" class="btn" data-acao="apagar" data-sessao="${esc(s.id)}">Apagar</button></span></li>`).join('');
    return `<section class="tb-cartao" aria-labelledby="tb-guard-t"><h2 id="tb-guard-t">3. Sessões neste celular</h2>
      ${itens ? `<ul class="tb-lista">${itens}</ul>` : '<p class="texto-2">Nenhuma sessão guardada.</p>'}
      <h3>Conferir uma cópia</h3>
      <p class="texto-2">Abre um ZIP pelo seletor e confere manifesto, SHA-256 e contagens. Não restaura nada.</p>
      <label class="tb-campo"><span>De onde vem a cópia que você vai conferir?</span><select id="tb-origem"><option value="drive">Google Drive (escolhida pelo Drive)</option><option value="computador">Computador ou mídia (pendrive, HD)</option><option value="outro">Outro lugar</option></select></label>
      <label class="tb-campo"><span>Conferir um ZIP (não restaura)</span><input id="tb-conferir" type="file" accept=".zip,application/zip"></label>
      <h3>Restaurar</h3>
      <p class="texto-2">Confere tudo antes de gravar; não apaga, não sobrescreve e não duplica. Só a partir do ZIP, nunca da planilha.</p>
      <label class="tb-campo"><span>Importar backup (ZIP)</span><input id="tb-importar" type="file" accept=".zip,application/zip"></label>
      ${htmlResultado()}
    </section>`;
  }
  let geracao = 0;
  async function render() {
    const minha = ++geracao;
    let lista = [], restauradas = new Set();
    try { lista = await armazem.listarSessoes(); restauradas = new Set((await armazem.listarPacotes()).map(p => p.sessao_id)); } catch (e) { /* */ }
    const html = `
      ${st.erro ? `<div class="faixa-aviso" role="alert"><p>${esc(st.erro)}</p></div>` : ''}
      ${htmlFalha()}
      ${htmlSituacao()}
      ${htmlRecuperar(lista, restauradas)}
      ${htmlRevisao()}
      ${htmlCadastro()}
      ${htmlSessao()}
      ${await htmlSessoesGuardadas(lista, restauradas)}
      <section class="tb-cartao"><h2>Sair</h2><p class="texto-2">Sair finaliza a sessão aberta, desliga o scan e desativa o modo de testes. A navegação do Navi não muda.</p>
        <button type="button" class="btn" data-acao="sair">Sair do modo de testes</button></section>`;
    if (minha !== geracao) return; // outra atualização mais nova já começou: não desenha um estado antigo por cima
    const foco = document.activeElement && document.activeElement.id;
    const valores = {};
    tela.querySelectorAll('input[id], select[id], textarea[id]').forEach(el => { if (el.type !== 'file' && !el.readOnly) valores[el.id] = el.value; });
    tela.innerHTML = html;
    for (const [k, v] of Object.entries(valores)) { const el = $(k); if (el && el.type !== 'file') el.value = v; }
    if (foco && $(foco)) $(foco).focus();
    desenharDescobertos();
    desenharAoVivo();
    const imp = $('tb-importar');
    if (imp) imp.onchange = () => { if (imp.files && imp.files[0]) importar(imp.files[0]); };
    const conf = $('tb-conferir');
    if (conf) conf.onchange = () => { if (conf.files && conf.files[0]) conferirZip(conf.files[0]); };
  }

  tela.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-acao]');
    if (!b) return;
    const a = b.dataset.acao;
    try {
      if (a === 'permitir') { await coletor.permitir(); st.erro = ''; }
      else if (a === 'bluetooth') await coletor.ligarBluetooth();
      else if (a === 'localizacao') await coletor.abrirLocalizacao();
      else if (a === 'descobrir') return comecarDescoberta();
      else if (a === 'parar-descoberta') return pararDescoberta();
      else if (a === 'usar') { lerCadastroDaTela(); return usarComo(b.dataset.id, Number(b.dataset.i)); }
      else if (a === 'salvar-cadastro') { lerCadastroDaTela(); anunciar('Dados de A e B salvos.'); }
      else if (a === 'diagnosticar') return diagnosticar();
      else if (a === 'iniciar') { lerCadastroDaTela(); return iniciarSessao(); }
      else if (a === 'recuperar') return recuperar(b.dataset.sessao);
      else if (a === 'continuar') { const r = st.revisao; return continuarEmNova(b.dataset.sessao, r && r.dados.sessao.ambiente); }
      else if (a === 'tentar-gravar') return retomarGravacao();
      else if (a === 'ponto') return marcar('ponto');
      else if (a === 'encerrar') return encerrarPonto();
      else if (a === 'transicao') return marcar('transicao');
      else if (a === 'chegada') return marcar('chegada');
      else if (a === 'repetir-dados') { const ult = st.dados && st.dados.pontos.filter(p => p.tipo === 'ponto').slice(-1)[0]; if (ult) { preencherFormulario(ult); anunciar('Dados do ponto anterior copiados. Confira antes de marcar.'); } return; }
      else if (a === 'rodada') return novaRodada();
      else if (a === 'finalizar') return finalizarSessao();
      else if (a === 'revisar') { st.importacao = null; st.conferencia = null; return abrirRevisao(b.dataset.sessao); }
      else if (a === 'backup') return exportarBackup(b.dataset.sessao);
      else if (a === 'outra-copia') return salvarCopia();
      else if (a === 'copiar-sha') return copiarTexto(st.pacote.sha256_zip, 'SHA-256');
      else if (a === 'copiar-linha') return copiarTexto(B.linhaSessao(st.pacote.resumo, st.pacote.sha256_zip), 'Linha da sessão');
      else if (a === 'planilha') return exportarPlanilha(b.dataset.qual);
      else if (a === 'fechar-revisao') st.revisao = null;
      else if (a === 'apagar') return apagarSessao(b.dataset.sessao);
      else if (a === 'sair') return sairDoModo();
    } catch (e) { st.erro = (e && e.message) || String(e); }
    st.situacao = await coletor.situacao();
    render();
  });

  // armazenamento persistente (o navegador não apaga o banco para liberar espaço) e espaço livre
  try {
    if (navigator.storage && navigator.storage.persist) {
      const r = await Promise.race([navigator.storage.persist(), new Promise(ok => setTimeout(() => ok(null), 1500))]);
      st.persistencia = r === true ? 'concedido' : r === false ? 'negado' : 'sem_resposta';
    }
  } catch (e) { /* */ }
  st.espaco = await armazem.estimativa();

  // atualização: situação a cada 3 s, ao vivo a cada 1 s
  st.situacao = await coletor.situacao();
  await render();
  setInterval(desenharAoVivo, 1000);
  setInterval(async () => {
    const s = await coletor.situacao();
    if (JSON.stringify(s) !== JSON.stringify(st.situacao)) { st.situacao = s; render(); }
  }, 3000);
  window.addEventListener('pagehide', () => { if (st.gravador) st.gravador.descarregar(); if (st.dados) salvarMeta(); });
  window.__testesBle = { st, render, armazem }; // para os testes automatizados
})();
