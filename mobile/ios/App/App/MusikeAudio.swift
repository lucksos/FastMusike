import AVFoundation
import Capacitor
import WebKit

/// Plays audio natively, so the music doesn't go through the web view's media stack.
///
/// WKWebView hands media to a separate process that YouTube cuts off after a few hundred kilobytes: the element
/// just pauses, with no error, about fifteen seconds in. AVPlayer uses the app's own network stack instead, which
/// reads the same URL from beginning to end. The web app drives it through the `musikeAudio` handler and gets
/// `window.__musikeAudioEvent(...)` back, so the player code doesn't have to know the difference.
///
/// FastMusike: with the screen off, iOS suspends the web view's JavaScript. So, as on Android
/// (MusikeAudioPlugin.java), this side doesn't depend on it to keep the music going:
/// - the app hands over the next few songs ahead of time, with their title, artist and cover (`queue`); the player
///   moves through them by itself and keeps the song before the current one for "previous";
/// - the lock screen, Control Center and headphone buttons are answered here first (`handle`, called by
///   MusikePlayback); the app learns about them from the usual events (`playing`, `paused`, `seeked`, `advanced`)
///   whenever its JavaScript runs again. Only what needs the app (the end of the queue, radio, repeat) goes to it;
/// - the lock screen shows the new song as soon as the player moves on.
final class MusikeAudio: NSObject, WKScriptMessageHandler {
    /// A song the player knows: its stream and what the lock screen shows for it.
    struct Song {
        let id: String
        let url: String
        let title: String
        let artist: String
        let album: String
        let artwork: String
        let duration: Double

        init(url: String, fields: [String: Any]?) {
            let f = fields ?? [:]
            self.url = url
            id = f["id"] as? String ?? ""
            title = f["title"] as? String ?? ""
            artist = f["artist"] as? String ?? ""
            album = f["album"] as? String ?? ""
            artwork = f["artwork"] as? String ?? ""
            duration = (f["duration"] as? NSNumber)?.doubleValue ?? 0
        }
    }

    private weak var webView: WKWebView?
    /// The lock screen: told about new songs and play/pause natively.
    weak var playback: MusikePlayback?
    /// Durations as YouTube reported them, by stream URL. AVPlayer often guesses twice the real length for these
    /// audio-only streams, which would show a seven-minute song as fourteen.
    private static var knownDurations: [String: Double] = [:]
    private var player: AVPlayer?
    private var item: AVPlayerItem?
    private var knownDuration: Double?
    /// The browser identity each YouTube client presents ("VISIONOS" -> its user agent), sent by the web app. A stream
    /// is played with the identity of the client that asked for it (its URL's c= parameter): YouTube refuses the audio
    /// when they differ.
    private var clientAgents: [String: String] = [:]
    /// Set once the real end was reported, so a padded stream doesn't end a second time.
    private var ended = false
    private var ticker: Any?
    private var statusObservation: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?
    private var volume: Float = 1
    private var muted = false

    private var current: Song?
    private var upcoming: [Song] = []
    private var previous: Song?

    func attach(_ webView: WKWebView?) {
        self.webView = webView
    }

    static func remember(url: String, duration: Double) {
        guard duration > 0 else { return }
        knownDurations[url] = duration
        if knownDurations.count > 40 { knownDurations.removeAll() }
    }

    // MARK: - What the web app sends

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "musikeAudio",
              let body = message.body as? [String: Any],
              let command = body["cmd"] as? String
        else { return }

