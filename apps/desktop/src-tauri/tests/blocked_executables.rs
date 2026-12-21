//! A regression guard for the Store certification kit's "blocked executables" check. The kit fails a package
//! whose binary starts, or names as something to start, a program from its own list (cmd.exe, powershell.exe,
//! reg.exe, wscript.exe and the rest). That's why "open the folder" goes through the shell's
//! `SHOpenFolderAndSelectItems`. The next time someone reaches for `std::process::Command` to open or run
//! something, this scan catches the blocked name before a build reaches the kit.
//!
//! It scans every file whole, test fixtures included, rather than guessing where a `#[cfg(test)]` block starts
//! or ends. The known, reviewed exceptions are test fixtures that shell out to `cmd /C mklink` or PowerShell's
//! `New-Item -ItemType Junction` to build a junction on disk. They're named below rather than skipped by pattern, since none of that test-only code
//! ships in the built app the kit certifies.

use std::path::{Path, PathBuf};

/// The base names (no path, no extension) the app's blocked list and the report names.
const BLOCKED_EXECUTABLES: &[&str] =
    &["cmd", "powershell", "reg", "regedit", "wscript", "cscript", "mshta", "schtasks", "explorer"];

/// (file, target) pairs allowed to start a blocked name: each is test-only code that never ships, reviewed by
/// hand rather than detected by pattern. Add to this list only for another test fixture, never for shipped code.
const ALLOWED: &[(&str, &str)] = &[
    ("scan_tests.rs", "cmd"),
    ("move_somewhere_private.rs", "cmd"),
    ("find_node_junction_tests.rs", "powershell"),
    ("find_node_junction_tests.rs", "cmd"),
];

/// `Command::new("...")`'s own literal argument, whatever quote style it used, so the scan doesn't need a full
/// Rust parser to find what program a call would start.
fn command_new_targets(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let needle = "Command::new(";
    let mut rest = text;
    while let Some(start) = rest.find(needle) {
        let after = &rest[start + needle.len()..];
        let quote = after.chars().next();
        if let Some(q) = quote {
            if q == '"' || q == '\'' {
                if let Some(end) = after[1..].find(q) {
                    out.push(after[1..1 + end].to_string());
                }
            }
        }
        rest = &after[1..];
    }
    out
}

/// A `Command::new` target blocked if its base name (path and `.exe` stripped, lowercased) matches the list.
fn blocked_target(target: &str) -> bool {
    let name = target.rsplit(['\\', '/']).next().unwrap_or(target).to_lowercase();
    let name = name.strip_suffix(".exe").unwrap_or(&name);
    BLOCKED_EXECUTABLES.contains(&name)
}

/// Every .rs file under `dir` and its folders, sorted, so a file moved into a folder is still read.
fn rust_files_below(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut entries: Vec<_> = std::fs::read_dir(dir).expect("src dir reads").filter_map(Result::ok).collect();
    entries.sort_by_key(|e| e.path());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            out.extend(rust_files_below(&path));
        } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
            out.push(path);
        }
    }
    out
}

fn source_hits(src_dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for path in rust_files_below(src_dir) {
        // The allowance goes by file name. A hit names the file's path inside src/.
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let shown = path.strip_prefix(src_dir).unwrap().to_string_lossy().replace('\\', "/");
        let text = std::fs::read_to_string(&path).unwrap_or_default();
        for target in command_new_targets(&text) {
            if blocked_target(&target) && !ALLOWED.contains(&(name.as_str(), target.to_lowercase().as_str())) {
                out.push(format!("{shown}: Command::new(\"{target}\")"));
            }
        }
    }
    out
}

#[test]
fn the_shipped_source_never_starts_a_blocked_executable() {
    let src_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src");
    let hits = source_hits(&src_dir);
    assert!(
        hits.is_empty(),
        "a source file's production code starts a program the Store's certification kit blocks: {}",
        hits.join(", ")
    );
}

