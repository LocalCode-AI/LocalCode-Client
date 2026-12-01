// One `localcode acp` process: stdout lines go to the webview as events, lines
// from the webview go to its stdin. The webview speaks ACP; this only pipes.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const STOP_GRACE: Duration = Duration::from_secs(2);
/// An exit this soon after start, with code 1, may be an agent that has no `acp` command. Wide
/// enough for a cold start while an antivirus scans node.exe; the markers carry the real signal.
const QUICK_EXIT: Duration = Duration::from_secs(5);
/// How much of the first output is kept to tell why the agent exited at once.
const STARTUP_TEXT_MAX: usize = 8 * 1024;
/// How long the exit report waits for the rest of stderr after stdout closed.
const STDERR_DRAIN: Duration = Duration::from_millis(500);

#[derive(Serialize, Clone)]
pub struct AgentStatus {
    running: bool,
    error: Option<String>,
}

#[derive(Serialize, Clone)]
struct ExitPayload {
    code: Option<i32>,
    /// Why it ended, as a sentence for the banner; none after a clean exit.
    error: Option<String>,
}

const NOT_FOUND: &str = "Could not find the LocalCode agent. Install it with `npm i -g localcode-agent`, or set LOCALCODE_AGENT_JS.";

/// Where the agent came from, for the advice when it turns out too old.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Source {
    /// LOCALCODE_AGENT_JS.
    Override,
    /// resources/agent, shipped with the app.
    Bundled,
    /// A global npm install; development builds without a bundle.
    Global,
}

/// The start of what a process printed, to explain an exit right after start.
#[derive(Default)]
struct Startup {
    text: String,
    /// It wrote a JSON line to stdout, so it does speak the protocol.
    spoke_json: bool,
}

impl Startup {
    fn record(&mut self, line: &str, stdout: bool) {
        if stdout && line.trim_start().starts_with('{') {
            self.spoke_json = true;
        }
        if self.text.len() < STARTUP_TEXT_MAX {
            self.text.push_str(&strip_ansi(line));
            self.text.push('\n');
        }
    }
}

