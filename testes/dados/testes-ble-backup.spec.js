// Modo de testes BLE (APK interno): backup verificável, validação de ZIP não confiável, decisões, CSVs da planilha
// e fila de gravação. TODOS os dados aqui são FICTÍCIOS, montados à mão para testar o código. Não são medições.
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const RAIZ = path.join(__dirname, '..', '..');
const JS = path.join(RAIZ, 'app-android/modo-testes/js');
const T = require(path.join(JS, 'testes-ble-nucleo.js'));
const Z = require(path.join(JS, 'testes-ble-zip.js'));
const B = require(path.join(JS, 'testes-ble-backup.js'));
const ARM = require(path.join(JS, 'testes-ble-armazem.js'));

const UUID = 'FDA50693-A4E2-4FB1-AFCF-C6EB07647825';
const T0 = Date.UTC(2026, 11, 4, 15, 0, 0);
function sessao(op = {}) {
  const amostras = op.amostras || [...Array(24)].map((_, i) => [i * 500 + 0.5, i % 2 ? 'B' : 'A', i === 5 ? null : (i % 2 ? -70 : -50) - (i % 3)]);
  return {
    esquema: op.esquema || T.ESQUEMA,
    sessao: { id: 'S20261204-150000-f1c7', ficticio: true, estado: op.estado || 'completa', criada_utc_ms: T0, finalizada_utc_ms: T0 + 20000, janela_s: 5,
      observacoes: op.obs || 'sessão fictícia', aparelho: { fabricante: 'FICTÍCIO', modelo: 'Celular de teste', android: '14' }, app: { versao_app: 'teste' }, lacunas: op.lacunas || [] },
    beacons: [{ id: 'A', formato: 'ibeacon', uuid: UUID, major: 1, minor: 1, andar: '1' }, { id: 'B', formato: 'ibeacon', uuid: UUID, major: 1, minor: 2, andar: '2' }],
    rodadas: [{ id: 'R1', inicio_mono_ms: 0, inicio_utc_ms: T0 }],
    pontos: op.pontos || [{ id: 'P001', tipo: 'ponto', id_rodada: 'R1', cenario: 'andar', rotulo: 'andar 1', andar_real: '1', beacons_ligados: 'A;B', beacon_referencia: 'A',
      distancias: { A: { h: 3, v: 4, d: null }, B: { h: 2, v: null, d: null } }, obstaculo: 'nenhum', material: null, orientacao_celular: 'tela para cima', movimento: 'parado',
      inicio_mono_ms: 0, fim_mono_ms: 12000, observacoes: op.obsPonto || null }],
    eventos: op.eventos || [{ seq: 1, tipo: 'sessao_iniciada', mono_ms: 0, utc_ms: T0, detalhe: '' }],
    amostras: amostras.map(([mono, b, rssi], i) => ({ seq: i + 1, id_rodada: 'R1', id_ponto: mono < 12000 ? 'P001' : null, id_beacon: b, mono_ms: mono, utc_ms: T0 + Math.round(mono), rssi_dbm: rssi, potencia_1m_anunciada_dbm: -59, tx_power_level_dbm: null, formato: 'ibeacon' }))
  };
}
const PK = 'PK20261204-150100-abcd';
async function zipDe(d, op = {}) { const { arquivos, manifesto } = await B.montarPacote(d, { pacoteId: PK, geradoUtcMs: T0 + 60000, ...op }); return { zip: Z.zipar(arquivos), arquivos, manifesto }; }
function trocar(arquivos, nome, f) { return arquivos.map(a => (a.nome === nome ? { ...a, dados: f(a.dados) } : a)); }

