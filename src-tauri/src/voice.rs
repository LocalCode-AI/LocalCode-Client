//! Dictation without a server of your own: the installer brings whisper.cpp's whisper-server and a
//! Whisper model (scripts/bundle-whisper.mjs, resources/whisper). On the first dictation the app
//! starts it on 127.0.0.1 at a free port and hands its address to the webview, which passes it to
//! the agent with the recording. It listens only on this computer, keeps nothing, and ends with
//! the app. A server set in Settings (Integrations, Voice) always wins over this one.

use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// How long the server may take to load the model and listen.
const START_WAIT: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct LocalWhisper {
    running: Mutex<Option<(Child, String)>>,
}

impl LocalWhisper {
    pub fn stop(&self) {
        if let Ok(mut r) = self.running.lock() {
            if let Some((mut child, _)) = r.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// The bundled server and model, when the app has them.
fn bundled<R: Runtime>(app: &AppHandle<R>) -> Option<(PathBuf, PathBuf)> {
    let dir = app.path().resource_dir().ok()?.join("whisper");
    let info: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join("whisper.json")).ok()?).ok()?;
    let exe = dir.join(plain(info.get("exe")?.as_str()?)?);
    let model = dir.join(plain(info.get("model")?.as_str()?)?);
    (exe.is_file() && model.is_file()).then_some((exe, model))
}

/// A file name from whisper.json, never a path that leaves the folder.
fn plain(name: &str) -> Option<&str> {
    let ok = !name.is_empty() && !name.contains(['/', '\\']) && name != "." && name != "..";
    ok.then_some(name)
}

fn free_port() -> Result<u16, String> {
    let l = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("No free port for dictation: {e}"))?;
    Ok(l.local_addr().map_err(|e| e.to_string())?.port())
}

/// Whether the app brings its own speech recognition.
#[tauri::command]
pub fn voice_builtin_available<R: Runtime>(app: AppHandle<R>) -> bool {
    bundled(&app).is_some()
}

/// The address of the bundled speech server, started now if it is not running. None: the app has none.
#[tauri::command]
pub async fn voice_builtin<R: Runtime>(app: AppHandle<R>, state: State<'_, LocalWhisper>) -> Result<Option<String>, String> {
    let Some((exe, model)) = bundled(&app) else { return Ok(None) };
    {
        let mut r = state.running.lock().map_err(|_| "Dictation is busy.".to_string())?;
        if let Some((child, url)) = r.as_mut() {
            // Still there: the same one. Gone (crashed, killed): started again below.
            if matches!(child.try_wait(), Ok(None)) {
                return Ok(Some(url.clone()));
            }
            *r = None;
        }
    }
    let port = free_port()?;
    let threads = std::thread::available_parallelism().map(|n| n.get().clamp(1, 4)).unwrap_or(4);
    let mut cmd = Command::new(&exe);
    cmd.arg("-m").arg(&model)
        .args(["--host", "127.0.0.1", "--port", &port.to_string(), "-l", "auto", "-t", &threads.to_string()])
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if let Some(dir) = exe.parent() {
        cmd.current_dir(dir);
        // Linux: whisper's libraries and the OpenMP runtime the AppImage brings sit next to it.
        #[cfg(target_os = "linux")]
        {
            let mut paths = vec![dir.to_path_buf()];
            if let Some(old) = std::env::var_os("LD_LIBRARY_PATH") {
                paths.extend(std::env::split_paths(&old));
            }
            if let Ok(joined) = std::env::join_paths(paths) {
                cmd.env("LD_LIBRARY_PATH", joined);
            }
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let mut child = cmd.spawn().map_err(|e| format!("Could not start speech recognition: {e}"))?;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let ready = tauri::async_runtime::spawn_blocking(move || {
        let start = Instant::now();
        while start.elapsed() < START_WAIT {
            if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(150));
        }
        false
    })
    .await
    .unwrap_or(false);
    if !ready || !matches!(child.try_wait(), Ok(None)) {
        let _ = child.kill();
        return Err("Speech recognition did not start.".into());
    }
    let url = format!("http://127.0.0.1:{port}/inference");
    let mut r = state.running.lock().map_err(|_| "Dictation is busy.".to_string())?;
    // Another dictation started one meanwhile: keep that one.
    if let Some((other, url)) = r.as_mut() {
        if matches!(other.try_wait(), Ok(None)) {
            let _ = child.kill();
            return Ok(Some(url.clone()));
        }
    }
    *r = Some((child, url.clone()));
    Ok(Some(url))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_from_the_manifest_stay_in_the_folder() {
        assert_eq!(plain("whisper-server.exe"), Some("whisper-server.exe"));
        assert_eq!(plain("../x"), None);
        assert_eq!(plain("a\\b"), None);
        assert_eq!(plain(".."), None);
        assert_eq!(plain(""), None);
    }

    #[test]
    fn finds_a_free_port_on_this_computer() {
        assert!(free_port().unwrap() > 0);
    }
}
