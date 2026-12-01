//! The install itself, in the four phases the window shows: Prepare (check the carried setup and
//! unpack it), Copy (the app's NSIS setup runs silently), Shortcuts (the desktop shortcut as
//! chosen, the Start menu one checked) and Done (the registry reports the new version). Each phase
//! is reported when it starts and when it ends, never with made-up percentages.
//!
//! Everything it touches goes through `Host`, so the order and the failure paths are tested with a
//! fake one, and the preview never reaches a real one.

use crate::payload::{self, Payload};
use crate::plan::{self, Mode};
use crate::system;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Prepare,
    Copy,
    Shortcuts,
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Running,
    Done,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Event {
    pub phase: Phase,
    pub state: State,
    /// The reason when it failed, or a note worth showing.
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub mode: Mode,
    pub dir: String,
    pub desktop_shortcut: bool,
}

/// What the install needs from the computer.
pub trait Host {
    fn payload(&self) -> Option<Payload>;
    fn app_version(&self) -> &str;
    /// Where the carried setup is unpacked (a new folder inside it).
    fn temp_base(&self) -> PathBuf;
    fn running(&self, exe: &Path) -> Vec<u32>;
    /// Runs the unpacked setup with `args` and then `dir_arg` raw; returns its exit code.
    fn run_setup(&self, exe: &Path, args: &[&str], dir_arg: &str) -> std::io::Result<i32>;
    fn desktop_dir(&self) -> Option<PathBuf>;
    fn start_menu_dir(&self) -> Option<PathBuf>;
    fn installed_version(&self) -> Option<String>;
}

pub const NO_PAYLOAD: &str = "This setup has no app inside. Start it with --demo to preview it.";
pub const STILL_OPEN: &str = "LocalCode is still open. Close it, then try again.";

/// The preview never installs: it is refused here, before any `Host` is asked anything.
pub fn install_unless_demo(demo: bool, host: &dyn Host, req: &Request, emit: &mut dyn FnMut(Event)) -> Result<(), String> {
    if demo {
        return Err("The preview does not install anything.".into());
    }
    run(host, req, emit)
}

pub fn run(host: &dyn Host, req: &Request, emit: &mut dyn FnMut(Event)) -> Result<(), String> {
    let mut phase = Phase::Prepare;
    let fail = |phase: Phase, emit: &mut dyn FnMut(Event), why: String| {
        emit(Event { phase, state: State::Failed, detail: Some(why.clone()) });
        Err(why)
    };
    let step = |p: Phase, s: State, detail: Option<String>, emit: &mut dyn FnMut(Event)| emit(Event { phase: p, state: s, detail });

    step(phase, State::Running, None, emit);
    let dir = match plan::check_dir(&req.dir) {
        Ok(d) => d,
        Err(e) => return fail(phase, emit, e),
    };
    let Some(carried) = host.payload() else { return fail(phase, emit, NO_PAYLOAD.into()) };
    let exe = system::app_exe(&dir);
    if !host.running(&exe).is_empty() {
        return fail(phase, emit, STILL_OPEN.into());
    }
    let setup = match payload::unpack(carried.bytes, carried.sha256, carried.name, &host.temp_base()) {
        Ok(p) => p,
        Err(e) => return fail(phase, emit, e.message()),
    };
    let unpacked = setup.parent().map(Path::to_path_buf);
    let cleanup = || {
        if let Some(d) = &unpacked {
            let _ = std::fs::remove_dir_all(d);
        }
    };
    step(phase, State::Done, None, emit);

    phase = Phase::Copy;
    step(phase, State::Running, None, emit);
    let desktop_link = host.desktop_dir().map(|d| d.join(system::SHORTCUT));
    let had_desktop_link = desktop_link.as_ref().is_some_and(|l| l.exists());
    // Checked once more right before it runs: only the bytes this setup carries are started.
    if let Err(e) = payload::verify_file(&setup, carried.sha256) {
        cleanup();
        return fail(phase, emit, e.message());
    }
    let dir_arg = match plan::nsis_dir_arg(&dir) {
        Ok(a) => a,
        Err(e) => {
            cleanup();
            return fail(phase, emit, e);
        }
    };
    let code = host.run_setup(&setup, &plan::nsis_args(req.mode), &dir_arg);
    cleanup();
    match code {
        Ok(0) => {}
        Ok(1) => return fail(phase, emit, "The installer was cancelled.".into()),
        Ok(2) => return fail(phase, emit, "The installer stopped before it was done. Is LocalCode still open?".into()),
        Ok(n) => return fail(phase, emit, format!("The installer stopped with code {n}.")),
        Err(e) => return fail(phase, emit, format!("Could not start the installer: {e}")),
    }
    step(phase, State::Done, None, emit);

    phase = Phase::Shortcuts;
    step(phase, State::Running, None, emit);
    let mut note = None;
    if req.mode != Mode::Update {
        // NSIS makes a desktop shortcut in silent mode; take ours away again unless it was wanted
        // or was there before (then it is the user's, from an earlier install).
        if !req.desktop_shortcut && !had_desktop_link {
            if let Some(link) = desktop_link.as_ref().filter(|l| l.is_file()) {
                if std::fs::remove_file(link).is_err() {
                    note = Some("The desktop shortcut could not be removed.".to_string());
                }
            }
        }
        let start_link = host.start_menu_dir().map(|d| d.join(system::SHORTCUT));
        if !start_link.is_some_and(|l| l.is_file()) {
            note = Some("No Start menu shortcut was made. Start LocalCode from its folder.".to_string());
        }
    }
    step(phase, State::Done, note, emit);

    phase = Phase::Done;
    step(phase, State::Running, None, emit);
    let version = host.installed_version();
    if version.as_deref() != Some(host.app_version()) || !exe.is_file() {
        return fail(phase, emit, format!("The installer ran, but LocalCode {} is not in place. Try again.", host.app_version()));
    }
    step(phase, State::Done, None, emit);
    Ok(())
}

