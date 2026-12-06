mod agent;
mod display;
mod images;
mod voice;
mod notify;
mod quick;
mod terminal;
mod themes;
mod tour;
mod tray;
mod update;

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Sender};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, State, WebviewWindowBuilder, Window, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_window_state::StateFlags;


#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // The update preview (LOCALCODE_DEMO_UPDATE) keeps the installed app's window place as it is.
    let demo = update::demo();
    let builder = tauri::Builder::default();
    // First of all plugins: a second start shows this app's window (or, with --quit, quits it)
    // and ends at once (src/tray.rs).
    #[cfg(desktop)]
    let builder = match tray::single_instance(demo.is_some(), std::env::var_os("LOCALCODE_HOME").as_deref()) {
        true => builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| tray::second_start(app, args))),
        false => builder,
    };
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());
    let builder = match demo {
        Some(_) => builder,
        None => builder.plugin(
            // The quick entry window places itself where the pointer is, never where it was last.
            tauri_plugin_window_state::Builder::default().with_state_flags(window_state_flags()).with_denylist(&[quick::LABEL]).build(),
        ),
    };
    let app = builder
        .manage(update::DemoMode(demo))
        .manage(agent::Agent::default())
        .manage(Closing::default())
        .manage(update::Updates::default())
        .manage(terminal::Terminals::default())
        .manage(voice::LocalWhisper::default())
        .invoke_handler(tauri::generate_handler![
            agent::agent_send,
            agent::agent_restart,
            agent::agent_status,
            closing_ready,
            save_markdown,
            themes::save_theme,
            themes::open_theme,
            images::save_image,
            voice::voice_builtin,
            voice::voice_builtin_available,
            update::update_check,
            update::update_download,
            update::update_restart,
            update::update_discard,
            update::update_demo_restart,
            display::display_get,
            display::display_set,
            app_restart,
            quick::quick_get,
            quick::quick_set,
            quick::quick_show,
            quick::quick_hide,
            quick::quick_fit,
            quick::quick_hand_over,
            tray::tray_get,
            tray::tray_set,
            tray::app_quit,
            terminal::term_open,
            terminal::term_write,
            terminal::term_resize,
            terminal::term_close,
            terminal::term_list,
            terminal::term_attach
        ])
        .setup(|app| {
            // `--quit` with no LocalCode running (one that runs got it and this start ended already).
            if tray::wants_quit(&std::env::args().collect::<Vec<_>>()) {
                std::process::exit(0);
            }
            #[cfg(desktop)]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            notify::init(app.handle());
            // Quick entry: its system-wide shortcut and the tray (src/quick.rs).
            #[cfg(desktop)]
            {
                app.handle().plugin(quick::plugin())?;
                quick::init(app.handle())?;
            }
            // The window comes from tauri.conf.json ("create": false), built here
            // so its browser flags can depend on LOCALCODE_GPU.
            let mut config = app.config().app.windows.first().cloned().ok_or("tauri.conf.json has no window")?;
            // The app draws its own top row. macOS keeps its traffic lights over it (titleBarStyle
            // Overlay); Windows and Linux get no system frame and the app draws the controls.
            config.decorations = cfg!(target_os = "macos");
            let mut window = WebviewWindowBuilder::from_config(app.handle(), &config)?;
            let mode = display::startup_mode(app.handle());
            app.manage(display::Running(mode));
            if let Some(args) = display::browser_args(mode) {
                window = window.additional_browser_args(&args);
            }
            if let Some(demo) = app.state::<update::DemoMode>().0 {
                window = window.initialization_script(update::demo_script(demo)).data_directory(update::demo_data_dir(demo));
            }
            // The tour preview (LOCALCODE_DEMO_TOUR) shows the first-start tour whatever is stored.
            if tour::demo() {
                window = window.initialization_script(tour::DEMO_SCRIPT);
            }
            window.build()?;
            // A missing agent is not fatal: the UI reads the error via agent_status.
            app.state::<agent::Agent>().start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // The quick entry window only hides; it never closes the app.
            _ if window.label() == quick::LABEL => quick::on_window_event(window, event),
            // Its X and Alt+F4 hide it in the tray, or quit with the tray turned off (src/tray.rs).
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                tray::close_requested(window);
            }
            WindowEvent::Focused(true) => set_memory_target(window, false),
            // Minimize and restore both arrive as a resize.
            WindowEvent::Resized(_) => set_memory_target(window, in_background(window)),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while running LocalCode");

    app.run(|app, event| match event {
        // Cmd+Q and other quits from outside take the same way out as closing the window; the
        // exit that path ends with comes with a code and goes through.
        RunEvent::ExitRequested { api, code: None, .. } => {
            api.prevent_exit();
            close(app, Then::Exit);
        }
        // macOS: a click on the Dock icon brings the hidden window back.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => tray::show_main(app),
        RunEvent::Exit => {
            // The terminals' shells and all they started end with the app.
            terminal::close_all(app);
            app.state::<agent::Agent>().stop();
            // The bundled speech server, if a dictation started it (voice.rs).
            app.state::<voice::LocalWhisper>().stop();
        }
        _ => {}
    });
}

