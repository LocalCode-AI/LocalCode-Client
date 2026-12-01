// How the window draws. By default the graphics card only composites: it moves and fades the
// finished layers (every animation), while text and surfaces are still drawn by the CPU. That keeps
// motion smooth on weaker CPUs and high-DPI screens (about 95 MB more private memory). Off,
// everything is drawn in software, which can stutter. LOCALCODE_GPU overrides the setting: 1 = all on the graphics
// card (Tauri's defaults), 0 = all in software.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

/// Tauri's own default WebView2 flags, copied from tauri 2.12 (wry). Passing
/// our own flags replaces them, so they are repeated here.
pub const TAURI_DEFAULT_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

const FILE: &str = "display.json";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct DisplayPrefs {
    /// The graphics card composites (moves and fades layers); content is still drawn by the CPU.
    pub gpu: bool,
}

impl Default for DisplayPrefs {
    fn default() -> Self {
        Self { gpu: true }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DisplayState {
    /// The saved choice, for the next start.
    gpu: bool,
    /// What this run uses: "hybrid", "software" or "gpu".
    running: &'static str,
    /// LOCALCODE_GPU decides instead of the setting.
    forced: bool,
}

/// How a run draws, from LOCALCODE_GPU and the saved choice.
pub fn mode(env: Option<&str>, prefs: DisplayPrefs) -> &'static str {
    match env {
        Some("1") => "gpu",
        Some("0") => "software",
        _ if prefs.gpu => "hybrid",
        _ => "software",
    }
}

/// The browser flags for a mode; None keeps Tauri's defaults.
pub fn browser_args(mode: &str) -> Option<String> {
    match mode {
        "gpu" => None,
        "software" => Some(format!("{TAURI_DEFAULT_BROWSER_ARGS} --disable-gpu --in-process-gpu")),
        // The card composites only: content is rastered on the CPU, as in software mode.
        _ => Some(format!("{TAURI_DEFAULT_BROWSER_ARGS} --disable-gpu-rasterization")),
    }
}

pub fn prefs_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FILE))
}

pub fn read(path: &Path) -> DisplayPrefs {
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

pub fn write(path: &Path, prefs: DisplayPrefs) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string(&prefs).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// The mode this run started in, kept for display_get.
pub struct Running(pub &'static str);

fn env_gpu() -> Option<String> {
    std::env::var("LOCALCODE_GPU").ok().filter(|v| v == "0" || v == "1")
}

/// The mode to start in: decided once, before the window exists.
pub fn startup_mode<R: Runtime>(app: &AppHandle<R>) -> &'static str {
    let prefs = prefs_path(app).map(|p| read(&p)).unwrap_or_default();
    mode(env_gpu().as_deref(), prefs)
}

#[tauri::command]
pub fn display_get<R: Runtime>(app: AppHandle<R>, running: tauri::State<'_, Running>) -> DisplayState {
    let prefs = prefs_path(&app).map(|p| read(&p)).unwrap_or_default();
    DisplayState { gpu: prefs.gpu, running: running.0, forced: env_gpu().is_some() }
}

#[tauri::command]
pub fn display_set<R: Runtime>(app: AppHandle<R>, gpu: bool) -> Result<(), String> {
    let path = prefs_path(&app).ok_or("No folder for the app's settings.")?;
    write(&path, DisplayPrefs { gpu })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_card_composites_by_default_and_the_env_overrides_the_setting() {
        let on = DisplayPrefs { gpu: true };
        let off = DisplayPrefs { gpu: false };
        assert_eq!(mode(None, on), "hybrid");
        assert_eq!(mode(None, off), "software");
        assert_eq!(mode(Some("1"), off), "gpu");
        assert_eq!(mode(Some("0"), on), "software");
        assert_eq!(DisplayPrefs::default(), on);
    }

    #[test]
    fn flags_per_mode_keep_tauris_defaults() {
        assert_eq!(browser_args("gpu"), None);
        let soft = browser_args("software").unwrap();
        assert!(soft.starts_with(TAURI_DEFAULT_BROWSER_ARGS) && soft.contains("--disable-gpu "));
        let hybrid = browser_args("hybrid").unwrap();
        assert!(hybrid.contains("--disable-gpu-rasterization") && !hybrid.contains("--disable-gpu "));
    }

    #[test]
    fn prefs_survive_a_round_trip_and_a_broken_file_means_the_default() {
        let dir = std::env::temp_dir().join(format!("lc-display-{}", std::process::id()));
        let path = dir.join(FILE);
        write(&path, DisplayPrefs { gpu: false }).unwrap();
        assert_eq!(read(&path), DisplayPrefs { gpu: false });
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(read(&path), DisplayPrefs::default());
        let _ = std::fs::remove_dir_all(dir);
    }
}