/// The real computer.
pub struct SystemHost;

impl Host for SystemHost {
    fn payload(&self) -> Option<Payload> {
        payload::embedded()
    }
    fn app_version(&self) -> &str {
        payload::APP_VERSION
    }
    fn temp_base(&self) -> PathBuf {
        std::env::temp_dir()
    }
    fn running(&self, exe: &Path) -> Vec<u32> {
        system::running(exe)
    }
    fn run_setup(&self, exe: &Path, args: &[&str], dir_arg: &str) -> std::io::Result<i32> {
        let mut cmd = std::process::Command::new(exe);
        cmd.args(args);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // NSIS wants /D= last and unquoted (plan.rs); the folder was checked for quotes.
            cmd.raw_arg(dir_arg).creation_flags(0x0800_0000);
        }
        #[cfg(not(windows))]
        cmd.arg(dir_arg);
        Ok(cmd.status()?.code().unwrap_or(-1))
    }
    fn desktop_dir(&self) -> Option<PathBuf> {
        system::desktop_dir()
    }
    fn start_menu_dir(&self) -> Option<PathBuf> {
        system::start_menu_dir()
    }
    fn installed_version(&self) -> Option<String> {
        system::installed_version()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::fs;

    static FAKE_SETUP: &[u8] = b"MZ a pretend NSIS setup";

    /// A computer in a temp folder: the "installer" writes the app and the shortcuts there.
    struct Fake {
        root: PathBuf,
        exit: i32,
        payload: bool,
        running: bool,
        ran: RefCell<Vec<String>>,
        version_after: Option<String>,
        sha: &'static str,
    }

    fn leak(s: String) -> &'static str {
        Box::leak(s.into_boxed_str())
    }

    impl Fake {
        fn new(name: &str) -> Fake {
            let root = std::env::temp_dir().join(format!("localcode-setup-install-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            for d in ["temp", "desktop", "start", "app"] {
                fs::create_dir_all(root.join(d)).unwrap();
            }
            Fake { root, exit: 0, payload: true, running: false, ran: RefCell::new(vec![]), version_after: Some("9.9.9".into()), sha: leak(payload::sha256_hex(FAKE_SETUP)) }
        }
        fn dir(&self) -> String {
            self.root.join("app").join("LocalCode").to_string_lossy().into_owned()
        }
        fn req(&self, mode: Mode, desktop: bool) -> Request {
            Request { mode, dir: self.dir(), desktop_shortcut: desktop }
        }
    }

    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    impl Host for Fake {
        fn payload(&self) -> Option<Payload> {
            self.payload.then_some(Payload { bytes: FAKE_SETUP, sha256: self.sha, name: "LocalCode_9.9.9_x64-setup.exe" })
        }
        fn app_version(&self) -> &str {
            "9.9.9"
        }
        fn temp_base(&self) -> PathBuf {
            self.root.join("temp")
        }
        fn running(&self, _exe: &Path) -> Vec<u32> {
            if self.running { vec![42] } else { vec![] }
        }
        fn run_setup(&self, exe: &Path, args: &[&str], dir_arg: &str) -> std::io::Result<i32> {
            // What the real one gets: the verified file, the flags, the folder last.
            assert_eq!(fs::read(exe)?, FAKE_SETUP);
            self.ran.borrow_mut().push(format!("{} {}", args.join(" "), dir_arg));
            if self.exit == 0 {
                let dir = dir_arg.strip_prefix("/D=").unwrap();
                fs::create_dir_all(dir)?;
                fs::write(Path::new(dir).join(system::APP_EXE), b"app")?;
                if !args.contains(&"/UPDATE") {
                    fs::write(self.root.join("desktop").join(system::SHORTCUT), b"lnk")?;
                    fs::write(self.root.join("start").join(system::SHORTCUT), b"lnk")?;
                }
            }
            Ok(self.exit)
        }
        fn desktop_dir(&self) -> Option<PathBuf> {
            Some(self.root.join("desktop"))
        }
        fn start_menu_dir(&self) -> Option<PathBuf> {
            Some(self.root.join("start"))
        }
        fn installed_version(&self) -> Option<String> {
            self.version_after.clone()
        }
    }

    fn collect(host: &Fake, req: &Request) -> (Result<(), String>, Vec<(Phase, State)>) {
        let mut events = vec![];
        let r = run(host, req, &mut |e| events.push((e.phase, e.state)));
        (r, events)
    }

    #[test]
    fn installs_in_four_phases_and_leaves_no_unpacked_setup() {
        let host = Fake::new("ok");
        let (r, events) = collect(&host, &host.req(Mode::Install, true));
        assert_eq!(r, Ok(()));
        let (run, done) = (State::Running, State::Done);
        assert_eq!(events, vec![
            (Phase::Prepare, run), (Phase::Prepare, done), (Phase::Copy, run), (Phase::Copy, done),
            (Phase::Shortcuts, run), (Phase::Shortcuts, done), (Phase::Done, run), (Phase::Done, done),
        ]);
        assert_eq!(host.ran.borrow().as_slice(), [format!("/S /D={}", host.dir())]);
        assert!(host.root.join("desktop").join(system::SHORTCUT).exists());
        assert_eq!(fs::read_dir(host.temp_base()).unwrap().count(), 0, "the unpacked setup is removed");
    }

    #[test]
    fn takes_away_the_desktop_shortcut_nsis_made_when_it_was_not_wanted() {
        let host = Fake::new("nodesk");
        let (r, _) = collect(&host, &host.req(Mode::Install, false));
        assert_eq!(r, Ok(()));
        assert!(!host.root.join("desktop").join(system::SHORTCUT).exists());
        assert!(host.root.join("start").join(system::SHORTCUT).exists());
    }

    #[test]
    fn keeps_a_desktop_shortcut_that_was_there_before() {
        let host = Fake::new("keepdesk");
        fs::write(host.root.join("desktop").join(system::SHORTCUT), b"theirs").unwrap();
        let (r, _) = collect(&host, &host.req(Mode::Install, false));
        assert_eq!(r, Ok(()));
        assert!(host.root.join("desktop").join(system::SHORTCUT).exists());
    }

    #[test]
    fn updates_in_place_and_leaves_the_shortcuts_alone() {
        let host = Fake::new("update");
        let (r, _) = collect(&host, &host.req(Mode::Update, false));
        assert_eq!(r, Ok(()));
        assert_eq!(host.ran.borrow().as_slice(), [format!("/S /UPDATE /D={}", host.dir())]);
    }

    #[test]
    fn fails_in_copy_when_the_installer_fails() {
        let mut host = Fake::new("exit2");
        host.exit = 2;
        let (r, events) = collect(&host, &host.req(Mode::Install, true));
        assert!(r.unwrap_err().contains("stopped"));
        assert_eq!(events.last(), Some(&(Phase::Copy, State::Failed)));
        assert_eq!(fs::read_dir(host.temp_base()).unwrap().count(), 0);
    }

    #[test]
    fn fails_in_done_when_the_registry_does_not_report_the_new_version() {
        let mut host = Fake::new("noversion");
        host.version_after = Some("1.0.0".into());
        let (r, events) = collect(&host, &host.req(Mode::Install, true));
        assert!(r.is_err());
        assert_eq!(events.last(), Some(&(Phase::Done, State::Failed)));
    }

    #[test]
    fn refuses_to_start_while_the_app_is_open() {
        let mut host = Fake::new("open");
        host.running = true;
        let (r, events) = collect(&host, &host.req(Mode::Update, false));
        assert_eq!(r, Err(STILL_OPEN.into()));
        assert_eq!(events, vec![(Phase::Prepare, State::Running), (Phase::Prepare, State::Failed)]);
        assert!(host.ran.borrow().is_empty());
    }

    #[test]
    fn a_setup_built_without_the_app_says_so() {
        let mut host = Fake::new("empty");
        host.payload = false;
        let (r, _) = collect(&host, &host.req(Mode::Install, true));
        assert_eq!(r, Err(NO_PAYLOAD.into()));
        assert!(host.ran.borrow().is_empty());
    }

    #[test]
    fn a_damaged_setup_never_runs() {
        let mut host = Fake::new("damaged");
        host.sha = leak(payload::sha256_hex(b"something else"));
        let (r, events) = collect(&host, &host.req(Mode::Install, true));
        assert!(r.unwrap_err().contains("damaged"));
        assert_eq!(events.last(), Some(&(Phase::Prepare, State::Failed)));
        assert!(host.ran.borrow().is_empty());
        assert_eq!(fs::read_dir(host.temp_base()).unwrap().count(), 0);
    }

    #[test]
    fn a_folder_nsis_would_misread_never_reaches_it() {
        let host = Fake::new("baddir");
        let req = Request { mode: Mode::Install, dir: r#"C:\x" /D=C:\Windows"#.into(), desktop_shortcut: true };
        let (r, _) = collect(&host, &req);
        assert!(r.is_err());
        assert!(host.ran.borrow().is_empty());
    }

    /// A host that must never be asked anything.
    struct Untouchable;
    impl Host for Untouchable {
        fn payload(&self) -> Option<Payload> { panic!("the preview asked for the payload") }
        fn app_version(&self) -> &str { panic!("the preview asked for the version") }
        fn temp_base(&self) -> PathBuf { panic!("the preview asked for a temp folder") }
        fn running(&self, _: &Path) -> Vec<u32> { panic!("the preview looked for processes") }
        fn run_setup(&self, _: &Path, _: &[&str], _: &str) -> std::io::Result<i32> { panic!("the preview ran the installer") }
        fn desktop_dir(&self) -> Option<PathBuf> { panic!("the preview looked at the desktop") }
        fn start_menu_dir(&self) -> Option<PathBuf> { panic!("the preview looked at the Start menu") }
        fn installed_version(&self) -> Option<String> { panic!("the preview read the registry") }
    }

    #[test]
    fn the_preview_never_installs_or_touches_the_computer() {
        let req = Request { mode: Mode::Install, dir: r"C:\Users\x\AppData\Local\LocalCode".into(), desktop_shortcut: true };
        let mut events = 0;
        let r = install_unless_demo(true, &Untouchable, &req, &mut |_| events += 1);
        assert!(r.is_err());
        assert_eq!(events, 0);
    }
}
