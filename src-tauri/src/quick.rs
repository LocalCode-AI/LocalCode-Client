// Quick entry: a small floating window for one question from any app, opened by a system-wide
// shortcut (default Ctrl+Alt+Space) or the tray. The window (quick.html, src/quick/) never talks
// to the agent itself: the main window runs its chat and sends it the answer (src/state/quick.ts).
//
// Only the one shortcut is registered with the system, and only from here: the webview gets no
// global-shortcut permission, so nothing else is ever listened to, and no key is sent anywhere.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::{display, update};

pub const LABEL: &str = "quick";
const MAIN: &str = "main";
pub const DEFAULT_SHORTCUT: &str = "Ctrl+Alt+Space";
const FILE: &str = "quick.json";
/// Set (to anything but 0) for test runs and screen recordings: no shortcut is taken from the system.
const OFF_VAR: &str = "LOCALCODE_NO_GLOBAL_SHORTCUT";

/// The window's width in logical px: the panel (640) and its shadow's room on both sides.
const WIDTH: f64 = 680.0;
/// Its height follows the panel (quick_fit), within these.
const MIN_HEIGHT: f64 = 96.0;
const MAX_HEIGHT: f64 = 640.0;
const START_HEIGHT: f64 = 140.0;
/// Where the window's top sits on the screen, as a share of the screen's height.
const TOP_SHARE: f64 = 0.2;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct QuickPrefs {
    pub shortcut: String,
    pub enabled: bool,
    /// The window goes when another window takes the focus.
    pub close_on_blur: bool,
}

impl Default for QuickPrefs {
    fn default() -> Self {
        Self { shortcut: DEFAULT_SHORTCUT.into(), enabled: true, close_on_blur: true }
    }
}

/// What Settings shows.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct QuickState {
    pub shortcut: String,
    pub enabled: bool,
    pub close_on_blur: bool,
    /// The shortcut is registered with the system right now.
    pub active: bool,
    /// Why it is not, when it should be (another app has it).
    pub error: Option<String>,
    /// LOCALCODE_NO_GLOBAL_SHORTCUT is set: no shortcut is taken this run.
    pub off_by_env: bool,
}

#[derive(Default)]
pub struct Quick(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    prefs: QuickPrefs,
    /// The shortcut registered with the system, in its canonical form.
    registered: Option<String>,
    error: Option<String>,
}

// ── Shortcuts: what may be one, and moving the registration ─────────────────

const MODIFIERS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Super"];

/// Taken by the system, or by nearly every app: never the quick entry's.
const RESERVED: &[&str] = &[
    "Alt+Space", "Alt+Enter", "Ctrl+Alt+Enter", "Ctrl+Shift+Enter", "Alt+F4", "Ctrl+F4", "Alt+Shift+F4", "Ctrl+Alt+F4",
    "Super+Space", "Ctrl+Super+Space", "Shift+Super+Space", "Alt+Super+Space", "Ctrl+Space", "Ctrl+Shift+Space",
    "Super+L", "Super+D", "Super+E", "Super+R", "Super+M", "Super+V", "Super+Period", "Shift+Super+S",
    "Ctrl+Shift+Super+B", "Ctrl+Alt+Super+Space",
];

fn key_name(token: &str) -> Option<String> {
    let up = token.to_ascii_uppercase();
    let named = match up.as_str() {
        "SPACE" => "Space",
        "ENTER" | "RETURN" => "Enter",
        "COMMA" | "," => "Comma",
        "PERIOD" | "." => "Period",
        "SLASH" | "/" => "Slash",
        "BACKSLASH" | "\\" => "Backslash",
        "SEMICOLON" | ";" => "Semicolon",
        "QUOTE" | "'" => "Quote",
        "BACKQUOTE" | "`" => "Backquote",
        "MINUS" | "-" => "Minus",
        "EQUAL" | "=" => "Equal",
        "BRACKETLEFT" | "[" => "BracketLeft",
        "BRACKETRIGHT" | "]" => "BracketRight",
        "ARROWUP" | "UP" => "ArrowUp",
        "ARROWDOWN" | "DOWN" => "ArrowDown",
        "ARROWLEFT" | "LEFT" => "ArrowLeft",
        "ARROWRIGHT" | "RIGHT" => "ArrowRight",
        _ => "",
    };
    if !named.is_empty() {
        return Some(named.into());
    }
    let plain = up.strip_prefix("KEY").filter(|r| r.len() == 1).or_else(|| up.strip_prefix("DIGIT").filter(|r| r.len() == 1)).unwrap_or(&up);
    if plain.len() == 1 && plain.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Some(plain.into());
    }
    if let Some(n) = up.strip_prefix('F').and_then(|n| n.parse::<u8>().ok()) {
        if (1..=12).contains(&n) && up == format!("F{n}") {
            return Some(up);
        }
    }
    None
}

