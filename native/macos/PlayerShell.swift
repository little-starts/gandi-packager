import AppKit
import WebKit

struct ShellSettings: Decodable {
    let title: String
    let width: Int
    let height: Int
    let windowMode: String
    let windowControls: String
    let escapeBehavior: String
}

final class PlayerWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

final class PlayerApplication: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate,
                               WKUIDelegate, WKScriptMessageHandlerWithReply, WKDownloadDelegate {
    private var window: PlayerWindow?
    private var webView: WKWebView?
    private var server: LoopbackServer?
    private var entry: URL?
    private var settings: ShellSettings?
    private var keyboard: Any?
    private var panelActive = false
    private var downloads = [ObjectIdentifier: WKDownload]()

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            guard let resources = Bundle.main.resourceURL else { throw HTTPFailure(status: 404) }
            let data = try Data(contentsOf: resources.appendingPathComponent("application.json"))
            guard data.count <= 16384 else { throw HTTPFailure(status: 400) }
            let settings = try JSONDecoder().decode(ShellSettings.self, from: data)
            guard (1...4096).contains(settings.width), (1...4096).contains(settings.height),
                  ["window", "maximize", "fullscreen"].contains(settings.windowMode),
                  ["default", "frameless"].contains(settings.windowControls),
                  ["unfullscreen-only", "exit-only", "unfullscreen-or-exit", "nothing"].contains(settings.escapeBehavior)
            else { throw HTTPFailure(status: 400) }
            self.settings = settings
            let originPreference = "gandiPackagerLoopbackPortV1"
            let storedPort = UserDefaults.standard.integer(forKey: originPreference)
            let preferredPort: UInt16? = (1024...65535).contains(storedPort) ? UInt16(storedPort) : nil
            let server = LoopbackServer(root: resources.appendingPathComponent("site", isDirectory: true), preferredPort: preferredPort)
            self.server = server
            try server.start(ready: { [weak self] url in
                if let port = url.port { UserDefaults.standard.set(port, forKey: originPreference) }
                self?.entry = url
                do { try self?.show(settings, resources: resources, url: url) }
                catch { self?.fail() }
            }, failed: { [weak self] in self?.fail() })
        } catch { fail() }
    }

    private func fail() {
        // Failure diagnostics contain no project text, endpoint, file path or secret.
        NSLog("The packaged WKWebView application could not initialize.")
        server?.stop(); NSApplication.shared.terminate(nil)
    }

    private func show(_ settings: ShellSettings, resources: URL, url: URL) throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.mediaTypesRequiringUserActionForPlayback = []
        let controller = configuration.userContentController
        let preload = try String(contentsOf: resources.appendingPathComponent("desktop-preload.js"), encoding: .utf8)
        controller.addUserScript(WKUserScript(source: preload, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "blockDesktop")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self; view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = false
        webView = view
        var style: NSWindow.StyleMask = [.resizable, .miniaturizable]
        if settings.windowControls == "default" { style.formUnion([.titled, .closable]) }
        else { style.insert(.borderless) }
        let window = PlayerWindow(contentRect: NSRect(x: 0, y: 0, width: CGFloat(settings.width), height: CGFloat(settings.height)),
                                  styleMask: style, backing: .buffered, defer: false)
        self.window = window
        window.title = settings.title; window.delegate = self; window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 160, height: 120)
        window.collectionBehavior = [.fullScreenPrimary]
        window.backgroundColor = NSColor(srgbRed: 0.08, green: 0.1, blue: 0.14, alpha: 1)
        window.contentView = view; window.center()
        installMenu(settings.title)
        keyboard = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self = self, event.window === self.window, event.keyCode == 53,
                  let settings = self.settings, settings.escapeBehavior != "nothing" else { return event }
            if self.fullscreen && settings.escapeBehavior != "exit-only" { self.window?.toggleFullScreen(nil) }
            else if ["exit-only", "unfullscreen-or-exit"].contains(settings.escapeBehavior) { self.window?.close() }
            return nil
        }
        window.makeKeyAndOrderFront(nil); NSApplication.shared.activate(ignoringOtherApps: true)
        if settings.windowMode == "maximize" { window.zoom(nil) }
        if settings.windowMode == "fullscreen" { window.toggleFullScreen(nil) }
        view.load(URLRequest(url: url))
    }

    private var fullscreen: Bool { window?.styleMask.contains(.fullScreen) == true }
    private var visible: Bool { window?.isVisible == true && window?.isMiniaturized != true && !NSApplication.shared.isHidden }
    private func visibility() {
        webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('block:wk-visibility',{detail:\(visible ? "true" : "false")}))", completionHandler: nil)
    }
    func windowDidMiniaturize(_ notification: Notification) { visibility() }
    func windowDidDeminiaturize(_ notification: Notification) { visibility() }
    func windowDidBecomeKey(_ notification: Notification) { visibility() }
    func windowDidEnterFullScreen(_ notification: Notification) { visibility() }
    func windowDidExitFullScreen(_ notification: Notification) { visibility() }
    func applicationDidHide(_ notification: Notification) { visibility() }
    func applicationDidUnhide(_ notification: Notification) { visibility() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func windowWillClose(_ notification: Notification) {
        if let keyboard = keyboard { NSEvent.removeMonitor(keyboard); self.keyboard = nil }
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "blockDesktop", contentWorld: .page)
        server?.stop()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let entry = entry, message.webView === webView, message.frameInfo.isMainFrame,
              NativeCaller(mainFrame: message.frameInfo.isMainFrame, document: message.frameInfo.request.url,
                           scheme: message.frameInfo.securityOrigin.protocol, host: message.frameInfo.securityOrigin.host,
                           port: message.frameInfo.securityOrigin.port).accepts(entry),
              let command = NativeCommand.decode(message.body)
        else { replyHandler(nil, "UNTRUSTED_CALLER"); return }
        switch command {
        case .state:
            replyHandler(["visible": visible, "fullscreen": fullscreen, "updateConfigured": false,
                          "capabilities": ["fullscreen": true, "close": true, "orientation": false]], nil); return
        case .fullscreen(let enabled):
            if enabled != fullscreen { window?.toggleFullScreen(nil) }
            replyHandler(["status": "success"], nil); return
        case .close:
            replyHandler(["status": "success"], nil)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.window?.close() }; return
        case .unsupported:
            replyHandler(["status": "unsupported", "code": "UNSUPPORTED"], nil)
        }
    }

    private func external(_ url: URL?, type: WKNavigationType) {
        if type == .linkActivated, let url = url, ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { decisionHandler(.download) }
        else if action.targetFrame?.isMainFrame == true {
            if action.request.url == entry { decisionHandler(.allow) }
            else { external(action.request.url, type: action.navigationType); decisionHandler(.cancel) }
        } else if action.targetFrame == nil {
            external(action.request.url, type: action.navigationType); decisionHandler(.cancel)
        } else { decisionHandler(.allow) } // The original game/skin iframe sandbox remains authoritative.
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        external(action.request.url, type: action.navigationType); return nil
    }
    func webViewDidClose(_ webView: WKWebView) { window?.close() }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { visibility() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail() }
    // Untrusted pages cannot create native text prompts.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) { completionHandler() }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) { completionHandler(false) }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) { completionHandler(nil) }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard !panelActive, let window = window else { completionHandler(nil); return }
        panelActive = true
        let panel = NSOpenPanel(); panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories; panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { [weak self] result in
            self?.panelActive = false; completionHandler(result == .OK ? panel.urls : nil)
        }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { keep(download) }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { keep(download) }
    private func keep(_ download: WKDownload) { downloads[ObjectIdentifier(download)] = download; download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        guard !panelActive, let window = window else { completionHandler(nil); return }
        panelActive = true
        let panel = NSSavePanel(); panel.nameFieldStringValue = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        panel.beginSheetModal(for: window) { [weak self] result in
            self?.panelActive = false; completionHandler(result == .OK ? panel.url : nil)
        }
    }
    func downloadDidFinish(_ download: WKDownload) { downloads.removeValue(forKey: ObjectIdentifier(download)) }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) { downloads.removeValue(forKey: ObjectIdentifier(download)) }

    private func installMenu(_ title: String) {
        let menu = NSMenu(), app = NSMenu(), edit = NSMenu(), windows = NSMenu()
        app.addItem(withTitle: "Quit " + title, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let appItem = NSMenuItem(); appItem.submenu = app; menu.addItem(appItem)
        for (title, selector, key) in [("Undo", "undo:", "z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"),
                                       ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: Selector(selector), keyEquivalent: key)
        }
        let editItem = NSMenuItem(title: "Edit", action: nil, keyEquivalent: ""); editItem.submenu = edit; menu.addItem(editItem)
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        let windowItem = NSMenuItem(title: "Window", action: nil, keyEquivalent: ""); windowItem.submenu = windows; menu.addItem(windowItem)
        NSApplication.shared.mainMenu = menu; NSApplication.shared.windowsMenu = windows
    }
}

@main struct PlayerShell {
    static func main() {
        let app = NSApplication.shared, delegate = PlayerApplication()
        app.setActivationPolicy(.regular); app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
