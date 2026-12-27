package app.musike.android;

import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.NonNull;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.Date;
import java.util.Locale;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONObject;

/**
 * Plays the music natively (Media3 ExoPlayer) instead of in the WebView, the way the iOS app already does
 * (ios/App/App/MusikeAudio.swift, same commands and events). In the WebView, audio is decoded by the same process
 * that draws the interface and runs the app's JavaScript; on a weak phone any busy moment there was heard as a
 * short dropout. ExoPlayer decodes on its own threads, keeps a larger buffer, and handles audio focus (calls, other
 * apps) itself.
 *
 * Driven by web/src/lib/audio.ts (NativeAudio) through web/src/native/audio.ts: "command" in, "event" out.
 *
 * FastMusike: with the screen off, Android may slow down or freeze the app's JavaScript (above all after a pause).
 * So the native side doesn't depend on it to keep the music going:
 * - the app hands over the next few songs ahead of time, with their title, artist and cover ("queue"); ExoPlayer
 *   moves through them by itself and keeps the song before the current one for "previous";
 * - the buttons of the notification, the lock screen and headphones are answered here first (PlaybackService's
 *   Transport): play, pause, seek, next and previous happen at once, and the app learns about them from the usual
 *   events ("playing", "paused", "seeked", "advanced") whenever it runs again. Only what needs the app (the end of
 *   the queue, radio, repeat) is passed on to it;
 * - the notification and the lock screen show the new song as soon as ExoPlayer moves on.
 * All player calls happen on the main thread, as ExoPlayer requires.
 */
@CapacitorPlugin(name = "MusikeAudio")
public class MusikeAudioPlugin extends Plugin {

    private static final String EXTRA_DURATION = "duration";
    private static final String EXTRA_ARTWORK = "artwork";

    private final Handler main = new Handler(Looper.getMainLooper());
    private ExoPlayer player;
    private String userAgent;
    /**
     * The browser identity each YouTube client presents ("VISIONOS" -> its user agent). A stream URL says which client
     * asked for it (its c= parameter); it is fetched with that same identity, as on the computer: YouTube refuses the
     * audio when the identity that plays differs from the one that asked ("YouTube stopped serving this track").
     */
    private final Map<String, String> clientAgents = new HashMap<>();

    /**
     * What the player did, newest last (Settings > Playback log, with the app's own log): when a song stops after many
     * played with the screen off, it shows whether the player ran out of queued songs and when the app answered.
     */
    private static final ArrayDeque<String> journal = new ArrayDeque<>();
    private static final SimpleDateFormat clock = new SimpleDateFormat("dd/MM HH:mm:ss.SSS", Locale.ROOT);

    private static synchronized void note(String text) {
        journal.addLast(clock.format(new Date()) + " [player] " + text);
        while (journal.size() > 300) journal.removeFirst();
    }

