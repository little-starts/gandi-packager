use super::*;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
};
use tauri::Manager;

#[derive(Default)]
pub(super) struct Updater {
    busy: AtomicBool,
    received: AtomicU64,
    ready: Mutex<Option<(Temporary, String, Value)>>,
}
struct Temporary(PathBuf);
impl Drop for Temporary {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
struct Guard<'a>(&'a AtomicBool);
impl Drop for Guard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Relaxed);
    }
}

pub(super) async fn manifest(cfg: &Update) -> Result<(Value, Value)> {
    let url = allowed(&cfg.manifest_url, &cfg.allowed_origins)?;
    let response = client(None)?
        .get(url)
        .send()
        .await
        .map_err(|_| "Network error")?;
    if response.status() != 200 {
        return Err(INVALID);
    }
    let bytes = read(response, 262144).await?;
    let result = verify(&bytes, cfg)?;
    let envelope: Value = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    let target = envelope["payload"]["targets"]
        .as_array()
        .ok_or(INVALID)?
        .iter()
        .find(|t| {
            t["platform"] == cfg.platform
                && t["arch"] == cfg.arch
                && t["format"] == cfg.format.as_deref().unwrap_or("zip")
        })
        .ok_or(INVALID)?;
    Ok((result, target.clone()))
}

impl Updater {
    fn acquire(&self) -> Result<Guard<'_>> {
        if self.busy.swap(true, Relaxed) {
            return Err("Busy");
        }
        Ok(Guard(&self.busy))
    }
    pub(super) fn progress(&self) -> Value {
        json!(self.received.load(Relaxed))
    }
    pub(super) async fn download(
        &self,
        window: &tauri::WebviewWindow,
        cfg: &Update,
        release: String,
    ) -> Result<Value> {
        let _guard = self.acquire()?;
        self.received.store(0, Relaxed);
        let (info, target) = manifest(cfg).await?;
        if info["available"] != true
            || info["release"]["releaseId"] != release
            || cfg!(target_os = "ios")
        {
            return Err(INVALID);
        }
        let dir = window.path().app_cache_dir().map_err(|_| INVALID)?;
        fs::create_dir_all(&dir).map_err(|_| INVALID)?;
        let path = dir.join(uuid::Uuid::new_v4().to_string());
        let file = fs::File::create_new(&path).map_err(|_| INVALID)?;
        let temp = Temporary(path);
        let mut output = file;
        let mut digest = Sha256::new();
        let http = client(None)?;
        for part in target["parts"].as_array().ok_or(INVALID)? {
            let url = allowed(part["url"].as_str().ok_or(INVALID)?, &cfg.allowed_origins)?;
            let mut response = http
                .get(url)
                .timeout(Duration::from_secs(900))
                .send()
                .await
                .map_err(|_| INVALID)?;
            if response.status() != 200 {
                return Err(INVALID);
            }
            let mut remaining = part["size"].as_u64().ok_or(INVALID)?;
            let mut hash = Sha256::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| INVALID)? {
                remaining = remaining.checked_sub(chunk.len() as u64).ok_or(INVALID)?;
                hash.update(&chunk);
                digest.update(&chunk);
                output.write_all(&chunk).map_err(|_| "Write failed")?;
                self.received.fetch_add(chunk.len() as u64, Relaxed);
            }
            if remaining != 0 || part["sha256"] != format!("{:x}", hash.finalize()) {
                return Err(INVALID);
            }
        }
        let hash = format!("{:x}", digest.finalize());
        if target["sha256"] != hash {
            return Err(INVALID);
        }
        output.sync_all().map_err(|_| INVALID)?;
        drop(output);
        *self.ready.lock().unwrap() = Some((temp, hash, info["release"].clone()));
        Ok(info["release"].clone())
    }
    pub(super) async fn restart(&self, window: &tauri::WebviewWindow) -> Result<Value> {
        let _guard = self.acquire()?;
        let (temp, expected, _release) = self.ready.lock().unwrap().take().ok_or(INVALID)?;
        let mut file = fs::File::open(&temp.0).map_err(|_| INVALID)?;
        let mut hash = Sha256::new();
        std::io::copy(&mut file, &mut hash).map_err(|_| INVALID)?;
        if format!("{:x}", hash.finalize()) != expected {
            return Err(INVALID);
        }
        #[cfg(desktop)]
        {
            install(file, &_release)?;
            window.app_handle().exit(0);
        }
        #[cfg(target_os = "android")]
        {
            let installed = std::env::var_os("GANDI_APK").ok_or(INVALID)?;
            validate_replacement(
                Path::new(&installed),
                &temp.0,
                &_release,
                crate::package::Site::apk,
            )?;
            fs::rename(&temp.0, temp.0.with_file_name("player-update.apk")).map_err(|_| INVALID)?;
            crate::mobile::execute(window, "install".into())
                .await
                .map_err(|_| INVALID)?;
        }
        #[cfg(target_os = "ios")]
        {
            let _ = window;
            return Err(DENIED);
        }
        #[cfg(not(target_os = "ios"))]
        Ok(Value::Null)
    }
}

