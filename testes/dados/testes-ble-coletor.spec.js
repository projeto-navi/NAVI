// Modo de testes BLE: coletor do scan (Bluetooth falso, dados FICTÍCIOS).
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { criarPluginFalso } = require('../apoio/bluetooth-falso');

const RAIZ = path.join(__dirname, '..', '..');
global.NaviBeacons = require(path.join(RAIZ, 'site-acessivel/js/beacons.js'));
const C = require(path.join(RAIZ, 'app-android/modo-testes/js/testes-ble-coletor.js'));

const UUID = 'FDA50693-A4E2-4FB1-AFCF-C6EB07647825';
const A = { id: 'A', formato: 'ibeacon', uuid: UUID, major: 1, minor: 1, andar: '1' };
const B = { id: 'B', formato: 'ibeacon', uuid: UUID, major: 1, minor: 2, andar: '2' };

function montar(op = {}) {
  const plugin = criarPluginFalso(op.plugin || {});
  let mono = 0;
  const ticks = [];
  const doc = { visibilityState: 'visible', ouvintes: [], addEventListener(ev, fn) { this.ouvintes.push(fn); }, removeEventListener(ev, fn) { this.ouvintes = this.ouvintes.filter(f => f !== fn); },
    mudar(v) { this.visibilityState = v; this.ouvintes.forEach(f => f()); } };
  const col = C.criar({ plugin, documento: doc, relogio: { mono: () => mono, utc: () => 1_000_000 + mono }, intervalo: fn => { ticks.push(fn); return () => {}; } });
  const amostras = [], eventos = [], ambig = [];
  return {
    plugin, col, doc, amostras, eventos, ambig,
    avancar: ms => { mono += ms; },
    tick: async () => { for (const f of ticks) await f(); },
    iniciar: () => col.iniciar({ beacons: [A, B], aoAmostra: s => amostras.push(s), aoEvento: (t, d) => eventos.push([t, d]), aoAmbiguidade: (id, n) => ambig.push([id, n]) })
  };
}

test.describe('coletor do modo de testes', () => {
  test('scan contínuo em baixa latência, filtrado no Android pelo UUID cadastrado', async () => {
    const m = montar();
    await m.iniciar();
    const pedido = m.plugin.chamadas.find(c => c.nome === 'requestLEScan').arg;
    expect(pedido.scanMode).toBe(2);
    expect(pedido.allowDuplicates).toBe(true);
    expect(pedido.manufacturerData).toEqual([{ companyIdentifier: 76, dataPrefix: '0215FDA50693A4E24FB1AFCFC6EB07647825' }]);
    expect(m.plugin.chamadas.find(c => c.nome === 'initialize').arg).toEqual({ androidNeverForLocation: false });
    expect(m.plugin.chamadas.filter(c => c.nome === 'requestLEScan')).toHaveLength(1);
  });

  test('grava cada anúncio de A e B, sem o corte de 0,5 s da navegação, com horário de chegada', async () => {
    const m = montar();
    await m.iniciar();
    m.avancar(100); m.plugin.emitirBeacon(1, -61);
    m.avancar(10); m.plugin.emitirBeacon(1, -62);
    m.avancar(10); m.plugin.emitirBeacon(2, -75, { potencia: -60 });
    expect(m.amostras.map(s => [s.id_beacon, s.rssi_dbm, s.mono_ms])).toEqual([['A', -61, 100], ['A', -62, 110], ['B', -75, 120]]);
    expect(m.amostras[2]).toMatchObject({ potencia_1m_anunciada_dbm: -60, tx_power_level_dbm: null, formato: 'ibeacon', utc_ms: 1_000_120 });
  });

  test('não grava anúncios de terceiros: só conta', async () => {
    const m = montar();
    await m.iniciar();
    m.plugin.emitirBeacon(9, -50); // mesmo UUID, minor que não é A nem B
    m.plugin.emitirBeacon(1, -50, { uuidHex: '11111111111111111111111111111111' }); // outro UUID: o filtro do Android barra
    expect(m.amostras).toEqual([]);
    expect(m.col.estado().terceiros).toBe(1);
  });

  test('a mesma identidade vinda de dois rádios diferentes vira aviso de identidade ambígua (sem gravar o endereço)', async () => {
    const m = montar();
    await m.iniciar();
    const anuncio = dev => m.plugin.emitir({ device: { deviceId: dev }, rssi: -60, txPower: 127,
      manufacturerData: { 76: '0215FDA50693A4E24FB1AFCFC6EB07647825' + '0001' + '0001' + 'c5' } });
    anuncio('AA:00:00:00:00:01'); anuncio('AA:00:00:00:00:01'); anuncio('AA:00:00:00:00:02');
    expect(m.ambig).toEqual([['A', 2]]);
    expect(JSON.stringify(m.amostras)).not.toContain('AA:00');
  });

  test('Bluetooth desligado pausa o scan com evento visível e religa quando volta', async () => {
    const m = montar();
    await m.iniciar();
    m.plugin.definir({ bluetooth: false });
    await m.tick();
    expect(m.eventos.map(e => e[0])).toContain('scan_pausado');
    expect(m.col.estado()).toMatchObject({ pausado: true });
    expect(m.col.estado().motivos).toContain('Bluetooth desligado');
    m.plugin.definir({ bluetooth: true });
    await m.tick();
    expect(m.eventos.map(e => e[0]).slice(-1)).toEqual(['scan_retomado']);
    expect(m.plugin.estado().escaneando).toBe(true);
  });

  test('app em segundo plano pausa e volta, registrando a lacuna', async () => {
    const m = montar();
    await m.iniciar();
    m.doc.mudar('hidden');
    await new Promise(r => setTimeout(r, 0));
    expect(m.plugin.estado().escaneando).toBe(false);
    m.doc.mudar('visible');
    await new Promise(r => setTimeout(r, 0));
    expect(m.plugin.estado().escaneando).toBe(true);
    expect(m.eventos.map(e => e[0])).toEqual(['scan_iniciado', 'scan_pausado', 'scan_retomado']);
  });

  test('permissão negada: erro claro, sem scan', async () => {
    const m = montar({ plugin: { permissao: 'negada' } });
    await expect(m.iniciar()).rejects.toThrow(/permissão/i);
    expect(m.plugin.estado().escaneando).toBe(false);
  });

  test('parar desliga o scan e remove o ouvinte', async () => {
    const m = montar();
    await m.iniciar();
    await m.col.parar();
    expect(m.plugin.estado().escaneando).toBe(false);
    expect(m.plugin.chamadas.some(c => c.nome === 'removeListener')).toBe(true);
    m.plugin.emitirBeacon(1, -60);
    expect(m.amostras).toEqual([]);
  });

  test('descoberta para o cadastro: lista iBeacons só em memória, com o número de rádios por identidade', async () => {
    const m = montar();
    const vistos = [];
    const parar = await m.col.descobrir(l => vistos.splice(0, vistos.length, ...l));
    m.plugin.emitirBeacon(1, -60); m.plugin.emitirBeacon(7, -70);
    expect(vistos.map(v => [v.major, v.minor, v.rssi_dbm, v.radios])).toEqual([[1, 1, -60, 1], [1, 7, -70, 1]]);
    expect(m.plugin.chamadas.find(c => c.nome === 'requestLEScan').arg.manufacturerData).toEqual([{ companyIdentifier: 76, dataPrefix: '0215' }]);
    await parar();
    expect(m.plugin.estado().escaneando).toBe(false);
  });
});
