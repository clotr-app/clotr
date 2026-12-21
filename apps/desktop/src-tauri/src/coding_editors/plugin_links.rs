//! The two editors with Clotr plugins of their own.

use crate::main_window::allowed_links::shell_open;
use crate::only;
use tauri::WebviewWindow;

pub fn address(id: &str) -> Option<&'static str> {
    match id {
        "vscode" => Some("https://open-vsx.org/extension/clotr-app/clotr"),
        "jetbrains" => Some("https://plugins.jetbrains.com/plugin/35407-clotr"),
        _ => None,
    }
}

#[tauri::command]
pub(crate) async fn editors_open_plugin(window: WebviewWindow, id: String) -> Result<bool, String> {
    only(&window, "main")?;
    let Some(address) = address(&id) else {
        return Ok(false);
    };
    shell_open(address);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_two_plugin_rows_have_fixed_install_addresses() {
        assert_eq!(address("vscode"), Some("https://open-vsx.org/extension/clotr-app/clotr"));
        assert_eq!(address("jetbrains"), Some("https://plugins.jetbrains.com/plugin/35407-clotr"));
        for id in ["claude", "codex", "cline", "antigravity", "unknown"] {
            assert_eq!(address(id), None, "{id}");
        }
    }
}
