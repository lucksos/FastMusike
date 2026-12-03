/*
 * Request format from SongRec (https://github.com/marin-m/SongRec, songrec/src/core/fingerprinting/communication.rs
 * and http_task.rs), GPL-3.0-or-later; this file is distributed under the same license (see NOTICE.md).
 */
package app.musike.android.shazam;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Random;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Asks Shazam's servers which song a signature belongs to. This is the endpoint Shazam's own Android app uses,
 * not a public API: it may change without notice, and too many requests from one address get rate-limited.
 */
public final class ShazamClient {

    /** A recognized song. */
    public static final class Match {
        public final String title;
        public final String artist;
        public final String album;
        public final String year;
        public final String cover;
        public final String key;

        Match(String title, String artist, String album, String year, String cover, String key) {
            this.title = title;
            this.artist = artist;
            this.album = album;
            this.year = year;
            this.cover = cover;
            this.key = key;
        }

        public JSONObject toJson(long at) {
            JSONObject o = new JSONObject();
            try {
                o.put("title", title);
                o.put("artist", artist);
                if (album != null) o.put("album", album);
                if (year != null) o.put("year", year);
                if (cover != null) o.put("cover", cover);
                if (key != null) o.put("key", key);
                o.put("at", at);
            } catch (Exception ignored) {}
            return o;
        }
    }

    public static final class RateLimited extends IOException {
        RateLimited() {
            super("Rate limited");
        }
    }

    private static final String[] USER_AGENTS = {
        "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G920F Build/MMB29K)",
        "Dalvik/2.1.0 (Linux; U; Android 5.0.2; VS980 4G Build/LRX22G)",
        "Dalvik/2.1.0 (Linux; U; Android 5.1.1; SM-J700H Build/LMY48B)",
        "Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G928F Build/MMB29K)",
        "Dalvik/2.1.0 (Linux; U; Android 5.0; SM-G900F Build/LRX21T)",
    };
    private static final Random RANDOM = new Random();

    private ShazamClient() {}

    /** The song for this signature, or null when Shazam knows no match. */
    public static Match recognize(String signatureUri, int sampleCount) throws IOException {
        long now = System.currentTimeMillis();
        String body;
        try {
            JSONObject geo = new JSONObject().put("altitude", 300).put("latitude", 45).put("longitude", 2);
            JSONObject sig = new JSONObject()
                .put("samplems", (int) (sampleCount / (float) ShazamSignature.SAMPLE_RATE * 1000))
                .put("timestamp", now)
                .put("uri", signatureUri);
            body = new JSONObject()
                .put("geolocation", geo)
                .put("signature", sig)
                .put("timestamp", now)
                .put("timezone", "America/Sao_Paulo")
                .toString();
        } catch (Exception e) {
            throw new IOException("Could not build the request", e);
        }

        String url =
            "https://amp.shazam.com/discovery/v5/en/US/android/-/tag/" +
            UUID.randomUUID().toString().toUpperCase() +
            "/" +
            UUID.randomUUID() +
            "?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3";
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("POST");
            c.setConnectTimeout(10_000);
            c.setReadTimeout(15_000);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Content-Language", "en_US");
            c.setRequestProperty("User-Agent", USER_AGENTS[RANDOM.nextInt(USER_AGENTS.length)]);
            try (OutputStream out = c.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int status = c.getResponseCode();
            if (status == 429) throw new RateLimited();
            if (status != 200) throw new IOException("HTTP " + status);
            return parse(read(c.getInputStream()));
        } finally {
            c.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = s.read(buf)) != -1) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }

    private static Match parse(String text) throws IOException {
        try {
            JSONObject root = new JSONObject(text);
            JSONObject track = root.optJSONObject("track");
            if (track == null) return null;
            String title = track.optString("title", "");
            String artist = track.optString("subtitle", "");
            if (title.isEmpty() || artist.isEmpty()) return null;
            String album = null;
            String year = null;
            JSONArray sections = track.optJSONArray("sections");
            if (sections != null) {
                for (int i = 0; i < sections.length(); i++) {
                    JSONObject section = sections.optJSONObject(i);
                    if (section == null || !"SONG".equals(section.optString("type"))) continue;
                    JSONArray meta = section.optJSONArray("metadata");
                    if (meta == null) break;
                    for (int j = 0; j < meta.length(); j++) {
                        JSONObject m = meta.optJSONObject(j);
                        if (m == null) continue;
                        if ("Album".equals(m.optString("title"))) album = m.optString("text", null);
                        else if ("Released".equals(m.optString("title"))) year = m.optString("text", null);
                    }
                    break;
                }
            }
            JSONObject images = track.optJSONObject("images");
            String cover = images == null ? null : images.optString("coverarthq", images.optString("coverart", null));
            return new Match(title, artist, album, year, cover, track.optString("key", null));
        } catch (Exception e) {
            throw new IOException("Unexpected answer from Shazam", e);
        }
    }
}
