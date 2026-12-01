//! The setup's decisions, without touching the system: what the command line asks for, what kind
//! of install this is, whether a folder is fit to install into, and the NSIS arguments for it.
//!
//! The app's NSIS setup (tauri-bundler's template, installMode currentUser) understands:
//! - `/S` silent: no pages, shortcuts in the Start menu and on the desktop, no admin rights.
//! - `/UPDATE` keeps the shortcuts as they are and skips the WebView2 check; the app's own updater
//!   passes it too.
//! - `/D=<folder>` the install folder. NSIS reads it raw: it must come last and carry no quotes,
//!   even with spaces in it. Without it, NSIS takes the folder of the last install (registry
//!   `HKCU\Software\localcode\LocalCode`) or `%LOCALAPPDATA%\LocalCode`.

use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

/// What the setup was asked to do on its command line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Demo {
    /// A preview of a first install.
    Install,
    /// A preview of an update over an older version that is still open.
    Update,
}

/// `--demo`, `--demo=update` or `--demo update`; LOCALCODE_SETUP_DEMO=1 or =update does the same.
/// Anything else on the command line is ignored.
pub fn demo_from(args: &[String], env: Option<&str>) -> Option<Demo> {
    let pick = |v: &str| if v.eq_ignore_ascii_case("update") { Demo::Update } else { Demo::Install };
    for (i, a) in args.iter().enumerate() {
        let a = a.trim();
        if let Some(v) = a.strip_prefix("--demo=") {
            return Some(pick(v));
        }
        if a == "--demo" {
            let next = args.get(i + 1).map(|s| s.trim()).unwrap_or("");
            return Some(if next.eq_ignore_ascii_case("update") { Demo::Update } else { Demo::Install });
        }
    }
    match env.map(str::trim) {
        Some("") | Some("0") | None => None,
        Some(v) => Some(pick(v)),
    }
}

/// `a` against `b` as versions (x.y.z, a pre-release below its release).
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let split = |v: &str| {
        let v = v.trim().trim_start_matches('v');
        let (core, pre) = v.split_once('-').map_or((v, None), |(c, p)| (c, Some(p.to_string())));
        let nums: Vec<u64> = core.split('.').map(|n| n.parse().unwrap_or(0)).collect();
        (nums, pre)
    };
    let (na, pa) = split(a);
    let (nb, pb) = split(b);
    for i in 0..na.len().max(nb.len()) {
        let x = na.get(i).copied().unwrap_or(0);
        let y = nb.get(i).copied().unwrap_or(0);
        if x != y {
            return x.cmp(&y);
        }
    }
    match (pa, pb) {
        (None, None) => Ordering::Equal,
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (Some(x), Some(y)) => x.cmp(&y),
    }
}

/// The kind of install, from the version this setup brings and the one installed (if any).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Install,
    Update,
    Reinstall,
    Downgrade,
}

pub fn mode_for(version: &str, installed: Option<&str>) -> Mode {
    match installed {
        None => Mode::Install,
        Some(old) => match compare_versions(version, old) {
            Ordering::Greater => Mode::Update,
            Ordering::Equal => Mode::Reinstall,
            Ordering::Less => Mode::Downgrade,
        },
    }
}

/// A folder the setup may hand to NSIS: a full local path (`C:\...`), no quotes (NSIS cannot take
/// them), no control characters, no `..`, not a whole drive. Returns it without a trailing `\`.
pub fn check_dir(dir: &str) -> Result<String, String> {
    let dir = dir.trim().replace('/', "\\");
    let dir = dir.trim_end_matches('\\').to_string();
    let bad = || Err("Choose a folder on this computer, like C:\\Users\\you\\AppData\\Local\\LocalCode.".to_string());
    let b = dir.as_bytes();
    if b.len() < 4 || !b[0].is_ascii_alphabetic() || b[1] != b':' || b[2] != b'\\' {
        return bad();
    }
    if dir.len() > 200 {
        return Err("That folder's path is too long.".into());
    }
    if dir.chars().any(|c| c.is_control() || matches!(c, '"' | '<' | '>' | '|' | '?' | '*')) || dir[2..].contains(':') {
        return Err("That folder's name has characters the setup cannot use.".into());
    }
    if dir.split('\\').any(|part| part == ".." || part == "." || part.is_empty()) {
        return bad();
    }
    Ok(dir)
}

/// The NSIS arguments: everything but `/D=`, which goes last and raw (see the module notes).
pub fn nsis_args(mode: Mode) -> Vec<&'static str> {
    match mode {
        // An update keeps the shortcuts as the user left them, like the app's own updater.
        Mode::Update => vec!["/S", "/UPDATE"],
        // A first install, a repair or an older version: shortcuts are made (again).
        _ => vec!["/S"],
    }
}

