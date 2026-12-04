// Modo de testes BLE (APK interno): cálculo das janelas, decisões, resumos e pacote exportado.
// TODOS os dados aqui são FICTÍCIOS, montados à mão para testar o código. Não são medições.
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const RAIZ = path.join(__dirname, '..', '..');
const T = require(path.join(RAIZ, 'app-android/modo-testes/js/testes-ble-nucleo.js'));
const Z = require(path.join(RAIZ, 'app-android/modo-testes/js/testes-ble-zip.js'));

const UUID = 'FDA50693-A4E2-4FB1-AFCF-C6EB07647825';
const A = { id: 'A', formato: 'ibeacon', uuid: UUID, major: 1, minor: 1, andar: '1' };
const B = { id: 'B', formato: 'ibeacon', uuid: UUID, major: 1, minor: 2, andar: '2' };

/** Sessão fictícia mínima. pontos: [{id, ini, fim, ...}] em ms monotônicos; amostras: [[mono, beacon, rssi]]. */
function sessao({ pontos = [], amostras = [], eventos = [], beacons = [A, B] } = {}) {
  return {
    esquema: T.ESQUEMA,
    sessao: { id: 'S-FICTICIA', ficticio: true, criada_utc_ms: Date.UTC(2026, 11, 4, 15, 0, 0), janela_s: 5, ambiente: 'corredor fictício', aparelho: {}, app: {}, scan: {} },
    beacons,
    rodadas: [{ id: 'R1', inicio_mono_ms: 0 }],
    pontos: pontos.map(p => ({ tipo: 'ponto', id_rodada: 'R1', cenario: 'distancia', rotulo: p.id, inicio_mono_ms: p.ini, fim_mono_ms: p.fim, ...p })),
    amostras: amostras.map(([mono, b, rssi], i) => ({ seq: i + 1, id_rodada: 'R1', id_beacon: b, mono_ms: mono, utc_ms: Date.UTC(2026, 11, 4, 15, 0, 0) + mono, rssi_dbm: rssi, potencia_1m_anunciada_dbm: -59, tx_power_level_dbm: null })),
    eventos
  };
}

