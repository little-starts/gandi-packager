import Foundation

struct HTTPFailure: Error { let status: Int }

struct StaticRequest {
    let method: String
    let path: String
    let range: String?

    static func parse(_ data: Data, host: String, token: String) throws -> StaticRequest {
        guard data.count <= 16384, let source = String(data: data, encoding: .utf8),
              source.hasSuffix("\r\n\r\n") else { throw HTTPFailure(status: 400) }
        // Swift treats CRLF as one grapheme. Strip the two trailing empty
        // components, not four String characters (which would truncate Host).
        let lines = Array(source.components(separatedBy: "\r\n").dropLast(2))
        let first = lines[0].components(separatedBy: " ")
        guard first.count == 3, ["HTTP/1.1", "HTTP/1.0"].contains(first[2]) else { throw HTTPFailure(status: 400) }
        guard ["GET", "HEAD"].contains(first[0]) else { throw HTTPFailure(status: 405) }
        var headers = [String: String]()
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789!#$%&'*+-.^_`|~")
        for line in lines.dropFirst() {
            guard let separator = line.firstIndex(of: ":") else { throw HTTPFailure(status: 400) }
            let name = String(line[..<separator]).lowercased()
            let value = String(line[line.index(after: separator)...]).trimmingCharacters(in: .whitespaces)
            guard !name.isEmpty, name.unicodeScalars.allSatisfy({ allowed.contains($0) }), headers[name] == nil,
                  !value.unicodeScalars.contains(where: { $0.value < 32 && $0.value != 9 || $0.value == 127 })
            else { throw HTTPFailure(status: 400) }
            headers[name] = value
        }
        guard headers["host"] == host, headers["origin"] == nil || headers["origin"] == "http://" + host
        else { throw HTTPFailure(status: 403) }
        guard headers["transfer-encoding"] == nil, headers["content-length"] == nil || headers["content-length"] == "0"
        else { throw HTTPFailure(status: 400) }
        let target = first[1].components(separatedBy: "?")[0]
        guard !target.contains("#"), target.hasPrefix("/" + token + "/"),
              let decoded = String(target.dropFirst(token.count + 2)).removingPercentEncoding
        else { throw HTTPFailure(status: 404) }
        let path = decoded.isEmpty ? "index.html" : decoded
        guard !path.contains("\\"), !path.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }),
              path.components(separatedBy: "/").allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
        else { throw HTTPFailure(status: 404) }
        return StaticRequest(method: first[0], path: path, range: headers["range"])
    }
}

struct StaticResponse {
    let status: Int
    let headers: [String: String]
    let body: Data
    let length: Int

    var head: Data {
        let reason = [200: "OK", 206: "Partial Content", 400: "Bad Request", 403: "Forbidden",
                      404: "Not Found", 405: "Method Not Allowed", 408: "Request Timeout",
                      416: "Range Not Satisfiable", 503: "Service Unavailable"][status] ?? "Error"
        let fields = ["Connection": "close", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                      "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer",
                      "Content-Length": String(length)].merging(headers) { _, new in new }
        return Data(("HTTP/1.1 \(status) \(reason)\r\n" + fields.keys.sorted().map { "\($0): \(fields[$0]!)\r\n" }.joined() + "\r\n").utf8)
    }

    static func error(_ status: Int, headers: [String: String] = [:]) -> StaticResponse {
        StaticResponse(status: status, headers: headers, body: Data(), length: 0)
    }

    static func file(_ request: StaticRequest, root: URL) -> StaticResponse {
        let base = root.standardizedFileURL.resolvingSymlinksInPath()
        let url = base.appendingPathComponent(request.path).standardizedFileURL.resolvingSymlinksInPath()
        guard url.path.hasPrefix(base.path + "/"),
              (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
              let bytes = try? Data(contentsOf: url, options: .mappedIfSafe) else { return .error(404) }
        let mime = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "cjs": "text/javascript; charset=utf-8",
                    "json": "application/json", "css": "text/css; charset=utf-8", "wasm": "application/wasm", "svg": "image/svg+xml",
                    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif",
                    "woff": "font/woff", "woff2": "font/woff2", "mp3": "audio/mpeg", "wav": "audio/wav", "ogg": "audio/ogg",
                    "mp4": "video/mp4", "webm": "video/webm", "txt": "text/plain; charset=utf-8", "sb3": "application/zip"]
        var headers = ["Content-Type": mime[url.pathExtension.lowercased()] ?? "application/octet-stream", "Accept-Ranges": "bytes"]
        if request.path == "index.html" { headers["Content-Security-Policy"] = "frame-ancestors 'none'" }
        var lower = 0, upper = bytes.count, status = 200
        if let range = request.range {
            guard range.hasPrefix("bytes="), !range.contains(",") else { return .error(416, headers: ["Content-Range": "bytes */\(bytes.count)"]) }
            let parts = range.dropFirst(6).components(separatedBy: "-")
            func number(_ value: String) -> Int? {
                guard !value.isEmpty, value.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { return nil }
                return Int(value)
            }
            guard parts.count == 2, bytes.count > 0 else { return .error(416, headers: ["Content-Range": "bytes */\(bytes.count)"]) }
            if parts[0].isEmpty {
                guard let count = number(parts[1]), count > 0 else { return .error(416, headers: ["Content-Range": "bytes */\(bytes.count)"]) }
                lower = max(0, bytes.count - count)
            } else {
                guard let start = number(parts[0]), start < bytes.count else { return .error(416, headers: ["Content-Range": "bytes */\(bytes.count)"]) }
                lower = start
                if !parts[1].isEmpty {
                    guard let end = number(parts[1]), end >= start else { return .error(416, headers: ["Content-Range": "bytes */\(bytes.count)"]) }
                    upper = end >= bytes.count - 1 ? bytes.count : end + 1
                }
            }
            status = 206; headers["Content-Range"] = "bytes \(lower)-\(upper - 1)/\(bytes.count)"
        }
        return StaticResponse(status: status, headers: headers,
                              body: request.method == "HEAD" ? Data() : lower == 0 && upper == bytes.count ? bytes : bytes.subdata(in: lower..<upper), length: upper - lower)
    }
}
