//! The app's own updates: latest.json of the newest GitHub release (tauri.conf.json >
//! plugins.updater), checked, downloaded and verified against the embedded public key by
//! tauri-plugin-updater. The webview only reaches the three commands below; the plugin's own
//! commands are not granted to it.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// A check that hangs (a captive portal, a stalled proxy) must not keep "Checking" up for long.
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
/// How often a download without a known size reports progress.
const PROGRESS_STEP: u64 = 1 << 20;
/// A download that gets no data for this long is given up (the banner then offers Try again).
const STALL_LIMIT: Duration = Duration::from_secs(60);

const NOT_VERIFIED: &str = "The update could not be verified and was not installed.";
const NOT_READY: &str = "No update is ready. Check for updates again.";
const STALLED: &str = "The download stopped for a minute, so it was cancelled. Check your connection and try again.";
const PACKAGE_REFUSED: &str =
    "The update could not be installed. The system's package installer refused it, or its password prompt was cancelled.";
/// Why the agent does not restart once a staged update has replaced its files.
pub const RESTART_TO_FINISH: &str = "LocalCode was updated. Restart it to finish the update.";

/// The update preview (LOCALCODE_DEMO_UPDATE=1, or `fail` for a download that fails once): the
/// webview pretends an update (src/state/updateDemo.ts) and the restart is a real one, but nothing
/// is downloaded or installed. Never on without the variable.
pub const DEMO_VAR: &str = "LOCALCODE_DEMO_UPDATE";
/// Set for the process a preview restarts into, so it shows the "Updated" moment.
const DEMO_UPDATED_VAR: &str = "LOCALCODE_DEMO_UPDATED";
/// How long the preview's pretend installer takes, with the window on its farewell.
const DEMO_INSTALL: Duration = Duration::from_millis(1400);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Demo {
    Offer,
    /// The first download fails, so the error and Try again can be seen.
    Fail,
    /// Started by the preview's restart.
    Updated,
}

impl Demo {
    fn name(self) -> &'static str {
        match self {
            Demo::Offer => "offer",
            Demo::Fail => "fail",
            Demo::Updated => "updated",
        }
    }
}

/// The preview from the two variables; anything but `1`, `offer` or `fail` is no preview.
fn demo_from(var: Option<&str>, updated: Option<&str>) -> Option<Demo> {
    let mode = match var?.trim() {
        "1" | "offer" => Demo::Offer,
        "fail" => Demo::Fail,
        _ => return None,
    };
    Some(if updated == Some("1") { Demo::Updated } else { mode })
}

/// Read once at start. The marker for the "Updated" moment is taken off the environment, so a
/// later restart (or the agent) does not inherit it.
pub fn demo() -> Option<Demo> {
    let var = std::env::var(DEMO_VAR).ok();
    let updated = std::env::var(DEMO_UPDATED_VAR).ok();
    std::env::remove_var(DEMO_UPDATED_VAR);
    demo_from(var.as_deref(), updated.as_deref())
}

/// What the webview reads before its first script runs (a fixed word, never outside input).
pub fn demo_script(demo: Demo) -> String {
    format!("window.__LOCALCODE_DEMO_UPDATE__ = \"{}\";", demo.name())
}

/// The preview's own webview data (storage, cache), so it never touches the installed app's.
/// A new preview starts clean; the one a preview restarts into keeps it.
pub fn demo_data_dir(demo: Demo) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join("LocalCode-update-preview");
    if demo != Demo::Updated {
        let _ = std::fs::remove_dir_all(&dir);
    }
    dir
}

/// The preview's restart: the same close path as a real update, then a pretend install.
#[tauri::command]
pub fn update_demo_restart<R: Runtime>(app: AppHandle<R>, demo: State<'_, DemoMode>) -> Result<(), String> {
    if demo.0.is_none() {
        return Err(NOT_READY.into());
    }
    crate::close(&app, crate::Then::DemoUpdate);
    Ok(())
}

