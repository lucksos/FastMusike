package app.musike.android;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.NonNull;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

/**
 * Plays the music natively (Media3 ExoPlayer) instead of in the WebView, the way the iOS app already does
 * (ios/App/App/MusikeAudio.swift, same commands and events). In the WebView, audio is decoded by the same process
 * that draws the interface and runs the app's JavaScript; on a weak phone any busy moment there was heard as a
 * short dropout. ExoPlayer decodes on its own threads, keeps a larger buffer, and handles audio focus (calls, other
 * apps) itself.
 *
 * Driven by web/src/lib/audio.ts (NativeAudio) through web/src/native/audio.ts: "command" in, "event" out.
 *
 * The app also hands over the next song ahead of time ("next"): ExoPlayer moves on to it by itself when the current
 * one ends ("advanced"), gaplessly, without waiting for the app's JavaScript, which Android may slow down or freeze
 * while the screen is off.
 * All player calls happen on the main thread, as ExoPlayer requires.
 */
@CapacitorPlugin(name = "MusikeAudio")
public class MusikeAudioPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());
    private ExoPlayer player;
    private String userAgent;
    private boolean readySent;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (player == null) return;
            sendTime();
            if (player.isPlaying()) main.postDelayed(this, 500);
        }
    };

    @PluginMethod
    public void command(PluginCall call) {
        String cmd = call.getString("cmd", "");
        String url = call.getString("url", "");
        double to = call.getDouble("to", 0.0);
        double value = call.getDouble("value", 1.0);
        boolean flag = Boolean.TRUE.equals(call.getBoolean("value", false));
        String ua = call.getString("userAgent");
        String id = call.getString("id", "");
        call.resolve();
        main.post(() -> {
            if (ua != null) userAgent = ua;
            switch (cmd) {
                case "load":
                    load(url);
                    break;
                case "play":
                    if (player != null) {
                        if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0);
                        player.play();
                    }
                    break;
                case "next":
                    setNext(url, id);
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
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000);
        if (userAgent != null) http.setUserAgent(userAgent);
        DefaultDataSource.Factory data = new DefaultDataSource.Factory(getContext(), http);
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

    private void load(String link) {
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
        // Replaces everything, including a song queued as next.
        p.setMediaItem(MediaItem.fromUri(uri));
        p.prepare();
    }

    /** Queues (or, with an empty link, forgets) the song that follows the current one. */
    private void setNext(String link, String id) {
        if (player == null || player.getMediaItemCount() == 0) return;
        int current = player.getCurrentMediaItemIndex();
        int count = player.getMediaItemCount();
        if (count > current + 1) player.removeMediaItems(current + 1, count);
        if (link == null || link.isEmpty()) return;
        Uri uri = resolve(link);
        if (uri == null) return;
        player.addMediaItem(new MediaItem.Builder().setUri(uri).setMediaId(id).build());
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
                emit("ended", new JSObject());
            }
        }

        @Override
        public void onMediaItemTransition(MediaItem item, int reason) {
            if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || item == null) return;
            // Moved on to the queued song by itself: tell the app which one, then drop the finished one.
            JSObject data = new JSObject();
            data.put("id", item.mediaId);
            emit("advanced", data);
            main.post(() -> {
                if (player == null) return;
                int current = player.getCurrentMediaItemIndex();
                if (current > 0) player.removeMediaItems(0, current);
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
        }

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            // Paused by the system (a call, another app, headphones unplugged), not by the app: tell it.
            if (!playWhenReady && reason != Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) emit("paused", new JSObject());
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
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            main.removeCallbacks(ticker);
            emit("error", message(error.getErrorCodeName() + ": " + error.getMessage()));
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

    private static JSObject message(String text) {
        JSObject data = new JSObject();
        data.put("message", text);
        return data;
    }

    private void emit(String event, JSObject data) {
        JSObject out = new JSObject();
        out.put("event", event);
        out.put("data", data);
        notifyListeners("event", out);
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacks(ticker);
        if (player != null) {
            player.removeListener(listener);
            player.release();
            player = null;
        }
    }
}
