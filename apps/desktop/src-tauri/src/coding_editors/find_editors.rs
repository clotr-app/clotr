//! Which coding editors are on this PC. Clotr only asks whether named files and folders exist. It opens no
//! editor file, runs nothing and never looks in another Windows user's folder.

use super::editor_list::{Editor, Root, Sign};
use super::find_node_and_guard::{absolute_editor_path_folders, absolute_path_folders};
use serde::Serialize;
use std::path::{Path, PathBuf};

// ---------- Where to look ----------

/// The folders a sign's path starts from. Tests pass a made-up home instead of the real one.
#[derive(Clone, Debug, Default)]
pub struct Roots {
    pub home: PathBuf,
    pub local_app_data: PathBuf,
    pub app_data: PathBuf,
    pub program_files: Vec<PathBuf>,
    /// PATH folders for editor signs. Project markers do not hide editor commands.
    pub editor_path_folders: Vec<PathBuf>,
    /// PATH folders that may contain Node or Guard.
    pub path_folders: Vec<PathBuf>,
}

impl Roots {
    /// This user's own folders, from the environment Clotr started with.
    pub fn of_this_user() -> Roots {
        let folder = |name: &str| std::env::var_os(name).map(PathBuf::from).unwrap_or_default();
        let program_files = ["ProgramFiles", "ProgramFiles(x86)"]
            .into_iter()
            .filter_map(|name| std::env::var_os(name).map(PathBuf::from))
            .collect();
        let raw_path = std::env::var_os("PATH").unwrap_or_default();
        Roots {
            home: folder("USERPROFILE"),
            local_app_data: folder("LOCALAPPDATA"),
            app_data: folder("APPDATA"),
            program_files,
            editor_path_folders: absolute_editor_path_folders(&raw_path),
            path_folders: absolute_path_folders(&raw_path),
        }
    }

    fn starts(&self, root: Root) -> Vec<&Path> {
        // An empty folder name would make a sign relative to wherever Clotr runs, so it's skipped.
        let starts: Vec<&Path> = match root {
            Root::Home => vec![&self.home],
            Root::LocalAppData => vec![&self.local_app_data],
            Root::AppData => vec![&self.app_data],
            Root::ProgramFiles => self.program_files.iter().map(PathBuf::as_path).collect(),
            Root::Path => self.editor_path_folders.iter().map(PathBuf::as_path).collect(),
        };
        starts.into_iter().filter(|start| start.is_absolute()).collect()
    }
}

// ---------- One sign ----------

fn sign_is_there(sign: &Sign, roots: &Roots) -> bool {
    roots.starts(sign.root).into_iter().any(|start| {
        let full = start.join(&sign.path);
        if sign.prefix {
            return folder_starting_with(&full);
        }
        if sign.ide_version {
            return folder_ending_in_version(&full);
        }
        full.exists()
    })
}

/// A folder beside `full` whose name starts with `full`'s last part.
fn folder_starting_with(full: &Path) -> bool {
    let (Some(parent), Some(start)) = (full.parent(), full.file_name()) else {
        return false;
    };
    let start = start.to_string_lossy().to_lowercase();
    folder_names(parent).any(|name| name.to_lowercase().starts_with(&start))
}

/// A folder in `parent` named like an IDE's settings folder, such as PyCharm2026.2 or IntelliJIdea2025.3.
fn folder_ending_in_version(parent: &Path) -> bool {
    folder_names(parent).any(|name| ends_in_version(&name))
}

fn ends_in_version(name: &str) -> bool {
    let Some((before_dot, minor)) = name.rsplit_once('.') else {
        return false;
    };
    let year: String = before_dot.chars().rev().take_while(char::is_ascii_digit).collect();
    let has_product = before_dot.len() > year.len();
    has_product && year.len() == 4 && !minor.is_empty() && minor.chars().all(|c| c.is_ascii_digit())
}

fn folder_names(parent: &Path) -> impl Iterator<Item = String> {
    std::fs::read_dir(parent)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
}

// ---------- One editor ----------

/// What the card's small line says about how an editor was found.
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub installed: bool,
    pub used: bool,
    /// Clotr's own extension or plugin is already in it (the link rows only).
    pub clotr: bool,
}

impl Found {
    pub fn any(self) -> bool {
        self.installed || self.used
    }
}

pub fn find(editor: &Editor, roots: &Roots) -> Found {
    let any_there = |signs: &[Sign]| signs.iter().any(|sign| sign_is_there(sign, roots));
    Found { installed: any_there(&editor.installed), used: any_there(&editor.used), clotr: any_there(&editor.clotr) }
}