fn is_function_key(key: &str) -> bool {
    key.len() > 1 && key.starts_with('F') && key[1..].chars().all(|c| c.is_ascii_digit())
}

/// The shortcut in one written form (`Ctrl+Alt+Space`: Ctrl, Alt, Shift, Super, then the key), or a
/// sentence saying why it cannot be the quick entry's.
pub fn normalize(input: &str) -> Result<String, String> {
    let input = input.trim();
    if input.is_empty() {
        return Err("Press the keys for the shortcut first.".into());
    }
    let mut mods = [false; 4];
    let mut key: Option<String> = None;
    for raw in input.split('+') {
        let token = raw.trim();
        let at = match token.to_ascii_uppercase().as_str() {
            "CTRL" | "CONTROL" => Some(0),
            "ALT" | "OPTION" => Some(1),
            "SHIFT" => Some(2),
            "SUPER" | "WIN" | "WINDOWS" | "META" | "CMD" | "COMMAND" => Some(3),
            _ => None,
        };
        if let Some(i) = at {
            mods[i] = true;
            continue;
        }
        if token.is_empty() || key.is_some() {
            return Err("A shortcut has one key with Ctrl, Alt, Shift or Win/Cmd.".into());
        }
        key = Some(key_name(token).ok_or_else(|| format!("{token} cannot be part of the shortcut. Use a letter, a digit, F1 to F12 or Space."))?);
    }
    let Some(key) = key else {
        return Err("Add a key to the modifiers, such as Space.".into());
    };
    let [ctrl, alt, shift, sup] = mods;
    if !ctrl && !alt && !sup {
        return Err("Use Ctrl, Alt or Win/Cmd with the key, so typing never opens quick entry.".into());
    }
    let mut parts: Vec<&str> = MODIFIERS.iter().zip(mods).filter(|(_, on)| *on).map(|(m, _)| *m).collect();
    parts.push(&key);
    let shortcut = parts.join("+");
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(&shortcut)) {
        return Err(format!("{shortcut} belongs to the system. Pick another shortcut."));
    }
    // Ctrl+K, Cmd+C and the like are every app's own commands; a global one would take them away.
    if !alt && !shift && (ctrl != sup) && !is_function_key(&key) {
        return Err(format!("Apps use {shortcut} for their own commands. Add Alt or Shift."));
    }
    Ok(shortcut)
}

/// The system's list of global shortcuts, behind a trait so the moves below are tested without it.
pub trait Registrar {
    fn register(&mut self, shortcut: &str) -> Result<(), String>;
    fn unregister(&mut self, shortcut: &str);
}

/// Moves the registration from `current` to `next` (None: none). When `next` cannot be had, the
/// current one stays registered and the answer says why.
pub fn switch(reg: &mut impl Registrar, current: Option<&str>, next: Option<&str>) -> Result<(), String> {
    if current == next {
        return Ok(());
    }
    if let Some(c) = current {
        reg.unregister(c);
    }
    let Some(n) = next else { return Ok(()) };
    if reg.register(n).is_ok() {
        return Ok(());
    }
    if let Some(c) = current {
        let _ = reg.register(c);
    }
    Err(format!("{n} is already used by another app. Pick another shortcut."))
}

struct System<'a, R: Runtime>(&'a AppHandle<R>);

