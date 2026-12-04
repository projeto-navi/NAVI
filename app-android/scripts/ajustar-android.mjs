// Depois de "npx cap add android": permissões de Bluetooth e localização, chave de teste fixa, plugin nativo do modo
// de testes BLE (app-android/nativo) e ícone.
// Uso: node scripts/ajustar-android.mjs [pasta do projeto Android, padrão android/]. Pode rodar mais de uma vez.
import { existsSync, readFileSync, writeFileSync, readdirSync, copyFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const android = resolve(process.argv[2] || join(app, 'android'));
const main = join(android, 'app/src/main');
const exigir = f => { if (!existsSync(f)) { console.error(`ajustar-android: não encontrei ${f}. Rode "npx cap add android" antes.`); process.exit(1); } return f; };

// 1. Permissões. BLUETOOTH_SCAN SEM neverForLocation: com essa marca o Android esconde beacons da busca.
const manifesto = exigir(join(main, 'AndroidManifest.xml'));
let m = readFileSync(manifesto, 'utf8');
const PERMISSOES = [
  '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_SCAN" />',
  '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />',
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '<uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />'
];
const faltam = PERMISSOES.filter(p => !m.includes(p.match(/android:name="([^"]+)"/)[0]));
if (faltam.length) m = m.replace(/\n(\s*)<application/, (t, esp) => '\n' + faltam.map(p => esp + p).join('\n') + '\n\n' + esp + '<application');
writeFileSync(manifesto, m);

// 2. Chave de teste fixa: cada APK novo instala por cima do anterior. Só para testes.
const gradle = exigir(join(android, 'app/build.gradle'));
let g = readFileSync(gradle, 'utf8');
if (!g.includes('signingConfigs.teste')) {
  g = g.replace(/android\s*\{\n/, t => t +
    "    signingConfigs {\n        teste {\n            storeFile file('../../chave-teste/navi-teste.jks')\n            storePassword 'navi-teste'\n            keyAlias 'navi-teste'\n            keyPassword 'navi-teste'\n        }\n    }\n");
  g = g.replace(/buildTypes\s*\{\n/, t => t + '        debug {\n            signingConfig signingConfigs.teste\n        }\n');
  writeFileSync(gradle, g);
}

// 3. Mini-plugin nativo do modo de testes BLE (seletor de arquivos, dados do aparelho, tela ligada),
//    registrado no MainActivity. Fica ao lado do MainActivity, no mesmo pacote.
const java = join(main, 'java');
const acharMain = d => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const f = join(d, e.name);
    if (e.isDirectory()) { const r = acharMain(f); if (r) return r; } else if (e.name === 'MainActivity.java' || e.name === 'MainActivity.kt') return f;
  }
  return null;
};
const mainActivity = acharMain(exigir(java));
if (!mainActivity) { console.error('ajustar-android: não encontrei MainActivity.java nem MainActivity.kt.'); process.exit(1); }
const kotlin = mainActivity.endsWith('.kt');
const pacote = (readFileSync(mainActivity, 'utf8').match(/^\s*package\s+([\w.]+)\s*;?\s*$/m) || [])[1];
if (!pacote) { console.error('ajustar-android: MainActivity.java sem a linha "package".'); process.exit(1); }
const plugin = readFileSync(resolve(app, 'nativo/NaviArquivosPlugin.java'), 'utf8').replace(/^package\s+[\w.]+\s*;/m, `package ${pacote};`);
writeFileSync(join(dirname(mainActivity), 'NaviArquivosPlugin.java'), plugin);
writeFileSync(mainActivity, kotlin ? `package ${pacote}

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // plugin próprio do Navi (modo de testes BLE): precisa ser registrado antes do super.onCreate
        registerPlugin(NaviArquivosPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
` : `package ${pacote};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // plugin próprio do Navi (modo de testes BLE): precisa ser registrado antes do super.onCreate
        registerPlugin(NaviArquivosPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`);

// 4. Ícone do Navi em todas as densidades (sem o ícone adaptativo padrão do Capacitor).
const icone = resolve(app, '..', 'site-acessivel/img/icone-192.png');
const res = join(main, 'res');
for (const pasta of readdirSync(res).filter(p => /^mipmap-/.test(p))) {
  if (pasta.startsWith('mipmap-anydpi')) { rmSync(join(res, pasta), { recursive: true, force: true }); continue; }
  for (const nome of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) copyFileSync(icone, join(res, pasta, nome));
}
console.log('Projeto Android ajustado: permissões, chave de teste, plugin do modo de testes e ícone.');
