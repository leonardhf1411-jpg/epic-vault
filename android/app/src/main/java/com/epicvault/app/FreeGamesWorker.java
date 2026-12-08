package com.epicvault.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.text.TextUtils;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;

public class FreeGamesWorker extends Worker {

    public static final String CHANNEL_ID = "epicvault_free_games";
    private static final String WORK_NAME = "epicvault_periodic_check";
    private static final String PREFS_NAME = "epicvault_notifs";
    private static final String KEY_ENABLED = "notifs_enabled";
    private static final String KEY_NOTIFIED_IDS = "notified_game_ids";
    private static final String KEY_FORCE_TEST = "force_test";
    private static final String DATA_URL = "https://leonardhf1411-jpg.github.io/epic-vault/data/games.json";

    public FreeGamesWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        boolean forceTest = getInputData().getBoolean(KEY_FORCE_TEST, false);

        if (!forceTest && !isEnabled(ctx)) {
            return Result.success();
        }

        try {
            String raw = fetchJson(DATA_URL + "?t=" + System.currentTimeMillis());
            JSONObject root = new JSONObject(raw);
            JSONArray current = root.optJSONArray("current");
            if (current == null || current.length() == 0) {
                if (forceTest) {
                    showNotification(
                            ctx,
                            "EpicVault activo",
                            "No hay juegos gratis nuevos en este momento. Te avisaremos en cuanto salga uno.",
                            2001
                    );
                }
                return Result.success();
            }

            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            Set<String> seen = new HashSet<>(prefs.getStringSet(KEY_NOTIFIED_IDS, new HashSet<>()));

            List<String> newLines = new ArrayList<>();
            List<String> allCurrentLines = new ArrayList<>();

            for (int i = 0; i < current.length(); i++) {
                JSONObject g = current.optJSONObject(i);
                if (g == null || g.optBoolean("isMystery", false)) continue;

                String id = g.optString("id", "");
                String title = g.optString("title", "Juego gratis");
                String startDate = g.optString("startDate", "");
                String uniqueKey = id + ":" + startDate;

                double price = g.optDouble("originalPrice", 0);
                JSONObject steam = g.optJSONObject("steam");
                int steamRating = steam != null ? steam.optInt("ratingPercent", 0) : 0;

                StringBuilder line = new StringBuilder(title);
                if (price > 0) {
                    line.append(String.format(Locale.US, " (antes $%.2f)", price));
                }
                if (steamRating > 0) {
                    line.append(" · Steam ").append(steamRating).append("%");
                }

                allCurrentLines.add(line.toString());
                if (!seen.contains(uniqueKey)) {
                    newLines.add(line.toString());
                    seen.add(uniqueKey);
                }
            }

            if (forceTest) {
                String body = allCurrentLines.isEmpty()
                        ? "Notificaciones funcionando correctamente."
                        : "Gratis ahora: " + TextUtils.join("\n", allCurrentLines);
                showNotification(ctx, "🎮 Alerta de prueba — EpicVault", body, 2002);
                return Result.success();
            }

            if (!newLines.isEmpty()) {
                prefs.edit().putStringSet(KEY_NOTIFIED_IDS, seen).apply();
                String notifTitle = newLines.size() == 1
                        ? "🎮 ¡Nuevo juego gratis en Epic Games!"
                        : "🎮 ¡" + newLines.size() + " juegos gratis en Epic Games!";
                String notifBody = TextUtils.join("\n", newLines) + "\nToca para reclamarlo.";
                showNotification(ctx, notifTitle, notifBody, 1001);
            }

            return Result.success();
        } catch (Exception e) {
            if (forceTest) {
                showNotification(
                        ctx,
                        "EpicVault (sin conexión)",
                        "No se pudo conectar ahora mismo para consultar los juegos.",
                        2003
                );
                return Result.failure();
            }
            return Result.retry();
        }
    }

    private String fetchJson(String urlStr) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(10000);
        conn.setUseCaches(false);
        conn.setRequestProperty("User-Agent", "EpicVaultAndroid/1.1");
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

    public static void createNotificationChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Juegos Gratis Epic Games",
                    NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Avisos automáticos cuando sale un juego gratis nuevo en Epic Games Store.");
            channel.enableVibration(true);
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    public static boolean isEnabled(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_ENABLED, true);
    }

    public static void setEnabled(Context context, boolean enabled) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply();
        if (enabled) {
            schedulePeriodicChecks(context);
        } else {
            WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME);
        }
    }

    public static void schedulePeriodicChecks(Context context) {
        createNotificationChannel(context);
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();

        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                FreeGamesWorker.class,
                4,
                TimeUnit.HOURS
        )
                .setConstraints(constraints)
                .build();

        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
        );
    }

    public static void triggerImmediateCheck(Context context, boolean forceTest) {
        createNotificationChannel(context);
        Data input = new Data.Builder()
                .putBoolean(KEY_FORCE_TEST, forceTest)
                .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(FreeGamesWorker.class)
                .setInputData(input)
                .build();
        WorkManager.getInstance(context).enqueue(request);
    }

    public static void showNotification(Context context, String title, String body, int notifId) {
        createNotificationChannel(context);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                return;
            }
        }

        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
                context,
                notifId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_epicvault)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent);

        NotificationManagerCompat.from(context).notify(notifId, builder.build());
    }
}
