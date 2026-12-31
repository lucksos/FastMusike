package app.musike.android;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MusikePlaybackPlugin.class);
        registerPlugin(MusikeDevicePlugin.class);
        registerPlugin(MusikeUpdaterPlugin.class);
        registerPlugin(MusikeFilesPlugin.class);
        registerPlugin(MusikeGooglePlugin.class);
        registerPlugin(MusikeAudioPlugin.class);
        registerPlugin(MusikeIdentifyPlugin.class);
        registerPlugin(MusikeWebUpdatePlugin.class);
        registerPlugin(MusikePoTokenPlugin.class);
        registerPlugin(MusikePartyPlugin.class);
        // Quick updates: which web files this start serves (a downloaded build, or the APK's own).
        MusikeWebUpdatePlugin.beforeStart(this);
        super.onCreate(savedInstanceState);
        MusikeWebUpdatePlugin.afterStart(getBridge());
        // Draw behind the status and navigation bars on every Android version; the page pads itself
        // (env(safe-area-inset-*)) and the SystemBars plugin keeps the icons readable for the theme.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));
        // Songs kept for offline listening are served to the player with byte ranges (see OfflineWebViewClient).
        getBridge().setWebViewClient(new OfflineWebViewClient(getBridge()));
        // The music now plays natively, so the page is silent: keep the WebView's process as important as the app
        // (which runs a foreground service while music plays) instead of letting Android freeze or kill it in the
        // background. It is what picks the next song when the queue changes, and answers the notification buttons.
        if (Build.VERSION.SDK_INT >= 26) {
            getBridge().getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        MusikeWebUpdatePlugin.resumed();
    }

    @Override
    public void onPause() {
        MusikeWebUpdatePlugin.paused();
        super.onPause();
    }
}
