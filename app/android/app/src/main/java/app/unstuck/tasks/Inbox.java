package app.unstuck.tasks;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Notes for the app about things done outside it: a step ticked on a widget, a
 * notification button, text shared from another app. The app reads and empties
 * the queue when it next runs (app/src/inbox.ts). Same shape as Inbox.swift.
 */
final class Inbox {

    private static final String PREFS = "unstuck_inbox";
    private static final String KEY = "ops";
    private static final int MAX_NOTES = 50;
    private static final int MAX_TEXT = 4000;

    private Inbox() {}

    static synchronized void add(Context ctx, JSONObject note) {
        SharedPreferences p = prefs(ctx);
        JSONArray all = read(p);
        if (all.length() >= MAX_NOTES) return;
        try {
            note.put("at", System.currentTimeMillis());
        } catch (JSONException e) {
            return;
        }
        all.put(note);
        // commit, not apply: a receiver's process can be gone a moment later.
        p.edit().putString(KEY, all.toString()).commit();
        UnstuckNativePlugin.inboxChanged();
    }

    /** Every note, oldest first. Reading empties the queue. */
    static synchronized JSONArray take(Context ctx) {
        SharedPreferences p = prefs(ctx);
        JSONArray all = read(p);
        if (all.length() > 0) p.edit().remove(KEY).commit();
        return all;
    }

    static void tick(Context ctx, String task, String step) {
        if (task == null || task.isEmpty() || step == null || step.isEmpty()) return;
        add(ctx, note("tick", "task", task, "step", step));
        if (WidgetStore.tick(ctx, task, step)) {
            UnstuckWidgetProvider.refreshAll(ctx);
            NowListWidgetProvider.refreshAll(ctx);
        }
    }

    /** Text from another app's share sheet, for the notepad. */
    static void draft(Context ctx, String text) {
        String t = text == null ? "" : text.trim();
        if (t.isEmpty()) return;
        add(ctx, note("draft", "text", t.length() > MAX_TEXT ? t.substring(0, MAX_TEXT) : t));
    }

    static JSONObject note(String op, Object... pairs) {
        JSONObject o = new JSONObject();
        try {
            o.put("op", op);
            for (int i = 0; i + 1 < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException ignored) {
            // Only thrown for a null key or a non-finite number; neither happens here.
        }
        return o;
    }

    private static JSONArray read(SharedPreferences p) {
        try {
            return new JSONArray(p.getString(KEY, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
