package app.musike.android;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/**
 * Google sign-in for the Drive backup (web/src/native/drive.ts). Asks only for the Drive "app data" scope: a hidden
 * folder in the user's Drive that only FastMusike can read or write, invisible in the Drive app and on the web.
 * Returns a short-lived access token; the Drive calls themselves are made from the app.
 *
 * Needs an "Android" OAuth client in the Google Cloud project with this app's package name and signing certificate.
 */
@CapacitorPlugin(name = "MusikeGoogle")
public class MusikeGooglePlugin extends Plugin {

    private static final String DRIVE_APPDATA = "https://www.googleapis.com/auth/drive.appdata";

    private ActivityResultLauncher<IntentSenderRequest> consent;
    private PluginCall waiting;

    @Override
    public void load() {
        // Registered while the activity is being created, as Android requires.
        consent = getActivity().registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), result -> {
            PluginCall call = waiting;
            waiting = null;
            if (call == null) return;
            try {
                AuthorizationResult auth = Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(result.getData());
                resolve(call, auth);
            } catch (ApiException e) {
                call.reject("Google sign-in was cancelled or failed (" + e.getStatusCode() + ")", "cancelled", e);
            } catch (Exception e) {
                call.reject("Google sign-in was cancelled", "cancelled", e);
            }
        });
    }

    /** An access token for Drive app data. `interactive: false` never shows anything (rejects with "consent"). */
    @PluginMethod
    public void authorize(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(DRIVE_APPDATA)))
            .build();
        Identity.getAuthorizationClient(getActivity())
            .authorize(request)
            .addOnSuccessListener(result -> {
                if (!result.hasResolution()) {
                    resolve(call, result);
                    return;
                }
                if (!interactive || result.getPendingIntent() == null) {
                    call.reject("Google account not connected", "consent");
                    return;
                }
                if (waiting != null) waiting.reject("Replaced by a new sign-in", "cancelled");
                waiting = call;
                consent.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
            })
            .addOnFailureListener(e -> call.reject(e.getMessage() != null ? e.getMessage() : "Google sign-in failed", "failed", e));
    }

    private static void resolve(PluginCall call, AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null) {
            call.reject("Google did not grant access to Drive", "denied");
            return;
        }
        JSObject out = new JSObject();
        out.put("token", token);
        call.resolve(out);
    }
}