/// How long a closing window waits for the webview's cancels before it closes the agent's stdin.
const CANCEL_WAIT: Duration = Duration::from_millis(800);

/// Set once the window is closing; the webview's `closing_ready` sends on it.
#[derive(Default)]
struct Closing(Mutex<Option<Sender<()>>>);

/// What the close path ends with.
pub(crate) enum Then {
    Exit,
    /// Install the downloaded update where that waits for the restart (Windows), then restart.
    Update,
    /// Start again (a setting that only applies at start changed).
    Restart,
    /// The update preview: a pretend install, then a real restart.
    DemoUpdate,
}

/// The window goes at once; the agent gets session/cancel for running turns (from the webview),
/// then its stdin closes and it has its grace period, all off the event loop.
pub(crate) fn close<R: Runtime>(app: &AppHandle<R>, then: Then) {
    let app = app.clone();
    let (ready, cancels_sent) = mpsc::channel();
    {
        let closing = app.state::<Closing>();
        let mut slot = closing.0.lock().unwrap();
        if slot.is_some() {
            return;
        }
        *slot = Some(ready);
    }
    // An update keeps the window on its farewell until the process hands over to the installer
    // (or restarts), so the screen is never empty in between.
    if !matches!(then, Then::Update | Then::DemoUpdate) {
        for window in app.webview_windows().values() {
            let _ = window.hide();
        }
    }
    let _ = app.emit("app://closing", ());
    thread::spawn(move || {
        // A webview that does not answer (hung, or no agent) only costs this wait.
        let _ = cancels_sent.recv_timeout(CANCEL_WAIT);
        terminal::close_all(&app);
        app.state::<agent::Agent>().stop();
        match then {
            Then::Exit => app.exit(0),
            Then::Restart => app.request_restart(),
            Then::Update => match update::apply(&app) {
                // A coded exit request, which the run loop lets through, then the new version starts.
                Ok(()) => app.request_restart(),
                Err(reason) => reopen(&app, reason),
            },
            Then::DemoUpdate => {
                update::demo_apply();
                app.request_restart();
            }
        }
    });
}

