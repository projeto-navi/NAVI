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
const B = require(path.join(MODO, 'js/testes-ble-backup.js'));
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
      // window.__modoSalvar: 'ok' (padrão), 'cancelar' (a pessoa fecha o seletor) ou 'errado' (o destino devolve outro conteúdo)
      async salvar(o) {
        if (window.__modoSalvar === 'cancelar') return { salvo: false };
        window.__arquivos.push(o);
        const bin = atob(o.base64), b = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
        const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), x => x.toString(16).padStart(2, '0')).join('');
        const lido = window.__modoSalvar === 'errado' ? h.replace(/^./, c => (c === '0' ? '1' : '0')) : h;
        return { salvo: true, nome: o.nome, uri: 'content://ficticio/' + o.nome, bytesEnviados: b.length, bytesLidos: b.length, sha256Enviado: h, sha256Lido: lido };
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

async function cadastrar(page, { comB = false } = {}) {
  await page.getByRole('button', { name: 'Procurar beacons' }).click();
  await ble(page).emitir(1, -58);
  await page.getByRole('button', { name: 'Usar como A' }).first().click();
  if (comB) {
    await ble(page).emitir(2, -61);
    await page.getByRole('button', { name: 'Usar como B' }).nth(1).click();
    await page.getByLabel('Andar onde está instalado').nth(1).fill('2');
  }
  await page.getByLabel('Andar onde está instalado').first().fill('1');
  await page.getByRole('button', { name: 'Parar de procurar' }).click();
  await page.getByRole('button', { name: 'Salvar dados de A e B' }).click();
}
async function iniciar(page, ambiente = 'corredor fictício') {
  await page.getByLabel(/^Ambiente/).fill(ambiente);
  await page.getByRole('button', { name: 'Iniciar sessão' }).click();
  await expect(page.getByRole('heading', { name: /^Sessão S\d{8}-/ })).toBeVisible();
}
const gravadas = page => page.evaluate(() => window.__testesBle.st.gravador.estado().gravadas);
const arquivoSalvo = async (page, i) => new Uint8Array(Buffer.from((await page.evaluate(k => window.__arquivos[k], i)).base64, 'base64'));
const linhaGravacao = (page, rotulo) => page.getByRole('region', { name: 'Situação' }).locator('li', { hasText: rotulo });

