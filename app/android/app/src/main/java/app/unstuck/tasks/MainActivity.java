package app.unstuck.tasks;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The app's own plugin is not an npm package, so `cap sync` can't find it: register it here.
        registerPlugin(UnstuckNativePlugin.class);
        // A restored activity still carries the old share; it was read the first time.
        setIntent(savedInstanceState == null ? readShare(getIntent()) : withoutShare(getIntent()));
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        Intent next = readShare(intent);
        setIntent(next);
        super.onNewIntent(next);
    }

    /** Opens the app at an unstuck:// link. */
    static PendingIntent linkIntent(Context ctx, String url) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url), ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, url.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String taskLink(String id) {
        return "unstuck://task/" + Uri.encode(id);
    }

    /** Text shared from another app goes through the inbox into the notepad. */
    private Intent readShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return intent;
        Inbox.draft(this, intent.getStringExtra(Intent.EXTRA_TEXT));
        return withoutShare(intent);
    }

    private Intent withoutShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return intent;
        return new Intent(Intent.ACTION_VIEW, Uri.parse("unstuck://add"), this, MainActivity.class);
    }
}