test.describe('backup: forma canônica e manifesto', () => {
  test('pacote completo passa na conferência; o bruto relido é idêntico; RSSI ausente continua null', async () => {
    const d = sessao();
    const { zip, manifesto } = await zipDe(d);
    const v = await B.validarPacote(zip);
    expect(v.erros).toEqual([]);
    expect(v.ok).toBe(true);
    expect(manifesto).toMatchObject({ formato: 'navi-ble-backup/1', esquema: T.ESQUEMA, sessao_id: d.sessao.id, pacote_id: PK, estado: 'completa', parcial: false, gerado_utc: '2026-12-04T15:01:00.000Z' });
    expect(manifesto.contagens).toMatchObject({ pontos: 1, amostras: 24, eventos: 1, lacunas: 0 });
    for (const ob of B.OBRIGATORIOS.filter(n => n !== 'manifesto.json')) {
      const a = manifesto.arquivos.find(x => x.nome === ob);
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(a.canonico).toBe(true);
    }
    expect(v.sha256_zip).toBe(await B.sha256(zip));
    expect(await B.conteudoBrutoSha(v.dados)).toBe(manifesto.conteudo_bruto_sha256);
    expect(await B.conteudoBrutoSha(d)).toBe(manifesto.conteudo_bruto_sha256);
    expect(v.dados.amostras.map(a => a.rssi_dbm)).toEqual(d.amostras.map(a => a.rssi_dbm));
    expect(v.dados.amostras[5].rssi_dbm).toBeNull();
    expect(v.dados.amostras.map(a => a.mono_ms)).toEqual(d.amostras.map(a => a.mono_ms)); // precisão original (0,5 ms)
    expect(v.dados.amostras[0].amostra_id).toBe('AM000001');
  });

  test('mesmo conteúdo gera os mesmos bytes canônicos; anúncios com RSSI repetido não são deduplicados', async () => {
    const d = sessao({ amostras: [[0, 'A', -50], [100, 'A', -50], [200, 'A', -50]] });
    expect(B.canonicos(d)).toEqual(B.canonicos(JSON.parse(JSON.stringify(d))));
    const v = await B.validarPacote((await zipDe(d)).zip);
    expect(v.dados.amostras).toHaveLength(3);
  });

  test('sessão antiga (esquema 1, sem estado) vira canônica sem perder o esquema de origem', async () => {
    const d = sessao({ esquema: 'navi-ble-testes/1' });
    delete d.sessao.estado; delete d.sessao.lacunas;
    const n = B.normalizar(d);
    expect(n.sessao.estado).toBe('completa');
    expect(n.sessao.esquema_original).toBe('navi-ble-testes/1');
    expect((await B.validarPacote((await zipDe(d)).zip)).ok).toBe(true);
  });

  test('backup parcial (sessão em andamento) e lacunas vão no pacote', async () => {
    const d = sessao({ estado: 'em_andamento', lacunas: [{ id: 'LC1', tipo: 'gravacao_pausada', motivo: 'sem espaço', inicio_mono_ms: 3000, fim_mono_ms: 9000 }] });
    const { zip, manifesto } = await zipDe(d);
    expect(manifesto.parcial).toBe(true);
    const v = await B.validarPacote(zip);
    expect(v.ok).toBe(true);
    expect(v.dados.sessao.lacunas).toEqual(d.sessao.lacunas);
  });
});

