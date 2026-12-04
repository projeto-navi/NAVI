// Modo de testes BLE (só no APK interno), com Bluetooth e seletor de arquivos FALSOS. Dados FICTÍCIOS.
// Os arquivos do modo de testes ficam em app-android/modo-testes e só entram no APK: aqui são servidos por rota,
// imitando o que scripts/copiar-site.mjs faz no app.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const N = require('../apoio/navi');
const { scriptInit } = require('../apoio/bluetooth-falso');

const RAIZ = path.join(__dirname, '..', '..');
const MODO = path.join(RAIZ, 'app-android/modo-testes');
const T = require(path.join(MODO, 'js/testes-ble-nucleo.js'));
const Z = require(path.join(MODO, 'js/testes-ble-zip.js'));
const GERAL = { ...N.JA_VISITOU, 'navi-perfil': 'geral' };

test.use({ serviceWorkers: 'block' });
test.beforeEach(({}, info) => { test.skip(info.project.name !== 'celular', 'tela do app Android'); });

async function comoNoApk(page, { ble = {}, ativo = false } = {}) {
  await page.route(/\/(testes-ble\.html|js\/(testes-ble-[a-z]+|pagina-testes-ble|modo-testes)\.js|css\/testes-ble\.css)(\?.*)?$/, rota => {
    const rel = new URL(rota.request().url()).pathname.replace(/^\//, '');
    const tipo = rel.endsWith('.html') ? 'text/html; charset=utf-8' : rel.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8';
    rota.fulfill({ status: 200, contentType: tipo, body: fs.readFileSync(path.join(MODO, rel)) });
  });
  await page.addInitScript(scriptInit(ble));
  await page.addInitScript(() => {
    window.NAVI_TESTES_FICTICIOS = true;
    window.__arquivos = [];
    window.Capacitor.Plugins.NaviArquivos = {
      async informacoes() { return { fabricante: 'FICTÍCIO', modelo: 'Celular de teste', android: '14', sdk: 34, targetSdk: 36, versaoNativa: '0.0' }; },
      async manterTelaLigada(o) { window.__tela = o.ligada; },
      async salvar(o) {
        window.__arquivos.push(o);
        const bin = atob(o.base64), b = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
        const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), x => x.toString(16).padStart(2, '0')).join('');
        return { salvo: true, nome: o.nome, uri: 'content://ficticio/' + o.nome, bytesEnviados: b.length, bytesLidos: b.length, sha256Enviado: h, sha256Lido: h };
      }
    };
  });
  return { ...GERAL, ...(ativo ? { 'navi-modo-testes': '1' } : {}) };
}
const ble = page => ({ emitir: (minor, rssi, op) => page.evaluate(([m, r, o]) => window.__bleFalso.emitirBeacon(m, r, o || {}), [minor, rssi, op]) });

test('site publicado: 7 toques em "Versão do app" não abrem nada', async ({ page }) => {
  await page.addInitScript(scriptInit({}));
  await N.abrir(page, { caminho: 'beacons.html', armazenamento: GERAL });
  const v = page.getByText(/^Versão do app/);
  for (let i = 0; i < 7; i++) await v.click();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/beacons\.html$/);
  await expect(page.getByRole('link', { name: 'Abrir o modo de testes BLE' })).toHaveCount(0);
});

