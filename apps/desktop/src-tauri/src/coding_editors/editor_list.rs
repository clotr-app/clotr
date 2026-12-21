//! The coding editors the card lists, read from the shared coding-editors.json, which is built into the app.

use serde::Deserialize;

// ---------- The list ----------

const BUILT_IN: &str = include_str!("../../../../coding-editors.json");

/// Where a sign's path starts. `Path` looks for a bare file name in each absolute PATH folder.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Root {
    Home,
    LocalAppData,
    AppData,
    ProgramFiles,
    Path,
}

/// One file or folder whose being there means the editor is installed, or was used before.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Sign {
    pub root: Root,
    pub path: String,
    /// The last part of `path` is the start of a folder name, like an extension folder with its version after it.
    #[serde(default)]
    pub prefix: bool,
    /// `path` is a folder, and any folder in it whose name ends in a version, like PyCharm2026.2, counts.
    #[serde(default)]
    pub ide_version: bool,
}

/// What Guard can do for an editor on Windows, or `Link` for an editor that has its own Clotr plugin.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum GuardKind {
    HooksAndMcp,
    McpOnly,
    Link,
}

#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Editor {
    /// Guard's own name for the tool, so it matches `clotr-guard status --json`.
    pub id: String,
    pub name: String,
    pub guard: GuardKind,
    pub installed: Vec<Sign>,
    pub used: Vec<Sign>,
    /// Signs that Clotr's own extension or plugin is already in this editor.
    #[serde(default)]
    pub clotr: Vec<Sign>,
}

#[derive(Deserialize)]
struct EditorFile {
    editors: Vec<Editor>,
}

/// Every editor in the built-in list, in the card's order.
pub fn built_in() -> Vec<Editor> {
    let file: EditorFile = serde_json::from_str(BUILT_IN).expect("the built-in coding-editors.json is valid");
    file.editors
}

/// The editor with this id, so a page can only ever name one from the list. Only the tests use it until
/// the switches come.
#[cfg(test)]
pub fn by_id(id: &str) -> Option<Editor> {
    built_in().into_iter().find(|editor| editor.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_has_the_seven_editors_and_two_links_in_order() {
        let ids: Vec<String> = built_in().into_iter().map(|editor| editor.id).collect();
        assert_eq!(
            ids,
            ["claude", "cursor", "windsurf", "gemini", "codex", "cline", "antigravity", "vscode", "jetbrains"]
        );
    }

    #[test]
    fn cline_is_mcp_only_antigravity_has_hooks_and_the_plugins_are_links() {
        let kind = |id: &str| by_id(id).unwrap().guard;
        assert_eq!(kind("cline"), GuardKind::McpOnly);
        assert_eq!(kind("antigravity"), GuardKind::HooksAndMcp);
        assert_eq!(kind("vscode"), GuardKind::Link);
        assert_eq!(kind("jetbrains"), GuardKind::Link);
        assert_eq!(kind("claude"), GuardKind::HooksAndMcp);
    }

    #[test]
    fn every_editor_has_a_sign_and_path_signs_are_bare_file_names() {
        for editor in built_in() {
            assert!(!editor.installed.is_empty() || !editor.used.is_empty(), "{} has no sign", editor.id);
            for sign in editor.installed.iter().chain(&editor.used).chain(&editor.clotr) {
                if sign.root == Root::Path {
                    assert!(!sign.path.contains(['\\', '/']), "{}: {}", editor.id, sign.path);
                }
                assert!(!sign.path.contains(".."), "{}: {}", editor.id, sign.path);
            }
        }
    }

    #[test]
    fn an_unknown_id_names_no_editor() {
        assert!(by_id("cmd").is_none());
        assert!(by_id("").is_none());
    }
}
