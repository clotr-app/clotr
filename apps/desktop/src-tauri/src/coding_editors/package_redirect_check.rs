//! After Guard sets up or removes, a check that its writes reached the real files. In a Store install,
//! Windows can send a write under AppData to the package's own folder, where the editor never looks. A
//! probe saw those copies under `%LOCALAPPDATA%\Packages\<family>\LocalCache\Roaming\`.
//!
//! Clotr only asks whether a copy is there and when it last changed. It never opens one.

use super::find_editors::Roots;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};
use windows::core::PWSTR;
use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;

// ---------- Where a private copy would be ----------

/// A file system's clock can run a little behind the one Clotr read, so a copy changed this close before
/// the run still counts.
const CLOCK_SLACK: Duration = Duration::from_secs(2);

/// `file` without `start`, comparing names the way Windows does, ignoring case.
fn under(file: &Path, start: &Path) -> Option<PathBuf> {
    if !start.is_absolute() {
        return None;
    }
    let mut parts = file.components();
    for wanted in start.components() {
        let part = parts.next()?;
        let same =
            part.as_os_str().to_string_lossy().to_lowercase() == wanted.as_os_str().to_string_lossy().to_lowercase();
        if !same {
            return None;
        }
    }
    let rest: PathBuf = parts.collect();
    let plain = rest.components().all(|part| matches!(part, Component::Normal(_)));
    plain.then_some(rest)
}

/// The package's private copy of `file`, or `None` for a file outside AppData, which is never redirected.
pub fn private_copy(file: &Path, roots: &Roots, family: &str) -> Option<PathBuf> {
    let cache = roots.local_app_data.join("Packages").join(family).join("LocalCache");
    if let Some(rest) = under(file, &roots.app_data) {
        return Some(cache.join("Roaming").join(rest));
    }
    if let Some(rest) = under(file, &roots.local_app_data) {
        return Some(cache.join("Local").join(rest));
    }
    None
}

// ---------- The check ----------

/// The files whose private copy changed during a run that started at `started`. Those writes went to the
/// package's folder, not to the file the editor reads. Empty outside a package.
pub fn redirected(files: &[PathBuf], roots: &Roots, family: Option<&str>, started: SystemTime) -> Vec<PathBuf> {
    let Some(family) = family else {
        return vec![];
    };
    let since = started.checked_sub(CLOCK_SLACK).unwrap_or(started);
    files
        .iter()
        .filter(|file| {
            let Some(copy) = private_copy(file, roots, family) else {
                return false;
            };
            let changed = std::fs::metadata(copy).and_then(|facts| facts.modified());
            changed.is_ok_and(|changed| changed >= since)
        })
        .cloned()
        .collect()
}

/// AppData settings paths Clotr knows about when Guard has no readable status answer.
pub fn known_files(tool: &str, roots: &Roots) -> Vec<PathBuf> {
    let home = &roots.home;
    let app_data = &roots.app_data;
    match tool {
        "claude" => vec![home.join(r".claude\settings.json"), home.join(".claude.json")],
        "cursor" => vec![home.join(r".cursor\hooks.json"), home.join(r".cursor\mcp.json")],
        "windsurf" => vec![
            home.join(r".codeium\windsurf\hooks.json"),
            home.join(r".codeium\windsurf\mcp_config.json"),
            app_data.join(r"devin\mcp_config.json"),
        ],
        "gemini" => vec![home.join(r".gemini\settings.json"), home.join(r".gemini\config\mcp_config.json")],
        "codex" => vec![home.join(r".codex\hooks.json"), home.join(r".codex\config.toml")],
        "cline" => vec![
            home.join(r"Documents\Cline\Hooks\UserPromptSubmit"),
            home.join(r"Documents\Cline\Hooks\PreToolUse"),
            home.join(r".cline\data\settings\cline_mcp_settings.json"),
            app_data.join(r"Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json"),
        ],
        "antigravity" => vec![home.join(r".gemini\config\mcp_config.json")],
        _ => vec![],
    }
}

