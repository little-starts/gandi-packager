use super::{Control, WebviewWindow, HOST};

#[tauri::command]
pub async fn control(
    window: WebviewWindow,
    state: tauri::State<'_, Control>,
    token: String,
    action: String,
) -> Result<bool, String> {
    if token != state.token
        || window.label() != "main"
        || window.url().map_err(|_| "Denied")?.as_str() != HOST
        || !matches!(
            action.as_str(),
            "state" | "canOrient" | "enter" | "leave" | "auto" | "portrait" | "landscape" | "close"
        )
    {
        return Err("Denied".into());
    }
    execute(&window, action).await
}

pub async fn execute(window: &WebviewWindow, action: String) -> Result<bool, String> {
    let query = matches!(action.as_str(), "state" | "canOrient");
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .with_webview(move |view| {
            #[cfg(target_os = "android")]
            view.jni_handle().exec(move |env, activity, _| {
                let result = env.new_string(action).and_then(|s| {
                    env.call_method(
                        activity,
                        "playerControl",
                        "(Ljava/lang/String;)Z",
                        &[jni::objects::JValue::Object(&s)],
                    )?
                    .z()
                });
                if result.is_err() {
                    let _ = env.exception_clear();
                }
                let _ = tx.send(result.ok());
            });
            #[cfg(target_os = "ios")]
            {
                extern "C" {
                    fn player_control(
                        controller: *mut std::ffi::c_void,
                        action: *const std::ffi::c_char,
                    ) -> i32;
                }
                let action = std::ffi::CString::new(action).unwrap();
                // Tauri dispatches with_webview on the UI thread; UIKit owns this controller.
                let result = unsafe { player_control(view.view_controller(), action.as_ptr()) };
                let _ = tx.send((result >= 0).then_some(result == 1));
            }
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_secs(5))
            .ok()
            .flatten()
    })
    .await
    .map_err(|e| e.to_string())?
    .filter(|v| query || *v)
    .ok_or_else(|| "Control unavailable".into())
}
