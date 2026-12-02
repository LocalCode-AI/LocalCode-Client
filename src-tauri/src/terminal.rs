// The terminal panel: the user's own shell in a pseudo terminal (ConPTY on Windows, a pty
// elsewhere), one per tab. Output goes to the webview as events and is kept, up to a limit, so a
// reloaded page can draw it again: the shells live here, not in the page. The agent has no way in:
// nothing here is reachable over ACP, only from the app's main window.

use std::collections::{BTreeMap, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Webview};

/// Output kept per terminal for a reloaded page, about a long scrollback's worth.
pub const BACKLOG_MAX: usize = 1 << 20;
/// More than this many open at once is a runaway, not a workflow.
pub const MAX_TERMINALS: usize = 10;
/// One write (a paste) at most this long.
pub const WRITE_MAX: usize = 1 << 20;
const LABEL_MAX: usize = 80;
const READ_BUF: usize = 64 * 1024;
/// How long the end of the output waits for the shell's exit code.
const EXIT_WAIT: Duration = Duration::from_secs(2);
/// The only window that may use a terminal.
const MAIN: &str = "main";

pub const GONE: &str = "This terminal is closed.";

/// Where output and exits go: the webview in the app, a channel in tests.
pub trait Sink: Send + Sync + 'static {
    fn data(&self, id: u32, seq: u64, text: &str);
    fn exit(&self, id: u32, code: Option<i32>);
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TermInfo {
    pub id: u32,
    /// The folder the shell started in.
    pub cwd: String,
    /// What the tab says (the chat's folder or branch), as the page gave it.
    pub label: String,
    /// The shell's program name, such as pwsh or zsh.
    pub shell: String,
    pub exited: bool,
    pub code: Option<i32>,
}

/// Everything kept of a terminal's output, and the number of its last piece: events up to that
/// number are in `text` already.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Backlog {
    pub seq: u64,
    pub text: String,
}

/// The output kept for a reload: whole pieces, the oldest dropped first.
#[derive(Default)]
struct Output {
    chunks: VecDeque<String>,
    bytes: usize,
    seq: u64,
}

impl Output {
    fn push(&mut self, text: String) -> u64 {
        self.seq += 1;
        self.bytes += text.len();
        self.chunks.push_back(text);
        while self.bytes > BACKLOG_MAX && self.chunks.len() > 1 {
            if let Some(old) = self.chunks.pop_front() {
                self.bytes -= old.len();
            }
        }
        self.seq
    }

    fn backlog(&self) -> Backlog {
        Backlog { seq: self.seq, text: self.chunks.iter().map(String::as_str).collect() }
    }
}

/// Text from the bytes so far; an incomplete character at the end waits for the next read, bytes
/// that can never be UTF-8 become U+FFFD.
pub fn decode(pending: &mut Vec<u8>) -> String {
    let mut out = String::new();
    let mut rest: &[u8] = pending;
    loop {
        match std::str::from_utf8(rest) {
            Ok(s) => {
                out.push_str(s);
                rest = &[];
                break;
            }
            Err(e) => {
                let (ok, bad) = rest.split_at(e.valid_up_to());
                out.push_str(std::str::from_utf8(ok).unwrap_or_default());
                match e.error_len() {
                    Some(n) => {
                        out.push('\u{FFFD}');
                        rest = &bad[n..];
                    }
                    None => {
                        rest = bad;
                        break;
                    }
                }
            }
        }
    }
    let kept = rest.to_vec();
    *pending = kept;
    out
}

/// The tab's words: one line, no control characters, not too long.
pub fn clean_label(label: &str) -> String {
    let one: String = label.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let trimmed = one.trim();
    let mut out: String = trimmed.chars().take(LABEL_MAX).collect();
    if out.is_empty() {
        out = "Terminal".into();
    }
    out
}

/// Columns and rows as a pty takes them, kept to sizes a screen can have.
pub fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.clamp(2, 1000), rows: rows.clamp(1, 500), pixel_width: 0, pixel_height: 0 }
}

