// Análise fora do app (ferramentas/ble): modelo log-distância, validação reservada, atenuação e simulação por zonas.
// Dados FICTÍCIOS gerados por fórmula conhecida (A = −59 dBm, n = 2), só para testar o código.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, expect } = require('@playwright/test');

const RAIZ = path.join(__dirname, '..', '..');
const M = require(path.join(RAIZ, 'ferramentas/ble/modelo.js'));
const T = require(path.join(RAIZ, 'app-android/modo-testes/js/testes-ble-nucleo.js'));
const Z = require(path.join(RAIZ, 'app-android/modo-testes/js/testes-ble-zip.js'));
const UUID = 'FDA50693-A4E2-4FB1-AFCF-C6EB07647825';

/** Sessão fictícia: pontos de 10 s; RSSI = −59 − 20·log10(d) + ruído determinístico de ±1 dB (+ atenuação). */
function sessaoFicticia(pontos, ambiente = 'corredor fictício') {
  const d = { esquema: T.ESQUEMA, sessao: { id: 'S-FIC', ficticio: true, criada_utc_ms: 0, janela_s: 5, ambiente, aparelho: { fabricante: 'FIC', modelo: 'X' } },
    beacons: [{ id: 'A', uuid: UUID, major: 1, minor: 1, andar: '1' }, { id: 'B', uuid: UUID, major: 1, minor: 2, andar: '2' }],
    rodadas: [], pontos: [], amostras: [], eventos: [] };
  let t = 0, seq = 0;
  pontos.forEach((p, i) => {
    if (!d.rodadas.find(r => r.id === p.rodada)) d.rodadas.push({ id: p.rodada, inicio_mono_ms: t });
    const id = 'P' + String(i + 1).padStart(3, '0');
    d.pontos.push({ id, tipo: 'ponto', id_rodada: p.rodada, cenario: p.cenario || 'distancia', rotulo: p.rotulo || `${p.beacon} ${p.m} m`, beacons_ligados: p.beacon,
      obstaculo: p.obstaculo || 'nenhum', altura_celular_m: 1, movimento: 'parado', inicio_mono_ms: t, fim_mono_ms: t + 10000, distancias: { [p.beacon]: { h: p.m, v: 0 } } });
    if (!p.mudo) for (let k = 0; k < 20; k++) {
      const ruido = [1, -1, 0.5, -0.5][k % 4];
      d.amostras.push({ seq: ++seq, id_rodada: p.rodada, id_ponto: id, id_beacon: p.beacon, mono_ms: t + 250 + k * 480, utc_ms: 0, rssi_dbm: Math.round(-59 - 20 * Math.log10(p.m) + ruido - (p.atenuacao || 0)), potencia_1m_anunciada_dbm: -59, tx_power_level_dbm: null });
    }
    t += 12000;
  });
  return d;
}
const curva = (beacon = 'A') => ['R1', 'R2', 'R3'].flatMap(r => [1, 2, 3, 4, 6, 8].map(m => ({ rodada: r, beacon, m })));

test.describe('modelo log-distância por ambiente', () => {
  test('recupera A e n de dados gerados pela fórmula e valida com rodadas inteiras reservadas', () => {
    const rel = M.analisarPacotes([sessaoFicticia(curva())]);
    expect(rel.ficticio).toBe(true);
    const m = rel.ajustado.modelos_por_ambiente[0];
    expect(m.ajuste.status).toBe('ok');
    expect(m.ajuste.A_ref_1m_dbm).toBeGreaterThan(-60.5);
    expect(m.ajuste.A_ref_1m_dbm).toBeLessThan(-57.5);
    expect(m.ajuste.n).toBeGreaterThan(1.85);
    expect(m.ajuste.n).toBeLessThan(2.15);
    expect(m.validacao).toMatchObject({ status: 'ok', reservado_por: 'rodada inteira', dobras: 3 });
    expect(m.validacao.mae_db).toBeLessThan(1.5);
    expect(m.validacao.p90_erro_abs_db).toBeGreaterThanOrEqual(m.validacao.mae_db - 1e-9);
    expect(typeof m.validacao.mae_m).toBe('number');
  });

  test('menos de 3 distâncias distintas: "amostra_insuficiente", sem precisão aparente', () => {
    const rel = M.analisarPacotes([sessaoFicticia([{ rodada: 'R1', beacon: 'A', m: 1 }, { rodada: 'R1', beacon: 'A', m: 2 }])]);
    expect(rel.ajustado.modelos_por_ambiente[0].ajuste.status).toBe(M.INSUF);
    expect(rel.ajustado.modelos_por_ambiente[0].validacao.status).toBe(M.INSUF);
  });

  test('ponto sem detecção fica fora do ajuste (não vira RSSI zero) e é listado', () => {
    const pts = [...curva().filter(p => p.rodada === 'R1'), { rodada: 'R1', beacon: 'A', m: 8, mudo: true }];
    const m = M.analisarPacotes([sessaoFicticia(pts)]).ajustado.modelos_por_ambiente[0];
    expect(m.pontos_sem_deteccao).toEqual([{ beacon: 'A', distancia_m: 8, rodada: 'R1' }]);
    expect(m.ajuste.pontos).toBe(6);
  });
});

