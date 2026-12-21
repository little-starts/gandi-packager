use serde::Deserialize;
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};
use zip::ZipArchive;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub bridge: Option<crate::bridge::Policy>,
    pub schema_version: u32,
    pub identifier: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub window_mode: String,
    pub window_controls: String,
    pub escape_behavior: String,
}

// Present only the ZIP segment to the reader, including for end-relative seeks.
pub struct Segment {
    file: File,
    start: u64,
    len: u64,
    pos: u64,
}

impl Read for Segment {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let size = buf.len().min((self.len - self.pos) as usize);
        let n = self.file.read(&mut buf[..size])?;
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for Segment {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        let pos = match from {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::Current(n) => self.pos.checked_add_signed(n),
            SeekFrom::End(n) => self.len.checked_add_signed(n),
        }
        .filter(|n| *n <= self.len)
        .ok_or(io::ErrorKind::InvalidInput)?;
        self.file.seek(SeekFrom::Start(self.start + pos))?;
        self.pos = pos;
        Ok(pos)
    }
}

pub struct Site(ZipArchive<Segment>);

#[cfg(any(all(desktop, not(target_os = "macos")), test))]
fn layout(size: u64, footer: &[u8; 32]) -> Result<(u64, u64, u64)> {
    if &footer[..8] != b"GANDIPKG" || footer[8..16] != 1u64.to_le_bytes() {
        return Err("Missing or unsupported GANDIPKG v1 footer".into());
    }
    let len = u64::from_le_bytes(footer[16..24].try_into()?);
    let json = u64::from_le_bytes(footer[24..].try_into()?);
    let config = size
        .checked_sub(32)
        .and_then(|n| n.checked_sub(json))
        .ok_or("Invalid config offset")?;
    let start = config.checked_sub(len).ok_or("Invalid ZIP offset")?;
    if start == 0 || len == 0 || !(1..=65536).contains(&json) {
        return Err("Invalid package size".into());
    }
    Ok((start, len, json))
}

pub fn valid_path(path: &str) -> bool {
    !path.contains(['\\', ':'])
        && !path.chars().any(char::is_control)
        && !path.split('/').any(|part| matches!(part, "" | "." | ".."))
}

