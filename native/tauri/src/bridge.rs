use base64::{engine::general_purpose::STANDARD as B64, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use futures_util::future::{AbortHandle, Abortable};
use reqwest::{
    cookie::{CookieStore, Jar},
    Client, Url,
};
use serde::Deserialize;
use serde_json::{json, Value};
mod updater;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
#[cfg(windows)]
pub(crate) use updater::cleanup_previous;

type Result<T> = std::result::Result<T, &'static str>;

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn isolated_session_and_scope() {
        let url = "https://api.example.org/".to_string();
        let make = || {
            Bridge::new(
                Some(Policy {
                    session_origins: vec!["https://api.example.org".into()],
                    ..Default::default()
                }),
                String::new(),
            )
        };
        let first = make();
        let cookies = || Request::Cookies { url: url.clone() };
        tauri::async_runtime::block_on(async {
            first
                .dispatch(Request::SetCookie {
                    url: url.clone(),
                    value: "sid=test; Secure; HttpOnly; Path=/".into(),
                })
                .await
                .unwrap();
            assert_eq!(first.dispatch(cookies()).await.unwrap(), "sid=test");
            assert_eq!(make().dispatch(cookies()).await.unwrap(), "");
            first.dispatch(Request::Clear).await.unwrap();
            assert_eq!(first.dispatch(cookies()).await.unwrap(), "");
            for bad in [
                "http://api.example.org",
                "https://api.example.org.evil.test",
                "https://user@api.example.org",
            ] {
                assert_eq!(
                    first
                        .dispatch(Request::Request {
                            url: bad.into(),
                            method: "GET".into(),
                            headers: HashMap::new(),
                            body: None,
                            credentials: None
                        })
                        .await,
                    Err(DENIED)
                );
            }
        });
    }

    #[test]
    fn checks_signature_target_sequence_and_part_origin() {
        let key = SigningKey::from_bytes(&[1; 32]);
        let mut cfg:Update=serde_json::from_value(json!({"appId":"demo","platform":"linux","arch":"x64","protocol":2,"current":{"sequence":1},"manifestURL":"https://example.org/manifest","allowedOrigins":["https://example.org"],"publicKey":B64.encode(key.verifying_key().as_bytes())})).unwrap();
        let payload = json!({"schema":1,"appId":"demo","releaseId":"r2","version":"2","notes":"更新","sequence":2,"minUpdaterProtocol":2,"targets":[{"platform":"linux","arch":"x64","format":"zip","size":1,"sha256":"a".repeat(64),"parts":[{"url":"https://example.org/a","index":0,"size":1,"sha256":"b".repeat(64)}]}]});
        let mut input = b"gandi-packager-update-v1\n".to_vec();
        input.extend(serde_jcs::to_vec(&payload).unwrap());
        let mut envelope = json!({"payload":payload,"signature":{"algorithm":"Ed25519","value":B64.encode(key.sign(&input).to_bytes())}});
        let bytes = serde_json::to_vec(&envelope).unwrap();
        assert_eq!(verify(&bytes, &cfg).unwrap()["available"], true);
        cfg.current["sequence"] = json!(3);
        assert_eq!(verify(&bytes, &cfg).unwrap()["available"], false);
        envelope["payload"]["notes"] = json!("tamper");
        assert!(verify(&serde_json::to_vec(&envelope).unwrap(), &cfg).is_err());
        cfg.arch = "arm64".into();
        assert!(verify(&bytes, &cfg).is_err());
        cfg.arch = "x64".into();
        cfg.allowed_origins.clear();
        assert!(verify(&bytes, &cfg).is_err());
    }
}
const DENIED: &str = "Denied";
const INVALID: &str = "Invalid update";

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    origins: Vec<String>,
    session_origins: Vec<String>,
    update: Option<Update>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Update {
    #[serde(rename = "manifestURL")]
    manifest_url: String,
    allowed_origins: Vec<String>,
    public_key: String,
    app_id: String,
    platform: String,
    arch: String,
    format: Option<String>,
    protocol: u64,
    current: Value,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Task {
        id: u64,
        request: Box<Request>,
    },
    Cancel {
        id: u64,
    },
    Download {
        release: String,
    },
    Progress,
    Restart,
    Request {
        url: String,
        method: String,
        headers: HashMap<String, String>,
        body: Option<String>,
        credentials: Option<String>,
    },
    Cookies {
        url: String,
    },
    SetCookie {
        url: String,
        value: String,
    },
    Clear,
    CheckUpdate,
}

