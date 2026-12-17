import Capacitor
import Foundation

/// FastMusike: the files of songs kept for offline listening on the iPhone (the same contract as Android's
/// MusikeFilesPlugin.java, see web/src/native/files.ts). They live in the app's private storage
/// (Application Support/FastMusike/offline), left out of iCloud backups since they can be downloaded again.
/// The iPhone has one storage, so there is one "volume" and nothing to move between.
@objc(MusikeFiles)
public class MusikeFiles: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MusikeFiles"
    public let jsName = "MusikeFiles"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "volumes", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exists", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "move", returnType: CAPPluginReturnPromise),
    ]

    /// YouTube slows down long single requests: songs come in 2 MB ranges, as on Android.
    private static let chunk: Int64 = 2 * 1024 * 1024
    private static let cancelledLock = NSLock()
    private static var cancelled = Set<String>()

    static var folder: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var dir = base.appendingPathComponent("FastMusike/offline", isDirectory: true)
        if !FileManager.default.fileExists(atPath: dir.path) {
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? dir.setResourceValues(values)
        }
        return dir
    }

    /// The offline song a saved path points to. Found by its file name: the app's folder gets a new path when the
    /// app is installed again (as every SideStore or Sideloadly update does), so the saved absolute path may be an old one.
    static func locate(_ path: String) -> URL? {
        let name = URL(fileURLWithPath: path).lastPathComponent
        guard name.range(of: "^[A-Za-z0-9_-]{11}\\.m4a$", options: .regularExpression) != nil else { return nil }
        let file = folder.appendingPathComponent(name)
        return FileManager.default.fileExists(atPath: file.path) ? file : nil
    }

    /// Whether a path is one of the offline songs (the player only opens those).
    static func isOfflineFile(_ path: String) -> Bool {
        locate(path) != nil
    }

    @objc func volumes(_ call: CAPPluginCall) {
        let values = try? Self.folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey])
        call.resolve([
            "volumes": [[
                "index": 0,
                "path": Self.folder.path,
                "removable": false,
                "free": values?.volumeAvailableCapacityForImportantUsage ?? 0,
                "total": values?.volumeTotalCapacity ?? 0,
            ]],
        ])
    }

    @objc func download(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil,
              let address = call.getString("url"), address.hasPrefix("https://"), let url = URL(string: address)
        else {
            call.reject("Invalid download")
            return
        }
        let userAgent = call.getString("userAgent")
        Self.setCancelled(id, false)
        Task {
            // AAC in an MP4 container: what the iPhone's streams are, and what AVPlayer opens by its extension.
            let target = Self.folder.appendingPathComponent("\(id).m4a")
            let part = Self.folder.appendingPathComponent("\(id).part")
            do {
                let size = try await self.fetch(id: id, url: url, userAgent: userAgent, to: part)
                try? FileManager.default.removeItem(at: target)
                try FileManager.default.moveItem(at: part, to: target)
                call.resolve(["path": target.path, "size": size])
            } catch DownloadError.expired {
                try? FileManager.default.removeItem(at: part)
                call.reject("The stream address expired", "expired")
            } catch DownloadError.cancelled {
                try? FileManager.default.removeItem(at: part)
                call.reject("Cancelled", "cancelled")
            } catch {
                try? FileManager.default.removeItem(at: part)
                call.reject(error.localizedDescription, "failed")
            }
            Self.setCancelled(id, false)
        }
    }

    private enum DownloadError: Error {
        case expired
        case cancelled
        case http(Int)
    }

    private static func setCancelled(_ id: String, _ on: Bool) {
        cancelledLock.lock()
        if on { cancelled.insert(id) } else { cancelled.remove(id) }
        cancelledLock.unlock()
    }

    private static func isCancelled(_ id: String) -> Bool {
        cancelledLock.lock()
        defer { cancelledLock.unlock() }
        return cancelled.contains(id)
    }

    private func fetch(id: String, url: URL, userAgent: String?, to part: URL) async throws -> Int64 {
        FileManager.default.createFile(atPath: part.path, contents: nil)
        let out = try FileHandle(forWritingTo: part)
        defer { try? out.close() }
        var total: Int64 = -1
        var pos: Int64 = 0
        var lastReport = Date.distantPast
        while total < 0 || pos < total {
            if Self.isCancelled(id) { throw DownloadError.cancelled }
            var end = pos + Self.chunk - 1
            if total > 0 { end = min(end, total - 1) }
            var request = URLRequest(url: url, timeoutInterval: 30)
            request.setValue("bytes=\(pos)-\(end)", forHTTPHeaderField: "Range")
            if let userAgent { request.setValue(userAgent, forHTTPHeaderField: "User-Agent") }
            var attempt = 0
            while true {
                do {
                    let (data, response) = try await URLSession.shared.data(for: request)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    if status == 403 || status == 410 { throw DownloadError.expired }
                    guard status == 200 || status == 206 else { throw DownloadError.http(status) }
                    if status == 200 {
                        // The whole file at once: start over with it.
                        try out.truncate(atOffset: 0)
                        pos = 0
                        total = Int64(data.count)
                    } else if total < 0,
                              let range = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Range"),
                              let slash = range.lastIndex(of: "/"),
                              let size = Int64(range[range.index(after: slash)...].trimmingCharacters(in: .whitespaces))
                    {
                        total = size
                    }
                    try out.seek(toOffset: UInt64(pos))
                    out.write(data)
                    pos += Int64(data.count)
                    if data.isEmpty && total < 0 { total = pos }
                    break
                } catch DownloadError.expired {
                    throw DownloadError.expired
                } catch {
                    attempt += 1
                    if attempt >= 4 { throw error }
                    try await Task.sleep(nanoseconds: UInt64(1_500_000_000) * UInt64(attempt))
                }
            }
            if total < 0 { total = pos }
            if Date().timeIntervalSince(lastReport) > 0.3 {
                lastReport = Date()
                notifyListeners("progress", data: ["id": id, "received": pos, "total": total])
            }
        }
        notifyListeners("progress", data: ["id": id, "received": pos, "total": total])
        return pos
    }

    @objc func cancel(_ call: CAPPluginCall) {
        if let id = call.getString("id") { Self.setCancelled(id, true) }
        call.resolve()
    }

    @objc func remove(_ call: CAPPluginCall) {
        if let path = call.getString("path"), let file = Self.locate(path) {
            try? FileManager.default.removeItem(at: file)
        }
        call.resolve()
    }

    @objc func exists(_ call: CAPPluginCall) {
        let paths = call.getArray("paths", String.self) ?? []
        call.resolve(["exists": paths.map { Self.isOfflineFile($0) }])
    }

    @objc func move(_ call: CAPPluginCall) {
        // One storage on the iPhone: the song stays where it is.
        call.resolve(["path": call.getString("path") ?? ""])
    }
}
