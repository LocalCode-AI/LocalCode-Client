//! The tour preview (LOCALCODE_DEMO_TOUR=1): the webview shows the first-start tour on opening,
//! whatever it has stored (src/state/tour.ts). Never on without the variable.

pub const DEMO_VAR: &str = "LOCALCODE_DEMO_TOUR";

/// What the webview reads before its first script runs (a fixed text, never outside input).
pub const DEMO_SCRIPT: &str = "window.__LOCALCODE_DEMO_TOUR__ = true;";

/// Only `1` or `true` turn the preview on.
fn demo_from(var: Option<&str>) -> bool {
    matches!(var.map(str::trim), Some("1") | Some("true"))
}

/// Read once at start.
pub fn demo() -> bool {
    demo_from(std::env::var(DEMO_VAR).ok().as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_clear_yes_turns_the_preview_on() {
        assert!(demo_from(Some("1")));
        assert!(demo_from(Some(" true ")));
        assert!(!demo_from(None));
        assert!(!demo_from(Some("")));
        assert!(!demo_from(Some("0")));
        assert!(!demo_from(Some("yes please")));
    }

    #[test]
    fn the_script_sets_a_fixed_mark() {
        assert_eq!(DEMO_SCRIPT, "window.__LOCALCODE_DEMO_TOUR__ = true;");
    }
}
