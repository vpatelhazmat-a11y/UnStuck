package app.unstuck.tasks;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

/** The "Now" Home Screen widget: up to three tasks from the Now pile, each opening its task. */
public class NowListWidgetProvider extends AppWidgetProvider {

    private static final int[] ROWS = { R.id.n_row1, R.id.n_row2, R.id.n_row3 };
    private static final int[] TITLES = { R.id.n_title1, R.id.n_title2, R.id.n_title3 };
    private static final int[] NEXTS = { R.id.n_next1, R.id.n_next2, R.id.n_next3 };
    private static final int[] COUNTS = { R.id.n_count1, R.id.n_count2, R.id.n_count3 };
    private static final int[] TICKS = { R.id.n_tick1, R.id.n_tick2, R.id.n_tick3 };

    static void refresh(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, NowListWidgetProvider.class));
        if (ids.length > 0) draw(ctx, mgr, ids);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        draw(ctx, mgr, ids);
    }

    private static void draw(Context ctx, AppWidgetManager mgr, int[] ids) {
        WidgetStore w = WidgetStore.load(ctx);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_now);
        v.setOnClickPendingIntent(R.id.n_root, MainActivity.linkIntent(ctx, "unstuck://add"));

        int count = w == null ? 0 : w.nowCount;
        if (count > 0) {
            v.setViewVisibility(R.id.n_badge, View.VISIBLE);
            v.setTextViewText(R.id.n_badge, String.valueOf(count));
        } else {
            v.setViewVisibility(R.id.n_badge, View.GONE);
        }

        int shown = w == null ? 0 : Math.min(3, w.now.size());
        for (int i = 0; i < ROWS.length; i++) {
            if (i >= shown) {
                v.setViewVisibility(ROWS[i], View.GONE);
                continue;
            }
            WidgetStore.Task t = w.now.get(i);
            v.setViewVisibility(ROWS[i], View.VISIBLE);
            v.setTextViewText(TITLES[i], t.title);
            if (t.next != null) {
                v.setViewVisibility(NEXTS[i], View.VISIBLE);
                v.setTextViewText(NEXTS[i], t.next);
                v.setViewVisibility(TICKS[i], View.VISIBLE);
                v.setContentDescription(TICKS[i], ctx.getString(R.string.widget_tick, t.next));
                v.setOnClickPendingIntent(TICKS[i], QuietActionReceiver.tickIntent(ctx, 1 + i, t));
            } else {
                v.setViewVisibility(NEXTS[i], View.GONE);
                v.setViewVisibility(TICKS[i], View.GONE);
            }
            v.setTextViewText(COUNTS[i], t.total > 0 ? t.done + "/" + t.total : "");
            v.setContentDescription(ROWS[i], t.total > 0 ? ctx.getString(R.string.widget_row_desc, t.title, t.done, t.total) : t.title);
            v.setOnClickPendingIntent(ROWS[i], MainActivity.linkIntent(ctx, MainActivity.taskLink(t.id)));
        }
        v.setViewVisibility(R.id.n_empty, shown == 0 ? View.VISIBLE : View.GONE);

        UnstuckWidgetProvider.drawTimer(ctx, v, w == null ? null : w.timer, R.id.n_timer, R.id.n_timer_text);

        for (int id : ids) mgr.updateAppWidget(id, v);
    }
}
