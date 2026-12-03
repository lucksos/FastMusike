package app.musike.android;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;

/**
 * Identify song from inside the app (web/src/native/identify.ts): starts and cancels the listening service, reports
 * its progress, hands over the songs found from the Quick Settings card or notifications, and the "Play" / "Save to
 * playlist" taps that opened the app.
 */
@CapacitorPlugin(name = "MusikeIdentify", permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) })
public class MusikeIdentifyPlugin extends Plugin {

    static final String EXTRA_ACTION = "musike.identify.action";
    static final String EXTRA_TITLE = "musike.identify.title";
    static final String EXTRA_ARTIST = "musike.identify.artist";

    /** The app's own listening screen is open (it shows the result itself, so no notification). */
    private volatile boolean session;
    private volatile boolean visible = true;

    private final IdentifyService.Listener listener = (state, match) -> {
        JSObject data = new JSObject();
        data.put("state", state);
        if (match != null) {
            try {
                data.put("match", new JSObject(match.toJson(System.currentTimeMillis()).toString()));
            } catch (Exception ignored) {}
        }
        notifyListeners("state", data);
        boolean shown = session && visible;
        if (!"listening".equals(state) && !"trying".equals(state)) session = false;
        return shown;
    };

    @Override
    public void load() {
        IdentifyService.listeners.add(listener);
        Intent first = getActivity().getIntent();
        if (first != null) forward(first);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        forward(intent);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        visible = true;
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        visible = false;
    }

    @Override
    protected void handleOnDestroy() {
        IdentifyService.listeners.remove(listener);
        super.handleOnDestroy();
    }

    /** "Play" / "Save to playlist" / "open" from the card or a notification, kept until the app listens. */
    private void forward(Intent intent) {
        String action = intent.getStringExtra(EXTRA_ACTION);
        if (action == null) return;
        JSObject data = new JSObject();
        data.put("action", action);
        data.put("title", intent.getStringExtra(EXTRA_TITLE));
        data.put("artist", intent.getStringExtra(EXTRA_ARTIST));
        notifyListeners("action", data, true);
        intent.removeExtra(EXTRA_ACTION);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "onMicrophone");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void onMicrophone(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) begin(call);
        else call.reject("Microphone permission denied", "permission");
    }

    private void begin(PluginCall call) {
        session = true;
        Intent intent = new Intent(getContext(), IdentifyService.class).setAction(IdentifyService.ACTION_START);
        try {
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(intent);
            else getContext().startService(intent);
            call.resolve();
        } catch (RuntimeException e) {
            session = false;
            call.reject("Could not start listening", "failed", e);
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        session = false;
        if (IdentifyService.running) {
            getContext().startService(new Intent(getContext(), IdentifyService.class).setAction(IdentifyService.ACTION_CANCEL));
        }
        call.resolve();
    }

    /** Songs found while the app wasn't listening (from the Quick Settings card); each is returned once. */
    @PluginMethod
    public void pending(PluginCall call) {
        JSONArray list = IdentifyService.drain(getContext());
        JSObject out = new JSObject();
        try {
            out.put("matches", new JSArray(list.toString()));
        } catch (Exception e) {
            out.put("matches", new JSArray());
        }
        call.resolve(out);
    }

}
