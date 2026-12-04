#!/usr/bin/env node
// Navi — análise local e reproduzível dos pacotes do modo de testes BLE. Só Node, sem instalar nada.
// Uso:
//   node ferramentas/ble/analisar.mjs pacote1.zip [pacote2.zip …] [--saida=pasta] [--planta=planta.json] [--margens=3,5,8]
// Gera na pasta de saída (padrão: ./analise-ble):
//   relatorio.json   medido / ajustado / hipóteses, separados
//   relatorio.md     resumo legível (modelo por ambiente, validação, atenuações, andares)
//   simulacao.json   (com --planta) previsão por zona, áreas sem evidência e próximos pontos para medir
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const Z = require('../../app-android/modo-testes/js/testes-ble-zip.js');
const T = require('../../app-android/modo-testes/js/testes-ble-nucleo.js');
const B = require('../../app-android/modo-testes/js/testes-ble-backup.js');
const M = require('./modelo.js');

const args = process.argv.slice(2);
const opc = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => a.slice(2).split('=')));
const zips = args.filter(a => !a.startsWith('--'));
if (!zips.length) { console.error('Uso: node ferramentas/ble/analisar.mjs pacote.zip [...] [--saida=pasta] [--planta=planta.json]'); process.exit(1); }

// Backup (formato com manifesto): só entra se passar na conferência completa. Formato antigo (dados.json): aceito para análise.
const pacotes = [];
for (const f of zips) {
  const v = await B.validarPacote(new Uint8Array(readFileSync(f)));
  if (v.ok || (v.legado && v.dados)) { pacotes.push(v.dados); if (v.legado) console.error(`${f}: formato antigo, sem manifesto (analisado mesmo assim).`); continue; }
  console.error(`${f}: não passou na conferência:\n  ${v.erros.join('\n  ')}`);
  process.exit(2);
}
const rel = M.analisarPacotes(pacotes, opc.margens ? { margens: opc.margens.split(',').map(Number) } : {});
const saida = resolve(opc.saida || 'analise-ble');
mkdirSync(saida, { recursive: true });
writeFileSync(resolve(saida, 'relatorio.json'), JSON.stringify(rel, null, 2));

const f = (v, c = 1) => (typeof v === 'number' ? v.toFixed(c) : String(v));
const md = [
  '# Análise BLE do Navi', '',
  rel.ficticio ? '**ATENÇÃO: há pacotes com DADOS FICTÍCIOS.**\n' : '',
  `Pacotes: ${pacotes.map(p => p.sessao.id).join(', ')}`, '',
  '## Modelo por ambiente (AJUSTADO): RSSI(d) = A − 10·n·log10(d / 1 m)', '',
  '| Ambiente | Situação | A a 1 m (dBm) | n | Desvio residual (dB) | Pontos | Validação | MAE (dB) | P90 erro (dB) | MAE (m) | P90 erro (m) |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  ...rel.ajustado.modelos_por_ambiente.map(m => {
    const a = m.ajuste, v = m.validacao;
    return `| ${m.ambiente} | ${a.status} | ${a.status === 'ok' ? f(a.A_ref_1m_dbm) : '—'} | ${a.status === 'ok' ? f(a.n, 2) : '—'} | ${a.status === 'ok' ? f(a.desvio_residual_db) : '—'} | ${a.pontos} | ${v.status === 'ok' ? v.reservado_por + ', ' + v.dobras + ' dobras' : v.status} | ${v.status === 'ok' ? f(v.mae_db) : '—'} | ${v.status === 'ok' ? f(v.p90_erro_abs_db) : '—'} | ${v.status === 'ok' ? f(v.mae_m, 2) : '—'} | ${v.status === 'ok' ? f(v.p90_erro_abs_m, 2) : '—'} |`;
  }),
  '', 'Pontos sem detecção ficam fora do ajuste (nunca viram RSSI zero) e são listados em relatorio.json.', '',
  '## Atenuação aparente (MEDIDO): mediana sem obstáculo − mediana com obstáculo', '',
  '| Ambiente | Obstáculo | Material | Beacon | Distância (m) | Atenuação (dB) | % janelas sem → com | Aviso |', '|---|---|---|---|---|---|---|---|',
  ...rel.medido.atenuacoes.map(a => `| ${a.ambiente} | ${a.obstaculo} | ${a.material} | ${a.beacon} | ${f(a.distancia_m, 2)} | ${f(a.atenuacao_aparente_db)} | ${f(a.pct_janelas_com_deteccao_sem, 0)} → ${f(a.pct_janelas_com_deteccao_com, 0)} | ${[a.leitura, a.aviso].filter(Boolean).join('; ') || '—'} |`),
  '', '## Andares (MEDIDO): janelas válidas, inclusive vazias', '',
  '| Sessão | Regra | Cenário | Andar real | Janelas | Acerto | Errado | Indefinido | Sem sinal | % ambos audíveis | % outro andar mais forte |', '|---|---|---|---|---|---|---|---|---|---|---|',
  ...rel.medido.confusao_andares.map(c => `| ${c.sessao} | ${c.regra} | ${c.cenario} | ${c.andar_real} | ${c.janelas_validas} | ${c.acerto} | ${c.andar_errado} | ${c.indefinido} | ${c.sem_sinal} | ${f(c.pct_ambos_audiveis, 0)} | ${f(c.pct_outro_andar_mais_forte_quando_ambos, 0)} |`),
  '', '## Linha de base em sombra com outras margens (EXPLORATÓRIO, mesmas janelas)', '',
  '| Margem (dB) | Janelas | Acerto | Errado | Indefinido | Sem sinal |', '|---|---|---|---|---|---|',
  ...rel.exploracao_margens_linha_de_base.map(e => `| ${e.margem_db} | ${e.janelas_validas} | ${e.acerto} | ${e.andar_errado} | ${e.indefinido} | ${e.sem_sinal} |`),
  '', `Diferença entre unidades (A − B, mesma distância): ${JSON.stringify(rel.medido.diferenca_entre_unidades)}`,
  `Detecções com o beacon desligado (controle): ${rel.medido.deteccoes_com_beacon_desligado.length ? JSON.stringify(rel.medido.deteccoes_com_beacon_desligado) : 'nenhuma'}`,
  '', '## Hipóteses (não medidas)', '', ...rel.hipoteses.map(h => '- ' + h), ''
].join('\n');
writeFileSync(resolve(saida, 'relatorio.md'), md);

if (opc.planta) {
  const sim = M.simularZonas(rel, JSON.parse(readFileSync(opc.planta, 'utf8')));
  writeFileSync(resolve(saida, 'simulacao.json'), JSON.stringify(sim, null, 2));
}
console.log(`Análise gravada em ${saida}`);