/// Colour codes (ESC [ ... letter) out, so a coloured help text still matches its markers.
fn strip_ansi(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.next() == Some('[') {
                for c in chars.by_ref() {
                    if c.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The running process's own facts, which its exit report needs.
struct Run {
    started: Instant,
    source: Source,
    script: PathBuf,
    startup: Arc<Mutex<Startup>>,
    stderr_done: Option<Receiver<()>>,
}

#[derive(Default)]
struct Proc {
    child: Option<Child>,
    run: Option<Run>,
    error: Option<String>,
    /// Bumped on every stop, so readers of an old process stay quiet.
    generation: u64,
}

/// Stdin has its own lock: a write blocked on a full pipe must not block
/// status or stop. `lifecycle` serializes start and stop, so overlapping
/// restarts cannot tear down each other's process.
#[derive(Default)]
pub struct Agent {
    lifecycle: Mutex<()>,
    proc: Mutex<Proc>,
    stdin: Mutex<Option<ChildStdin>>,
}

fn command(program: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Where node and the agent script are: dev override, bundled, or a global npm install. The
/// global one is only reached when the app has no bundle (a development build).
pub fn resolve_agent<R: Runtime>(app: &AppHandle<R>) -> Result<(PathBuf, PathBuf, Source), String> {
    let node = PathBuf::from("node");
    if let Ok(js) = std::env::var("LOCALCODE_AGENT_JS") {
        if !js.is_empty() {
            let script = PathBuf::from(&js);
            if !script.is_file() {
                return Err(format!("Could not find the LocalCode agent at {js}. Check LOCALCODE_AGENT_JS."));
            }
            return Ok((node, script, Source::Override));
        }
    }

    if let Ok(res) = app.path().resource_dir() {
        let dir = plain(&res.join("agent"));
        let bundled_node = dir.join(if cfg!(windows) { "node.exe" } else { "node" });
        let script = dir.join("localcode.js");
        if bundled_node.is_file() && script.is_file() {
            return Ok((bundled_node, script, Source::Bundled));
        }
    }

    // npm is a .cmd shim on Windows, which Command does not find by bare name.
    let npm = PathBuf::from(if cfg!(windows) { "npm.cmd" } else { "npm" });
    if let Ok(out) = command(&npm).args(["root", "-g"]).stdin(Stdio::null()).stderr(Stdio::null()).output() {
        if out.status.success() {
            let root = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
            for pkg in ["localcode-agent", "localcode"] {
                let script = root.join(pkg).join("dist").join("localcode.js");
                if script.is_file() {
                    return Ok((node, script, Source::Global));
                }
            }
        }
    }

    Err(NOT_FOUND.into())
}

/// The resource dir comes as a `\\?\C:\...` path on Windows, and Node fails to start a script from
/// one (EISDIR on lstat 'C:'). The plain form is kept wherever it means the same file.
fn plain(path: &Path) -> PathBuf {
    dunce::simplified(path).to_path_buf()
}

/// Emit each line of `stream` as `event`; invalid UTF-8 is replaced, not fatal.
fn pump<R: Runtime>(app: &AppHandle<R>, stream: impl Read, event: &str, startup: &Mutex<Startup>) {
    let stdout = event == "agent://line";
    let mut reader = BufReader::new(stream);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let line = String::from_utf8_lossy(&buf);
                let line = line.trim_end_matches(['\n', '\r']);
                startup.lock().unwrap().record(line, stdout);
                let _ = app.emit(event, line.to_string());
            }
        }
    }
}

impl Agent {
    pub fn start<R: Runtime>(&self, app: &AppHandle<R>) {
        let _turn = self.lifecycle.lock().unwrap();
        self.start_locked(app);
    }

    /// Close stdin so the agent can finish cleanly, then kill it after the grace period.
    pub fn stop(&self) {
        let _turn = self.lifecycle.lock().unwrap();
        self.stop_locked();
    }

    fn restart<R: Runtime>(&self, app: &AppHandle<R>) -> AgentStatus {
        let _turn = self.lifecycle.lock().unwrap();
        self.stop_locked();
        self.start_locked(app);
        self.status()
    }

    fn start_locked<R: Runtime>(&self, app: &AppHandle<R>) {
        let mut proc = self.proc.lock().unwrap();
        if proc.child.is_some() {
            return;
        }
        let (node, script, source) = match resolve_agent(app) {
            Ok(found) => found,
            Err(e) => {
                proc.error = Some(e);
                return;
            }
        };
        let mut cmd = command(&node);
        cmd.arg(&script)
            .arg("acp")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Ok(home) = app.path().home_dir() {
            cmd.current_dir(home);
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                proc.error = Some(if e.kind() == std::io::ErrorKind::NotFound {
                    "Could not start the LocalCode agent because Node.js was not found. Install Node.js first.".into()
                } else {
                    format!("Could not start the LocalCode agent ({}): {e}", node.display())
                });
                return;
            }
        };
        *self.stdin.lock().unwrap() = child.stdin.take();
        let generation = proc.generation;
        let startup = Arc::new(Mutex::new(Startup::default()));
        let mut stderr_done = None;

        if let Some(err) = child.stderr.take() {
            let app = app.clone();
            let startup = startup.clone();
            let (done, drained) = mpsc::channel();
            stderr_done = Some(drained);
            thread::spawn(move || {
                pump(&app, err, "agent://stderr", &startup);
                let _ = done.send(());
            });
        }
        if let Some(out) = child.stdout.take() {
            let app = app.clone();
            let startup = startup.clone();
            thread::spawn(move || {
                pump(&app, out, "agent://line", &startup);
                app.state::<Agent>().reap(&app, generation);
            });
        }
        proc.run = Some(Run { started: Instant::now(), source, script, startup, stderr_done });
        proc.child = Some(child);
        proc.error = None;
    }

    /// Stdout closed, so the process is ending: report it, unless a stop or
    /// restart already took it.
    fn reap<R: Runtime>(&self, app: &AppHandle<R>, generation: u64) {
        let (child, run) = {
            let mut proc = self.proc.lock().unwrap();
            if proc.generation != generation {
                return;
            }
            (proc.child.take(), proc.run.take())
        };
        let Some(mut child) = child else { return };
        let code = child.wait().ok().and_then(|s| s.code());
        let too_old = run.and_then(|run| {
            let ran = run.started.elapsed();
            if code != Some(1) || ran >= QUICK_EXIT {
                return None;
            }
            // The reason is usually on stderr, which may still be arriving.
            if let Some(drained) = run.stderr_done {
                let _ = drained.recv_timeout(STDERR_DRAIN);
            }
            let startup = run.startup.lock().unwrap();
            too_old(code, ran, &startup, agent_version(&run.script).as_deref(), run.source)
        });
        let error = {
            let mut proc = self.proc.lock().unwrap();
            // A restart may have started a new process while this one was exiting.
            if proc.generation != generation {
                return;
            }
            *self.stdin.lock().unwrap() = None;
            if let Some(reason) = too_old {
                proc.error = Some(reason);
            } else if code != Some(0) {
                proc.error = Some(match code {
                    Some(c) => format!("The LocalCode agent exited with code {c}."),
                    None => "The LocalCode agent was terminated.".into(),
                });
            }
            proc.error.clone()
        };
        let _ = app.emit("agent://exit", ExitPayload { code, error });
    }

    fn stop_locked(&self) {
        let child = {
            let mut proc = self.proc.lock().unwrap();
            proc.generation += 1;
            proc.run = None;
            proc.child.take()
        };
        // A send may hold the stdin lock for a moment, so keep trying to close
        // it during the grace period rather than skipping the clean exit.
        let mut stdin_open = !self.try_close_stdin();
        if let Some(mut child) = child {
            let deadline = Instant::now() + STOP_GRACE;
            loop {
                if stdin_open {
                    stdin_open = !self.try_close_stdin();
                }
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(25)),
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break;
                    }
                }
            }
        }
        // A send stuck on a full pipe is freed by the kill above.
        *self.stdin.lock().unwrap() = None;
    }

    fn try_close_stdin(&self) -> bool {
        match self.stdin.try_lock() {
            Ok(mut stdin) => {
                *stdin = None;
                true
            }
            Err(_) => false,
        }
    }

    fn status(&self) -> AgentStatus {
        let mut proc = self.proc.lock().unwrap();
        let running = matches!(proc.child.as_mut().map(|c| c.try_wait()), Some(Ok(None)));
        AgentStatus { running, error: proc.error.clone() }
    }
}