test.describe('backup: o ZIP é tratado como não confiável', () => {
  test('arquivo alterado com CRC refeito: o SHA-256 do manifesto acusa', async () => {
    const { arquivos } = await zipDe(sessao());
    const adulterado = Z.zipar(trocar(arquivos, B.ARQ.amostras, t => t.replace('"rssi_dbm":-50', '"rssi_dbm":-49')));
    const v = await B.validarPacote(adulterado);
    expect(v.ok).toBe(false);
    expect(v.erros.join(' ')).toMatch(/amostras\.jsonl: SHA-256 não confere/);
  });
  test('ZIP truncado, vazio ou que não é ZIP', async () => {
    const { zip } = await zipDe(sessao());
    for (const ruim of [zip.slice(0, zip.length - 40), zip.slice(0, 200), new Uint8Array(0), Z.utf8('não é zip')]) {
      const v = await B.validarPacote(ruim);
      expect(v.ok).toBe(false);
      expect(v.erros.length).toBeGreaterThan(0);
    }
  });
  test('contagem do manifesto diferente do arquivo', async () => {
    const { arquivos } = await zipDe(sessao());
    const v = await B.validarPacote(Z.zipar(trocar(arquivos, 'manifesto.json', t => t.replace('"amostras": 24', '"amostras": 30'))));
    expect(v.erros.join(' ')).toMatch(/Contagem de amostras: 24 no arquivo, 30 no manifesto/);
  });
  test('arquivo fora do manifesto, obrigatório faltando, nome perigoso, repetido, comprimido, entradas demais e tamanho', async () => {
    const { arquivos, zip } = await zipDe(sessao());
    expect((await B.validarPacote(Z.zipar([...arquivos, { nome: 'extra.txt', dados: 'x' }]))).erros.join(' ')).toMatch(/fora do manifesto/);
    expect((await B.validarPacote(Z.zipar(arquivos.filter(a => a.nome !== B.ARQ.lacunas)))).erros.join(' ')).toMatch(/Falta o arquivo obrigatório canonico\/lacunas\.json/);
    for (const nome of ['../fora.json', '/abs.json', 'a/b/c.json', 'c:\\x.json', 'ok/../x.json', '']) {
      expect(() => Z.deszipar(Z.zipar([{ nome, dados: '{}' }]))).toThrow(/não permitido|inválido/);
    }
    expect(() => Z.deszipar(Z.zipar([{ nome: 'a.json', dados: '1' }, { nome: 'a.json', dados: '2' }]))).toThrow(/repetido/);
    const comp = Z.zipar([{ nome: 'a.json', dados: '{}' }]);
    comp[8] = 8; // método "deflate" no cabeçalho local
    const ini = comp.length - 22 - 46 - 6; comp[ini + 10] = 8; // e no índice central
    expect(() => Z.deszipar(comp)).toThrow(/comprimido/);
    expect(() => Z.deszipar(Z.zipar([...Array(5)].map((_, i) => ({ nome: `f${i}.txt`, dados: 'x' }))), { entradas: 4 })).toThrow(/limite 4/);
    expect(() => Z.deszipar(zip, { bytesZip: 1000 })).toThrow(/grande demais/);
    expect((await B.validarPacote(zip, { bytesZip: 1000 })).ok).toBe(false);
  });
  test('vínculo quebrado (amostra de ponto inexistente) e RSSI impossível', async () => {
    const d = sessao();
    d.amostras[0].id_ponto = 'P999';
    d.amostras[1].rssi_dbm = 0 + 300;
    const v = await B.validarPacote((await zipDe(d)).zip);
    expect(v.ok).toBe(false);
    expect(v.erros.join(' ')).toMatch(/ponto inexistente \(P999\)/);
    expect(v.erros.join(' ')).toMatch(/RSSI impossível \(300\)/);
  });
  test('pacote do formato antigo abre só para revisar, nunca para restaurar', async () => {
    const zip = Z.zipar(T.pacote({ ...sessao(), esquema: 'navi-ble-testes/1' }));
    const v = await B.validarPacote(zip);
    expect(v.ok).toBe(false);
    expect(v.legado).toBe(true);
    expect(v.dados.amostras).toHaveLength(24);
  });
});

test.describe('decisões por janela', () => {
  test('"sem_sinal" e "indefinido" são estados diferentes; versão da regra em cada linha; pausa marcada', () => {
    const d = sessao({
      amostras: [[500, 'A', -60], [900, 'B', -62], [1500, 'A', -61], [2200, 'B', -63]],
      pontos: [
        { id: 'P001', tipo: 'ponto', id_rodada: 'R1', cenario: 'andar', andar_real: '1', inicio_mono_ms: 0, fim_mono_ms: 5000 },
        { id: 'P002', tipo: 'ponto', id_rodada: 'R1', cenario: 'controle_sem_beacons', andar_real: '1', beacons_ligados: 'nenhum', inicio_mono_ms: 20000, fim_mono_ms: 25000 },
        { id: 'P003', tipo: 'ponto', id_rodada: 'R1', cenario: 'andar', andar_real: '1', inicio_mono_ms: 30000, fim_mono_ms: 35000 }
      ],
      eventos: [{ seq: 1, tipo: 'scan_pausado', mono_ms: 31000, utc_ms: T0 }, { seq: 2, tipo: 'scan_retomado', mono_ms: 33000, utc_ms: T0 }]
    });
    d.amostras.forEach(a => { a.id_ponto = 'P001'; });
    const an = T.analisar(d), decs = B.decisoes(d, an);
    const de = (id, regra) => decs.find(x => x.ponto_id === id && x.versao_regra.startsWith(regra));
    expect(de('P001', 'sombra')).toMatchObject({ estado_sinal: 'com_sinal', andar_estimado: 'indefinido', candidato_beacon_id: 'A', versao_regra: 'sombra-v1:5s/5dB/2j' });
    expect(de('P001', 'sombra').motivo).toMatch(/abaixo de 5 dB/);
    expect(de('P002', 'atual')).toMatchObject({ estado_sinal: 'sem_sinal', andar_estimado: null, versao_regra: 'atual-v1' });
    expect(de('P002', 'sombra')).toMatchObject({ estado_sinal: 'sem_sinal', andar_estimado: null });
    expect(de('P003', 'atual').estado_sinal).toBe('scan_pausado');
    expect(decs).toHaveLength(an.janelas.length * 2);
  });
});

