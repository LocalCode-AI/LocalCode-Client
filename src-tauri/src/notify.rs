//! System notifications (tauri-plugin-notification). The webview decides when to show one and what
//! it says (src/state/notify.ts); here a click on one brings the window forward, and the webview's
//! own listener then opens the chat it was about.

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_notification::NotificationExt;

/// What a click on the notification itself reports; its buttons report their own ids.
const TAP: &str = "tap";
/// The one window (tauri.conf.json gives it no label of its own).
const MAIN: &str = "main";

/// Whether this action is a click that should bring the window forward.
pub(crate) fn brings_forward(action_id: &str) -> bool {
    action_id == TAP
}

pub(crate) fn init<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    // Never fails on desktop; without it a click would only reach the webview, which cannot raise
    // a window that is minimized or behind another app.
    let _ = app.notification().on_action(move |action| {
        if brings_forward(action.action_id()) {
            bring_forward(&handle);
        }
    });
}

fn bring_forward<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_click_on_the_notification_brings_the_window_forward() {
        assert!(brings_forward("tap"));
        assert!(!brings_forward("dismiss"));
        assert!(!brings_forward(""));
        assert!(!brings_forward("open"));
    }
}