    @PluginMethod
    public void journal(PluginCall call) {
        JSArray lines = new JSArray();
        synchronized (MusikeAudioPlugin.class) {
            for (String line : journal) lines.put(line);
        }
        JSObject out = new JSObject();
        out.put("lines", lines);
        call.resolve(out);
    }
    private boolean readySent;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (player == null) return;
            sendTime();
            if (player.isPlaying()) main.postDelayed(this, 500);
        }
    };

    @Override
    public void load() {
        PlaybackService.transport = this::transport;
    }

    @PluginMethod
    public void command(PluginCall call) {
        String cmd = call.getString("cmd", "");
        String url = call.getString("url", "");
        double to = call.getDouble("to", 0.0);
        double value = call.getDouble("value", 1.0);
        boolean flag = Boolean.TRUE.equals(call.getBoolean("value", false));
        String ua = call.getString("userAgent");
        JSObject agents = call.getObject("clientAgents");
        String id = call.getString("id", "");
        JSObject meta = call.getObject("meta");
        JSArray items = call.getArray("items");
        String after = call.getString("after", "");
        call.resolve();
        main.post(() -> {
            if (ua != null) userAgent = ua;
            if (agents != null) {
                for (Iterator<String> keys = agents.keys(); keys.hasNext(); ) {
                    String key = keys.next();
                    String agent = agents.optString(key, "");
                    if (!agent.isEmpty()) clientAgents.put(key, agent);
                }
            }
            switch (cmd) {
                case "load":
                    note("load " + id);
                    load(url, id, meta);
                    break;
                case "play":
                    if (player != null) {
                        if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0);
                        player.play();
                    }
                    break;
                case "queue":
                    note("queue " + (items == null ? 0 : items.length()) + " músicas depois de " + after);
                    setQueue(items, after);
                    break;
                case "next":
                    // Older form: one song.
                    JSArray one = new JSArray();
                    if (url != null && !url.isEmpty()) {
                        JSObject item = new JSObject();
                        item.put("url", url);
                        item.put("id", id);
                        one.put(item);
                    }
                    setQueue(one, "");
                    break;
                case "pause":
                    if (player != null) player.pause();
                    break;
                case "seek":
                    if (player != null) player.seekTo(Math.max(0, Math.round(to * 1000)));
                    break;
                case "volume":
                    volume = (float) Math.max(0, Math.min(1, value));
                    applyVolume();
                    break;
                case "muted":
                    // ExoPlayer has no mute of its own: volume 0 while muted.
                    muted = flag;
                    applyVolume();
                    break;
                default:
                    break;
            }
        });
    }

    private float volume = 1f;
    private boolean muted;

    private void applyVolume() {
        if (player != null) player.setVolume(muted ? 0f : volume);
    }

    private ExoPlayer player() {
        if (player != null) return player;
        // No fixed user agent: each request gets one below (the client's for YouTube streams, the WebView's otherwise).
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000);
        ResolvingDataSource.Factory identified = new ResolvingDataSource.Factory(http, spec -> {
            String agent = agentFor(spec.uri);
            return agent == null ? spec : spec.withAdditionalHeaders(Collections.singletonMap("User-Agent", agent));
        });
        DefaultDataSource.Factory data = new DefaultDataSource.Factory(getContext(), identified);
        // Audio is small: keep plenty ahead (up to 2 minutes) so a slow moment on the network is never heard.
        DefaultLoadControl buffer = new DefaultLoadControl.Builder().setBufferDurationsMs(30_000, 120_000, 1_500, 3_000).build();
        player = new ExoPlayer.Builder(getContext())
            .setMediaSourceFactory(new DefaultMediaSourceFactory(data))
            .setLoadControl(buffer)
            .setAudioAttributes(
                new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true
            )
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();
        player.addListener(listener);
        applyVolume();
        return player;
    }

    /** What ExoPlayer should open for a link from the app, or null when it points to a missing offline file. */
    private Uri resolve(String link) {
        Uri uri = Uri.parse(link);
        // Songs kept offline: the app addresses them as WebView URLs (OfflineWebViewClient); play the file directly.
        String path = uri.getEncodedPath();
        if (path != null && path.startsWith(OfflineWebViewClient.PREFIX)) {
            File file = new File(Uri.decode(path.substring(OfflineWebViewClient.PREFIX.length())));
            if (!MusikeFilesPlugin.isMusicFile(getContext(), file) || !file.isFile()) return null;
            return Uri.fromFile(file);
        }
        return uri;
    }

    /** A song for ExoPlayer, carrying what the notification shows when the player moves to it on its own. */
    private MediaItem item(Uri uri, String id, JSONObject meta) {
        MediaMetadata.Builder m = new MediaMetadata.Builder();
        Bundle extras = new Bundle();
        if (meta != null) {
            m.setTitle(meta.optString("title", "")).setArtist(meta.optString("artist", "")).setAlbumTitle(meta.optString("album", ""));
            extras.putString(EXTRA_ARTWORK, meta.optString("artwork", ""));
            extras.putDouble(EXTRA_DURATION, meta.optDouble("duration", 0));
        }
        m.setExtras(extras);
        return new MediaItem.Builder().setUri(uri).setMediaId(id == null ? "" : id).setMediaMetadata(m.build()).build();
    }

    private void load(String link, String id, JSONObject meta) {
        readySent = false;
        main.removeCallbacks(ticker);
        if (link == null || link.isEmpty()) {
            if (player != null) {
                player.stop();
                player.clearMediaItems();
            }
            return;
        }
        Uri uri = resolve(link);
        if (uri == null) {
            emit("error", message("Offline file missing"));
            return;
        }
        ExoPlayer p = player();
        // Replaces everything, including the songs queued after it.
        p.setMediaItem(item(uri, id, meta));
        p.prepare();
    }

    /**
     * Replaces the songs after the current one with these ({url, id, title, artist, album, artwork, duration}),
     * in order. An empty list forgets them (the end of the queue: what follows is the app's to decide).
     */
    private void setQueue(JSArray items, String after) {
        if (player == null || player.getMediaItemCount() == 0) return;
        MediaItem now = player.getCurrentMediaItem();
        // Meant to follow another song: the player moved on since; the app sends a fresh list when it catches up.
        if (after != null && !after.isEmpty() && now != null && !after.equals(now.mediaId)) return;
        int current = player.getCurrentMediaItemIndex();
        int count = player.getMediaItemCount();
        if (count > current + 1) player.removeMediaItems(current + 1, count);
        if (items == null) return;
        for (int i = 0; i < items.length(); i++) {
            JSONObject o = items.optJSONObject(i);
            if (o == null) continue;
            String link = o.optString("url", "");
            if (link.isEmpty()) continue;
            Uri uri = resolve(link);
            if (uri == null) break; // an offline file that's gone: stop the native run there, the app takes over
            player.addMediaItem(item(uri, o.optString("id", ""), o));
        }
    }

    /**
     * The notification, lock screen and headphone buttons, answered right here when ExoPlayer can do it on its own.
     * False passes the action on to the app.
     */
    private boolean transport(String action, double position) {
        if (player == null || player.getMediaItemCount() == 0 || player.getPlayerError() != null) return false;
        switch (action) {
            case "play":
                // At the very end of the queue, what plays next (repeat, radio) is the app's call.
                if (player.getPlaybackState() == Player.STATE_ENDED) return false;
                player.play();
                return true;
            case "pause":
                player.pause();
                return true;
            case "seek":
                if (position < 0) return false;
                player.seekTo(Math.round(position * 1000));
                return true;
            case "next": {
                if (!player.hasNextMediaItem()) return false;
                // Repeat one queues the same song again: "next" there means the next song in the list, the app's call.
                MediaItem now = player.getCurrentMediaItem();
                MediaItem following = player.getMediaItemAt(player.getNextMediaItemIndex());
                if (now != null && now.mediaId.equals(following.mediaId)) return false;
                player.seekToNextMediaItem();
                player.play();
                return true;
            }
            case "previous":
                if (player.getCurrentPosition() > 3000) {
                    player.seekTo(0);
                    return true;
                }
                if (!player.hasPreviousMediaItem()) return false;
                player.seekToPreviousMediaItem();
                player.play();
                return true;
            default:
                return false;
        }
    }

    /** Shows the current song in the notification and on the lock screen, without waiting for the app. */
    private void showNowPlaying(MediaItem item) {
        PlaybackService.NowPlaying state = PlaybackService.state;
        MediaMetadata m = item.mediaMetadata;
        if (m.title != null && m.title.length() > 0) {
            state.title = m.title.toString();
            state.artist = m.artist == null ? "" : m.artist.toString();
            state.album = m.albumTitle == null ? "" : m.albumTitle.toString();
            Bundle extras = m.extras;
            if (extras != null) {
                state.artwork = extras.getString(EXTRA_ARTWORK, state.artwork);
                state.durationMs = Math.round(extras.getDouble(EXTRA_DURATION, 0) * 1000);
            }
        }
        state.positionMs = 0;
        state.positionAt = SystemClock.elapsedRealtime();
        PlaybackService.refresh(getContext());
    }

    /** Keeps the notification's play/pause and clock right, also while the app's JavaScript is asleep. */
    private void showState() {
        if (player == null) return;
        PlaybackService.NowPlaying state = PlaybackService.state;
        state.playing = player.getPlayWhenReady() && player.getPlaybackState() != Player.STATE_ENDED;
        state.positionMs = Math.max(0, player.getCurrentPosition());
        state.positionAt = SystemClock.elapsedRealtime();
        long duration = player.getDuration();
        if (duration != C.TIME_UNSET && duration > 0) state.durationMs = duration;
        PlaybackService.refresh(getContext());
    }

    private final Player.Listener listener = new Player.Listener() {
        @Override
        public void onPlaybackStateChanged(int state) {
            if (state == Player.STATE_READY && !readySent) {
                readySent = true;
                JSObject data = new JSObject();
                data.put("duration", seconds(player.getDuration()));
                emit("ready", data);
            } else if (state == Player.STATE_ENDED) {
                main.removeCallbacks(ticker);
                sendTime();
                showState();
                emit("ended", new JSObject());
            }
        }

        @Override
        public void onMediaItemTransition(MediaItem item, int reason) {
            // On its own at the end of a song, or by a button answered here (next/previous): not the app's loads.
            if (item == null || (reason != Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && reason != Player.MEDIA_ITEM_TRANSITION_REASON_SEEK)) {
                return;
            }
            readySent = true; // the app learns the new song from "advanced"; "ready" is for its own loads
            showNowPlaying(item);
            JSObject data = new JSObject();
            data.put("id", item.mediaId);
            emit("advanced", data);
            main.post(() -> {
                if (player == null) return;
                // Keep one song behind the current one, for "previous".
                int current = player.getCurrentMediaItemIndex();
                if (current > 1) player.removeMediaItems(0, current - 1);
                sendTime();
            });
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            main.removeCallbacks(ticker);
            if (isPlaying) {
                emit("playing", new JSObject());
                main.post(ticker);
            } else {
                sendTime();
            }
            showState();
        }

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            // Paused here (a button, a call, another app, headphones unplugged) or by the app: the app ignores the
            // news when it paused itself.
            if (!playWhenReady) emit("paused", new JSObject());
            showState();
        }

        @Override
        public void onPositionDiscontinuity(
            @NonNull Player.PositionInfo oldPosition,
            @NonNull Player.PositionInfo newPosition,
            int reason
        ) {
            if (reason != Player.DISCONTINUITY_REASON_SEEK) return;
            JSObject data = new JSObject();
            data.put("position", newPosition.positionMs / 1000.0);
            emit("seeked", data);
            showState();
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            main.removeCallbacks(ticker);
            JSObject data = message(error.getErrorCodeName() + ": " + error.getMessage());
            data.put("reason", shortReason(error));
            emit("error", data);
        }
    };

    private void sendTime() {
        if (player == null) return;
        JSObject data = new JSObject();
        data.put("position", player.getCurrentPosition() / 1000.0);
        double duration = seconds(player.getDuration());
        if (duration > 0) data.put("duration", duration);
        data.put("buffered", player.getBufferedPosition() / 1000.0);
        emit("time", data);
    }

    private static double seconds(long ms) {
        return ms == C.TIME_UNSET || ms < 0 ? 0 : ms / 1000.0;
    }

    /** The identity to fetch `uri` with: the asking client's for a YouTube stream, else the WebView's. */
    private String agentFor(Uri uri) {
        String client = null;
        try {
            client = uri.getQueryParameter("c");
        } catch (UnsupportedOperationException ignored) {
            // not a URL with a query (never the case for streams)
        }
        String agent = client == null ? null : clientAgents.get(client);
        return agent != null ? agent : userAgent;
    }

    /** "403" for a refused stream, else the error's name (shown with the message, to tell causes apart). */
    private static String shortReason(PlaybackException error) {
        for (Throwable t = error; t != null; t = t.getCause()) {
            if (t instanceof HttpDataSource.InvalidResponseCodeException) {
                return String.valueOf(((HttpDataSource.InvalidResponseCodeException) t).responseCode);
            }
        }
        return error.getErrorCodeName();
    }

    private static JSObject message(String text) {
        JSObject data = new JSObject();
        data.put("message", text);
        return data;
    }

    private void emit(String event, JSObject data) {
        if (!"time".equals(event) && !"seeked".equals(event)) {
            String detail = data.optString("id", data.optString("reason", ""));
            int queued = player == null ? 0 : player.getMediaItemCount() - player.getCurrentMediaItemIndex() - 1;
            note(event + (detail.isEmpty() ? "" : " " + detail) + " (na fila: " + queued + ")");
        }
        JSObject out = new JSObject();
        out.put("event", event);
        out.put("data", data);
        notifyListeners("event", out);
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacks(ticker);
        PlaybackService.transport = null;
        if (player != null) {
            player.removeListener(listener);
            player.release();
            player = null;
        }
    }
}
