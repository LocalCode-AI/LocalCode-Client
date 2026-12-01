use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

// The setup carries the app's own NSIS setup inside it (include_bytes! in payload.rs). Which file
// comes from LOCALCODE_SETUP_PAYLOAD; without it the setup has nothing to install and only its
// preview (--demo) works. The file's SHA256 is fixed here, at build time, and checked again before
// the setup runs it.

fn main() {
    println!("cargo:rerun-if-env-changed=LOCALCODE_SETUP_PAYLOAD");
    println!("cargo:rerun-if-changed=../../package.json");
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let version = app_version();
    println!("cargo:rustc-env=SETUP_APP_VERSION={version}");

    let target = out.join("payload.bin");
    match std::env::var("LOCALCODE_SETUP_PAYLOAD").ok().filter(|p| !p.trim().is_empty()) {
        Some(path) => {
            let path = std::fs::canonicalize(path.trim()).unwrap_or_else(|e| fail(&format!("LOCALCODE_SETUP_PAYLOAD: {e}")));
            println!("cargo:rerun-if-changed={}", path.display());
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
            check_name(&name, &version);
            let bytes = std::fs::read(&path).unwrap_or_else(|e| fail(&format!("could not read {}: {e}", path.display())));
            if bytes.len() < 1024 || &bytes[..2] != b"MZ" {
                fail(&format!("{} is not a Windows program", path.display()));
            }
            std::fs::write(&target, &bytes).expect("could not copy the payload into OUT_DIR");
            println!("cargo:rustc-env=SETUP_PAYLOAD_SHA256={}", hex(&Sha256::digest(&bytes)));
            println!("cargo:rustc-env=SETUP_PAYLOAD_NAME={name}");
        }
        None => {
            std::fs::write(&target, b"").expect("could not write the empty payload");
            println!("cargo:rustc-env=SETUP_PAYLOAD_SHA256={}", hex(&Sha256::digest(b"")));
            println!("cargo:rustc-env=SETUP_PAYLOAD_NAME=");
        }
    }

    tauri_build::build()
}

/// The version in the app's package.json, which is the version the setup installs.
fn app_version() -> String {
    let text = std::fs::read_to_string(Path::new("../../package.json")).expect("could not read the app's package.json");
    let json: serde_json::Value = serde_json::from_str(&text).expect("the app's package.json is not JSON");
    let version = json["version"].as_str().unwrap_or_default().to_string();
    let ok = !version.is_empty() && version.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    if !ok {
        fail(&format!("the app's package.json has the version '{version}', which is not x.y.z"));
    }
    version
}

/// Tauri names it `LocalCode_<version>_x64-setup.exe`; a setup for another version must not slip in.
fn check_name(name: &str, version: &str) {
    let plain = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !plain || !name.to_ascii_lowercase().ends_with(".exe") {
        fail(&format!("the payload '{name}' is not a plain .exe file name"));
    }
    if !name.contains(&format!("_{version}_")) {
        fail(&format!("the payload '{name}' is not the setup of version {version} (package.json)"));
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn fail(message: &str) -> ! {
    eprintln!("error: {message}");
    std::process::exit(1);
}
