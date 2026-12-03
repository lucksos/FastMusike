package app.musike.android;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import app.musike.android.shazam.ShazamClient;
import app.musike.android.shazam.ShazamSignature;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Listens through the microphone and asks Shazam what is playing (see shazam/). A foreground service of type
 * "microphone", started while something of the app is on screen (the Quick Settings card or the app itself), so
 * Android allows the microphone, and it keeps listening even if that screen is closed.
 *
 * Records 16 kHz mono and asks after 4, 8 and 12 seconds (Shazam often knows a song from the first 4), always
 * sending the last 12 seconds, as SongRec does. Only the fingerprint leaves the phone, never the audio.
 *
 * Results go to whoever is showing them (the card, or the app's own screen); when nobody is, to a notification.
 * Every song found is also kept in a small list the app adds to its "Identified" history when it opens.
 */
public class IdentifyService extends Service {

    static final String ACTION_START = "app.musike.android.identify.START";
    static final String ACTION_CANCEL = "app.musike.android.identify.CANCEL";

    /** What the screens showing the listening get told. Return true when the result was shown to the user. */
    interface Listener {
        boolean onState(String state, ShazamClient.Match match);
    }

    static final Set<Listener> listeners = new CopyOnWriteArraySet<>();
    static volatile boolean running;

    private static final String CHANNEL_LISTEN = "identify";
    private static final String CHANNEL_RESULT = "identify_result";
    private static final int NOTIFY_LISTEN = 7101;
    private static final int NOTIFY_RESULT = 7102;
    private static final int SECONDS = 12;
    private static final int[] ASK_AT = { 4, 8, 12 };

    private final Handler main = new Handler(Looper.getMainLooper());
    private ExecutorService requests;
    private volatile boolean stop;
    private volatile boolean done;
    private Thread recorder;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    static boolean hasMicPermission(Context context) {
        return context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_CANCEL.equals(action)) {
            finish("cancelled", null);
            return START_NOT_STICKY;
        }
        if (running) return START_NOT_STICKY;
        channels();
        Notification listening = listeningNotification();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFY_LISTEN, listening, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(NOTIFY_LISTEN, listening);
        } catch (RuntimeException e) {
            // Not allowed from here (the app wasn't on screen): nothing to do but say so.
            broadcast("error", null);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!hasMicPermission(this)) {
            finish("permission", null);
            return START_NOT_STICKY;
        }
        running = true;
        stop = false;
        done = false;
        requests = Executors.newSingleThreadExecutor();
        broadcast("listening", null);
        recorder = new Thread(this::record, "musike-identify");
        recorder.start();
        return START_NOT_STICKY;
    }

    private void record() {
        int rate = ShazamSignature.SAMPLE_RATE;
        int min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord rec;
        try {
            rec = new AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, rate));
            if (rec.getState() != AudioRecord.STATE_INITIALIZED) throw new IllegalStateException("Microphone unavailable");
            rec.startRecording();
        } catch (Exception e) {
            finish("error", null);
            return;
        }
        short[] all = new short[rate * SECONDS];
        int filled = 0;
        int next = 0;
        short[] buf = new short[rate / 10];
        try {
            while (!stop && filled < all.length) {
                int n = rec.read(buf, 0, Math.min(buf.length, all.length - filled));
                if (n <= 0) continue;
                System.arraycopy(buf, 0, all, filled, n);
                filled += n;
                if (next < ASK_AT.length && filled >= ASK_AT[next] * rate) {
                    boolean last = next == ASK_AT.length - 1;
                    if (next > 0) broadcast("trying", null);
                    ask(all.clone(), filled, last);
                    next++;
                }
            }
        } finally {
            try {
                rec.stop();
            } catch (Exception ignored) {}
            rec.release();
        }
    }

    /** One question to Shazam, with the audio so far laid out at the end of a 12-second window. */
    private void ask(short[] recorded, int length, boolean last) {
        requests.execute(() -> {
            if (done) return;
            short[] window = new short[ShazamSignature.SAMPLE_RATE * SECONDS];
            System.arraycopy(recorded, 0, window, window.length - length, length);
            try {
                ShazamClient.Match match = ShazamClient.recognize(ShazamSignature.dataUri(window), window.length);
                if (match != null) finish("matched", match);
                else if (last) finish("nomatch", null);
            } catch (Exception e) {
                if (last || e instanceof ShazamClient.RateLimited) finish("error", null);
            }
        });
    }

    private synchronized void finish(String state, ShazamClient.Match match) {
        if (done && !"cancelled".equals(state)) return;
        done = true;
        stop = true;
        running = false;
        if (match != null) remember(this, match);
        boolean shown = broadcast(state, match);
        if (match != null && !shown) notifyResult(match);
        main.post(() -> {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
            stopSelf();
        });
        if (requests != null) requests.shutdown();
    }

    private boolean broadcast(String state, ShazamClient.Match match) {
        boolean shown = false;
        for (Listener l : listeners) {
            try {
                shown |= l.onState(state, match);
            } catch (Exception ignored) {}
        }
        return shown;
    }

    // ---- Songs found, for the app's history ----------------------------------------------------------------------

    private static final String PREFS = "identify";
    private static final String PENDING = "pending";

    static synchronized void remember(Context context, ShazamClient.Match match) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        try {
            JSONArray list = new JSONArray(prefs.getString(PENDING, "[]"));
            list.put(match.toJson(System.currentTimeMillis()));
            prefs.edit().putString(PENDING, list.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** The songs found since the app last asked (and forgets them). */
    static synchronized JSONArray drain(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        JSONArray list;
        try {
            list = new JSONArray(prefs.getString(PENDING, "[]"));
        } catch (Exception e) {
            list = new JSONArray();
        }
        prefs.edit().remove(PENDING).apply();
        return list;
    }

    // ---- Notifications ------------------------------------------------------------------------------------------

    private void channels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel listen = new NotificationChannel(CHANNEL_LISTEN, getString(R.string.identify_channel), NotificationManager.IMPORTANCE_LOW);
        listen.setShowBadge(false);
        nm.createNotificationChannel(listen);
        NotificationChannel result = new NotificationChannel(CHANNEL_RESULT, getString(R.string.identify_found), NotificationManager.IMPORTANCE_DEFAULT);
        nm.createNotificationChannel(result);
    }

    private Notification.Builder builder(String channel) {
        return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, channel) : new Notification.Builder(this);
    }

    private Notification listeningNotification() {
        Intent cancel = new Intent(this, IdentifyService.class).setAction(ACTION_CANCEL);
        PendingIntent cancelPi = PendingIntent.getService(this, 1, cancel, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return builder(CHANNEL_LISTEN)
            .setSmallIcon(R.drawable.ic_identify)
            .setContentTitle(getString(R.string.identify_listening))
            .setContentText(getString(R.string.identify_listening_body))
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(null, getString(R.string.identify_cancel), cancelPi).build())
            .build();
    }

    /** Opens the app to act on a found song: "play", "save" (to a playlist) or "open" (the Identified list). */
    static PendingIntent appAction(Context context, String action, ShazamClient.Match match, int code) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction("app.musike.android.identify." + action)
            .putExtra(MusikeIdentifyPlugin.EXTRA_ACTION, action)
            .putExtra(MusikeIdentifyPlugin.EXTRA_TITLE, match.title)
            .putExtra(MusikeIdentifyPlugin.EXTRA_ARTIST, match.artist)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void notifyResult(ShazamClient.Match match) {
        new Thread(() -> {
            Bitmap cover = downloadCover(match.cover);
            String sub = match.album != null ? match.artist + " · " + match.album : match.artist;
            Notification.Builder b = builder(CHANNEL_RESULT)
                .setSmallIcon(R.drawable.ic_identify)
                .setContentTitle(match.title)
                .setContentText(sub)
                .setAutoCancel(true)
                .setContentIntent(appAction(this, "open", match, 10))
                .addAction(new Notification.Action.Builder(null, getString(R.string.identify_play), appAction(this, "play", match, 11)).build())
                .addAction(new Notification.Action.Builder(null, getString(R.string.identify_save), appAction(this, "save", match, 12)).build());
            if (cover != null) b.setLargeIcon(cover);
            try {
                getSystemService(NotificationManager.class).notify(NOTIFY_RESULT, b.build());
            } catch (SecurityException ignored) {
                // Notifications not allowed: the song is still in the app's Identified list.
            }
        }, "musike-identify-cover").start();
    }

    static Bitmap downloadCover(String url) {
        if (url == null || !url.startsWith("https://")) return null;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(5_000);
            c.setReadTimeout(5_000);
            try (InputStream in = c.getInputStream()) {
                Bitmap full = BitmapFactory.decodeStream(in);
                if (full == null) return null;
                int size = 256;
                return full.getWidth() > size ? Bitmap.createScaledBitmap(full, size, size * full.getHeight() / full.getWidth(), true) : full;
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    @Override
    public void onDestroy() {
        stop = true;
        running = false;
        super.onDestroy();
    }
}
