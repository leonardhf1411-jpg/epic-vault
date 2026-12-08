package com.epicvault.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class AppUpdater {

    private static final String LATEST_RELEASE_API =
            "https://api.github.com/repos/leonardhf1411-jpg/epic-vault/releases/latest";

    private final Activity activity;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean isDownloading = false;

    public interface UpdateCallback {
        void onCheckResult(JSONObject info);
        void onDownloadProgress(int percent, String status);
    }

    public AppUpdater(Activity activity) {
        this.activity = activity;
    }

    public String getInstalledVersionName() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            return info.versionName != null ? info.versionName : "1.0.0";
        } catch (Exception e) {
            return "1.0.0";
        }
    }

    public void checkForUpdate(boolean userInitiated, UpdateCallback callback) {
        executor.execute(() -> {
            JSONObject result = new JSONObject();
            String currentVer = getInstalledVersionName();
            try {
                result.put("currentVersion", currentVer);
                result.put("userInitiated", userInitiated);

                String raw = fetchText(LATEST_RELEASE_API);
                JSONObject release = new JSONObject(raw);
                String tag = release.optString("tag_name", "").trim();
                String latestVer = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
                String notes = release.optString("body", "");
                String downloadUrl = null;
                long apkSize = 0;

                JSONArray assets = release.optJSONArray("assets");
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject asset = assets.optJSONObject(i);
                        if (asset == null) continue;
                        String name = asset.optString("name", "");
                        if (name.toLowerCase().endsWith(".apk")) {
                            downloadUrl = asset.optString("browser_download_url", null);
                            apkSize = asset.optLong("size", 0);
                            break;
                        }
                    }
                }

                boolean hasUpdate = downloadUrl != null
                        && !latestVer.isEmpty()
                        && compareSemVer(latestVer, currentVer) > 0;

                result.put("ok", true);
                result.put("hasUpdate", hasUpdate);
                result.put("latestVersion", latestVer);
                result.put("tag", tag);
                result.put("downloadUrl", downloadUrl != null ? downloadUrl : "");
                result.put("sizeBytes", apkSize);
                result.put("notes", notes);
            } catch (Exception e) {
                try {
                    result.put("ok", false);
                    result.put("hasUpdate", false);
                    result.put("error", e.getMessage() != null ? e.getMessage() : "Error de red");
                } catch (Exception ignored) {
                }
            }
            activity.runOnUiThread(() -> callback.onCheckResult(result));
        });
    }

    public void downloadAndInstall(String downloadUrl, UpdateCallback callback) {
        if (downloadUrl == null || !downloadUrl.startsWith("https://github.com/leonardhf1411-jpg/epic-vault/")) {
            activity.runOnUiThread(() -> Toast.makeText(activity, "URL de actualización no válida", Toast.LENGTH_SHORT).show());
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !activity.getPackageManager().canRequestPackageInstalls()) {
            activity.runOnUiThread(() -> {
                Toast.makeText(
                        activity,
                        "Activa 'Permitir desde esta fuente' para EpicVault y vuelve a tocar Actualizar",
                        Toast.LENGTH_LONG
                ).show();
                Intent settingsIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())
                );
                activity.startActivity(settingsIntent);
            });
            return;
        }

        if (isDownloading) return;
        isDownloading = true;

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                activity.runOnUiThread(() -> callback.onDownloadProgress(1, "downloading"));

                File dir = new File(activity.getCacheDir(), "updates");
                if (!dir.exists()) dir.mkdirs();
                File apkFile = new File(dir, "EpicVault-update.apk");
                if (apkFile.exists()) apkFile.delete();

                URL url = new URL(downloadUrl);
                conn = openFollowingRedirects(url);
                long totalBytes = conn.getContentLengthLong();

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(apkFile)) {
                    byte[] buf = new byte[16384];
                    long downloaded = 0;
                    int lastPct = 1;
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        downloaded += n;
                        if (totalBytes > 0) {
                            int pct = (int) Math.min(99, (downloaded * 100L) / totalBytes);
                            if (pct > lastPct) {
                                lastPct = pct;
                                final int reportPct = pct;
                                activity.runOnUiThread(() -> callback.onDownloadProgress(reportPct, "downloading"));
                            }
                        }
                    }
                    out.flush();
                }

                activity.runOnUiThread(() -> {
                    callback.onDownloadProgress(100, "installing");
                    launchApkInstaller(apkFile);
                });
            } catch (Exception e) {
                activity.runOnUiThread(() -> {
                    callback.onDownloadProgress(0, "error");
                    Toast.makeText(activity, "Error al descargar la actualización", Toast.LENGTH_SHORT).show();
                });
            } finally {
                if (conn != null) conn.disconnect();
                isDownloading = false;
            }
        });
    }

    private void launchApkInstaller(File apkFile) {
        try {
            Uri apkUri = FileProvider.getUriForFile(
                    activity,
                    activity.getPackageName() + ".fileprovider",
                    apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(installIntent);
        } catch (Exception e) {
            Toast.makeText(activity, "No se pudo abrir el instalador de Android", Toast.LENGTH_SHORT).show();
        }
    }

    private HttpURLConnection openFollowingRedirects(URL initialUrl) throws Exception {
        URL currentUrl = initialUrl;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection conn = (HttpURLConnection) currentUrl.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "EpicVaultAndroid/" + getInstalledVersionName());
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.isEmpty()) {
                    throw new RuntimeException("Redirección sin destino");
                }
                currentUrl = new URL(currentUrl, location);
                continue;
            }
            if (code != HttpURLConnection.HTTP_OK) {
                conn.disconnect();
                throw new RuntimeException("HTTP " + code);
            }
            return conn;
        }
        throw new RuntimeException("Demasiadas redirecciones");
    }

    private String fetchText(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(10000);
        conn.setRequestProperty("User-Agent", "EpicVaultAndroid/" + getInstalledVersionName());
        conn.setRequestProperty("Accept", "application/vnd.github+json");
        try {
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new RuntimeException("HTTP " + code);
            }
            StringBuilder sb = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
            }
            return sb.toString();
        } finally {
            conn.disconnect();
        }
    }

    public static int compareSemVer(String a, String b) {
        String[] pa = a.split("[^0-9]+");
        String[] pb = b.split("[^0-9]+");
        int max = Math.max(pa.length, pb.length);
        for (int i = 0; i < max; i++) {
            int va = (i < pa.length && !pa[i].isEmpty()) ? Integer.parseInt(pa[i]) : 0;
            int vb = (i < pb.length && !pb[i].isEmpty()) ? Integer.parseInt(pb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    public void shutdown() {
        executor.shutdownNow();
    }
}
