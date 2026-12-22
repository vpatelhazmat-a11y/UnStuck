package app.unstuck.tasks;

import android.app.AlarmManager;
import android.app.AppOpsManager;
import android.app.PendingIntent;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * The scroll check: after about 20 minutes in scrolling apps, one line from Pip
 * with the next small step. Off unless the person turns it on in Settings and
 * then allows usage access in Android's own settings.
 *
 * What it looks at stays here. It asks Android which app was on screen in the
 * last two hours, compares the names with the short list below, and forgets
 * them. Nothing about other apps is stored, logged, handed to the web view or
 * sent anywhere.
 */
public class ScrollCheck extends BroadcastReceiver {

    static final String ACTION_LOOK = "app.unstuck.tasks.SCROLL_LOOK";
    static final int NOTICE_ID = 3200;
    static final long MINUTE = 60_000L;
    static final long LONG_ENOUGH = 20 * MINUTE;
    /** A quick look at a message doesn't end a scroll. */
    static final long SHORT_BREAK = 2 * MINUTE;
    private static final long LOOK_BACK = 120 * MINUTE;
    static final int MAX_A_DAY = 2;

    private static final String PREFS = "unstuck_scroll";

    /** Feeds and short video. Usage events carry the names, so no package-visibility permission is needed. */
    static final Set<String> APPS = new HashSet<>(
        Arrays.asList(
            "com.instagram.android",
            "com.zhiliaoapp.musically",
            "com.ss.android.ugc.trill",
            "com.google.android.youtube",
            "com.facebook.katana",
            "com.twitter.android",
            "com.reddit.frontpage",
            "com.snapchat.android",
            "com.pinterest",
            "com.instagram.barcelona",
            "com.tumblr",
            "tv.twitch.android.app"
        )
    );

    /** One change of what's on screen. */
    static final class Moment {
        final long at;
        /** The app that came to the front, or null when the screen went off or it left. */
        final String app;

        Moment(long at, String app) {
            this.at = at;
            this.app = app;
        }
    }

    /**
     * How long the current scroll has lasted, or 0 when a scrolling app isn't on
     * screen now. Moving between scrolling apps, or a short break, is one scroll.
     */
    static long scrollLength(List<Moment> moments, long now) {
        long start = 0;
        long left = 0;
        boolean on = false;
        for (Moment m : moments) {
            boolean scroll = m.app != null && APPS.contains(m.app);
            if (scroll && !on) {
                if (start == 0 || m.at - left > SHORT_BREAK) start = m.at;
                on = true;
            } else if (!scroll && on) {
                left = m.at;
                on = false;
            }
        }
        return on ? now - start : 0;
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (!isOn(ctx)) return;
        // After a restart the alarm is gone, so set it again.
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) arm(ctx);
        else if (ACTION_LOOK.equals(intent.getAction())) look(ctx);
    }

    static boolean isOn(Context ctx) {
        return prefs(ctx).getBoolean("on", false);
    }

    static void set(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean("on", on).apply();
        if (on) arm(ctx);
        else {
            AlarmManager am = ctx.getSystemService(AlarmManager.class);
            if (am != null) am.cancel(lookIntent(ctx));
            prefs(ctx).edit().clear().apply();
        }
    }

    static boolean allowed(Context ctx) {
        AppOpsManager ops = ctx.getSystemService(AppOpsManager.class);
        if (ops == null) return false;
        int uid = Process.myUid();
        int mode = Build.VERSION.SDK_INT >= 29
            ? ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, uid, ctx.getPackageName())
            : ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, uid, ctx.getPackageName());
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    /** Every 15 minutes or so, only while the phone is awake: a sleeping phone isn't scrolling. */
    private static void arm(Context ctx) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am == null) return;
        long every = AlarmManager.INTERVAL_FIFTEEN_MINUTES;
        am.setInexactRepeating(AlarmManager.RTC, System.currentTimeMillis() + every, every, lookIntent(ctx));
    }

    private static PendingIntent lookIntent(Context ctx) {
        Intent i = new Intent(ctx, ScrollCheck.class).setAction(ACTION_LOOK);
        return PendingIntent.getBroadcast(ctx, NOTICE_ID, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void look(Context ctx) {
        PowerManager pm = ctx.getSystemService(PowerManager.class);
        if (pm == null || !pm.isInteractive() || !allowed(ctx) || !UnstuckNativePlugin.canNotify(ctx)) return;
        long now = System.currentTimeMillis();
        SharedPreferences p = prefs(ctx);
        String today = String.valueOf(Calendar.getInstance().get(Calendar.DAY_OF_YEAR));
        int said = today.equals(p.getString("day", "")) ? p.getInt("said", 0) : 0;
        // At most twice a day, and an hour apart.
        if (said >= MAX_A_DAY || now - p.getLong("last", 0) < 60 * MINUTE) return;
        if (scrollLength(moments(ctx, now), now) < LONG_ENOUGH) return;
        p.edit().putString("day", today).putInt("said", said + 1).putLong("last", now).apply();
        show(ctx);
    }

    @SuppressWarnings("deprecation") // MOVE_TO_* are the pre-Android 10 names of ACTIVITY_RESUMED and ACTIVITY_PAUSED, same values.
    private static List<Moment> moments(Context ctx, long now) {
        List<Moment> out = new ArrayList<>();
        UsageStatsManager usm = ctx.getSystemService(UsageStatsManager.class);
        UsageEvents events = usm == null ? null : usm.queryEvents(now - LOOK_BACK, now);
        if (events == null) return out;
        UsageEvents.Event e = new UsageEvents.Event();
        String front = null;
        while (events.hasNextEvent()) {
            events.getNextEvent(e);
            int type = e.getEventType();
            if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                front = e.getPackageName();
                out.add(new Moment(e.getTimeStamp(), front));
            } else if (type == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                // Screens inside one app overlap: only the app in front leaving counts.
                if (e.getPackageName().equals(front)) out.add(new Moment(e.getTimeStamp(), null));
            } else if (type == 16) { // SCREEN_NON_INTERACTIVE, Android 9 and later
                out.add(new Moment(e.getTimeStamp(), null));
            }
        }
        return out;
    }

    private static void show(Context ctx) {
        WidgetStore w = WidgetStore.load(ctx);
        WidgetStore.Task t = w == null ? null : (w.focus != null ? w.focus : (w.now.isEmpty() ? null : w.now.get(0)));
        int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
        boolean late = hour >= 22 || hour < 6;
        String title = ctx.getString(late ? R.string.scroll_late_title : R.string.scroll_title);
        String body = late
            ? ctx.getString(R.string.scroll_late_body)
            : t != null && t.next != null ? ctx.getString(R.string.scroll_step, t.next) : ctx.getString(R.string.scroll_body);
        String link = late || t == null ? "unstuck://home" : "unstuck://task/" + Uri.encode(t.id);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, "nudge")
            .setSmallIcon(R.drawable.ic_stat_unstuck)
            .setColor(0xFF2F45FF)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            // It's about right now. Later it would only be a telling-off.
            .setTimeoutAfter(30 * MINUTE)
            .setContentIntent(UnstuckNativePlugin.openIntent(ctx, link));
        if (!late && t != null && t.next != null) b.addAction(0, ctx.getString(R.string.shortcut_start_long), UnstuckNativePlugin.openIntent(ctx, "unstuck://start"));
        try {
            NotificationManagerCompat.from(ctx).notify(NOTICE_ID, b.build());
        } catch (SecurityException ignored) {
            // Permission withdrawn between the check and the call.
        }
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
