/* Navi — modo de testes BLE: armazenamento no próprio aparelho (IndexedDB). Nada é enviado.
   - "sessoes": metadados, cadastro, rodadas, pontos e eventos de cada sessão (regravados a cada mudança).
   - "amostras": cada anúncio recebido, gravado em lotes (no máximo ~1 s de atraso), para sobreviver se o app fechar.
   Sem IndexedDB (raro), guarda só na memória e avisa: a sessão se perde se o app fechar. */
(function (raiz) {
  'use strict';
  const BANCO = 'navi-testes-ble', VERSAO = 1;
  const req = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
  const fim = t => new Promise((ok, erro) => { t.oncomplete = () => ok(); t.onerror = () => erro(t.error); t.onabort = () => erro(t.error); });

  function memoria() {
    const sessoes = new Map(), amostras = new Map();
    return {
      persistente: false,
      async salvarSessao(d) { sessoes.set(d.sessao.id, JSON.parse(JSON.stringify(d))); },
      async adicionarAmostras(id, lista) { if (!amostras.has(id)) amostras.set(id, []); amostras.get(id).push(...lista); },
      async listarSessoes() { return [...sessoes.values()].map(d => d.sessao); },
      async carregar(id) { const d = sessoes.get(id); return d ? { ...JSON.parse(JSON.stringify(d)), amostras: [...(amostras.get(id) || [])] } : null; },
      async apagar(id) { sessoes.delete(id); amostras.delete(id); }
    };
  }

  async function abrir(op = {}) {
    const idb = op.indexedDB !== undefined ? op.indexedDB : raiz.indexedDB;
    if (!idb) return memoria();
    let db;
    try {
      const r = idb.open(BANCO, VERSAO);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('sessoes')) d.createObjectStore('sessoes', { keyPath: 'sessao.id' });
        if (!d.objectStoreNames.contains('amostras')) d.createObjectStore('amostras', { autoIncrement: true }).createIndex('sessao', 'id_sessao');
      };
      db = await req(r);
    } catch (e) { return memoria(); }

    return {
      persistente: true,
      async salvarSessao(d) {
        const { amostras, ...meta } = d; // as amostras ficam no outro depósito
        const t = db.transaction('sessoes', 'readwrite');
        t.objectStore('sessoes').put(JSON.parse(JSON.stringify(meta)));
        await fim(t);
      },
      async adicionarAmostras(id, lista) {
        if (!lista.length) return;
        const t = db.transaction('amostras', 'readwrite'), s = t.objectStore('amostras');
        for (const a of lista) s.add({ ...a, id_sessao: id });
        await fim(t);
      },
      async listarSessoes() {
        const t = db.transaction('sessoes', 'readonly');
        const tudo = await req(t.objectStore('sessoes').getAll());
        return tudo.map(d => d.sessao).sort((a, b) => b.criada_utc_ms - a.criada_utc_ms);
      },
      async carregar(id) {
        const t = db.transaction(['sessoes', 'amostras'], 'readonly');
        const meta = await req(t.objectStore('sessoes').get(id));
        if (!meta) return null;
        const am = await req(t.objectStore('amostras').index('sessao').getAll(id));
        return { ...meta, amostras: am.map(({ id_sessao, ...a }) => a).sort((x, y) => x.seq - y.seq) };
      },
      async apagar(id) {
        const t = db.transaction(['sessoes', 'amostras'], 'readwrite');
        t.objectStore('sessoes').delete(id);
        const idx = t.objectStore('amostras').index('sessao');
        const chaves = await req(idx.getAllKeys(id));
        for (const k of chaves) t.objectStore('amostras').delete(k);
        await fim(t);
      }
    };
  }

  const api = { abrir };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NaviBleArmazem = api;
})(typeof window !== 'undefined' ? window : globalThis);