#[test]
fn the_scan_itself_catches_a_planted_call_and_only_the_named_allowance_escapes_it() {
    let dir = std::env::temp_dir().join(format!("clotr-blocked-exe-src-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("sneaky.rs"),
        "fn f() { std::process::Command::new(\"powershell.exe\").status().ok(); }\n",
    )
    .unwrap();
    // The exact (file, target) pair ALLOWED names: a planted stand-in for scan_tests.rs's own fixture, escapes.
    std::fs::write(
        dir.join("scan_tests.rs"),
        "#[cfg(test)]\nmod tests {\n    #[test]\n    fn fixture() { std::process::Command::new(\"cmd\").status().ok(); }\n}\n",
    )
    .unwrap();
    // The same blocked target, in a test block, under a different file name, is still caught. A `#[cfg(test)]`
    // body isn't exempt for being one. Only the pair ALLOWED names by file is.
    std::fs::write(
        dir.join("other.rs"),
        "#[cfg(test)]\nmod tests {\n    #[test]\n    fn fixture() { std::process::Command::new(\"cmd\").status().ok(); }\n}\n",
    )
    .unwrap();
    let hits = source_hits(&dir);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(hits.len(), 2, "{hits:?}");
    assert!(hits.iter().any(|h| h.contains("sneaky.rs") && h.contains("powershell.exe")));
    assert!(hits.iter().any(|h| h.contains("other.rs") && h.contains("cmd")));
    assert!(!hits.iter().any(|h| h.contains("scan_tests.rs")));
}

#[test]
fn the_scan_reads_files_inside_folders() {
    let dir = std::env::temp_dir().join(format!("clotr-blocked-exe-folder-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("check_my_files")).unwrap();
    std::fs::write(
        dir.join("check_my_files").join("sneaky.rs"),
        "fn f() { std::process::Command::new(\"reg.exe\").status().ok(); }\n",
    )
    .unwrap();
    let hits = source_hits(&dir);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(hits, vec!["check_my_files/sneaky.rs: Command::new(\"reg.exe\")".to_string()]);
}

// ---------- CreateProcessW ----------

// `Command::new` names its program in the source. A `CreateProcessW` call gets its program at run time, so
// the scan can't read a name there. Instead only the files below may call it, and each must refuse any
// program but node.exe before the call.

/// (file, the gate that must come before its `CreateProcessW(` call).
const PROCESS_STARTERS: &[(&str, &str)] = &[("run_guard.rs", "if !is_node_program(child.node)")];

/// Each file that calls `CreateProcessW(` and isn't on the list, or is on it without its gate first.
fn create_process_hits(src_dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for path in rust_files_below(src_dir) {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let shown = path.strip_prefix(src_dir).unwrap().to_string_lossy().replace('\\', "/");
        let text = std::fs::read_to_string(&path).unwrap_or_default();
        let Some(call) = text.find("CreateProcessW(") else {
            continue;
        };
        let gate = PROCESS_STARTERS.iter().find(|(file, _)| *file == name).map(|(_, gate)| *gate);
        let gated = gate.and_then(|gate| text.find(gate)).is_some_and(|at| at < call);
        if !gated {
            out.push(format!("{shown}: CreateProcessW"));
        }
    }
    out
}

#[test]
fn only_the_node_runner_calls_create_process_and_only_after_its_node_check() {
    let src_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src");
    let hits = create_process_hits(&src_dir);
    assert!(
        hits.is_empty(),
        "a file starts a program with CreateProcessW outside the node-only runner: {}",
        hits.join(", ")
    );
}

#[test]
fn the_create_process_scan_catches_an_unlisted_caller_and_a_missing_gate() {
    let dir = std::env::temp_dir().join(format!("clotr-create-process-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("coding_editors")).unwrap();
    std::fs::write(dir.join("sneaky.rs"), "fn f() { unsafe { CreateProcessW(app, line) }; }\n").unwrap();
    // The listed file name, with its call before the gate: still caught.
    std::fs::write(
        dir.join("coding_editors").join("run_guard.rs"),
        "fn run() { CreateProcessW(a); if !is_node_program(child.node) { return; } }\n",
    )
    .unwrap();
    let hits = create_process_hits(&dir);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(hits.len(), 2, "{hits:?}");
    assert!(hits.iter().any(|h| h.contains("sneaky.rs")));
    assert!(hits.iter().any(|h| h.contains("coding_editors/run_guard.rs")));
}

#[test]
fn a_harmless_command_is_never_flagged() {
    assert!(!blocked_target("attrib"));
    assert!(!blocked_target("notepad.exe"));
    assert!(command_new_targets("Command::new(\"attrib\")") == vec!["attrib".to_string()]);
}