test('APK interno: desativado por padrão; 7 toques ativam e abrem; "Sair" desativa e volta', async ({ page }) => {
  const arm = await comoNoApk(page);
  await N.abrir(page, { caminho: 'beacons.html', armazenamento: arm });
  await expect(page.getByRole('link', { name: 'Abrir o modo de testes BLE' })).toHaveCount(0);
  const v = page.getByText(/^Versão do app/);
  for (let i = 0; i < 6; i++) await v.click();
  await expect(page).toHaveURL(/beacons\.html$/);
  await v.click();
  await expect(page).toHaveURL(/testes-ble\.html$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Modo de testes BLE' })).toBeVisible();
  await expect(page.getByText('uso interno da equipe. Não usar com o público.')).toBeVisible();
  await N.semRolagemLateral(page);
  await page.getByRole('button', { name: 'Sair do modo de testes' }).click();
  await expect(page).toHaveURL(/beacons\.html$/);
  expect(await page.evaluate(() => localStorage.getItem('navi-modo-testes'))).toBeNull();
  await page.goto('testes-ble.html');
  await expect(page.getByText('O modo de testes está desativado.')).toBeVisible();
});

test('coleta completa: cadastro de A e B, ponto, amostras brutas, revisão, exportação conferida e reimportação', async ({ page }) => {
  const erros = [];
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm, erros });
  const b = ble(page);

  // cadastro na bancada: um beacon por vez
  await page.getByRole('button', { name: 'Procurar beacons' }).click();
  await b.emitir(1, -58);
  await page.getByRole('button', { name: 'Usar como A' }).first().click();
  await b.emitir(2, -61);
  await page.getByRole('button', { name: 'Usar como B' }).nth(1).click();
  await page.getByLabel('Andar onde está instalado').first().fill('1');
  await page.getByLabel('Andar onde está instalado').nth(1).fill('2');
  await page.getByRole('button', { name: 'Parar de procurar' }).click();
  await page.getByRole('button', { name: 'Salvar dados de A e B' }).click();
  await expect(page.getByText('A e B têm identidades diferentes.')).toBeVisible();

  // sessão
  await page.getByLabel(/^Ambiente/).fill('corredor fictício');
  await page.getByRole('button', { name: 'Iniciar sessão' }).click();
  await expect(page.getByRole('heading', { name: /^Sessão S\d{8}-/ })).toBeVisible();
  await N.semRolagemLateral(page);
  expect(await page.evaluate(() => window.__tela)).toBe(true);
  await page.getByLabel('Cenário').selectOption('andar');
  await page.getByLabel(/^Rótulo do ponto/).fill('andar 1 alinhado');
  await page.getByLabel('Andar real do celular').fill('1');
  await page.getByRole('button', { name: 'Marcar início do ponto' }).click();
  // 6 anúncios em sequência rápida: todos gravados (sem o corte de 0,5 s da navegação)
  for (const [m, r] of [[1, -60], [1, -61], [1, -62], [2, -80], [2, -81], [9, -50]]) await b.emitir(m, r);
  await expect(page.locator('#tb-ponto-atual')).toContainText('A: 3 amostras · B: 2 amostras');
  await expect(page.locator('#tb-ao-vivo')).toContainText('-62 dBm');
  await page.getByRole('button', { name: 'Encerrar ponto' }).click();
  await page.getByRole('button', { name: 'Finalizar sessão' }).click();

  // revisão
  await expect(page.getByRole('heading', { name: /^Revisão: S/ })).toBeVisible();
  const tabela = page.getByRole('table', { name: 'Por ponto e beacon' });
  await expect(tabela.getByRole('row', { name: /P001 andar 1 alinhado A 3/ })).toBeVisible();
  await expect(tabela.getByRole('row', { name: /P001 andar 1 alinhado B 2/ })).toBeVisible();
  await N.semRolagemLateral(page);

  // exportação: seletor do Android (falso), arquivo reaberto e conferido
  await page.getByRole('button', { name: 'Exportar pacote completo (ZIP)' }).click();
  await expect(page.locator('#tb-tela').getByText('reaberto e conferido')).toBeVisible();
  const salvo = await page.evaluate(() => window.__arquivos[0]);
  expect(salvo.mime).toBe('application/zip');
  const zip = new Uint8Array(Buffer.from(salvo.base64, 'base64'));
  const lidos = Z.deszipar(zip);
  const d = T.lerPacote(lidos.map(a => ({ nome: a.nome, texto: Z.deUtf8(a.dados) })));
  expect(d.sessao.ficticio).toBe(true);
  expect(d.amostras.map(a => [a.id_beacon, a.rssi_dbm, a.id_ponto])).toEqual([['A', -60, 'P001'], ['A', -61, 'P001'], ['A', -62, 'P001'], ['B', -80, 'P001'], ['B', -81, 'P001']]);
  expect(d.sessao.aparelho).toMatchObject({ modelo: 'Celular de teste', targetSdk: 36 });
  expect(d.pontos[0]).toMatchObject({ id: 'P001', cenario: 'andar', andar_real: '1', beacons_ligados: 'A;B' });
  const csv = Z.deUtf8(lidos.find(a => a.nome === 'amostras.csv').dados).trim().split('\n');
  expect(csv).toHaveLength(6);
  expect(JSON.stringify(d)).not.toMatch(/AA:BB:CC/); // endereço do rádio nunca é gravado
  expect(Z.deUtf8(lidos.find(a => a.nome === 'LEIA-ME.txt').dados)).toContain('DADOS FICTÍCIOS');

  // CSV avulso para a planilha
  await page.getByRole('button', { name: 'CSV para planilha: resumo_pontos.csv' }).click();
  await expect.poll(() => page.evaluate(() => window.__arquivos.length)).toBe(2);
  expect(await page.evaluate(() => window.__arquivos[1].mime)).toBe('text/csv');

  // reimportação do pacote exportado
  await page.getByRole('button', { name: 'Fechar revisão' }).click();
  await page.getByLabel('Abrir um pacote exportado (ZIP) para revisar').setInputFiles({ name: 'pacote.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(page.getByRole('heading', { name: /\(pacote importado\)$/ })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Por ponto e beacon' }).getByRole('row', { name: /P001 andar 1 alinhado A 3/ })).toBeVisible();
  expect(N.errosReais(erros)).toEqual([]);
});

