package app.unstuck.tasks;

import static org.junit.Assert.assertEquals;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

public class ScrollCheckTest {

    private static final String FEED = "com.instagram.android";
    private static final String VIDEO = "com.google.android.youtube";
    private static final long M = ScrollCheck.MINUTE;

    private static ScrollCheck.Moment at(long minute, String app) {
        return new ScrollCheck.Moment(minute * M, app);
    }

    @Test
    public void measuresTheScrollThatIsStillGoing() {
        assertEquals(25 * M, ScrollCheck.scrollLength(Collections.singletonList(at(5, FEED)), 30 * M));
    }

    @Test
    public void isZeroOnceTheyLeft() {
        assertEquals(0, ScrollCheck.scrollLength(Arrays.asList(at(5, FEED), at(20, null)), 30 * M));
        assertEquals(0, ScrollCheck.scrollLength(Arrays.asList(at(5, FEED), at(20, "com.example.mail")), 30 * M));
        assertEquals(0, ScrollCheck.scrollLength(Collections.<ScrollCheck.Moment>emptyList(), 30 * M));
    }

    @Test
    public void countsHoppingBetweenFeedsAsOneScroll() {
        assertEquals(25 * M, ScrollCheck.scrollLength(Arrays.asList(at(5, FEED), at(12, null), at(13, VIDEO)), 30 * M));
    }

    @Test
    public void startsAgainAfterARealBreak() {
        assertEquals(10 * M, ScrollCheck.scrollLength(Arrays.asList(at(5, FEED), at(10, null), at(20, FEED)), 30 * M));
    }
}
