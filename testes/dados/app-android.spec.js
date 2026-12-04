// Projeto do app Android (Capacitor) e geração do APK no GitHub Actions.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, expect } = require('@playwright/test');

const RAIZ = path.join(__dirname, '..', '..');
const APP = path.join(RAIZ, 'app-android');
const ler = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');

test.describe('app-android', () => {
  test('capacitor.config: id, nome e pasta do site', () => {
    const c = JSON.parse(ler('app-android/capacitor.config.json'));
    expect(c).toMatchObject({ appId: 'br.com.projetonavi.navi', appName: 'Navi', webDir: 'www' });
  });

  test('package.json pede Capacitor 8 e o plugin de Bluetooth 8', () => {
    const p = JSON.parse(ler('app-android/package.json'));
    const todas = { ...p.dependencies, ...p.devDependencies };
    for (const d of ['@capacitor/core', '@capacitor/android', '@capacitor/cli', '@capacitor-community/bluetooth-le']) expect(todas[d], d).toMatch(/^\^8/);
    expect(p.scripts['copiar-site']).toBeTruthy();
    expect(p.scripts['ajustar-android']).toBeTruthy();
  });

  test('package.json pede a voz do Android e a detecção do TalkBack, versão 8 (RN77, RN78)', () => {
    const p = JSON.parse(ler('app-android/package.json'));
    expect(p.dependencies['@capacitor-community/text-to-speech']).toMatch(/^\^8/);
    expect(p.dependencies['@capacitor/screen-reader']).toMatch(/^\^8/);
  });

  test('o workflow monta o APK de teste e publica o artefato navi-teste', () => {
    const w = ler('.github/workflows/apk.yml');
    for (const t of ['workflow_dispatch', 'app/android', 'assembleDebug', 'upload-artifact', 'navi-teste', 'npx cap add android', 'ajustar-android']) expect(w, t).toContain(t);
  });

  test('o workflow grava a versão (commit) dentro do app, para aparecer na tela "Beacons por perto"', () => {
    const w = ler('.github/workflows/apk.yml');
    expect(w).toMatch(/www\/js\/versao-app\.js/);
    expect(w).toContain('GITHUB_SHA');
  });

  test('o workflow também publica o APK na branch apk-teste, só com a versão mais recente', () => {
    const w = ler('.github/workflows/apk.yml');
    expect(w).toMatch(/git push -f .* "\$DESTINO"/);
    expect(w).toMatch(/"\$GITHUB_REF_NAME" = "app\/android" \]; then DESTINO=apk-teste/);
  });

  test('só a etapa de publicar escreve no repositório; a montagem (que instala pacotes do npm) só lê', () => {
    const w = ler('.github/workflows/apk.yml');
    const [antes, publicar] = w.split(/\n  publicar:\n/);
    expect(publicar, 'job publicar').toBeTruthy();
    expect(antes).toMatch(/^permissions:\n  contents: read$/m);
    expect(antes).not.toContain('contents: write');
    expect(antes).not.toContain('git push');
    expect(publicar).toContain('needs: apk');
    expect(publicar).toContain('contents: write');
    expect(publicar).not.toContain('npm install');
    expect(publicar).toContain('actions/download-artifact');
  });

  test('copiar-site leva o site inteiro para www/', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-www-'));
    execFileSync(process.execPath, [path.join(APP, 'scripts/copiar-site.mjs'), tmp]);
    for (const f of ['index.html', 'mapa.html', 'beacons.html', 'js/beacons.js', 'locais/predio-teste/beacons.js']) expect(fs.existsSync(path.join(tmp, f)), f).toBe(true);
  });

  test('copiar-site acrescenta o modo de testes BLE só dentro do app; o site publicado continua sem ele', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-www-'));
    execFileSync(process.execPath, [path.join(APP, 'scripts/copiar-site.mjs'), tmp]);
    for (const f of ['testes-ble.html', 'js/testes-ble-nucleo.js', 'js/testes-ble-coletor.js', 'js/testes-ble-zip.js', 'js/testes-ble-armazem.js', 'js/pagina-testes-ble.js', 'css/testes-ble.css'])
      expect(fs.existsSync(path.join(tmp, f)), f).toBe(true);
    expect(fs.readFileSync(path.join(tmp, 'js/modo-testes.js'), 'utf8')).toMatch(/NAVI_MODO_TESTES\s*=\s*true/);
    expect(fs.readFileSync(path.join(RAIZ, 'site-acessivel/js/modo-testes.js'), 'utf8')).toMatch(/NAVI_MODO_TESTES\s*=\s*false/);
    expect(fs.existsSync(path.join(RAIZ, 'site-acessivel/testes-ble.html'))).toBe(false);
  });

  test('o workflow monta o APK da branch app/testes-ble e publica em apk-testes-ble, sem trocar o apk-teste', () => {
    const w = ler('.github/workflows/apk.yml');
    expect(w).toContain('app/testes-ble');
    expect(w).toContain('apk-testes-ble');
    expect(w).toContain('branches: [app/android, app/testes-ble]');
    expect(w).toContain('else DESTINO=apk-testes-ble');
  });

  test('ajustar-android: permissões sem neverForLocation, chave de teste e ícone', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-android-'));
    const main = path.join(tmp, 'app/src/main');
    fs.mkdirSync(path.join(main, 'res/mipmap-hdpi'), { recursive: true });
    fs.mkdirSync(path.join(main, 'res/mipmap-anydpi-v26'), { recursive: true });
    fs.writeFileSync(path.join(main, 'res/mipmap-anydpi-v26/ic_launcher.xml'), '<adaptive-icon/>');
    fs.writeFileSync(path.join(main, 'res/mipmap-hdpi/ic_launcher.png'), 'x');
    fs.writeFileSync(path.join(main, 'AndroidManifest.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application android:label="@string/app_name">\n    </application>\n    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>\n');
    const pastaJava = path.join(main, 'java/br/com/projetonavi/navi');
    fs.mkdirSync(pastaJava, { recursive: true });
    fs.writeFileSync(path.join(pastaJava, 'MainActivity.java'), 'package br.com.projetonavi.navi;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n');
    fs.writeFileSync(path.join(tmp, 'app/build.gradle'),
      "apply plugin: 'com.android.application'\n\nandroid {\n    namespace \"br.com.projetonavi.navi\"\n    buildTypes {\n        release {\n            minifyEnabled false\n        }\n    }\n}\n");
    const rodar = () => execFileSync(process.execPath, [path.join(APP, 'scripts/ajustar-android.mjs'), tmp]);
    rodar();
    rodar(); // rodar de novo não duplica nada
    const m = fs.readFileSync(path.join(main, 'AndroidManifest.xml'), 'utf8');
    for (const p of ['BLUETOOTH_SCAN', 'BLUETOOTH_CONNECT', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']) {
      expect(m.split(`android.permission.${p}"`).length - 1, p).toBe(1);
    }
    expect(m).not.toContain('neverForLocation');
    expect(m).toContain('android.hardware.bluetooth_le');
    const g = fs.readFileSync(path.join(tmp, 'app/build.gradle'), 'utf8');
    expect(g.split('signingConfigs {').length - 1).toBe(1);
    expect(g).toContain("storeFile file('../../chave-teste/navi-teste.jks')");
    expect(g).toMatch(/debug \{\s*signingConfig signingConfigs\.teste/);
    expect(fs.existsSync(path.join(main, 'res/mipmap-anydpi-v26'))).toBe(false);
    const icone = fs.readFileSync(path.join(main, 'res/mipmap-hdpi/ic_launcher.png'));
    expect(icone.equals(fs.readFileSync(path.join(RAIZ, 'site-acessivel/img/icone-192.png')))).toBe(true);
    expect(fs.existsSync(path.join(main, 'res/mipmap-hdpi/ic_launcher_round.png'))).toBe(true);
    // modo de testes BLE: plugin nativo ao lado do MainActivity, registrado uma vez antes do super.onCreate
    const ma = fs.readFileSync(path.join(pastaJava, 'MainActivity.java'), 'utf8');
    expect(ma.split('registerPlugin(NaviArquivosPlugin.class)').length - 1).toBe(1);
    expect(ma.indexOf('registerPlugin(')).toBeLessThan(ma.indexOf('super.onCreate(savedInstanceState)'));
    const pl = fs.readFileSync(path.join(pastaJava, 'NaviArquivosPlugin.java'), 'utf8');
    expect(pl).toMatch(/^package br\.com\.projetonavi\.navi;/m);
    expect(pl).toContain('@CapacitorPlugin(name = "NaviArquivos")');
    expect(pl).toContain('ACTION_CREATE_DOCUMENT');
  });

  test('ajustar-android também registra o plugin quando o MainActivity gerado é Kotlin', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-kt-'));
    const main = path.join(tmp, 'app/src/main');
    const pasta = path.join(main, 'java/br/com/projetonavi/navi');
    fs.mkdirSync(pasta, { recursive: true });
    fs.mkdirSync(path.join(main, 'res'), { recursive: true });
    fs.writeFileSync(path.join(pasta, 'MainActivity.kt'), 'package br.com.projetonavi.navi\n\nimport com.getcapacitor.BridgeActivity\n\nclass MainActivity : BridgeActivity()\n');
    fs.writeFileSync(path.join(main, 'AndroidManifest.xml'), '<manifest>\n    <application>\n    </application>\n</manifest>\n');
    fs.writeFileSync(path.join(tmp, 'app/build.gradle'), 'android {\n    buildTypes {\n    }\n}\n');
    execFileSync(process.execPath, [path.join(APP, 'scripts/ajustar-android.mjs'), tmp]);
    const kt = fs.readFileSync(path.join(pasta, 'MainActivity.kt'), 'utf8');
    expect(kt).toContain('registerPlugin(NaviArquivosPlugin::class.java)');
    expect(kt.indexOf('registerPlugin(')).toBeLessThan(kt.indexOf('super.onCreate(savedInstanceState)'));
    expect(fs.readFileSync(path.join(pasta, 'NaviArquivosPlugin.java'), 'utf8')).toMatch(/^package br\.com\.projetonavi\.navi;/m);
  });

  test('o plugin nativo do modo de testes e o MainActivity gerado compilam (javac contra esqueletos das APIs)', () => {
    let javac = true;
    try { execFileSync('javac', ['-version'], { stdio: 'ignore' }); } catch (e) { javac = false; }
    test.skip(!javac, 'javac não instalado');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navi-java-'));
    const main = path.join(tmp, 'app/src/main');
    const pastaJava = path.join(main, 'java/br/com/projetonavi/navi');
    fs.mkdirSync(pastaJava, { recursive: true });
    fs.mkdirSync(path.join(main, 'res'), { recursive: true });
    fs.writeFileSync(path.join(pastaJava, 'MainActivity.java'), 'package br.com.projetonavi.navi;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}\n');
    fs.writeFileSync(path.join(main, 'AndroidManifest.xml'), '<manifest>\n    <application>\n    </application>\n</manifest>\n');
    fs.writeFileSync(path.join(tmp, 'app/build.gradle'), 'android {\n    buildTypes {\n    }\n}\n');
    execFileSync(process.execPath, [path.join(APP, 'scripts/ajustar-android.mjs'), tmp]);
    const esqueletos = path.join(RAIZ, 'testes/apoio/android-esqueletos');
    const fontes = [];
    const andar = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) andar(f); else if (f.endsWith('.java')) fontes.push(f); } };
    andar(esqueletos);
    const saida = path.join(tmp, 'classes');
    execFileSync('javac', ['-d', saida, ...fontes, path.join(pastaJava, 'MainActivity.java'), path.join(pastaJava, 'NaviArquivosPlugin.java')], { stdio: 'pipe' });
    expect(fs.existsSync(path.join(saida, 'br/com/projetonavi/navi/NaviArquivosPlugin.class'))).toBe(true);
  });

  test('a chave de teste abre com a senha navi-teste e tem o alias navi-teste', () => {
    const saida = execFileSync('keytool', ['-list', '-keystore', path.join(APP, 'chave-teste/navi-teste.jks'), '-storepass', 'navi-teste'], { encoding: 'utf8' });
    expect(saida).toContain('navi-teste');
  });
});
