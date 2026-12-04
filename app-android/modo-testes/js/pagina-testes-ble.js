/* Navi — tela do modo de testes BLE (testes-ble.html), só no APK interno.
   Cadastro de A e B → sessão com um scan contínuo → marcação de pontos e transições com a verdade de campo →
   acompanhamento ao vivo → finalização → revisão → exportação pelo seletor de arquivos do Android.
   Não muda a navegação nem a preferência de busca dela. Nada é enviado: tudo fica no aparelho até exportar. */
(async function () {
  'use strict';
  const T = window.NaviBleTestes, Z = window.NaviZip;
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

  const armazem = await window.NaviBleArmazem.abrir();

  // ---------- estado ----------
  const st = {
    cadastro: carregarCadastro(), descobertos: [], pararDescoberta: null, diagnostico: null,
    situacao: null, erro: '', dados: null, ponto: null, fila: [], recentes: [], porPonto: {}, seq: 0,
    relogio: null, revisao: null, exportacoes: [], ocupado: false
  };
  // o coletor carimba cada amostra na chegada com o MESMO relógio da sessão usado nos pontos e eventos
  const coletor = window.NaviBleColetor.criar({ relogio: { mono: () => (st.relogio ? st.relogio.mono() : performance.now()), utc: () => Date.now() } });
  function carregarCadastro() {
    try { const c = JSON.parse(lerLS(CHAVE_CADASTRO) || 'null'); if (Array.isArray(c)) return c; } catch (e) { /* */ }
    return [{ id: 'A', formato: 'ibeacon' }, { id: 'B', formato: 'ibeacon' }];
  }
  const salvarCadastro = () => gravarLS(CHAVE_CADASTRO, JSON.stringify(st.cadastro));
  const beacon = id => st.cadastro.find(b => b.id === id);
  const numero = v => { const s = String(v == null ? '' : v).trim().replace(',', '.'); if (!s) return null; const n = Number(s); return isFinite(n) ? n : null; };
  const txt = v => String(v == null ? '' : v).trim();

  // ---------- relógio da sessão: UTC + monotônico (ms desde o início) ----------
  function criarRelogio(offsetMs, segmento) {
    const p0 = performance.now();
    return { segmento, mono: () => offsetMs + (performance.now() - p0), utc: () => Date.now() };
  }

  // ---------- gravação ----------
  let timerFila = null;
  async function descarregar() {
    if (!st.dados || !st.fila.length) return;
    const lote = st.fila.splice(0, st.fila.length);
    try { await armazem.adicionarAmostras(st.dados.sessao.id, lote); }
    catch (e) { st.fila.unshift(...lote); evento('erro_armazenamento', String((e && e.message) || e)); }
  }
  async function salvarMeta() { if (st.dados) { try { await armazem.salvarSessao(st.dados); } catch (e) { st.erro = 'Falha ao gravar no aparelho: ' + e.message; } } }
  function evento(tipo, detalhe) {
    if (!st.dados) return;
    const r = st.relogio;
    st.dados.eventos.push({ seq: st.dados.eventos.length + 1, tipo, mono_ms: r ? Math.round(r.mono()) : 0, utc_ms: Date.now(), detalhe: detalhe || '' });
    salvarMeta();
  }
  function aoAmostra(s) {
    const d = st.dados;
    if (!d) return;
    const a = {
      seq: ++st.seq, id_rodada: d.rodadas[d.rodadas.length - 1].id, id_ponto: st.ponto ? st.ponto.id : null, id_beacon: s.id_beacon,
      mono_ms: Math.round(s.mono_ms * 10) / 10, utc_ms: s.utc_ms, segmento: st.relogio.segmento,
      rssi_dbm: s.rssi_dbm, potencia_1m_anunciada_dbm: s.potencia_1m_anunciada_dbm, tx_power_level_dbm: s.tx_power_level_dbm, formato: s.formato
    };
    st.fila.push(a);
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
    const id = novoId();
    st.relogio = criarRelogio(0, 1);
    st.seq = 0; st.recentes = []; st.porPonto = {}; st.fila = []; st.ponto = null;
    st.dados = {
      esquema: T.ESQUEMA,
      sessao: {
        id, ficticio: !!window.NAVI_TESTES_FICTICIOS, criada_utc_ms: Date.now(), finalizada_utc_ms: null, janela_s: T.LINHA_BASE_PADRAO.janela_s,
        linha_base: { ...T.LINHA_BASE_PADRAO, observacao: 'hipótese inicial, não calibrada' },
        ambiente: txt($('tb-ambiente').value) || null, observacoes: txt($('tb-obs-sessao').value) || null,
        aparelho: await aparelho(), app: { versao_app: window.NAVI_VERSAO_APP || 'desconhecida', modo_testes: T.ESQUEMA },
        scan: { plugin: '@capacitor-community/bluetooth-le 8', modo: 'SCAN_MODE_LOW_LATENCY (2)', allow_duplicates: true,
          filtro_android: 'manufacturerData Apple 0x004C, prefixo 02 15 + UUID de A e B', corte_no_app: 'nenhum (todas as leituras são gravadas)',
          horario: 'chegada ao app (o plugin não repassa o horário do rádio)' },
        tela_sempre_ligada: 'nao_disponivel', armazenamento: armazem.persistente ? 'IndexedDB no aparelho' : 'só memória (sem IndexedDB)',
        bloqueios: []
      },
      beacons: JSON.parse(JSON.stringify(T.cadastrados(st.cadastro))), // só quem tem identidade (um beacon só também vale)
      rodadas: [{ id: 'R1', inicio_mono_ms: 0, inicio_utc_ms: Date.now(), observacoes: txt($('tb-obs-rodada') && $('tb-obs-rodada').value) || null }],
      pontos: [], amostras: [], eventos: []
    };
    gravarLS('navi-testes-ble-aberta', id);
    evento('sessao_iniciada', '');
    if (arquivos && arquivos.manterTelaLigada) {
      try { await arquivos.manterTelaLigada({ ligada: true }); st.dados.sessao.tela_sempre_ligada = 'ativa'; } catch (e) { /* */ }
    }
    try {
      await coletor.iniciar({ beacons: st.dados.beacons, aoAmostra, aoEvento: evento, aoAmbiguidade });
    } catch (e) {
      st.erro = e.message; evento('erro_scan', e.message);
    }
    await salvarMeta();
    timerFila = setInterval(descarregar, 1000);
    anunciar('Sessão iniciada.');
    render();
  }
  async function retomarSessao(id) {
    const d = await armazem.carregar(id);
    if (!d) return;
    const segs = Math.max(1, ...d.amostras.map(a => a.segmento || 1)) + 1;
    // o relógio monotônico recomeça ao reabrir a página: o deslocamento vem do UTC (aproximado, marcado em "segmento")
    st.relogio = criarRelogio(Date.now() - d.sessao.criada_utc_ms, segs);
    st.seq = d.amostras.length ? d.amostras[d.amostras.length - 1].seq : 0;
    st.dados = { ...d, amostras: [] };
    // ponto que estava aberto quando o app fechou: termina no último registro gravado e fica marcado como interrompido
    const ultimo = Math.max(0, ...d.amostras.map(a => (a.segmento || 1) < segs ? a.mono_ms : 0), ...d.eventos.map(e => e.mono_ms || 0));
    // fim 1 ms depois do último registro: o intervalo de um ponto é [início, fim), e a última amostra gravada tem de ficar dentro
    for (const p of st.dados.pontos) if (p.fim_mono_ms == null) { p.fim_mono_ms = Math.floor(ultimo) + 1; p.fim_utc_ms = null; p.interrompido = 'sim'; }
    st.ponto = null; st.recentes = []; st.porPonto = {};
    evento('sessao_retomada', `segmento ${segs}: mono_ms deste trecho calculado a partir do UTC (aproximado)`);
    try { await coletor.iniciar({ beacons: st.dados.beacons, aoAmostra, aoEvento: evento, aoAmbiguidade }); } catch (e) { st.erro = e.message; }
    timerFila = setInterval(descarregar, 1000);
    render();
  }
  async function finalizarSessao() {
    if (st.ponto) encerrarPonto();
    await coletor.parar();
    clearInterval(timerFila); timerFila = null;
    await descarregar();
    st.dados.sessao.finalizada_utc_ms = Date.now();
    evento('sessao_finalizada', '');
    await salvarMeta();
    if (arquivos && arquivos.manterTelaLigada) { try { await arquivos.manterTelaLigada({ ligada: false }); } catch (e) { /* */ } }
    gravarLS('navi-testes-ble-aberta', null);
    const id = st.dados.sessao.id;
    st.dados = null; st.ponto = null; st.relogio = null;
    anunciar('Sessão finalizada. Revise e exporte.');
    await abrirRevisao(id);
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
  const CAMPOS = ['cenario', 'rotulo', 'beacons_ligados', 'andar_real', 'andar_origem', 'andar_destino', 'duracao_planejada_s', 'altura_celular_m', 'obstaculo', 'material', 'espessura_cm', 'orientacao_celular', 'posicao_celular', 'movimento', 'observacoes'];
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
    descarregar();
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

  // ---------- revisão e exportação ----------
  async function abrirRevisao(id) {
    const d = await armazem.carregar(id);
    if (!d) { st.erro = 'Sessão não encontrada no aparelho.'; render(); return; }
    st.revisao = { dados: d, analise: T.analisar(d), importada: false };
    render();
    const h = $('tb-revisao-titulo'); if (h) h.focus();
  }
  async function sha256(bytes) {
    const h = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, '0')).join('');
  }
  function base64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  async function exportar(qual) {
    const r = st.revisao;
    if (!r || st.ocupado) return;
    if (!arquivos || !arquivos.salvar) { st.erro = 'Exportar só funciona no app Android (seletor de arquivos do sistema).'; render(); return; }
    st.ocupado = true; st.erro = '';
    const d = r.dados, id = d.sessao.id;
    let nome, bytes, mime;
    if (qual === 'zip') {
      const arqs = T.pacote(d);
      bytes = Z.zipar(arqs);
      try { T.lerPacote(Z.deszipar(bytes).map(a => ({ nome: a.nome, texto: Z.deUtf8(a.dados) }))); } catch (e) { st.erro = 'O pacote gerado não passou na conferência: ' + e.message; st.ocupado = false; render(); return; }
      nome = `navi-testes-ble-${id}.zip`; mime = 'application/zip';
    } else {
      const csvs = T.arquivosCSV(d, r.analise);
      bytes = Z.utf8(csvs[qual]); nome = `navi-${id}-${qual}`; mime = 'text/csv';
    }
    let res;
    try { res = await arquivos.salvar({ nome, mime, base64: base64(bytes) }); }
    catch (e) { st.erro = e.message || String(e); st.ocupado = false; render(); return; }
    st.ocupado = false;
    if (!res || !res.salvo) { anunciar('Exportação cancelada.'); render(); return; }
    const esperado = await sha256(bytes);
    const ok = res.sha256Lido === esperado && res.bytesLidos === bytes.length;
    const reg = { arquivo: res.nome || nome, bytes: bytes.length, sha256: esperado, validado: ok ? 'sim' : 'nao', utc_ms: Date.now() };
    r.exportacoes = [...(r.exportacoes || []), reg];
    if (!r.importada) {
      d.eventos.push({ seq: d.eventos.length + 1, tipo: 'exportacao', mono_ms: null, utc_ms: reg.utc_ms, detalhe: `${reg.arquivo} (${reg.bytes} bytes, sha256 ${esperado.slice(0, 12)}…, reaberto e conferido: ${reg.validado})` });
      try { await armazem.salvarSessao(d); } catch (e) { /* */ }
    }
    anunciar(ok ? 'Arquivo salvo, reaberto e conferido.' : 'Atenção: o arquivo salvo não confere com o gerado. Exporte de novo.');
    render();
  }
  async function importar(arquivo) {
    st.erro = '';
    try {
      const bytes = new Uint8Array(await arquivo.arrayBuffer());
      const d = T.lerPacote(Z.deszipar(bytes).map(a => ({ nome: a.nome, texto: Z.deUtf8(a.dados) })));
      st.revisao = { dados: d, analise: T.analisar(d), importada: true };
      anunciar('Pacote aberto para revisão.');
    } catch (e) { st.erro = 'Não deu para abrir: ' + e.message; }
    render();
  }
  async function apagarSessao(id) {
    if (!window.confirm(`Apagar a sessão ${id} deste celular? Só faça isso depois de exportar e conferir as cópias.`)) return;
    await armazem.apagar(id);
    if (st.revisao && st.revisao.dados.sessao.id === id) st.revisao = null;
    render();
  }
  async function sairDoModo() {
    if (st.dados) await finalizarSessao();
    if (st.pararDescoberta) await pararDescoberta();
    await coletor.parar();
    gravarLS(CHAVE_MODO, null);
    location.href = 'beacons.html';
  }

  // ---------- desenho ----------
  const fmt = (v, casas = 1) => (typeof v === 'number' && isFinite(v) ? v.toLocaleString('pt-BR', { maximumFractionDigits: casas }) : esc(v == null ? '—' : v));
  const sim = b => (b ? 'sim' : 'não');
  function htmlSituacao() {
    const s = st.situacao || {}, e = coletor.estado();
    const linha = (rot, ok, txtOk, txtNao) => `<li><span>${rot}</span><b class="${ok ? 'tb-ok' : 'tb-erro'}">${ok ? txtOk : txtNao}</b></li>`;
    return `<section class="tb-cartao" aria-labelledby="tb-sit-t"><h2 id="tb-sit-t">Situação</h2>
      <ul class="tb-linhas">
        ${linha('Bluetooth', s.bluetooth, 'ligado', 'desligado')}
        ${linha('Localização do celular', s.localizacao, 'ligada', 'desligada')}
        ${linha('Permissão', s.permissao === 'permitida', 'permitida', s.permissao === 'negada' ? 'negada' : 'ainda não pedida')}
        ${linha('Scan', e.escaneando && !e.pausado, e.coletando ? 'coletando' : 'ligado', e.pausado ? 'pausado: ' + esc(e.motivos.join(', ')) : 'desligado')}
        <li><span>Gravação</span><b class="${armazem.persistente ? 'tb-ok' : 'tb-erro'}">${armazem.persistente ? 'no aparelho (IndexedDB)' : 'só memória: não feche o app'}</b></li>
      </ul>
      <p class="texto-2">Recebidos de A/B: ${e.recebidos} · outros iBeacons (não gravados): ${e.terceiros} · erros: ${e.erros}${e.ultimoErro ? ' (' + esc(e.ultimoErro) + ')' : ''}</p>
      <div class="tb-botoes">
        ${s.permissao !== 'permitida' ? '<button type="button" class="btn" data-acao="permitir">Pedir permissão</button>' : ''}
        ${!s.bluetooth ? '<button type="button" class="btn" data-acao="bluetooth">Ligar o Bluetooth</button>' : ''}
        ${!s.localizacao ? '<button type="button" class="btn" data-acao="localizacao">Ligar a localização</button>' : ''}
      </div></section>`;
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
      return `<section class="tb-cartao" aria-labelledby="tb-ses-t"><h2 id="tb-ses-t">2. Sessão de coleta</h2>
        <label class="tb-campo"><span>Ambiente (ex.: corredor do 1º andar, bloco 5)</span><input id="tb-ambiente" type="text"></label>
        <label class="tb-campo"><span>Observações da sessão</span><input id="tb-obs-sessao" type="text"></label>
        <label class="tb-campo"><span>Montagem inicial / bateria (rodada 1)</span><input id="tb-obs-rodada" type="text"></label>
        <p class="texto-2">Durante a sessão, deixe o app aberto e a tela ligada: o scan pausa em segundo plano (a pausa fica registrada).</p>
        <button type="button" class="btn btn-primario" data-acao="iniciar">Iniciar sessão</button></section>`;
    }
    const d = st.dados, rod = d.rodadas[d.rodadas.length - 1];
    const bloq = d.sessao.bloqueios.filter(b => b.rodada === rod.id);
    return `<section class="tb-cartao" aria-labelledby="tb-ses-t"><h2 id="tb-ses-t">Sessão ${esc(d.sessao.id)}</h2>
      ${bloq.length ? `<div class="faixa-aviso" role="alert"><p><b>Rodada ${rod.id} bloqueada:</b> ${bloq.map(b => `identidade de ${b.beacon} veio de ${b.radios} rádios`).join('; ')}. Confira na bancada com um beacon por vez (um beacon que troca de endereço também causa isso).</p></div>` : ''}
      <p>Rodada atual: <b>${rod.id}</b>. Pontos marcados: ${d.pontos.length}.</p>
      <div id="tb-ao-vivo" class="tb-ao-vivo"></div>
      <div id="tb-ponto-atual"></div>
      <div class="tb-botoes">
        <button type="button" class="btn btn-primario" data-acao="ponto">${st.ponto ? 'Encerrar e marcar novo ponto' : 'Marcar início do ponto'}</button>
        ${st.ponto ? '<button type="button" class="btn" data-acao="encerrar">Encerrar ponto</button>' : ''}
        <button type="button" class="btn" data-acao="transicao">Marcar início da travessia</button>
        <button type="button" class="btn" data-acao="chegada">Marcar chegada ao andar</button>
      </div>
      ${htmlFormulario()}
      <label class="tb-campo"><span>Mudou montagem, posição ou bateria? Anote e abra uma nova rodada</span><input id="tb-obs-rodada" type="text"></label>
      <div class="tb-botoes"><button type="button" class="btn" data-acao="rodada">Nova rodada</button>
      <button type="button" class="btn" data-acao="finalizar">Finalizar sessão</button></div>
    </section>`;
  }
  function desenharAoVivo() {
    const el = $('tb-ao-vivo');
    if (!el || !st.dados) return;
    const agora = st.relogio.mono();
    st.recentes = st.recentes.filter(a => agora - a.mono_ms <= 10000);
    el.innerHTML = st.dados.beacons.map(b => {
      const r = st.recentes.filter(a => a.id_beacon === b.id), ult = r[r.length - 1];
      const em5 = r.filter(a => agora - a.mono_ms <= 5000).map(a => a.rssi_dbm);
      return `<div class="tb-vivo ${ult && agora - ult.mono_ms < 3000 ? 'tb-vivo-ok' : 'tb-vivo-sem'}"><b>${b.id}</b>
        <span>${ult ? `${ult.rssi_dbm} dBm, há ${((agora - ult.mono_ms) / 1000).toFixed(1)} s` : 'sem sinal nos últimos 10 s'}</span>
        <span>últimos 5 s: ${em5.length} amostras${em5.length ? `, mediana ${fmt(T.mediana(em5))} dBm` : ''}</span></div>`;
    }).join('');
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
  function htmlRevisao() {
    const r = st.revisao;
    if (!r) return '';
    const d = r.dados, an = r.analise;
    const linhas = an.resumoPontos.map(x => `<tr><td>${esc(x.id_ponto)}</td><td>${esc(x.rotulo || '')}</td><td>${x.id_beacon}</td><td>${x.n_amostras}</td><td>${fmt(x.rssi_mediana_dbm)}</td><td>${fmt(x.pct_janelas_com_deteccao, 0)}${typeof x.pct_janelas_com_deteccao === 'number' ? '%' : ''}</td><td>${x.deteccao_com_beacon_desligado === 'sim' ? '<b class="tb-erro">sim</b>' : esc(x.deteccao_com_beacon_desligado)}</td></tr>`).join('');
    const conf = an.confusao.map(c => `<tr><td>${c.regra === 'atual' ? 'regra atual' : 'linha de base (sombra)'}</td><td>${esc(c.cenario)}</td><td>${esc(c.andar_real)}</td><td>${c.janelas_validas}</td><td>${c.acerto}</td><td>${c.andar_errado}</td><td>${c.indefinido}</td><td>${c.sem_sinal}</td></tr>`).join('');
    const exps = (r.exportacoes || []).map(e => `<li>${esc(e.arquivo)}: ${e.bytes} bytes, ${e.validado === 'sim' ? '<b class="tb-ok">reaberto e conferido</b>' : '<b class="tb-erro">NÃO confere</b>'}</li>`).join('');
    return `<section class="tb-cartao" aria-labelledby="tb-revisao-titulo"><h2 id="tb-revisao-titulo" tabindex="-1">Revisão: ${esc(d.sessao.id)}${r.importada ? ' (pacote importado)' : ''}</h2>
      ${d.sessao.ficticio ? '<p class="tb-erro"><b>DADOS FICTÍCIOS</b></p>' : ''}
      <p>${d.pontos.length} pontos/marcações · ${d.amostras.length} amostras · ${an.janelas.length} janelas de ${an.parametros.janela_s} s · bloqueios: ${d.sessao.bloqueios.length}</p>
      <div class="tb-tabela"><table><caption>Por ponto e beacon</caption><thead><tr><th>Ponto</th><th>Rótulo</th><th>Beacon</th><th>Amostras</th><th>Mediana (dBm)</th><th>Janelas com detecção</th><th>Detecção com beacon desligado</th></tr></thead><tbody>${linhas || '<tr><td colspan="7">Nenhum ponto.</td></tr>'}</tbody></table></div>
      ${conf ? `<div class="tb-tabela"><table><caption>Andares (janelas válidas, inclusive vazias)</caption><thead><tr><th>Regra</th><th>Cenário</th><th>Andar real</th><th>Janelas</th><th>Acerto</th><th>Errado</th><th>Indefinido</th><th>Sem sinal</th></tr></thead><tbody>${conf}</tbody></table></div>` : ''}
      <h3>Exportar</h3>
      <p class="texto-2">O Android pergunta onde salvar. Faça <b>pelo menos duas cópias independentes</b> (por exemplo: Drive e computador). Salvar em Documentos não é backup: fica no mesmo celular.</p>
      <div class="tb-botoes">
        <button type="button" class="btn btn-primario" data-acao="exportar" data-qual="zip" ${st.ocupado ? 'disabled' : ''}>Exportar pacote completo (ZIP)</button>
        ${['amostras.csv', 'pontos.csv', 'janelas.csv', 'resumo_pontos.csv', 'resumo_cenarios.csv', 'confusao_andares.csv', 'transicoes.csv'].map(n => `<button type="button" class="btn" data-acao="exportar" data-qual="${n}" ${st.ocupado ? 'disabled' : ''}>CSV para planilha: ${n}</button>`).join('')}
      </div>
      ${exps ? `<ul>${exps}</ul>` : ''}
      <button type="button" class="btn-texto" data-acao="fechar-revisao">Fechar revisão</button>
    </section>`;
  }
  async function htmlSessoesGuardadas() {
    let lista = [];
    try { lista = await armazem.listarSessoes(); } catch (e) { /* */ }
    const aberta = lerLS('navi-testes-ble-aberta');
    const itens = lista.filter(s => !st.dados || s.id !== st.dados.sessao.id).map(s => `<li><span>${esc(s.id)} · ${esc(s.ambiente || '')} ${s.finalizada_utc_ms ? '' : '<b class="tb-erro">(não finalizada)</b>'}</span>
      <span class="tb-botoes">${!s.finalizada_utc_ms && s.id === aberta && !st.dados ? `<button type="button" class="btn" data-acao="retomar" data-sessao="${esc(s.id)}">Retomar</button>` : ''}
      <button type="button" class="btn" data-acao="revisar" data-sessao="${esc(s.id)}">Revisar e exportar</button>
      <button type="button" class="btn" data-acao="apagar" data-sessao="${esc(s.id)}">Apagar</button></span></li>`).join('');
    return `<section class="tb-cartao" aria-labelledby="tb-guard-t"><h2 id="tb-guard-t">3. Sessões neste celular</h2>
      ${itens ? `<ul class="tb-lista">${itens}</ul>` : '<p class="texto-2">Nenhuma sessão guardada.</p>'}
      <label class="tb-campo"><span>Abrir um pacote exportado (ZIP) para revisar</span><input id="tb-importar" type="file" accept=".zip,application/zip"></label>
    </section>`;
  }
  let geracao = 0;
  async function render() {
    const minha = ++geracao;
    const html = `
      ${st.erro ? `<div class="faixa-aviso" role="alert"><p>${esc(st.erro)}</p></div>` : ''}
      ${htmlSituacao()}
      ${htmlRevisao()}
      ${htmlCadastro()}
      ${htmlSessao()}
      ${await htmlSessoesGuardadas()}
      <section class="tb-cartao"><h2>Sair</h2><p class="texto-2">Sair finaliza a sessão aberta, desliga o scan e desativa o modo de testes. A navegação do Navi não muda.</p>
        <button type="button" class="btn" data-acao="sair">Sair do modo de testes</button></section>`;
    if (minha !== geracao) return; // outra atualização mais nova já começou: não desenha um estado antigo por cima
    const foco = document.activeElement && document.activeElement.id;
    const valores = {};
    tela.querySelectorAll('input[id], select[id], textarea[id]').forEach(el => { if (el.type !== 'file') valores[el.id] = el.value; });
    tela.innerHTML = html;
    for (const [k, v] of Object.entries(valores)) { const el = $(k); if (el && el.type !== 'file') el.value = v; }
    if (foco && $(foco)) $(foco).focus();
    desenharDescobertos();
    desenharAoVivo();
    const imp = $('tb-importar');
    if (imp) imp.onchange = () => { if (imp.files && imp.files[0]) importar(imp.files[0]); };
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
      else if (a === 'retomar') return retomarSessao(b.dataset.sessao);
      else if (a === 'ponto') return marcar('ponto');
      else if (a === 'encerrar') return encerrarPonto();
      else if (a === 'transicao') return marcar('transicao');
      else if (a === 'chegada') return marcar('chegada');
      else if (a === 'repetir-dados') { const ult = st.dados && st.dados.pontos.filter(p => p.tipo === 'ponto').slice(-1)[0]; if (ult) { preencherFormulario(ult); anunciar('Dados do ponto anterior copiados. Confira antes de marcar.'); } return; }
      else if (a === 'rodada') return novaRodada();
      else if (a === 'finalizar') return finalizarSessao();
      else if (a === 'revisar') return abrirRevisao(b.dataset.sessao);
      else if (a === 'exportar') return exportar(b.dataset.qual);
      else if (a === 'fechar-revisao') st.revisao = null;
      else if (a === 'apagar') return apagarSessao(b.dataset.sessao);
      else if (a === 'sair') return sairDoModo();
    } catch (e) { st.erro = (e && e.message) || String(e); }
    st.situacao = await coletor.situacao();
    render();
  });

  // atualização: situação a cada 3 s, ao vivo a cada 1 s
  st.situacao = await coletor.situacao();
  await render();
  setInterval(desenharAoVivo, 1000);
  setInterval(async () => {
    const s = await coletor.situacao();
    if (JSON.stringify(s) !== JSON.stringify(st.situacao)) { st.situacao = s; render(); }
  }, 3000);
  window.addEventListener('pagehide', () => { descarregar(); });
  window.__testesBle = { st, render }; // para os testes automatizados
})();
