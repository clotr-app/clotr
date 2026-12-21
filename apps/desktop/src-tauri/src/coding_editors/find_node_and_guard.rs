//! Which `node.exe` and which installed Clotr Guard to run. Clotr uses the ones already on this PC, never
//! downloads, never uses npx and never runs a copy from a project's own folders.

use serde::Deserialize;
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};
use windows::core::PCWSTR;
use windows::Win32::Storage::FileSystem::GetDriveTypeW;

const DRIVE_REMOTE: u32 = 4;

// ---------- Versions ----------

/// The first Guard with `status --json` and the remove fix. An older one gets the card's "too old" line.
pub const MIN_GUARD: (u32, u32, u32) = (0, 1, 6);

/// Guard's own `engines` field asks for Node 20 or newer.
pub const MIN_NODE_MAJOR: u32 = 20;

/// "0.1.5", "v24.15.0" or "1.2.3-beta" as three numbers. Anything else is `None`.
pub fn version_numbers(text: &str) -> Option<(u32, u32, u32)> {
    let text = text.trim().trim_start_matches('v');
    let core = text.split(['-', '+']).next()?;
    let mut parts = core.split('.').map(|part| part.parse::<u32>().ok());
    let numbers = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(numbers)
}

// ---------- PATH ----------

/// PATH's folders that Clotr may look in, in order. A folder that isn't absolute would depend on where Clotr
/// runs, and npm, npx and Yarn put a package's own bin folder on PATH only while a script runs, so neither
/// counts.
pub fn absolute_path_folders(raw: &OsStr) -> Vec<PathBuf> {
    let profile = user_profile();
    absolute_path_folders_for_profile(raw, profile.as_deref())
}

/// PATH folders the editor finder may inspect. Project markers apply only to Node and Guard.
pub fn absolute_editor_path_folders(raw: &OsStr) -> Vec<PathBuf> {
    absolute_path_folders_with(raw, is_network_folder, |folder| {
        let real = std::fs::canonicalize(folder).ok()?;
        (!is_package_bin_folder(&real) && !is_npx_cache(&real)).then(|| folder.to_path_buf())
    })
}

fn absolute_path_folders_for_profile(raw: &OsStr, profile: Option<&Path>) -> Vec<PathBuf> {
    absolute_path_folders_with(raw, is_network_folder, |folder| {
        real_folder_allowed(folder, profile).then(|| folder.to_path_buf())
    })
}

fn absolute_path_folders_with(
    raw: &OsStr,
    is_network: impl Fn(&Path) -> bool,
    resolve: impl Fn(&Path) -> Option<PathBuf>,
) -> Vec<PathBuf> {
    std::env::split_paths(raw)
        .filter(|folder| folder.is_absolute())
        .filter(|folder| !is_network(folder))
        .filter(|folder| !is_package_bin_folder(folder))
        .filter_map(|folder| resolve(&folder))
        .collect()
}

fn is_network_folder(folder: &Path) -> bool {
    if matches!(
        folder.components().next(),
        Some(Component::Prefix(prefix))
            if matches!(prefix.kind(), std::path::Prefix::UNC(..) | std::path::Prefix::VerbatimUNC(..))
    ) {
        return true;
    }
    let Some(Component::Prefix(prefix)) = folder.components().next() else {
        return false;
    };
    let std::path::Prefix::Disk(drive) = prefix.kind() else {
        return false;
    };
    let root = [drive as u16, b':' as u16, b'\\' as u16, 0];
    // SAFETY: `root` is a null-terminated drive root.
    unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) == DRIVE_REMOTE }
}

/// A junction, a `..` or a trailing dot can reach a bin folder or npx's cache under another name, so the
/// folder is checked again where it really leads, as Guard's own PATH check does. A folder whose real path
/// can't be read is left out.
fn real_folder_allowed(folder: &Path, profile: Option<&Path>) -> bool {
    if has_project_root_ancestor(folder, profile) {
        return false;
    }
    let Ok(real) = std::fs::canonicalize(folder) else {
        return false;
    };
    !is_package_bin_folder(&real) && !is_npx_cache(&real) && !has_project_root_ancestor(&real, profile)
}

