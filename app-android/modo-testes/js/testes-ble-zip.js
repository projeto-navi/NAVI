/* Navi — modo de testes BLE: ZIP simples (sem compressão, método "stored"), feito no próprio app.
   Serve para empacotar a sessão exportada e para reabrir o pacote na revisão. Sem dependências. */
(function (raiz) {
  'use strict';
  const TABELA = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = TABELA[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  const utf8 = s => new TextEncoder().encode(s);
  const deUtf8 = b => new TextDecoder('utf-8', { fatal: true }).decode(b);
  const paraBytes = d => (typeof d === 'string' ? utf8(d) : d);

  // Data e hora DOS fixas (01/01/2000 00:00): o conteúdo do pacote não depende do relógio, só os dados.
  const DOS_HORA = 0, DOS_DATA = ((2000 - 1980) << 9) | (1 << 5) | 1;

  /** @param {{nome: string, dados: string|Uint8Array}[]} arquivos @returns {Uint8Array} */
  function zipar(arquivos) {
    const partes = [], central = [];
    let pos = 0;
    for (const a of arquivos) {
      const nome = utf8(a.nome), dados = paraBytes(a.dados), crc = crc32(dados);
      const loc = new DataView(new ArrayBuffer(30));
      loc.setUint32(0, 0x04034b50, true); loc.setUint16(4, 20, true); loc.setUint16(6, 0x0800, true); // UTF-8 nos nomes
      loc.setUint16(8, 0, true); loc.setUint16(10, DOS_HORA, true); loc.setUint16(12, DOS_DATA, true);
      loc.setUint32(14, crc, true); loc.setUint32(18, dados.length, true); loc.setUint32(22, dados.length, true);
      loc.setUint16(26, nome.length, true); loc.setUint16(28, 0, true);
      partes.push(new Uint8Array(loc.buffer), nome, dados);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true); cen.setUint16(12, DOS_HORA, true); cen.setUint16(14, DOS_DATA, true);
      cen.setUint32(16, crc, true); cen.setUint32(20, dados.length, true); cen.setUint32(24, dados.length, true);
      cen.setUint16(28, nome.length, true); cen.setUint32(42, pos, true);
      central.push(new Uint8Array(cen.buffer), nome);
      pos += 30 + nome.length + dados.length;
    }
    const tamCentral = central.reduce((s, p) => s + p.length, 0);
    const fim = new DataView(new ArrayBuffer(22));
    fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, arquivos.length, true); fim.setUint16(10, arquivos.length, true);
    fim.setUint32(12, tamCentral, true); fim.setUint32(16, pos, true);
    const tudo = [...partes, ...central, new Uint8Array(fim.buffer)];
    const saida = new Uint8Array(tudo.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of tudo) { saida.set(p, o); o += p.length; }
    return saida;
  }

  // O ZIP de entrada é tratado como NÃO confiável: limites de tamanho e de entradas, nomes sem pastas perigosas,
  // posições conferidas antes de ler e CRC de cada arquivo. Só aceita "stored" (sem compressão): não há bomba de descompressão.
  const LIMITES_PADRAO = { bytesZip: 200 * 1024 * 1024, entradas: 64, bytesDescompactados: 400 * 1024 * 1024, nome: 120 };
  const NOME_SEGURO = /^[A-Za-z0-9_\-]+(\.[A-Za-z0-9_\-]+)*(\/[A-Za-z0-9_\-]+(\.[A-Za-z0-9_\-]+)*)?$/;
  function nomeSeguro(nome, max) {
    return typeof nome === 'string' && nome.length > 0 && nome.length <= max && NOME_SEGURO.test(nome) && !nome.split('/').some(p => p === '.' || p === '..');
  }

  /** Lê um ZIP feito por zipar() (ou outro ZIP sem compressão). Confere limites, nomes, posições e o CRC de cada arquivo. */
  function deszipar(bytes, limites = {}) {
    const L = { ...LIMITES_PADRAO, ...limites };
    if (!bytes || !bytes.length) throw new Error('Arquivo vazio.');
    if (bytes.length > L.bytesZip) throw new Error(`Arquivo grande demais (${bytes.length} bytes; limite ${L.bytesZip}).`);
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dentro = (ini, tam) => ini >= 0 && tam >= 0 && ini + tam <= bytes.length;
    let fim = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { fim = i; break; }
    if (fim < 0) throw new Error('Arquivo não é um ZIP válido (pode estar truncado).');
    const n = v.getUint16(fim + 10, true);
    if (n > L.entradas) throw new Error(`ZIP com ${n} arquivos (limite ${L.entradas}).`);
    const tamCentral = v.getUint32(fim + 12, true);
    let p = v.getUint32(fim + 16, true);
    const inicioCentral = p;
    if (!dentro(p, tamCentral) || p + tamCentral > fim) throw new Error('Índice do ZIP fora do arquivo (truncado ou adulterado).');
    const saida = [], vistos = new Set();
    let total = 0;
    for (let k = 0; k < n; k++) {
      if (!dentro(p, 46) || v.getUint32(p, true) !== 0x02014b50) throw new Error('Índice do ZIP corrompido.');
      const flags = v.getUint16(p + 8, true), metodo = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true);
      const tam = v.getUint32(p + 20, true), tamReal = v.getUint32(p + 24, true);
      const lnome = v.getUint16(p + 28, true), lextra = v.getUint16(p + 30, true), lcom = v.getUint16(p + 32, true);
      const off = v.getUint32(p + 42, true);
      if (!dentro(p + 46, lnome)) throw new Error('Índice do ZIP corrompido.');
      let nome;
      try { nome = deUtf8(bytes.subarray(p + 46, p + 46 + lnome)); } catch (e) { throw new Error('Nome de arquivo inválido dentro do ZIP.'); }
      if (!nomeSeguro(nome, L.nome)) throw new Error(`Nome de arquivo não permitido dentro do ZIP: "${nome.slice(0, 60)}".`);
      if (vistos.has(nome)) throw new Error(`Arquivo repetido dentro do ZIP: ${nome}.`);
      vistos.add(nome);
      if (flags & 1) throw new Error(`O arquivo ${nome} está criptografado.`);
      if (metodo !== 0) throw new Error(`O arquivo ${nome} está comprimido; só ZIPs sem compressão são aceitos.`);
      if (tam !== tamReal) throw new Error(`Tamanhos incoerentes em ${nome}.`);
      total += tam;
      if (total > L.bytesDescompactados) throw new Error('Conteúdo do ZIP grande demais.');
      if (!dentro(off, 30) || v.getUint32(off, true) !== 0x04034b50) throw new Error(`Cabeçalho de ${nome} fora do lugar (truncado ou adulterado).`);
      const ini = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
      if (!dentro(ini, tam) || ini + tam > inicioCentral) throw new Error(`O arquivo ${nome} passa do fim dos dados (truncado ou adulterado).`);
      const dados = bytes.slice(ini, ini + tam);
      if (crc32(dados) !== crc) throw new Error(`O arquivo ${nome} está corrompido (CRC não confere).`);
      saida.push({ nome, dados });
      p += 46 + lnome + lextra + lcom;
    }
    return saida;
  }

  const api = { zipar, deszipar, crc32, utf8, deUtf8, nomeSeguro, LIMITES_PADRAO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NaviZip = api;
})(typeof window !== 'undefined' ? window : globalThis);
