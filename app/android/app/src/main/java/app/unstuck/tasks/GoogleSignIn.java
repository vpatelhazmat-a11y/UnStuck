package app.unstuck.tasks;

import android.app.Activity;
import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

/** One optional sign-in with Google, through Credential Manager. Answers the plugin call with an ID token. */
final class GoogleSignIn implements CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {

    private final PluginCall call;

    private GoogleSignIn(PluginCall call) {
        this.call = call;
    }

    /** `nonce` is our server's own, for one use. It goes into the ID token as it is. */
    static void start(Activity activity, String clientId, String nonce, PluginCall call) {
        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build();
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
        CredentialManager.create(activity).getCredentialAsync(
            activity,
            request,
            new CancellationSignal(),
            ContextCompat.getMainExecutor(activity),
            new GoogleSignIn(call)
        );
    }

    @Override
    public void onResult(GetCredentialResponse result) {
        Credential credential = result.getCredential();
        if (!(credential instanceof CustomCredential) || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
            call.reject("Sign-in failed", "failed");
            return;
        }
        try {
            JSObject out = new JSObject();
            out.put("idToken", GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken());
            call.resolve(out);
        } catch (Exception e) {
            // Google's library throws a checked exception that Java can't see, so this has to be wide.
            call.reject("Sign-in failed", "failed");
        }
    }

    @Override
    public void onError(GetCredentialException e) {
        if (e instanceof GetCredentialCancellationException) call.reject("Sign-in canceled", "canceled");
        else call.reject("Sign-in failed", "failed");
    }
}
