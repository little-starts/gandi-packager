package __PACKAGE_NAME__;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Gandi Packager Android host. The packaged site runs in a WebView at a
 * secure local origin; the game itself runs in its own opaque iframe inside
 * that page. Only the main frame reaches BlockAndroidChannel.
 */
public class MainActivity extends Activity {
    private static final String DEFAULT_ORIGIN = "https://appassets.androidplatform.net";
    private FrameLayout webViewContainer;
    private WebView webView;
    private final String origin = DEFAULT_ORIGIN;
    private volatile JavaScriptReplyProxy mainFrameReplyProxy = null;
    private final ExecutorService hostExecutor = Executors.newCachedThreadPool();
    private boolean immersiveFullscreenEnabled = __FULLSCREEN__;
    private boolean appVisible = true;
    private Boolean lastVisible;
    private WindowInsetsCompat lastWindowInsets;
    private int resizeDispatchVersion = 0;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webViewContainer = new FrameLayout(this);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) webView.setDefaultFocusHighlightEnabled(false);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        webViewContainer.addView(webView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(webViewContainer);
        configureWindowInsets();
        applyFullscreen();
        CookieManager.getInstance().setAcceptCookie(true);
        webView.getSettings().setJavaScriptEnabled(true);
        webView.getSettings().setDomStorageEnabled(true);
        webView.getSettings().setUseWideViewPort(true);
        webView.getSettings().setLoadWithOverviewMode(true);
        webView.getSettings().setMediaPlaybackRequiresUserGesture(false);
        webView.getSettings().setAllowFileAccess(false);
        webView.getSettings().setAllowContentAccess(false);

        final String host = Uri.parse(origin).getHost();

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView, "BlockAndroidChannel", Collections.singleton(origin),
                (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                    if (!isMainFrame || sourceOrigin == null || !origin.equals(sourceOrigin.toString())) return;
                    mainFrameReplyProxy = replyProxy;
                    String data = message.getData();
                    if (data != null && !data.isEmpty()) handleChannelMessage(data, replyProxy);
                });
        } else {
            Log.e("GandiPackager", "WEB_MESSAGE_LISTENER is unsupported by this WebView.");
        }

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
            .setDomain(host)
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();
        webView.getSettings().setSupportMultipleWindows(false);
        webView.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                immersiveFullscreenEnabled = true; applyFullscreen(); super.onShowCustomView(view, callback);
            }
            @Override public void onHideCustomView() {
                immersiveFullscreenEnabled = false; applyFullscreen(); super.onHideCustomView();
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                boolean web = "http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme());
                if (!web) return true;
                if (host.equalsIgnoreCase(uri.getHost())) return false;
                try {startActivity(new Intent(Intent.ACTION_VIEW, uri));} catch (Exception ignored) {}
                return true;
            }
        });
        webView.loadUrl(origin + "/assets/project/index.html");
    }

    private void emitVisibility(boolean visible) {
        appVisible = visible;
        if (lastVisible != null && lastVisible == visible) return;
        lastVisible = visible;
        emitChannel("app:visibility", visible);
    }

    @Override protected void onPause() {emitVisibility(false); super.onPause();}
    @Override protected void onResume() {super.onResume(); applyFullscreen(); emitVisibility(true);}

    private void configureWindowInsets() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager.LayoutParams attributes = window.getAttributes();
            attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            window.setAttributes(attributes);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attributes = window.getAttributes();
            attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(attributes);
        }
        webViewContainer.setBackgroundColor(Color.BLACK);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        ViewCompat.setOnApplyWindowInsetsListener(webViewContainer, (view, windowInsets) -> {
            lastWindowInsets = windowInsets; applyContentInsets(); return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(webViewContainer);
    }

    private void applyContentInsets() {
        if (webViewContainer == null) return;
        Insets insets = Insets.NONE;
        if (!immersiveFullscreenEnabled && lastWindowInsets != null) {
            insets = lastWindowInsets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
        }
        webViewContainer.setPadding(insets.left, insets.top, insets.right, insets.bottom);
        webViewContainer.requestLayout();
        if (webView != null) webView.requestLayout();
        dispatchResizeAfterLayout();
    }

    private void dispatchResizeAfterLayout() {
        if (webViewContainer == null || webView == null) return;
        final int version = ++resizeDispatchVersion;
        webViewContainer.post(() -> ViewCompat.postOnAnimation(webViewContainer, () -> {
            if (version != resizeDispatchVersion || webView == null) return;
            webView.post(() -> webView.evaluateJavascript("window.dispatchEvent(new Event('resize'))", null));
        }));
    }

    private void applyFullscreen() {
        if (webView == null) return;
        applyContentInsets();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), webView);
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
        if (immersiveFullscreenEnabled) controller.hide(WindowInsetsCompat.Type.systemBars());
        else controller.show(WindowInsetsCompat.Type.systemBars());
        ViewCompat.requestApplyInsets(webViewContainer);
    }

    private void emitChannel(String channel, Object value) {
        runOnUiThread(() -> {
            JavaScriptReplyProxy proxy = mainFrameReplyProxy;
            if (proxy == null) return;
            try {
                proxy.postMessage(new JSONObject().put("type", "event").put("channel", channel)
                    .put("value", value == null ? JSONObject.NULL : value).toString());
            } catch (Exception ignored) {}
        });
    }

    private void reply(JavaScriptReplyProxy proxy, int id, boolean ok, Object value) {
        runOnUiThread(() -> {
            if (proxy == null) return;
            try {
                JSONObject envelope = new JSONObject().put("type", "reply").put("id", id).put("ok", ok);
                if (ok) envelope.put("value", value == null ? JSONObject.NULL : value);
                proxy.postMessage(envelope.toString());
            } catch (Exception ignored) {}
        });
    }

    private JSONObject appState() throws Exception {
        return new JSONObject().put("visible", appVisible).put("fullscreen", immersiveFullscreenEnabled)
            .put("capabilities", new JSONObject().put("fullscreen", true).put("orientation", true).put("close", true));
    }

    private JSONObject appControl(String operation, Object rawInput) throws Exception {
        JSONObject input = rawInput instanceof JSONObject ? (JSONObject) rawInput : new JSONObject();
        if ("app.fullscreen".equals(operation) && input.has("enabled")) {
            final boolean enabled = input.getBoolean("enabled");
            runOnUiThread(() -> {immersiveFullscreenEnabled = enabled; applyFullscreen();});
            return new JSONObject().put("status", "success");
        }
        if ("app.orientation".equals(operation)) {
            final String mode = input.optString("mode", "auto");
            runOnUiThread(() -> setRequestedOrientation("landscape".equals(mode) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : "portrait".equals(mode) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));
            return new JSONObject().put("status", "success");
        }
        if ("app.close".equals(operation)) {
            runOnUiThread(this::finishAndRemoveTask);
            return new JSONObject().put("status", "success");
        }
        return new JSONObject().put("status", "unsupported").put("code", "UNSUPPORTED");
    }

    private boolean openExternal(String url) {
        if (url == null || url.length() > 2048) return false;
        Uri uri = Uri.parse(url);
        if (!"https".equalsIgnoreCase(uri.getScheme()) && !"http".equalsIgnoreCase(uri.getScheme())) return false;
        if (uri.getHost() == null || uri.getUserInfo() != null) return false;
        runOnUiThread(() -> {
            try {startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));} catch (Exception ignored) {}
        });
        return true;
    }

    private void handleChannelMessage(String rawData, JavaScriptReplyProxy proxy) {
        final JSONObject message;
        try {message = new JSONObject(rawData);} catch (Exception ignored) {return;}
        if (!"call".equals(message.optString("type", ""))) return;
        final int id = message.optInt("id", -1);
        final String channel = message.optString("channel", "");
        final JSONArray args = message.optJSONArray("args");
        if (id < 1 || channel.isEmpty() || channel.length() > 128 || rawData.length() > 1024 * 1024) return;
        hostExecutor.execute(() -> {
            try {
                Object result;
                switch (channel) {
                    case "app:state": result = appState(); break;
                    case "app:control": result = appControl(args != null ? args.optString(0, "") : "", args != null ? args.opt(1) : null); break;
                    case "app:open-external": result = openExternal(args != null ? args.optString(0, "") : ""); break;
                    default:
                        reply(proxy, id, false, null);
                        return;
                }
                reply(proxy, id, true, result);
            } catch (Exception error) {
                reply(proxy, id, false, null);
            }
        });
    }

    @Override
    protected void onDestroy() {
        mainFrameReplyProxy = null;
        hostExecutor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyFullscreen();
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }
}
