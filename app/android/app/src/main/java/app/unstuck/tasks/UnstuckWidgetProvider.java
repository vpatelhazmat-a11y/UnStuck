package app.unstuck.tasks;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import androidx.annotation.Nullable;

/** The "Next step" Home Screen widget: the task in focus, its next step, and the timer. */
public class UnstuckWidgetProvider extends AppWidgetProvider {

    private static final String ACTION_REDRAW_ALL = "app.unstuck.tasks.REDRAW_WIDGETS";

    /** Redraw every placed widget, of both kinds, from the latest snapshot. */
    static void refreshAll(Context ctx) {
        refresh(ctx);
        NowListWidgetProvider.refresh(ctx);
    }

    private static void refresh(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, UnstuckWidgetProvider.class));
        if (ids.length > 0) draw(ctx, mgr, ids);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        draw(ctx, mgr, ids);
    }

    private static void draw(Context ctx, AppWidgetManager mgr, int[] ids) {
        WidgetStore w = WidgetStore.load(ctx);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_next);

        WidgetStore.Task task = w == null ? null : w.current();
        if (task == null) {
            v.setTextViewText(R.id.w_task, ctx.getString(R.string.app_name));
            v.setTextViewText(R.id.w_next, ctx.getString(R.string.widget_empty));
            v.setViewVisibility(R.id.w_progress, View.GONE);
            v.setOnClickPendingIntent(R.id.w_root, MainActivity.linkIntent(ctx, "unstuck://add"));
        } else {
            v.setTextViewText(R.id.w_task, task.title);
            int none = task.total == 0 ? R.string.widget_break : task.hasMore() ? R.string.widget_more : R.string.widget_all_done;
            v.setTextViewText(R.id.w_next, task.next != null ? task.next : ctx.getString(none));
            if (task.next != null) {
                v.setContentDescription(R.id.w_tick, ctx.getString(R.string.widget_tick, task.next));
                v.setOnClickPendingIntent(R.id.w_tick, QuietActionReceiver.tickIntent(ctx, 0, task));
            }
            if (task.total > 0) {
                v.setViewVisibility(R.id.w_progress, View.VISIBLE);
                v.setTextViewText(R.id.w_progress, ctx.getString(R.string.widget_stones, task.done, task.total));
            } else {
                v.setViewVisibility(R.id.w_progress, View.GONE);
            }
            v.setOnClickPendingIntent(R.id.w_root, MainActivity.linkIntent(ctx, MainActivity.taskLink(task.id)));
        }

        v.setViewVisibility(R.id.w_tick, task != null && task.next != null ? View.VISIBLE : View.GONE);

        drawTimer(ctx, v, w == null ? null : w.timer, R.id.w_timer, R.id.w_timer_text);
        for (int id : ids) mgr.updateAppWidget(id, v);
    }

    /** The timer on either widget: a live countdown while it runs, words when it's paused or over. */
    static void drawTimer(Context ctx, RemoteViews v, @Nullable WidgetStore.Timer t, int countdown, int words) {
        long nowMs = System.currentTimeMillis();
        boolean running = t != null && t.runningAt(nowMs);
        v.setViewVisibility(countdown, running ? View.VISIBLE : View.GONE);
        v.setViewVisibility(words, t != null && !running ? View.VISIBLE : View.GONE);
        long base = SystemClock.elapsedRealtime() + (running ? t.endsAt - nowMs : 0);
        v.setChronometer(countdown, base, null, running);
        if (running) {
            v.setChronometerCountDown(countdown, true);
            v.setOnClickPendingIntent(countdown, MainActivity.linkIntent(ctx, "unstuck://timer"));
            scheduleRedraw(ctx, t.endsAt);
        } else if (t != null) {
            boolean paused = "paused".equals(t.state);
            v.setTextViewText(words, paused ? ctx.getString(R.string.widget_paused, TimerNotice.clock(t.left)) : ctx.getString(R.string.widget_times_up));
        }
    }

    /** Redraw every widget around the moment the timer ends, so none counts below zero. Inexact on purpose: no alarm permission needed. */
    private static void scheduleRedraw(Context ctx, long atMs) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        if (am == null) return;
        Intent i = new Intent(ctx, UnstuckWidgetProvider.class).setAction(ACTION_REDRAW_ALL);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.setWindow(AlarmManager.RTC, atMs, 30_000L, pi);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (ACTION_REDRAW_ALL.equals(intent.getAction())) {
            refreshAll(ctx);
            return;
        }
        super.onReceive(ctx, intent);
    }
}
