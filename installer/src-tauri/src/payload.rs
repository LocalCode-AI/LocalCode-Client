//! The app's NSIS setup, carried inside this program, and the checks around it: its SHA256 was
//! fixed when the setup was built (build.rs), and the copy on disk is checked against it again
//! right before it runs, so only the bytes this setup was built with are ever started.

use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

static PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.bin"));
const PAYLOAD_SHA256: &str = env!("SETUP_PAYLOAD_SHA256");
const PAYLOAD_NAME: &str = env!("SETUP_PAYLOAD_NAME");
/// The version this setup installs (the app's package.json when it was built).
pub const APP_VERSION: &str = env!("SETUP_APP_VERSION");

/// The embedded setup, if this build has one.
pub struct Payload {
    pub bytes: &'static [u8],
    pub sha256: &'static str,
    pub name: &'static str,
}

pub fn embedded() -> Option<Payload> {
    if PAYLOAD.is_empty() || PAYLOAD_NAME.is_empty() {
        return None;
    }
    Some(Payload { bytes: PAYLOAD, sha256: PAYLOAD_SHA256, name: PAYLOAD_NAME })
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// The SHA256 of a file, read in pieces.
pub fn file_sha256(path: &Path) -> std::io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

#[derive(Debug, PartialEq)]
pub enum PayloadError {
    /// The bytes inside this program do not match their build-time hash.
    Damaged,
    /// The copy on disk changed between writing and checking it.
    Changed,
    Io(String),
}

impl PayloadError {
    pub fn message(&self) -> String {
        match self {
            PayloadError::Damaged => "This setup is damaged. Download it again.".into(),
            PayloadError::Changed => "The unpacked setup changed on disk before it could run. Try again.".into(),
            PayloadError::Io(e) => format!("Could not unpack the setup: {e}"),
        }
    }
}

/// A folder of our own under `base` (a new name every time, never one that exists).
pub fn fresh_dir(base: &Path) -> std::io::Result<PathBuf> {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    for n in 0..100u32 {
        let dir = base.join(format!("LocalCode-Setup-{}-{stamp}-{n}", std::process::id()));
        match fs::create_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::other("no free folder name"))
}

/// Checks the bytes, writes them as `name` into a new folder under `base`, then checks the file on
/// disk. Returns the file's path; the caller removes its folder when done.
pub fn unpack(bytes: &[u8], expected: &str, name: &str, base: &Path) -> Result<PathBuf, PayloadError> {
    if sha256_hex(bytes) != expected {
        return Err(PayloadError::Damaged);
    }
    let dir = fresh_dir(base).map_err(|e| PayloadError::Io(e.to_string()))?;
    let path = dir.join(name);
    let written = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .and_then(|mut f| f.write_all(bytes).and_then(|_| f.sync_all()));
    if let Err(e) = written {
        let _ = fs::remove_dir_all(&dir);
        return Err(PayloadError::Io(e.to_string()));
    }
    verify_file(&path, expected).inspect_err(|_| {
        let _ = fs::remove_dir_all(&dir);
    })?;
    Ok(path)
}

/// The file on disk is still exactly what this setup carries.
pub fn verify_file(path: &Path, expected: &str) -> Result<(), PayloadError> {
    match file_sha256(path) {
        Ok(hash) if hash == expected => Ok(()),
        Ok(_) => Err(PayloadError::Changed),
        Err(e) => Err(PayloadError::Io(e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("localcode-setup-test-{}-{}", std::process::id(), rand_suffix()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn rand_suffix() -> u128 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    }

    #[test]
    fn hashes_like_sha256() {
        assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn unpacks_and_checks_the_copy_on_disk() {
        let base = temp();
        let bytes = b"MZ pretend setup".to_vec();
        let path = unpack(&bytes, &sha256_hex(&bytes), "LocalCode_9.9.9_x64-setup.exe", &base).unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert!(path.parent().unwrap().starts_with(&base));
        assert!(verify_file(&path, &sha256_hex(&bytes)).is_ok());
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn refuses_bytes_that_do_not_match_their_hash_and_writes_nothing() {
        let base = temp();
        let err = unpack(b"MZ tampered", &sha256_hex(b"MZ original"), "x.exe", &base).unwrap_err();
        assert_eq!(err, PayloadError::Damaged);
        assert_eq!(fs::read_dir(&base).unwrap().count(), 0);
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn notices_a_copy_that_changed_on_disk() {
        let base = temp();
        let bytes = b"MZ pretend setup".to_vec();
        let path = unpack(&bytes, &sha256_hex(&bytes), "x.exe", &base).unwrap();
        fs::write(&path, b"MZ swapped").unwrap();
        assert_eq!(verify_file(&path, &sha256_hex(&bytes)), Err(PayloadError::Changed));
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn makes_a_new_folder_every_time() {
        let base = temp();
        let a = fresh_dir(&base).unwrap();
        let b = fresh_dir(&base).unwrap();
        assert_ne!(a, b);
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn the_embedded_payload_matches_its_build_time_hash() {
        // Without LOCALCODE_SETUP_PAYLOAD the build embeds nothing, and says so.
        match embedded() {
            Some(p) => assert_eq!(sha256_hex(p.bytes), p.sha256),
            None => assert!(PAYLOAD.is_empty() || PAYLOAD_NAME.is_empty()),
        }
    }
}
