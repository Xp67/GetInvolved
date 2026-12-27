package it.elefix.shell;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Aggiornamento in-app dell'APK (distribuzione fuori dal Play Store).
 *
 * Il web dell'istanza, quando ELEFIX pubblica un versionCode piu' recente di
 * quello installato, chiama {@code downloadAndInstall({url})}: il plugin scarica
 * l'APK nella cache privata dell'app emettendo eventi di avanzamento e apre
 * l'installer di sistema. Restano a carico dell'utente solo le due conferme che
 * Android impone e che nessuna app puo' saltare: il consenso una-tantum
 * "Installa app sconosciute" per questa app e il tap finale "Installa".
 *
 * Registrato a mano in MainActivity (plugin locale, non da node_modules):
 * vedi scripts/prepare-android.mjs, che copia questo file nel progetto
 * generato, aggiunge il permesso REQUEST_INSTALL_PACKAGES e dichiara il
 * FileProvider {@code ${applicationId}.apkupdater} usato per passare l'APK
 * all'installer (dall'API 24 un file:// e' vietato).
 */
@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {

    /** Sottocartella della cache privata: ripulita dal sistema se serve spazio. */
    private static final String CACHE_SUBDIR = "updates";
    private static final String APK_NAME = "update.apk";
    private static final String PROVIDER_SUFFIX = ".apkupdater";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 30_000;
    private static final int READ_TIMEOUT_MS = 120_000;

    /**
     * `true` se l'app puo' gia' avviare un'installazione. Dall'API 26 il
     * consenso e' per-app ("Installa app sconosciute"): finche' manca,
     * l'installer si apre solo per rimandare l'utente alle impostazioni.
     */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("allowed", isInstallAllowed());
        call.resolve(ret);
    }

    /** Apre la schermata di sistema dove concedere il consenso a questa app. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve();
            return;
        }
        Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (Exception e) {
            call.reject("Impossibile aprire le impostazioni di installazione.");
            return;
        }
        call.resolve();
    }

    /**
     * Scarica l'APK e apre l'installer. Emette l'evento `apkDownloadProgress`
     * ({bytes, total, percent}) a ogni punto percentuale; `percent` e' -1 se il
     * server non dichiara la lunghezza.
     */
    @PluginMethod
    public void downloadAndInstall(final PluginCall call) {
        final String raw = call.getString("url");
        if (raw == null || raw.trim().isEmpty()) {
            call.reject("URL dell'aggiornamento mancante.");
            return;
        }
        final String url = raw.trim();
        new Thread(new Runnable() {
            @Override
            public void run() {
                doDownloadAndInstall(call, url);
            }
        }).start();
    }

    private void doDownloadAndInstall(PluginCall call, String url) {
        HttpURLConnection conn = null;
        try {
            File dir = new File(getContext().getCacheDir(), CACHE_SUBDIR);
            if (!dir.exists() && !dir.mkdirs()) {
                throw new Exception("Impossibile creare la cartella di download.");
            }
            File apk = new File(dir, APK_NAME);
            if (apk.exists() && !apk.delete()) {
                throw new Exception("Impossibile rimuovere il download precedente.");
            }

            // Redirect seguiti a mano: HttpURLConnection non segue i salti
            // http->https (e viceversa), che qui capitano dietro proxy/CDN.
            String current = url;
            int hops = 0;
            while (true) {
                conn = (HttpURLConnection) new URL(current).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setRequestProperty("Accept", APK_MIME + ", */*");
                conn.connect();
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || ++hops > MAX_REDIRECTS) {
                        throw new Exception("Troppi reindirizzamenti nel download.");
                    }
                    current = new URL(new URL(current), location).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    throw new Exception("Il server ha risposto " + code + ".");
                }
                break;
            }

            long total = conn.getContentLength() > 0 ? conn.getContentLength() : -1L;
            long received = 0L;
            long lastPercent = -2L;
            byte[] buffer = new byte[64 * 1024];

            InputStream in = conn.getInputStream();
            FileOutputStream out = new FileOutputStream(apk);
            try {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    out.write(buffer, 0, n);
                    received += n;
                    long percent = total > 0 ? (received * 100L / total) : -1L;
                    if (percent != lastPercent) {
                        lastPercent = percent;
                        notifyProgress(received, total, percent);
                    }
                }
                out.flush();
            } finally {
                closeQuietly(out);
                closeQuietly(in);
            }

            if (apk.length() <= 0L) {
                throw new Exception("Download vuoto.");
            }

            // Il consenso puo' essere stato revocato mentre scaricavamo (o non
            // essere mai stato dato, se il web ha saltato canInstall): meglio
            // dirlo esplicitamente che aprire un installer che non parte.
            JSObject ret = new JSObject();
            ret.put("bytes", apk.length());
            if (!isInstallAllowed()) {
                ret.put("status", "permission_required");
                call.resolve(ret);
                return;
            }

            launchInstaller(apk);

            ret.put("status", "installer_opened");
            call.resolve(ret);
        } catch (Exception e) {
            String message = e.getMessage();
            call.reject(message == null || message.isEmpty() ? "Download non riuscito." : message);
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void notifyProgress(long received, long total, long percent) {
        JSObject data = new JSObject();
        data.put("bytes", received);
        data.put("total", total);
        data.put("percent", percent);
        notifyListeners("apkDownloadProgress", data);
    }

    private void launchInstaller(File apk) throws Exception {
        Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + PROVIDER_SUFFIX,
                apk
        );
        final Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, APK_MIME);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);

        final Activity activity = getActivity();
        if (activity == null) {
            getContext().startActivity(intent);
            return;
        }

        // startActivity va fatta sul main thread, ma il suo esito deve tornare
        // a QUESTO thread: se l'eccezione restasse sul main thread, il web
        // riceverebbe "installer aperto" mentre in realta' non e' comparso
        // nulla — il caso che ha nascosto il problema la prima volta.
        final java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        final Exception[] failure = new Exception[1];
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    activity.startActivity(intent);
                } catch (Exception e) {
                    failure[0] = e;
                } finally {
                    done.countDown();
                }
            }
        });
        if (!done.await(10, java.util.concurrent.TimeUnit.SECONDS)) {
            throw new Exception("L'installer di Android non ha risposto.");
        }
        if (failure[0] != null) {
            throw new Exception(
                    "Android non ha aperto l'installazione: " + failure[0].getMessage()
            );
        }
    }

    private boolean isInstallAllowed() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return true;
        }
        try {
            return getContext().getPackageManager().canRequestPackageInstalls();
        } catch (Exception e) {
            return false;
        }
    }

    private static void closeQuietly(java.io.Closeable c) {
        try {
            if (c != null) {
                c.close();
            }
        } catch (Exception ignored) {
            // chiusura best-effort: l'esito del download e' gia' deciso
        }
    }
}
