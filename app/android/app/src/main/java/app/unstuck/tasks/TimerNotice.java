package app.unstuck.tasks;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.Locale;

/** The ongoing "five minutes" notification: Android's equivalent of the iPhone's Lock Screen timer. */
final class TimerNotice {

    private static final String CHANNEL = "timer_ongoing";
    private static final int ID = 4242;

    private TimerNotice() {}

    static void showRunning(Context ctx, String title, String text, long endsAt) {
        long left = endsAt - System.currentTimeMillis();
        if (left <= 0) {
            hide(ctx);
            return;
        }
        show(
            ctx,
            Notices.builder(ctx, CHANNEL, title, text, "unstuck://timer")
                .setOngoing(true)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setWhen(endsAt)
                // Disappears by itself when time is up; the scheduled alert takes over from there.
                .setTimeoutAfter(left)
        );
    }

    static void showPaused(Context ctx, String title, String text, int secondsLeft) {
        show(ctx, Notices.builder(ctx, CHANNEL, title, text, "unstuck://timer").setShowWhen(false).setSubText(clock(secondsLeft) + " left"));
    }

    static void hide(Context ctx) {
        NotificationManagerCompat.from(ctx).cancel(ID);
    }

    /** "4:05" for a number of seconds. */
    static String clock(int seconds) {
        int s = Math.max(0, seconds);
        return String.format(Locale.US, "%d:%02d", s / 60, s % 60);
    }

    private static void show(Context ctx, NotificationCompat.Builder notice) {
        ensureChannel(ctx);
        notice
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        Notices.show(ctx, ID, notice);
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
}