#[cfg(desktop)]
fn extract(file: fs::File, dir: &Path, mac: bool) -> Result<PathBuf> {
    let mut archive = zip::ZipArchive::new(file).map_err(|_| INVALID)?;
    if archive.len() > 4096 || (!mac && archive.len() != 1) {
        return Err(INVALID);
    }
    let mut root = None;
    let mut remaining = 8u64 << 30;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|_| INVALID)?;
        if entry.is_symlink()
            || entry.name().contains([':', '\\'])
            || entry.name().split('/').any(|s| s == ".." || s == ".")
        {
            return Err(INVALID);
        }
        let name = entry.enclosed_name().ok_or(INVALID)?;
        let first = name.iter().next().ok_or(INVALID)?;
        if mac && !first.to_string_lossy().ends_with(".app") || !mac && name.iter().count() != 1 {
            return Err(INVALID);
        }
        if root.get_or_insert_with(|| dir.join(first)) != &dir.join(first) {
            return Err(INVALID);
        }
        let path = dir.join(&name);
        if entry.is_dir() {
            fs::create_dir_all(path).map_err(|_| INVALID)?;
            continue;
        }
        remaining = remaining.checked_sub(entry.size()).ok_or(INVALID)?;
        fs::create_dir_all(path.parent().ok_or(INVALID)?).map_err(|_| INVALID)?;
        let mut out = fs::File::create_new(&path).map_err(|_| INVALID)?;
        let size = entry.size();
        if std::io::copy(&mut std::io::Read::take(&mut entry, size + 1), &mut out)
            .map_err(|_| INVALID)?
            != size
        {
            return Err(INVALID);
        }
        #[cfg(unix)]
        if !mac || path.ends_with("Contents/MacOS/gandi-player") {
            use std::os::unix::fs::PermissionsExt;
            out.set_permissions(fs::Permissions::from_mode(0o755))
                .map_err(|_| INVALID)?;
        }
    }
    root.ok_or(INVALID)
}

#[cfg(not(target_os = "ios"))]
fn validate_replacement<E>(
    old: &Path,
    next: &Path,
    release: &Value,
    check: impl Fn(&Path) -> std::result::Result<(crate::package::Config, crate::package::Site), E>,
) -> Result<()> {
    let identity = |path: &Path| {
        let (cfg, _) = check(path).map_err(|_| INVALID)?;
        let mut update = cfg.bridge.and_then(|policy| policy.update).ok_or(INVALID)?;
        update.format.get_or_insert_with(|| "zip".into());
        update.allowed_origins.sort();
        Ok::<_, &'static str>((cfg.identifier, update))
    };
    let (id, current) = identity(old)?;
    let (next_id, candidate) = identity(next)?;
    if id != next_id {
        return Err(INVALID);
    }
    validate_release(current, candidate, release)
}

#[cfg(any(not(target_os = "ios"), test))]
fn validate_release(mut current: Update, candidate: Update, release: &Value) -> Result<()> {
    if release["sequence"].as_u64().ok_or(INVALID)?
        <= current.current["sequence"].as_u64().ok_or(INVALID)?
        || ["releaseId", "sequence", "version"]
            .iter()
            .any(|&key| candidate.current[key] != release[key])
        || candidate
            .current
            .get("notes")
            .map_or(false, |notes| notes != &release["notes"])
    {
        return Err(INVALID);
    }
    current.current = candidate.current.clone();
    if current != candidate {
        return Err(INVALID);
    }
    Ok(())
}