impl<R: Runtime> Registrar for System<'_, R> {
    fn register(&mut self, shortcut: &str) -> Result<(), String> {
        self.0.global_shortcut().register(shortcut).map_err(|e| e.to_string())
    }
    fn unregister(&mut self, shortcut: &str) {
        let _ = self.0.global_shortcut().unregister(shortcut);
    }
}

fn off_by_env() -> bool {
    std::env::var(OFF_VAR).is_ok_and(|v| !v.is_empty() && v != "0")
}

// ── Saved choice ────────────────────────────────────────────────────────────

fn prefs_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FILE))
}

/// The saved choice; a broken file or a shortcut that is no longer allowed means the default.
pub fn read(path: &Path) -> QuickPrefs {
    let mut prefs: QuickPrefs = std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    prefs.shortcut = normalize(&prefs.shortcut).unwrap_or_else(|_| DEFAULT_SHORTCUT.into());
    prefs
}

pub fn write(path: &Path, prefs: &QuickPrefs) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string(prefs).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn state_of(inner: &Inner) -> QuickState {
    QuickState {
        shortcut: inner.prefs.shortcut.clone(),
        enabled: inner.prefs.enabled,
        close_on_blur: inner.prefs.close_on_blur,
        active: inner.registered.is_some(),
        error: inner.error.clone(),
        off_by_env: off_by_env(),
    }
}

// ── Start ───────────────────────────────────────────────────────────────────

/// The global-shortcut plugin, whose only shortcut is the quick entry's.
pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                toggle(app);
            }
        })
        .build()
}

/// Reads the saved choice, takes the shortcut and puts LocalCode in the tray. Called once from setup.
pub fn init<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let prefs = prefs_path(app).map(|p| read(&p)).unwrap_or_default();
    let mut inner = Inner { prefs, registered: None, error: None };
    if inner.prefs.enabled && !off_by_env() {
        let next = inner.prefs.shortcut.clone();
        match switch(&mut System(app), None, Some(&next)) {
            Ok(()) => inner.registered = Some(next),
            Err(why) => inner.error = Some(why),
        }
    }
    let shortcut = inner.registered.clone();
    app.manage(Quick(Mutex::new(inner)));
    crate::tray::init(app, shortcut.as_deref())
}

// ── The window ──────────────────────────────────────────────────────────────

/// Where the window goes on a screen at (`x`, `y`) of `width` by `height` physical px with `scale`:
/// centred, its top a fifth of the way down.
pub fn placement(screen: (i32, i32), size: (u32, u32), scale: f64) -> (i32, i32) {
    let w = (WIDTH * scale).round() as i32;
    let x = screen.0 + (size.0 as i32 - w) / 2;
    let y = screen.1 + (size.1 as f64 * TOP_SHARE).round() as i32;
    (x, y)
}

pub fn clamp_height(height: f64) -> f64 {
    if height.is_finite() { height.clamp(MIN_HEIGHT, MAX_HEIGHT) } else { START_HEIGHT }
}

fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("quick.html".into()))
        .title("LocalCode quick entry")
        .inner_size(WIDTH, START_HEIGHT)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(true);
    // On Windows the panel floats in a clear window and draws its own shadow; elsewhere the window
    // is the panel (the page knows by its engine, src/quick/main.tsx).
    #[cfg(windows)]
    {
        builder = builder.transparent(true).shadow(false).background_color(tauri::window::Color(0, 0, 0, 0));
    }
    // Every webview of the app shares one browser process: its flags must be the main window's.
    if let Some(args) = display::browser_args(app.state::<display::Running>().0) {
        builder = builder.additional_browser_args(&args);
    }
    builder.build()
}

fn place<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(m) = monitor else { return };
    let (x, y) = placement((m.position().x, m.position().y), (m.size().width, m.size().height), m.scale_factor());
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// Shows the window, built the first time; a second call while it has the focus lets it go.
pub fn toggle<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    // Off the event loop: building a webview from inside an event handler can block on Windows.
    std::thread::spawn(move || {
        if let Some(w) = app.get_webview_window(LABEL) {
            if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) {
                // The page plays its leave, then hides itself (quick_hide).
                let _ = app.emit_to(LABEL, "quick://dismiss", ());
                return;
            }
        }
        show(&app);
    });
}

