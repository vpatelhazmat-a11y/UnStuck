package app.unstuck.tasks;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/** The notifications this app shows by itself. The scheduled ones come from the notifications plugin (app/src/notify.ts). */
final class Notices {

    private Notices() {}

    static boolean allowed(Context ctx) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    /** A notification that opens `link` when tapped. */
    static NotificationCompat.Builder builder(Context ctx, String channel, String title, String text, String link) {
        return new NotificationCompat.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_stat_unstuck)
            .setColor(0xFF2F45FF)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(MainActivity.linkIntent(ctx, link));
    }

    /** One of Pip's lines, in the channel app/src/notify.ts makes for them. Its words stay off the lock screen. */
    static NotificationCompat.Builder nudge(Context ctx, String title, String text, String link) {
        return builder(ctx, "nudge", title, text, link)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true);
    }

    static void show(Context ctx, int id, NotificationCompat.Builder notice) {
        if (!allowed(ctx)) return;
        try {
            NotificationManagerCompat.from(ctx).notify(id, notice.build());
        } catch (SecurityException ignored) {
            // Permission withdrawn between the check and the call.
        }
    }
}