#[cfg(test)]
mod tests {
    use super::super::editor_list::{built_in, by_id};
    use super::*;
    use std::fs;

    // ---------- Made-up homes ----------

    struct FakePc {
        top: PathBuf,
        roots: Roots,
    }

    impl FakePc {
        fn new(name: &str) -> FakePc {
            let top = std::env::temp_dir().join(format!("clotr-editors-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&top);
            let roots = Roots {
                home: top.join("home"),
                local_app_data: top.join("home").join("AppData").join("Local"),
                app_data: top.join("home").join("AppData").join("Roaming"),
                program_files: vec![top.join("Program Files")],
                editor_path_folders: vec![top.join("npm")],
                path_folders: vec![top.join("npm")],
            };
            for folder in [&roots.home, &roots.local_app_data, &roots.app_data, &roots.program_files[0]] {
                fs::create_dir_all(folder).unwrap();
            }
            fs::create_dir_all(&roots.editor_path_folders[0]).unwrap();
            FakePc { top, roots }
        }

        /// Makes the file or folder a sign names. A name ending in a slash is a folder.
        fn make(&self, root: Root, path: &str) {
            let start = match root {
                Root::Home => &self.roots.home,
                Root::LocalAppData => &self.roots.local_app_data,
                Root::AppData => &self.roots.app_data,
                Root::ProgramFiles => &self.roots.program_files[0],
                Root::Path => &self.roots.editor_path_folders[0],
            };
            let full = start.join(path.trim_end_matches('/'));
            if path.ends_with('/') {
                fs::create_dir_all(&full).unwrap();
            } else {
                fs::create_dir_all(full.parent().unwrap()).unwrap();
                fs::write(&full, b"made up").unwrap();
            }
        }
    }

    impl Drop for FakePc {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.top);
        }
    }

    fn found(pc: &FakePc, id: &str) -> Found {
        find(&by_id(id).unwrap(), &pc.roots)
    }

    // ---------- Every row of question 1's table ----------

    #[test]
    fn an_empty_pc_has_no_editor() {
        let pc = FakePc::new("empty");
        for editor in built_in() {
            assert_eq!(find(&editor, &pc.roots), Found::default(), "{}", editor.id);
        }
    }

    #[test]
    fn each_install_sign_finds_its_editor_and_only_that_one() {
        let cases: &[(&str, Root, &str)] = &[
            ("claude", Root::Path, "claude.exe"),
            ("claude", Root::Path, "claude.cmd"),
            ("claude", Root::Home, ".local\\bin\\claude.exe"),
            ("cursor", Root::LocalAppData, "Programs\\cursor\\Cursor.exe"),
            ("cursor", Root::ProgramFiles, "cursor\\Cursor.exe"),
            ("windsurf", Root::LocalAppData, "Programs\\Windsurf\\Windsurf.exe"),
            ("windsurf", Root::ProgramFiles, "Windsurf\\Windsurf.exe"),
            ("gemini", Root::Path, "gemini.cmd"),
            ("codex", Root::Path, "codex.cmd"),
            ("codex", Root::Path, "codex.exe"),
            ("cline", Root::Home, ".vscode\\extensions\\saoudrizwan.claude-dev-4.1.28/"),
            ("cline", Root::Path, "cline.cmd"),
            ("antigravity", Root::LocalAppData, "Programs\\Antigravity\\Antigravity.exe"),
            ("vscode", Root::LocalAppData, "Programs\\Microsoft VS Code\\Code.exe"),
            ("vscode", Root::ProgramFiles, "Microsoft VS Code\\Code.exe"),
            ("jetbrains", Root::AppData, "JetBrains\\PyCharm2026.2/"),
        ];
        for (index, (id, root, path)) in cases.iter().enumerate() {
            let pc = FakePc::new(&format!("installed-{index}"));
            pc.make(*root, path);
            for editor in built_in() {
                let expect = editor.id == *id;
                assert_eq!(find(&editor, &pc.roots).installed, expect, "{path} for {}", editor.id);
                assert!(!find(&editor, &pc.roots).used, "{path} counted as used for {}", editor.id);
            }
        }
    }

