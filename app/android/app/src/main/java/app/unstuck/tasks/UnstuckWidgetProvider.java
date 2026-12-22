package app.unstuck.tasks;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

/** The "Next step" Home Screen widget: the task in focus, its next step, and the timer. */
public class UnstuckWidgetProvider extends AppWidgetProvider {

    static final String ACTION_REDRAW_ALL = "app.unstuck.tasks.REDRAW_WIDGETS";

    /** Ask every placed widget to redraw from the latest snapshot. */
    static void refreshAll(Context ctx) {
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
        long nowMs = System.currentTimeMillis();
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_next);

        WidgetStore.Task task = w == null ? null : (w.focus != null ? w.focus : (w.now.isEmpty() ? null : w.now.get(0)));
        if (task == null) {
            v.setTextViewText(R.id.w_task, ctx.getString(R.string.app_name));
            v.setTextViewText(R.id.w_next, ctx.getString(R.string.widget_empty));
            v.setViewVisibility(R.id.w_progress, View.GONE);
            v.setOnClickPendingIntent(R.id.w_root, UnstuckNativePlugin.openIntent(ctx, "unstuck://add"));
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
            v.setOnClickPendingIntent(R.id.w_root, UnstuckNativePlugin.openIntent(ctx, "unstuck://task/" + Uri.encode(task.id)));
        }

        v.setViewVisibility(R.id.w_tick, task != null && task.next != null ? View.VISIBLE : View.GONE);

        WidgetStore.Timer t = w == null ? null : w.timer;
        if (t != null && t.runningAt(nowMs)) {
            v.setViewVisibility(R.id.w_timer, View.VISIBLE);
            v.setViewVisibility(R.id.w_timer_text, View.GONE);
            v.setChronometer(R.id.w_timer, SystemClock.elapsedRealtime() + (t.endsAt - nowMs), null, true);
            v.setChronometerCountDown(R.id.w_timer, true);
            v.setOnClickPendingIntent(R.id.w_timer, UnstuckNativePlugin.openIntent(ctx, "unstuck://timer"));
            scheduleRedraw(ctx, t.endsAt);
        } else {
            v.setChronometer(R.id.w_timer, SystemClock.elapsedRealtime(), null, false);
            v.setViewVisibility(R.id.w_timer, View.GONE);
            if (t != null) {
                String label = "paused".equals(t.state)
                    ? ctx.getString(R.string.widget_paused, UnstuckNativePlugin.clock(t.left))
                    : ctx.getString(R.string.widget_times_up);
                v.setTextViewText(R.id.w_timer_text, label);
                v.setViewVisibility(R.id.w_timer_text, View.VISIBLE);
            } else {
                v.setViewVisibility(R.id.w_timer_text, View.GONE);
            }
        }

        for (int id : ids) mgr.updateAppWidget(id, v);
    }

    /** Redraw every widget around the moment the timer ends, so none counts below zero. Inexact on purpose: no alarm permission needed. */
    static void scheduleRedraw(Context ctx, long atMs) {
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
            NowListWidgetProvider.refreshAll(ctx);
            return;
        }
        super.onReceive(ctx, intent);
    }
}
