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
import java.io.BufferedReader;
import java.io.FileReader;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * What kind of device the app runs on (web/src/native/android.ts): the same APK serves phones and Android TV,
 * fast and slow. "lowEnd" turns on the light mode by default (Settings > Performance > Automatic).
 * Weak means little RAM, an old Android, or a processor made only of "little" efficiency cores (Cortex-A53/A55…,
 * like the Helio G35 or Unisoc T610): those phones often have 4 GB or more and still struggle.
 */
@CapacitorPlugin(name = "MusikeDevice")
public class MusikeDevicePlugin extends Plugin {

    /** Up to 3 GB of RAM (Android reports a little less than the label on the box), or Android itself says so. */
    private static final long LOW_END_RAM = 3_300L * 1024 * 1024;

    /** ARM "CPU part" ids of efficiency cores: A5, A7, A53, A35, A55, A510, A520. */
    private static final Set<String> LITTLE_CORES = new HashSet<>(
        Arrays.asList("0xc05", "0xc07", "0xd03", "0xd04", "0xd05", "0xd46", "0xd80")
    );

    /** True when every core listed in /proc/cpuinfo is an efficiency core (no performance cores at all). */
    private static boolean onlyLittleCores() {
        Set<String> parts = new HashSet<>();
        try (BufferedReader reader = new BufferedReader(new FileReader("/proc/cpuinfo"))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (!line.startsWith("CPU part")) continue;
                int colon = line.indexOf(':');
                if (colon > 0) parts.add(line.substring(colon + 1).trim().toLowerCase());
            }
        } catch (Exception e) {
            return false;
        }
        return !parts.isEmpty() && LITTLE_CORES.containsAll(parts);
    }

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
        boolean littleOnly = onlyLittleCores();
        boolean lowEnd = lowRam || (ram > 0 && ram <= LOW_END_RAM) || cores <= 4 || Build.VERSION.SDK_INT < 26 || littleOnly;

        JSObject result = new JSObject();
        result.put("tv", tv);
        result.put("lowEnd", lowEnd);
        result.put("ramMb", ram / (1024 * 1024));
        result.put("cores", cores);
        result.put("sdk", Build.VERSION.SDK_INT);
        result.put("littleCoresOnly", littleOnly);
        // How other phones name this one ("Realme RMX3201") when offering to continue what played here.
        String maker = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.trim();
        String model = Build.MODEL == null ? "" : Build.MODEL.trim();
        if (!maker.isEmpty() && model.toLowerCase().startsWith(maker.toLowerCase())) maker = "";
        if (!maker.isEmpty()) maker = Character.toUpperCase(maker.charAt(0)) + maker.substring(1);
        result.put("model", (maker + " " + model).trim());
        call.resolve(result);
    }
}
