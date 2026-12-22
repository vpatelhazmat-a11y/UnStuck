package app.unstuck.tasks;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.blockstore.Blockstore;
import com.google.android.gms.auth.blockstore.BlockstoreClient;
import com.google.android.gms.auth.blockstore.DeleteBytesRequest;
import com.google.android.gms.auth.blockstore.RetrieveBytesRequest;
import com.google.android.gms.auth.blockstore.StoreBytesData;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

/**
 * The app's own small native plugin (JS name "UnstuckNative", see app/src/native.ts).
 *
 * <p>The work is done by the classes next to it. Only the backup's recovery code is
 * handled here: it's kept in Block Store, backed up to the person's Google account, so
 * a new phone can open the backup. Our server never sees it.
 */
@CapacitorPlugin(name = "UnstuckNative")
public class UnstuckNativePlugin extends Plugin {

    /** A snapshot is a few hundred bytes; refuse anything absurd. */
    private static final int MAX_JSON = 16 * 1024;

    /** The running plugin, if the app's web view is loaded. */
    private static WeakReference<UnstuckNativePlugin> live = new WeakReference<>(null);

    @Override
    public void load() {
        live = new WeakReference<>(this);
    }

    /** Tell a running app that something landed in the inbox. */
    static void inboxChanged() {
        UnstuckNativePlugin p = live.get();
        if (p != null) p.notifyListeners("inbox", new JSObject());
    }

    /** Notes from widgets, notification buttons and shares. Reading them empties the queue. */
    @PluginMethod
    public void takeInbox(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ops", Inbox.take(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void cancelSnooze(PluginCall call) {
        QuietActionReceiver.cancelSnooze(getContext());
        call.resolve();
    }

    @PluginMethod
    public void scrollStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("on", ScrollCheck.isOn(getContext()));
        r.put("allowed", ScrollCheck.allowed(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void setScroll(PluginCall call) {
        ScrollCheck.set(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve();
    }

    /** Android's own list of apps with usage access. There is no pop-up for this one. */
    @PluginMethod
    public void openUsageAccess(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(i);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No such settings screen");
        }
    }

    @PluginMethod
    public void setWidgetData(PluginCall call) {
        String json = call.getString("json");
        if (json == null || json.length() > MAX_JSON) {
            call.reject("Bad widget data");
            return;
        }
        Context ctx = getContext();
        WidgetStore.save(ctx, json);
        UnstuckWidgetProvider.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void showTimer(PluginCall call) {
        Context ctx = getContext();
        String title = clip(call.getString("title", "Five minutes"), 120);
        String text = clip(call.getString("text", ""), 200);
        if (Boolean.TRUE.equals(call.getBoolean("paused", false))) TimerNotice.showPaused(ctx, title, text, call.getInt("leftSec", 0));
        else TimerNotice.showRunning(ctx, title, text, call.getLong("endsAt", 0L));
        call.resolve();
    }

    @PluginMethod
    public void hideTimer(PluginCall call) {
        TimerNotice.hide(getContext());
        call.resolve();
    }

    /** Opens the share sheet with a picture the app drew. Nothing is uploaded by us. */
    @PluginMethod
    public void shareImage(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.length() > 8 * 1024 * 1024 || getActivity() == null) {
            call.reject("Bad image");
            return;
        }
        Context ctx = getContext();
        try {
            byte[] png = Base64.decode(data, Base64.DEFAULT);
            // One file, overwritten each time, in the only folder the FileProvider may share.
            File dir = new File(ctx.getCacheDir(), "share");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No share folder");
            File file = new File(dir, "lilypip-win.png");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(png);
            }
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType("image/png")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_TEXT, clip(call.getString("text", ""), 300))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(null, uri));
            getActivity().startActivity(Intent.createChooser(send, null));
            JSObject r = new JSObject();
            r.put("done", true);
            call.resolve(r);
        } catch (IOException | IllegalArgumentException | ActivityNotFoundException e) {
            call.reject("Couldn't share");
        }
    }

    /** Google Play's own rating box. Play decides whether it appears. */
    @PluginMethod
    public void requestReview(PluginCall call) {
        ReviewManager manager = ReviewManagerFactory.create(getContext());
        manager
            .requestReviewFlow()
            .addOnCompleteListener(task -> {
                boolean ok = task.isSuccessful() && getActivity() != null;
                if (ok) manager.launchReviewFlow(getActivity(), task.getResult());
                JSObject r = new JSObject();
                r.put("ok", ok);
                call.resolve(r);
            });
    }

    @PluginMethod
    public void notificationStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("status", Notices.allowed(getContext()) ? "full" : "prompt");
        call.resolve(r);
    }

    @PluginMethod
    public void signInWithGoogle(PluginCall call) {
        String nonce = call.getString("nonce", "");
        String clientId = call.getString("clientId", "");
        if (getActivity() == null || nonce.isEmpty() || nonce.length() > 200 || clientId.isEmpty()) {
            call.reject("Can't start sign-in");
            return;
        }
        GoogleSignIn.start(getActivity(), clientId, nonce, call);
    }

    /** At most `max` characters, never ending in half an emoji. */
    private static String clip(String s, int max) {
        if (s == null) return "";
        if (s.length() <= max) return s;
        int end = Character.isHighSurrogate(s.charAt(max - 2)) ? max - 2 : max - 1;
        return s.substring(0, end) + "…";
    }

    /* ---------------- recovery code in Block Store ---------------- */

    private static final String BLOCK_KEY = "app.unstuck.tasks.backup-recovery-code";

    private BlockstoreClient blockstore() {
        return Blockstore.getClient(getContext());
    }

    @PluginMethod
    public void getSyncedSecret(PluginCall call) {
        RetrieveBytesRequest request = new RetrieveBytesRequest.Builder().setKeys(Collections.singletonList(BLOCK_KEY)).build();
        blockstore()
            .retrieveBytes(request)
            .addOnSuccessListener(response -> {
                JSObject out = new JSObject();
                // The map's value type is nested in RetrieveBytesResponse; `var` keeps this independent of where it lives.
                var data = response.getBlockstoreDataMap().get(BLOCK_KEY);
                if (data != null) out.put("value", new String(data.getBytes(), StandardCharsets.UTF_8));
                call.resolve(out);
            })
            // No saved code (or Block Store isn't available): the app treats a missing value as "none".
            .addOnFailureListener(e -> call.resolve(new JSObject()));
    }

    @PluginMethod
    public void setSyncedSecret(PluginCall call) {
        String value = call.getString("value");
        if (value == null || value.isEmpty() || value.length() > 200) {
            call.reject("Bad value");
            return;
        }
        StoreBytesData data = new StoreBytesData.Builder()
            .setBytes(value.getBytes(StandardCharsets.UTF_8))
            .setKey(BLOCK_KEY)
            // End-to-end encrypted backup to the person's Google account, when their phone supports it.
            .setShouldBackupToCloud(true)
            .build();
        blockstore()
            .storeBytes(data)
            .addOnSuccessListener(n -> call.resolve())
            .addOnFailureListener(e -> call.reject("Couldn't save the code"));
    }

    @PluginMethod
    public void removeSyncedSecret(PluginCall call) {
        DeleteBytesRequest request = new DeleteBytesRequest.Builder().setKeys(Collections.singletonList(BLOCK_KEY)).build();
        blockstore()
            .deleteBytes(request)
            .addOnSuccessListener(ok -> call.resolve())
            .addOnFailureListener(e -> call.resolve());
    }
}