fn user_profile() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .filter(|profile| profile.is_absolute())
}

fn has_project_root_ancestor(folder: &Path, profile: Option<&Path>) -> bool {
    let mut profile_paths = Vec::new();
    if let Some(profile) = profile.filter(|profile| profile.is_absolute()) {
        profile_paths.push(profile.to_path_buf());
        if let Ok(real_profile) = std::fs::canonicalize(profile) {
            profile_paths.push(real_profile);
        }
    }

    folder.ancestors().any(|ancestor| {
        !profile_paths
            .iter()
            .any(|profile_path| path_is_at_or_below(profile_path, ancestor))
            && (ancestor.join(".git").exists() || ancestor.join("package.json").is_file())
    })
}

fn path_is_at_or_below(path: &Path, ancestor: &Path) -> bool {
    let path = comparable_windows_path(path);
    let ancestor = comparable_windows_path(ancestor);
    path == ancestor
        || path
            .strip_prefix(&ancestor)
            .is_some_and(|remainder| ancestor.ends_with('\\') || remainder.starts_with('\\'))
}

fn comparable_windows_path(path: &Path) -> String {
    let mut path = path.to_string_lossy().replace('/', "\\").to_lowercase();
    if let Some(rest) = path.strip_prefix(r"\\?\unc\") {
        path = format!(r"\\{rest}");
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        path = rest.to_string();
    }
    while path.len() > 3 && path.ends_with('\\') {
        path.pop();
    }
    path
}

/// A `node_modules\.bin` folder, or Yarn's temporary `xfs-<hex>` one.
fn is_package_bin_folder(folder: &Path) -> bool {
    let parts: Vec<String> = folder
        .components()
        .filter_map(|part| match part {
            Component::Normal(name) => Some(name.to_string_lossy().to_lowercase()),
            _ => None,
        })
        .collect();
    let Some(last) = parts.last() else {
        return false;
    };
    if is_yarn_temp_bin(last) {
        return true;
    }
    let before_last = parts.len().checked_sub(2).map(|index| parts[index].as_str());
    last == ".bin" && before_last == Some("node_modules")
}

fn is_yarn_temp_bin(name: &str) -> bool {
    let Some(hex) = name.strip_prefix("xfs-") else {
        return false;
    };
    hex.len() >= 8 && hex.chars().all(|c| c.is_ascii_hexdigit())
}

/// A path with a `_npx` part sits in npx's cache, which npx fills and empties by itself.
pub fn is_npx_cache(path: &Path) -> bool {
    path.components()
        .any(|part| matches!(part, Component::Normal(name) if name.to_string_lossy().eq_ignore_ascii_case("_npx")))
}

// ---------- Node ----------

/// The first `node.exe` in PATH's allowed folders, the same one a terminal would start.
pub fn find_node(path_folders: &[PathBuf]) -> Option<PathBuf> {
    find_node_with_profile(path_folders, user_profile().as_deref())
}

fn find_node_with_profile(path_folders: &[PathBuf], profile: Option<&Path>) -> Option<PathBuf> {
    path_folders
        .iter()
        .filter(|folder| real_folder_allowed(folder, profile))
        .map(|folder| folder.join("node.exe"))
        .find(|node| node.is_file() && real_node_allowed(node, profile))
}

/// The node.exe itself can be a link too, so its real folder gets the same check.
fn real_node_allowed(node: &Path, profile: Option<&Path>) -> bool {
    if is_npx_cache(node) {
        return false;
    }
    let Ok(real) = std::fs::canonicalize(node) else {
        return false;
    };
    let Some(real_folder) = real.parent() else {
        return false;
    };
    !is_package_bin_folder(real_folder)
        && !is_npx_cache(real_folder)
        && !has_project_root_ancestor(real_folder, profile)
}

// ---------- Guard ----------

