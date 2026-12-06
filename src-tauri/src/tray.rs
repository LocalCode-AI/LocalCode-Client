// LocalCode in the tray. Closing the window (its X, Alt+F4) only hides it while "Keep running in
// the tray when closed" is on (the default): the agent keeps working, with its turns, background
// commands, threads, goals and automations, and notifications still come. Quitting for real goes
// through `crate::close` as before: the tray's "Quit LocalCode", Ctrl+Q in the window (app_quit),
// `localcode-desktop --quit` (the installer), an update or a restart.
//
// A second start shows the running window instead of opening a second app (single-instance).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime};

use crate::{close, Then};

const TRAY: &str = "main";
const MAIN: &str = "main";
const FILE: &str = "tray.json";
/// What the installer starts LocalCode with to have a running one quit (installer/src-tauri/src/system.rs).
pub const QUIT_ARG: &str = "--quit";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct TrayPrefs {
    /// Closing the window hides it; LocalCode keeps running in the tray.
    pub keep_running: bool,
    /// The one note about that ("LocalCode keeps running in the tray") was shown.
    pub told: bool,
}

impl Default for TrayPrefs {
    fn default() -> Self {
        Self { keep_running: true, told: false }
    }
}

pub struct Tray(Mutex<TrayPrefs>);

/// What closing the window does.
#[derive(Debug, PartialEq)]
pub enum OnClose {
    /// Hide it; `tell`: the first time, a note says where LocalCode went.
    Hide { tell: bool },
    /// Quit as before.
    Quit,
}

pub fn on_close(prefs: &TrayPrefs) -> OnClose {
    if prefs.keep_running {
        OnClose::Hide { tell: !prefs.told }
    } else {
        OnClose::Quit
    }
}

/// A start (or a second start, passed on to the running app) that asks LocalCode to quit.
pub fn wants_quit<S: AsRef<str>>(args: &[S]) -> bool {
    args.iter().skip(1).any(|a| a.as_ref() == QUIT_ARG)
}

/// Whether a second start goes to the running app. Not for the update preview, and not with a
/// LOCALCODE_HOME of its own (a test or a second profile is a LocalCode of its own).
pub fn single_instance(demo: bool, home: Option<&std::ffi::OsStr>) -> bool {
    !demo && home.is_none_or(|h| h.is_empty())
}

#[cfg(target_os = "macos")]
const NOTE: &str = "LocalCode keeps running in the menu bar. Quit it from there.";
#[cfg(not(target_os = "macos"))]
const NOTE: &str = "LocalCode keeps running in the tray. Quit it from there.";

fn prefs_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FILE))
}

