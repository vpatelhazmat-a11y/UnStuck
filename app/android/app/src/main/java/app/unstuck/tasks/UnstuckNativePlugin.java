package app.unstuck.tasks;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;

/**
 * The app's own small native plugin (JS name "UnstuckNative", see app/src/native.ts).
 *
 * <p>setWidgetData stores the widget snapshot and refreshes the Home Screen widgets.
 * showTimer and hideTimer drive the ongoing "five minutes" notification, Android's
 * equivalent of the iPhone Lock Screen timer.
 */
@CapacitorPlugin(name = "UnstuckNative")
public class UnstuckNativePlugin extends Plugin {

    static final String CHANNEL = "timer_ongoing";
    static final int TIMER_ID = 4242;
    /** A snapshot is a few hundred bytes; refuse anything absurd. */
    static final int MAX_JSON = 16 * 1024;

    @PluginMethod
    public void setWidgetData(PluginCall call) {
        String json = call.getString("json");
        if (json == null || json.length() > MAX_JSON) {
            call.reject("Bad widget data");
            return;
        }
        Context ctx = getContext();
        WidgetStore.save(ctx, json);
        UnstuckWidgetProvider.refreshAll(ctx);
        NowListWidgetProvider.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void showTimer(PluginCall call) {
        Context ctx = getContext();
        if (!canNotify(ctx)) {
            // No permission: the in-app timer and the scheduled "time's up" alert still work.
            call.resolve();
            return;
        }
        long endsAt = call.getLong("endsAt", 0L);
        boolean paused = Boolean.TRUE.equals(call.getBoolean("paused", false));
        int leftSec = call.getInt("leftSec", 0);
        String title = clip(call.getString("title", "Five minutes"), 120);
        String text = clip(call.getString("text", ""), 200);
        long nowMs = System.currentTimeMillis();
        if (!paused && endsAt <= nowMs) {
            hide(ctx);
            call.resolve();
            return;
        }

        ensureChannel(ctx);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_unstuck)
            .setColor(0xFF2F45FF)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(!paused)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openIntent(ctx, "unstuck://timer"));
        if (paused) {
            b.setUsesChronometer(false).setShowWhen(false).setSubText(clock(leftSec) + " left");
        } else {
            b.setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setWhen(endsAt)
                // Disappears by itself when time is up; the scheduled alert takes over from there.
                .setTimeoutAfter(endsAt - nowMs);
        }
        try {
            NotificationManagerCompat.from(ctx).notify(TIMER_ID, b.build());
        } catch (SecurityException ignored) {
            // Permission withdrawn between the check and the call.
        }
        call.resolve();
    }

    @PluginMethod
    public void hideTimer(PluginCall call) {
        hide(getContext());
        call.resolve();
    }

    private static void hide(Context ctx) {
        NotificationManagerCompat.from(ctx).cancel(TIMER_ID);
    }

    private static boolean canNotify(Context ctx) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    private static void ensureChannel(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Timer in progress", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Shows the five-minute timer while it runs.");
        ch.setShowBadge(false);
        ch.setSound(null, null);
        ch.enableVibration(false);
        nm.createNotificationChannel(ch);
    }

    static PendingIntent openIntent(Context ctx, String url) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url), ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, url.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String clock(int seconds) {
        int s = Math.max(0, seconds);
        return String.format(Locale.US, "%d:%02d", s / 60, s % 60);
    }

    static String clip(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }
}
