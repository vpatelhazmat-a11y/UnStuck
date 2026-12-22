package app.unstuck.tasks;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.Nullable;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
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

        /** Steps are left, but the snapshot ran out of their names. The app knows them. */
        boolean hasMore() {
            return next == null && done < total;
        }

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
        // commit, not apply: a widget button's process can be gone a moment later.
        prefs(ctx).edit().putString(KEY, json).commit();
    }

    @Nullable
    static String json(Context ctx) {
        return prefs(ctx).getString(KEY, null);
    }

    /** The latest snapshot, or null when the app hasn't written one or it can't be read. */
    @Nullable
    static WidgetStore load(Context ctx) {
        String json = json(ctx);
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
        } catch (JSONException e) {
            return null;
        }
    }

    /** The task to show when there's room for one. */
    @Nullable
    Task current() {
        if (focus != null) return focus;
        return now.isEmpty() ? null : now.get(0);
    }

    /** The snapshot with one step ticked wherever that task appears, or null when that step isn't the next one any more. */
    @Nullable
    static String ticked(@Nullable String json, String id, String step) {
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            boolean hit = move(o.optJSONObject("focus"), id, step);
            JSONArray list = o.optJSONArray("now");
            if (list != null) for (int i = 0; i < list.length(); i++) hit |= move(list.optJSONObject(i), id, step);
            return hit ? o.toString() : null;
        } catch (JSONException e) {
            return null;
        }
    }

    private static boolean move(@Nullable JSONObject t, String id, String step) throws JSONException {
        if (t == null || !t.optString("id").equals(id) || t.isNull("next") || !t.optString("next").equals(step)) return false;
        JSONArray rest = t.optJSONArray("rest");
        JSONArray left = new JSONArray();
        if (rest != null) for (int i = 1; i < rest.length(); i++) left.put(rest.optString(i));
        t.put("next", rest != null && rest.length() > 0 ? rest.optString(0) : JSONObject.NULL);
        t.put("rest", left);
        t.put("done", Math.min(t.optInt("done") + 1, t.optInt("total")));
        return true;
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