test.describe('CSVs para o Google Planilhas', () => {
  const linhas = t => t.trimEnd().split('\n');
  test('sem cabeçalho, ponto e vírgula, colunas exatas, decimal com vírgula, IDs com prefixo', async () => {
    const d = sessao({ obsPonto: 'mesa de "madeira"; perto da janela\nsegunda linha' });
    const p = B.planilha(d, T.analisar(d));
    const pts = linhas(p[B.PLANILHA.pontos]);
    expect(pts).toHaveLength(1);
    expect(pts[0]).toBe('S20261204-150000-f1c7;P001;R1;andar;1;5;nenhum;;tela para cima;parado;0;12000;"mesa de ""madeira""; perto da janela segunda linha"');
    const am = linhas(p[B.PLANILHA.amostras]);
    expect(am).toHaveLength(24);
    expect(am[0]).toBe('S20261204-150000-f1c7;AM000001;P001;R1;A;0,5;-50;ibeacon');
    expect(am[5]).toBe('S20261204-150000-f1c7;AM000006;P001;R1;B;2500,5;;ibeacon'); // RSSI ausente = vazio, nunca 0
    const ds = linhas(p[B.PLANILHA.decisoes]);
    for (const l of ds) expect(l.split(';').length).toBeGreaterThanOrEqual(B.COLUNAS.decisoes.length);
    expect(ds[0]).toMatch(/^S20261204-150000-f1c7;P001-J1;P001;0;5000;1;/);
    for (const [nome, cols] of [[B.PLANILHA.pontos, B.COLUNAS.pontos], [B.PLANILHA.amostras, B.COLUNAS.amostras]]) {
      expect(p[nome]).not.toContain(cols.join(';')); // sem cabeçalho
    }
    expect(p[B.PLANILHA.amostras].split('\n').slice(0, -1).every(l => l.split(';').length === B.COLUNAS.amostras.length)).toBe(true);
  });
  test('campos de texto não viram fórmula; números negativos continuam números', () => {
    for (const [v, esperado] of [['=HYPERLINK("x")', `'=HYPERLINK("x")`], ['+5', "'+5"], ['-1', "'-1"], ['@soma', "'@soma"], ['  =1+1', "'  =1+1"], ['normal', 'normal'], [null, '']]) {
      expect(B.textoPlanilha(v)).toBe(esperado);
    }
    expect(B.numeroPlanilha(-45)).toBe('-45');
    expect(B.numeroPlanilha(1.25)).toBe('1,25');
    expect(B.numeroPlanilha(null)).toBe('');
    const d = sessao({ obsPonto: '=CMD()' });
    expect(B.planilha(d, T.analisar(d))[B.PLANILHA.pontos]).toContain(";'=CMD()");
    expect(B.normalizar(d).pontos[0].observacoes).toBe('=CMD()'); // o original fica intacto no ZIP
  });
  test('distancia_m: direta medida; senão √(h²+v²); senão horizontal; beacon de referência B', () => {
    const bs = sessao().beacons;
    expect(B.distanciaReferencia({ distancias: { A: { h: 3, v: 4, d: 4.9 } } }, bs)).toBe(4.9);
    expect(B.distanciaReferencia({ distancias: { A: { h: 3, v: 4 } } }, bs)).toBe(5);
    expect(B.distanciaReferencia({ distancias: { A: { h: 2 } } }, bs)).toBe(2);
    expect(B.distanciaReferencia({ distancias: { A: { v: 2 } } }, bs)).toBeNull();
    expect(B.distanciaReferencia({ beacon_referencia: 'B', distancias: { A: { h: 1 }, B: { h: 7 } } }, bs)).toBe(7);
    expect(B.distanciaReferencia({ distancias: { B: { h: 7 } } }, [bs[1]])).toBe(7); // só B cadastrado
  });
  test('linha da sessão: 17 colunas por tabulação, três em branco para a equipe, SHA do ZIP', async () => {
    const { manifesto, zip } = await zipDe(sessao({ obs: '=perigo\tcom tab' }));
    const sha = await B.sha256(zip);
    const c = B.linhaSessao(B.resumoParaPlanilha(manifesto), sha).split('\t');
    expect(c).toHaveLength(B.COLUNAS.sessao.length);
    expect(c.slice(0, 9)).toEqual(['S20261204-150000-f1c7', PK, '2026-12-04T15:00:00.000Z', '2026-12-04T15:00:20.000Z', 'completa', 'teste', 'FICTÍCIO Celular de teste', '14', T.ESQUEMA]);
    expect(c.slice(9, 12)).toEqual(['1', '24', String(manifesto.contagens.janelas)]);
    expect(c[12]).toBe(sha);
    expect(c.slice(13, 16)).toEqual(['', '', '']);
    expect(c[16]).toBe("'=perigo com tab");
  });
});

