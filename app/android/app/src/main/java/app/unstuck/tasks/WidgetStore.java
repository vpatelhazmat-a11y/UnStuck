package app.unstuck.tasks;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.Nullable;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** The widget snapshot the app writes. Mirrors `WidgetData` in app/src/native.ts. */
final class WidgetStore {

    private static final String PREFS = "unstuck_widget";
    private static final String KEY = "json";

    static final class Task {
        final String id;
        final String title;
        @Nullable final String next;
        final int done;
        final int total;

        Task(JSONObject o) {
            id = o.optString("id", "");
            title = o.optString("title", "");
            next = o.isNull("next") ? null : o.optString("next", null);
            done = o.optInt("done", 0);
            total = o.optInt("total", 0);
        }
    }

    static final class Timer {
        final String state;
        final long endsAt;
        final int left;

        Timer(JSONObject o) {
            state = o.optString("state", "running");
            endsAt = o.optLong("endsAt", 0L);
            left = o.optInt("left", 0);
        }

        boolean runningAt(long nowMs) {
            return "running".equals(state) && endsAt > nowMs;
        }
    }

    @Nullable Task focus;
    final List<Task> now = new ArrayList<>();
    int nowCount;
    @Nullable Timer timer;

    private WidgetStore() {}

    static void save(Context ctx, String json) {
        prefs(ctx).edit().putString(KEY, json).apply();
    }

    /** The latest snapshot, or null when the app hasn't written one or it can't be read. */
    @Nullable
    static WidgetStore load(Context ctx) {
        String json = prefs(ctx).getString(KEY, null);
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            if (o.optInt("v", 0) != 1) return null;
            WidgetStore w = new WidgetStore();
            JSONObject f = o.optJSONObject("focus");
            if (f != null) w.focus = new Task(f);
            JSONArray list = o.optJSONArray("now");
            if (list != null) for (int i = 0; i < list.length() && i < 3; i++) {
                JSONObject t = list.optJSONObject(i);
                if (t != null) w.now.add(new Task(t));
            }
            w.nowCount = o.optInt("nowCount", w.now.size());
            JSONObject t = o.optJSONObject("timer");
            if (t != null) w.timer = new Timer(t);
            return w;
        } catch (Exception e) {
            return null;
        }
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
