//! PATH folders that reach a package's bin folder under another name: a junction or a `..`. These tests make
//! junctions with PowerShell, so they live in their own file, which `tests/blocked_executables.rs` names.

use super::*;
use std::fs;
use std::path::{Path, PathBuf};

fn fake_folder(name: &str) -> PathBuf {
    let top = std::env::temp_dir().join(format!("clotr-node-junction-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&top);
    fs::create_dir_all(&top).unwrap();
    top
}

fn put(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

// A junction needs no admin, unlike a symbolic link.
fn junction(link: &Path, target: &Path) {
    let command = format!(
        "New-Item -ItemType Junction -Path '{}' -Target '{}' | Out-Null",
        link.display(),
        target.display()
    );
    let status = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &command])
        .status()
        .expect("powershell");
    assert!(status.success(), "junction made");
}

// The junction goes first, so nothing is deleted through it.
fn remove_junction(link: &Path) {
    let _ = std::process::Command::new("cmd").args(["/c", "rmdir"]).arg(link).status();
}

#[test]
fn a_junction_to_a_bin_folder_never_finds_node() {
    let top = fake_folder("junction-bin");
    let project_bin = top.join("project").join("node_modules").join(".bin");
    put(&project_bin.join("node.exe"), "made up");
    let link = top.join("tools");
    junction(&link, &project_bin);
    let raw = std::env::join_paths([&link]).unwrap();
    let found_from_path = find_node(&absolute_path_folders(&raw));
    let found_from_folder = find_node(std::slice::from_ref(&link));
    remove_junction(&link);
    let _ = fs::remove_dir_all(&top);
    assert_eq!(found_from_path, None);
    assert_eq!(found_from_folder, None);
}

#[test]
fn a_dot_dot_into_a_bin_folder_never_finds_node() {
    let top = fake_folder("dot-dot-bin");
    let project_bin = top.join("project").join("node_modules").join(".bin");
    put(&project_bin.join("node.exe"), "made up");
    fs::create_dir_all(project_bin.join("sub")).unwrap();
    let dot_dot = project_bin.join("sub").join("..");
    let raw = std::env::join_paths([&dot_dot]).unwrap();
    let found_from_path = find_node(&absolute_path_folders(&raw));
    let found_from_folder = find_node(&[dot_dot]);
    let _ = fs::remove_dir_all(&top);
    assert_eq!(found_from_path, None);
    assert_eq!(found_from_folder, None);
}

#[test]
fn a_junction_to_a_plain_node_folder_is_still_used() {
    let top = fake_folder("junction-nodejs");
    let nodejs = top.join("nodejs");
    put(&nodejs.join("node.exe"), "made up");
    let link = top.join("current");
    junction(&link, &nodejs);
    let raw = std::env::join_paths([&link]).unwrap();
    let found = find_node(&absolute_path_folders(&raw));
    remove_junction(&link);
    let _ = fs::remove_dir_all(&top);
    assert_eq!(found, Some(link.join("node.exe")));
}

#[test]
fn a_junction_to_a_node_under_the_profile_ignores_a_profile_root_marker() {
    let top = fake_folder("junction-profile-marker");
    let profile = top.join("profile");
    put(&profile.join("package.json"), "{}");
    let nodejs = profile.join("nodejs");
    put(&nodejs.join("node.exe"), "made up");
    let link = top.join("current");
    junction(&link, &nodejs);

    let found = find_node_with_profile(std::slice::from_ref(&link), Some(&profile));

    remove_junction(&link);
    let _ = fs::remove_dir_all(&top);
    assert_eq!(found, Some(link.join("node.exe")));
}
