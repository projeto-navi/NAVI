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

  /** Lê um ZIP feito por zipar() (ou outro ZIP sem compressão). Confere o CRC de cada arquivo. */
  function deszipar(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let fim = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { fim = i; break; }
    if (fim < 0) throw new Error('Arquivo não é um ZIP válido.');
    const n = v.getUint16(fim + 10, true);
    let p = v.getUint32(fim + 16, true);
    const saida = [];
    for (let k = 0; k < n; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Índice do ZIP corrompido.');
      const metodo = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), tam = v.getUint32(p + 20, true);
      const lnome = v.getUint16(p + 28, true), lextra = v.getUint16(p + 30, true), lcom = v.getUint16(p + 32, true);
      const off = v.getUint32(p + 42, true);
      const nome = deUtf8(bytes.subarray(p + 46, p + 46 + lnome));
      if (metodo !== 0) throw new Error(`O arquivo ${nome} está comprimido; só ZIPs sem compressão são aceitos.`);
      const ini = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
      const dados = bytes.slice(ini, ini + tam);
      if (crc32(dados) !== crc) throw new Error(`O arquivo ${nome} está corrompido (CRC não confere).`);
      saida.push({ nome, dados });
      p += 46 + lnome + lextra + lcom;
    }
    return saida;
  }

  const api = { zipar, deszipar, crc32, utf8, deUtf8 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NaviZip = api;
})(typeof window !== 'undefined' ? window : globalThis);