pub fn read(path: &Path) -> TrayPrefs {
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

pub fn write(path: &Path, prefs: &TrayPrefs) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string(prefs).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn menu<R: Runtime>(app: &AppHandle<R>, shortcut: Option<&str>) -> tauri::Result<Menu<R>> {
    let open = MenuItem::with_id(app, "open", "Open LocalCode", true, None::<&str>)?;
    let quick = MenuItem::with_id(app, "quick", "Quick entry", true, shortcut)?;
    let quit = MenuItem::with_id(app, "quit", "Quit LocalCode", true, None::<&str>)?;
    Menu::with_items(app, &[&open, &quick, &PredefinedMenuItem::separator(app)?, &quit])
}

/// The tray icon (the window's icon) with its menu. Called once from setup, by quick::init.
pub fn init<R: Runtime>(app: &AppHandle<R>, shortcut: Option<&str>) -> tauri::Result<()> {
    let prefs = prefs_path(app).map(|p| read(&p)).unwrap_or_default();
    app.manage(Tray(Mutex::new(prefs)));
    let mut builder = TrayIconBuilder::with_id(TRAY)
        .tooltip("LocalCode")
        .menu(&menu(app, shortcut)?)
        // A left click opens the window (Windows, Linux); the menu is on the right button. macOS
        // opens the menu on a click, as its menu bar does.
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "quick" => crate::quick::show_soon(app),
            "quit" => close(app, Then::Exit),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// The menu's "Quick entry" names the shortcut it has now.
pub fn update<R: Runtime>(app: &AppHandle<R>, shortcut: Option<&str>) {
    if let (Some(tray), Ok(m)) = (app.tray_by_id(TRAY), menu(app, shortcut)) {
        let _ = tray.set_menu(Some(m));
    }
}

/// The main window comes back, as it was: the page was never reloaded.
pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(main) = app.get_webview_window(MAIN) {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// The window's X or Alt+F4: hide it, or quit when the tray is turned off.
pub fn close_requested(window: &tauri::Window) {
    let app = window.app_handle();
    let decision = match app.try_state::<Tray>() {
        Some(state) => {
            let mut prefs = state.0.lock().unwrap();
            let d = on_close(&prefs);
            if d == (OnClose::Hide { tell: true }) {
                prefs.told = true;
                if let Some(path) = prefs_path(app) {
                    let _ = write(&path, &prefs);
                }
            }
            d
        }
        None => OnClose::Quit,
    };
    match decision {
        OnClose::Quit => close(app, Then::Exit),
        OnClose::Hide { tell } => {
            let _ = window.hide();
            crate::set_memory_target(window, true);
            if tell {
                use tauri_plugin_notification::NotificationExt;
                let _ = app.notification().builder().title("LocalCode").body(NOTE).show();
            }
        }
    }
}

/// LocalCode was started again while it runs: its window comes forward, or with `--quit` it quits.
pub fn second_start<R: Runtime>(app: &AppHandle<R>, args: Vec<String>) {
    if wants_quit(&args) {
        close(app, Then::Exit);
    } else {
        show_main(app);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayState {
    keep_running: bool,
}

#[tauri::command]
pub fn tray_get<R: Runtime>(app: AppHandle<R>) -> TrayState {
    let keep_running = app.try_state::<Tray>().is_none_or(|t| t.0.lock().unwrap().keep_running);
    TrayState { keep_running }
}

#[tauri::command]
pub fn tray_set<R: Runtime>(app: AppHandle<R>, keep_running: bool) -> Result<TrayState, String> {
    let state = app.try_state::<Tray>().ok_or("No tray on this system.")?;
    let mut prefs = state.0.lock().unwrap();
    let next = TrayPrefs { keep_running, ..prefs.clone() };
    let path = prefs_path(&app).ok_or("No folder for the app's settings.")?;
    write(&path, &next)?;
    *prefs = next;
    Ok(TrayState { keep_running })
}

/// Quits for real (Ctrl+Q in the window), the way the tray's "Quit LocalCode" does.
#[tauri::command]
pub fn app_quit<R: Runtime>(app: AppHandle<R>) {
    close(&app, Then::Exit);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closing_hides_with_one_note_and_quits_when_the_tray_is_off() {
        let fresh = TrayPrefs::default();
        assert!(fresh.keep_running);
        assert_eq!(on_close(&fresh), OnClose::Hide { tell: true });
        assert_eq!(on_close(&TrayPrefs { keep_running: true, told: true }), OnClose::Hide { tell: false });
        assert_eq!(on_close(&TrayPrefs { keep_running: false, told: false }), OnClose::Quit);
    }

    #[test]
    fn only_quit_on_the_command_line_quits() {
        assert!(wants_quit(&["localcode-desktop.exe", "--quit"]));
        assert!(!wants_quit(&["localcode-desktop.exe"]));
        // The program's own path is no argument, whatever it is called.
        assert!(!wants_quit(&["--quit"]));
        assert!(!wants_quit(&["localcode-desktop.exe", "--quit-not"]));
        assert!(!wants_quit::<&str>(&[]));
    }

    #[test]
    fn a_second_start_goes_to_the_running_app_except_in_a_preview_or_profile_of_its_own() {
        assert!(single_instance(false, None));
        assert!(single_instance(false, Some(std::ffi::OsStr::new(""))));
        assert!(!single_instance(true, None));
        assert!(!single_instance(false, Some(std::ffi::OsStr::new("C:/tmp/home"))));
    }

    #[test]
    fn the_choice_survives_a_round_trip_and_anything_broken_means_the_default() {
        let dir = std::env::temp_dir().join(format!("lc-tray-{}", std::process::id()));
        let path = dir.join(FILE);
        let off = TrayPrefs { keep_running: false, told: true };
        write(&path, &off).unwrap();
        assert_eq!(read(&path), off);
        std::fs::write(&path, "{").unwrap();
        assert_eq!(read(&path), TrayPrefs::default());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// The tray only decides what the window's X does: a quit, an update and a restart all go
    /// through `close`, which never asks it.
    #[test]
    fn quitting_updating_and_restarting_never_ask_the_tray() {
        // A Windows checkout may have CRLF line ends; the search below reads LF.
        let lib = include_str!("lib.rs").replace("\r\n", "\n");
        let close = &lib[lib.find("pub(crate) fn close<").unwrap()..];
        let close = &close[..close.find("
}
").unwrap()];
        assert!(!close.contains("tray"));
        for way in ["app.exit(0)", "Then::Restart", "Then::Update"] {
            assert!(close.contains(way), "{way}");
        }
        assert!(lib.contains("close(&app, Then::Restart)"));
    }

    /// The installer finds a running LocalCode that can quit on `--quit` by this mutex
    /// (installer/src-tauri/src/system.rs): the single-instance plugin's, named after the identifier.
    #[test]
    fn the_identifier_matches_what_the_installer_looks_for() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], "ai.localcode.desktop");
        let installer = include_str!("../../installer/src-tauri/src/system.rs");
        assert!(installer.contains("\"ai.localcode.desktop-sim\""), "the installer looks for the app's mutex");
        assert!(installer.contains(QUIT_ARG));
    }
}