/// An agent from before the desktop app has no `acp` command: it shows its help, or takes `acp`
/// for a task and its terminal UI fails on the piped stdin, and exits with code 1 at once.
fn too_old(code: Option<i32>, ran: Duration, startup: &Startup, version: Option<&str>, source: Source) -> Option<String> {
    // The CLI's own help header (`Usage:`, then `localcode` on the next line), or Ink failing on a
    // piped stdin, which is what 0.10.0 does when it takes `acp` for a task.
    const MARKERS: [&str; 3] = ["Unknown command", "Usage:\n  localcode", "Raw mode is not supported"];
    if code != Some(1) || ran >= QUICK_EXIT || startup.spoke_json || !MARKERS.iter().any(|m| startup.text.contains(m)) {
        return None;
    }
    let version = version.map(|v| format!(" ({v})")).unwrap_or_default();
    let fix = match source {
        Source::Override => "Update it, or remove LOCALCODE_AGENT_JS.",
        Source::Global => "Update it with `npm i -g localcode-agent`, or set LOCALCODE_AGENT_JS.",
        Source::Bundled => "Reinstall the app.",
    };
    Some(format!("This LocalCode is too old for the app{version}. {fix}"))
}

/// The agent's version from the package.json next to its script or one folder up (bundled: next
/// to it; npm: `dist/` is one level down).
fn agent_version(script: &Path) -> Option<String> {
    script.ancestors().skip(1).take(2).find_map(|dir| {
        let text = std::fs::read_to_string(dir.join("package.json")).ok()?;
        let pkg: serde_json::Value = serde_json::from_str(&text).ok()?;
        pkg.get("version")?.as_str().map(str::to_string)
    })
}

#[tauri::command]
pub async fn agent_send(line: String, agent: State<'_, Agent>) -> Result<(), String> {
    // One message per line, or the agent would read a broken message.
    if line.contains('\n') || line.contains('\r') {
        return Err("a message must be a single line".into());
    }
    let mut stdin = agent.stdin.lock().unwrap();
    let pipe = stdin.as_mut().ok_or("The LocalCode agent is not running.")?;
    pipe.write_all(line.as_bytes())
        .and_then(|_| pipe.write_all(b"\n"))
        .and_then(|_| pipe.flush())
        .map_err(|e| format!("Could not write to the LocalCode agent: {e}"))
}

#[tauri::command]
pub async fn agent_restart<R: Runtime>(app: AppHandle<R>, agent: State<'_, Agent>) -> Result<(), String> {
    if app.state::<crate::update::Updates>().staged() {
        return Err(crate::update::RESTART_TO_FINISH.into());
    }
    match agent.restart(&app) {
        AgentStatus { running: true, .. } => Ok(()),
        AgentStatus { error, .. } => Err(error.unwrap_or_else(|| "The LocalCode agent did not start.".into())),
    }
}