test.describe('estatística', () => {
  test('quantil linear (tipo 7) e mediana', () => {
    expect(T.quantil([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(T.quantil([10, 20, 30, 40, 50], 0.1)).toBeCloseTo(14, 10);
    expect(T.quantil([10, 20, 30, 40, 50], 0.9)).toBeCloseTo(46, 10);
    expect(T.mediana([-70, -60, -65])).toBe(-65);
    expect(T.quantil([], 0.5)).toBeNull();
  });
});

test.describe('cadastro de A e B', () => {
  test('identidade = formato + UUID + major + minor; UUID igual com minor diferente é válido', () => {
    expect(T.identidade(A)).toBe(`ibeacon:${UUID}:1:1`);
    expect(T.validarCadastro([A, B]).erros).toEqual([]);
  });
  test('identidade idêntica em A e B é bloqueio', () => {
    const r = T.validarCadastro([A, { ...B, minor: 1 }]);
    expect(r.erros.join(' ')).toMatch(/A e B têm a mesma identidade/);
  });
  test('com um beacon só, a sessão pode começar: o outro vira aviso, não erro', () => {
    const r = T.validarCadastro([A, { id: 'B', formato: 'ibeacon' }]);
    expect(r.erros).toEqual([]);
    expect(r.avisos.join(' ')).toMatch(/Beacon B sem identidade: a sessão vai coletar só o A/);
    expect(T.cadastrados([A, { id: 'B', formato: 'ibeacon' }]).map(b => b.id)).toEqual(['A']);
  });
  test('sem nenhum beacon com identidade é erro, sem acusar "mesma identidade"', () => {
    const r = T.validarCadastro([{ id: 'A', formato: 'ibeacon' }, { id: 'B', formato: 'ibeacon' }]);
    expect(r.erros.join(' ')).toMatch(/Cadastre pelo menos um beacon/);
    expect(r.erros.join(' ')).not.toMatch(/mesma identidade/);
  });
});

test.describe('janelas de 5 s', () => {
  test('ponto de 12 s gera 2 janelas inteiras e 1 parcial; janela vazia também conta', () => {
    const d = sessao({ pontos: [{ id: 'P1', ini: 0, fim: 12000 }], amostras: [[1000, 'A', -60], [2000, 'A', -61]] });
    const an = T.analisar(d);
    const j = an.janelas.filter(x => x.id_ponto === 'P1');
    expect(j.map(x => [x.inicio_rel_s, x.duracao_s, x.parcial])).toEqual([[0, 5, false], [5, 5, false], [10, 2, true]]);
    expect(j.map(x => x.n_A)).toEqual([2, 0, 0]);
    const r = an.resumoPontos.find(x => x.id_ponto === 'P1' && x.id_beacon === 'A');
    expect(r.janelas_inteiras).toBe(2);
    expect(r.janelas_com_deteccao).toBe(1);
    expect(r.pct_janelas_com_deteccao).toBe(50);
  });

  test('beacon nunca ouvido no ponto: zero amostras e "sem_deteccao", sem inventar RSSI', () => {
    const d = sessao({ pontos: [{ id: 'P1', ini: 0, fim: 10000 }], amostras: [[1000, 'A', -60]] });
    const r = T.analisar(d).resumoPontos.find(x => x.id_ponto === 'P1' && x.id_beacon === 'B');
    expect(r.n_amostras).toBe(0);
    expect(r.rssi_mediana_dbm).toBe(T.SEM);
    expect(r.tempo_ate_primeira_deteccao_s).toBe(T.SEM);
  });

  test('resumo do ponto: mediana, P10/P90, IIQ, amostras/s, primeira detecção e maior intervalo', () => {
    const am = [[2000, 'A', -60], [3000, 'A', -62], [4000, 'A', -64], [9000, 'A', -66], [10000, 'A', -68]];
    const r = T.analisar(sessao({ pontos: [{ id: 'P1', ini: 0, fim: 15000 }], amostras: am })).resumoPontos.find(x => x.id_beacon === 'A');
    expect(r.n_amostras).toBe(5);
    expect(r.rssi_mediana_dbm).toBe(-64);
    expect(r.rssi_p10_dbm).toBeCloseTo(-67.2, 10);
    expect(r.rssi_p90_dbm).toBeCloseTo(-60.8, 10);
    expect(r.rssi_iqr_db).toBe(4);
    expect(r.amostras_por_s).toBeCloseTo(5 / 15, 10);
    expect(r.tempo_ate_primeira_deteccao_s).toBe(2);
    expect(r.maior_intervalo_sem_anuncio_s).toBe(5); // de 4 s a 9 s (e de 10 s ao fim, 15 s)
  });

  test('janela que cruza uma pausa do scan sai das válidas', () => {
    const d = sessao({ pontos: [{ id: 'P1', ini: 0, fim: 10000 }], amostras: [],
      eventos: [{ seq: 1, tipo: 'scan_pausado', mono_ms: 6000, detalhe: 'tela apagada' }, { seq: 2, tipo: 'scan_retomado', mono_ms: 8000 }] });
    const j = T.analisar(d).janelas;
    expect(j.map(x => x.situacao)).toEqual(['valida', 'scan_pausado']);
  });
});

test.describe('regra atual ("perto de", js/beacons.js) refeita sobre o bruto', () => {
  test('respeita o corte de 500 ms da navegação e só decide com 2 leituras dentro de 2 m', () => {
    // RSSI -59 com potência -59 = 1 m. Leituras a 0,1 s uma da outra: a navegação só usa uma a cada 0,5 s.
    const am = [[100, 'A', -59], [200, 'A', -59], [300, 'A', -59], [700, 'A', -59]];
    const an = T.analisar(sessao({ pontos: [{ id: 'P1', ini: 0, fim: 5000 }], amostras: am }));
    expect(an.amostras.map(x => x.usada_pela_regra_atual)).toEqual(['sim', 'nao', 'nao', 'sim']);
    expect(an.janelas[0].regra_atual_beacon).toBe('A');
    expect(an.janelas[0].regra_atual_andar).toBe('1');
  });

  test('sinal antigo: mais de 8 s sem leitura vira "sem_decisao"', () => {
    const am = [[100, 'A', -59], [700, 'A', -59]];
    const an = T.analisar(sessao({ pontos: [{ id: 'P1', ini: 0, fim: 15000 }], amostras: am }));
    expect(an.janelas.map(x => x.regra_atual_beacon)).toEqual(['A', 'sem_decisao', 'sem_decisao']);
  });
});

test.describe('linha de base experimental (modo sombra, não comanda a navegação)', () => {
  test('sem amostras: "sem_sinal"; empate dentro da margem: "indefinido"; nunca vira andar confirmado', () => {
    const am = [[1000, 'A', -70], [1200, 'B', -71]];
    const an = T.analisar(sessao({ pontos: [{ id: 'P1', ini: 0, fim: 10000, andar_real: '1' }], amostras: am }));
    expect(an.janelas.map(x => x.sombra_proposta)).toEqual(['indefinido', 'sem_sinal']);
    expect(an.janelas.map(x => x.sombra_andar_confirmado)).toEqual(['nenhum', 'nenhum']);
  });

  test('só confirma o andar depois de 2 janelas seguidas com a mesma proposta', () => {
    const am = [[1000, 'A', -60], [1500, 'B', -80], [6000, 'A', -60], [6500, 'B', -80], [11000, 'A', -61]];
    const an = T.analisar(sessao({ pontos: [{ id: 'P1', ini: 0, fim: 15000, andar_real: '1' }], amostras: am }));
    expect(an.janelas.map(x => x.sombra_proposta)).toEqual(['1', '1', '1']);
    expect(an.janelas.map(x => x.sombra_andar_confirmado)).toEqual(['nenhum', '1', '1']);
    expect(an.janelas.map(x => x.sombra_decisao)).toEqual(['indefinido', '1', '1']);
  });
});

test.describe('confusão entre andares', () => {
  test('conta acerto, errado, indefinido e sem sinal sobre todas as janelas válidas, inclusive vazias', () => {
    // Andar real 1. Janela 1: A e B, B mais forte (aponta 2). Janelas 2-3: B mais forte. Janela 4: vazia.
    const am = [[1000, 'A', -80], [1100, 'B', -60], [6000, 'B', -60], [11000, 'B', -60]];
    const an = T.analisar(sessao({ pontos: [{ id: 'P1', ini: 0, fim: 20000, andar_real: '1', cenario: 'andar' }], amostras: am }));
    const c = an.confusao.find(x => x.regra === 'sombra' && x.andar_real === '1' && x.cenario === 'andar');
    expect(c.janelas_validas).toBe(4);
    expect(c.acerto).toBe(0);
    expect(c.andar_errado).toBe(2);
    expect(c.indefinido).toBe(1);
    expect(c.sem_sinal).toBe(1);
    expect(c.pct_ambos_audiveis).toBe(25);
    expect(c.pct_outro_andar_mais_forte_quando_ambos).toBe(100);
  });
});

test.describe('transição entre andares', () => {
  test('mede falsos saltos antes da chegada marcada e o tempo até confirmar o novo andar', () => {
    const am = [];
    for (let t = 500; t < 30000; t += 500) am.push([t, t < 20000 ? 'A' : 'B', -60]);
    am.push([4000, 'B', -50]); // salto falso: B forte antes da chegada
    am.sort((x, y) => x[0] - y[0]);
    const d = sessao({
      pontos: [
        { id: 'T1', tipo: 'transicao', cenario: 'transicao', ini: 0, fim: 30000, andar_origem: '1', andar_destino: '2' },
        { id: 'C1', tipo: 'chegada', cenario: 'transicao', ini: 20000, fim: 20000, andar_real: '2' }
      ],
      amostras: am
    });
    const tr = T.analisar(d).transicoes.find(x => x.regra === 'sombra');
    expect(tr.id_transicao).toBe('T1');
    expect(tr.chegada_marcada).toBe('sim');
    // janela 1 propõe o andar 2 (B forte), mas a persistência impede a confirmação: nenhum salto confirmado antes da chegada
    expect(tr.janelas_com_destino_antes_da_chegada).toBe(0);
    expect(tr.tempo_ate_confirmar_destino_s).toBe(10); // 2 janelas de 5 s depois da chegada
    expect(tr.confirmou_destino).toBe('sim');
    const semChegada = T.analisar({ ...d, pontos: d.pontos.filter(p => p.tipo !== 'chegada') }).transicoes.find(x => x.regra === 'sombra');
    expect(semChegada.chegada_marcada).toBe('nao');
    expect(semChegada.tempo_ate_confirmar_destino_s).toBe(T.SEM);
  });
});

test.describe('pacote exportado', () => {
  test('CSVs em UTF-8 com unidades no cabeçalho, ligados por IDs, com pontos sem amostras', () => {
    const d = sessao({ pontos: [{ id: 'P1', ini: 0, fim: 10000, observacoes: 'porta, "fechada"' }, { id: 'P2', ini: 10000, fim: 20000 }], amostras: [[1000, 'A', -60]] });
    const arq = T.arquivosCSV(d, T.analisar(d));
    expect(Object.keys(arq).sort()).toEqual(['amostras.csv', 'beacons.csv', 'confusao_andares.csv', 'eventos.csv', 'janelas.csv', 'pontos.csv', 'resumo_cenarios.csv', 'resumo_pontos.csv', 'rodadas.csv', 'transicoes.csv']);
    const amostras = arq['amostras.csv'].split('\n');
    expect(amostras[0]).toContain('rssi_dbm');
    expect(amostras[0]).toContain('mono_ms');
    expect(amostras[0]).toContain('id_sessao');
    expect(amostras[1]).toContain('nao_disponivel'); // Tx Power Level não veio no anúncio
    const pontos = arq['pontos.csv'];
    expect(pontos).toContain('"porta, ""fechada"""');
    expect(pontos).toContain('P2');
    expect(pontos).toContain('nao_informado');
    expect(arq['resumo_pontos.csv']).toMatch(/P2,.*,B,0,/);
  });

  test('ZIP reabre igual: os CSVs refeitos a partir do pacote são idênticos', () => {
    const d = sessao({ pontos: [{ id: 'P1', ini: 0, fim: 10000, andar_real: '1' }], amostras: [[1000, 'A', -60], [1500, 'B', -72]] });
    const arquivos = T.pacote(d);
    const nomes = arquivos.map(a => a.nome);
    expect(nomes).toContain('dados.json');
    expect(nomes).toContain('LEIA-ME.txt');
    const zip = Z.zipar(arquivos);
    const lidos = Z.deszipar(zip);
    const d2 = T.lerPacote(lidos.map(a => ({ nome: a.nome, texto: Z.deUtf8(a.dados) })));
    const csv1 = T.arquivosCSV(d, T.analisar(d)), csv2 = T.arquivosCSV(d2, T.analisar(d2));
    expect(csv2).toEqual(csv1);
    expect(T.pacote(d2).find(a => a.nome === 'LEIA-ME.txt').dados).toMatch(/FICTÍCIOS/);
  });

  test('pacote de outro formato é recusado', () => {
    expect(() => T.lerPacote([{ nome: 'dados.json', texto: '{"esquema":"outra-coisa"}' }])).toThrow(/não é um pacote do modo de testes/);
  });

  test('ZIP corrompido é recusado', () => {
    const zip = Z.zipar([{ nome: 'a.txt', dados: 'abc' }]);
    zip[31 + 5] ^= 0xff;
    expect(() => Z.deszipar(zip)).toThrow(/corrompido/);
  });
});