impl Site {
    #[cfg(any(all(desktop, not(target_os = "macos")), test))]
    pub fn open(path: &Path) -> Result<(Config, Self)> {
        let mut file = File::open(path)?;
        let mut footer = [0; 32];
        file.seek(SeekFrom::End(-32))?;
        file.read_exact(&mut footer)?;
        let (start, len, json) = layout(file.metadata()?.len(), &footer)?;
        file.seek(SeekFrom::Start(start + len))?;
        let mut bytes = vec![0; json as usize];
        file.read_exact(&mut bytes)?;
        Self::load(file, start, len, &bytes)
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn bundle(executable: &Path) -> Result<(Config, Self)> {
        let contents = executable
            .parent()
            .and_then(Path::parent)
            .ok_or("Missing app bundle")?;
        Self::resources(&contents.join("Resources"))
    }

    #[cfg(any(target_os = "android", test))]
    pub fn apk(path: &Path) -> Result<(Config, Self)> {
        let mut apk = ZipArchive::new(File::open(path)?)?;
        let mut config = Vec::new();
        apk.by_name("assets/app.json")?
            .take(65537)
            .read_to_end(&mut config)?;
        let game = apk.by_name("assets/game.zip")?;
        if config.len() > 65536 || game.compression() != zip::CompressionMethod::Stored {
            return Err("Invalid APK assets".into());
        }
        let (start, len) = (game.data_start(), game.size());
        drop(game);
        Self::load(apk.into_inner(), start, len, &config)
    }

    #[cfg(any(target_vendor = "apple", test))]
    pub fn resources(resources: &Path) -> Result<(Config, Self)> {
        let mut config = Vec::new();
        File::open(resources.join("app.json"))?
            .take(65537)
            .read_to_end(&mut config)?;
        if config.len() > 65536 {
            return Err("Application configuration too large".into());
        }
        let file = File::open(resources.join("game.zip"))?;
        let len = file.metadata()?.len();
        Self::load(file, 0, len, &config)
    }

    fn load(mut file: File, start: u64, len: u64, bytes: &[u8]) -> Result<(Config, Self)> {
        let config: Config = serde_json::from_slice(bytes)?;
        if config.schema_version != 1
            || config.identifier.len() != 64
            || !config.identifier.bytes().all(|b| b.is_ascii_hexdigit())
            || config.name.is_empty()
            || config.name.contains('\0')
            || !(1..=16384).contains(&config.width)
            || !(1..=16384).contains(&config.height)
            || !matches!(
                config.window_mode.as_str(),
                "window" | "fullscreen" | "maximize"
            )
            || !matches!(config.window_controls.as_str(), "default" | "frameless")
            || !matches!(
                config.escape_behavior.as_str(),
                "nothing" | "exit-only" | "unfullscreen-only" | "unfullscreen-or-exit"
            )
        {
            return Err("Invalid application configuration".into());
        }
        file.seek(SeekFrom::Start(start))?;
        let archive = ZipArchive::new(Segment {
            file,
            start,
            len,
            pos: 0,
        })?;
        if archive.file_names().any(|p| !valid_path(p))
            || archive.index_for_name("index.html").is_none()
            || archive.index_for_name("game.html").is_none()
        {
            return Err("Invalid site or missing player documents".into());
        }
        Ok((config, Self(archive)))
    }

    pub fn read(&mut self, name: &str) -> Result<Vec<u8>> {
        let mut entry = self.0.by_name(name)?;
        let size = entry.size();
        if size > 512 * 1024 * 1024 {
            return Err("Resource too large".into());
        }
        let mut bytes = Vec::new();
        (&mut entry).take(size + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != size {
            return Err("Invalid resource length".into());
        }
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};

    fn fixture(entry: &str, corrupt: bool, bundle: bool) -> Result<(Config, Site)> {
        let mut archive = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for name in ["index.html", entry] {
            archive.start_file(name, zip::write::SimpleFileOptions::default())?;
            archive.write_all(name.as_bytes())?;
        }
        let mut zip = archive.finish()?.into_inner();
        if corrupt {
            zip.truncate(zip.len() - 22);
        }
        let json = serde_json::to_vec(&serde_json::json!({
            "schemaVersion":1, "name":"测试", "identifier":"a".repeat(64),
            "width":480, "height":360, "windowMode":"window",
            "windowControls":"default", "escapeBehavior":"nothing"
        }))?;
        let mut bytes = b"MZ fake shell".to_vec();
        bytes.extend_from_slice(&zip);
        bytes.extend_from_slice(&json);
        bytes.extend_from_slice(b"GANDIPKG");
        for field in [1u64, zip.len() as u64, json.len() as u64] {
            bytes.extend_from_slice(&field.to_le_bytes());
        }
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        if bundle {
            let resources = path.join("Contents/Resources");
            std::fs::create_dir_all(&resources)?;
            std::fs::write(resources.join("app.json"), json)?;
            std::fs::write(resources.join("game.zip"), zip)?;
            let result = Site::bundle(&path.join("Contents/MacOS/gandi-player"));
            std::fs::remove_dir_all(path)?;
            return result;
        }
        std::fs::write(&path, bytes)?;
        let result = Site::open(&path);
        std::fs::remove_file(path)?;
        result
    }

    #[test]
    fn reads_only_the_embedded_zip() {
        let (config, mut site) = fixture("game.html", false, false).unwrap();
        assert_eq!(config.name, "测试");
        assert_eq!(site.read("game.html").unwrap(), b"game.html");
        assert_eq!(site.read("index.html").unwrap(), b"index.html");
        assert!(site.read("../game.html").is_err());
    }

    #[test]
    fn rejects_broken_site_before_opening_window() {
        assert!(fixture("other.html", false, false).is_err());
        assert!(fixture("game.html", true, false).is_err());
        for name in ["../index.html", "data/../game", "a\\b", "a:b", "/x", "a//b"] {
            assert!(!valid_path(name));
        }
    }

    #[test]
    fn reads_bundle_resources_relative_to_executable() {
        let (config, mut site) = fixture("game.html", false, true).unwrap();
        assert_eq!(config.name, "测试");
        assert_eq!(site.read("game.html").unwrap(), b"game.html");
        assert!(fixture("game.html", true, true).is_err());
        assert!(fixture("wrong.html", false, true).is_err());
    }

    #[test]
    fn reads_stored_apk_asset_and_rejects_compressed_game() {
        let (config, site) = fixture("game.html", false, false).unwrap();
        let mut segment = site.0.into_inner();
        let mut zip = Vec::new();
        segment.seek(SeekFrom::Start(0)).unwrap();
        segment.read_to_end(&mut zip).unwrap();
        let json = serde_json::to_vec(&serde_json::json!({
            "schemaVersion":1, "name":config.name, "identifier":config.identifier,
            "width":480, "height":360, "windowMode":"window",
            "windowControls":"default", "escapeBehavior":"nothing"
        }))
        .unwrap();
        for method in [
            zip::CompressionMethod::Stored,
            zip::CompressionMethod::Deflated,
        ] {
            let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
            let mut apk = zip::ZipWriter::new(File::create(&path).unwrap());
            let opts = zip::write::SimpleFileOptions::default();
            apk.start_file("assets/app.json", opts).unwrap();
            apk.write_all(&json).unwrap();
            apk.start_file("assets/game.zip", opts.compression_method(method))
                .unwrap();
            apk.write_all(&zip).unwrap();
            drop(apk.finish().unwrap());
            let result = Site::apk(&path);
            std::fs::remove_file(path).unwrap();
            if method == zip::CompressionMethod::Stored {
                assert_eq!(result.unwrap().1.read("game.html").unwrap(), b"game.html");
            } else {
                assert!(result.is_err());
            }
        }
    }

    #[test]
    fn rejects_out_of_bounds_and_unknown_versions() {
        let mut footer = [0; 32];
        footer[..8].copy_from_slice(b"GANDIPKG");
        footer[8] = 1;
        footer[16] = 32;
        footer[24] = 4;
        assert_eq!(layout(100, &footer).unwrap(), (32, 32, 4));
        assert!(layout(67, &footer).is_err());
        footer[12] = 1;
        assert!(layout(100, &footer).is_err());
        footer[12] = 0;
        footer[16..24].fill(255);
        assert!(layout(100, &footer).is_err());
    }
}