/// Whether this run is a preview (read once in setup).
pub struct DemoMode(pub Option<Demo>);

/// Called by the close path for the preview: as long as a small installer, then the new start
/// shows the "Updated" moment.
pub fn demo_apply() {
    std::thread::sleep(DEMO_INSTALL);
    std::env::set_var(DEMO_UPDATED_VAR, "1");
}

/// The update found by the last check, and how far it got.
#[derive(Default)]
pub struct Updates(Mutex<Pending>);

#[derive(Default)]
struct Pending {
    update: Option<Update>,
    /// Windows installs when the app restarts, from these bytes (verified on download). Later drops
    /// them, so the installer is not kept in memory for the rest of the session.
    bytes: Option<Vec<u8>>,
    /// macOS and Linux install right after the download; a restart then starts the new version.
    installed: bool,
}

impl Updates {
    fn ready(&self) -> bool {
        let p = self.0.lock().unwrap();
        p.installed || p.bytes.is_some()
    }

    /// macOS and Linux: the new version is in place, so starting the agent now would run the new
    /// bundle's agent under the old window.
    pub fn staged(&self) -> bool {
        self.0.lock().unwrap().installed
    }

    /// The update itself stays, so Update downloads it again without a new check.
    fn discard(&self) {
        self.0.lock().unwrap().bytes = None;
    }
}

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Check {
    /// No public key (or a development build): the app never offers an update.
    NotSetUp,
    UpToDate { current: String },
    Available { version: String, current: String, notes: Option<String> },
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Progress { downloaded: u64, total: Option<u64> },
    /// Downloaded and verified; macOS and Linux now put it in place.
    Installing,
}

#[derive(Serialize)]
pub struct Downloaded {
    /// False on Windows, where the installer runs when the app restarts.
    installed: bool,
}

/// Whether tauri.conf.json (plugins.updater) carries a public key; without one no update could
/// be verified.
fn pubkey_set(updater: Option<&serde_json::Value>) -> bool {
    updater
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

/// A development build is not installed anywhere an update could replace.
fn enabled<R: Runtime>(app: &AppHandle<R>) -> bool {
    !cfg!(debug_assertions) && pubkey_set(app.config().plugins.0.get("updater"))
}

#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>, updates: State<'_, Updates>) -> Result<Check, String> {
    if !enabled(&app) {
        return Ok(Check::NotSetUp);
    }
    let current = app.package_info().version.to_string();
    let Some(update) = find(&app).await? else {
        return Ok(Check::UpToDate { current });
    };
    let found = Check::Available { version: update.version.clone(), current, notes: update.body.clone() };
    let mut p = updates.0.lock().unwrap();
    // A second check must not throw away a download of the same version.
    if p.update.as_ref().map(|u| &u.version) != Some(&update.version) {
        *p = Pending { update: Some(update), ..Pending::default() };
    }
    Ok(found)
}

async fn find<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Update>, String> {
    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        // Kept by the update it finds, so it also covers the download, which has no overall timeout.
        .configure_client(|c| stall_limit(c, STALL_LIMIT))
        .build()
        .map_err(|e| check_error(&e))?;
    updater.check().await.map_err(|e| check_error(&e))
}