test('coleta completa: contagens seladas, backup ZIP verificável, linha da sessão, planilha e reimportação sem duplicar', async ({ page }) => {
  const erros = [];
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm, erros });
  const b = ble(page);
  await cadastrar(page, { comB: true });
  await expect(page.getByText('A e B têm identidades diferentes.')).toBeVisible();
  await page.context().setOffline(true); // a coleta não depende de internet
  await iniciar(page);
  await N.semRolagemLateral(page);
  expect(await page.evaluate(() => window.__tela)).toBe(true);
  await page.getByLabel('Cenário').selectOption('andar');
  await page.getByLabel(/^Rótulo do ponto/).fill('andar 1 alinhado');
  await page.getByLabel('Andar real do celular').fill('1');
  await page.locator('#tb-dh-A').fill('3'); await page.locator('#tb-dv-A').fill('4');
  await page.getByRole('button', { name: 'Marcar início do ponto' }).click();
  // 6 anúncios em sequência rápida: todos os de A e B gravados (sem o corte de 0,5 s da navegação); o de minor 9 não é do teste
  for (const [m, r] of [[1, -60], [1, -61], [1, -62], [2, -80], [2, -81], [9, -50]]) await b.emitir(m, r);
  await expect(page.locator('#tb-ponto-atual')).toContainText('A: 3 amostras · B: 2 amostras');
  await expect.poll(() => gravadas(page)).toBe(5);
  await expect(linhaGravacao(page, 'Gravadas no aparelho')).toContainText('5');
  await expect(linhaGravacao(page, 'Na fila')).toContainText('0');
  await page.getByRole('button', { name: 'Encerrar ponto' }).click();
  await page.getByRole('button', { name: 'Finalizar sessão' }).click();

  // revisão com contagens seladas
  await expect(page.getByRole('heading', { name: /^Revisão: S/ })).toBeVisible();
  await expect(page.getByText(/Estado da coleta: completa/)).toBeVisible();
  await expect(page.getByText(/Contagens seladas: recebidas 5 · gravadas 5 · no banco 5 · conferido: sim/)).toBeVisible();
  const tabela = page.getByRole('table', { name: 'Por ponto e beacon' });
  await expect(tabela.getByRole('row', { name: /P001 andar 1 alinhado A 3/ })).toBeVisible();
  await N.semRolagemLateral(page);

  // backup: montado e conferido inteiro, copiado pelo seletor, reaberto e conferido
  await page.getByRole('button', { name: 'Exportar backup ZIP' }).click();
  await expect(page.locator('#tb-tela').getByText(/reaberta e conferida \(SHA-256 igual\)/)).toBeVisible();
  const salvo = await page.evaluate(() => window.__arquivos[0]);
  expect(salvo.mime).toBe('application/zip');
  expect(salvo.nome).toMatch(/^navi-ble-S\d{8}-\d{6}-[0-9a-f]{4}-PK\d{8}-\d{6}-[0-9a-f]{4}\.zip$/);
  const zip = await arquivoSalvo(page, 0);
  const v = await B.validarPacote(zip);
  expect(v.erros).toEqual([]);
  expect(v.dados.amostras.map(a => [a.id_beacon, a.rssi_dbm, a.id_ponto])).toEqual([['A', -60, 'P001'], ['A', -61, 'P001'], ['A', -62, 'P001'], ['B', -80, 'P001'], ['B', -81, 'P001']]);
  expect(v.dados.sessao).toMatchObject({ ficticio: true, estado: 'completa', contagens: { recebidas: 5, gravadas: 5, amostras_no_banco: 5, conferido: 'sim' } });
  expect(v.dados.sessao.aparelho).toMatchObject({ modelo: 'Celular de teste', targetSdk: 36 });
  expect(JSON.stringify(v.dados)).not.toMatch(/AA:BB:CC/); // endereço do rádio nunca é gravado
  expect(Z.deUtf8(Z.deszipar(zip).find(a => a.nome === 'LEIA-ME.txt').dados)).toContain('DADOS FICTÍCIOS');
  const sha = await B.sha256(zip);
  await expect(page.locator('#tb-sha')).toHaveText(sha);
  const linha = (await page.locator('#tb-linha-sessao').inputValue()).split('\t');
  expect(linha).toHaveLength(17);
  expect(linha[0]).toBe(v.dados.sessao.id);
  expect(linha[10]).toBe('5');
  expect(linha[12]).toBe(sha);
  expect(linha.slice(13, 16)).toEqual(['', '', '']);

  // segunda cópia do MESMO pacote (outro destino)
  await page.getByRole('button', { name: 'Salvar outra cópia deste backup' }).click();
  await expect.poll(() => page.evaluate(() => window.__arquivos.length)).toBe(2);
  expect(Buffer.from(await arquivoSalvo(page, 1)).equals(Buffer.from(zip))).toBe(true);
  await expect(page.locator('#tb-tela').getByText(/reaberta e conferida/)).toHaveCount(2);

  // CSV para acrescentar na aba Pontos
  await page.getByRole('button', { name: 'Exportar pontos_sheets.csv' }).click();
  await expect(page.getByText('pontos_sheets.csv: salvo e conferido')).toBeVisible();
  const csv = Z.deUtf8(await arquivoSalvo(page, 2)).trimEnd().split('\n');
  expect(await page.evaluate(() => window.__arquivos[2].mime)).toBe('text/csv');
  expect(csv).toEqual([`${v.dados.sessao.id};P001;R1;andar;1;5;nenhum;;;parado;${v.dados.pontos[0].inicio_mono_ms};${v.dados.pontos[0].fim_mono_ms};`]);

  // reimportar o mesmo pacote: nada é duplicado
  await page.getByRole('button', { name: 'Fechar revisão' }).click();
  await page.getByLabel('Importar backup (ZIP)').setInputFiles({ name: 'backup.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(page.getByText(/já está neste celular com o mesmo conteúdo\. Nada foi duplicado\./)).toBeVisible();
  expect(await page.evaluate(id => window.__testesBle.armazem.contarAmostras(id), v.dados.sessao.id)).toBe(5);
  await page.context().setOffline(false);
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

test('app fechado à força no meio da coleta: recupera como interrompida, com lacuna, e continua numa sessão nova ligada', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  await cadastrar(page);
  await iniciar(page, 'bancada fictícia');
  await page.getByRole('button', { name: 'Marcar início do ponto' }).click();
  for (let i = 0; i < 4; i++) await ble(page).emitir(1, -60 - i);
  await expect.poll(() => gravadas(page)).toBe(4);
  const idAntiga = await page.evaluate(() => window.__testesBle.st.dados.sessao.id);
  // mais 2 anúncios e o processo morre na hora, sem "pagehide" (como o Android matando o app)
  await ble(page).emitir(1, -70); await ble(page).emitir(1, -71);
  const caiu = page.waitForEvent('crash');
  const cdp = await page.context().newCDPSession(page);
  cdp.send('Page.crash').catch(() => {});
  await caiu;

  const p2 = await page.context().newPage();
  await N.abrir(p2, { caminho: 'testes-ble.html', armazenamento: await comoNoApk(p2, { ativo: true }) });
  await expect(p2.getByRole('heading', { name: 'Sessão não finalizada' })).toBeVisible();
  await p2.getByRole('button', { name: `Recuperar ${idAntiga} como interrompida` }).click();
  await expect(p2.getByRole('heading', { name: `Revisão: ${idAntiga}` })).toBeVisible();
  await expect(p2.getByText('Estado da coleta: interrompida')).toBeVisible();
  await expect(p2.getByText(/o app fechou ou o celular reiniciou durante a coleta/)).toBeVisible();
  await expect(p2.getByText(/amostras perdidas: desconhecido/)).toBeVisible();
  const antiga = await p2.evaluate(id => window.__testesBle.armazem.carregar(id), idAntiga);
  expect(antiga.amostras.length).toBeGreaterThanOrEqual(4); // o que foi confirmado no banco está lá
  expect(antiga.amostras.length).toBeLessThanOrEqual(6);    // nada inventado
  expect(antiga.amostras.slice(0, 4).map(a => a.rssi_dbm)).toEqual([-60, -61, -62, -63]);
  expect(antiga.sessao.estado).toBe('interrompida');
  expect(antiga.pontos[0]).toMatchObject({ interrompido: 'sim' });
  expect(antiga.pontos[0].fim_mono_ms).toBeGreaterThan(antiga.amostras[antiga.amostras.length - 1].mono_ms);
  expect(antiga.sessao.lacunas.slice(-1)[0]).toMatchObject({ tipo: 'app_fechou', fim_mono_ms: null });
  await expect(p2.getByRole('heading', { name: 'Sessão não finalizada' })).toHaveCount(0);

  // continua numa sessão NOVA, ligada à anterior: as linhas do tempo não são coladas
  await p2.getByRole('button', { name: 'Continuar coleta numa nova sessão ligada' }).click();
  await expect(p2.getByText(`A nova sessão vai ficar ligada à sessão interrompida ${idAntiga}.`)).toBeVisible();
  await expect(p2.getByLabel(/^Ambiente/)).toHaveValue('bancada fictícia');
  await p2.getByRole('button', { name: 'Iniciar sessão' }).click();
  await expect(p2.getByText(`Continua a sessão interrompida ${idAntiga}.`)).toBeVisible();
  await p2.getByRole('button', { name: 'Marcar início do ponto' }).click();
  await ble(p2).emitir(1, -65);
  await expect.poll(() => gravadas(p2)).toBe(1);
  await p2.getByRole('button', { name: 'Finalizar sessão' }).click();
  await expect(p2.getByText(new RegExp(`Estado da coleta: completa · continua ${idAntiga}`))).toBeVisible();
  const nova = await p2.evaluate(() => window.__testesBle.st.revisao.dados);
  expect(nova.sessao.id).not.toBe(idAntiga);
  expect(nova.sessao.sessao_anterior).toBe(idAntiga);
  expect(nova.amostras.map(a => a.seq)).toEqual([1]);
  expect((await p2.evaluate(id => window.__testesBle.armazem.carregar(id), idAntiga)).amostras.length).toBe(antiga.amostras.length);
});

test('sem espaço para gravar: a coleta pausa com aviso, nada é descartado, e retoma depois', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  await cadastrar(page);
  await iniciar(page);
  await page.getByRole('button', { name: 'Marcar início do ponto' }).click();
  await ble(page).emitir(1, -60); await ble(page).emitir(1, -61);
  await expect.poll(() => gravadas(page)).toBe(2);
  await page.evaluate(() => window.__testesBle.armazem._simularFalha(() => { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; throw e; }));
  // três anúncios chegam juntos, antes do próximo lote: todos ficam na fila quando a gravação falha
  await page.evaluate(() => { for (let i = 0; i < 3; i++) window.__bleFalso.emitirBeacon(1, -62 - i); });
  await expect(page.getByRole('alert').filter({ hasText: 'A gravação parou: o celular está sem espaço para gravar.' })).toBeVisible();
  await expect(page.getByText(/3 amostras recebidas estão na memória, ainda NÃO gravadas/)).toBeVisible();
  await expect(linhaGravacao(page, 'Na fila (ainda NÃO gravadas)')).toContainText('3');
  await expect(linhaGravacao(page, 'Gravadas no aparelho')).toContainText('2');
  await expect(page.getByRole('button', { name: /Marcar início/ })).toBeDisabled();
  await ble(page).emitir(1, -90); // coleta pausada: o scan foi desligado
  expect(await page.evaluate(() => window.__testesBle.st.gravador.estado().recebidas)).toBe(5);
  await page.getByRole('button', { name: 'Finalizar sessão' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Ainda há 3 amostras sem gravar' })).toBeVisible();

  await page.evaluate(() => window.__testesBle.armazem._simularFalha(null)); // espaço liberado
  await page.getByRole('button', { name: 'Tentar gravar de novo' }).click();
  await expect(page.getByText('A gravação parou')).toHaveCount(0);
  expect(await gravadas(page)).toBe(5);
  await ble(page).emitir(1, -66);
  await expect.poll(() => gravadas(page)).toBe(6);
  await page.getByRole('button', { name: 'Finalizar sessão' }).click();
  await expect(page.getByText(/Contagens seladas: recebidas 6 · gravadas 6 · no banco 6 · conferido: sim/)).toBeVisible();
  await expect(page.getByText(/LC1: o celular está sem espaço para gravar · de [\d.]+ ms até [\d.]+ ms/)).toBeVisible();
  const d = await page.evaluate(() => window.__testesBle.st.revisao.dados);
  expect(d.amostras.map(a => a.rssi_dbm)).toEqual([-60, -61, -62, -63, -64, -66]);
  expect(d.eventos.map(e => e.tipo)).toEqual(expect.arrayContaining(['gravacao_pausada', 'gravacao_retomada']));
});

test('cópias: exportação cancelada e cópia que não confere não contam; conferir pelo Drive registra; ZIP adulterado é recusado', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  await cadastrar(page);
  await iniciar(page);
  await ble(page).emitir(1, -60);
  await expect.poll(() => gravadas(page)).toBe(1);
  await page.getByRole('button', { name: 'Finalizar sessão' }).click();
  const passos = page.locator('.tb-passos');
  await expect(passos).toContainText('falta: Exportar o backup ZIP.');

  await page.evaluate(() => { window.__modoSalvar = 'cancelar'; });
  await page.getByRole('button', { name: 'Exportar backup ZIP' }).click();
  await expect(page.getByText('backup gerado e conferido no celular (ainda não verificado fora dele)')).toBeVisible();
  await expect(page.locator('#tb-tela').getByText(/reaberta e conferida/)).toHaveCount(0);
  await expect(passos).toContainText('falta: Salvar no Drive privado autorizado');

  await page.evaluate(() => { window.__modoSalvar = 'errado'; });
  await page.getByRole('button', { name: 'Salvar outra cópia deste backup' }).click();
  await expect(page.getByText(/NÃO confere: salve de novo/)).toBeVisible();

  await page.evaluate(() => { window.__modoSalvar = 'ok'; });
  await page.getByRole('button', { name: 'Salvar outra cópia deste backup' }).click();
  await expect(page.locator('.tb-pacote').getByText(/reaberta e conferida/)).toBeVisible();
  const zip = await arquivoSalvo(page, await page.evaluate(() => window.__arquivos.length - 1));

  // conferir a cópia aberta pelo Drive (não restaura nada)
  await page.getByLabel('De onde vem a cópia que você vai conferir?').selectOption('drive');
  await page.getByLabel('Conferir um ZIP (não restaura)').setInputFiles({ name: 'do-drive.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(page.getByText(/ZIP íntegro/)).toBeVisible();
  await expect(page.getByText(/Registrado como cópia no Drive conferida/)).toBeVisible();
  await expect(passos).toContainText('feito: Salvar no Drive privado autorizado');
  await expect(passos).toContainText('falta: Salvar outra cópia num computador');

  // ZIP adulterado: recusado, nada registrado nem restaurado
  const ruim = Buffer.from(zip); ruim[Math.floor(ruim.length / 2)] ^= 0xff;
  await page.getByLabel('De onde vem a cópia que você vai conferir?').selectOption('computador');
  await page.getByLabel('Conferir um ZIP (não restaura)').setInputFiles({ name: 'pendrive.zip', mimeType: 'application/zip', buffer: ruim });
  await expect(page.getByText(/ZIP com problema/)).toBeVisible();
  await expect(passos).toContainText('falta: Salvar outra cópia num computador');
  expect((await page.evaluate(() => window.__testesBle.armazem.listarSessoes())).length).toBe(1);
});

test('restauração numa instalação vazia: confere antes, mantém contagens e RSSI, não duplica e recusa conflito', async ({ page }) => {
  // pacote fictício montado fora do app, como se viesse de outro celular
  const UUID = 'FDA50693-A4E2-4FB1-AFCF-C6EB07647825', T0 = Date.UTC(2026, 11, 4, 15);
  const origem = {
    esquema: 'navi-ble-testes/2',
    sessao: { id: 'S20261204-150000-0ab1', estado: 'completa', ficticio: true, criada_utc_ms: T0, finalizada_utc_ms: T0 + 30000, janela_s: 5, lacunas: [], aparelho: { modelo: 'outro celular' }, app: { versao_app: 'teste' } },
    beacons: [{ id: 'A', formato: 'ibeacon', uuid: UUID, major: 1, minor: 1, andar: '1' }],
    rodadas: [{ id: 'R1', inicio_mono_ms: 0, inicio_utc_ms: T0 }],
    pontos: [{ id: 'P001', tipo: 'ponto', id_rodada: 'R1', cenario: 'bancada', andar_real: '1', inicio_mono_ms: 0, fim_mono_ms: 10000 }],
    eventos: [],
    amostras: [...Array(24)].map((_, i) => ({ seq: i + 1, id_rodada: 'R1', id_ponto: 'P001', id_beacon: 'A', mono_ms: i * 400 + 0.3, utc_ms: T0 + i * 400, rssi_dbm: i === 7 ? null : -40 - (i % 5), potencia_1m_anunciada_dbm: -59, tx_power_level_dbm: null, formato: 'ibeacon' }))
  };
  const zipDe = async d => Z.zipar((await B.montarPacote(d)).arquivos);
  const zip = await zipDe(origem);
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  const importar = buf => page.getByLabel('Importar backup (ZIP)').setInputFiles({ name: 'backup.zip', mimeType: 'application/zip', buffer: Buffer.from(buf) });
  const sessoes = () => page.evaluate(() => window.__testesBle.armazem.listarSessoes());

  await importar(zip.slice(0, zip.length - 100)); // truncado
  await expect(page.getByText('Nada foi gravado. O backup não passou na conferência:')).toBeVisible();
  expect(await sessoes()).toEqual([]);

  await importar(zip);
  await expect(page.getByText(/restaurada e conferida: 24 amostras e 1 pontos; o conteúdo bruto relido do banco é idêntico ao do pacote/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Revisão: S20261204-150000-0ab1' })).toBeVisible();
  const lido = await page.evaluate(() => window.__testesBle.armazem.carregar('S20261204-150000-0ab1'));
  expect(lido.amostras.map(a => [a.seq, a.mono_ms, a.rssi_dbm])).toEqual(origem.amostras.map(a => [a.seq, a.mono_ms, a.rssi_dbm]));
  const analises = await page.evaluate(() => window.__testesBle.armazem.listarAnalises('S20261204-150000-0ab1'));
  expect(analises.some(a => /replay sobre o bruto restaurado/.test(a.origem) && a.versoes_regra.includes('atual-v1'))).toBe(true);
  await expect(page.getByText(/\(completa, restaurada de backup\)/)).toBeVisible();

  await importar(zip); // de novo
  await expect(page.getByText(/Nada foi duplicado/)).toBeVisible();
  expect(await page.evaluate(() => window.__testesBle.armazem.contarAmostras('S20261204-150000-0ab1'))).toBe(24);

  const alterada = JSON.parse(JSON.stringify(origem)); alterada.amostras[0].rssi_dbm = -99;
  await importar(await zipDe(alterada));
  await expect(page.getByRole('alert').filter({ hasText: 'Conflito: a sessão S20261204-150000-0ab1 já existe neste celular com conteúdo diferente. Nada foi alterado.' })).toBeVisible();
  expect((await page.evaluate(() => window.__testesBle.armazem.carregar('S20261204-150000-0ab1'))).amostras[0].rssi_dbm).toBe(-40);
  expect(await sessoes()).toHaveLength(1);
});

test('atualização do app: o banco da versão anterior, com dados, migra sem perder nada', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'beacons.html', armazenamento: arm });
  // banco como a versão 852d390 deixou: esquema 1, depósitos "sessoes" e "amostras", sessão não finalizada
  await page.evaluate(() => new Promise((ok, erro) => {
    const r = indexedDB.open('navi-testes-ble', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('sessoes', { keyPath: 'sessao.id' }); d.createObjectStore('amostras', { autoIncrement: true }).createIndex('sessao', 'id_sessao'); };
    r.onsuccess = () => {
      const t = r.result.transaction(['sessoes', 'amostras'], 'readwrite');
      t.objectStore('sessoes').put({ esquema: 'navi-ble-testes/1', sessao: { id: 'S20261204-180050-bd96', criada_utc_ms: Date.UTC(2026, 11, 4, 18), finalizada_utc_ms: null, ambiente: 'mesa', bloqueios: [] },
        beacons: [{ id: 'A', formato: 'ibeacon', uuid: 'FDA50693-A4E2-4FB1-AFCF-C6EB07647825', major: 1, minor: 1 }], rodadas: [{ id: 'R1', inicio_mono_ms: 0 }],
        pontos: [{ id: 'P001', tipo: 'ponto', id_rodada: 'R1', inicio_mono_ms: 0, fim_mono_ms: null }], eventos: [] });
      for (let i = 1; i <= 3; i++) t.objectStore('amostras').add({ seq: i, id_rodada: 'R1', id_ponto: 'P001', id_beacon: 'A', mono_ms: i * 1000, utc_ms: Date.UTC(2026, 11, 4, 18) + i * 1000, segmento: 1, rssi_dbm: -44 - i, id_sessao: 'S20261204-180050-bd96' });
      t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = () => erro(t.error);
    };
  }));
  await page.goto('testes-ble.html');
  await expect(page.getByRole('heading', { name: 'Sessão não finalizada' })).toBeVisible();
  const versao = await page.evaluate(() => new Promise(ok => { const r = indexedDB.open('navi-testes-ble'); r.onsuccess = () => { const v = [r.result.version, [...r.result.objectStoreNames].sort()]; r.result.close(); ok(v); }; }));
  expect(versao).toEqual([2, ['amostras', 'analises', 'copias', 'pacotes', 'sessoes']]);
  await page.getByRole('button', { name: 'Recuperar S20261204-180050-bd96 como interrompida' }).click();
  await expect(page.getByText('Estado da coleta: interrompida')).toBeVisible();
  const d = await page.evaluate(() => window.__testesBle.armazem.carregar('S20261204-180050-bd96'));
  expect(d.amostras.map(a => a.rssi_dbm)).toEqual([-45, -46, -47]);
  await page.getByRole('button', { name: 'Exportar backup ZIP' }).click();
  await expect(page.locator('.tb-pacote').getByText(/reaberta e conferida/)).toBeVisible();
  const v = await B.validarPacote(await arquivoSalvo(page, 0));
  expect(v.erros).toEqual([]);
  expect(v.dados.sessao).toMatchObject({ estado: 'interrompida', esquema_original: 'navi-ble-testes/1' });
});

test('backup parcial no meio da coleta não conta como cópia da sessão finalizada', async ({ page }) => {
  const arm = await comoNoApk(page, { ativo: true });
  await N.abrir(page, { caminho: 'testes-ble.html', armazenamento: arm });
  await cadastrar(page);
  await iniciar(page);
  await ble(page).emitir(1, -60);
  await expect.poll(() => gravadas(page)).toBe(1);
  await page.getByRole('button', { name: 'Exportar backup parcial agora' }).click();
  await expect(page.locator('.tb-pacote')).toContainText('(parcial)');
  const parcial = await arquivoSalvo(page, 0);
  const v = await B.validarPacote(parcial);
  expect(v.ok).toBe(true);
  expect(v.manifesto).toMatchObject({ estado: 'em_andamento', parcial: true, contagens: { amostras: 1 } });
  await page.getByLabel('De onde vem a cópia que você vai conferir?').selectOption('drive');
  await page.getByLabel('Conferir um ZIP (não restaura)').setInputFiles({ name: 'parcial.zip', mimeType: 'application/zip', buffer: Buffer.from(parcial) });
  await expect(page.getByText(/Registrado como cópia no Drive conferida/)).toBeVisible();
  await ble(page).emitir(1, -61);
  await expect.poll(() => gravadas(page)).toBe(2);
  await page.getByRole('button', { name: 'Finalizar sessão' }).click();
  const passos = page.locator('.tb-passos');
  await expect(passos).toContainText('falta: Exportar o backup ZIP.');
  await expect(passos).toContainText('falta: Salvar no Drive privado autorizado');
  await expect(page.getByText(/Backups parciais ou de antes da recuperação não contam aqui/)).toBeVisible();
});
