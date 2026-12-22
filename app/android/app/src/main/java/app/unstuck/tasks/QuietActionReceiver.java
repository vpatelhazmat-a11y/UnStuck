package app.unstuck.tasks;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.Calendar;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Does the things that shouldn't open the app: the tick button on the widgets,
 * and Tick it off, Tonight and Not now under notifications. The app catches up
 * from the inbox when it next runs. Not exported, so only this app and the
 * system (through PendingIntents this app made) can reach it.
 */
public class QuietActionReceiver extends BroadcastReceiver {

    /** Sent by the notifications plugin for `foreground: false` buttons (patches/). */
    static final String ACTION_NOTICE = "app.unstuck.tasks.NOTICE_ACTION";
    static final String ACTION_TICK = "app.unstuck.tasks.TICK";
    static final String ACTION_TONIGHT = "app.unstuck.tasks.TONIGHT";

    /** The id app/src/nudge.ts uses for a nudge put off until tonight (SNOOZE_ID). */
    static final int SNOOZE_ID = 3100;
    private static final int EVENING = 19;
    private static final long HALF_HOUR = 30 * 60_000L;

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String action = intent.getAction();
        if (ACTION_TICK.equals(action)) Inbox.tick(ctx, intent.getStringExtra("task"), intent.getStringExtra("step"));
        else if (ACTION_NOTICE.equals(action)) notice(ctx, intent);
        else if (ACTION_TONIGHT.equals(action)) showTonight(ctx, intent);
    }

    private static void notice(Context ctx, Intent intent) {
        // Extra names are the plugin's own (LocalNotificationManager.kt).
        int id = intent.getIntExtra("LocalNotificationId", 0);
        String button = intent.getStringExtra("LocalNotificationUserAction");
        if (id != 0) NotificationManagerCompat.from(ctx).cancel(id);
        JSONObject n;
        try {
            n = new JSONObject(String.valueOf(intent.getStringExtra("LocalNotficationObject")));
        } catch (JSONException e) {
            return;
        }
        JSONObject extra = n.optJSONObject("extra");
        if (extra == null || button == null) return;
        String open = extra.optString("open");
        String task = extra.optString("task");
        int nid = extra.optInt("nid", 0);
        if ("timer".equals(open) && "done".equals(button)) {
            Inbox.tick(ctx, task, extra.optString("step"));
        } else if ("nudge".equals(open) && "later".equals(button)) {
            Inbox.add(ctx, Inbox.note("later", "nid", nid, "task", task));
        } else if ("nudge".equals(open) && "tonight".equals(button)) {
            snooze(ctx, n.optString("title"), n.optString("body"), task);
            Inbox.add(ctx, Inbox.note("tonight", "nid", nid, "task", task));
        }
    }

    /** The same words again at 7 this evening, unless it's nearly that already. */
    private static void snooze(Context ctx, String title, String body, String task) {
        Calendar at = Calendar.getInstance();
        at.set(Calendar.HOUR_OF_DAY, EVENING);
        at.set(Calendar.MINUTE, 0);
        at.set(Calendar.SECOND, 0);
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am == null || at.getTimeInMillis() - System.currentTimeMillis() < HALF_HOUR) return;
        Intent i = new Intent(ctx, QuietActionReceiver.class)
            .setAction(ACTION_TONIGHT)
            .putExtra("title", title)
            .putExtra("body", body.replaceAll("\\btoday\\b", "tonight"))
            .putExtra("task", task);
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.getTimeInMillis(), tonightIntent(ctx, i));
    }

    /** Dropped when a stone is crossed first, or the task goes away. */
    static void cancelSnooze(Context ctx) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am != null) am.cancel(tonightIntent(ctx, new Intent(ctx, QuietActionReceiver.class).setAction(ACTION_TONIGHT)));
    }

    private static PendingIntent tonightIntent(Context ctx, Intent i) {
        return PendingIntent.getBroadcast(ctx, SNOOZE_ID, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void showTonight(Context ctx, Intent intent) {
        if (!UnstuckNativePlugin.canNotify(ctx)) return;
        String task = intent.getStringExtra("task");
        String link = task == null || task.isEmpty() ? "unstuck://home" : "unstuck://task/" + Uri.encode(task);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, "nudge")
            .setSmallIcon(R.drawable.ic_stat_unstuck)
            .setColor(0xFF2F45FF)
            .setContentTitle(intent.getStringExtra("title"))
            .setContentText(intent.getStringExtra("body"))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(intent.getStringExtra("body")))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(UnstuckNativePlugin.openIntent(ctx, link));
        try {
            NotificationManagerCompat.from(ctx).notify(SNOOZE_ID, b.build());
        } catch (SecurityException ignored) {
            // Permission withdrawn between the check and the call.
        }
    }

    /** What a widget's tick button sends. `slot` keeps the buttons on one widget apart. */
    static PendingIntent tickIntent(Context ctx, int slot, WidgetStore.Task t) {
        Intent i = new Intent(ctx, QuietActionReceiver.class).setAction(ACTION_TICK).putExtra("task", t.id).putExtra("step", t.next);
        return PendingIntent.getBroadcast(ctx, 5000 + slot, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