pub(crate) fn show_soon<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || show(&app));
}

fn show<R: Runtime>(app: &AppHandle<R>) {
    // The update preview runs on a throwaway profile of its own; it has no quick entry.
    if app.state::<update::DemoMode>().0.is_some() {
        return;
    }
    let window = match app.get_webview_window(LABEL) {
        Some(w) => w,
        None => match build(app) {
            Ok(w) => w,
            Err(e) => {
                eprintln!("quick entry: {e}");
                return;
            }
        },
    };
    if !window.is_visible().unwrap_or(false) {
        place(app, &window);
    }
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit_to(LABEL, "quick://shown", ());
}


fn hide<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.hide();
    }
}

/// Window events of the quick window: closing it (Alt+F4) only hides it, never the app.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = window.hide();
    }
}

/// A chat id as the agent writes them; anything else is not passed on.
pub fn is_chat_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

// ── Commands ────────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn quick_get<R: Runtime>(app: AppHandle<R>) -> QuickState {
    let quick = app.state::<Quick>();
    let inner = quick.0.lock().unwrap();
    state_of(&inner)
}

/// Saves the choice and moves the registration. A shortcut that is refused or taken changes
/// nothing: the current one stays, and the answer says why.
#[tauri::command]
pub async fn quick_set<R: Runtime>(app: AppHandle<R>, shortcut: String, enabled: bool, close_on_blur: bool) -> Result<QuickState, String> {
    let shortcut = normalize(&shortcut)?;
    let quick = app.state::<Quick>();
    let mut inner = quick.0.lock().unwrap();
    let next = (enabled && !off_by_env()).then(|| shortcut.clone());
    switch(&mut System(&app), inner.registered.as_deref(), next.as_deref())?;
    let prefs = QuickPrefs { shortcut, enabled, close_on_blur };
    let path = prefs_path(&app).ok_or("No folder for the app's settings.")?;
    write(&path, &prefs)?;
    inner.prefs = prefs;
    inner.registered = next;
    inner.error = None;
    crate::tray::update(&app, inner.registered.as_deref());
    Ok(state_of(&inner))
}

#[tauri::command]
pub async fn quick_show<R: Runtime>(app: AppHandle<R>) {
    show(&app);
}

#[tauri::command]
pub async fn quick_hide<R: Runtime>(app: AppHandle<R>) {
    hide(&app);
}

/// The page's height in logical px; the window follows it, within limits.
#[tauri::command]
pub async fn quick_fit<R: Runtime>(app: AppHandle<R>, height: f64) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.set_size(LogicalSize::new(WIDTH, clamp_height(height)));
    }
}