test.describe('fila de gravação', () => {
  const semTimer = () => () => {};
  test('recebidas e gravadas contadas à parte; "gravadas" só depois da confirmação; atraso medido', async () => {
    const arm = await ARM.abrir({ indexedDB: null });
    let t = 0;
    const g = ARM.criarGravador({ armazem: arm, sessaoId: 'S1', temporizador: semTimer, agora: () => t });
    for (let i = 1; i <= 10; i++) g.receber({ seq: i, rssi_dbm: -50 });
    expect(g.estado()).toMatchObject({ recebidas: 10, gravadas: 0, na_fila: 10 });
    t = 180;
    expect(await g.drenar()).toBe(true);
    expect(g.estado()).toMatchObject({ recebidas: 10, gravadas: 10, na_fila: 0, atraso_ms_max: 180 });
    const d = await arm.carregar('S1');
    expect(d).toBeNull(); // amostras sem metadados não viram sessão
    expect(await arm.contarAmostras('S1')).toBe(10);
  });
  test('falha de gravação: pausa, nada é descartado, o lote volta e grava depois', async () => {
    const arm = await ARM.abrir({ indexedDB: null });
    const falhas = [];
    const g = ARM.criarGravador({ armazem: arm, sessaoId: 'S1', temporizador: semTimer, aoFalha: (m, e) => falhas.push([m, e]) });
    arm._simularFalha(() => { const e = new Error('disco cheio'); e.name = 'QuotaExceededError'; throw e; });
    for (let i = 1; i <= 5; i++) g.receber({ seq: i });
    expect(await g.drenar()).toBe(false);
    expect(falhas[0][0]).toBe('espaco_insuficiente');
    g.receber({ seq: 6 }); // continua aceitando na memória: nunca descarta
    expect(g.estado()).toMatchObject({ pausado: true, recebidas: 6, gravadas: 0, na_fila: 6 });
    arm._simularFalha(null);
    expect(await g.tentarDeNovo()).toBe(true);
    expect(g.estado()).toMatchObject({ pausado: false, recebidas: 6, gravadas: 6, na_fila: 0 });
    expect(await arm.contarAmostras('S1')).toBe(6);
  });
  test('fila cheia avisa (para pausar a coleta) em vez de descartar', async () => {
    const arm = await ARM.abrir({ indexedDB: null });
    const falhas = [];
    const g = ARM.criarGravador({ armazem: arm, sessaoId: 'S1', limiteFila: 3, temporizador: semTimer, aoFalha: m => falhas.push(m) });
    for (let i = 1; i <= 5; i++) g.receber({ seq: i });
    expect(falhas).toEqual(['fila_cheia']);
    expect(g.estado().na_fila).toBe(5);
    expect(await g.tentarDeNovo()).toBe(true);
    expect(await arm.contarAmostras('S1')).toBe(5);
  });
  test('restauração: sessão que já existe não é sobrescrita', async () => {
    const arm = await ARM.abrir({ indexedDB: null });
    const { amostras, ...meta } = B.paraSessao(B.normalizar(sessao()));
    await arm.restaurar({ meta, amostras });
    await expect(arm.restaurar({ meta: { ...meta, beacons: [] }, amostras: [] })).rejects.toThrow(/já existe/);
    expect((await arm.carregar(meta.sessao.id)).amostras).toHaveLength(24);
  });
});