/// The package family Clotr runs in, or `None` for the dev and try builds, which have none.
pub fn this_package_family() -> Option<String> {
    let mut name = [0u16; 256];
    let mut length = name.len() as u32;
    // SAFETY: `length` holds the buffer's size in UTF-16 units, as the function asks.
    let status = unsafe { GetCurrentPackageFamilyName(&mut length, Some(PWSTR(name.as_mut_ptr()))) };
    if status.0 != 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&name[..length.saturating_sub(1) as usize]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roots(top: &Path) -> Roots {
        Roots {
            home: top.join("home"),
            local_app_data: top.join("home").join("AppData").join("Local"),
            app_data: top.join("home").join("AppData").join("Roaming"),
            program_files: vec![],
            editor_path_folders: vec![],
            path_folders: vec![],
        }
    }

    const FAMILY: &str = "Clotr.Desktop_g1ceeh2rrvs8j";

    #[test]
    fn only_files_under_appdata_have_a_private_copy() {
        let top = std::env::temp_dir().join("clotr-redirect-paths");
        let roots = roots(&top);
        let cline = roots
            .app_data
            .join(r"Code\User\globalStorage\saoudrizwan.claude-dev\settings\x.json");
        let copy = private_copy(&cline, &roots, FAMILY).unwrap();
        let cache = roots.local_app_data.join("Packages").join(FAMILY).join("LocalCache");
        assert_eq!(
            copy,
            cache
                .join("Roaming")
                .join(r"Code\User\globalStorage\saoudrizwan.claude-dev\settings\x.json")
        );
        let local = roots.local_app_data.join(r"Programs\x.json");
        assert_eq!(
            private_copy(&local, &roots, FAMILY),
            Some(cache.join("Local").join(r"Programs\x.json"))
        );
        assert_eq!(
            private_copy(&roots.home.join(r".cursor\hooks.json"), &roots, FAMILY),
            None
        );
        assert_eq!(
            private_copy(&roots.app_data.join(r"..\escape.json"), &roots, FAMILY),
            None
        );
    }

    #[test]
    fn upper_and_lower_case_name_the_same_folder() {
        let roots = roots(Path::new(r"C:\Users\Someone"));
        let file = Path::new(r"c:\users\someone\home\appdata\roaming\Code\x.json");
        assert!(private_copy(file, &roots, FAMILY).is_some());
    }

    #[test]
    fn a_copy_written_during_the_run_is_reported_and_an_older_one_or_none_is_not() {
        let top = std::env::temp_dir().join(format!("clotr-redirect-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&top);
        let roots = roots(&top);
        let written = roots.app_data.join(r"Code\User\cline_mcp_settings.json");
        let untouched = roots.app_data.join(r"Code\User\other.json");
        let outside = roots.home.join(r".cursor\mcp.json");
        let files = [written.clone(), untouched.clone(), outside];

        // An older copy of `untouched` was left by an earlier run.
        let old_copy = private_copy(&untouched, &roots, FAMILY).unwrap();
        std::fs::create_dir_all(old_copy.parent().unwrap()).unwrap();
        std::fs::write(&old_copy, b"{}").unwrap();
        let an_hour_ago = SystemTime::now() - Duration::from_secs(3600);
        std::fs::File::options()
            .write(true)
            .open(&old_copy)
            .unwrap()
            .set_modified(an_hour_ago)
            .unwrap();

        let started = SystemTime::now();
        assert!(redirected(&files, &roots, Some(FAMILY), started).is_empty());
        let copy = private_copy(&written, &roots, FAMILY).unwrap();
        std::fs::write(&copy, b"{}").unwrap();
        assert_eq!(redirected(&files, &roots, Some(FAMILY), started), vec![written]);
        assert!(
            redirected(&files, &roots, None, started).is_empty(),
            "a dev build has no package to check"
        );
        let _ = std::fs::remove_dir_all(&top);
    }

    #[test]
    fn a_test_program_runs_outside_any_package() {
        assert_eq!(this_package_family(), None);
    }
}