    #[test]
    fn each_used_before_sign_finds_its_editor_and_only_that_one() {
        let cases: &[(&str, &str)] = &[
            ("claude", ".claude/"),
            ("cursor", ".cursor/"),
            ("windsurf", ".codeium\\windsurf/"),
            ("gemini", ".gemini\\settings.json"),
            ("codex", ".codex/"),
            ("cline", ".cline/"),
            ("antigravity", ".gemini\\config\\mcp_config.json"),
            ("antigravity", ".gemini\\antigravity/"),
        ];
        for (index, (id, path)) in cases.iter().enumerate() {
            let pc = FakePc::new(&format!("used-{index}"));
            pc.make(Root::Home, path);
            for editor in built_in() {
                let expect = editor.id == *id;
                assert_eq!(find(&editor, &pc.roots).used, expect, "{path} for {}", editor.id);
                assert!(!find(&editor, &pc.roots).installed, "{path} counted as installed for {}", editor.id);
            }
        }
    }

    #[test]
    fn windsurfs_devin_mcp_file_counts_as_used() {
        let pc = FakePc::new("devin");
        pc.make(Root::AppData, "devin\\mcp_config.json");
        assert!(found(&pc, "windsurf").used);
    }

    #[test]
    fn the_shared_gemini_folder_alone_proves_neither_gemini_nor_antigravity() {
        let pc = FakePc::new("gemini-folder");
        pc.make(Root::Home, ".gemini/");
        assert!(!found(&pc, "gemini").any());
        assert!(!found(&pc, "antigravity").any());
    }

    #[test]
    fn jetbrains_folders_that_arent_ides_dont_count() {
        let pc = FakePc::new("jetbrains-other");
        for name in ["consentOptions/", "crl/", "acp-agents/", "PermanentDeviceId"] {
            pc.make(Root::AppData, &format!("JetBrains\\{name}"));
        }
        assert!(!found(&pc, "jetbrains").installed);
        pc.make(Root::AppData, "JetBrains\\IntelliJIdea2025.3/");
        assert!(found(&pc, "jetbrains").installed);
    }

    #[test]
    fn the_clotr_extension_in_vs_code_is_seen() {
        let pc = FakePc::new("vscode-clotr");
        pc.make(Root::LocalAppData, "Programs\\Microsoft VS Code\\Code.exe");
        assert!(!found(&pc, "vscode").clotr);
        pc.make(Root::Home, ".vscode\\extensions\\clotr-app.clotr-0.2.2/");
        assert_eq!(found(&pc, "vscode"), Found { installed: true, used: false, clotr: true });
    }

    #[test]
    fn a_file_named_like_the_cline_extension_isnt_its_folder() {
        let pc = FakePc::new("cline-file");
        pc.make(Root::Home, ".vscode\\extensions\\saoudrizwan.claude-dev-4.1.28");
        assert!(!found(&pc, "cline").installed);
    }

    // ---------- PATH ----------

    #[test]
    fn a_relative_path_folder_is_never_searched() {
        let pc = FakePc::new("relative");
        let mut roots = pc.roots.clone();
        roots.editor_path_folders = vec![PathBuf::from("npm")];
        pc.make(Root::Path, "codex.cmd");
        assert!(found(&pc, "codex").installed);
        // The same folder named without its drive would depend on where Clotr runs, so it's ignored.
        assert!(!find(&by_id("codex").unwrap(), &roots).installed);
    }

    #[test]
    fn an_editor_in_a_path_folder_below_a_project_marker_is_still_found() {
        let pc = FakePc::new("path-project-marker");
        fs::write(pc.roots.home.join("package.json"), b"{}").unwrap();
        let editor_bin = pc.roots.home.join("npm");
        fs::create_dir_all(&editor_bin).unwrap();
        fs::write(editor_bin.join("claude.cmd"), b"made up").unwrap();
        let raw = std::env::join_paths([&editor_bin]).unwrap();
        let mut roots = pc.roots.clone();
        roots.editor_path_folders = super::super::find_node_and_guard::absolute_editor_path_folders(&raw);
        assert!(find(&by_id("claude").unwrap(), &roots).installed);
    }

    #[test]
    fn an_empty_root_finds_nothing() {
        let pc = FakePc::new("no-home");
        pc.make(Root::Home, ".claude/");
        let mut roots = pc.roots.clone();
        roots.home = PathBuf::new();
        assert!(!find(&by_id("claude").unwrap(), &roots).used);
    }

    #[test]
    fn version_folder_names() {
        assert!(ends_in_version("PyCharm2026.2"));
        assert!(ends_in_version("IntelliJIdea2025.3"));
        assert!(!ends_in_version("2026.2"));
        assert!(!ends_in_version("consentOptions"));
        assert!(!ends_in_version("PyCharm2026."));
        assert!(!ends_in_version("Toolbox26.2"));
    }
}
