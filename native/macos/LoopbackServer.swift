import Foundation
import Network

/** The only HTTP surface is the immutable packaged site. No cookies, credentials,
 * filesystem APIs or native IPC are served over this listener. */
final class LoopbackServer {
    private let queue = DispatchQueue(label: "org.gandipackager.static-http")
    private var listener: NWListener?
    private var connections = [ObjectIdentifier: NWConnection]()
    private let token = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    private let root: URL
    private let preferredPort: UInt16?

    init(root: URL, preferredPort: UInt16? = nil) { self.root = root; self.preferredPort = preferredPort }

    func start(ready: @escaping (URL) -> Void, failed: @escaping () -> Void) throws {
        let parameters = NWParameters.tcp
        // Reuse the application's first successful origin so WebKit can reopen
        // its persistent storage. A port conflict must fail rather than silently
        // switching origins and making existing saves appear to have vanished.
        let port = preferredPort.flatMap { NWEndpoint.Port(rawValue: $0) } ?? .any
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
        let listener = try NWListener(using: parameters, on: port)
        self.listener = listener
        listener.stateUpdateHandler = { [weak self, weak listener] state in
            guard let self = self, let listener = listener else { return }
            if case .ready = state, let port = listener.port,
               let url = URL(string: "http://127.0.0.1:\(port.rawValue)/\(self.token)/index.html") {
                DispatchQueue.main.async { ready(url) }
            }
            if case .failed = state { DispatchQueue.main.async { failed() } }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self = self, let port = listener.port else { connection.cancel(); return }
            let id = ObjectIdentifier(connection)
            guard self.connections.count < 16 else { connection.cancel(); return }
            self.connections[id] = connection
            connection.stateUpdateHandler = { [weak self, weak connection] state in
                if case .cancelled = state { self?.connections.removeValue(forKey: id) }
                if case .failed = state { connection?.cancel() }
            }
            connection.start(queue: self.queue)
            let timeout = DispatchWorkItem { connection.cancel() }
            self.queue.asyncAfter(deadline: .now() + 10, execute: timeout)
            self.receive(connection, data: Data(), host: "127.0.0.1:\(port.rawValue)", timeout: timeout)
        }
        listener.start(queue: queue)
    }

    private func receive(_ connection: NWConnection, data: Data, host: String, timeout: DispatchWorkItem) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] chunk, _, complete, error in
            guard let self = self else { connection.cancel(); return }
            var accumulated = data
            if let chunk = chunk { accumulated.append(chunk) }
            if accumulated.count > 16384 { timeout.cancel(); self.send(.error(400), to: connection); return }
            if accumulated.range(of: Data("\r\n\r\n".utf8)) != nil {
                timeout.cancel()
                do {
                    let request = try StaticRequest.parse(accumulated, host: host, token: self.token)
                    self.send(StaticResponse.file(request, root: self.root), to: connection)
                } catch let failure as HTTPFailure { self.send(.error(failure.status), to: connection) }
                catch { self.send(.error(400), to: connection) }
            } else if complete || error != nil { timeout.cancel(); connection.cancel() }
            else { self.receive(connection, data: accumulated, host: host, timeout: timeout) }
        }
    }

    private func send(_ response: StaticResponse, to connection: NWConnection) {
        let timeout = DispatchWorkItem { connection.cancel() }
        queue.asyncAfter(deadline: .now() + 120, execute: timeout)
        connection.send(content: response.head, completion: .contentProcessed { error in
            if error != nil || response.body.isEmpty { timeout.cancel(); connection.cancel(); return }
            connection.send(content: response.body, completion: .contentProcessed { _ in timeout.cancel(); connection.cancel() })
        })
    }

    func stop() {
        queue.async { [weak self] in
            guard let self = self else { return }
            self.listener?.cancel(); self.listener = nil
            for connection in self.connections.values { connection.cancel() }
            self.connections.removeAll()
        }
    }
}
