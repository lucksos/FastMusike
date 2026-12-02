package app.musike.android;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves the songs kept for offline listening to the WebView's player at https://localhost/_fastmusike_offline_/…,
 * with proper byte ranges so seeking works (Capacitor's own file URLs always answer from the first byte).
 * Only files inside the app's music folders are served (see MusikeFilesPlugin.isMusicFile).
 */
public class OfflineWebViewClient extends BridgeWebViewClient {

    static final String PREFIX = "/_fastmusike_offline_/";

    public OfflineWebViewClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getEncodedPath();
        if (path == null || !path.startsWith(PREFIX)) return super.shouldInterceptRequest(view, request);
        File file = new File(Uri.decode(path.substring(PREFIX.length())));
        if (!MusikeFilesPlugin.isMusicFile(view.getContext(), file) || !file.isFile()) return status(404, "Not Found", -1);
        String name = file.getName();
        String mime = name.endsWith(".fmkw") ? "audio/webm" : "audio/mp4";
        long length = file.length();

        long start = 0;
        long end = length - 1;
        boolean partial = false;
        String range = header(request, "Range");
        if (range != null && range.startsWith("bytes=")) {
            try {
                String spec = range.substring(6).split(",")[0].trim();
                int dash = spec.indexOf('-');
                String from = spec.substring(0, dash).trim();
                String to = spec.substring(dash + 1).trim();
                if (from.isEmpty()) {
                    // "bytes=-500": the last 500 bytes.
                    start = Math.max(0, length - Long.parseLong(to));
                } else {
                    start = Long.parseLong(from);
                    if (!to.isEmpty()) end = Math.min(Long.parseLong(to), length - 1);
                }
                partial = true;
            } catch (RuntimeException e) {
                partial = false;
                start = 0;
                end = length - 1;
            }
            if (partial && (start >= length || start > end)) return status(416, "Range Not Satisfiable", length);
        }

        try {
            RandomAccessFile raf = new RandomAccessFile(file, "r");
            raf.seek(start);
            long count = end - start + 1;
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept-Ranges", "bytes");
            headers.put("Content-Length", String.valueOf(count));
            headers.put("Cache-Control", "no-store");
            if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + length);
            return new WebResourceResponse(
                mime,
                null,
                partial ? 206 : 200,
                partial ? "Partial Content" : "OK",
                headers,
                new Slice(raf, count)
            );
        } catch (IOException e) {
            return status(404, "Not Found", -1);
        }
    }

    private static String header(WebResourceRequest request, String name) {
        for (Map.Entry<String, String> e : request.getRequestHeaders().entrySet()) {
            if (e.getKey().equalsIgnoreCase(name)) return e.getValue();
        }
        return null;
    }

    private static WebResourceResponse status(int code, String reason, long length) {
        Map<String, String> headers = new HashMap<>();
        if (length >= 0) headers.put("Content-Range", "bytes */" + length);
        return new WebResourceResponse("text/plain", "utf-8", code, reason, headers, new ByteArrayInputStream(new byte[0]));
    }

    /** At most `remaining` bytes of a file, from where it was positioned. */
    private static final class Slice extends InputStream {

        private final RandomAccessFile file;
        private long remaining;

        Slice(RandomAccessFile file, long remaining) {
            this.file = file;
            this.remaining = remaining;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = file.read();
            if (b >= 0) remaining--;
            return b;
        }

        @Override
        public int read(byte[] buffer, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int n = file.read(buffer, off, (int) Math.min(len, remaining));
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public int available() {
            return (int) Math.min(Integer.MAX_VALUE, remaining);
        }

        @Override
        public void close() throws IOException {
            file.close();
        }
    }
}
