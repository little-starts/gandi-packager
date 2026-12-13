import Foundation

/// Foundation-only request resolution for the packaged `www/` directory.
/// Kept free of UIKit/WebKit so it can be unit-tested on any macOS host.
enum LocalResource {
    static let scheme = "gandi-app"
    static let host = "local"
    static var entry: URL { URL(string: "\(scheme)://\(host)/index.html")! }

    /// Map a request URL to a regular file below `root`, or nil when it must be refused.
    static func resolve(_ url: URL?, root: URL) -> URL? {
        guard let url = url, url.scheme?.lowercased() == scheme, url.host?.lowercased() == host,
              url.user == nil, url.password == nil, url.port == nil else { return nil }
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        // URLComponents.path is already percent-decoded; reject anything ambiguous.
        var path = components.path
        if path.hasPrefix("/") { path.removeFirst() }
        if path.isEmpty { path = "index.html" }
        guard path.count <= 1024, !path.contains("\\"),
              !path.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }),
              path.components(separatedBy: "/").allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
        else { return nil }
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        let file = base.appendingPathComponent(path).standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(base.path + "/"),
              (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { return nil }
        return file
    }

    static func mimeType(_ file: URL) -> String {
        let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8",
                     "cjs": "text/javascript; charset=utf-8", "json": "application/json", "css": "text/css; charset=utf-8",
                     "wasm": "application/wasm", "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
                     "webp": "image/webp", "gif": "image/gif", "woff": "font/woff", "woff2": "font/woff2", "ttf": "font/ttf", "otf": "font/otf",
                     "mp3": "audio/mpeg", "wav": "audio/wav", "ogg": "audio/ogg", "m4a": "audio/mp4", "mp4": "video/mp4", "webm": "video/webm",
                     "txt": "text/plain; charset=utf-8", "sb3": "application/zip", "zip": "application/zip"]
        return types[file.pathExtension.lowercased()] ?? "application/octet-stream"
    }

    /// Parse a single `bytes=` range against a body length. nil means "serve the whole body".
    static func range(_ header: String?, length: Int) -> Range<Int>?? {
        guard let header = header else { return .some(nil) }
        guard header.hasPrefix("bytes="), !header.contains(","), length > 0 else { return nil }
        let parts = header.dropFirst(6).components(separatedBy: "-")
        func number(_ value: String) -> Int? {
            guard !value.isEmpty, value.count <= 18, value.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { return nil }
            return Int(value)
        }
        guard parts.count == 2 else { return nil }
        if parts[0].isEmpty {
            guard let count = number(parts[1]), count > 0 else { return nil }
            return .some(max(0, length - count)..<length)
        }
        guard let start = number(parts[0]), start < length else { return nil }
        if parts[1].isEmpty { return .some(start..<length) }
        guard let end = number(parts[1]), end >= start else { return nil }
        return .some(start..<min(length, end + 1))
    }
}

/// Runtime settings written by the packager next to the executable.
struct ShellSettings: Decodable {
    let title: String
    let width: Int
    let height: Int
    let orientation: String
    let fullscreen: Bool

    static func load(_ data: Data) -> ShellSettings? {
        guard data.count <= 16384, let value = try? JSONDecoder().decode(ShellSettings.self, from: data),
              (1...4096).contains(value.width), (1...4096).contains(value.height),
              ["landscape", "portrait", "unspecified"].contains(value.orientation) else { return nil }
        return value
    }
}

enum NativeCommand: Equatable {
    case state, fullscreen(Bool), orientation(String), unsupported

    static func decode(_ body: Any) -> NativeCommand? {
        guard let value = body as? [String: Any], Set(value.keys) == Set(["operation", "payload"]),
              let operation = value["operation"] as? String else { return nil }
        if operation == "app.state", value["payload"] is NSNull { return .state }
        if operation == "app.fullscreen", let input = value["payload"] as? [String: Any], input.count == 1,
           let enabled = input["enabled"] as? NSNumber, CFGetTypeID(enabled) == CFBooleanGetTypeID() { return .fullscreen(enabled.boolValue) }
        if operation == "app.orientation", let input = value["payload"] as? [String: Any], input.count == 1,
           let mode = input["mode"] as? String, ["landscape", "portrait", "auto"].contains(mode) { return .orientation(mode) }
        return .unsupported
    }
}