/// The folder a shell starts in: the one asked for when it is there, else `home`.
pub fn start_dir(asked: Option<&str>, home: &Path) -> PathBuf {
    match asked.map(Path::new) {
        Some(p) if p.is_absolute() && p.is_dir() => p.to_path_buf(),
        _ => home.to_path_buf(),
    }
}

/// The user's shell, always as a full path: a bare name would be looked up in places a project
/// can put files into.
#[cfg(windows)]
pub fn shell() -> (CommandBuilder, String) {
    let on_path = |name: &str| {
        std::env::var_os("PATH").and_then(|path| {
            std::env::split_paths(&path).filter(|dir| dir.is_absolute()).map(|dir| dir.join(name)).find(|p| p.is_file())
        })
    };
    let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let windows_ps = system.join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let (program, name, powershell) = if let Some(pwsh) = on_path("pwsh.exe") {
        (pwsh, "pwsh", true)
    } else if windows_ps.is_file() {
        (windows_ps, "powershell", true)
    } else {
        let comspec = std::env::var_os("ComSpec").map(PathBuf::from).filter(|p| p.is_absolute() && p.is_file());
        (comspec.unwrap_or_else(|| system.join(r"System32\cmd.exe")), "cmd", false)
    };
    let mut cmd = CommandBuilder::new(program);
    if powershell {
        cmd.arg("-NoLogo");
    }
    (cmd, name.into())
}

/// The user's login shell ($SHELL, else the password database), started as a login shell.
#[cfg(not(windows))]
pub fn shell() -> (CommandBuilder, String) {
    let cmd = CommandBuilder::new_default_prog();
    let path = cmd.get_shell();
    let name = path.rsplit('/').next().unwrap_or(&path).to_string();
    (cmd, name)
}

/// The shell and everything it starts, to end together.
#[cfg(windows)]
mod tree {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    /// A job object holding the shell; whatever it starts joins it. Closing the handle ends them
    /// all too, so a crash of the app takes its terminals with it.
    pub struct Tree(HANDLE);
    unsafe impl Send for Tree {}
    unsafe impl Sync for Tree {}

    impl Tree {
        pub fn adopt(process: Option<std::os::windows::io::RawHandle>) -> Option<Tree> {
            let process = process? as HANDLE;
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job.is_null() {
                    return None;
                }
                let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let set = SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    &limits as *const _ as *const core::ffi::c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if set == 0 || AssignProcessToJobObject(job, process) == 0 {
                    CloseHandle(job);
                    return None;
                }
                Some(Tree(job))
            }
        }

        pub fn kill(&self) {
            unsafe { TerminateJobObject(self.0, 1) };
        }
    }

    impl Drop for Tree {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }
}

/// The shell leads a session and process group of its own (the pty made it so).
#[cfg(not(windows))]
mod tree {
    use std::process::{Command, Stdio};

    pub struct Tree(u32);

    impl Tree {
        pub fn adopt(pid: Option<u32>) -> Option<Tree> {
            pid.filter(|p| *p > 1).map(Tree)
        }

        /// A hangup for the shell's group, as closing a terminal window sends, then a kill for
        /// what ignored it. The pid is a number, never text from outside.
        pub fn kill(&self) {
            let group = format!("-{}", self.0);
            let send = |signal: &str| {
                let _ = Command::new("kill").args([signal, "--", &group]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
            };
            send("-HUP");
            std::thread::sleep(std::time::Duration::from_millis(200));
            send("-KILL");
        }
    }
}

fn failed(e: impl std::fmt::Display) -> String {
    format!("Could not start the terminal: {e}")
}

struct Term {
    info: Mutex<TermInfo>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    out: Mutex<Output>,
    tree: Option<tree::Tree>,
}

impl Term {
    /// Ends the shell and everything it started, and lets go of the pty.
    fn end(&self) {
        if let Some(tree) = &self.tree {
            tree.kill();
        }
        let _ = self.killer.lock().unwrap().kill();
        *self.writer.lock().unwrap() = None;
        let master = self.master.lock().unwrap().take();
        drop(master);
    }
}

#[derive(Default)]
pub struct Terminals {
    next: Mutex<u32>,
    terms: Mutex<BTreeMap<u32, Arc<Term>>>,
}

impl Terminals {
    /// Starts the user's shell in `cwd`. Output and the exit go to `sink`.
    pub fn open(&self, cwd: PathBuf, label: &str, cols: u16, rows: u16, sink: Arc<dyn Sink>) -> Result<TermInfo, String> {
        let (cmd, name) = shell();
        self.open_with(cmd, name, cwd, label, size(cols, rows), sink)
    }

