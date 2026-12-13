import Foundation
import WebKit

/// Serves the packaged `www/` directory under gandi-app://local/ so pages load
/// with a real origin instead of file:// (which blocks fetch/XHR of local files).
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    private let root: URL
    private var stopped = Set<ObjectIdentifier>()
    init(root: URL) { self.root = root }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        guard let url = task.request.url, let file = LocalResource.resolve(url, root: root),
              let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            respond(task, id: id, url: task.request.url, status: 404, headers: [:], body: Data()); return
        }
        var headers = ["Content-Type": LocalResource.mimeType(file), "Cache-Control": "no-store",
                       "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes"]
        guard let range = LocalResource.range(task.request.value(forHTTPHeaderField: "Range"), length: data.count) else {
            headers["Content-Range"] = "bytes */\(data.count)"
            respond(task, id: id, url: url, status: 416, headers: headers, body: Data()); return
        }
        if let range = range {
            headers["Content-Range"] = "bytes \(range.lowerBound)-\(range.upperBound - 1)/\(data.count)"
            respond(task, id: id, url: url, status: 206, headers: headers, body: data.subdata(in: range))
        } else {
            respond(task, id: id, url: url, status: 200, headers: headers, body: task.request.httpMethod == "HEAD" ? Data() : data)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { stopped.insert(ObjectIdentifier(task)) }

    private func respond(_ task: WKURLSchemeTask, id: ObjectIdentifier, url: URL?, status: Int, headers: [String: String], body: Data) {
        guard !stopped.contains(id) else { stopped.remove(id); return }
        var fields = headers; fields["Content-Length"] = String(body.count)
        guard let url = url, let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: fields) else {
            task.didFailWithError(URLError(.badURL)); return
        }
        task.didReceive(response)
        if !body.isEmpty { task.didReceive(body) }
        task.didFinish()
    }
}