/// "Open in LocalCode": the quick window goes, the main window comes forward and opens the chat.
#[tauri::command]
pub async fn quick_hand_over<R: Runtime>(app: AppHandle<R>, chat_id: Option<String>) -> Result<(), String> {
    if let Some(id) = &chat_id {
        if !is_chat_id(id) {
            return Err("Not a chat.".into());
        }
    }
    hide(&app);
    crate::tray::show_main(&app);
    if let Some(id) = chat_id {
        let _ = app.emit_to(MAIN, "quick://open", id);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn writes_every_shortcut_one_way() {
        assert_eq!(normalize("Ctrl+Alt+Space").unwrap(), "Ctrl+Alt+Space");
        assert_eq!(normalize(" alt + control + space ").unwrap(), "Ctrl+Alt+Space");
        assert_eq!(normalize("Cmd+Shift+K").unwrap(), "Shift+Super+K");
        assert_eq!(normalize("Win+Alt+KeyQ").unwrap(), "Alt+Super+Q");
        assert_eq!(normalize("Ctrl+Alt+Digit1").unwrap(), "Ctrl+Alt+1");
        assert_eq!(normalize("Ctrl+Alt+.").unwrap(), "Ctrl+Alt+Period");
        assert_eq!(normalize("ctrl+f9").unwrap(), "Ctrl+F9");
        assert_eq!(normalize("Ctrl+Alt+up").unwrap(), "Ctrl+Alt+ArrowUp");
    }

    #[test]
    fn every_written_form_is_one_the_system_parses() {
        use std::str::FromStr;
        for s in ["Ctrl+Alt+Space", "Shift+Super+K", "Ctrl+Alt+1", "Ctrl+Alt+Period", "Ctrl+F9", "Ctrl+Alt+ArrowUp", "Alt+Shift+Backquote"] {
            let n = normalize(s).unwrap();
            assert!(tauri_plugin_global_shortcut::Shortcut::from_str(&n).is_ok(), "{n}");
        }
    }

    #[test]
    fn refuses_what_would_take_keys_from_typing_or_from_other_apps() {
        // No modifier, or only Shift: typing would open it.
        assert!(normalize("Space").unwrap_err().contains("Ctrl, Alt or Win/Cmd"));
        assert!(normalize("Shift+A").unwrap_err().contains("Ctrl, Alt or Win/Cmd"));
        // Every app's own commands.
        assert_eq!(normalize("Ctrl+C").unwrap_err(), "Apps use Ctrl+C for their own commands. Add Alt or Shift.");
        assert!(normalize("Cmd+K").unwrap_err().starts_with("Apps use Super+K"));
        // The system's.
        assert_eq!(normalize("Alt+Space").unwrap_err(), "Alt+Space belongs to the system. Pick another shortcut.");
        assert!(normalize("Alt+F4").is_err());
        assert!(normalize("Win+L").is_err());
        assert!(normalize("Ctrl+Space").is_err());
        // Not a shortcut at all.
        assert!(normalize("").is_err());
        assert!(normalize("Ctrl+Alt").unwrap_err().contains("Add a key"));
        assert!(normalize("Ctrl+Alt+A+B").unwrap_err().contains("one key"));
        assert!(normalize("Ctrl+Alt+Escape").unwrap_err().contains("cannot be part"));
        assert!(normalize("Ctrl+Alt+Delete").is_err());
        assert!(normalize("Ctrl+Alt+F13").is_err());
        assert!(normalize("Ctrl++").is_err());
    }

    #[derive(Default)]
    struct Fake {
        /// Held by other apps.
        taken: HashSet<String>,
        mine: Vec<String>,
    }

    impl Registrar for Fake {
        fn register(&mut self, s: &str) -> Result<(), String> {
            if self.taken.contains(s) || self.mine.iter().any(|m| m == s) {
                return Err("HotKey already registered".into());
            }
            self.mine.push(s.into());
            Ok(())
        }
        fn unregister(&mut self, s: &str) {
            self.mine.retain(|m| m != s);
        }
    }

    #[test]
    fn moves_the_registration_and_keeps_the_old_one_on_a_conflict() {
        let mut sys = Fake::default();
        switch(&mut sys, None, Some("Ctrl+Alt+Space")).unwrap();
        assert_eq!(sys.mine, ["Ctrl+Alt+Space"]);
        // The same again changes nothing (no unregister and register in between).
        switch(&mut sys, Some("Ctrl+Alt+Space"), Some("Ctrl+Alt+Space")).unwrap();
        assert_eq!(sys.mine, ["Ctrl+Alt+Space"]);
        // Another app holds the new one: the old one stays.
        sys.taken.insert("Ctrl+Alt+K".into());
        let why = switch(&mut sys, Some("Ctrl+Alt+Space"), Some("Ctrl+Alt+K")).unwrap_err();
        assert_eq!(why, "Ctrl+Alt+K is already used by another app. Pick another shortcut.");
        assert_eq!(sys.mine, ["Ctrl+Alt+Space"]);
        // A free one replaces it.
        switch(&mut sys, Some("Ctrl+Alt+Space"), Some("Ctrl+Alt+J")).unwrap();
        assert_eq!(sys.mine, ["Ctrl+Alt+J"]);
        // Off lets it go.
        switch(&mut sys, Some("Ctrl+Alt+J"), None).unwrap();
        assert!(sys.mine.is_empty());
        // Taken at the start: nothing is registered, and it says why.
        sys.taken.insert("Ctrl+Alt+Space".into());
        assert!(switch(&mut sys, None, Some("Ctrl+Alt+Space")).is_err());
        assert!(sys.mine.is_empty());
    }

    /// The system's real list: another holder of a shortcut makes the switch fail and keeps the old
    /// one. Uses a combination hardly anyone has, and lets go of everything at once.
    #[test]
    fn a_shortcut_another_holder_has_is_refused_by_the_system() {
        use global_hotkey::{hotkey::HotKey, GlobalHotKeyManager};
        use std::str::FromStr;
        struct Real(GlobalHotKeyManager);
        impl Registrar for Real {
            fn register(&mut self, s: &str) -> Result<(), String> {
                self.0.register(HotKey::from_str(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
            }
            fn unregister(&mut self, s: &str) {
                if let Ok(h) = HotKey::from_str(s) {
                    let _ = self.0.unregister(h);
                }
            }
        }
        let (Ok(other), Ok(mine)) = (GlobalHotKeyManager::new(), GlobalHotKeyManager::new()) else { return };
        let taken = normalize("Ctrl+Alt+Shift+F11").unwrap();
        let free = normalize("Ctrl+Alt+Shift+F12").unwrap();
        // Someone else already has it on this computer: nothing to learn here.
        let Ok(held) = HotKey::from_str(&taken).map(|h| other.register(h).map(|_| h)) else { return };
        let Ok(held) = held else { return };
        let mut me = Real(mine);
        let why = switch(&mut me, None, Some(&taken)).unwrap_err();
        assert_eq!(why, format!("{taken} is already used by another app. Pick another shortcut."));
        if switch(&mut me, None, Some(&free)).is_ok() {
            // Moving to the taken one fails and keeps the free one.
            assert!(switch(&mut me, Some(&free), Some(&taken)).is_err());
            assert!(me.register(&free).is_err(), "the old shortcut is still registered");
            switch(&mut me, Some(&free), None).unwrap();
        }
        let _ = other.unregister(held);
    }

    #[test]
    fn prefs_survive_a_round_trip_and_anything_broken_means_the_default() {
        let dir = std::env::temp_dir().join(format!("lc-quick-{}", std::process::id()));
        let path = dir.join(FILE);
        let mine = QuickPrefs { shortcut: "Shift+Super+K".into(), enabled: false, close_on_blur: false };
        write(&path, &mine).unwrap();
        assert_eq!(read(&path), mine);
        // A hand-edited shortcut that is not allowed falls back to the default, the rest stays.
        std::fs::write(&path, r#"{"shortcut":"Ctrl+C","enabled":false}"#).unwrap();
        assert_eq!(read(&path), QuickPrefs { shortcut: DEFAULT_SHORTCUT.into(), enabled: false, close_on_blur: true });
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(read(&path), QuickPrefs::default());
        assert_eq!(read(&dir.join("missing.json")), QuickPrefs::default());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_window_sits_centred_a_fifth_down_the_screen_with_the_pointer() {
        assert_eq!(placement((0, 0), (1920, 1080), 1.0), (620, 216));
        // A second screen to the left, scaled 150 %.
        assert_eq!(placement((-2560, 0), (2560, 1440), 1.5), (-2560 + (2560 - 1020) / 2, 288));
        assert_eq!(clamp_height(20.0), MIN_HEIGHT);
        assert_eq!(clamp_height(5000.0), MAX_HEIGHT);
        assert_eq!(clamp_height(f64::NAN), START_HEIGHT);
        assert_eq!(clamp_height(300.0), 300.0);
    }

    #[test]
    fn only_chat_ids_are_handed_over() {
        assert!(is_chat_id("a_k2j3h4g5f6d7"));
        assert!(is_chat_id("0b3c-11ef_x"));
        assert!(!is_chat_id(""));
        assert!(!is_chat_id("../x"));
        assert!(!is_chat_id("a b"));
        assert!(!is_chat_id(&"x".repeat(65)));
    }
}