test('A e B com a mesma identidade: bloqueio visível e a sessão não começa', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  await page.getByRole('button', { name: 'Procurar beacons' }).click();
  await ble(page).emitir(1, -58);
  await page.getByRole('button', { name: 'Usar como A' }).click();
  await page.getByRole('button', { name: 'Usar como B' }).click();
  await expect(page.getByRole('alert')).toContainText('A e B têm a mesma identidade');
  await page.getByRole('button', { name: 'Parar de procurar' }).click();
  await page.getByRole('button', { name: 'Iniciar sessão' }).click();
  await expect(page.getByRole('alert').first()).toContainText('mesma identidade');
  await expect(page.getByRole('heading', { name: /^Sessão S/ })).toHaveCount(0);
});

test('permissão negada e Bluetooth desligado aparecem na tela, com o que fazer', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true, ble: { permissao: 'negada', bluetooth: false } });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  const sit = page.getByRole('region', { name: 'Situação' });
  await expect(sit).toContainText('Bluetooth');
  await expect(sit).toContainText('desligado');
  await expect(sit).toContainText('negada');
  await expect(sit.getByRole('button', { name: 'Ligar o Bluetooth' })).toBeVisible();
  await page.getByRole('button', { name: 'Procurar beacons' }).click();
  await expect(page.getByRole('alert').first()).toContainText('Sem permissão de Bluetooth e localização');
});

test('se o app fecha no meio da sessão, nada gravado se perde e a sessão pode ser retomada', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  await page.getByRole('button', { name: 'Procurar beacons' }).click();
  await ble(page).emitir(1, -58);
  await page.getByRole('button', { name: 'Usar como A' }).click();
  await ble(page).emitir(2, -60);
  await page.getByRole('button', { name: 'Usar como B' }).nth(1).click();
  await page.getByRole('button', { name: 'Parar de procurar' }).click();
  await page.getByRole('button', { name: 'Iniciar sessão' }).click();
  await page.getByRole('button', { name: 'Marcar início do ponto' }).click();
  for (let i = 0; i < 4; i++) await ble(page).emitir(1, -60 - i);
  await page.waitForTimeout(1500); // a gravação vai em lotes de até 1 s
  await page.reload();
  await page.getByRole('button', { name: 'Retomar' }).click();
  await expect(page.getByRole('heading', { name: /^Sessão S/ })).toBeVisible();
  await ble(page).emitir(1, -70);
  await page.getByRole('button', { name: 'Finalizar sessão' }).click();
  await expect(page.getByText(/· 5 amostras ·/)).toBeVisible();
  const eventos = await page.evaluate(() => window.__testesBle.st.revisao.dados.eventos.map(e => e.tipo));
  expect(eventos).toContain('sessao_retomada');
  const segs = await page.evaluate(() => window.__testesBle.st.revisao.dados.amostras.map(a => a.segmento));
  expect(segs).toEqual([1, 1, 1, 1, 2]);
  const p1 = await page.evaluate(() => window.__testesBle.st.revisao.dados.pontos[0]);
  expect(p1.interrompido).toBe('sim');
  const ultimaAntes = await page.evaluate(() => window.__testesBle.st.revisao.dados.amostras[3].mono_ms);
  expect(p1.fim_mono_ms).toBeGreaterThanOrEqual(Math.round(ultimaAntes));
  expect(await page.evaluate(() => window.__testesBle.st.revisao.analise.resumoPontos.find(r => r.id_beacon === 'A').n_amostras)).toBe(4);
});

test('com um beacon só: cadastra A, inicia a sessão e coleta só o A', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  await expect(page.getByText('A e B têm a mesma identidade')).toHaveCount(0);
  await page.getByRole('button', { name: 'Procurar beacons' }).click();
  await ble(page).emitir(1, -58);
  await page.getByRole('button', { name: 'Usar como A' }).click();
  await page.getByRole('button', { name: 'Parar de procurar' }).click();
  await expect(page.getByText(/Beacon B sem identidade: a sessão vai coletar só o A/)).toBeVisible();
  await page.getByRole('button', { name: 'Iniciar sessão' }).click();
  await expect(page.getByRole('heading', { name: /^Sessão S/ })).toBeVisible();
  const pedido = await page.evaluate(() => window.__bleFalso.chamadas.filter(c => c.nome === 'requestLEScan').slice(-1)[0].arg);
  expect(pedido.manufacturerData).toEqual([{ companyIdentifier: 76, dataPrefix: '0215FDA50693A4E24FB1AFCFC6EB07647825' }]);
  await page.getByRole('button', { name: 'Marcar início do ponto' }).click();
  await ble(page).emitir(1, -60); await ble(page).emitir(2, -60);
  await expect(page.locator('#tb-ponto-atual')).toContainText('A: 1 amostras');
  await expect(page.locator('#tb-ao-vivo .tb-vivo')).toHaveCount(1);
  await N.semRolagemLateral(page);
});
