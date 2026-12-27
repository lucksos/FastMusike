package app.musike.android;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.PublicKey;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Quick updates (web/src/native/webUpdate.ts): the app's screens and its YouTube code are web files, so a new release
 * can replace them without a new APK. Each release carries FastMusike-web-&lt;version&gt;.zip, signed in GitHub Actions
 * with the same key as the APK, and FastMusike-web.json, which says which build it is and the oldest native app it
 * works with (NATIVE_API).
 *
 * The zip is checked against this app's own signing certificate, unpacked into the app's files, and served from the
 * next time the app opens (Capacitor's server base path). If that version doesn't start (the page never says it's
 * fine, see confirm), the app goes back to the previous one on its own and never tries that build again. Installing
 * a new APK drops every downloaded version: the files inside the APK are newer.
 */
@CapacitorPlugin(name = "MusikeWebUpdate")
public class MusikeWebUpdatePlugin extends Plugin {

    /**
     * What the web files may expect from this app's native code. Raise it whenever native code changes in a way new
     * web code depends on (a new plugin method, a new command): older apps then get the full update instead.
     */
    public static final int NATIVE_API = 1;

    private static final String PREFS = "musike-web-update";
    /** Capacitor's own setting for where the page is served from (com.getcapacitor.plugin.WebView). */
    private static final String CAP_PREFS = "CapWebViewSettings";
    private static final String CAP_SERVER_PATH = "serverBasePath";
    private static final String FOLDER = "web";
    /** How long a new version has to say it started, while on screen, before the previous one comes back. */
    private static final long WATCHDOG_MS = 25_000;

    /** The build served right now (0 = the files inside the APK). Set before the page loads. */
    private static int running;
    /** Set while this run is the first try of a new build: confirm() keeps it, the watchdog or next start drops it. */
    private static int trying;
    private static Runnable watchdog;

    // ---- Before Capacitor starts (MainActivity.onCreate, before super.onCreate) ----

    /** Decides which files this start serves, undoing a build that didn't start last time. */
    public static void beforeStart(Activity activity) {
        SharedPreferences prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SharedPreferences cap = activity.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE);
        File root = new File(activity.getFilesDir(), FOLDER);
        int apk = apkBuild(activity);
        trying = 0;

        // A new APK: its own files are newer than anything downloaded (Capacitor clears its path too).
        if (prefs.getInt("apk", -1) != apk) {
            deleteTree(root);
            prefs.edit().clear().putInt("apk", apk).apply();
            cap.edit().putString(CAP_SERVER_PATH, "").apply();
            running = 0;
            return;
        }

        int good = prefs.getInt("good", 0);
        int trial = prefs.getInt("trial", 0);
        if (trial > 0) {
            if (prefs.getBoolean("trialStarted", false)) {
                // It was opened once and never said it was fine: back to the last good one.
                undo(activity, trial);
            } else {
                prefs.edit().putBoolean("trialStarted", true).apply();
                trying = trial;
            }
        }
        if (trying > 0 && !usable(root, trying)) {
            prefs.edit().remove("trial").remove("trialStarted").apply();
            trying = 0;
        }
        if (trying == 0 && good > 0 && !usable(root, good)) {
            prefs.edit().remove("good").apply();
            good = 0;
        }
        int serve = trying > 0 ? trying : good;
        cap.edit().putString(CAP_SERVER_PATH, serve > 0 ? new File(root, "b" + serve).getAbsolutePath() : "").apply();
        running = serve;
    }

    private static boolean usable(File root, int build) {
        return new File(new File(root, "b" + build), "index.html").isFile();
    }

    /** After Capacitor started: a new build gets a little while on screen to say it's fine. */
    public static void afterStart(Bridge bridge) {
        if (trying == 0) return;
        watchdog = () -> {
            if (trying == 0) return;
            Context context = bridge.getContext();
            int failed = trying;
            undo(context, failed);
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            int good = prefs.getInt("good", 0);
            File dir = new File(new File(context.getFilesDir(), FOLDER), "b" + good);
            if (good > 0 && new File(dir, "index.html").isFile()) {
                context.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit().putString(CAP_SERVER_PATH, dir.getAbsolutePath()).apply();
                running = good;
                bridge.setServerBasePath(dir.getAbsolutePath());
            } else {
                context.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit().putString(CAP_SERVER_PATH, "").apply();
                running = 0;
                bridge.setServerAssetPath("public");
            }
            watchdog = null;
        };
    }

    /** The timer only counts while the app is on screen (a start in the background, by the music, may be slow). */
    public static void paused() {
        if (watchdog != null) new Handler(Looper.getMainLooper()).removeCallbacks(watchdog);
    }

    public static void resumed() {
        if (watchdog == null || trying == 0) return;
        Handler main = new Handler(Looper.getMainLooper());
        main.removeCallbacks(watchdog);
        main.postDelayed(watchdog, WATCHDOG_MS);
    }

    private static void undo(Context context, int failed) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Set<String> bad = new HashSet<>(prefs.getStringSet("bad", new HashSet<>()));
        bad.add(String.valueOf(failed));
        prefs.edit().remove("trial").remove("trialStarted").putStringSet("bad", bad).putInt("undone", failed).apply();
        deleteTree(new File(new File(context.getFilesDir(), FOLDER), "b" + failed));
        trying = 0;
    }

    // ---- From the page ----

    /** Where things stand: shown in Settings > Updates, and used to decide whether a release is worth fetching. */
    @PluginMethod
    public void state(PluginCall call) {
        SharedPreferences prefs = prefs();
        JSObject out = new JSObject();
        out.put("nativeApi", NATIVE_API);
        out.put("apk", apkBuild(getContext()));
        out.put("running", running);
        out.put("trying", trying);
        out.put("ready", prefs.getInt("trial", 0) > 0 && trying == 0 ? prefs.getInt("trial", 0) : 0);
        int lastUndone = prefs.getInt("undone", 0);
        out.put("undone", lastUndone);
        JSArray bad = new JSArray();
        for (String b : prefs.getStringSet("bad", new HashSet<>())) bad.put(Integer.parseInt(b));
        out.put("bad", bad);
        call.resolve(out);
    }

    /** The page started and works: keep this build. Also clears the "went back" notice once the app showed it. */
    @PluginMethod
    public void confirm(PluginCall call) {
        SharedPreferences prefs = prefs();
        SharedPreferences.Editor edit = prefs.edit().remove("undone");
        if (trying > 0) {
            edit.putInt("good", trying).remove("trial").remove("trialStarted");
            trying = 0;
            if (watchdog != null) new Handler(Looper.getMainLooper()).removeCallbacks(watchdog);
            watchdog = null;
        }
        edit.apply();
        // Only the build in use is kept (and one waiting for the next start, if any).
        int keepWaiting = prefs.getInt("trial", 0);
        File[] dirs = new File(getContext().getFilesDir(), FOLDER).listFiles();
        if (dirs != null) {
            for (File d : dirs) {
                String name = d.getName();
                if (!name.equals("b" + running) && !name.equals("b" + keepWaiting)) deleteTree(d);
            }
        }
        call.resolve();
    }

    /** Reads FastMusike-web.json from the latest release (a few hundred bytes). */
    @PluginMethod
    public void manifest(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://github.com/")) {
            call.reject("Not a GitHub address");
            return;
        }
        new Thread(() -> {
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                download(url, out, 64 * 1024, false);
                call.resolve(new JSObject(out.toString("UTF-8")));
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not read the release" : e.getMessage(), e);
            }
        }).start();
    }

    /**
     * Downloads one build, checks its signature against this app's own certificate and that it is the build it says
     * it is, unpacks it and leaves it ready for the next start.
     */
    @PluginMethod
    public void fetch(PluginCall call) {
        String url = call.getString("url");
        int build = call.getInt("build", 0);
        String signature = call.getString("signature", "");
        if (url == null || !url.startsWith("https://github.com/") || build <= 0 || signature.isEmpty()) {
            call.reject("Incomplete release information");
            return;
        }
        new Thread(() -> {
            File root = new File(getContext().getFilesDir(), FOLDER);
            File zip = new File(getContext().getCacheDir(), "web-update.zip");
            File dir = new File(root, "b" + build);
            File temp = new File(root, "b" + build + ".part");
            try {
                if (!root.isDirectory() && !root.mkdirs()) throw new Exception("Could not create the folder");
                try (OutputStream out = new FileOutputStream(zip)) {
                    download(url, out, 64L * 1024 * 1024, true);
                }
                if (!verify(zip, Base64.decode(signature, Base64.DEFAULT))) throw new Exception("The signature doesn't match this app");
                deleteTree(temp);
                unzip(zip, temp);
                if (!new File(temp, "index.html").isFile()) throw new Exception("No index.html in the update");
                String stamped = read(new File(temp, "fastmusike-build.txt")).trim();
                if (!stamped.equals(String.valueOf(build))) throw new Exception("The update is not build " + build);
                deleteTree(dir);
                if (!temp.renameTo(dir)) throw new Exception("Could not save the update");
                // A build already waiting is replaced by this newer one.
                int waiting = prefs().getInt("trial", 0);
                if (waiting > 0 && waiting != build && waiting != running) deleteTree(new File(root, "b" + waiting));
                prefs().edit().putInt("trial", build).remove("trialStarted").apply();
                JSObject out = new JSObject();
                out.put("build", build);
                call.resolve(out);
            } catch (Exception e) {
                deleteTree(temp);
                call.reject(e.getMessage() == null ? "The update failed" : e.getMessage(), e);
            } finally {
                zip.delete();
            }
        }).start();
    }

    /**
     * Uses the waiting build now, by reloading the page (the app only offers it while nothing is playing). Same trial
     * as at a start: if the new page doesn't say it's fine in time, the previous one comes back.
     */
    @PluginMethod
    public void apply(PluginCall call) {
        int trial = prefs().getInt("trial", 0);
        File root = new File(getContext().getFilesDir(), FOLDER);
        if (trial == 0 || trying > 0 || !usable(root, trial)) {
            call.reject("No update waiting");
            return;
        }
        String path = new File(root, "b" + trial).getAbsolutePath();
        prefs().edit().putBoolean("trialStarted", true).apply();
        getContext().getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit().putString(CAP_SERVER_PATH, path).apply();
        trying = trial;
        running = trial;
        call.resolve();
        Bridge bridge = getBridge();
        new Handler(Looper.getMainLooper()).post(() -> {
            afterStart(bridge);
            resumed();
            bridge.setServerBasePath(path);
        });
    }

    /** Back to the files inside the APK, from the next start (Settings > Updates, if a quick update misbehaves). */
    @PluginMethod
    public void reset(PluginCall call) {
        prefs().edit().remove("good").remove("trial").remove("trialStarted").apply();
        getContext().getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit().putString(CAP_SERVER_PATH, "").apply();
        File[] dirs = new File(getContext().getFilesDir(), FOLDER).listFiles();
        if (dirs != null) for (File d : dirs) if (!d.getName().equals("b" + running)) deleteTree(d);
        call.resolve();
    }

    // ---- Helpers ----

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** "1.5.1-fast.38" → 38 (0 for local builds). */
    static int apkBuild(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            String name = info.versionName == null ? "" : info.versionName;
            int at = name.lastIndexOf("fast.");
            return at < 0 ? 0 : Integer.parseInt(name.substring(at + 5));
        } catch (Exception e) {
            return 0;
        }
    }

    private void download(String address, OutputStream out, long limit, boolean progress) throws Exception {
        HttpURLConnection connection = null;
        try {
            // GitHub answers release downloads with a redirect to its file storage (https to https, followed here).
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setInstanceFollowRedirects(true);
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(30_000);
            int status = connection.getResponseCode();
            if (status != 200) throw new Exception("HTTP " + status);
            long total = connection.getContentLengthLong();
            if (total > limit) throw new Exception("Too large");
            long received = 0;
            long lastReport = 0;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = connection.getInputStream()) {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    received += n;
                    if (received > limit) throw new Exception("Too large");
                    out.write(buffer, 0, n);
                    long now = System.currentTimeMillis();
                    if (progress && now - lastReport > 300) {
                        lastReport = now;
                        JSObject event = new JSObject();
                        event.put("received", received);
                        event.put("total", total);
                        notifyListeners("progress", event);
                    }
                }
            }
            if (total > 0 && received != total) throw new Exception("The download was interrupted");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Checks the zip against the certificate this APK was signed with (the release key, kept in GitHub). */
    @SuppressWarnings("deprecation")
    private boolean verify(File file, byte[] signature) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        String name = getContext().getPackageName();
        android.content.pm.Signature[] signers;
        if (Build.VERSION.SDK_INT >= 28) {
            PackageInfo info = pm.getPackageInfo(name, PackageManager.GET_SIGNING_CERTIFICATES);
            signers = info.signingInfo.getApkContentsSigners();
        } else {
            signers = pm.getPackageInfo(name, PackageManager.GET_SIGNATURES).signatures;
        }
        if (signers == null || signers.length == 0) return false;
        CertificateFactory factory = CertificateFactory.getInstance("X.509");
        for (android.content.pm.Signature signer : signers) {
            X509Certificate cert = (X509Certificate) factory.generateCertificate(new ByteArrayInputStream(signer.toByteArray()));
            PublicKey key = cert.getPublicKey();
            String algorithm = "EC".equals(key.getAlgorithm()) ? "SHA256withECDSA" : "SHA256withRSA";
            java.security.Signature check = java.security.Signature.getInstance(algorithm);
            check.initVerify(key);
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = new FileInputStream(file)) {
                int n;
                while ((n = in.read(buffer)) != -1) check.update(buffer, 0, n);
            }
            if (check.verify(signature)) return true;
        }
        return false;
    }

    private static void unzip(File zip, File into) throws Exception {
        String base = into.getCanonicalPath() + File.separator;
        byte[] buffer = new byte[64 * 1024];
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                File target = new File(into, entry.getName());
                // Nothing may land outside the folder ("../" in a name).
                if (!target.getCanonicalPath().startsWith(base)) throw new Exception("Bad file name in the update");
                if (entry.isDirectory()) {
                    if (!target.isDirectory() && !target.mkdirs()) throw new Exception("Could not unpack the update");
                    continue;
                }
                File parent = target.getParentFile();
                if (parent != null && !parent.isDirectory() && !parent.mkdirs()) throw new Exception("Could not unpack the update");
                try (OutputStream out = new FileOutputStream(target)) {
                    int n;
                    while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                }
            }
        }
    }

    private static String read(File file) {
        if (!file.isFile()) return "";
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[1024];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return "";
        }
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File c : children) deleteTree(c);
        file.delete();
    }
}