/// `/D=<folder>` for a checked folder.
pub fn nsis_dir_arg(dir: &str) -> Result<String, String> {
    Ok(format!("/D={}", check_dir(dir)?))
}

/// A registry value as NSIS writes it (`InstallLocation` is quoted), without its quotes.
pub fn unquote(value: &str) -> String {
    value.trim().trim_matches('"').trim_end_matches('\\').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn reads_the_demo_flag() {
        assert_eq!(demo_from(&args(&["setup.exe"]), None), None);
        assert_eq!(demo_from(&args(&["setup.exe", "--demo"]), None), Some(Demo::Install));
        assert_eq!(demo_from(&args(&["setup.exe", "--demo=update"]), None), Some(Demo::Update));
        assert_eq!(demo_from(&args(&["setup.exe", "--demo", "update"]), None), Some(Demo::Update));
        assert_eq!(demo_from(&args(&["setup.exe", "--demo", "--other"]), None), Some(Demo::Install));
        assert_eq!(demo_from(&args(&["setup.exe"]), Some("1")), Some(Demo::Install));
        assert_eq!(demo_from(&args(&["setup.exe"]), Some("update")), Some(Demo::Update));
        assert_eq!(demo_from(&args(&["setup.exe"]), Some("0")), None);
        assert_eq!(demo_from(&args(&["setup.exe"]), Some("")), None);
        // Something that only looks like it is not the flag.
        assert_eq!(demo_from(&args(&["setup.exe", "--demolish", "/S"]), None), None);
    }

    #[test]
    fn compares_versions() {
        assert_eq!(compare_versions("0.3.0", "0.2.9"), Ordering::Greater);
        assert_eq!(compare_versions("0.3.0", "0.3.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.10.0", "0.9.1"), Ordering::Greater);
        assert_eq!(compare_versions("1.0.0-beta.1", "1.0.0"), Ordering::Less);
        assert_eq!(compare_versions("v1.2.3", "1.2.3"), Ordering::Equal);
        assert_eq!(compare_versions("0.2.1", "0.3.0"), Ordering::Less);
    }

    #[test]
    fn picks_the_kind_of_install() {
        assert_eq!(mode_for("0.3.0", None), Mode::Install);
        assert_eq!(mode_for("0.3.0", Some("0.2.1")), Mode::Update);
        assert_eq!(mode_for("0.3.0", Some("0.3.0")), Mode::Reinstall);
        assert_eq!(mode_for("0.3.0", Some("0.4.0")), Mode::Downgrade);
    }

    #[test]
    fn accepts_plain_folders() {
        assert_eq!(check_dir(r"C:\Users\Ann Lee\AppData\Local\LocalCode").unwrap(), r"C:\Users\Ann Lee\AppData\Local\LocalCode");
        assert_eq!(check_dir(r"D:\Apps\LocalCode\").unwrap(), r"D:\Apps\LocalCode");
        assert_eq!(check_dir("E:/Tools/LocalCode").unwrap(), r"E:\Tools\LocalCode");
    }

    #[test]
    fn refuses_folders_nsis_would_misread() {
        for bad in [
            "",
            "LocalCode",
            r"\\server\share\LocalCode",
            r"C:\",
            r"C:\Apps\..\Windows",
            r#"C:\Apps\Local"Code"#,
            "C:\\Apps\\Local\nCode",
            r"C:\Apps\a:b",
            r"C:\Apps\Local|Code",
            r"C:\Apps\\LocalCode",
        ] {
            assert!(check_dir(bad).is_err(), "{bad:?} should be refused");
        }
        assert!(check_dir(&format!(r"C:\{}", "a".repeat(250))).is_err());
    }

    #[test]
    fn builds_the_nsis_arguments() {
        assert_eq!(nsis_args(Mode::Install), vec!["/S"]);
        assert_eq!(nsis_args(Mode::Reinstall), vec!["/S"]);
        assert_eq!(nsis_args(Mode::Update), vec!["/S", "/UPDATE"]);
        // Raw and unquoted, even with spaces: NSIS takes everything after /D= up to the end.
        assert_eq!(nsis_dir_arg(r"C:\Users\Ann Lee\LocalCode\").unwrap(), r"/D=C:\Users\Ann Lee\LocalCode");
        assert!(nsis_dir_arg(r#"C:\x" /S /D=C:\Windows"#).is_err());
    }

    #[test]
    fn unquotes_registry_values() {
        assert_eq!(unquote(r#""C:\Users\a\AppData\Local\LocalCode""#), r"C:\Users\a\AppData\Local\LocalCode");
        assert_eq!(unquote(r"C:\x\"), r"C:\x");
    }
}
