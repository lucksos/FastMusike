package app.musike.android;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * FastMusike's updater (web/src/native/updater.ts): downloads a new APK from the project's GitHub Releases and hands
 * it to Android's installer. Android itself asks the user to confirm the install, and the first time also to allow
 * installing apps from FastMusike. The APK must be signed with the same key as the installed app.
 */
@CapacitorPlugin(name = "MusikeUpdater")
public class MusikeUpdaterPlugin extends Plugin {

    private static final String FOLDER = "updates";
    private volatile boolean downloading;

    /** Downloads the APK into the app's cache, reporting "progress" events; resolves with the file's path. */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Invalid download address");
            return;
        }
        if (downloading) {
            call.reject("A download is already running");
            return;
        }
        downloading = true;
        new Thread(
            () -> {
                try {
                    File file = fetch(url);
                    JSObject result = new JSObject();
                    result.put("path", file.getAbsolutePath());
                    call.resolve(result);
                } catch (Exception e) {
                    call.reject(e.getMessage() != null ? e.getMessage() : "Download failed", e);
                } finally {
                    downloading = false;
                }
            },
            "musike-update"
        ).start();
    }

    /** Opens Android's installer for a downloaded APK, or the "install unknown apps" setting if it isn't allowed yet. */
    @PluginMethod
    public void install(PluginCall call) {
        Context context = getContext();
        String path = call.getString("path");
        File file = path == null ? null : new File(path);
        File folder = new File(context.getCacheDir(), FOLDER);
        if (file == null || !file.isFile() || !folder.equals(file.getParentFile())) {
            call.reject("The downloaded update was not found");
            return;
        }
        JSObject result = new JSObject();
        if (Build.VERSION.SDK_INT >= 26 && !context.getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(settings);
            result.put("needsPermission", true);
            call.resolve(result);
            return;
        }
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
        result.put("needsPermission", false);
        call.resolve(result);
    }

    /** Opens the APK's address in the browser: the way out when the download fails inside the app. */
    @PluginMethod
    public void openInBrowser(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://github.com/")) {
            call.reject("Invalid address");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("No browser found", e);
        }
    }

    private File fetch(String address) throws Exception {
        File folder = new File(getContext().getCacheDir(), FOLDER);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new Exception("Could not create the download folder");
        // Only one update is ever kept.
        File[] old = folder.listFiles();
        if (old != null) for (File f : old) f.delete();
        File target = new File(folder, "FastMusike-update.apk");
        File partial = new File(folder, "FastMusike-update.part");

        HttpURLConnection connection = null;
        try {
            // GitHub answers release downloads with a redirect to its file storage (https to https, followed here).
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setInstanceFollowRedirects(true);
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(30_000);
            connection.setRequestProperty("Accept", "application/octet-stream");
            int status = connection.getResponseCode();
            if (status != 200) throw new Exception("Download failed (HTTP " + status + ")");
            long total = connection.getContentLengthLong();
            long received = 0;
            long lastReport = 0;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(partial)) {
                int n;
                while ((n = in.read(buffer)) != -1) {
                    out.write(buffer, 0, n);
                    received += n;
                    long now = System.currentTimeMillis();
                    if (now - lastReport > 250) {
                        lastReport = now;
                        report(received, total);
                    }
                }
            }
            report(received, total);
            if (total > 0 && received != total) throw new Exception("The download was interrupted");
            if (!partial.renameTo(target)) throw new Exception("Could not save the update");
            return target;
        } finally {
            if (connection != null) connection.disconnect();
            partial.delete();
        }
    }

    private void report(long received, long total) {
        JSObject event = new JSObject();
        event.put("received", received);
        event.put("total", total);
        notifyListeners("progress", event);
    }
}
