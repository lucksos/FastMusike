package app.musike.android;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Party mode with the screen off (web/src/stores/party.ts). Guests' requests arrive in the app's page, so for as long
 * as the party lasts: the page keeps running (MusikeWebView), the service stays in the foreground with the processor
 * awake, even paused (PlaybackService), and Android is asked to leave the app out of its battery saving.
 */
@CapacitorPlugin(name = "MusikeParty")
public class MusikePartyPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void stay(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            apply(on);
            call.resolve();
        });
    }

    private void apply(boolean on) {
        PlaybackService.party = on;
        if (getBridge().getWebView() instanceof MusikeWebView) ((MusikeWebView) getBridge().getWebView()).setStayAwake(on);
        PlaybackService.refresh(getContext());
    }

    @PluginMethod
    public void unrestricted(PluginCall call) {
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject out = new JSObject();
        out.put("value", power == null || power.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(out);
    }

    // Google Play restricts this question to some kinds of app; FastMusike isn't on the Play Store.
    @SuppressLint("BatteryLife")
    @PluginMethod
    public void askUnrestricted(PluginCall call) {
        try {
            open(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri()));
        } catch (RuntimeException e) {
            // Some phones don't have the direct question: the list of apps, then.
            try {
                open(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (RuntimeException e2) {
                call.reject("Not available on this phone");
                return;
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri()));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Not available on this phone");
        }
    }

    private Uri packageUri() {
        return Uri.fromParts("package", getContext().getPackageName(), null);
    }

    private void open(Intent intent) {
        getContext().startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @Override
    protected void handleOnDestroy() {
        // The page is gone, and with it whoever answers the guests. Opening the app again resumes the party.
        PlaybackService.party = false;
    }
}
