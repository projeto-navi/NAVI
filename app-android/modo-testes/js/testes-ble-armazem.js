/* Navi — modo de testes BLE: armazenamento no próprio aparelho (IndexedDB do app). Nada é enviado.
   Banco versão 2 (migração só ACRESCENTA depósitos; nada é apagado nem rotacionado sozinho):
   - "sessoes":  metadados, cadastro, rodadas, pontos, eventos e lacunas de cada sessão;
   - "amostras": cada anúncio recebido, só ACRESCENTADO (nunca regravado), em transações curtas;
   - "analises": cada reprocessamento (decisões por janela) com a versão da regra, sem tocar no bruto;
   - "copias":   trilha das exportações e conferências de backup (gerado, destino conferido, Drive conferido);
   - "pacotes":  pacotes restaurados neste aparelho (trilha de auditoria).
   As gravações pedem durabilidade "strict" (confirmada no disco antes de responder), onde o navegador permite.
   Desinstalar o app ou limpar os dados dele apaga este banco: o backup fora do celular é a única cópia que sobra. */
(function (raiz) {
  'use strict';
  const BANCO = 'navi-testes-ble', VERSAO = 2;
  const req = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
  const fim = t => new Promise((ok, erro) => { t.oncomplete = () => ok(); t.onerror = () => erro(t.error || new Error('transação recusada')); t.onabort = () => erro(t.error || new Error('transação abortada')); });
  const copia = o => JSON.parse(JSON.stringify(o));
  const semAmostras = d => { const { amostras, ...meta } = d; return copia(meta); };
  const limpar = a => { const { _recebida, id_sessao, ...x } = a; return x; };

  /** Migração: cria só o que falta. Nunca apaga depósito nem registro. */
  function migrar(db, de) {
    const tem = n => db.objectStoreNames.contains(n);
    if (!tem('sessoes')) db.createObjectStore('sessoes', { keyPath: 'sessao.id' });
    if (!tem('amostras')) db.createObjectStore('amostras', { autoIncrement: true }).createIndex('sessao', 'id_sessao');
    if (de < 2) {
      if (!tem('analises')) db.createObjectStore('analises', { keyPath: 'id' }).createIndex('sessao', 'sessao_id');
      if (!tem('copias')) { const c = db.createObjectStore('copias', { keyPath: 'id', autoIncrement: true }); c.createIndex('sessao', 'sessao_id'); c.createIndex('sha', 'sha256_zip'); }
      if (!tem('pacotes')) db.createObjectStore('pacotes', { keyPath: 'pacote_id' }).createIndex('sessao', 'sessao_id');
    }
  }

  function memoria(motivo) {
    const sessoes = new Map(), amostras = new Map(), analises = new Map(), copias = [], pacotes = new Map();
    let falhar = null; // para testes: função que lança na próxima gravação
    const talvezFalhe = () => { if (falhar) falhar(); };
    return {
      persistente: false, motivo: motivo || 'IndexedDB indisponível', versao: VERSAO,
      _simularFalha(fn) { falhar = fn; },
      async salvarSessao(d) { talvezFalhe(); sessoes.set(d.sessao.id, semAmostras(d)); },
      async adicionarAmostras(id, lista) { talvezFalhe(); if (!amostras.has(id)) amostras.set(id, []); amostras.get(id).push(...lista.map(limpar).map(copia)); },
      async listarSessoes() { return [...sessoes.values()].map(d => d.sessao).sort((a, b) => b.criada_utc_ms - a.criada_utc_ms); },
      async carregar(id) { const d = sessoes.get(id); return d ? { ...copia(d), amostras: copia(amostras.get(id) || []).sort((x, y) => x.seq - y.seq) } : null; },
      async contarAmostras(id) { return (amostras.get(id) || []).length; },
      async apagar(id) { sessoes.delete(id); amostras.delete(id); for (const [k, a] of analises) if (a.sessao_id === id) analises.delete(k); },
      async salvarAnalise(a) { if (!analises.has(a.id)) analises.set(a.id, copia(a)); },
      async listarAnalises(id) { return [...analises.values()].filter(a => a.sessao_id === id); },
      async registrarCopia(c) { talvezFalhe(); const r = { ...copia(c), id: copias.length + 1 }; copias.push(r); return r; },
      async listarCopias(id) { return copias.filter(c => !id || c.sessao_id === id); },
      async copiasPorSha(sha) { return copias.filter(c => c.sha256_zip === sha); },
      async listarPacotes() { return [...pacotes.values()]; },
      async restaurar({ meta, amostras: lista, analise, pacote }) {
        talvezFalhe();
        if (sessoes.has(meta.sessao.id)) { const e = new Error('A sessão já existe neste aparelho.'); e.name = 'ConstraintError'; throw e; }
        sessoes.set(meta.sessao.id, copia(meta)); amostras.set(meta.sessao.id, lista.map(limpar).map(copia));
        if (analise) analises.set(analise.id, copia(analise));
        if (pacote) pacotes.set(pacote.pacote_id, copia(pacote));
      },
      async estimativa() { return null; }
    };
  }

  async function abrir(op = {}) {
    const idb = op.indexedDB !== undefined ? op.indexedDB : raiz.indexedDB;
    if (!idb) return memoria();
    let db;
    try {
      const r = idb.open(BANCO, VERSAO);
      r.onupgradeneeded = ev => migrar(r.result, ev.oldVersion || 0);
      r.onblocked = () => { /* outra aba com a versão antiga: a abertura espera */ };
      db = await req(r);
    } catch (e) { return memoria('não deu para abrir o banco do aparelho: ' + ((e && e.message) || e)); }
    db.onversionchange = () => db.close();

    const tx = (stores, modo) => {
      if (modo !== 'readwrite') return db.transaction(stores, modo);
      try { return db.transaction(stores, modo, { durability: 'strict' }); } catch (e) { return db.transaction(stores, modo); }
    };
    let falhar = null; // para testes: simula falha de gravação (ex.: espaço cheio)
    const talvezFalhe = () => { if (falhar) falhar(); };

    return {
      persistente: true, versao: VERSAO, motivo: '',
      _simularFalha(fn) { falhar = fn; },
      async salvarSessao(d) {
        talvezFalhe();
        const t = tx('sessoes', 'readwrite');
        t.objectStore('sessoes').put(semAmostras(d));
        await fim(t);
      },
      /** Só acrescenta. Um lote = uma transação: ou grava o lote todo, ou nada (e o lote volta para a fila). */
      async adicionarAmostras(id, lista) {
        if (!lista.length) return;
        talvezFalhe();
        const t = tx('amostras', 'readwrite'), s = t.objectStore('amostras');
        for (const a of lista) s.add({ ...limpar(a), id_sessao: id });
        await fim(t);
      },
      async listarSessoes() {
        const tudo = await req(tx('sessoes', 'readonly').objectStore('sessoes').getAll());
        return tudo.map(d => d.sessao).sort((a, b) => b.criada_utc_ms - a.criada_utc_ms);
      },
      /** Retrato consistente: metadados e amostras lidos na MESMA transação. */
      async carregar(id) {
        const t = tx(['sessoes', 'amostras'], 'readonly');
        const [meta, am] = await Promise.all([req(t.objectStore('sessoes').get(id)), req(t.objectStore('amostras').index('sessao').getAll(id))]);
        if (!meta) return null;
        return { ...meta, amostras: am.map(limpar).sort((x, y) => x.seq - y.seq) };
      },
      async contarAmostras(id) { return req(tx('amostras', 'readonly').objectStore('amostras').index('sessao').count(id)); },
      /** Só por pedido explícito da pessoa, depois de conferir as cópias. Mantém a trilha de cópias e pacotes. */
      async apagar(id) {
        const t = tx(['sessoes', 'amostras', 'analises'], 'readwrite');
        t.objectStore('sessoes').delete(id);
        for (const k of await req(t.objectStore('amostras').index('sessao').getAllKeys(id))) t.objectStore('amostras').delete(k);
        for (const k of await req(t.objectStore('analises').index('sessao').getAllKeys(id))) t.objectStore('analises').delete(k);
        await fim(t);
      },
      /** Acrescenta uma análise; a mesma (id igual) não é regravada. */
      async salvarAnalise(a) {
        const t = tx('analises', 'readwrite'), s = t.objectStore('analises');
        const existe = await req(s.getKey(a.id));
        if (existe === undefined) s.add(copia(a));
        await fim(t);
      },
      async listarAnalises(id) { return req(tx('analises', 'readonly').objectStore('analises').index('sessao').getAll(id)); },
      async registrarCopia(c) {
        talvezFalhe();
        const t = tx('copias', 'readwrite');
        const r = t.objectStore('copias').add(copia(c));
        const k = await req(r);
        await fim(t);
        return { ...c, id: k };
      },
      async listarCopias(id) {
        const s = tx('copias', 'readonly').objectStore('copias');
        return id ? req(s.index('sessao').getAll(id)) : req(s.getAll());
      },
      async copiasPorSha(sha) { return req(tx('copias', 'readonly').objectStore('copias').index('sha').getAll(sha)); },
      async listarPacotes() { return req(tx('pacotes', 'readonly').objectStore('pacotes').getAll()); },
      /** Restauração numa transação só. Se a sessão já existe ou qualquer gravação falha, nada muda no banco. */
      async restaurar({ meta, amostras, analise, pacote }) {
        talvezFalhe();
        const t = tx(['sessoes', 'amostras', 'analises', 'pacotes'], 'readwrite');
        const pronto = fim(t);
        try {
          t.objectStore('sessoes').add(copia(meta)); // add: falha (e aborta tudo) se a sessão já existe
          const s = t.objectStore('amostras');
          for (const a of amostras) s.add({ ...limpar(a), id_sessao: meta.sessao.id });
          if (analise) t.objectStore('analises').put(copia(analise));
          if (pacote) t.objectStore('pacotes').put(copia(pacote));
        } catch (e) { try { t.abort(); } catch (x) { /* */ } }
        await pronto;
      },
      async estimativa() {
        try { const e = await navigator.storage.estimate(); return e && typeof e.quota === 'number' ? { usado: e.usage || 0, cota: e.quota } : null; }
        catch (e) { return null; }
      }
    };
  }

  /**
   * Fila de gravação das amostras: recebe na hora (sem esperar o disco) e grava em lotes curtos, fora do caminho da tela.
   * - Conta à parte o que foi RECEBIDO e o que foi CONFIRMADO no banco; "gravadas" só sobe depois da confirmação.
   * - Nunca descarta: se a gravação falha ou a fila passa do limite, avisa (aoFalha) e guarda tudo na memória
   *   até "tentarDeNovo"; quem chama deve pausar a coleta.
   * - Mede o atraso real entre a chegada de cada amostra e a confirmação no banco.
   */
  function criarGravador({ armazem, sessaoId, limiteFila = 5000, loteMax = 500, intervaloMs = 250, agora = () => performance.now(), aoFalha = () => {}, temporizador } = {}) {
    const fila = [];
    const atrasos = []; // últimos 500 lotes
    let recebidas = 0, gravadas = 0, lotes = 0, ocupado = null, pausado = false, motivo = '', erro = '', maxAtraso = 0, ultimoAtraso = null;
    const tempo = temporizador || ((fn, ms) => { const id = setInterval(fn, ms); return () => clearInterval(id); });
    let pararTimer = tempo(() => { descarregar(); }, intervaloMs);

    function falha(m, e) {
      if (pausado) return;
      pausado = true; motivo = m; erro = e ? String((e && (e.name ? e.name + ': ' : '') + (e.message || '')) || e) : '';
      try { aoFalha(motivo, erro); } catch (x) { /* */ }
    }
    function receber(a) {
      fila.push({ ...a, _recebida: agora() });
      recebidas++;
      if (fila.length >= limiteFila) falha('fila_cheia', new Error(`${fila.length} amostras esperando gravação`));
    }
    async function descarregar() {
      if (ocupado) return ocupado;
      if (pausado || !fila.length) return true;
      ocupado = (async () => {
        const lote = fila.slice(0, loteMax);
        try {
          await armazem.adicionarAmostras(sessaoId, lote);
          fila.splice(0, lote.length);
          gravadas += lote.length; lotes++;
          const t = agora();
          ultimoAtraso = t - lote[0]._recebida;            // a mais antiga do lote é a que mais esperou
          maxAtraso = Math.max(maxAtraso, ultimoAtraso);
          atrasos.push(ultimoAtraso); if (atrasos.length > 500) atrasos.shift();
          return true;
        } catch (e) {
          falha(e && e.name === 'QuotaExceededError' ? 'espaco_insuficiente' : 'falha_ao_gravar', e);
          return false;
        } finally { ocupado = null; }
      })();
      return ocupado;
    }
    /** Grava tudo o que está na fila. true = fila vazia e tudo confirmado. */
    async function drenar() {
      for (let i = 0; i < 100000 && fila.length; i++) { if (ocupado) await ocupado; if (pausado || !(await descarregar())) return false; }
      if (ocupado) await ocupado;
      return !fila.length && !pausado;
    }
    async function tentarDeNovo() { pausado = false; motivo = ''; erro = ''; return drenar(); }
    function estado() {
      const ord = [...atrasos].sort((a, b) => a - b);
      const q = p => (ord.length ? ord[Math.min(ord.length - 1, Math.floor(p * ord.length))] : null);
      return { recebidas, gravadas, na_fila: fila.length, pausado, motivo, erro, lotes, atraso_ms_ultimo: ultimoAtraso, atraso_ms_max: lotes ? maxAtraso : null, atraso_ms_mediana: q(0.5), atraso_ms_p95: q(0.95), limite_fila: limiteFila, intervalo_ms: intervaloMs };
    }
    function parar() { if (pararTimer) { pararTimer(); pararTimer = null; } }
    return { receber, descarregar, drenar, tentarDeNovo, estado, parar };
  }

  const api = { abrir, criarGravador, BANCO, VERSAO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NaviBleArmazem = api;
})(typeof window !== 'undefined' ? window : globalThis);