/// The update could not be put in place: the window comes back and the webview restarts the
/// agent and says why.
fn reopen<R: Runtime>(app: &AppHandle<R>, reason: String) {
    *app.state::<Closing>().0.lock().unwrap() = None;
    for window in app.webview_windows().values().filter(|w| w.label() != quick::LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit("update://failed", reason);
}

/// Closes like the window's close button (chats are saved, the agent stops), then starts again.
#[tauri::command]
fn app_restart<R: Runtime>(app: AppHandle<R>) {
    close(&app, Then::Restart);
}

#[tauri::command]
fn closing_ready(closing: State<'_, Closing>) {
    if let Some(ready) = closing.0.lock().unwrap().as_ref() {
        let _ = ready.send(());
    }
}

/// Exports a chat: the save dialog runs here, so no path ever comes over IPC. Resolves with the
/// path written, or None when the dialog was cancelled.
#[tauri::command]
async fn save_markdown<R: Runtime>(window: Window<R>, default_name: String, contents: String) -> Result<Option<String>, String> {
    let dialog = window
        .dialog()
        .file()
        .set_title("Export chat")
        .set_file_name(safe_file_name(&default_name))
        .add_filter("Markdown", &["md"]);
    #[cfg(desktop)]
    let dialog = dialog.set_parent(&window);
    let Some(picked) = dialog.blocking_save_file() else { return Ok(None) };
    let path = picked.into_path().map_err(|_| "Could not save the chat: the dialog gave no file path.".to_string())?;
    // The dialog asked before replacing the file it returned, but not a `.md` added here.
    let replace = is_md(&path);
    let path = with_md_extension(path);
    write_export(&path, &contents, replace)?;
    Ok(Some(path.display().to_string()))
}

/// Without `replace`, an existing file is left alone (create_new, so nothing can slip in between).
fn write_export(path: &Path, contents: &str, replace: bool) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("Could not save to {}: {e}", path.display());
    if replace {
        return std::fs::write(path, contents).map_err(failed);
    }
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            format!("{name} already exists, so the chat was not saved. Export again and pick {name} to replace it, or choose another name.")
        } else {
            failed(e)
        }
    })?;
    file.write_all(contents.as_bytes()).map_err(failed)
}

/// The dialog's suggested name, from a chat title (which the model may have written): one plain
/// file name, never a path, a device or something Windows refuses, ending in `.md`.
fn safe_file_name(title: &str) -> String {
    const MAX_CHARS: usize = 100;
    let last = title.rsplit(['/', '\\']).next().unwrap_or("");
    let kept: String = last.chars().filter(|c| !c.is_control() && !"\\/:*?\"<>|".contains(*c)).collect();
    let stem = match kept.len().checked_sub(3) {
        Some(at) if kept.is_char_boundary(at) && kept[at..].eq_ignore_ascii_case(".md") => &kept[..at],
        _ => kept.as_str(),
    };
    let trim = |s: &str| s.trim_matches(['.', ' ']).to_string();
    let capped: String = trim(stem).chars().take(MAX_CHARS).collect();
    let mut name = trim(&capped);
    if name.is_empty() {
        name = "chat".into();
    }
    // CON, NUL, COM1 and the like are devices on Windows, also with an extension after them.
    let base_end = name.find('.').unwrap_or(name.len());
    let base = name[..base_end].trim_end().to_ascii_uppercase();
    let numbered = |p: &str| base.len() == 4 && base.starts_with(p) && base.as_bytes()[3].is_ascii_digit();
    if matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT") {
        name.insert_str(base_end, "-chat");
    }
    format!("{name}.md")
}

