mod bridge;
#[cfg(mobile)]
mod mobile;
mod package;
use package::Site;
use std::sync::{Arc, Mutex};
use tauri::{http::Response, WebviewUrl, WebviewWindowBuilder};
use tauri::{Manager, WebviewWindow};

#[cfg(any(windows, target_os = "android"))]
const HOST: &str = "https://gandi.localhost/index.html";
#[cfg(not(any(windows, target_os = "android")))]
const HOST: &str = "gandi://localhost/index.html";

fn allowed_navigation(url: &tauri::Url) -> bool {
    // WebKit also evaluates navigations of sandboxed subframes.
    // The control preload remains restricted to the top-level HOST document.
    url.as_str() == HOST
        || (cfg!(target_os = "android") && url.as_str() == "https://gandigame.localhost/game.html")
        || (cfg!(any(target_vendor = "apple", target_os = "linux"))
            && matches!(
                url.as_str(),
                "gandigame://localhost/game.html" | "about:srcdoc" | "about:blank"
            ))
}

struct Control {
    token: String,
    #[cfg(desktop)]
    escape: String,
}

#[cfg(desktop)]
#[tauri::command]
fn control(
    window: WebviewWindow,
    state: tauri::State<Control>,
    token: String,
    action: String,
) -> Result<bool, String> {
    if token != state.token
        || window.label() != "main"
        || window.url().map_err(|_| "Denied")?.as_str() != HOST
    {
        return Err("Denied".into());
    }
    let fullscreen = window.is_fullscreen().map_err(|e| e.to_string())?;
    match action.as_str() {
        "state" => return Ok(fullscreen),
        "enter" | "leave" => window.set_fullscreen(action == "enter"),
        "close" => window.close(),
        "portrait" | "landscape" | "auto" => {
            if fullscreen {
                return Err("Leave fullscreen before resizing".into());
            }
            let size = window.inner_size().map_err(|e| e.to_string())?;
            let swap = action != "auto" && (size.width > size.height) != (action == "landscape");
            if swap {
                window.set_size(tauri::PhysicalSize::new(size.height, size.width))
            } else {
                Ok(())
            }
        }
        "escape" => match (state.escape.as_str(), fullscreen) {
            ("unfullscreen-only" | "unfullscreen-or-exit", true) => window.set_fullscreen(false),
            ("exit-only" | "unfullscreen-or-exit", _) => window.close(),
            _ => return Ok(fullscreen),
        },
        _ => return Err("Unknown operation".into()),
    }
    .map_err(|e| e.to_string())?;
    Ok(false)
}

fn serve(site: &Mutex<Site>, path: &str, game: bool) -> Response<Vec<u8>> {
    let name = percent_encoding::percent_decode_str(path.strip_prefix('/').unwrap_or(""))
        .decode_utf8()
        .unwrap_or_default();
    let response = Response::builder()
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff");
    if package::valid_path(&name) && (name == "game.html") == game {
        if let Ok(data) = site.lock().unwrap().read(&name) {
            return response
                .header(
                    "Content-Type",
                    mime_guess::from_path(name.as_ref())
                        .first_or_octet_stream()
                        .as_ref(),
                )
                .body(data)
                .unwrap();
        }
    }
    response.status(404).body(Vec::new()).unwrap()
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(all(desktop, not(target_os = "macos")))]
    let (config, site) = Site::open(&std::env::current_exe()?)?;
    #[cfg(target_os = "macos")]
    let (config, site) = Site::bundle(&std::env::current_exe()?)?;
    #[cfg(target_os = "ios")]
    let (config, site) =
        Site::resources(std::env::current_exe()?.parent().ok_or("Missing bundle")?)?;
    #[cfg(target_os = "android")]
    let (config, site) = Site::apk(std::path::Path::new(&std::env::var("GANDI_APK")?))?;
    let host = Arc::new(Mutex::new(site));
    let guest = host.clone();
    let builder = tauri::Builder::default();
    let token = uuid::Uuid::new_v4().to_string();
    let script = config.bridge.as_ref().map(|_| {
        include_str!("bridge.js")
            .replace("__HOST_URL__", HOST)
            .replace("__BRIDGE_TOKEN__", &token)
    });
    let builder = builder.manage(bridge::Bridge::new(config.bridge, token.clone()));
    let preload = include_str!("preload.js")
        .replace("__PLATFORM__", std::env::consts::OS)
        .replace("__CONTROL_TOKEN__", &token)
        .replace("__HOST_URL__", HOST);
    let builder = builder.manage(Control {
        token,
        #[cfg(desktop)]
        escape: config.escape_behavior,
    });
    #[cfg(desktop)]
    let builder = builder.invoke_handler(tauri::generate_handler![control, bridge::service]);
    #[cfg(mobile)]
    let builder =
        builder.invoke_handler(tauri::generate_handler![mobile::control, bridge::service]);
    builder
        .register_uri_scheme_protocol("gandi", move |_, request| {
            serve(&host, request.uri().path(), false)
        })
        .register_uri_scheme_protocol("gandigame", move |_, request| {
            serve(&guest, request.uri().path(), true)
        })
        .setup(move |app| {
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::CustomProtocol(HOST.parse()?))
                    .use_https_scheme(true)
                    .initialization_script(preload)
                    .on_navigation(allowed_navigation);
            let window = if let Some(script) = script {
                window.initialization_script(script)
            } else {
                window
            };
            #[cfg(desktop)]
            let window = {
                let dir = app.path().app_local_data_dir()?.join(&config.identifier);
                std::fs::create_dir_all(&dir)?;
                window
                    .data_directory(dir)
                    .title(config.name)
                    .inner_size(config.width as f64, config.height as f64)
                    .fullscreen(config.window_mode == "fullscreen")
                    .maximized(config.window_mode == "maximize")
                    .decorations(config.window_controls != "frameless")
                    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            };
            window.build()?;
            #[cfg(windows)]
            bridge::cleanup_previous(&config.identifier);
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn start() {
    if let Err(error) = run() {
        #[cfg(mobile)]
        eprintln!("Cannot start application: {error}");
        #[cfg(desktop)]
        rfd::MessageDialog::new()
            .set_title("Gandi Player")
            .set_level(rfd::MessageLevel::Error)
            .set_description(format!("Cannot start application: {error}"))
            .show();
    }
}
