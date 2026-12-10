import Foundation
import CoreFoundation

struct NativeCaller {
    let mainFrame: Bool
    let document: URL?
    let scheme: String
    let host: String
    let port: Int

    func accepts(_ entry: URL) -> Bool {
        mainFrame && document == entry && scheme == "http" && host == "127.0.0.1" && port == entry.port
    }
}

enum NativeCommand {
    case state, close, fullscreen(Bool), unsupported

    static func decode(_ body: Any) -> NativeCommand? {
        guard let value = body as? [String: Any], Set(value.keys) == Set(["operation", "payload"]),
              let operation = value["operation"] as? String else { return nil }
        if operation == "app.state", value["payload"] is NSNull { return .state }
        if operation == "app.close", value["payload"] is NSNull { return .close }
        if operation == "app.fullscreen", let input = value["payload"] as? [String: Any], input.count == 1,
           let enabled = input["enabled"] as? NSNumber, CFGetTypeID(enabled) == CFBooleanGetTypeID() { return .fullscreen(enabled.boolValue) }
        return .unsupported
    }
}
