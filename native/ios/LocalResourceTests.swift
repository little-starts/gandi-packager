import Foundation

@main struct LocalResourceTests {
    static func main() throws {
        var checks = 0
        func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
            precondition(condition(), message); checks += 1
        }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("gandi-ios-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: root.appendingPathComponent("www/assets"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let www = root.appendingPathComponent("www", isDirectory: true)
        try Data("<!doctype html>".utf8).write(to: www.appendingPathComponent("index.html"))
        try Data("a".utf8).write(to: www.appendingPathComponent("assets/a b.js"))
        try Data("secret".utf8).write(to: root.appendingPathComponent("secret.txt"))

        expect(LocalResource.resolve(LocalResource.entry, root: www)?.lastPathComponent == "index.html", "Entry")
        expect(LocalResource.resolve(URL(string: "gandi-app://local/"), root: www)?.lastPathComponent == "index.html", "Directory entry")
        expect(LocalResource.resolve(URL(string: "gandi-app://local/assets/a%20b.js?v=1"), root: www)?.lastPathComponent == "a b.js", "Encoded path")
        for bad in ["gandi-app://local/../secret.txt", "gandi-app://local/%2e%2e/secret.txt", "gandi-app://local/assets/../../secret.txt",
                    "gandi-app://other/index.html", "https://local/index.html", "gandi-app://local/assets", "gandi-app://local/missing.js",
                    "gandi-app://local/a%00b", "gandi-app://local/a%5cb", "gandi-app://local//index.html", "gandi-app://user@local/index.html",
                    "gandi-app://local:8080/index.html"] {
            expect(LocalResource.resolve(URL(string: bad), root: www) == nil, "Refused \(bad)")
        }
        expect(LocalResource.mimeType(URL(fileURLWithPath: "/x/a.WASM")) == "application/wasm", "MIME")
        expect(LocalResource.mimeType(URL(fileURLWithPath: "/x/a.bin")) == "application/octet-stream", "Default MIME")

        expect(LocalResource.range(nil, length: 10)! == nil, "No range")
        expect(LocalResource.range("bytes=2-4", length: 10)! == 2..<5, "Closed range")
        expect(LocalResource.range("bytes=7-", length: 10)! == 7..<10, "Open range")
        expect(LocalResource.range("bytes=-3", length: 10)! == 7..<10, "Suffix range")
        expect(LocalResource.range("bytes=5-99", length: 10)! == 5..<10, "Clamped range")
        for bad in ["bytes=10-", "bytes=4-2", "bytes=0-1,3-4", "items=0-1", "bytes=-0", "bytes=a-b"] {
            expect(LocalResource.range(bad, length: 10) == nil, "Unsatisfiable \(bad)")
        }

        expect(ShellSettings.load(Data(#"{"title":"A","width":480,"height":360,"orientation":"landscape","fullscreen":true}"#.utf8)) != nil, "Settings")
        expect(ShellSettings.load(Data(#"{"title":"A","width":0,"height":360,"orientation":"landscape","fullscreen":true}"#.utf8)) == nil, "Width")
        expect(ShellSettings.load(Data(#"{"title":"A","width":480,"height":360,"orientation":"sideways","fullscreen":true}"#.utf8)) == nil, "Orientation")

        expect(NativeCommand.decode(["operation": "app.state", "payload": NSNull()]) == .state, "State")
        expect(NativeCommand.decode(["operation": "app.fullscreen", "payload": ["enabled": true]] as [String: Any]) == .fullscreen(true), "Fullscreen")
        expect(NativeCommand.decode(["operation": "app.fullscreen", "payload": ["enabled": 1]] as [String: Any]) == .unsupported, "Fullscreen type")
        expect(NativeCommand.decode(["operation": "app.orientation", "payload": ["mode": "portrait"]] as [String: Any]) == .orientation("portrait"), "Orientation")
        expect(NativeCommand.decode(["operation": "app.orientation", "payload": ["mode": "up"]] as [String: Any]) == .unsupported, "Orientation value")
        expect(NativeCommand.decode(["operation": "app.close", "payload": NSNull()]) == .unsupported, "Close unsupported on iOS")
        expect(NativeCommand.decode(["operation": "app.state"] as [String: Any]) == nil, "Envelope")
        expect(NativeCommand.decode("app.state") == nil, "Body type")
        print("iOS LocalResource tests passed: \(checks) checks")
    }
}