#[tauri::command]
pub fn agent_status(agent: State<'_, Agent>) -> AgentStatus {
    agent.status()
}

#[cfg(test)]
mod tests {
    use super::{agent_version, plain, too_old, Source, Startup};
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    #[test]
    fn bundled_paths_lose_the_verbatim_prefix() {
        if cfg!(windows) {
            // Node cannot start a script from a \\?\ path: it fails with EISDIR on lstat 'C:'.
            assert_eq!(plain(Path::new(r"\\?\C:\Program Files\Lö Code\agent")), PathBuf::from(r"C:\Program Files\Lö Code\agent"));
        }
        assert_eq!(plain(Path::new("/opt/LocalCode/agent")), PathBuf::from("/opt/LocalCode/agent"));
    }

    /// What `localcode-agent` 0.10.0 does with `acp`: it takes it for a task, starts the TUI and
    /// Ink fails on the piped stdin.
    fn old_tui() -> Startup {
        Startup {
            text: "localcode crashed: Error: Raw mode is not supported on the current process.stdin, which Ink uses as input stream by default.\n".into(),
            spoke_json: false,
        }
    }

    #[test]
    fn an_agent_without_acp_is_called_too_old() {
        let quick = Duration::from_millis(1200);
        assert_eq!(
            too_old(Some(1), quick, &old_tui(), Some("0.10.0"), Source::Override).as_deref(),
            Some("This LocalCode is too old for the app (0.10.0). Update it, or remove LOCALCODE_AGENT_JS.")
        );
        assert_eq!(
            too_old(Some(1), quick, &old_tui(), Some("0.10.0"), Source::Global).as_deref(),
            Some("This LocalCode is too old for the app (0.10.0). Update it with `npm i -g localcode-agent`, or set LOCALCODE_AGENT_JS.")
        );
        // The CLI's own help, as chalk colours it when it thinks it may.
        let mut help = Startup::default();
        for line in ["", "\x1b[1mUsage:\x1b[22m", "  \x1b[34mlocalcode\x1b[39m                        Start interactive TUI"] {
            help.record(line, true);
        }
        assert_eq!(
            too_old(Some(1), quick, &help, None, Source::Override).as_deref(),
            Some("This LocalCode is too old for the app. Update it, or remove LOCALCODE_AGENT_JS.")
        );
        // A cold start (Defender scanning node.exe) may take a few seconds.
        assert!(too_old(Some(1), Duration::from_millis(4500), &old_tui(), None, Source::Override).is_some());
    }

    #[test]
    fn other_exits_keep_their_exit_code_message() {
        let quick = Duration::from_millis(300);
        // Ran long enough to be a real agent, or exited another way, or already spoke the protocol.
        assert_eq!(too_old(Some(1), Duration::from_secs(6), &old_tui(), Some("0.10.0"), Source::Override), None);
        // Somebody else's usage text is no sign of an old LocalCode.
        let node_usage = Startup { text: "Usage: node [options] [ script.js ] [arguments]\n".into(), spoke_json: false };
        assert_eq!(too_old(Some(1), quick, &node_usage, None, Source::Override), None);
        assert_eq!(too_old(Some(2), quick, &old_tui(), Some("0.10.0"), Source::Override), None);
        assert_eq!(too_old(None, quick, &old_tui(), Some("0.10.0"), Source::Override), None);
        let spoke = Startup { spoke_json: true, ..old_tui() };
        assert_eq!(too_old(Some(1), quick, &spoke, Some("0.10.0"), Source::Override), None);
        let crash = Startup { text: "TypeError: x is not a function".into(), spoke_json: false };
        assert_eq!(too_old(Some(1), quick, &crash, Some("0.11.0"), Source::Bundled), None);
    }

    #[test]
    fn reads_the_version_from_the_nearest_package_json() {
        let root = std::env::temp_dir().join(format!("localcode-agent-version-{}", std::process::id()));
        let dist = root.join("Prögramme x").join("dist");
        std::fs::create_dir_all(&dist).unwrap();
        std::fs::write(dist.join("localcode.js"), "").unwrap();
        assert_eq!(agent_version(&dist.join("localcode.js")), None);
        std::fs::write(root.join("Prögramme x").join("package.json"), r#"{"name":"localcode-agent","version":"0.10.0"}"#).unwrap();
        assert_eq!(agent_version(&dist.join("localcode.js")).as_deref(), Some("0.10.0"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