    pub fn open_with(
        &self,
        mut cmd: CommandBuilder,
        shell: String,
        cwd: PathBuf,
        label: &str,
        at: PtySize,
        sink: Arc<dyn Sink>,
    ) -> Result<TermInfo, String> {
        if self.terms.lock().unwrap().len() >= MAX_TERMINALS {
            return Err(format!("You have {MAX_TERMINALS} terminals open. Close one to open another."));
        }
        let pair = native_pty_system().openpty(at).map_err(failed)?;
        cmd.cwd(&cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "LocalCode");
        let mut child = pair.slave.spawn_command(cmd).map_err(failed)?;
        // The pty's other end belongs to the shell now; holding it here would keep the output open.
        drop(pair.slave);
        #[cfg(windows)]
        let tree = tree::Tree::adopt(child.as_raw_handle());
        #[cfg(not(windows))]
        let tree = tree::Tree::adopt(child.process_id());
        let reader = pair.master.try_clone_reader().map_err(failed);
        let writer = pair.master.take_writer().map_err(failed);
        let (reader, writer) = match (reader, writer) {
            (Ok(r), Ok(w)) => (r, w),
            (Err(e), _) | (_, Err(e)) => {
                if let Some(t) = &tree {
                    t.kill();
                }
                let _ = child.kill();
                return Err(e);
            }
        };
        let id = {
            let mut next = self.next.lock().unwrap();
            *next += 1;
            *next
        };
        let info = TermInfo { id, cwd: cwd.display().to_string(), label: clean_label(label), shell, exited: false, code: None };
        let term = Arc::new(Term {
            info: Mutex::new(info.clone()),
            writer: Mutex::new(Some(writer)),
            master: Mutex::new(Some(pair.master)),
            killer: Mutex::new(child.clone_killer()),
            out: Mutex::new(Output::default()),
            tree,
        });
        self.terms.lock().unwrap().insert(id, term.clone());

        // The exit code, then the pty let go: on Windows the output only ends once it is.
        let (code_tx, code_rx) = mpsc::channel::<Option<i32>>();
        {
            let term = term.clone();
            thread::spawn(move || {
                let code = child.wait().ok().map(|s| s.exit_code() as i32);
                let master = term.master.lock().unwrap().take();
                drop(master);
                let _ = code_tx.send(code);
            });
        }
        thread::spawn(move || pump(id, reader, &term, sink.as_ref(), code_rx));
        Ok(info)
    }

    fn get(&self, id: u32) -> Result<Arc<Term>, String> {
        self.terms.lock().unwrap().get(&id).cloned().ok_or_else(|| GONE.to_string())
    }

    pub fn write(&self, id: u32, data: &str) -> Result<(), String> {
        if data.len() > WRITE_MAX {
            return Err("That is too much to paste at once.".into());
        }
        let term = self.get(id)?;
        let mut writer = term.writer.lock().unwrap();
        let pipe = writer.as_mut().ok_or(GONE)?;
        pipe.write_all(data.as_bytes()).and_then(|_| pipe.flush()).map_err(|e| format!("Could not write to the terminal: {e}"))
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let term = self.get(id)?;
        let master = term.master.lock().unwrap();
        // A shell that ended has no size to change.
        if let Some(m) = master.as_ref() {
            m.resize(size(cols, rows)).map_err(|e| format!("Could not resize the terminal: {e}"))?;
        }
        Ok(())
    }

    /// Ends a terminal and all it started; the tab is gone at once, the ending runs aside.
    pub fn close(&self, id: u32) -> Result<(), String> {
        let term = self.terms.lock().unwrap().remove(&id).ok_or(GONE)?;
        thread::spawn(move || term.end());
        Ok(())
    }

