//! LocalCode Setup: a small window in the app's own look that installs LocalCode Desktop. It
//! carries the app's NSIS setup (payload.rs) and runs it silently for the current user, so the
//! uninstaller, the Start menu entry and the app's updates work exactly as with that setup.
//!
//! `--demo` (or `--demo=update`) opens a preview that plays the whole flow and never installs,
//! closes or writes anything: every command below answers it without touching the computer.

pub mod install;
pub mod payload;
pub mod plan;
pub mod system;

use plan::Demo;
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindowBuilder};

struct Setup {
    demo: Option<Demo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    demo: Option<Demo>,
    version: String,
    /// Whether this build carries the app (a build without it can only preview).
    payload: bool,
    existing: Option<system::Installed>,
    default_dir: String,
    home: String,
}

#[tauri::command]
fn setup_info(state: State<Setup>) -> Info {
    // The preview shows a first install (or a made-up update), whatever is on this computer.
    let existing = if state.demo.is_some() { None } else { system::installed() };
    Info {
        demo: state.demo,
        version: payload::APP_VERSION.to_string(),
        payload: payload::embedded().is_some(),
        existing,
        default_dir: system::default_dir(),
        home: system::home(),
    }
}

/// A folder picked in the dialog, made into the install folder: `<picked>\LocalCode`.
#[tauri::command]
fn check_dir(dir: String) -> Result<String, String> {
    let dir = plan::check_dir(&dir)?;
    let named = dir.rsplit('\\').next().is_some_and(|last| last.eq_ignore_ascii_case("LocalCode"));
    plan::check_dir(&if named { dir } else { format!(r"{dir}\LocalCode") })
}

#[tauri::command]
fn app_running(state: State<Setup>, dir: String) -> bool {
    if state.demo.is_some() {
        return false;
    }
    plan::check_dir(&dir).is_ok_and(|d| !system::running(&system::app_exe(&d)).is_empty())
}

/// Asks the open app to quit (its tray's Quit, or for an older app its close button) and waits for it, up to 15 s.
#[tauri::command]
async fn close_app(state: State<'_, Setup>, dir: String) -> Result<(), String> {
    if state.demo.is_some() {
        return Ok(());
    }
    let dir = plan::check_dir(&dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        let exe = system::app_exe(&dir);
        // A LocalCode that keeps running in the tray only hides its window on a close: it quits on
        // `--quit` (its tray's Quit), with the same clean end. An older one quits on the close.
        match system::close_way(system::app_quits_on_arg()) {
            system::CloseWay::QuitArg => system::ask_to_quit(&exe),
            system::CloseWay::CloseWindow => {
                for pid in system::running(&exe) {
                    system::ask_to_close(pid);
                }
            }
        }
        let until = Instant::now() + Duration::from_secs(15);
        while Instant::now() < until {
            if system::running(&exe).is_empty() {
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        Err("LocalCode did not close. Close it yourself, then try again.".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Runs the install; its phases arrive as `setup://phase` events.
#[tauri::command]
async fn install(app: AppHandle, state: State<'_, Setup>, request: install::Request) -> Result<(), String> {
    let demo = state.demo.is_some();
    tauri::async_runtime::spawn_blocking(move || {
        install::install_unless_demo(demo, &install::SystemHost, &request, &mut |e| {
            let _ = app.emit("setup://phase", e);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Starts the installed app on its own (it outlives the setup).
#[tauri::command]
fn launch_app(state: State<Setup>, dir: String) -> Result<(), String> {
    if state.demo.is_some() {
        return Ok(());
    }
    let dir = plan::check_dir(&dir)?;
    let exe = system::app_exe(&dir);
    if !exe.is_file() {
        return Err("LocalCode is not in its folder.".into());
    }
    std::process::Command::new(&exe).current_dir(&dir).spawn().map(|_| ()).map_err(|e| format!("Could not open LocalCode: {e}"))
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let demo = plan::demo_from(&args, std::env::var("LOCALCODE_SETUP_DEMO").ok().as_deref());
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Setup { demo })
        .invoke_handler(tauri::generate_handler![setup_info, check_dir, app_running, close_app, install, launch_app, quit])
        .setup(|app| {
            let config = app.config().app.windows.first().cloned().ok_or("tauri.conf.json has no window")?;
            // The webview's working files go to the temp folder, in private mode: a setup leaves
            // nothing of its own behind in the user's AppData.
            let data = std::env::temp_dir().join("LocalCode-Setup-WebView");
            WebviewWindowBuilder::from_config(app.handle(), &config)?.data_directory(data).incognito(true).build()?;
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_focus();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running LocalCode Setup");
}
