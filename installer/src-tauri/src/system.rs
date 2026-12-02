//! What the setup reads from Windows and the few things it does there: the installed version (the
//! registry keys the app's NSIS setup writes), the desktop and Start menu folders, whether the app
//! is running, and asking it to close. Off Windows these are empty, so the rest builds and tests
//! everywhere.

use std::path::{Path, PathBuf};

/// The app's program in its install folder (MAINBINARYNAME in the NSIS template).
pub const APP_EXE: &str = "localcode-desktop.exe";
/// The shortcut name NSIS uses (PRODUCTNAME).
pub const SHORTCUT: &str = "LocalCode.lnk";
/// Written by the NSIS setup (installMode currentUser) under HKCU.
pub const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\LocalCode";
pub const PRODUCT_KEY: &str = r"Software\localcode\LocalCode";

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Installed {
    pub version: String,
    pub dir: String,
}

/// Where NSIS installs when nothing was installed before: `%LOCALAPPDATA%\LocalCode`.
pub fn default_dir() -> String {
    let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| {
        let home = std::env::var("USERPROFILE").unwrap_or_else(|_| r"C:\Users\Default".into());
        format!(r"{home}\AppData\Local")
    });
    format!(r"{}\LocalCode", base.trim_end_matches('\\'))
}

/// The user's home folder, to show paths as `~\...`.
pub fn home() -> String {
    std::env::var("USERPROFILE").unwrap_or_default()
}

pub fn app_exe(dir: &str) -> PathBuf {
    Path::new(dir).join(APP_EXE)
}

/// The installed app, if the registry knows one and its program is still there.
pub fn installed() -> Option<Installed> {
    let version = win::reg_string(UNINSTALL_KEY, Some("DisplayVersion"))?;
    let dir = win::reg_string(PRODUCT_KEY, None)
        .or_else(|| win::reg_string(UNINSTALL_KEY, Some("InstallLocation")))
        .map(|d| crate::plan::unquote(&d))?;
    if version.trim().is_empty() || !app_exe(&dir).is_file() {
        return None;
    }
    Some(Installed { version: version.trim().to_string(), dir })
}

/// The installed version the registry reports now (after an install, to confirm it).
pub fn installed_version() -> Option<String> {
    win::reg_string(UNINSTALL_KEY, Some("DisplayVersion")).map(|v| v.trim().to_string())
}

/// The desktop folder (it may live in OneDrive), and the Start menu's Programs folder.
pub fn desktop_dir() -> Option<PathBuf> {
    win::known_folder(win::Folder::Desktop)
}

pub fn start_menu_dir() -> Option<PathBuf> {
    win::known_folder(win::Folder::Programs)
}

/// Processes whose program is exactly `exe` (one install's app, not any app of that name).
pub fn running(exe: &Path) -> Vec<u32> {
    let want = normalise(exe);
    win::processes().into_iter().filter(|(_, path)| normalise(Path::new(path)) == want).map(|(pid, _)| pid).collect()
}