/// The installed Guard Clotr runs: its script and the version its package.json gives.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Guard {
    pub script: PathBuf,
    pub version: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GuardSearch {
    Found(Guard),
    TooOld(String),
    Missing,
}

/// A package.json is a few kilobytes. Anything far bigger isn't Guard's.
const PACKAGE_FILE_LIMIT: u64 = 256 * 1024;

#[derive(Deserialize)]
struct PackageFile {
    name: Option<String>,
    version: Option<String>,
}

/// Where npm puts global packages, in the design's order: beside the chosen node, beside a `clotr-guard.cmd`
/// on PATH (only its folder is used, the `.cmd` itself never runs), then `%APPDATA%\npm`.
fn package_folders(node: &Path, path_folders: &[PathBuf], app_data: &Path) -> Vec<PathBuf> {
    let mut prefixes: Vec<PathBuf> = Vec::new();
    if let Some(node_folder) = node.parent() {
        prefixes.push(node_folder.to_path_buf());
    }
    for folder in path_folders {
        if folder.join("clotr-guard.cmd").is_file() {
            prefixes.push(folder.clone());
        }
    }
    if app_data.is_absolute() {
        prefixes.push(app_data.join("npm"));
    }
    prefixes.into_iter().map(|prefix| prefix.join("node_modules").join("clotr-guard")).collect()
}

fn read_package(folder: &Path) -> Option<PackageFile> {
    let file = folder.join("package.json");
    let size = std::fs::metadata(&file).ok()?.len();
    if size > PACKAGE_FILE_LIMIT {
        return None;
    }
    serde_json::from_str(&std::fs::read_to_string(&file).ok()?).ok()
}

/// The first real Guard package. A folder under npx's cache, or one whose package isn't named clotr-guard,
/// is passed over.
pub fn find_guard(node: &Path, path_folders: &[PathBuf], app_data: &Path) -> GuardSearch {
    find_guard_with_profile(node, path_folders, app_data, user_profile().as_deref())
}