/// Downloads and verifies the update; on macOS and Linux it is installed at once (the running app
/// keeps working), on Windows the installer waits for the restart.
#[tauri::command]
pub async fn update_download<R: Runtime>(
    app: AppHandle<R>,
    updates: State<'_, Updates>,
    on_event: Channel<DownloadEvent>,
) -> Result<Downloaded, String> {
    if !enabled(&app) {
        return Err(NOT_READY.into());
    }
    let pending = {
        let p = updates.0.lock().unwrap();
        if p.installed || p.bytes.is_some() {
            return Ok(Downloaded { installed: p.installed });
        }
        p.update.clone()
    };
    // The banner may come from a check of an earlier start, which this process never made.
    let update = match pending {
        Some(u) => u,
        None => find(&app).await?.ok_or("This update is no longer available.")?,
    };

    let mut downloaded = 0u64;
    let mut reported = None;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                let mark = progress_mark(downloaded, total);
                if reported != Some(mark) {
                    reported = Some(mark);
                    let _ = on_event.send(DownloadEvent::Progress { downloaded, total });
                }
            },
            || {},
        )
        .await
        .map_err(|e| download_error(&e))?;

    if cfg!(windows) {
        let mut p = updates.0.lock().unwrap();
        *p = Pending { update: Some(update), bytes: Some(bytes), installed: false };
        return Ok(Downloaded { installed: false });
    }
    let _ = on_event.send(DownloadEvent::Installing);
    let installing = update.clone();
    tauri::async_runtime::spawn_blocking(move || installing.install(bytes))
        .await
        .map_err(|e| format!("The update could not be installed: {e}."))?
        .map_err(|e| download_error(&e))?;
    let mut p = updates.0.lock().unwrap();
    *p = Pending { update: Some(update), bytes: None, installed: true };
    Ok(Downloaded { installed: true })
}

/// Restarts into the update through the normal close path: running turns are cancelled and the
/// agent stops first (on Windows its files are about to be replaced).
#[tauri::command]
pub fn update_restart<R: Runtime>(app: AppHandle<R>, updates: State<'_, Updates>) -> Result<(), String> {
    if !updates.ready() {
        return Err(NOT_READY.into());
    }
    crate::close(&app, crate::Then::Update);
    Ok(())
}

/// Later on a Windows download that waits for the restart: the installer is tens of MB.
#[tauri::command]
pub fn update_discard(updates: State<'_, Updates>) {
    updates.discard();
}

/// Called by the close path once the agent is down. Ok means: restart now (macOS, Linux). On
/// Windows a successful install never returns, because the plugin exits for the installer.
pub fn apply<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let mut p = updates.0.lock().unwrap();
    if p.installed {
        return Ok(());
    }
    let (Some(update), Some(bytes)) = (p.update.as_ref(), p.bytes.as_ref()) else {
        return Err(NOT_READY.into());
    };
    // The installer exits the process without RunEvent::Exit, where the window state is saved.
    {
        use tauri_plugin_window_state::AppHandleExt;
        let _ = app.save_window_state(crate::window_state_flags());
    }
    let result = update.install(bytes).map_err(|e| download_error(&e));
    // Whatever went wrong, the next try downloads again.
    p.bytes = None;
    result
}

/// No data for `limit`, while waiting for the answer or between chunks, fails the request.
fn stall_limit(client: reqwest::ClientBuilder, limit: Duration) -> reqwest::ClientBuilder {
    client.read_timeout(limit)
}

/// Progress is reported per whole percent, or per MB when the size is unknown, so the banner
/// does not redraw for every network chunk.
fn progress_mark(downloaded: u64, total: Option<u64>) -> u64 {
    match total {
        Some(t) if t > 0 => downloaded.saturating_mul(100) / t,
        _ => downloaded / PROGRESS_STEP,
    }
}

fn check_error(e: &Error) -> String {
    match e {
        Error::ReleaseNotFound => "No update information was found on GitHub. Try again later.".into(),
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => "The newest release has no update for this system yet.".into(),
        Error::Reqwest(_) | Error::Network(_) | Error::Io(_) => {
            "Could not reach GitHub to check for updates. Check your connection and try again.".into()
        }
        _ => format!("Could not check for updates: {e}."),
    }
}

