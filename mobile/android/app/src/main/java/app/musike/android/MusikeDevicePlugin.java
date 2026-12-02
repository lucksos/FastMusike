package app.musike.android;

import android.app.ActivityManager;
import android.app.UiModeManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What kind of device the app runs on (web/src/native/android.ts): the same APK serves phones and Android TV,
 * fast and slow. "lowEnd" turns on the light mode by default (Settings > Performance > Automatic).
 */
@CapacitorPlugin(name = "MusikeDevice")
public class MusikeDevicePlugin extends Plugin {

    /** Up to 3 GB of RAM (Android reports a little less than the label on the box), or Android itself says so. */
    private static final long LOW_END_RAM = 3_300L * 1024 * 1024;

    @PluginMethod
    public void info(PluginCall call) {
        Context context = getContext();
        UiModeManager uiMode = (UiModeManager) context.getSystemService(Context.UI_MODE_SERVICE);
        boolean tv =
            (uiMode != null && uiMode.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) ||
            context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);

        ActivityManager activity = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        long ram = 0;
        boolean lowRam = false;
        if (activity != null) {
            ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
            activity.getMemoryInfo(memory);
            ram = memory.totalMem;
            lowRam = activity.isLowRamDevice();
        }
        int cores = Runtime.getRuntime().availableProcessors();
        boolean lowEnd = lowRam || (ram > 0 && ram <= LOW_END_RAM) || cores <= 4 || Build.VERSION.SDK_INT < 26;

        JSObject result = new JSObject();
        result.put("tv", tv);
        result.put("lowEnd", lowEnd);
        result.put("ramMb", ram / (1024 * 1024));
        result.put("cores", cores);
        result.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(result);
    }
}