fn find_guard_with_profile(
    node: &Path,
    path_folders: &[PathBuf],
    app_data: &Path,
    profile: Option<&Path>,
) -> GuardSearch {
    for folder in package_folders(node, path_folders, app_data) {
        let Some(prefix) = folder.parent().and_then(Path::parent) else {
            continue;
        };
        if has_project_root_ancestor(prefix, profile) {
            continue;
        }
        // npm link makes this folder a junction, so the check looks at where it really leads too.
        let real = std::fs::canonicalize(&folder).unwrap_or_else(|_| folder.clone());
        let Some(real_prefix) = real.parent().and_then(Path::parent) else {
            continue;
        };
        if has_project_root_ancestor(real_prefix, profile) {
            continue;
        }
        if is_npx_cache(&folder) || is_npx_cache(&real) {
            continue;
        }
        let Some(package) = read_package(&folder) else {
            continue;
        };
        if package.name.as_deref() != Some("clotr-guard") {
            continue;
        }
        let script = folder.join("bin").join("clotr-guard.js");
        if !script.is_file() {
            continue;
        }
        let version = package.version.unwrap_or_default();
        let new_enough = version_numbers(&version).is_some_and(|numbers| numbers >= MIN_GUARD);
        if !new_enough {
            return GuardSearch::TooOld(version);
        }
        return GuardSearch::Found(Guard { script, version });
    }
    GuardSearch::Missing
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fake_folder(name: &str) -> PathBuf {
        let top = std::env::temp_dir().join(format!("clotr-node-guard-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&top);
        fs::create_dir_all(&top).unwrap();
        top
    }

    fn put(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn put_guard(prefix: &Path, name: &str, version: &str) {
        let package = prefix.join("node_modules").join("clotr-guard");
        put(&package.join("package.json"), &format!("{{\"name\":\"{name}\",\"version\":\"{version}\"}}"));
        put(&package.join("bin").join("clotr-guard.js"), "// made up\n");
    }

    // ---------- PATH ----------

    #[test]
    fn relative_and_package_bin_folders_are_left_out_of_path() {
        // The folders are real, since a folder whose real path can't be read is left out too.
        let top = fake_folder("path-folders");
        let nodejs = top.join("nodejs");
        let package_bin = top.join("work").join("app").join("node_modules").join(".bin");
        let yarn_bin = top.join("Temp").join("xfs-1a2b3c4d");
        let npm = top.join("Roaming").join("npm");
        for folder in [&nodejs, &package_bin, &yarn_bin, &npm] {
            fs::create_dir_all(folder).unwrap();
        }
        let missing = top.join("missing");
        let raw = std::env::join_paths([
            nodejs.as_os_str(),
            OsStr::new("npm"),
            OsStr::new(r".\tools"),
            package_bin.as_os_str(),
            yarn_bin.as_os_str(),
            missing.as_os_str(),
            npm.as_os_str(),
        ])
        .unwrap();
        let kept = absolute_path_folders(&raw);
        let _ = fs::remove_dir_all(&top);
        assert_eq!(kept, vec![nodejs, npm]);
    }

    #[test]
    fn network_path_folders_are_dropped_before_they_are_resolved() {
        let raw = std::env::join_paths([OsStr::new(r"\\server\share\bin"), OsStr::new(r"Z:\mapped\bin")]).unwrap();
        let checked = std::cell::Cell::new(0);
        let touched = std::cell::Cell::new(0);
        let folders = absolute_path_folders_with(
            &raw,
            |folder| {
                checked.set(checked.get() + 1);
                let path = folder.to_string_lossy();
                path.starts_with(r"\\server\share") || path.starts_with(r"Z:\mapped")
            },
            |folder| {
                touched.set(touched.get() + 1);
                Some(folder.to_path_buf())
            },
        );
        assert!(folders.is_empty());
        assert_eq!(checked.get(), 2);
        assert_eq!(touched.get(), 0, "the folder resolver stands in for a file-system call");
    }

    #[test]
    fn a_bin_folder_not_inside_node_modules_still_counts() {
        let top = fake_folder("plain-bin");
        let tools_bin = top.join("tools").join(".bin");
        let package_bin = top.join("Node_Modules").join(".BIN");
        fs::create_dir_all(&tools_bin).unwrap();
        fs::create_dir_all(&package_bin).unwrap();
        let raw = std::env::join_paths([&tools_bin, &package_bin]).unwrap();
        let kept = absolute_path_folders(&raw);
        let _ = fs::remove_dir_all(&top);
        assert_eq!(kept, vec![tools_bin]);
    }

    #[test]
    fn the_first_node_on_path_wins_and_bin_folders_are_never_used() {
        let top = fake_folder("node-order");
        let project_bin = top.join("project").join("node_modules").join(".bin");
        let nodejs = top.join("nodejs");
        put(&project_bin.join("node.exe"), "made up");
        put(&nodejs.join("node.exe"), "made up");
        let raw = std::env::join_paths([&project_bin, &nodejs]).unwrap();
        assert_eq!(find_node(&absolute_path_folders(&raw)), Some(nodejs.join("node.exe")));
        assert_eq!(find_node(&[]), None);
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn project_markers_refuse_node_and_guard_but_keep_global_installs() {
        for marker in [".git", "package.json"] {
            let top = fake_folder(&format!("project-marker-{marker}"));
            let project = top.join("workspace");
            if marker == ".git" {
                fs::create_dir_all(project.join(marker)).unwrap();
            } else {
                put(&project.join(marker), "{}");
            }
            let project_bin = project.join("tools");
            put(&project_bin.join("node.exe"), "made up");
            put(&project_bin.join("clotr-guard.cmd"), "made up");
            put_guard(&project_bin, "clotr-guard", "0.1.9");

            let global_node_folder = top.join("Program Files").join("nodejs");
            put(&global_node_folder.join("node.exe"), "made up");
            let app_data = top.join("AppData").join("Roaming");
            put_guard(&app_data.join("npm"), "clotr-guard", "0.1.8");

            let path = vec![project_bin, global_node_folder.clone()];
            let node = find_node(&path).unwrap();
            assert_eq!(node, global_node_folder.join("node.exe"), "{marker}");
            let guard = find_guard(&node, &path, &app_data);
            assert!(matches!(&guard, GuardSearch::Found(found)
                if found.script == app_data.join("npm/node_modules/clotr-guard/bin/clotr-guard.js")), "{marker}: {guard:?}");
            let _ = fs::remove_dir_all(&top);
        }
    }

    #[test]
    fn project_markers_below_the_profile_refuse_node_and_guard_in_app_and_tools() {
        for marker in [".git", "package.json"] {
            let top = fake_folder(&format!("profile-project-marker-{marker}"));
            let profile = top.join("profile");
            let app = profile.join("code").join("app");
            if marker == ".git" {
                fs::create_dir_all(app.join(marker)).unwrap();
            } else {
                put(&app.join(marker), "{}");
            }

            for project_folder in [&app, &app.join("tools")] {
                put(&project_folder.join("node.exe"), "made up");
                put(&project_folder.join("clotr-guard.cmd"), "made up");
                put_guard(project_folder, "clotr-guard", "0.1.9");
                let node = project_folder.join("node.exe");
                assert_eq!(
                    find_node_with_profile(std::slice::from_ref(project_folder), Some(&profile)),
                    None,
                    "{marker}: {}",
                    project_folder.display()
                );
                assert_eq!(
                    find_guard_with_profile(
                        &node,
                        std::slice::from_ref(project_folder),
                        &top.join("AppData").join("Roaming"),
                        Some(&profile)
                    ),
                    GuardSearch::Missing,
                    "{marker}: {}",
                    project_folder.display()
                );
            }
            let _ = fs::remove_dir_all(&top);
        }
    }

    #[test]
    fn markers_at_or_above_the_profile_do_not_hide_global_node_or_guard() {
        for marker in [".git", "package.json"] {
            let top = fake_folder(&format!("profile-root-marker-{marker}"));
            let profile = top.join("profile");
            if marker == ".git" {
                fs::create_dir_all(profile.join(marker)).unwrap();
            } else {
                put(&profile.join(marker), "{}");
            }

            let node_folder = profile.join("nodejs");
            put(&node_folder.join("node.exe"), "made up");
            let app_data = profile.join("AppData").join("Roaming");
            put_guard(&app_data.join("npm"), "clotr-guard", "0.1.8");
            let node = find_node_with_profile(std::slice::from_ref(&node_folder), Some(&profile)).unwrap();
            assert_eq!(node, node_folder.join("node.exe"), "{marker}");
            assert_eq!(
                find_guard_with_profile(&node, std::slice::from_ref(&node_folder), &app_data, Some(&profile)),
                GuardSearch::Found(Guard {
                    script: app_data.join("npm/node_modules/clotr-guard/bin/clotr-guard.js"),
                    version: "0.1.8".into()
                }),
                "{marker}"
            );

            let _ = fs::remove_dir_all(&top);
        }
    }

    #[test]
    fn a_missing_or_relative_profile_does_not_stop_the_marker_walk() {
        let top = fake_folder("profile-not-absolute");
        put(&top.join("package.json"), "{}");
        let node_folder = top.join("nodejs");
        put(&node_folder.join("node.exe"), "made up");
        assert!(has_project_root_ancestor(&node_folder, None));
        assert!(has_project_root_ancestor(&node_folder, Some(Path::new("profile"))));
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn a_relative_path_entry_never_finds_node() {
        // Even when the folder exists below where the test runs, a relative entry is dropped before the search.
        let raw = std::ffi::OsString::from(r"nodejs;.\nodejs");
        assert!(absolute_path_folders(&raw).is_empty());
    }

    // ---------- Guard ----------

    #[test]
    fn guard_beside_node_comes_first_then_a_cmd_folder_then_appdata_npm() {
        let top = fake_folder("guard-order");
        let nodejs = top.join("nodejs");
        let shim_folder = top.join("shims");
        let app_data = top.join("Roaming");
        put(&nodejs.join("node.exe"), "made up");
        put(&shim_folder.join("clotr-guard.cmd"), "made up");
        put_guard(&app_data.join("npm"), "clotr-guard", "0.1.8");
        let node = nodejs.join("node.exe");
        let folders = vec![nodejs.clone(), shim_folder.clone()];
        let from_appdata = app_data.join("npm").join("node_modules").join("clotr-guard");
        assert_eq!(
            find_guard(&node, &folders, &app_data),
            GuardSearch::Found(Guard {
                script: from_appdata.join("bin").join("clotr-guard.js"),
                version: "0.1.8".into()
            })
        );
        put_guard(&shim_folder, "clotr-guard", "0.1.7");
        let found = find_guard(&node, &folders, &app_data);
        assert!(matches!(&found, GuardSearch::Found(guard) if guard.version == "0.1.7"), "{found:?}");
        put_guard(&nodejs, "clotr-guard", "0.1.6");
        let found = find_guard(&node, &folders, &app_data);
        assert!(matches!(&found, GuardSearch::Found(guard) if guard.version == "0.1.6"), "{found:?}");
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn a_cmd_shim_with_no_package_beside_it_is_never_run() {
        let top = fake_folder("shim-only");
        let shim_folder = top.join("shims");
        put(&shim_folder.join("clotr-guard.cmd"), "made up");
        let node = top.join("nodejs").join("node.exe");
        assert_eq!(find_guard(&node, &[shim_folder], &top.join("Roaming")), GuardSearch::Missing);
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn a_package_under_npx_cache_is_refused() {
        let top = fake_folder("npx");
        let npx_prefix = top.join("npm-cache").join("_npx").join("1a2b3c");
        put(&npx_prefix.join("clotr-guard.cmd"), "made up");
        put_guard(&npx_prefix, "clotr-guard", "0.1.9");
        let node = top.join("nodejs").join("node.exe");
        assert_eq!(find_guard(&node, &[npx_prefix], &top.join("Roaming")), GuardSearch::Missing);
        assert!(is_npx_cache(Path::new(r"C:\Users\a\AppData\Local\npm-cache\_NPX\x\node_modules")));
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn a_package_with_another_name_is_passed_over() {
        let top = fake_folder("other-name");
        let app_data = top.join("Roaming");
        put_guard(&app_data.join("npm"), "not-clotr-guard", "9.9.9");
        let node = top.join("nodejs").join("node.exe");
        assert_eq!(find_guard(&node, &[], &app_data), GuardSearch::Missing);
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn an_old_guard_is_too_old_and_says_its_version() {
        let top = fake_folder("old-guard");
        let app_data = top.join("Roaming");
        put_guard(&app_data.join("npm"), "clotr-guard", "0.1.3");
        let node = top.join("nodejs").join("node.exe");
        assert_eq!(find_guard(&node, &[], &app_data), GuardSearch::TooOld("0.1.3".into()));
        // 0.1.5 has `status --json` but not the remove fix, so it is too old as well.
        put_guard(&app_data.join("npm"), "clotr-guard", "0.1.5");
        assert_eq!(find_guard(&node, &[], &app_data), GuardSearch::TooOld("0.1.5".into()));
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn versions_read_as_numbers() {
        assert_eq!(version_numbers("0.1.5"), Some((0, 1, 5)));
        assert_eq!(version_numbers("v24.15.0\r\n"), Some((24, 15, 0)));
        assert_eq!(version_numbers("1.2.3-beta.1"), Some((1, 2, 3)));
        assert_eq!(version_numbers("1.2"), None);
        assert_eq!(version_numbers("1.2.3.4"), None);
        assert_eq!(version_numbers(""), None);
        assert!(version_numbers("0.1.10").unwrap() > MIN_GUARD);
    }
}

#[cfg(test)]
#[path = "find_node_junction_tests.rs"]
mod junction_tests;