fn normalise(p: &Path) -> String {
    p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

/// Asks a process to close the way the window's close button does (taskkill without /F sends
/// WM_CLOSE): the app then ends its chats and the agent cleanly. For an app from before the tray;
/// a newer one only hides its window on that (see `close_way`).
pub fn ask_to_close(pid: u32) {
    win::ask_to_close(pid);
}

/// The mutex a LocalCode holds that keeps running in the tray and quits on `--quit`: the
/// single-instance plugin's, named after the app's identifier (src-tauri/src/tray.rs checks it).
pub const APP_MUTEX: &str = "ai.localcode.desktop-sim";
/// What makes a running LocalCode quit: a second start with it is passed on to the running one.
pub const QUIT_ARG: &str = "--quit";

#[derive(Debug, PartialEq)]
pub enum CloseWay {
    /// Start the app with `--quit`: the running one gets it and quits the way its tray's Quit does.
    QuitArg,
    /// Send its window a close (an app from before the tray quits on that).
    CloseWindow,
}

/// How to close a running LocalCode: one that keeps running in the tray hides its window on a
/// close and has to be asked to quit; starting an older one with `--quit` would open a second app.
pub fn close_way(quits_on_arg: bool) -> CloseWay {
    if quits_on_arg { CloseWay::QuitArg } else { CloseWay::CloseWindow }
}

/// Whether the running LocalCode is one that quits on `--quit` (it holds APP_MUTEX).
pub fn app_quits_on_arg() -> bool {
    win::mutex_exists(APP_MUTEX)
}

/// Starts `exe --quit`, which hands the request to the running app and ends at once.
pub fn ask_to_quit(exe: &Path) {
    win::run_quiet(exe, &[QUIT_ARG]);
}

#[cfg(windows)]
mod win {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use windows_sys::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::Shell::{SHGetKnownFolderPath, FOLDERID_Desktop, FOLDERID_Programs};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    fn wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    fn from_wide(buf: &[u16]) -> String {
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        std::ffi::OsString::from_wide(&buf[..end]).to_string_lossy().into_owned()
    }

    /// A string value under HKCU; `None` for the key's default value.
    pub fn reg_string(key: &str, value: Option<&str>) -> Option<String> {
        let key_w = wide(key);
        let value_w = value.map(wide);
        let value_ptr = value_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr());
        let mut size: u32 = 0;
        // SAFETY: valid NUL-terminated strings; the first call only asks for the size.
        let status = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, key_w.as_ptr(), value_ptr, RRF_RT_REG_SZ, std::ptr::null_mut(), std::ptr::null_mut(), &mut size)
        };
        if status != ERROR_SUCCESS || size == 0 || size > 64 * 1024 {
            return None;
        }
        let mut buf = vec![0u16; (size as usize).div_ceil(2)];
        let mut bytes = (buf.len() * 2) as u32;
        // SAFETY: buf holds `bytes` bytes.
        let status = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, key_w.as_ptr(), value_ptr, RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut bytes)
        };
        (status == ERROR_SUCCESS).then(|| from_wide(&buf))
    }

    pub enum Folder {
        Desktop,
        Programs,
    }

    pub fn known_folder(which: Folder) -> Option<PathBuf> {
        let id = match which {
            Folder::Desktop => FOLDERID_Desktop,
            Folder::Programs => FOLDERID_Programs,
        };
        let mut out: windows_sys::core::PWSTR = std::ptr::null_mut();
        // SAFETY: `out` receives a CoTaskMem string, freed below.
        let hr = unsafe { SHGetKnownFolderPath(&id, 0, std::ptr::null_mut(), &mut out) };
        if hr < 0 || out.is_null() {
            return None;
        }
        // SAFETY: a NUL-terminated wide string from the shell.
        let path = unsafe {
            let len = (0..).take_while(|&i| *out.add(i) != 0).count();
            let s = std::ffi::OsString::from_wide(std::slice::from_raw_parts(out, len));
            CoTaskMemFree(out.cast());
            s
        };
        Some(PathBuf::from(path))
    }

    /// Every process with the full path of its program, where Windows lets us read it.
    pub fn processes() -> Vec<(u32, String)> {
        let mut out = Vec::new();
        // SAFETY: a snapshot handle, closed below; entries are plain structs.
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE || snap.is_null() {
                return out;
            }
            let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut ok = Process32FirstW(snap, &mut entry) != 0;
            while ok {
                let pid = entry.th32ProcessID;
                // Only a process named like the app is worth opening.
                if from_wide(&entry.szExeFile).eq_ignore_ascii_case(super::APP_EXE) {
                    let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                    if !h.is_null() {
                        let mut buf = [0u16; 1024];
                        let mut len = buf.len() as u32;
                        if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) != 0 {
                            out.push((pid, from_wide(&buf[..len as usize])));
                        }
                        CloseHandle(h);
                    }
                }
                ok = Process32NextW(snap, &mut entry) != 0;
            }
            CloseHandle(snap);
        }
        out
    }

    pub fn mutex_exists(name: &str) -> bool {
        use windows_sys::Win32::System::Threading::{OpenMutexW, SYNCHRONIZATION_SYNCHRONIZE};
        let name = wide(name);
        // SAFETY: a NUL-terminated name; the handle, if any, is closed at once.
        unsafe {
            let h = OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, 0, name.as_ptr());
            if h.is_null() {
                return false;
            }
            CloseHandle(h);
            true
        }
    }

    pub fn run_quiet(exe: &std::path::Path, args: &[&str]) {
        // Waited for: it only passes the request on and ends.
        let _ = std::process::Command::new(exe).args(args).creation_flags(CREATE_NO_WINDOW).output();
    }

    pub fn ask_to_close(pid: u32) {
        // By full path, so no other taskkill on the PATH can stand in for it.
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let taskkill = PathBuf::from(system).join("System32").join("taskkill.exe");
        let _ = std::process::Command::new(taskkill)
            .args(["/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

#[cfg(not(windows))]
mod win {
    use std::path::PathBuf;
    pub fn reg_string(_key: &str, _value: Option<&str>) -> Option<String> {
        None
    }
    pub enum Folder {
        Desktop,
        Programs,
    }
    pub fn known_folder(_which: Folder) -> Option<PathBuf> {
        let _ = (Folder::Desktop, Folder::Programs);
        None
    }
    pub fn processes() -> Vec<(u32, String)> {
        Vec::new()
    }
    pub fn ask_to_close(_pid: u32) {}
    pub fn mutex_exists(_name: &str) -> bool {
        false
    }
    pub fn run_quiet(_exe: &std::path::Path, _args: &[&str]) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_folder_is_the_one_nsis_picks() {
        let dir = default_dir();
        assert!(dir.ends_with(r"\LocalCode"), "{dir}");
        assert!(crate::plan::check_dir(&dir).is_ok() || !cfg!(windows), "{dir}");
    }

    #[test]
    fn a_tray_app_is_asked_to_quit_and_an_older_one_to_close_its_window() {
        assert_eq!(close_way(true), CloseWay::QuitArg);
        assert_eq!(close_way(false), CloseWay::CloseWindow);
        // The app's own test (src-tauri/src/tray.rs) checks that its identifier makes this name.
        assert_eq!(APP_MUTEX, "ai.localcode.desktop-sim");
        assert_eq!(QUIT_ARG, "--quit");
        assert!(!win::mutex_exists("localcode-setup-test-no-such-mutex"));
    }

    #[test]
    fn matches_processes_by_their_whole_path() {
        assert_eq!(normalise(Path::new(r"C:\Users\A\AppData\Local\LocalCode\localcode-desktop.exe")), normalise(Path::new("c:/users/a/appdata/local/localcode/LOCALCODE-DESKTOP.EXE")));
        assert_ne!(normalise(Path::new(r"C:\a\localcode-desktop.exe")), normalise(Path::new(r"C:\b\localcode-desktop.exe")));
    }

    #[test]
    fn finds_no_app_running_from_a_folder_that_does_not_exist() {
        let exe = std::env::temp_dir().join("localcode-setup-no-such-folder").join(APP_EXE);
        assert!(running(&exe).is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn reads_the_known_folders() {
        assert!(desktop_dir().is_some_and(|d| d.is_absolute()));
        assert!(start_menu_dir().is_some_and(|d| d.is_absolute()));
    }
}