        switch command {
        case "load":
            let url = body["url"] as? String ?? ""
            var fields = body["meta"] as? [String: Any] ?? [:]
            if fields["id"] == nil { fields["id"] = body["id"] as? String ?? "" }
            current = url.isEmpty ? nil : Song(url: url, fields: fields)
            upcoming = []
            previous = nil
            load(url, startAt: body["startAt"] as? Double ?? 0)
        case "queue":
            setQueue(body["items"] as? [[String: Any]] ?? [], after: body["after"] as? String ?? "")
        case "next":
            // Older form: one song.
            let url = body["url"] as? String ?? ""
            setQueue(url.isEmpty ? [] : [["url": url, "id": body["id"] as? String ?? ""]], after: "")
        case "play":
            play()
        case "pause":
            player?.pause()
            showState()
        case "seek":
            seek(body["to"] as? Double ?? 0)
        case "volume":
            volume = Float(body["value"] as? Double ?? 1)
            player?.volume = volume
        case "muted":
            muted = body["value"] as? Bool ?? false
            player?.isMuted = muted
        case "agents":
            if let agents = body["clientAgents"] as? [String: String] { clientAgents = agents }
        default:
            break
        }
    }

    /// The songs after the current one, in order. Meant to follow another song: the player moved on since (and its
    /// news is still on the way to the app), so this list is stale; the app sends a fresh one when it catches up.
    private func setQueue(_ items: [[String: Any]], after: String) {
        if !after.isEmpty, let current, current.id != after { return }
        upcoming = items.compactMap { fields in
            guard let url = fields["url"] as? String, !url.isEmpty else { return nil }
            return Song(url: url, fields: fields)
        }
    }

    // MARK: - The lock screen's buttons, answered here

    /// True when the player did it on its own; false passes the button on to the app.
    func handle(_ action: String, position: Double?) -> Bool {
        guard let player, current != nil else { return false }
        let playing = player.rate != 0
        switch action {
        case "play":
            // At the very end of the queue, what plays next (repeat, radio) is the app's call.
            if ended && upcoming.isEmpty { return false }
            play()
            return true
        case "pause":
            player.pause()
            emit("paused")
            showState()
            return true
        case "toggle":
            if playing {
                player.pause()
                emit("paused")
                showState()
                return true
            }
            if ended && upcoming.isEmpty { return false }
            play()
            return true
        case "seek":
            guard let position else { return false }
            seek(position)
            return true
        case "next":
            // Repeat one queues the same song again: "next" there means the next song in the list, the app's call.
            guard let next = upcoming.first, next.id != current?.id else { return false }
            advance()
            return true
        case "previous":
            if CMTimeGetSeconds(player.currentTime()) > 3 {
                seek(0)
                return true
            }
            guard let back = previous, let now = current else { return false }
            upcoming.insert(now, at: 0)
            previous = nil
            moveTo(back)
            return true
        default:
            return false
        }
    }

    /// On to the next queued song: at the end of one, or by the lock screen's "next".
    private func advance() {
        guard let next = upcoming.first else { return }
        upcoming.removeFirst()
        previous = current
        moveTo(next)
    }

    private func moveTo(_ song: Song) {
        current = song
        load(song.url, startAt: 0)
        play()
        playback?.showTrack(song)
        emit("advanced", ["id": song.id])
    }

    // MARK: - Playback

    /// What AVPlayer should open: the stream, or the file of a song kept offline (addressed by the app as a web view
    /// URL, see web/src/native/files.ts).
    private func resolve(_ link: String) -> URL? {
        let marker = "/_fastmusike_offline_/"
        if let range = link.range(of: marker) {
            let encoded = String(link[range.upperBound...])
            guard let path = encoded.removingPercentEncoding else { return nil }
            return MusikeFiles.locate(path)
        }
        return URL(string: link)
    }

    /// The identity to fetch a stream with: its client's (the URL's c=), else the YouTube iOS app's (the native resolver).
    private func agent(for url: URL) -> String {
        let client = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "c" }?.value
        if let client, let agent = clientAgents[client] { return agent }
        return "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)"
    }

    private func load(_ link: String, startAt: Double) {
        tearDown()
        guard !link.isEmpty, let url = resolve(link) else {
            emit("error", ["message": link.isEmpty ? "No stream" : "Offline file missing"])
            return
        }
        let asset = url.isFileURL
            ? AVURLAsset(url: url)
            : AVURLAsset(url: url, options: [
                "AVURLAssetHTTPHeaderFieldsKey": ["User-Agent": agent(for: url)],
            ])
        let newItem = AVPlayerItem(asset: asset)
        knownDuration = Self.knownDurations[link] ?? (current?.url == link && (current?.duration ?? 0) > 0 ? current?.duration : nil)
        // Keep a visible amount ahead of the playhead, so the buffered part of the progress bar means something.
        newItem.preferredForwardBufferDuration = 30
        ended = false
        let newPlayer = AVPlayer(playerItem: newItem)
        newPlayer.automaticallyWaitsToMinimizeStalling = true
        newPlayer.volume = volume
        newPlayer.isMuted = muted
        player = newPlayer
        item = newItem

        statusObservation = newItem.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
            guard let self else { return }
            switch item.status {
            case .readyToPlay:
                let seconds = CMTimeGetSeconds(item.duration)
                self.emit("ready", ["duration": self.duration(from: seconds)])
                if startAt > 0 { self.seek(startAt) }
            case .failed:
                self.emit("error", ["message": item.error?.localizedDescription ?? "Playback failed"])
            default:
                break
            }
        }
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: newItem, queue: .main
        ) { [weak self] _ in
            self?.finished()
        }
        ticker = newPlayer.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] time in
            guard let self, let item = self.item else { return }
            let position = CMTimeGetSeconds(time)
            self.emit("time", [
                "position": position,
                "duration": self.duration(from: CMTimeGetSeconds(item.duration)),
                "buffered": self.bufferedEnd(),
            ])
            // These audio streams carry silence past the song, and AVPlayer only calls it finished at the very end
            // of the file. The track really ends where YouTube says it does.
            if let known = self.knownDuration, !self.ended, position >= known - 0.5 {
                self.finished()
            }
        }
    }

    /// The song ended: the next queued one starts right away; with none queued, the app decides.
    private func finished() {
        guard !ended else { return }
        ended = true
        if !upcoming.isEmpty {
            advance()
            return
        }
        player?.pause()
        showState()
        emit("ended")
    }

    private func duration(from measured: Double) -> Double {
        if let knownDuration { return knownDuration }
        return measured.isFinite ? measured : 0
    }

    private func play() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default)
        try? session.setActive(true)
        if ended {
            ended = false
            player?.seek(to: .zero)
        }
        player?.play()
        emit("playing")
        showState()
    }

    private func seek(_ to: Double) {
        guard let player else { return }
        player.seek(
            to: CMTime(seconds: max(0, to), preferredTimescale: 600),
            toleranceBefore: .zero,
            toleranceAfter: .zero
        ) { [weak self] finished in
            guard finished else { return }
            // AVPlayer reports the old position until the seek lands; the web side waits for this.
            self?.emit("seeked", ["position": to])
            self?.showState()
        }
    }

    /// Keeps the lock screen's play/pause and clock right, also while the app's JavaScript is asleep.
    private func showState() {
        guard let player else { return }
        let position = CMTimeGetSeconds(player.currentTime())
        let total = duration(from: item.map { CMTimeGetSeconds($0.duration) } ?? 0)
        playback?.showState(playing: player.rate != 0, position: position.isFinite ? position : 0, duration: total)
    }

    private func bufferedEnd() -> Double {
        guard let range = item?.loadedTimeRanges.last?.timeRangeValue else { return 0 }
        return CMTimeGetSeconds(CMTimeAdd(range.start, range.duration))
    }

    private func tearDown() {
        if let ticker { player?.removeTimeObserver(ticker) }
        ticker = nil
        statusObservation = nil
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil
        player?.pause()
        player = nil
        item = nil
    }

    private func emit(_ event: String, _ payload: [String: Any] = [:]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else { return }
        let js = "window.__musikeAudioEvent && window.__musikeAudioEvent('\(event)', \(json))"
        if Thread.isMainThread {
            webView?.evaluateJavaScript(js)
        } else {
            DispatchQueue.main.async { [weak self] in self?.webView?.evaluateJavaScript(js) }
        }
    }
}