fn is_md(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

/// `notes` and `notes.v2` become `notes.md` and `notes.v2.md`; `notes.md` stays.
fn with_md_extension(path: PathBuf) -> PathBuf {
    if is_md(&path) {
        return path;
    }
    let mut name = path.into_os_string();
    name.push(".md");
    PathBuf::from(name)
}

/// Everything the window-state plugin can keep except decorations: a state saved while the window
/// still had the system's title bar would bring that bar back over the app's own.
pub(crate) fn window_state_flags() -> StateFlags {
    StateFlags::all() - StateFlags::DECORATIONS
}

fn in_background(window: &tauri::Window) -> bool {
    window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(true)
}

/// While minimized or hidden WebView2 may give memory back (it trims caches and
/// working set); back to normal when the window is shown or focused again.
#[cfg(windows)]
pub(crate) fn set_memory_target(window: &tauri::Window, low: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use std::sync::atomic::{AtomicBool, Ordering};
    use windows_core::Interface;

    // The level last set, so a drag resize does not set it again on every step.
    static MEMORY_LOW: AtomicBool = AtomicBool::new(false);
    if MEMORY_LOW.swap(low, Ordering::Relaxed) == low {
        return;
    }
    let Some(webview) = window.get_webview_window(window.label()) else { return };
    let _ = webview.with_webview(move |platform| unsafe {
        // Older WebView2 runtimes lack ICoreWebView2_19; then there is nothing to do.
        let Ok(core) = platform.controller().CoreWebView2() else { return };
        let Ok(core) = core.cast::<ICoreWebView2_19>() else { return };
        let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
        let _ = core.SetMemoryUsageTargetLevel(level);
    });
}

#[cfg(not(windows))]
pub(crate) fn set_memory_target(_window: &tauri::Window, _low: bool) {}

#[cfg(test)]
mod tests {
    use super::{safe_file_name, window_state_flags, with_md_extension, write_export};
    use std::path::PathBuf;
    use tauri_plugin_window_state::StateFlags;

    #[test]
    fn window_state_keeps_size_and_place_but_not_decorations() {
        let flags = window_state_flags();
        assert!(!flags.contains(StateFlags::DECORATIONS));
        assert!(flags.contains(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED));
    }

    #[test]
    fn default_name_is_one_plain_file_name() {
        // Paths from a model-written title keep only their last part.
        assert_eq!(safe_file_name("..\\x"), "x.md");
        assert_eq!(safe_file_name("../x"), "x.md");
        assert_eq!(safe_file_name("\\\\host\\share\\x"), "x.md");
        assert_eq!(safe_file_name("C:\\a\\b"), "b.md");
        assert_eq!(safe_file_name("C:x"), "Cx.md");
        // Windows device names cannot be files.
        assert_eq!(safe_file_name("CON"), "CON-chat.md");
        assert_eq!(safe_file_name("con.md"), "con-chat.md");
        assert_eq!(safe_file_name("lpt1.notes"), "lpt1-chat.notes.md");
        assert_eq!(safe_file_name(""), "chat.md");
        assert_eq!(safe_file_name(" ... "), "chat.md");
        assert_eq!(safe_file_name("a*b?c\"d<e>f|g\u{0}h\u{1f}i"), "abcdefghi.md");
        assert_eq!(safe_file_name(" .Fix the login. "), "Fix the login.md");
        assert_eq!(safe_file_name("Fix the login.md"), "Fix the login.md");
        let long = "x".repeat(300);
        assert_eq!(safe_file_name(&long), format!("{}.md", "x".repeat(100)));
        assert_eq!(safe_file_name(&format!("{}. tail", "y".repeat(99))), format!("{}.md", "y".repeat(99)));
    }

    #[test]
    fn adds_md_only_when_missing() {
        assert_eq!(with_md_extension(PathBuf::from("/d/notes")), PathBuf::from("/d/notes.md"));
        assert_eq!(with_md_extension(PathBuf::from("/d/notes.v2")), PathBuf::from("/d/notes.v2.md"));
        assert_eq!(with_md_extension(PathBuf::from("/d/notes.md")), PathBuf::from("/d/notes.md"));
        assert_eq!(with_md_extension(PathBuf::from("/d/NOTES.MD")), PathBuf::from("/d/NOTES.MD"));
    }

    #[test]
    fn an_added_extension_never_replaces_a_file_unasked() {
        let dir = std::env::temp_dir().join(format!("localcode-export-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let existing = dir.join("notes.md");
        std::fs::write(&existing, "old").unwrap();
        // `notes` was picked, so the dialog asked about `notes`, not about `notes.md`.
        assert_eq!(
            write_export(&existing, "new", false).unwrap_err(),
            "notes.md already exists, so the chat was not saved. Export again and pick notes.md to replace it, or choose another name."
        );
        assert_eq!(std::fs::read_to_string(&existing).unwrap(), "old");
        // The dialog returned `notes.md` itself and asked before replacing it.
        write_export(&existing, "new", true).unwrap();
        assert_eq!(std::fs::read_to_string(&existing).unwrap(), "new");
        let fresh = dir.join("fresh.md");
        write_export(&fresh, "first", false).unwrap();
        assert_eq!(std::fs::read_to_string(&fresh).unwrap(), "first");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
