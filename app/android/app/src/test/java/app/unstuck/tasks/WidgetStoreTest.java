package app.unstuck.tasks;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

/** Ticking a step on a widget. The iPhone has the same checks in app/ios/checks/main.swift. */
public class WidgetStoreTest {

    private static final String TAXES =
        "{\"id\":\"a\",\"title\":\"Taxes\",\"next\":\"one\",\"done\":2,\"total\":6,\"rest\":[\"two\",\"three\"]}";
    private static final String BINS = "{\"id\":\"b\",\"title\":\"Bins\",\"next\":null,\"done\":0,\"total\":0,\"rest\":[]}";
    private static final String SNAPSHOT =
        "{\"v\":1,\"updated\":5,\"focus\":" + TAXES + ",\"now\":[" + TAXES + "," + BINS + "],\"nowCount\":2,\"timer\":null}";

    @Test
    public void movesOnToTheNextStepEverywhere() throws JSONException {
        JSONObject after = new JSONObject(WidgetStore.ticked(SNAPSHOT, "a", "one"));
        JSONObject focus = after.getJSONObject("focus");
        assertEquals("two", focus.getString("next"));
        assertEquals(3, focus.getInt("done"));
        assertEquals("[\"three\"]", focus.getJSONArray("rest").toString());
        assertEquals("two", after.getJSONArray("now").getJSONObject(0).getString("next"));
        assertEquals("Bins", after.getJSONArray("now").getJSONObject(1).getString("title"));
    }

    @Test
    public void refusesAStepThatIsNotNextSoADoubleTapCountsOnce() {
        assertNull(WidgetStore.ticked(SNAPSHOT, "a", "two"));
        assertNull(WidgetStore.ticked(WidgetStore.ticked(SNAPSHOT, "a", "one"), "a", "one"));
        assertNull(WidgetStore.ticked(SNAPSHOT, "zzz", "one"));
        assertNull(WidgetStore.ticked(null, "a", "one"));
        assertNull(WidgetStore.ticked("not json", "a", "one"));
    }

    @Test
    public void knowsThatStepsAreLeftWhenTheirNamesRunOut() throws JSONException {
        String after = SNAPSHOT;
        for (String step : new String[] { "one", "two", "three" }) after = WidgetStore.ticked(after, "a", step);
        WidgetStore.Task task = new WidgetStore.Task(new JSONObject(after).getJSONObject("focus"));
        assertNull(task.next);
        assertEquals(true, task.hasMore());
    }

    @Test
    public void writesTheTimeLeft() {
        assertEquals("4:05", TimerNotice.clock(245));
        assertEquals("0:00", TimerNotice.clock(-3));
    }
}
