//! Saving a picture the webview drew (the advent calendar's wallpapers and the year-in-code card).
//! The save dialog runs here, so no path ever comes over IPC: the webview hands over the PNG as
//! base64 and a suggested name, and gets back the path that was written.

use std::path::PathBuf;

use tauri::{Runtime, Window};
use tauri_plugin_dialog::DialogExt;

/// A 4K PNG is a few megabytes; anything far bigger is not one of ours.
const MAX_BYTES: usize = 48 * 1024 * 1024;
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// Saves a PNG. Resolves with the path written, or None when the dialog was cancelled.
#[tauri::command]
pub async fn save_image<R: Runtime>(window: Window<R>, default_name: String, data: String) -> Result<Option<String>, String> {
    if data.len() > MAX_BYTES / 3 * 4 + 4 {
        return Err("This picture is too big to save.".into());
    }
    let bytes = decode_base64(&data).ok_or_else(|| "The picture could not be read.".to_string())?;
    if !bytes.starts_with(&PNG_MAGIC) {
        return Err("Only PNG pictures are saved here.".into());
    }
    let dialog = window
        .dialog()
        .file()
        .set_title("Save picture")
        .set_file_name(file_name(&default_name))
        .add_filter("PNG picture", &["png"]);
    #[cfg(desktop)]
    let dialog = dialog.set_parent(&window);
    let Some(picked) = dialog.blocking_save_file() else { return Ok(None) };
    let path = picked.into_path().map_err(|_| "Could not save: the dialog gave no file path.".to_string())?;
    let path = with_png_extension(path);
    std::fs::write(&path, &bytes).map_err(|e| format!("Could not save to {}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

fn decode_base64(s: &str) -> Option<Vec<u8>> {
    fn value(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a' + 26) as u32),
            b'0'..=b'9' => Some((c - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace()).collect();
    let body = clean.strip_suffix(b"==").or_else(|| clean.strip_suffix(b"=")).unwrap_or(&clean);
    let mut out = Vec::with_capacity(body.len() * 3 / 4);
    let mut acc = 0u32;
    let mut bits = 0u32;
    for &c in body {
        acc = (acc << 6) | value(c)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// One plain file name ending in `.png`.
fn file_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or("");
    let kept: String = last.chars().filter(|c| !c.is_control() && !"\\/:*?\"<>|".contains(*c)).take(80).collect();
    let stem = kept.strip_suffix(".png").unwrap_or(&kept).trim_matches(['.', ' ']).to_string();
    format!("{}.png", if stem.is_empty() { "picture" } else { &stem })
}

fn with_png_extension(path: PathBuf) -> PathBuf {
    if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("png")) {
        return path;
    }
    let mut name = path.into_os_string();
    name.push(".png");
    PathBuf::from(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_base64_and_refuses_junk() {
        assert_eq!(decode_base64("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(decode_base64("aGk=").unwrap(), b"hi");
        assert_eq!(decode_base64("YWJj").unwrap(), b"abc");
        assert!(decode_base64("a$b=").is_none());
    }

    #[test]
    fn the_suggested_name_is_one_png_file() {
        assert_eq!(file_name("../x/wall.png"), "wall.png");
        assert_eq!(file_name("a:b"), "ab.png");
        assert_eq!(file_name(" . "), "picture.png");
        assert_eq!(with_png_extension(PathBuf::from("a/b")), PathBuf::from("a/b.png"));
        assert_eq!(with_png_extension(PathBuf::from("a/b.PNG")), PathBuf::from("a/b.PNG"));
    }
}
