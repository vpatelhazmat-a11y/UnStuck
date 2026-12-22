package app.unstuck.tasks;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.CancellationSignal;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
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
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.Executors;

/**
 * The app's own small native plugin (JS name "UnstuckNative", see app/src/native.ts).
 *
 * <p>setWidgetData stores the widget snapshot and refreshes the Home Screen widgets.
 * showTimer and hideTimer drive the ongoing "five minutes" notification, Android's
 * equivalent of the iPhone Lock Screen timer.
 *
 * <p>signInWithGoogle is the optional sign-in (Credential Manager). The synced-secret
 * methods keep the backup's recovery code in Block Store, backed up to the person's
 * Google account, so a new phone can open the backup. Our server never sees it.
 */
@CapacitorPlugin(name = "UnstuckNative")
public class UnstuckNativePlugin extends Plugin {

    static final String CHANNEL = "timer_ongoing";
    static final int TIMER_ID = 4242;
    /** A snapshot is a few hundred bytes; refuse anything absurd. */
    static final int MAX_JSON = 16 * 1024;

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
        NowListWidgetProvider.refreshAll(ctx);
        call.resolve();
    }

    @PluginMethod
    public void showTimer(PluginCall call) {
        Context ctx = getContext();
        if (!canNotify(ctx)) {
            // No permission: the in-app timer and the scheduled "time's up" alert still work.
            call.resolve();
            return;
        }
        long endsAt = call.getLong("endsAt", 0L);
        boolean paused = Boolean.TRUE.equals(call.getBoolean("paused", false));
        int leftSec = call.getInt("leftSec", 0);
        String title = clip(call.getString("title", "Five minutes"), 120);
        String text = clip(call.getString("text", ""), 200);
        long nowMs = System.currentTimeMillis();
        if (!paused && endsAt <= nowMs) {
            hide(ctx);
            call.resolve();
            return;
        }

        ensureChannel(ctx);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_unstuck)
            .setColor(0xFF2F45FF)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(!paused)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openIntent(ctx, "unstuck://timer"));
        if (paused) {
            b.setUsesChronometer(false).setShowWhen(false).setSubText(clock(leftSec) + " left");
        } else {
            b.setUsesChronometer(true)
                .setChronometerCountDown(true)
                .setWhen(endsAt)
                // Disappears by itself when time is up; the scheduled alert takes over from there.
                .setTimeoutAfter(endsAt - nowMs);
        }
        try {
            NotificationManagerCompat.from(ctx).notify(TIMER_ID, b.build());
        } catch (SecurityException ignored) {
            // Permission withdrawn between the check and the call.
        }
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
            send.setClipData(android.content.ClipData.newRawUri(null, uri));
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

    /** iPhone only: Android has no quiet ("provisional") notification permission. */
    @PluginMethod
    public void quietNotifications(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ok", false);
        call.resolve(r);
    }

    @PluginMethod
    public void notificationStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("status", canNotify(getContext()) ? "full" : "prompt");
        call.resolve(r);
    }

    @PluginMethod
    public void hideTimer(PluginCall call) {
        hide(getContext());
        call.resolve();
    }

    private static void hide(Context ctx) {
        NotificationManagerCompat.from(ctx).cancel(TIMER_ID);
    }

    static boolean canNotify(Context ctx) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    private static void ensureChannel(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Timer in progress", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("Shows the five-minute timer while it runs.");
        ch.setShowBadge(false);
        ch.setSound(null, null);
        ch.enableVibration(false);
        nm.createNotificationChannel(ch);
    }

    static PendingIntent openIntent(Context ctx, String url) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url), ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, url.hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String clock(int seconds) {
        int s = Math.max(0, seconds);
        return String.format(Locale.US, "%d:%02d", s / 60, s % 60);
    }

    static String clip(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }

    /* ---------------- optional Sign in with Google ---------------- */

    @PluginMethod
    public void signInWithGoogle(PluginCall call) {
        String nonce = call.getString("nonce");
        String clientId = call.getString("clientId");
        if (nonce == null || nonce.isEmpty() || nonce.length() > 200 || clientId == null || clientId.isEmpty()) {
            call.reject("Missing nonce or client id");
            return;
        }
        // The Google button flow. Our server's one-time nonce goes into the ID token as is.
        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build();
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
        CredentialManager manager = CredentialManager.create(getContext());
        manager.getCredentialAsync(
            getActivity(),
            request,
            new CancellationSignal(),
            Executors.newSingleThreadExecutor(),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse result) {
                    Credential credential = result.getCredential();
                    if (credential instanceof CustomCredential
                        && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                        try {
                            GoogleIdTokenCredential google = GoogleIdTokenCredential.createFrom(credential.getData());
                            JSObject out = new JSObject();
                            out.put("idToken", google.getIdToken());
                            call.resolve(out);
                        } catch (Exception e) {
                            call.reject("Sign-in failed", "failed");
                        }
                    } else {
                        call.reject("Sign-in failed", "failed");
                    }
                }

                @Override
                public void onError(GetCredentialException e) {
                    if (e instanceof GetCredentialCancellationException) call.reject("Sign-in canceled", "canceled");
                    else call.reject("Sign-in failed", "failed");
                }
            }
        );
    }

    /** Sign in with Apple is offered on iPhone only. */
    @PluginMethod
    public void signInWithApple(PluginCall call) {
        call.unavailable("Sign in with Apple is not offered on Android.");
    }

    /* ---------------- recovery code in Block Store ---------------- */

    static final String BLOCK_KEY = "app.unstuck.tasks.backup-recovery-code";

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