test.describe('atenuação e diferença entre unidades', () => {
  test('atenuação aparente = mediana sem obstáculo − mediana com obstáculo, no mesmo par e distância', () => {
    const rel = M.analisarPacotes([sessaoFicticia([
      { rodada: 'R1', beacon: 'A', m: 3, cenario: 'parede' }, { rodada: 'R1', beacon: 'A', m: 3, cenario: 'parede', obstaculo: 'porta fechada', atenuacao: 6 }
    ])]);
    const a = rel.medido.atenuacoes[0];
    expect(a.obstaculo).toBe('porta fechada');
    expect(a.atenuacao_aparente_db).toBe(6);
    expect(a.leitura).toBe('efeito da porta, não da parede inteira');
  });

  test('sem ponto de controle sem obstáculo, não inventa atenuação', () => {
    const rel = M.analisarPacotes([sessaoFicticia([{ rodada: 'R1', beacon: 'A', m: 3, cenario: 'parede', obstaculo: 'parede' }])]);
    expect(rel.medido.atenuacoes[0].atenuacao_aparente_db).toBe('sem_controle_sem_obstaculo');
  });

  test('diferença entre A e B na mesma distância', () => {
    const pts = [{ rodada: 'R1', beacon: 'A', m: 2 }, { rodada: 'R1', beacon: 'B', m: 2, atenuacao: 3 }];
    expect(M.analisarPacotes([sessaoFicticia(pts)]).medido.diferenca_entre_unidades.mediana_a_menos_b_db).toBe(3);
  });
});

test.describe('simulação por zonas', () => {
  test('separa área coberta por medição, extrapolação e falta de evidência entre andares; nunca confirma andar', () => {
    const rel = M.analisarPacotes([sessaoFicticia(curva())]);
    const sim = M.simularZonas(rel, {
      ambiente: 'corredor fictício',
      beacons: [{ id: 'A', andar: '1', x: 0, y: 0, z: 0 }],
      zonas: [{ id: 'Z1', andar: '1', x: 3, y: 0, z: 0 }, { id: 'Z2', andar: '1', x: 20, y: 0, z: 0 }, { id: 'Z3', andar: '2', x: 0, y: 0, z: 3 }]
    });
    expect(sim.zonas.map(z => z.situacao)).toEqual(['coberta_por_medicao', 'area_sem_evidencia', 'area_sem_evidencia']);
    expect(sim.zonas[1].previsoes[0].evidencia).toBe('extrapolado_fora_da_faixa_medida');
    expect(sim.zonas[2].previsoes[0].evidencia).toBe('sem_evidencia_entre_andares');
    expect(sim.zonas.every(z => z.pode_confirmar_andar === false)).toBe(true);
    expect(sim.proximos_pontos_para_medir.map(p => p.zona)).toEqual(['Z2', 'Z3']);
    expect(sim.zonas[0].previsoes[0].rssi_previsto_dbm).toBeCloseTo(-59 - 20 * Math.log10(3), 0);
  });
});

test('script local: lê o ZIP exportado e grava relatorio.json, relatorio.md e simulacao.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-ble-'));
  const zip = path.join(tmp, 'pacote.zip');
  fs.writeFileSync(zip, Z.zipar(T.pacote(sessaoFicticia(curva()))));
  const planta = path.join(tmp, 'planta.json');
  fs.writeFileSync(planta, JSON.stringify({ ambiente: 'corredor fictício', beacons: [{ id: 'A', andar: '1', x: 0, y: 0, z: 0 }], zonas: [{ id: 'Z1', andar: '1', x: 2, y: 0, z: 0 }] }));
  execFileSync(process.execPath, [path.join(RAIZ, 'ferramentas/ble/analisar.mjs'), zip, `--saida=${tmp}/saida`, `--planta=${planta}`]);
  const md = fs.readFileSync(path.join(tmp, 'saida/relatorio.md'), 'utf8');
  expect(md).toContain('DADOS FICTÍCIOS');
  expect(md).toContain('rodada inteira, 3 dobras');
  expect(md).toContain('Linha de base em sombra com outras margens (EXPLORATÓRIO');
  expect(JSON.parse(fs.readFileSync(path.join(tmp, 'saida/simulacao.json'), 'utf8')).zonas[0].situacao).toBe('coberta_por_medicao');
});
