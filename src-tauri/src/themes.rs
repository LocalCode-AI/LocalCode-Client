//! Export and import of your own themes (src/state/customThemes.ts). Both dialogs run here, so no
//! path ever comes over IPC: export writes the text the webview made, import hands back a file's
//! text, which the webview checks (colours only) before anything of it is used.

use std::io::Read;
use std::path::{Path, PathBuf};

use tauri::{Runtime, Window};
use tauri_plugin_dialog::DialogExt;

/// A theme file is a few hundred bytes; anything far bigger is not one and is not read.
const FILE_MAX: u64 = 64 * 1024;

/// Saves a theme file. Resolves with the path written, or None when the dialog was cancelled.
#[tauri::command]
pub async fn save_theme<R: Runtime>(window: Window<R>, default_name: String, contents: String) -> Result<Option<String>, String> {
    if contents.len() as u64 > FILE_MAX {
        return Err("This theme is too big to save.".into());
    }
    let dialog = window
        .dialog()
        .file()
        .set_title("Export theme")
        .set_file_name(file_name(&default_name))
        .add_filter("Theme", &["json"]);
    #[cfg(desktop)]
    let dialog = dialog.set_parent(&window);
    let Some(picked) = dialog.blocking_save_file() else { return Ok(None) };
    let path = picked.into_path().map_err(|_| "Could not save the theme: the dialog gave no file path.".to_string())?;
    // The dialog asked before replacing the file it returned, but not a `.json` added here.
    let replace = is_json(&path);
    let path = with_json_extension(path);
    write(&path, &contents, replace)?;
    Ok(Some(path.display().to_string()))
}

/// Opens a theme file and returns its text, or None when the dialog was cancelled.
#[tauri::command]
pub async fn open_theme<R: Runtime>(window: Window<R>) -> Result<Option<String>, String> {
    let dialog = window.dialog().file().set_title("Import theme").add_filter("Theme", &["json"]);
    #[cfg(desktop)]
    let dialog = dialog.set_parent(&window);
    let Some(picked) = dialog.blocking_pick_file() else { return Ok(None) };
    let path = picked.into_path().map_err(|_| "Could not open the theme: the dialog gave no file path.".to_string())?;
    read(&path).map(Some)
}

/// The file's text, refused when it is too big or not text.
fn read(path: &Path) -> Result<String, String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let file = std::fs::File::open(path).map_err(|e| format!("Could not open {name}: {e}"))?;
    let mut bytes = Vec::new();
    // One byte more than allowed tells a file that is too big without reading all of it.
    file.take(FILE_MAX + 1).read_to_end(&mut bytes).map_err(|e| format!("Could not read {name}: {e}"))?;
    if bytes.len() as u64 > FILE_MAX {
        return Err(format!("{name} is too big to be a theme."));
    }
    String::from_utf8(bytes).map_err(|_| format!("{name} is not a text file."))
}

/// Without `replace`, an existing file is left alone (create_new, so nothing can slip in between).
fn write(path: &Path, contents: &str, replace: bool) -> Result<(), String> {
    use std::io::Write;
    let failed = |e: std::io::Error| format!("Could not save to {}: {e}", path.display());
    if replace {
        return std::fs::write(path, contents).map_err(failed);
    }
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            format!("{name} already exists, so the theme was not saved. Export again and pick {name} to replace it, or choose another name.")
        } else {
            failed(e)
        }
    })?;
    file.write_all(contents.as_bytes()).map_err(failed)
}

/// The dialog's suggested name, from the theme's name: one plain file name ending in `.json`.
fn file_name(name: &str) -> String {
    const MAX_CHARS: usize = 60;
    let last = name.rsplit(['/', '\\']).next().unwrap_or("");
    let kept: String = last.chars().filter(|c| !c.is_control() && !"\\/:*?\"<>|".contains(*c)).collect();
    let stem = kept.strip_suffix(".json").unwrap_or(&kept);
    let capped: String = stem.trim_matches(['.', ' ']).chars().take(MAX_CHARS).collect();
    let mut stem = capped.trim_matches(['.', ' ']).to_string();
    if stem.is_empty() {
        stem = "theme".into();
    }
    // CON, NUL, COM1 and the like are devices on Windows, also with an extension after them.
    let base_end = stem.find('.').unwrap_or(stem.len());
    let upper = stem[..base_end].trim_end().to_ascii_uppercase();
    let numbered = |p: &str| upper.len() == 4 && upper.starts_with(p) && upper.as_bytes()[3].is_ascii_digit();
    if matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT") {
        stem.insert_str(base_end, "-theme");
    }
    format!("{stem}.json")
}

fn is_json(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json"))
}

fn with_json_extension(path: PathBuf) -> PathBuf {
    if is_json(&path) {
        return path;
    }
    let mut name = path.into_os_string();
    name.push(".json");
    PathBuf::from(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("localcode-themes-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_suggested_name_is_one_plain_json_file() {
        assert_eq!(file_name("Harbor"), "Harbor.json");
        assert_eq!(file_name("../../etc/passwd"), "passwd.json");
        assert_eq!(file_name("a:b*c?"), "abc.json");
        assert_eq!(file_name("  ..  "), "theme.json");
        assert_eq!(file_name("night.json"), "night.json");
        assert_eq!(file_name("CON"), "CON-theme.json");
        assert_eq!(file_name("com1.dark"), "com1-theme.dark.json");
        assert_eq!(file_name(&"x".repeat(200)).len(), 60 + 5);
    }

    #[test]
    fn json_is_added_only_when_missing() {
        assert_eq!(with_json_extension(PathBuf::from("a/b.JSON")), PathBuf::from("a/b.JSON"));
        assert_eq!(with_json_extension(PathBuf::from("a/b")), PathBuf::from("a/b.json"));
        assert_eq!(with_json_extension(PathBuf::from("a/b.v2")), PathBuf::from("a/b.v2.json"));
    }

    #[test]
    fn reads_a_theme_and_refuses_big_or_binary_files() {
        let dir = temp_dir("read");
        let ok = dir.join("ok.json");
        std::fs::write(&ok, "{\"name\":\"Harbor\"}").unwrap();
        assert_eq!(read(&ok).unwrap(), "{\"name\":\"Harbor\"}");

        let big = dir.join("big.json");
        std::fs::write(&big, vec![b' '; (FILE_MAX + 10) as usize]).unwrap();
        assert!(read(&big).unwrap_err().contains("too big"));

        let binary = dir.join("bin.json");
        std::fs::write(&binary, [0xff, 0xfe, 0x00, 0x80]).unwrap();
        assert!(read(&binary).unwrap_err().contains("not a text file"));

        assert!(read(&dir.join("missing.json")).unwrap_err().starts_with("Could not open missing.json"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_added_extension_never_replaces_a_file_unasked() {
        let dir = temp_dir("write");
        let path = dir.join("Harbor.json");
        std::fs::write(&path, "old").unwrap();
        let err = write(&path, "new", false).unwrap_err();
        assert!(err.contains("already exists"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");
        write(&path, "new", true).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
