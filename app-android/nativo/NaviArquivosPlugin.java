package br.com.projetonavi.navi;

// Navi — mini-plugin nativo do modo de testes BLE (APK interno). Sem dependências de terceiros.
// - salvar: abre o seletor de arquivos do Android (ACTION_CREATE_DOCUMENT), grava o arquivo onde o operador
//   escolher, reabre o arquivo salvo e devolve o tamanho e o SHA-256 do que foi lido, para o app conferir.
// - informacoes: fabricante, modelo, versão do Android, SDK do aparelho, target SDK e versão do app.
// - manterTelaLigada: mantém a tela acesa durante a sessão de coleta (o scan pausa com a tela apagada).
// Copiado para o projeto Android e registrado no MainActivity por scripts/ajustar-android.mjs.

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;

@CapacitorPlugin(name = "NaviArquivos")
public class NaviArquivosPlugin extends Plugin {

    @PluginMethod
    public void salvar(PluginCall call) {
        String nome = call.getString("nome");
        String base64 = call.getString("base64");
        if (nome == null || base64 == null) {
            call.reject("Faltam o nome ou os dados do arquivo.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mime", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, nome);
        startActivityForResult(call, intent, "aoEscolherDestino");
    }

    @ActivityCallback
    private void aoEscolherDestino(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject r = new JSObject();
            r.put("salvo", false);
            call.resolve(r);
            return;
        }
        Uri uri = data.getData();
        try {
            byte[] dados = Base64.decode(call.getString("base64"), Base64.DEFAULT);
            gravar(uri, dados);
            byte[] lidos = ler(uri);
            JSObject r = new JSObject();
            r.put("salvo", true);
            r.put("uri", uri.toString());
            r.put("nome", nomeDe(uri));
            r.put("bytesEnviados", dados.length);
            r.put("bytesLidos", lidos.length);
            r.put("sha256Enviado", sha256(dados));
            r.put("sha256Lido", sha256(lidos));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Não foi possível salvar o arquivo: " + e.getMessage());
        }
    }

    private void gravar(Uri uri, byte[] dados) throws Exception {
        OutputStream out;
        try {
            out = getContext().getContentResolver().openOutputStream(uri, "wt");
        } catch (Exception e) {
            // alguns provedores (ex.: nuvem) não aceitam o modo "wt"
            out = getContext().getContentResolver().openOutputStream(uri, "w");
        }
        if (out == null) {
            throw new Exception("o destino escolhido não aceitou a gravação");
        }
        try {
            out.write(dados);
            out.flush();
        } finally {
            out.close();
        }
    }

    private byte[] ler(Uri uri) throws Exception {
        InputStream in = getContext().getContentResolver().openInputStream(uri);
        if (in == null) {
            throw new Exception("o arquivo salvo não pôde ser reaberto");
        }
        try {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] bloco = new byte[65536];
            int n;
            while ((n = in.read(bloco)) != -1) {
                buf.write(bloco, 0, n);
            }
            return buf.toByteArray();
        } finally {
            in.close();
        }
    }

    private String nomeDe(Uri uri) {
        Cursor c = null;
        try {
            c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                return n == null ? "" : n;
            }
        } catch (Exception e) {
            return "";
        } finally {
            if (c != null) {
                c.close();
            }
        }
        return "";
    }

    private static String sha256(byte[] dados) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] h = md.digest(dados);
        StringBuilder sb = new StringBuilder();
        for (byte b : h) {
            sb.append(String.format("%02x", b & 0xff));
        }
        return sb.toString();
    }

    @PluginMethod
    public void informacoes(PluginCall call) {
        JSObject r = new JSObject();
        r.put("fabricante", Build.MANUFACTURER);
        r.put("modelo", Build.MODEL);
        r.put("android", Build.VERSION.RELEASE);
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("targetSdk", getContext().getApplicationInfo().targetSdkVersion);
        String versao = "";
        try {
            versao = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName;
        } catch (Exception e) {
            versao = "";
        }
        r.put("versaoNativa", versao == null ? "" : versao);
        call.resolve(r);
    }

    @PluginMethod
    public void manterTelaLigada(PluginCall call) {
        final boolean ligada = Boolean.TRUE.equals(call.getBoolean("ligada", true));
        getActivity().runOnUiThread(() -> {
            if (ligada) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
        call.resolve();
    }
}