pub struct Bridge {
    token: String,
    policy: Option<Policy>,
    jar: Mutex<Arc<Jar>>,
    anonymous: Mutex<Arc<Jar>>,
    tasks: Mutex<HashMap<u64, AbortHandle>>,
    updater: updater::Updater,
}

fn allowed(raw: &str, origins: &[String]) -> Result<Url> {
    let url = Url::parse(raw).map_err(|_| DENIED)?;
    if raw.len() > 8192
        || url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !origins.contains(&url.origin().ascii_serialization())
    {
        return Err(DENIED);
    }
    Ok(url)
}

fn client(jar: Option<Arc<Jar>>) -> Result<Client> {
    let mut builder = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(25));
    if let Some(jar) = jar {
        builder = builder.cookie_provider(jar);
    }
    builder.build().map_err(|_| "Transport unavailable")
}

async fn read(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "Network error")? {
        if bytes.len() + chunk.len() > limit {
            return Err("Response too large");
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

impl Bridge {
    pub fn new(policy: Option<Policy>, token: String) -> Self {
        Self {
            policy,
            token,
            jar: Mutex::default(),
            anonymous: Mutex::default(),
            tasks: Mutex::default(),
            updater: updater::Updater::default(),
        }
    }

    async fn dispatch(&self, request: Request) -> Result<Value> {
        let policy = self.policy.as_ref().ok_or(DENIED)?;
        let jar = self.jar.lock().unwrap().clone();
        match request {
            Request::Task { .. }
            | Request::Cancel { .. }
            | Request::Download { .. }
            | Request::Restart
            | Request::Progress => Err(DENIED),
            Request::Clear => {
                // In-flight replies retain the old jar and cannot restore a logged-out session.
                *self.jar.lock().unwrap() = Arc::default();
                *self.anonymous.lock().unwrap() = Arc::default();
                Ok(Value::Null)
            }
            Request::Cookies { url } => {
                let url = allowed(&url, &policy.session_origins)?;
                Ok(json!(jar
                    .cookies(&url)
                    .and_then(|v| v.to_str().ok().map(str::to_owned))
                    .unwrap_or_default()))
            }
            Request::SetCookie { url, value } => {
                if value.len() > 16384 || value.contains(['\r', '\n']) {
                    return Err(DENIED);
                }
                jar.add_cookie_str(&value, &allowed(&url, &policy.session_origins)?);
                Ok(Value::Null)
            }
            Request::Request {
                url,
                method,
                headers,
                body,
                credentials,
            } => {
                let session = allowed(&url, &policy.session_origins).is_ok();
                let url = allowed(
                    &url,
                    if session {
                        &policy.session_origins
                    } else {
                        &policy.origins
                    },
                )?;
                if !matches!(
                    method.as_str(),
                    "GET" | "POST" | "PATCH" | "PUT" | "DELETE" | "HEAD"
                ) || headers.len() > 64
                {
                    return Err(DENIED);
                }
                let cookies = match credentials.as_deref() {
                    Some("omit") => None,
                    Some("anonymous") if !session => Some(self.anonymous.lock().unwrap().clone()),
                    Some("include") if session => Some(jar),
                    None => session.then_some(jar),
                    _ => return Err(DENIED),
                };
                let mut req = client(cookies)?.request(method.parse().map_err(|_| DENIED)?, url);
                for (key, value) in headers {
                    if matches!(
                        key.to_ascii_lowercase().as_str(),
                        "cookie"
                            | "host"
                            | "connection"
                            | "transfer-encoding"
                            | "content-length"
                            | "proxy-authorization"
                            | "upgrade"
                    ) || value.len() > 8192
                    {
                        return Err(DENIED);
                    }
                    req = req.header(key, value);
                }
                if let Some(body) = body {
                    if body.len() > 1400000 {
                        return Err(DENIED);
                    }
                    req = req.body(B64.decode(body).map_err(|_| DENIED)?);
                }
                let response = req.send().await.map_err(|_| "Network error")?;
                let status = response.status();
                if status.is_redirection() {
                    return Err(DENIED);
                }
                let mime = response
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or_default()
                    .to_owned();
                Ok(
                    json!({"status":status.as_u16(),"headers":{"content-type":mime},"body":B64.encode(read(response,4194304).await?)}),
                )
            }
            Request::CheckUpdate => {
                let cfg = policy.update.as_ref().ok_or(DENIED)?;
                Ok(updater::manifest(cfg).await?.0)
            }
        }
    }
}

#[tauri::command]
pub async fn service(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Bridge>,
    token: String,
    request: Request,
) -> Result<Value> {
    if state.token != token
        || window.label() != "main"
        || window.url().map_err(|_| DENIED)?.as_str() != super::HOST
    {
        return Err(DENIED);
    }
    match request {
        Request::Cancel { id } => {
            if let Some(task) = state.tasks.lock().unwrap().get(&id) {
                task.abort();
            }
            Ok(Value::Null)
        }
        Request::Task { id, request } => {
            let (handle, listener) = AbortHandle::new_pair();
            {
                let mut tasks = state.tasks.lock().unwrap();
                if tasks.len() >= 64 || tasks.contains_key(&id) {
                    return Err(DENIED);
                }
                tasks.insert(id, handle);
            }
            let result = Abortable::new(
                async {
                    match *request {
                        Request::Download { release } => {
                            let cfg = state
                                .policy
                                .as_ref()
                                .and_then(|p| p.update.as_ref())
                                .ok_or(DENIED)?;
                            state.updater.download(&window, cfg, release).await
                        }
                        other => state.dispatch(other).await,
                    }
                },
                listener,
            )
            .await;
            state.tasks.lock().unwrap().remove(&id);
            result.unwrap_or(Err("Cancelled"))
        }
        Request::Progress => Ok(state.updater.progress()),
        Request::Restart => state.updater.restart(&window).await,
        other => state.dispatch(other).await,
    }
}

fn verify(bytes: &[u8], cfg: &Update) -> Result<Value> {
    let envelope: Value = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    let payload = &envelope["payload"];
    let signature = &envelope["signature"];
    let key: [u8; 32] = B64
        .decode(&cfg.public_key)
        .map_err(|_| INVALID)?
        .try_into()
        .map_err(|_| INVALID)?;
    let sig = B64
        .decode(signature["value"].as_str().ok_or(INVALID)?)
        .map_err(|_| INVALID)?;
    let mut input = b"gandi-packager-update-v1\n".to_vec();
    input.extend(serde_jcs::to_vec(payload).map_err(|_| INVALID)?);
    if signature["algorithm"] != "Ed25519" {
        return Err(INVALID);
    }
    VerifyingKey::from_bytes(&key)
        .map_err(|_| INVALID)?
        .verify_strict(&input, &Signature::from_slice(&sig).map_err(|_| INVALID)?)
        .map_err(|_| INVALID)?;
    let protocol = payload["minUpdaterProtocol"].as_u64().ok_or(INVALID)?;
    let sequence = payload["sequence"].as_u64().ok_or(INVALID)?;
    if payload["schema"] != 1
        || payload["appId"] != cfg.app_id
        || protocol == 0
        || protocol > cfg.protocol
        || !(1..=9007199254740991).contains(&sequence)
    {
        return Err(INVALID);
    }
    let targets = payload["targets"].as_array().ok_or(INVALID)?;
    if targets.len() > 16 {
        return Err(INVALID);
    }
    let mut size = None;
    for target in targets {
        let parts = target["parts"].as_array().ok_or(INVALID)?;
        if !(1..=256).contains(&parts.len()) {
            return Err(INVALID);
        }
        let mut total = 0;
        for (i, part) in parts.iter().enumerate() {
            allowed(part["url"].as_str().ok_or(INVALID)?, &cfg.allowed_origins)?;
            let n = part["size"].as_u64().ok_or(INVALID)?;
            if part["index"] != i || !(1..=1073741824).contains(&n) {
                return Err(INVALID);
            }
            total += n;
        }
        if target["size"] != total || total > 8589934592 {
            return Err(INVALID);
        }
        if target["platform"] == cfg.platform
            && target["arch"] == cfg.arch
            && target["format"] == cfg.format.as_deref().unwrap_or("zip")
            && size.replace(total).is_some()
        {
            return Err(INVALID);
        }
    }
    let size = size.ok_or(INVALID)?;
    let version = payload["version"].as_str().ok_or(INVALID)?;
    let release = payload["releaseId"].as_str().ok_or(INVALID)?;
    let notes = payload["notes"].as_str().ok_or(INVALID)?;
    if version.is_empty()
        || version.len() > 320
        || notes.len() > 65536
        || release.len() > 128
        || release.is_empty()
        || (cfg.current["releaseId"] == release
            && (cfg.current["sequence"] != sequence || cfg.current["version"] != version))
    {
        return Err(INVALID);
    }
    Ok(
        json!({"available":sequence>cfg.current["sequence"].as_u64().ok_or(INVALID)?,"release":{"version":version,"notes":notes,"sequence":sequence,"releaseId":release,"size":size}}),
    )
}