fn download_error(e: &Error) -> String {
    match e {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => NOT_VERIFIED.into(),
        Error::Reqwest(e) if e.is_timeout() => STALLED.into(),
        Error::Reqwest(_) | Error::Network(_) => "The update could not be downloaded. Check your connection and try again.".into(),
        Error::AuthenticationFailed => "The update was not installed because the password prompt was cancelled.".into(),
        Error::PackageInstallFailed | Error::DebInstallFailed => PACKAGE_REFUSED.into(),
        _ => format!("The update could not be installed: {e}."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key_set(updater: &str) -> bool {
        pubkey_set(Some(&serde_json::from_str(updater).unwrap()))
    }

    #[test]
    fn the_shipped_config_has_a_key_and_the_github_endpoint() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(pubkey_set(conf["plugins"].get("updater")));
        assert_eq!(
            conf["plugins"]["updater"]["endpoints"][0],
            "https://github.com/LocalCode-AI/LocalCode-Client/releases/latest/download/latest.json"
        );
        // No installer window: the app's own farewell covers the restart, and NSIS (a per-user
        // install, no admin prompt) starts the new version by itself (/S /UPDATE /R).
        assert_eq!(conf["plugins"]["updater"]["windows"]["installMode"], "quiet");
        // Signed updater files only in CI, where the key is (release.yml adds this with --config).
        assert!(conf["bundle"].get("createUpdaterArtifacts").is_none());
        // The plugin reads its section like this at startup; a section it refuses stops the app.
        let parsed: tauri_plugin_updater::Config = serde_json::from_value(conf["plugins"]["updater"].clone()).unwrap();
        assert_eq!(parsed.endpoints.len(), 1);
        let mode = parsed.windows.unwrap().install_mode;
        assert_eq!(mode.to_string(), "quiet");
        assert_eq!(mode.nsis_args(), ["/S"]);
        // A tampered latest.json cannot pair a newer version number with an older signed release:
        // the signature's trusted comment carries the version (`tauri build` writes it).
        assert_eq!(conf["plugins"]["updater"]["requireSignedVersion"], true);
        assert!(parsed.require_signed_version);
    }

    #[test]
    fn windows_installs_per_user_so_the_quiet_update_needs_no_admin() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        // tauri-bundler's NSIS default is currentUser (RequestExecutionLevel user); perMachine or
        // both would ask for admin rights, which a silent installer cannot.
        let mode = conf["bundle"]["windows"]["nsis"]["installMode"].as_str().unwrap_or("currentUser");
        assert_eq!(mode, "currentUser");
    }

    #[test]
    fn the_preview_is_off_without_its_variable() {
        assert_eq!(demo_from(None, None), None);
        assert_eq!(demo_from(None, Some("1")), None);
        assert_eq!(demo_from(Some(""), None), None);
        assert_eq!(demo_from(Some("0"), None), None);
        assert_eq!(demo_from(Some("yes"), None), None);
        assert_eq!(demo_from(Some("1"), None), Some(Demo::Offer));
        assert_eq!(demo_from(Some("offer"), None), Some(Demo::Offer));
        assert_eq!(demo_from(Some("fail"), None), Some(Demo::Fail));
        assert_eq!(demo_from(Some("1"), Some("1")), Some(Demo::Updated));
        assert_eq!(demo_from(Some("fail"), Some("0")), Some(Demo::Fail));
    }

    #[test]
    fn the_preview_script_sets_one_fixed_word() {
        assert_eq!(demo_script(Demo::Offer), r#"window.__LOCALCODE_DEMO_UPDATE__ = "offer";"#);
        assert_eq!(demo_script(Demo::Updated), r#"window.__LOCALCODE_DEMO_UPDATE__ = "updated";"#);
        assert_eq!(demo_script(Demo::Fail), r#"window.__LOCALCODE_DEMO_UPDATE__ = "fail";"#);
    }

    #[test]
    fn the_preview_keeps_its_webview_data_apart() {
        let dir = demo_data_dir(Demo::Updated);
        assert!(dir.starts_with(std::env::temp_dir()));
        assert!(dir.ends_with("LocalCode-update-preview"));
    }

    #[test]
    fn later_lets_go_of_a_waiting_installer_but_not_of_an_update_in_place() {
        let updates = Updates::default();
        updates.0.lock().unwrap().bytes = Some(vec![0; 1024]);
        assert!(updates.ready());
        updates.discard();
        assert!(!updates.ready());
        updates.0.lock().unwrap().installed = true;
        updates.discard();
        assert!(updates.ready());
    }

    #[test]
    fn an_empty_or_missing_key_turns_the_updater_off() {
        assert!(!pubkey_set(None));
        assert!(!key_set(r#"{}"#));
        assert!(!key_set(r#"{"pubkey":""}"#));
        assert!(!key_set(r#"{"pubkey":"  \n"}"#));
        assert!(!key_set(r#"{"pubkey":null}"#));
        assert!(key_set(r#"{"pubkey":"dW50cnVzdGVk"}"#));
    }

    #[test]
    fn progress_is_reported_per_percent_or_per_megabyte() {
        assert_eq!(progress_mark(0, Some(200)), 0);
        assert_eq!(progress_mark(1, Some(200)), 0);
        assert_eq!(progress_mark(2, Some(200)), 1);
        assert_eq!(progress_mark(200, Some(200)), 100);
        assert_eq!(progress_mark(PROGRESS_STEP - 1, None), 0);
        assert_eq!(progress_mark(3 * PROGRESS_STEP, Some(0)), 3);
    }

    #[test]
    fn a_bad_signature_is_reported_as_unverified() {
        assert_eq!(download_error(&Error::SignatureUtf8("x".into())), NOT_VERIFIED);
        assert_eq!(
            download_error(&Error::SignedVersionMismatch { signed: "0.1.0".into(), announced: "0.1.1".into() }),
            NOT_VERIFIED
        );
        assert_eq!(download_error(&Error::MissingSignedVersion), NOT_VERIFIED);
        assert_eq!(download_error(&Error::Network("503".into())), "The update could not be downloaded. Check your connection and try again.");
    }

    #[test]
    fn a_refused_linux_package_is_a_plain_sentence() {
        assert_eq!(download_error(&Error::PackageInstallFailed), PACKAGE_REFUSED);
        assert_eq!(download_error(&Error::DebInstallFailed), PACKAGE_REFUSED);
    }

    /// A server that sends the headers and a little of the body, then nothing.
    fn stalling_server() -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/update", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            use std::io::{Read, Write};
            let (mut socket, _) = listener.accept().unwrap();
            // The request first, or the client takes the answer for an unexpected message.
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") && socket.read(&mut byte).is_ok_and(|n| n == 1) {
                request.push(byte[0]);
            }
            let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\nabc");
            std::thread::sleep(Duration::from_secs(5));
        });
        url
    }

    #[test]
    fn a_download_that_stalls_is_cancelled_with_a_plain_sentence() {
        let url = stalling_server();
        // As the updater does before its own requests.
        let _ = rustls::crypto::ring::default_provider().install_default();
        let err = tauri::async_runtime::block_on(async move {
            // What update.rs sets on the updater's client, with a short limit for the test.
            let client = stall_limit(reqwest::Client::builder(), Duration::from_millis(300)).build().unwrap();
            let res = client.get(url).send().await.unwrap();
            res.bytes().await.unwrap_err()
        });
        assert_eq!(download_error(&Error::Reqwest(err)), STALLED);
    }

    #[test]
    fn a_staged_update_stops_agent_restarts() {
        let updates = Updates::default();
        assert!(!updates.staged());
        updates.0.lock().unwrap().bytes = Some(vec![1]);
        // Windows: the installer only runs at the restart, so the agent may restart meanwhile.
        assert!(!updates.staged());
        updates.0.lock().unwrap().installed = true;
        assert!(updates.staged());
    }

    #[test]
    fn check_errors_are_plain_sentences() {
        assert_eq!(check_error(&Error::ReleaseNotFound), "No update information was found on GitHub. Try again later.");
        assert_eq!(check_error(&Error::TargetsNotFound(vec!["linux-x86_64".into()])), "The newest release has no update for this system yet.");
        assert!(check_error(&Error::Network("x".into())).starts_with("Could not reach GitHub"));
    }
}
