package app.musike.android;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;

/**
 * The app's web view (res/layout/capacitor_bridge_layout_main.xml). While a party is on, the page isn't told that it
 * left the screen: a hidden page gets its timers slowed down, whatever the phone's battery settings, and guests'
 * requests would wait until the app is opened. The rest of the time it behaves as usual.
 */
public class MusikeWebView extends CapacitorWebView {

    private boolean stayAwake;

    public MusikeWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    /** Main thread only. */
    void setStayAwake(boolean on) {
        if (on == stayAwake) return;
        stayAwake = on;
        // Turned on or off with the app already in the background: the page learns it now.
        onWindowVisibilityChanged(getWindowVisibility());
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        // (Also called while the parent class is being built, when stayAwake is still false.)
        super.onWindowVisibilityChanged(stayAwake ? View.VISIBLE : visibility);
    }
}