    /// Ends every terminal before the app goes, and waits for it.
    pub fn close_all(&self) {
        let all: Vec<Arc<Term>> = std::mem::take(&mut *self.terms.lock().unwrap()).into_values().collect();
        for term in all {
            term.end();
        }
    }

    pub fn list(&self) -> Vec<TermInfo> {
        self.terms.lock().unwrap().values().map(|t| t.info.lock().unwrap().clone()).collect()
    }

    pub fn backlog(&self, id: u32) -> Result<Backlog, String> {
        Ok(self.get(id)?.out.lock().unwrap().backlog())
    }
}

/// Reads the shell's output until the pty closes, keeps it and sends it on; then the exit.
fn pump(id: u32, mut reader: Box<dyn Read + Send>, term: &Term, sink: &dyn Sink, code: mpsc::Receiver<Option<i32>>) {
    let mut buf = vec![0u8; READ_BUF];
    let mut pending = Vec::new();
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                pending.extend_from_slice(&buf[..n]);
                let text = decode(&mut pending);
                if text.is_empty() {
                    continue;
                }
                let seq = term.out.lock().unwrap().push(text.clone());
                sink.data(id, seq, &text);
            }
        }
    }
    if !pending.is_empty() {
        let text = String::from_utf8_lossy(&pending).into_owned();
        let seq = term.out.lock().unwrap().push(text.clone());
        sink.data(id, seq, &text);
    }
    let code = code.recv_timeout(EXIT_WAIT).ok().flatten();
    {
        let mut info = term.info.lock().unwrap();
        info.exited = true;
        info.code = code;
    }
    sink.exit(id, code);
}

// ── The app's side ──────────────────────────────────────────────────────────

#[derive(Serialize, Clone)]
struct DataEvent<'a> {
    id: u32,
    seq: u64,
    data: &'a str,
}

#[derive(Serialize, Clone)]
struct ExitEvent {
    id: u32,
    code: Option<i32>,
}

struct Emit<R: Runtime>(AppHandle<R>);

impl<R: Runtime> Sink for Emit<R> {
    fn data(&self, id: u32, seq: u64, text: &str) {
        let _ = self.0.emit("term://data", DataEvent { id, seq, data: text });
    }
    fn exit(&self, id: u32, code: Option<i32>) {
        let _ = self.0.emit("term://exit", ExitEvent { id, code });
    }
}

/// Only the main window has terminals; any other (the quick entry window) is refused.
fn main_only<R: Runtime>(webview: &Webview<R>) -> Result<(), String> {
    if webview.label() == MAIN {
        Ok(())
    } else {
        Err("Terminals open in the main window only.".into())
    }
}

#[tauri::command]
pub async fn term_open<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    terms: State<'_, Terminals>,
    cwd: Option<String>,
    label: String,
    cols: u16,
    rows: u16,
) -> Result<TermInfo, String> {
    main_only(&webview)?;
    let home = app.path().home_dir().unwrap_or_else(|_| PathBuf::from("."));
    let dir = start_dir(cwd.as_deref(), &home);
    terms.open(dir, &label, cols, rows, Arc::new(Emit(app.clone())))
}

#[tauri::command]
pub async fn term_write<R: Runtime>(webview: Webview<R>, terms: State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
    main_only(&webview)?;
    terms.write(id, &data)
}

#[tauri::command]
pub async fn term_resize<R: Runtime>(webview: Webview<R>, terms: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    main_only(&webview)?;
    terms.resize(id, cols, rows)
}

#[tauri::command]
pub async fn term_close<R: Runtime>(webview: Webview<R>, terms: State<'_, Terminals>, id: u32) -> Result<(), String> {
    main_only(&webview)?;
    terms.close(id)
}

#[tauri::command]
pub async fn term_list<R: Runtime>(webview: Webview<R>, terms: State<'_, Terminals>) -> Result<Vec<TermInfo>, String> {
    main_only(&webview)?;
    Ok(terms.list())
}

#[tauri::command]
pub async fn term_attach<R: Runtime>(webview: Webview<R>, terms: State<'_, Terminals>, id: u32) -> Result<Backlog, String> {
    main_only(&webview)?;
    terms.backlog(id)
}

