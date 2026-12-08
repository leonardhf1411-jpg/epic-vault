package com.epicvault.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.view.Gravity;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends AppCompatActivity {

    private static final String APP_URL = "https://leonardhf1411-jpg.github.io/epic-vault/";
    private static final String ALLOWED_HOST = "leonardhf1411-jpg.github.io";
    private static final String ALLOWED_PATH_PREFIX = "/epic-vault";

    private WebView webView;
    private ProgressBar loadingSpinner;
    private ValueCallback<Uri[]> filePathCallback;
    private AppUpdater appUpdater;

    private final ActivityResultLauncher<String> notifPermissionLauncher =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
                if (granted) {
                    FreeGamesWorker.schedulePeriodicChecks(this);
                    Toast.makeText(this, "Notificaciones de juegos gratis activadas", Toast.LENGTH_SHORT).show();
                }
            });

    private final ActivityResultLauncher<Intent> fileChooserLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (filePathCallback == null) return;
                Uri[] results = null;
                if (result.getResultCode() == RESULT_OK && result.getData() != null) {
                    Uri dataUri = result.getData().getData();
                    if (dataUri != null) {
                        results = new Uri[]{dataUri};
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            });

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        appUpdater = new AppUpdater(this);
        FreeGamesWorker.createNotificationChannel(this);
        if (FreeGamesWorker.isEnabled(this)) {
            FreeGamesWorker.schedulePeriodicChecks(this);
        }
        requestNotificationPermissionIfNeeded();

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.parseColor("#080B11"));
        getWindow().setNavigationBarColor(Color.parseColor("#080B11"));
        WindowInsetsControllerCompat insetsController =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#080B11"));

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#080B11"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        loadingSpinner = new ProgressBar(this);
        FrameLayout.LayoutParams spinnerParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
        );

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));
        root.addView(loadingSpinner, spinnerParams);
        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (isInternalAppUri(uri)) {
                    return false;
                }
                openExternalUri(uri);
                return true;
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                loadingSpinner.setVisibility(View.GONE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                loadingSpinner.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    loadingSpinner.setVisibility(View.GONE);
                    showOfflineFallback();
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress >= 45 && loadingSpinner.getVisibility() == View.VISIBLE) {
                    loadingSpinner.setVisibility(View.GONE);
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                WebView.HitTestResult hit = view.getHitTestResult();
                String extra = hit != null ? hit.getExtra() : null;
                if (extra != null && (extra.startsWith("http://") || extra.startsWith("https://"))) {
                    openExternalUri(Uri.parse(extra));
                    return false;
                }
                WebView tempWebView = new WebView(MainActivity.this);
                tempWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                        openExternalUri(req.getUrl());
                        v.destroy();
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(tempWebView);
                resultMsg.sendToTarget();
                return true;
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams fileChooserParams
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain"});
                try {
                    fileChooserLauncher.launch(intent);
                    return true;
                } catch (ActivityNotFoundException e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "No se pudo abrir el selector de archivos", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                webView.evaluateJavascript(
                        "(function(){return window.__epicVaultHandleBack ? window.__epicVaultHandleBack() : false;})()",
                        value -> {
                            if ("true".equals(value)) {
                                return;
                            }
                            if (webView.canGoBack()) {
                                webView.goBack();
                            } else {
                                finish();
                            }
                        }
                );
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(APP_URL);
        }
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
            }
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onDestroy() {
        if (appUpdater != null) {
            appUpdater.shutdown();
        }
        super.onDestroy();
    }

    private void dispatchUpdateInfo(JSONObject info) {
        if (webView == null || info == null) return;
        String js = "window.__onAppUpdateInfo && window.__onAppUpdateInfo(" + info.toString() + ");";
        webView.evaluateJavascript(js, null);
    }

    private void dispatchUpdateProgress(int percent, String status) {
        if (webView == null) return;
        String safeStatus = status != null ? status.replace("'", "") : "";
        String js = "window.__onUpdateProgress && window.__onUpdateProgress(" + percent + ", '" + safeStatus + "');";
        webView.evaluateJavascript(js, null);
    }

    private boolean isInternalAppUri(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme)) return false;
        String host = uri.getHost();
        String path = uri.getPath();
        return ALLOWED_HOST.equalsIgnoreCase(host)
                && path != null
                && path.startsWith(ALLOWED_PATH_PREFIX);
    }

    private void openExternalUri(Uri uri) {
        if (uri == null) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No se encontró navegador para abrir el enlace", Toast.LENGTH_SHORT).show();
        }
    }

    private void showOfflineFallback() {
        String html = "<!DOCTYPE html><html lang='es'><head><meta charset='UTF-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;"
                + "background:#080B11;color:#F3F6FC;font-family:sans-serif;text-align:center;padding:24px;}"
                + ".card{max-width:340px;padding:24px;border-radius:20px;background:#111622;border:1px solid rgba(255,255,255,.1);}"
                + "h2{margin:0 0 8px;font-size:1.25rem;}p{margin:0 0 18px;color:#93A1BC;font-size:.9rem;line-height:1.5;}"
                + "button{width:100%;height:46px;border:none;border-radius:14px;background:#0078F2;color:#fff;font-weight:700;font-size:.95rem;}</style>"
                + "</head><body><div class='card'><h2>Sin conexión</h2>"
                + "<p>Conéctate a internet para sincronizar los juegos gratis de Epic Games.</p>"
                + "<button onclick=\"AndroidBridge.reloadApp()\">Reintentar</button></div></body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private class AndroidBridge {
        @JavascriptInterface
        public void reloadApp() {
            runOnUiThread(() -> {
                loadingSpinner.setVisibility(View.VISIBLE);
                webView.loadUrl(APP_URL);
            });
        }

        @JavascriptInterface
        public boolean isNotificationsEnabled() {
            return FreeGamesWorker.isEnabled(MainActivity.this);
        }

        @JavascriptInterface
        public void setNotificationsEnabled(boolean enabled) {
            runOnUiThread(() -> {
                FreeGamesWorker.setEnabled(MainActivity.this, enabled);
                if (enabled) {
                    requestNotificationPermissionIfNeeded();
                }
            });
        }

        @JavascriptInterface
        public void sendTestNotification() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                        && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
                    return;
                }
                FreeGamesWorker.triggerImmediateCheck(MainActivity.this, true);
            });
        }

        @JavascriptInterface
        public void checkNow() {
            runOnUiThread(() -> FreeGamesWorker.triggerImmediateCheck(MainActivity.this, false));
        }

        @JavascriptInterface
        public String getAppVersion() {
            return appUpdater != null ? appUpdater.getInstalledVersionName() : "1.2.0";
        }

        @JavascriptInterface
        public void checkForUpdate(boolean userInitiated) {
            if (appUpdater == null) return;
            appUpdater.checkForUpdate(userInitiated, new AppUpdater.UpdateCallback() {
                @Override
                public void onCheckResult(JSONObject info) {
                    dispatchUpdateInfo(info);
                }

                @Override
                public void onDownloadProgress(int percent, String status) {
                    dispatchUpdateProgress(percent, status);
                }
            });
        }

        @JavascriptInterface
        public void downloadAndInstallUpdate(String downloadUrl) {
            if (appUpdater == null) return;
            appUpdater.downloadAndInstall(downloadUrl, new AppUpdater.UpdateCallback() {
                @Override
                public void onCheckResult(JSONObject info) {
                    dispatchUpdateInfo(info);
                }

                @Override
                public void onDownloadProgress(int percent, String status) {
                    dispatchUpdateProgress(percent, status);
                }
            });
        }

        @JavascriptInterface
        public void shareBackup(String filename, String jsonContent) {
            runOnUiThread(() -> {
                try {
                    String safeName = (filename == null || filename.isEmpty())
                            ? "epicvault-respaldo.json"
                            : filename.replaceAll("[^a-zA-Z0-9._-]", "_");
                    File dir = new File(getCacheDir(), "backups");
                    if (!dir.exists()) {
                        dir.mkdirs();
                    }
                    File outFile = new File(dir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(jsonContent.getBytes(StandardCharsets.UTF_8));
                    }
                    Uri uri = FileProvider.getUriForFile(
                            MainActivity.this,
                            getPackageName() + ".fileprovider",
                            outFile
                    );
                    Intent shareIntent = new Intent(Intent.ACTION_SEND);
                    shareIntent.setType("application/json");
                    shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
                    shareIntent.putExtra(Intent.EXTRA_SUBJECT, "Respaldo EpicVault");
                    shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(shareIntent, "Guardar o compartir respaldo"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "Error al exportar respaldo", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }
}
