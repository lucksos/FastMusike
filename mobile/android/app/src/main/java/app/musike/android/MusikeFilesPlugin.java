package app.musike.android;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Environment;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;

/**
 * Files for FastMusike (web/src/native/files.ts):
 * - "Save as" through Android's own file picker (backups go to any folder, not the share sheet);
 * - songs kept for offline listening, in the app's own folder on the internal storage or the SD card
 *   (Android/data/app.fastmusike.android/files/music). That folder needs no permission, other apps' players don't
 *   index it (plus a .nomedia file), and files get FastMusike's own extensions (.fmka = AAC, .fmkw = Opus/WebM).
 *   OfflineWebViewClient serves them to the player.
 */
@CapacitorPlugin(name = "MusikeFiles")
public class MusikeFilesPlugin extends Plugin {

    static final String MUSIC = "music";
    private static final int CHUNK = 2 * 1024 * 1024;
    private final Set<String> cancelled = Collections.synchronizedSet(new HashSet<>());

    // ---- Save as ------------------------------------------------------------------------------------------------

    /**
     * The text is written to the app's cache before the picker opens, and only that file's path travels with the
     * call. Carrying the text itself (a backup can be hundreds of KB) broke on weak phones: while the picker is open
     * Android may stop the app, and saving a call that big in the activity's state fails (the state has a size
     * limit), so the app restarted and the chosen file stayed empty. Now the copy happens even after a restart.
     */
    @PluginMethod
    public void saveAs(PluginCall call) {
        String name = call.getString("name", "backup.json");
        String mime = call.getString("mime", "application/json");
        String text = call.getString("text", "");
        File staged;
        try {
            File dir = new File(getContext().getCacheDir(), "save-as");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not prepare the file");
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            staged = new File(dir, "pending");
            try (OutputStream out = new FileOutputStream(staged)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
            }
        } catch (IOException e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "Could not prepare the file", e);
            return;
        }
        call.getData().remove("text");
        call.getData().put("staged", staged.getAbsolutePath());
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "onSaveAs");
    }

    @ActivityCallback
    private void onSaveAs(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        Uri uri = result.getData() == null ? null : result.getData().getData();
        File staged = new File(call.getString("staged", ""));
        if (result.getResultCode() != android.app.Activity.RESULT_OK || uri == null) {
            staged.delete();
            out.put("saved", false);
            call.resolve(out);
            return;
        }
        long written = 0;
        try (InputStream in = new FileInputStream(staged); OutputStream stream = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (stream == null) throw new IOException("Could not open the file");
            byte[] buffer = new byte[64 * 1024];
            int n;
            while ((n = in.read(buffer)) > 0) {
                stream.write(buffer, 0, n);
                written += n;
            }
            stream.flush();
            if (written == 0) throw new IOException("Nothing to save");
            out.put("saved", true);
            call.resolve(out);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "Could not save the file", e);
        } finally {
            staged.delete();
        }
    }

    // ---- Storage volumes ------------------------------------------------------------------------------------------

    /** The app's own folder on each storage: index 0 is the internal one, the others are SD cards (when present). */
    static File[] roots(Context context) {
        return context.getExternalFilesDirs(null);
    }

    static File musicDir(Context context, int volume) throws IOException {
        File[] roots = roots(context);
        if (volume < 0 || volume >= roots.length || roots[volume] == null) throw new IOException("Storage not available");
        File dir = new File(roots[volume], MUSIC);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not create the music folder");
        File nomedia = new File(dir, ".nomedia");
        if (!nomedia.exists()) {
            try {
                nomedia.createNewFile();
            } catch (IOException ignored) {}
        }
        return dir;
    }

    /** Whether a file lies inside one of the app's music folders (the only files this plugin touches or serves). */
    static boolean isMusicFile(Context context, File file) {
        try {
            String path = file.getCanonicalPath();
            for (File root : roots(context)) {
                if (root == null) continue;
                String dir = new File(root, MUSIC).getCanonicalPath() + File.separator;
                if (path.startsWith(dir)) return true;
            }
        } catch (IOException ignored) {}
        return false;
    }

    @PluginMethod
    public void volumes(PluginCall call) {
        JSArray list = new JSArray();
        File[] roots = roots(getContext());
        for (int i = 0; i < roots.length; i++) {
            File root = roots[i];
            if (root == null) continue;
            JSObject v = new JSObject();
            v.put("index", i);
            v.put("path", root.getAbsolutePath());
            boolean removable = false;
            try {
                removable = Environment.isExternalStorageRemovable(root);
            } catch (IllegalArgumentException ignored) {}
            v.put("removable", removable);
            v.put("free", root.getUsableSpace());
            v.put("total", root.getTotalSpace());
            list.put(v);
        }
        JSObject out = new JSObject();
        out.put("volumes", list);
        call.resolve(out);
    }

    // ---- Downloads ----------------------------------------------------------------------------------------------

    /**
     * Downloads a song in 2 MB ranges (YouTube slows down long single requests), reporting "progress" events.
     * Rejects with code "expired" when the stream address stopped working, so the app can ask for a fresh one.
     */
    @PluginMethod
    public void download(PluginCall call) {
        String id = call.getString("id");
        String url = call.getString("url");
        String ext = call.getString("ext", "fmka");
        String userAgent = call.getString("userAgent");
        int volume = call.getInt("volume", 0);
        if (id == null || !id.matches("[A-Za-z0-9_-]{11}") || url == null || !url.startsWith("https://") || !ext.matches("fmk[aw]")) {
            call.reject("Invalid download");
            return;
        }
        cancelled.remove(id);
        new Thread(
            () -> {
                File part = null;
                try {
                    File dir = musicDir(getContext(), volume);
                    File target = new File(dir, id + "." + ext);
                    part = new File(dir, id + ".part");
                    long size = fetch(id, url, userAgent, part);
                    if (target.exists()) target.delete();
                    if (!part.renameTo(target)) throw new IOException("Could not save the song");
                    JSObject out = new JSObject();
                    out.put("path", target.getAbsolutePath());
                    out.put("size", size);
                    call.resolve(out);
                } catch (ExpiredException e) {
                    call.reject("The stream address expired", "expired");
                } catch (CancelledException e) {
                    call.reject("Cancelled", "cancelled");
                } catch (Exception e) {
                    call.reject(e.getMessage() != null ? e.getMessage() : "Download failed", "failed", e);
                } finally {
                    if (part != null && part.exists()) part.delete();
                    cancelled.remove(id);
                }
            },
            "musike-offline"
        ).start();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        if (id != null) cancelled.add(id);
        call.resolve();
    }

    private static final class ExpiredException extends IOException {}

    private static final class CancelledException extends IOException {}

    private long fetch(String id, String address, String userAgent, File part) throws IOException {
        long total = -1;
        long pos = 0;
        long lastReport = 0;
        byte[] buffer = new byte[64 * 1024];
        try (RandomAccessFile out = new RandomAccessFile(part, "rw")) {
            out.setLength(0);
            while (total < 0 || pos < total) {
                long end = pos + CHUNK - 1;
                if (total > 0) end = Math.min(end, total - 1);
                int attempt = 0;
                while (true) {
                    HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
                    try {
                        connection.setConnectTimeout(15_000);
                        connection.setReadTimeout(30_000);
                        connection.setRequestProperty("Range", "bytes=" + pos + "-" + end);
                        if (userAgent != null) connection.setRequestProperty("User-Agent", userAgent);
                        int status = connection.getResponseCode();
                        if (status == 403 || status == 410) throw new ExpiredException();
                        if (status == 416 && total < 0 && pos == 0) throw new IOException("Empty stream");
                        if (status != 206 && status != 200) throw new IOException("HTTP " + status);
                        if (status == 200) {
                            // The server ignored the range: this response is the whole file.
                            pos = 0;
                            out.setLength(0);
                            out.seek(0);
                            total = connection.getContentLengthLong();
                        } else if (total < 0) {
                            String range = connection.getHeaderField("Content-Range");
                            int slash = range == null ? -1 : range.lastIndexOf('/');
                            if (slash > 0 && !range.endsWith("*")) total = Long.parseLong(range.substring(slash + 1).trim());
                        }
                        out.seek(pos);
                        try (InputStream in = connection.getInputStream()) {
                            int n;
                            while ((n = in.read(buffer)) != -1) {
                                if (cancelled.contains(id)) throw new CancelledException();
                                out.write(buffer, 0, n);
                                pos += n;
                                long now = System.currentTimeMillis();
                                if (now - lastReport > 300) {
                                    lastReport = now;
                                    report(id, pos, total);
                                }
                            }
                        }
                        if (status == 200) total = pos;
                        break;
                    } catch (ExpiredException | CancelledException e) {
                        throw e;
                    } catch (IOException e) {
                        // A dropped connection: retry this range from where it stopped.
                        if (++attempt >= 4) throw e;
                        try {
                            Thread.sleep(1500L * attempt);
                        } catch (InterruptedException ie) {
                            throw new IOException("Interrupted");
                        }
                    } finally {
                        connection.disconnect();
                    }
                }
                if (total < 0) total = pos; // no size given and nothing more to read
            }
        }
        report(id, pos, total);
        if (pos == 0) throw new IOException("Empty download");
        return pos;
    }

    private void report(String id, long received, long total) {
        JSObject event = new JSObject();
        event.put("id", id);
        event.put("received", received);
        event.put("total", total);
        notifyListeners("progress", event);
    }

    // ---- Housekeeping -------------------------------------------------------------------------------------------

    @PluginMethod
    public void remove(PluginCall call) {
        String path = call.getString("path");
        File file = path == null ? null : new File(path);
        if (file != null && isMusicFile(getContext(), file) && file.exists()) file.delete();
        call.resolve();
    }

    /** Which of these files still exist (an SD card may have been removed). */
    @PluginMethod
    public void exists(PluginCall call) {
        JSONArray paths = call.getArray("paths", new JSArray());
        JSArray result = new JSArray();
        for (int i = 0; i < paths.length(); i++) {
            String p = paths.optString(i, "");
            File file = new File(p);
            result.put(!p.isEmpty() && isMusicFile(getContext(), file) && file.isFile());
        }
        JSObject out = new JSObject();
        out.put("exists", result);
        call.resolve(out);
    }

    /** Moves one song to another storage (internal ↔ SD card). */
    @PluginMethod
    public void move(PluginCall call) {
        String path = call.getString("path");
        int volume = call.getInt("volume", 0);
        new Thread(
            () -> {
                try {
                    File from = new File(path == null ? "" : path);
                    if (!isMusicFile(getContext(), from) || !from.isFile()) throw new IOException("Song not found");
                    File dir = musicDir(getContext(), volume);
                    File to = new File(dir, from.getName());
                    if (!from.getCanonicalPath().equals(to.getCanonicalPath())) {
                        File tmp = new File(dir, from.getName() + ".part");
                        try (InputStream in = new FileInputStream(from); OutputStream out = new FileOutputStream(tmp)) {
                            byte[] buffer = new byte[256 * 1024];
                            int n;
                            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                        }
                        if (to.exists()) to.delete();
                        if (!tmp.renameTo(to)) {
                            tmp.delete();
                            throw new IOException("Could not move the song");
                        }
                        from.delete();
                    }
                    JSObject out = new JSObject();
                    out.put("path", to.getAbsolutePath());
                    call.resolve(out);
                } catch (Exception e) {
                    call.reject(e.getMessage() != null ? e.getMessage() : "Could not move the song", e);
                }
            },
            "musike-move"
        ).start();
    }
}
