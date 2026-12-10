import Foundation

@main struct StaticHTTPTests {
    static func main() throws {
        var checks = 0
        func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
            precondition(condition(), message); checks += 1
        }
        let host = "127.0.0.1:51000", token = "session-test"
        func request(_ path: String = "/session-test/index.html", method: String = "GET", headers: String = "", host override: String? = nil) -> Data {
            Data("\(method) \(path) HTTP/1.1\r\nHost: \(override ?? host)\r\n\(headers)\r\n".utf8)
        }
        func rejected(_ data: Data, _ status: Int) {
            do { _ = try StaticRequest.parse(data, host: host, token: token); preconditionFailure("Invalid request was accepted") }
            catch let error as HTTPFailure { expect(error.status == status, "Wrong rejection status") }
            catch { preconditionFailure("Unstructured HTTP rejection") }
        }
        let parsed = try StaticRequest.parse(request(), host: host, token: token)
        expect(parsed.path == "index.html", "Entry path")
        let directory = try StaticRequest.parse(request("/session-test/"), host: host, token: token)
        let encoded = try StaticRequest.parse(request("/session-test/a%20b.js?version=1"), host: host, token: token)
        expect(directory.path == "index.html", "Directory entry")
        expect(encoded.path == "a b.js", "Encoded resource")
        rejected(request(host: "localhost:51000"), 403)
        rejected(request(host: "attacker.invalid"), 403)
        rejected(request(headers: "Origin: null\r\n"), 403)
        rejected(request(headers: "Origin: https://other.invalid\r\n"), 403)
        _ = try StaticRequest.parse(request(headers: "Origin: http://\(host)\r\n"), host: host, token: token)
        rejected(request("/wrong/index.html"), 404)
        for path in ["../private", "%2e%2e/private", "x/../private", "%00", "a%5cb", "/absolute", "a//b", "a/%zz", "index.html#fragment"] {
            rejected(request("/session-test/" + path), 404)
        }
        rejected(request(method: "POST"), 405)
        rejected(request(headers: "Host: \(host)\r\n"), 400)
        rejected(request(headers: "Content-Length: 2\r\n"), 400)
        rejected(request(headers: "Transfer-Encoding: chunked\r\n"), 400)
        rejected(request(headers: " Bad: folded\r\n"), 400)
        rejected(request(headers: "Bad: forbidden\u{1}\r\n"), 400)
        rejected(request() + request(), 400)
        rejected(Data(repeating: 65, count: 16385), 400)
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("block-static-test-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        try Data("0123456789".utf8).write(to: root.appendingPathComponent("index.html"))
        try Data([0, 97, 115, 109]).write(to: root.appendingPathComponent("module.wasm"))
        func serve(_ method: String = "GET", _ range: String? = nil, path: String = "index.html") -> StaticResponse {
            StaticResponse.file(StaticRequest(method: method, path: path, range: range), root: root)
        }
        let whole = serve()
        expect(whole.status == 200 && whole.length == 10 && String(data: whole.body, encoding: .utf8) == "0123456789", "Whole response")
        expect(String(data: whole.head, encoding: .utf8)!.contains("Content-Length: 10\r\n"), "Length header")
        expect(whole.headers["Content-Security-Policy"] == "frame-ancestors 'none'", "Outer host cannot be framed")
        let head = serve("HEAD"); expect(head.body.isEmpty && head.length == 10, "HEAD length")
        let partial = serve("GET", "bytes=2-4")
        expect(partial.status == 206 && String(data: partial.body, encoding: .utf8) == "234", "Inclusive range")
        expect(partial.headers["Content-Range"] == "bytes 2-4/10", "Range header")
        expect(String(data: serve("GET", "bytes=-3").body, encoding: .utf8) == "789", "Suffix range")
        expect(String(data: serve("GET", "bytes=8-").body, encoding: .utf8) == "89", "Open range")
        expect(serve("GET", "bytes=0-999").length == 10, "Clamped range")
        expect(serve("HEAD", "bytes=1-2").length == 2 && serve("HEAD", "bytes=1-2").body.isEmpty, "HEAD range")
        for range in ["bytes=10-", "bytes=4-2", "bytes=-0", "bytes=0-1,4-5", "bytes=9999999999999999999999999-", "items=1-2", "bytes=+1-2"] {
            expect(serve("GET", range).status == 416, "Invalid range: " + range)
        }
        expect(serve(path: "missing").status == 404, "No directory listing")
        expect(serve(path: "module.wasm").headers["Content-Type"] == "application/wasm", "WASM MIME")
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("outside"), withDestinationURL: root.deletingLastPathComponent())
        expect(serve(path: "outside/anything").status == 404, "Symlink escape")
        let entry = URL(string: "http://127.0.0.1:51000/session-test/index.html")!
        func caller(_ main: Bool = true, _ url: URL? = nil, _ scheme: String = "http", _ host: String = "127.0.0.1", _ port: Int = 51000) -> NativeCaller {
            NativeCaller(mainFrame: main, document: url ?? entry, scheme: scheme, host: host, port: port)
        }
        expect(caller().accepts(entry), "Trusted host frame")
        expect(!caller(false).accepts(entry), "Subframe IPC rejected")
        expect(!caller(true, URL(string: "http://127.0.0.1:51000/other/index.html")).accepts(entry), "Wrong document IPC rejected")
        expect(!caller(true, URL(string: entry.absoluteString + "?other=1")).accepts(entry), "Altered entry IPC rejected")
        expect(!caller(true, nil, "file").accepts(entry), "File IPC rejected")
        expect(!caller(true, nil, "http", "localhost").accepts(entry), "Wrong origin IPC rejected")
        expect(!caller(true, nil, "http", "127.0.0.1", 51001).accepts(entry), "Wrong port IPC rejected")
        guard case .state? = NativeCommand.decode(["operation": "app.state", "payload": NSNull()]) else { preconditionFailure("State command") }
        guard case .close? = NativeCommand.decode(["operation": "app.close", "payload": NSNull()]) else { preconditionFailure("Close command") }
        guard case .fullscreen(true)? = NativeCommand.decode(["operation": "app.fullscreen", "payload": ["enabled": true]]) else { preconditionFailure("Fullscreen command") }
        expect(NativeCommand.decode(["operation": "app.close", "payload": NSNull(), "extra": true]) == nil, "Unknown bridge fields rejected")
        for payload in [["enabled": 1], ["enabled": "true"], ["enabled": true, "extra": 1], NSNull()] as [Any] {
            guard case .unsupported? = NativeCommand.decode(["operation": "app.fullscreen", "payload": payload]) else { preconditionFailure("Malformed fullscreen command accepted") }
        }
        guard case .unsupported? = NativeCommand.decode(["operation": "app.unknown", "payload": NSNull()]) else { preconditionFailure("Unknown commands must remain unavailable") }
        print("WKWebView Foundation HTTP checks passed: \(checks). No application/window launched.")
    }
}
