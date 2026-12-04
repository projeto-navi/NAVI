/* Navi — modo de testes BLE: coletor do scan.
   Separado de js/beacons-app.js (o da navegação) de propósito: aqui não há o corte de 0,5 s por beacon nem a
   preferência "navi-beacons", e a navegação continua igual. Reaproveita o leitor de iBeacon de js/beacons.js.
   - Um scan contínuo em baixa latência durante a sessão (não reinicia a cada ponto).
   - Filtro do próprio Android: só iBeacons com o UUID cadastrado em A ou B.
   - Grava só A e B; o resto é contado, não gravado. O endereço do rádio fica só na memória, para detectar
     uma mesma identidade vinda de dois rádios (identidade ambígua), e nunca é gravado.
   - Pausas (Bluetooth ou localização desligados, app em segundo plano) viram eventos, com a lacuna visível. */
(function (raiz) {
  'use strict';
  const NB = raiz.NaviBeacons || (typeof require === 'function' ? require('../../../site-acessivel/js/beacons.js') : null);
  const SCAN_MODE_LOW_LATENCY = 2;
  const CONFERIR_MS = 3000;
  const hexUuid = u => String(u).replace(/-/g, '').toUpperCase();

  function pluginNativo() {
    const C = raiz.Capacitor;
    if (!C || typeof C.isNativePlatform !== 'function' || !C.isNativePlatform()) return null;
    return (C.Plugins && C.Plugins.BluetoothLe) || null;
  }
  const valor = r => (r && typeof r === 'object' && 'value' in r ? !!r.value : !!r);
  const chave = b => `${String(b.uuid).toUpperCase()}:${b.major}:${b.minor}`;

  function criar(op = {}) {
    const plugin = op.plugin !== undefined ? op.plugin : pluginNativo();
    const doc = op.documento !== undefined ? op.documento : (typeof document !== 'undefined' ? document : null);
    const relogio = op.relogio || { mono: () => performance.now(), utc: () => Date.now() };
    const intervalo = op.intervalo || ((fn, ms) => { const id = setInterval(fn, ms); return () => clearInterval(id); });

    let iniciado = false, ouvinte = null, escaneando = false, filtroAtual = null, pararConferencia = null;
    let sessao = null; // {porChave, aoAmostra, aoEvento, aoAmbiguidade, motivos:Set, radios:Map}
    const est = { recebidos: 0, terceiros: 0, erros: 0, ultimoErro: '' };

    const disponivel = () => !!plugin;
    async function situacao() {
      if (!plugin) return { bluetooth: false, localizacao: false, permissao: 'perguntar' };
      const ler = async m => { try { return valor(await plugin[m]()); } catch (e) { return false; } };
      let permissao = iniciado ? 'permitida' : 'perguntar';
      if (!iniciado && typeof plugin.checkPermissions === 'function') {
        try {
          const v = Object.values((await plugin.checkPermissions()) || {});
          if (v.some(x => x === 'denied')) permissao = 'negada';
          else if (v.length && v.every(x => x === 'granted')) permissao = 'permitida';
        } catch (e) { /* sem informação */ }
      }
      return { bluetooth: await ler('isEnabled'), localizacao: await ler('isLocationEnabled'), permissao };
    }
    async function permitir() {
      if (!plugin) throw new Error('Esta tela funciona só no app Android do Navi.');
      if (iniciado) return true;
      try { await plugin.initialize({ androidNeverForLocation: false }); iniciado = true; return true; }
      catch (e) { throw new Error('Sem permissão de Bluetooth e localização. Em Configurações → Apps → Navi → Permissões, permita "Dispositivos por perto" e "Localização".'); }
    }
    async function ligarBluetooth() { await permitir(); await plugin.requestEnable(); }
    async function abrirLocalizacao() { await permitir(); await plugin.openLocationSettings(); }

    async function ligarScan(filtro) {
      filtroAtual = filtro;
      await plugin.requestLEScan({ allowDuplicates: true, scanMode: SCAN_MODE_LOW_LATENCY, manufacturerData: filtro });
      escaneando = true;
    }
    async function desligarScan() {
      if (!escaneando) return;
      escaneando = false;
      try { await plugin.stopLEScan(); } catch (e) { /* já parado */ }
    }
    async function garantirOuvinte(fn) {
      if (ouvinte) { try { await ouvinte.remove(); } catch (e) { /* */ } ouvinte = null; }
      ouvinte = await plugin.addListener('onScanResult', fn);
    }
    async function soltarOuvinte() {
      if (!ouvinte) return;
      const o = ouvinte; ouvinte = null;
      try { await o.remove(); } catch (e) { /* já removido */ }
    }

    // Chamado a cada anúncio: barato e sem lançar erro de volta para a ponte nativa.
    function aoResultado(r) {
      if (!sessao) return;
      const t = relogio.mono(), u = relogio.utc();
      try {
        const b = r && NB.lerIBeacon(r.manufacturerData);
        if (!b) return;
        const alvo = sessao.porChave.get(chave(b));
        if (!alvo) { est.terceiros++; return; }
        est.recebidos++;
        const dev = r.device && r.device.deviceId;
        if (dev) {
          const s = sessao.radios.get(alvo.id) || new Set();
          const antes = s.size;
          s.add(dev);
          sessao.radios.set(alvo.id, s);
          if (s.size > antes && s.size > 1 && sessao.aoAmbiguidade) sessao.aoAmbiguidade(alvo.id, s.size);
        }
        sessao.aoAmostra({
          id_beacon: alvo.id, mono_ms: t, utc_ms: u,
          rssi_dbm: typeof r.rssi === 'number' ? r.rssi : null,
          potencia_1m_anunciada_dbm: typeof b.potencia === 'number' ? b.potencia : null,
          tx_power_level_dbm: typeof r.txPower === 'number' && r.txPower !== 127 ? r.txPower : null,
          formato: 'ibeacon'
        });
      } catch (e) {
        est.erros++;
        est.ultimoErro = String((e && e.message) || e).slice(0, 160);
      }
    }

    const visivel = () => !doc || doc.visibilityState !== 'hidden';
    async function pausar(motivo) {
      const novo = !sessao.motivos.size;
      sessao.motivos.add(motivo);
      if (novo) { await desligarScan(); sessao.aoEvento('scan_pausado', motivo); }
    }
    async function retomar(motivo) {
      if (!sessao.motivos.delete(motivo) || sessao.motivos.size) return;
      try { await ligarScan(filtroAtual); sessao.aoEvento('scan_retomado', motivo + ' resolvido'); }
      catch (e) { sessao.motivos.add('falha ao religar o scan'); sessao.aoEvento('erro_scan', String((e && e.message) || e)); }
    }
    async function conferir() {
      if (!sessao) return;
      const s = await situacao();
      if (!sessao) return;
      if (!s.bluetooth) await pausar('Bluetooth desligado'); else await retomar('Bluetooth desligado');
      if (!s.localizacao) await pausar('Localização do celular desligada'); else await retomar('Localização do celular desligada');
    }
    function aoMudarVisibilidade() {
      if (!sessao) return;
      if (!visivel()) pausar('app em segundo plano ou tela apagada'); else retomar('app em segundo plano ou tela apagada');
    }

    /** Sessão de coleta: um scan contínuo até parar(). */
    async function iniciar({ beacons, aoAmostra, aoEvento = () => {}, aoAmbiguidade = null }) {
      await permitir();
      if (sessao) await parar();
      const porChave = new Map(beacons.filter(b => (b.formato || 'ibeacon') === 'ibeacon').map(b => [chave(b), b]));
      const uuids = [...new Set(beacons.map(b => hexUuid(b.uuid)))];
      sessao = { porChave, aoAmostra, aoEvento, aoAmbiguidade, motivos: new Set(), radios: new Map() };
      try { await plugin.stopLEScan(); } catch (e) { /* nenhuma busca anterior */ }
      await garantirOuvinte(aoResultado);
      try {
        await ligarScan(uuids.map(u => ({ companyIdentifier: 76, dataPrefix: '0215' + u })));
      } catch (e) {
        const msg = 'O Android recusou iniciar a busca: ' + String((e && e.message) || e);
        aoEvento('erro_scan', msg);
        await soltarOuvinte();
        sessao = null;
        throw new Error(msg);
      }
      aoEvento('scan_iniciado', 'baixa latência (2), allowDuplicates, filtro iBeacon com o UUID de A e B');
      if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', aoMudarVisibilidade);
      if (!visivel()) await pausar('app em segundo plano ou tela apagada');
      pararConferencia = intervalo(conferir, CONFERIR_MS);
    }

    async function parar() {
      if (pararConferencia) { pararConferencia(); pararConferencia = null; }
      if (doc && typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', aoMudarVisibilidade);
      const s = sessao;
      sessao = null;
      await desligarScan();
      await soltarOuvinte();
      if (s) s.aoEvento('scan_parado', '');
    }

    /** Cadastro: lista os iBeacons ouvidos agora, só em memória. Devolve a função para parar. */
    async function descobrir(aoLista) {
      await permitir();
      if (sessao) throw new Error('Finalize a sessão antes de procurar beacons para o cadastro.');
      const vistos = new Map();
      try { await plugin.stopLEScan(); } catch (e) { /* */ }
      await garantirOuvinte(r => {
        try {
          const b = r && NB.lerIBeacon(r.manufacturerData);
          if (!b) return;
          const k = chave(b);
          const v = vistos.get(k) || { uuid: b.uuid, major: b.major, minor: b.minor, radiosSet: new Set() };
          v.rssi_dbm = r.rssi; v.potencia_1m_anunciada_dbm = b.potencia;
          v.tx_power_level_dbm = typeof r.txPower === 'number' && r.txPower !== 127 ? r.txPower : null;
          v.visto_mono_ms = relogio.mono();
          if (r.device && r.device.deviceId) v.radiosSet.add(r.device.deviceId);
          vistos.set(k, v);
          aoLista([...vistos.values()].map(({ radiosSet, ...x }) => ({ ...x, radios: radiosSet.size })));
        } catch (e) { est.erros++; est.ultimoErro = String((e && e.message) || e).slice(0, 160); }
      });
      await ligarScan([{ companyIdentifier: 76, dataPrefix: '0215' }]);
      return async () => { await desligarScan(); await soltarOuvinte(); };
    }

    /** Bancada: outros formatos (sem filtro) por alguns segundos, só aparelhos bem perto, só em memória. */
    async function diagnosticarFormatos(ms = 10000, rssiMinimo = -65) {
      await permitir();
      if (sessao) throw new Error('Finalize a sessão antes do diagnóstico de formatos.');
      const vistos = new Map();
      try { await plugin.stopLEScan(); } catch (e) { /* */ }
      await garantirOuvinte(r => {
        try {
          if (!r || typeof r.rssi !== 'number' || r.rssi < rssiMinimo) return;
          const id = (r.device && r.device.deviceId) || '?';
          const v = vistos.get(id) || { n: 0 };
          v.n++; v.rssi_dbm = Math.max(v.rssi_dbm == null ? -999 : v.rssi_dbm, r.rssi);
          v.nome = r.localName || (r.device && r.device.name) || '';
          v.empresas = Object.keys(r.manufacturerData || {});
          v.servicos = Object.keys(r.serviceData || {}).concat(r.uuids || []);
          v.ibeacon = !!NB.lerIBeacon(r.manufacturerData);
          vistos.set(id, v);
        } catch (e) { /* ignora o anúncio */ }
      });
      await plugin.requestLEScan({ allowDuplicates: true, scanMode: SCAN_MODE_LOW_LATENCY });
      escaneando = true;
      await new Promise(r => setTimeout(r, ms));
      await desligarScan(); await soltarOuvinte();
      // sem endereço: cada aparelho vira "rádio 1, 2, 3…"
      return [...vistos.values()].sort((a, b) => b.rssi_dbm - a.rssi_dbm).map((v, i) => ({ radio: i + 1, ...v }));
    }

    return {
      disponivel, situacao, permitir, ligarBluetooth, abrirLocalizacao, iniciar, parar, descobrir, diagnosticarFormatos,
      estado: () => ({ ...est, escaneando, coletando: !!sessao, pausado: !!(sessao && sessao.motivos.size), motivos: sessao ? [...sessao.motivos] : [] })
    };
  }

  const api = { criar, SCAN_MODE_LOW_LATENCY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.NaviBleColetor = api;
})(typeof window !== 'undefined' ? window : globalThis);