#[cfg(desktop)]
fn install(file: fs::File, release: &Value) -> Result<()> {
    let exe = std::env::current_exe().map_err(|_| INVALID)?;
    let mac = cfg!(target_os = "macos");
    let old = if mac {
        exe.ancestors().nth(3).ok_or(INVALID)?
    } else {
        &exe
    };
    let work = old
        .parent()
        .ok_or(INVALID)?
        .join(format!(".gandi-update-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&work).map_err(|_| "Install directory is not writable")?;
    let backup = work.join("previous");
    let stage = work.join("new");
    fs::create_dir(&stage).map_err(|_| INVALID)?;
    let result = (|| {
        let next = extract(file, &stage, mac)?;
        #[cfg(target_os = "macos")]
        let check =
            |path: &Path| crate::package::Site::bundle(&path.join("Contents/MacOS/gandi-player"));
        #[cfg(not(target_os = "macos"))]
        let check = crate::package::Site::open;
        validate_replacement(old, &next, release, check)?;
        fs::rename(old, &backup).map_err(|_| "Cannot move current app")?;
        if fs::rename(&next, old).is_err() {
            let _ = fs::rename(&backup, old);
            return Err(INVALID);
        }
        let mut command = std::process::Command::new(&exe);
        #[cfg(windows)]
        command.env("GANDI_PREVIOUS_BUILD", work.file_name().ok_or(INVALID)?);
        if command.spawn().is_err() {
            let _ = fs::rename(old, &next);
            let _ = fs::rename(&backup, old);
            return Err(INVALID);
        }
        Ok(())
    })();
    if (result.is_ok() && !cfg!(windows)) || !backup.exists() {
        let _ = fs::remove_dir_all(work);
    }
    result
}

// A mapped Windows executable can be renamed but not deleted until its process exits.
// Only remove the expected old executable and empty directories, never a supplied path.
#[cfg(windows)]
pub(crate) fn cleanup_previous(app_id: &str) {
    use std::os::windows::fs::MetadataExt;
    let Ok(name) = std::env::var("GANDI_PREVIOUS_BUILD") else {
        return;
    };
    let Some(id) = name.strip_prefix(".gandi-update-") else {
        return;
    };
    if !uuid::Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id) {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let work = exe.with_file_name(name);
    let backup = work.join("previous");
    let regular =
        |p: &Path| fs::symlink_metadata(p).is_ok_and(|m| m.file_attributes() & 0x400 == 0);
    if !regular(&work)
        || !regular(&backup)
        || !crate::package::Site::open(&backup).is_ok_and(|(cfg, _)| cfg.identifier == app_id)
    {
        return;
    }
    std::thread::spawn(move || {
        for _ in 0..50 {
            if !regular(&work) || !regular(&backup) {
                return;
            }
            if fs::remove_file(&backup).is_ok() {
                let _ = fs::remove_dir(work.join("new"));
                let _ = fs::remove_dir(work);
                return;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    });
}
#[test]
fn replacement_checks_embedded_version_and_publisher_even_for_apks() {
    let policy = |sequence| -> Update {
        serde_json::from_value(json!({"appId":"demo","platform":"android","arch":"arm64","format":"apk","protocol":2,
            "current":{"sequence":sequence,"version":"2","releaseId":"r2"},"manifestURL":"https://example.org/manifest",
            "allowedOrigins":["https://example.org"],"publicKey":"publisher"})).unwrap()
    };
    let release = json!({"sequence":2,"releaseId":"r2","version":"2","notes":""});
    assert!(validate_release(policy(1), policy(2), &release).is_ok());
    assert!(validate_release(policy(1), policy(1), &release).is_err());
    assert!(validate_release(policy(2), policy(2), &release).is_err());
    let mut changed = policy(2);
    changed.public_key = "other".into();
    assert!(validate_release(policy(1), changed, &release).is_err());
}