/// Every terminal ends with the app.
pub fn close_all<R: Runtime>(app: &AppHandle<R>) {
    app.state::<Terminals>().close_all();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, Sender};
    use std::time::Instant;

    enum Ev {
        Data(#[allow(dead_code)] u32, u64, String),
        Exit(#[allow(dead_code)] u32, Option<i32>),
    }

    struct Chan(Mutex<Sender<Ev>>);
    impl Sink for Chan {
        fn data(&self, id: u32, seq: u64, text: &str) {
            let _ = self.0.lock().unwrap().send(Ev::Data(id, seq, text.to_string()));
        }
        fn exit(&self, id: u32, code: Option<i32>) {
            let _ = self.0.lock().unwrap().send(Ev::Exit(id, code));
        }
    }

    fn sink() -> (Arc<dyn Sink>, Receiver<Ev>) {
        let (tx, rx) = mpsc::channel();
        (Arc::new(Chan(Mutex::new(tx))), rx)
    }

    /// Everything until `done` says so, or the time is up. Like a terminal, it answers the
    /// pty's question for the cursor position (ConPTY asks before the shell starts).
    fn collect(
        terms: &Terminals,
        id: u32,
        rx: &Receiver<Ev>,
        within: Duration,
        mut done: impl FnMut(&str, Option<Option<i32>>) -> bool,
    ) -> (String, Option<Option<i32>>, Vec<u64>) {
        let end = Instant::now() + within;
        let (mut text, mut exit, mut seqs) = (String::new(), None, Vec::new());
        while Instant::now() < end {
            match rx.recv_timeout(Duration::from_millis(50)) {
                Ok(Ev::Data(_, seq, t)) => {
                    seqs.push(seq);
                    for _ in t.matches("[6n") {
                        let _ = terms.write(id, "[1;1R");
                    }
                    text.push_str(&t);
                }
                Ok(Ev::Exit(_, code)) => exit = Some(code),
                Err(_) => {}
            }
            if done(&text, exit) {
                break;
            }
        }
        (text, exit, seqs)
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("localcode-term-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(windows)]
    fn command(script: &str) -> CommandBuilder {
        let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap();
        let mut cmd = CommandBuilder::new(system.join(r"System32\cmd.exe"));
        cmd.args(["/d", "/c", script]);
        cmd
    }

    #[cfg(not(windows))]
    fn command(script: &str) -> CommandBuilder {
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", script]);
        cmd
    }

    #[test]
    fn decodes_utf8_split_across_reads() {
        let bytes = "grün ✓".as_bytes();
        let mut pending = bytes[..3].to_vec(); // "gr" and the first byte of "ü"
        assert_eq!(decode(&mut pending), "gr");
        assert_eq!(pending.len(), 1);
        pending.extend_from_slice(&bytes[3..bytes.len() - 1]);
        assert_eq!(decode(&mut pending), "ün ");
        pending.extend_from_slice(&bytes[bytes.len() - 1..]);
        assert_eq!(decode(&mut pending), "✓");
        assert!(pending.is_empty());
        // Bytes that are never UTF-8 do not stop the rest.
        let mut bad = vec![b'a', 0xFF, b'b'];
        assert_eq!(decode(&mut bad), "a\u{FFFD}b");
    }

    #[test]
    fn keeps_whole_pieces_up_to_the_limit() {
        let mut out = Output::default();
        let piece = "x".repeat(BACKLOG_MAX / 4);
        for _ in 0..6 {
            out.push(piece.clone());
        }
        let b = out.backlog();
        assert_eq!(b.seq, 6);
        assert_eq!(b.text.len(), BACKLOG_MAX);
        // One piece larger than the limit is still kept whole, alone.
        out.push("y".repeat(BACKLOG_MAX + 10));
        assert_eq!(out.backlog().text.len(), BACKLOG_MAX + 10);
        assert_eq!(out.backlog().seq, 7);
    }

    #[test]
    fn labels_and_sizes_stay_sane() {
        assert_eq!(clean_label("web\x1b[31m\n(fix)"), "web [31m (fix)");
        assert_eq!(clean_label("  "), "Terminal");
        assert_eq!(clean_label(&"a".repeat(300)).chars().count(), LABEL_MAX);
        let s = size(0, 0);
        assert_eq!((s.cols, s.rows), (2, 1));
        let s = size(u16::MAX, u16::MAX);
        assert_eq!((s.cols, s.rows), (1000, 500));
    }

    #[test]
    fn starts_in_the_folder_asked_for_only_when_it_is_one() {
        let home = temp_dir("home");
        let project = temp_dir("project");
        assert_eq!(start_dir(Some(project.to_str().unwrap()), &home), project);
        assert_eq!(start_dir(None, &home), home);
        assert_eq!(start_dir(Some("relative/dir"), &home), home);
        assert_eq!(start_dir(Some(project.join("gone").to_str().unwrap()), &home), home);
        let file = project.join("a.txt");
        std::fs::write(&file, "x").unwrap();
        assert_eq!(start_dir(Some(file.to_str().unwrap()), &home), home);
    }

    #[test]
    fn the_shell_is_a_full_path() {
        let (cmd, name) = shell();
        let program = cmd.get_argv().first().map(|p| PathBuf::from(p.clone()));
        if cfg!(windows) {
            assert!(program.unwrap().is_absolute(), "a bare shell name would be looked up in the project folder");
            assert!(["pwsh", "powershell", "cmd"].contains(&name.as_str()));
        } else {
            assert!(!name.is_empty());
        }
    }

    #[test]
    fn runs_in_the_folder_and_reports_output_then_exit() {
        let dir = temp_dir("cwd");
        std::fs::write(dir.join("marker-file.txt"), "x").unwrap();
        let terms = Terminals::default();
        let (sink, rx) = sink();
        let script = if cfg!(windows) { "dir /b & echo done-%TERM%" } else { "ls; echo done-$TERM" };
        let info = terms.open_with(command(script), "test".into(), dir.clone(), "proj", size(80, 24), sink).unwrap();
        assert_eq!(info.cwd, dir.display().to_string());
        let (text, exit, seqs) = collect(&terms, info.id, &rx, Duration::from_secs(20), |_, exit| exit.is_some());
        assert!(text.contains("marker-file.txt"), "output: {text:?}");
        assert!(text.contains("done-xterm-256color"), "output: {text:?}");
        assert_eq!(exit, Some(Some(0)));
        assert!(seqs.windows(2).all(|w| w[1] == w[0] + 1), "pieces arrive in order");
        // The tab stays until it is closed, saying how its shell ended.
        let listed = terms.list();
        assert_eq!(listed.len(), 1);
        assert!(listed[0].exited);
        assert_eq!(listed[0].code, Some(0));
        // What a reloaded page draws: the same text, up to the last piece.
        let back = terms.backlog(info.id).unwrap();
        assert_eq!(back.text, text);
        assert_eq!(back.seq, *seqs.last().unwrap());
        terms.close(info.id).unwrap();
        assert!(terms.list().is_empty());
        assert_eq!(terms.write(info.id, "x").unwrap_err(), GONE);
    }

    #[test]
    fn reports_a_failing_exit_code() {
        let terms = Terminals::default();
        let (sink, rx) = sink();
        let info = terms.open_with(command("exit 3"), "test".into(), temp_dir("code"), "x", size(80, 24), sink).unwrap();
        let (_, exit, _) = collect(&terms, info.id, &rx, Duration::from_secs(20), |_, exit| exit.is_some());
        assert_eq!(exit, Some(Some(3)));
        terms.close(info.id).unwrap();
    }

    #[test]
    fn takes_input_and_resizes() {
        let terms = Terminals::default();
        let (sink, rx) = sink();
        // Reads one line and prints it back marked.
        let script = if cfg!(windows) { "set /p LINE= & call echo got-%LINE%" } else { "read LINE; echo got-$LINE" };
        let info = terms.open_with(command(script), "test".into(), temp_dir("input"), "x", size(80, 24), sink).unwrap();
        terms.resize(info.id, 120, 40).unwrap();
        // Up to the shell's start (on Windows, once the cursor question is answered).
        let ask = if cfg!(windows) { "[6n" } else { "" };
        collect(&terms, info.id, &rx, Duration::from_secs(5), |t, _| t.contains(ask));
        thread::sleep(Duration::from_millis(500));
        terms.write(info.id, "hello\r").unwrap();
        let (text, _, _) = collect(&terms, info.id, &rx, Duration::from_secs(20), |t, exit| t.contains("got-hello") || exit.is_some());
        assert!(text.contains("got-hello"), "output: {text:?}");
        assert!(terms.write(info.id, &"x".repeat(WRITE_MAX + 1)).is_err());
        terms.close(info.id).unwrap();
    }

    /// The process a pid names is still running.
    #[cfg(windows)]
    fn alive(pid: u32) -> bool {
        let out = std::process::Command::new("tasklist").args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\""))
    }

    #[cfg(not(windows))]
    fn alive(pid: u32) -> bool {
        std::process::Command::new("kill").args(["-0", &pid.to_string()]).status().map(|s| s.success()).unwrap_or(false)
    }

    #[test]
    fn closing_ends_the_whole_tree() {
        let dir = temp_dir("tree");
        let pidfile = dir.join("child.pid");
        let _ = std::fs::remove_file(&pidfile);
        let terms = Terminals::default();
        let (sink, rx) = sink();
        // The shell starts a grandchild that would outlive it, writes its pid and waits.
        #[cfg(windows)]
        let cmd = {
            let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap();
            let mut cmd = CommandBuilder::new(system.join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe"));
            let script = format!(
                "$p = Start-Process -PassThru -WindowStyle Hidden ping -ArgumentList '-n','60','127.0.0.1'; Set-Content -Path '{}' -Value $p.Id; Start-Sleep 60",
                pidfile.display()
            );
            cmd.args(["-NoProfile", "-Command", &script]);
            cmd
        };
        #[cfg(not(windows))]
        let cmd = command(&format!("sleep 60 & echo $! > '{}'; wait", pidfile.display()));
        let info = terms.open_with(cmd, "test".into(), dir.clone(), "x", size(80, 24), sink).unwrap();
        let read_pid = || std::fs::read_to_string(&pidfile).ok().and_then(|s| s.trim().parse::<u32>().ok());
        let (text, _, _) = collect(&terms, info.id, &rx, Duration::from_secs(30), |_, _| read_pid().is_some());
        let pid = read_pid().unwrap_or_else(|| panic!("the grandchild never started: {text:?}"));
        assert!(alive(pid));
        terms.close(info.id).unwrap();
        let (_, exit, _) = collect(&terms, info.id, &rx, Duration::from_secs(20), |_, exit| exit.is_some());
        assert!(exit.is_some(), "the terminal reports its end");
        let end = Instant::now() + Duration::from_secs(10);
        while alive(pid) && Instant::now() < end {
            thread::sleep(Duration::from_millis(100));
        }
        assert!(!alive(pid), "the grandchild {pid} ended with its terminal");
    }

    #[test]
    fn close_all_ends_every_terminal_and_refuses_too_many() {
        let terms = Terminals::default();
        let mut opened = Vec::new();
        for _ in 0..MAX_TERMINALS {
            let (sink, rx) = sink();
            let wait = if cfg!(windows) { "ping -n 60 127.0.0.1 >nul" } else { "sleep 60" };
            let info = terms.open_with(command(wait), "test".into(), temp_dir("many"), "x", size(80, 24), sink).unwrap();
            opened.push((info, rx));
        }
        let (sink, _rx) = sink();
        let err = terms.open_with(command("echo"), "test".into(), temp_dir("many"), "x", size(80, 24), sink).unwrap_err();
        assert_eq!(err, format!("You have {MAX_TERMINALS} terminals open. Close one to open another."));
        terms.close_all();
        assert!(terms.list().is_empty());
        for (info, rx) in &opened {
            let (_, exit, _) = collect(&terms, info.id, rx, Duration::from_secs(20), |_, exit| exit.is_some());
            assert!(exit.is_some());
        }
    }
}
