import UIKit
import WebKit
import AVFoundation

/// Minimal iOS WKWebView player shell. Resources live in <App>.app/www/ and
/// <App>.app/application.json, both written by the Gandi Packager iOS target.
final class PlayerViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private let settings: ShellSettings
    private let root: URL
    private var webView: WKWebView!
    private var fullscreen: Bool
    private var orientationMode: String

    init(settings: ShellSettings, root: URL) {
        self.settings = settings; self.root = root
        self.fullscreen = settings.fullscreen; self.orientationMode = settings.orientation
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { nil }

    override func loadView() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.setURLSchemeHandler(SchemeHandler(root: root), forURLScheme: LocalResource.scheme)
        let controller = configuration.userContentController
        let bundle = Bundle.main.bundleURL
        if let preload = try? String(contentsOf: bundle.appendingPathComponent("ios-preload.js"), encoding: .utf8) {
            controller.addUserScript(WKUserScript(source: preload, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        if let unlock = try? String(contentsOf: bundle.appendingPathComponent("ios-audio-unlock.js"), encoding: .utf8) {
            controller.addUserScript(WKUserScript(source: unlock, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "blockDesktop")
        let web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self; web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.allowsLinkPreview = false
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.backgroundColor = .black
        web.scrollView.bounces = false
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        if #available(iOS 16.4, *) { web.isInspectable = false }
        webView = web
        // Safe area: the web view is pinned to the safe-area layout guide so the
        // stage never sits under the notch, Dynamic Island or home indicator.
        let container = UIView()
        container.backgroundColor = .black
        web.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(web)
        let guide = container.safeAreaLayoutGuide
        NSLayoutConstraint.activate([web.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
                                     web.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
                                     web.topAnchor.constraint(equalTo: guide.topAnchor),
                                     web.bottomAnchor.constraint(equalTo: guide.bottomAnchor)])
        self.view = container
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = settings.title
        webView.load(URLRequest(url: LocalResource.entry))
        NotificationCenter.default.addObserver(self, selector: #selector(visibilityChanged), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(visibilityChanged), name: UIApplication.willResignActiveNotification, object: nil)
    }

    // MARK: Status bar, home indicator, orientation
    override var prefersStatusBarHidden: Bool { fullscreen }
    override var prefersHomeIndicatorAutoHidden: Bool { fullscreen }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { fullscreen ? .all : [] }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        switch orientationMode {
        case "landscape": return .landscape
        case "portrait": return UIDevice.current.userInterfaceIdiom == .pad ? [.portrait, .portraitUpsideDown] : .portrait
        default: return .all
        }
    }
    override var shouldAutorotate: Bool { true }

    private func applySystemChrome() {
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
    }

    private func applyOrientation() {
        if #available(iOS 16.0, *) {
            setNeedsUpdateOfSupportedInterfaceOrientations()
            view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: supportedInterfaceOrientations)) { _ in }
        } else {
            UIViewController.attemptRotationToDeviceOrientation()
        }
    }

    @objc private func visibilityChanged() {
        let visible = UIApplication.shared.applicationState == .active
        webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('block:ios-visibility',{detail:\(visible ? "true" : "false")}))", completionHandler: nil)
    }

    // MARK: Native bridge
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.webView === webView, message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == LocalResource.scheme,
              message.frameInfo.securityOrigin.host == LocalResource.host,
              let command = NativeCommand.decode(message.body)
        else { replyHandler(nil, "UNTRUSTED_CALLER"); return }
        switch command {
        case .state:
            replyHandler(["visible": UIApplication.shared.applicationState == .active, "fullscreen": fullscreen, "updateConfigured": false,
                          "capabilities": ["fullscreen": true, "close": false, "orientation": true]], nil)
        case .fullscreen(let enabled):
            fullscreen = enabled; applySystemChrome()
            replyHandler(["status": "success"], nil)
        case .orientation(let mode):
            orientationMode = mode == "auto" ? "unspecified" : mode; applyOrientation()
            replyHandler(["status": "success"], nil)
        case .unsupported:
            replyHandler(["status": "unsupported", "code": "UNSUPPORTED"], nil)
        }
    }

    // MARK: Navigation policy
    private func external(_ url: URL?, type: WKNavigationType) {
        if type == .linkActivated, let url = url, ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
            UIApplication.shared.open(url)
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.targetFrame?.isMainFrame == true {
            if url?.scheme == LocalResource.scheme { decisionHandler(.allow) }
            else { external(url, type: action.navigationType); decisionHandler(.cancel) }
        } else if action.targetFrame == nil {
            external(url, type: action.navigationType); decisionHandler(.cancel)
        } else { decisionHandler(.allow) } // The original game iframe sandbox remains authoritative.
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        external(action.request.url, type: action.navigationType); return nil
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.load(URLRequest(url: LocalResource.entry)) }
    // Untrusted pages cannot raise native prompts.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) { completionHandler() }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) { completionHandler(false) }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) { completionHandler(nil) }
}

final class FailureViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let label = UILabel()
        label.text = "This packaged application is incomplete. Re-export it with Gandi Packager."
        label.textColor = .white; label.numberOfLines = 0; label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                                     label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
                                     label.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -48)])
    }
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Playback category: game audio plays even when the ring/silent switch is on.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
        let bundle = Bundle.main.bundleURL
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.backgroundColor = .black
        if let data = try? Data(contentsOf: bundle.appendingPathComponent("application.json")), let settings = ShellSettings.load(data),
           FileManager.default.fileExists(atPath: bundle.appendingPathComponent("www/index.html").path) {
            window.rootViewController = PlayerViewController(settings: settings, root: bundle.appendingPathComponent("www", isDirectory: true))
        } else {
            NSLog("The packaged WKWebView application could not initialize.")
            window.rootViewController = FailureViewController()
        }
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        window?.rootViewController?.supportedInterfaceOrientations ?? .all
    }
}

@main struct PlayerMain {
    static func main() {
        _ = UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))
    }
}
