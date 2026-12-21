//! The switch on each editor's row. `editors_preview` shows what turning it on or off would change, from
//! Guard's dry run, and `editors_set` does it. Guard does all the writing. The page sends an editor id and
//! on or off, and Rust picks the fixed words Guard is started with, so nothing the page sends reaches the
//! command line.

use super::editor_commands::{self, collect_with_ready, find_ready, one_run_at_a_time, EditorsStatus, GuardLine, Ready};
use super::editor_list::{self, Editor, GuardKind};
use super::find_editors::{self, Roots};
use super::package_redirect_check;
use super::run_guard::{self, Child, Finished, RunError, GUARD_LIMIT};
use super::settings_elsewhere;
use super::switched_on_record;
use crate::only;
use serde::Serialize;
use serde_json::Value;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use tauri::WebviewWindow;

// ---------- What Guard is told ----------

/// Guard's names for the tools a switch covers. An id that isn't here never reaches the command line.
const SWITCH_TOOLS: &[&str] = &[
    "claude",
    "cursor",
    "windsurf",
    "gemini",
    "codex",
    "cline",
    "antigravity",
];

/// The editor's tool name when it has a switch on this PC: in Clotr's list, not a link, and found here.
fn switch_tool(editors: &[Editor], roots: &Roots, id: &str) -> Result<&'static str, String> {
    let Some(tool) = SWITCH_TOOLS.iter().copied().find(|tool| *tool == id) else {
        return Err("editor-unknown".into());
    };
    let Some(editor) = editors.iter().find(|editor| editor.id == tool) else {
        return Err("editor-unknown".into());
    };
    if editor.guard == GuardKind::Link {
        return Err("editor-unknown".into());
    }
    if !find_editors::find(editor, roots).any() {
        return Err("editor-not-found".into());
    }
    Ok(tool)
}

/// `setup <tool> --mcp` or `remove <tool> --mcp`, user files only (never `--project`), with Guard's
/// defaults for everything else.
fn guard_words(tool: &'static str, on: bool, dry_run: bool, json: bool) -> Vec<&'static str> {
    let mut words = vec![if on { "setup" } else { "remove" }, tool, "--mcp"];
    if dry_run {
        words.push("--dry-run");
    }
    if json {
        words.push("--json");
    }
    words
}

fn run_words(
    ready: &Ready,
    roots: &Roots,
    words: &[&'static str],
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> Option<Finished> {
    let mut args = vec![ready.guard.script.as_os_str()];
    args.extend(words.iter().map(OsStr::new));
    run(&editor_commands::child(&ready.node, &args, roots, GUARD_LIMIT)).ok()
}

// ---------- What Guard answered ----------

/// One file Guard named in its `--json` answer.
#[derive(Clone, Debug, PartialEq, Eq)]
struct GuardFile {
    file: PathBuf,
    changed: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct GuardAnswer {
    files: Vec<GuardFile>,
    hooks: usize,
    mcp_changes: bool,
    persons_entry: bool,
    /// Guard's error code and its own line for people, when it couldn't or wouldn't.
    error: Option<String>,
    message: Option<String>,
}

/// How many hooks a dry run's preview holds. It's an object of events, or for Cline a list.
fn count_hooks(preview: &Value) -> usize {
    let lists: Vec<&Value> = match preview {
        Value::Object(events) => events.values().collect(),
        Value::Array(_) => vec![preview],
        _ => vec![],
    };
    let items = lists.into_iter().filter_map(Value::as_array).flatten();
    items
        .map(|item| item.get("hooks").and_then(Value::as_array).map_or(1, Vec::len))
        .sum()
}

fn guard_file(part: &Value) -> Option<GuardFile> {
    let file = PathBuf::from(part.get("file")?.as_str()?);
    let changed = part.get("changed").and_then(Value::as_bool).unwrap_or(false);
    Some(GuardFile { file, changed })
}

fn guard_answer(stdout: &str) -> Option<GuardAnswer> {
    let answer: Value = serde_json::from_str(stdout.trim()).ok()?;
    let mut parsed = GuardAnswer::default();
    if let Some(code) = answer.get("error").and_then(Value::as_str) {
        parsed.error = Some(editor_commands::short_code(code));
        parsed.message = answer.get("message").and_then(Value::as_str).map(str::to_string);
    }
    if let Some(hooks) = answer.get("hooks").filter(|hooks| hooks.is_object()) {
        parsed.files.extend(guard_file(hooks));
        parsed.hooks = hooks.get("hooks").map_or(0, count_hooks);
    }
    if let Some(mcp) = answer.get("mcp").filter(|mcp| mcp.is_object()) {
        let file = guard_file(mcp)?;
        parsed.mcp_changes = file.changed;
        parsed.persons_entry = mcp.get("personsEntry").and_then(Value::as_bool).unwrap_or(false);
        parsed.files.push(file);
    }
    let answered_something = parsed.error.is_some() || !parsed.files.is_empty();
    answered_something.then_some(parsed)
}

// ---------- Paths as the card shows them ----------

/// A path with the home folder written as `~`, since the rest is the same on every PC.
fn shown(file: &Path, roots: &Roots) -> String {
    match file.strip_prefix(&roots.home) {
        Ok(rest) => format!("~\\{}", rest.display()),
        Err(_) => file.display().to_string(),
    }
}

/// Claude Code's `.claude.json` holds account details, so Guard keeps no copy of it.
fn keeps_backup(file: &Path, roots: &Roots) -> bool {
    file != roots.home.join(".claude.json")
}

// ---------- Seeing it first ----------

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: String,
    pub on: bool,
    pub guard: GuardLine,
    /// The files Guard would change.
    pub files: Vec<String>,
    /// How many hooks setup would add.
    pub hooks: usize,
    pub mcp: bool,
    /// A clotr MCP entry the person wrote, which Guard leaves alone.
    pub persons_entry: bool,
    /// Where Guard would keep a copy of each file as it was, the first time it changes it.
    pub backups: Vec<String>,
    /// Guard's own dry run lines, word for word.
    pub lines: String,
    /// Why there's nothing to show: `guard-failed`, or Guard's error code.
    pub problem: Option<String>,
    pub message: Option<String>,
}

/// What switching `id` on or off would change, from Guard's dry run. Nothing is written.
pub fn preview(
    editors: &[Editor],
    roots: &Roots,
    id: &str,
    on: bool,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> Result<Preview, String> {
    let tool = switch_tool(editors, roots, id)?;
    let _one_at_a_time = one_run_at_a_time();
    let mut preview = Preview {
        id: tool.to_string(),
        on,
        guard: editor_commands::ready_line(),
        files: vec![],
        hooks: 0,
        mcp: false,
        persons_entry: false,
        backups: vec![],
        lines: String::new(),
        problem: None,
        message: None,
    };
    let ready = match find_ready(roots, run) {
        Ok(ready) => ready,
        Err(line) => return Ok(Preview { guard: line, ..preview }),
    };
    preview.guard.version = Some(ready.guard.version.clone());
    if tool == "claude" && settings_elsewhere::from_environment() {
        return Ok(Preview { problem: Some("settings-elsewhere".into()), ..preview });
    }
    let answer = run_words(&ready, roots, &guard_words(tool, on, true, true), run)
        .filter(|finished| !finished.timed_out && finished.exit_code == Some(0))
        .and_then(|finished| guard_answer(&finished.stdout));
    let Some(answer) = answer else {
        return Ok(Preview {
            problem: Some("guard-failed".into()),
            ..preview
        });
    };
    if answer.error.is_some() {
        return Ok(Preview {
            problem: answer.error,
            message: answer.message,
            ..preview
        });
    }
    let changing: Vec<&GuardFile> = answer.files.iter().filter(|file| file.changed).collect();
    preview.files = changing.iter().map(|file| shown(&file.file, roots)).collect();
    preview.backups = changing
        .iter()
        .filter(|file| on && file.file.is_file() && keeps_backup(&file.file, roots))
        .map(|file| format!("{}.clotr-guard.bak", shown(&file.file, roots)))
        .collect();
    preview.hooks = if on { answer.hooks } else { 0 };
    preview.mcp = answer.mcp_changes;
    preview.persons_entry = answer.persons_entry;
    let text = run_words(&ready, roots, &guard_words(tool, on, true, false), run)
        .filter(|finished| !finished.timed_out && finished.exit_code == Some(0));
    preview.lines = text
        .map(|finished| finished.stdout.trim_end().to_string())
        .unwrap_or_default();
    Ok(preview)
}

// ---------- Doing it ----------

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SetAnswer {
    pub id: String,
    pub on: bool,
    pub done: bool,
    /// The files Guard changed, or the ones whose write went to the package's folder.
    pub files: Vec<String>,
    /// Why it isn't done: `not-ready`, `guard-failed`, `redirected`, or Guard's error code.
    pub problem: Option<String>,
    /// Guard's own line when it couldn't or wouldn't.
    pub message: Option<String>,
    /// The card's rows as they are on disk now.
    pub status: EditorsStatus,
    #[serde(skip)]
    pub(crate) remembered_programs: Option<(PathBuf, PathBuf)>,
}

/// Switches `id` on or off through Guard, checks the writes reached the real files, and reads every row
/// again. `family` is the package Clotr runs in, if any.
pub fn set(
    editors: &[Editor],
    roots: &Roots,
    id: &str,
    on: bool,
    family: Option<&str>,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> Result<SetAnswer, String> {
    let tool = switch_tool(editors, roots, id)?;
    let _one_at_a_time = one_run_at_a_time();
    let mut remembered_programs = None;
    let (done, files, problem, message, status) = match find_ready(roots, run) {
        Err(line) => (
            false,
            vec![],
            Some("not-ready".to_string()),
            None,
            editor_commands::without_ready(editors, roots, line),
        ),
        Ok(ready) => {
            let before = collect_with_ready(editors, roots, &ready, run);
            let blocked = setup_block(
                before.editors.iter().find(|row| row.id == tool),
                on,
                before.guard.readiness == editor_commands::Readiness::Ready,
            );
            if let Some(problem) = blocked {
                (false, vec![], Some(problem.to_string()), None, before)
            } else {
            let (mut done, files, mut problem, message) = switch(&ready, roots, tool, on, family, run);
            let status = collect_with_ready(editors, roots, &ready, run);
            let wanted = if on { "set-up" } else { "not-set-up" };
            let matches = status.guard.readiness == editor_commands::Readiness::Ready
                && status
                    .editors
                    .iter()
                    .find(|row| row.id == tool)
                    .and_then(|row| row.state.as_deref())
                    == Some(wanted);
            if done && !matches {
                done = false;
                problem = Some("guard-failed".into());
            }
            if done && on {
                remembered_programs = Some((ready.node.clone(), ready.guard.script.clone()));
            }
            (done, files, problem, message, status)
            }
        }
    };
    Ok(SetAnswer {
        id: tool.to_string(),
        on,
        done,
        files,
        problem,
        message,
        status,
        remembered_programs,
    })
}

fn setup_block(row: Option<&editor_commands::EditorRow>, on: bool, guard_ready: bool) -> Option<&'static str> {
    if row.is_some_and(|row| row.settings_elsewhere) {
        Some("settings-elsewhere")
    } else if on && row.is_some_and(|row| row.custom_options) {
        Some("guard-stricter")
    } else if on && !guard_ready {
        Some("guard-failed")
    } else {
        None
    }
}

type Outcome = (bool, Vec<String>, Option<String>, Option<String>);

fn switch(
    ready: &Ready,
    roots: &Roots,
    tool: &'static str,
    on: bool,
    family: Option<&str>,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> Outcome {
    let started = SystemTime::now();
    let finished = run_words(ready, roots, &guard_words(tool, on, false, true), run);
    let answer = finished.as_ref().and_then(|finished| guard_answer(&finished.stdout));
    let status = run_words(ready, roots, &["status", "--json"], run);
    let mut all_files = answer.as_ref().map_or_else(Vec::new, |answer| {
        answer.files.iter().map(|file| file.file.clone()).collect()
    });
    if let Some(files) = status
        .as_ref()
        .and_then(|finished| editor_commands::status_files_for_tool(&finished.stdout, tool))
    {
        all_files.extend(files);
    } else {
        all_files.extend(package_redirect_check::known_files(tool, roots));
    }
    all_files.extend(package_redirect_check::known_files(tool, roots));
    all_files.sort();
    all_files.dedup();
    let moved = package_redirect_check::redirected(&all_files, roots, family, started);
    if moved.is_empty() {
        let Some(finished) = finished else {
            return (false, vec![], Some("guard-failed".into()), None);
        };
        if finished.timed_out {
            return (false, vec![], Some("guard-failed".into()), None);
        }
        let Some(answer) = answer else {
            return (false, vec![], Some("guard-failed".into()), None);
        };
        if answer.error.is_some() {
            return (false, vec![], answer.error, answer.message);
        }
        if finished.exit_code != Some(0) {
            return (false, vec![], Some("guard-failed".into()), None);
        }
        let written: Vec<PathBuf> = answer
            .files
            .iter()
            .filter(|file| file.changed)
            .map(|file| file.file.clone())
            .collect();
        return (true, written.iter().map(|file| shown(file, roots)).collect(), None, None);
    }
    // The editor never sees a write that went to the package's folder. Take a setup back out, so nothing
    // half done is left there, and say nothing was set up.
    if on {
        let rollback_started = SystemTime::now();
        let rollback = run_words(ready, roots, &guard_words(tool, false, false, true), run);
        let rollback_answer_files = rollback
            .as_ref()
            .and_then(|finished| guard_answer(&finished.stdout))
            .map_or_else(Vec::new, |answer| answer.files.into_iter().map(|file| file.file).collect());
        let rollback_status = run_words(ready, roots, &["status", "--json"], run);
        let mut rollback_files = rollback_answer_files;
        if let Some(files) = rollback_status
            .as_ref()
            .and_then(|finished| editor_commands::status_files_for_tool(&finished.stdout, tool))
        {
            rollback_files.extend(files);
        }
        rollback_files.extend(package_redirect_check::known_files(tool, roots));
        let mut checked_files = all_files;
        checked_files.extend(rollback_files);
        let _ = package_redirect_check::redirected(&checked_files, roots, family, rollback_started);
    }
    let moved = moved.iter().map(|file| shown(file, roots)).collect();
    (false, moved, Some("redirected".into()), None)
}

// ---------- The Tauri commands ----------

/// An id longer than any editor's is refused before anything else looks at it.
fn plain_id(id: &str) -> Result<(), String> {
    let plain = id.len() <= 20 && id.chars().all(|c| c.is_ascii_lowercase());
    if plain {
        Ok(())
    } else {
        Err("editor-unknown".into())
    }
}

/// What the switch would change, worked out off the window's thread.
#[tauri::command]
pub(crate) async fn editors_preview(window: WebviewWindow, id: String, on: bool) -> Result<Preview, String> {
    only(&window, "main")?;
    plain_id(&id)?;
    let task = tauri::async_runtime::spawn_blocking(move || {
        preview(
            &editor_list::built_in(),
            &editor_commands::roots(),
            &id,
            on,
            &run_guard::run,
        )
    });
    task.await.map_err(|_| "editors-failed".to_string())?
}

/// Switches an editor on or off, off the window's thread. One Guard run at a time.
#[tauri::command]
pub(crate) async fn editors_set(
    window: WebviewWindow,
    clotr: tauri::State<'_, std::sync::Arc<crate::Clotr>>,
    id: String,
    on: bool,
) -> Result<SetAnswer, String> {
    only(&window, "main")?;
    plain_id(&id)?;
    let task = tauri::async_runtime::spawn_blocking(move || {
        let family = package_redirect_check::this_package_family();
        let roots = editor_commands::roots();
        set(
            &editor_list::built_in(),
            &roots,
            &id,
            on,
            family.as_deref(),
            &run_guard::run,
        )
    });
    let mut answer = task.await.map_err(|_| "editors-failed".to_string())??;
    if answer.done {
        let mut store = crate::lock(&clotr.store);
        let old = store.coding_editors_record();
        let next = if answer.on {
            answer.remembered_programs.as_ref().map_or(old.clone(), |(node, guard)| {
                switched_on_record::updated(&old, &answer.id, Some(node), Some(guard))
            })
        } else {
            switched_on_record::updated(&old, &answer.id, None, None)
        };
        store.set_coding_editors_record(&next).map_err(|_| "not-saved".to_string())?;
        let record = store.coding_editors_record();
        for row in &mut answer.status.editors {
            row.guard_gone = switched_on_record::guard_is_gone(&record, &row.id, Path::is_file);
        }
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Mutex;

    // ---------- A made-up PC with Claude Code, Cline, Node and Guard ----------

    struct FakePc {
        top: PathBuf,
        roots: Roots,
    }

    impl FakePc {
        fn new(name: &str, with_guard: bool) -> FakePc {
            let top = std::env::temp_dir().join(format!("clotr-editor-switch-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&top);
            let home = top.join("home");
            let nodejs = top.join("nodejs");
            let app_data = home.join("AppData").join("Roaming");
            std::fs::create_dir_all(home.join(".claude")).unwrap();
            std::fs::create_dir_all(home.join(".cline")).unwrap();
            std::fs::create_dir_all(&nodejs).unwrap();
            std::fs::write(nodejs.join("node.exe"), b"made up").unwrap();
            if with_guard {
                let package = app_data.join("npm").join("node_modules").join("clotr-guard");
                std::fs::create_dir_all(package.join("bin")).unwrap();
                std::fs::write(
                    package.join("package.json"),
                    r#"{"name":"clotr-guard","version":"0.1.6"}"#,
                )
                .unwrap();
                std::fs::write(package.join("bin").join("clotr-guard.js"), b"// made up\n").unwrap();
            }
            let roots = Roots {
                home: home.clone(),
                local_app_data: home.join("AppData").join("Local"),
                app_data,
                program_files: vec![],
                editor_path_folders: vec![nodejs.clone()],
                path_folders: vec![nodejs],
            };
            FakePc { top, roots }
        }

        fn json_path(&self, rest: &str) -> String {
            self.roots.home.join(rest).display().to_string().replace('\\', "\\\\")
        }
    }

    impl Drop for FakePc {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.top);
        }
    }

    const STATUS: &str = r#"{"format":1,"tools":[
        {"tool":"claude","state":"set-up","hooks":{"error":null,"entries":[{}]},"mcp":{"entry":{"ours":true}}}]}"#;

    const STATUS_OFF: &str = r#"{"format":1,"tools":[
        {"tool":"claude","state":"not-set-up","hooks":null,"mcp":null}]}"#;

    const STATUS_CLINE_ON: &str = r#"{"format":1,"tools":[
        {"tool":"cline","state":"set-up","hooks":null,"mcp":{"entry":{"ours":true}}}]}"#;

    fn answered(code: u32, stdout: &str) -> Result<Finished, RunError> {
        Ok(Finished {
            exit_code: Some(code),
            stdout: stdout.into(),
            stderr: String::new(),
            timed_out: false,
        })
    }

    /// A stand-in node that keeps every Guard command it was given. `guard` answers setup and remove.
    struct StandIn<F: Fn(&[String]) -> Result<Finished, RunError>> {
        guard: F,
        status: &'static str,
        seen: Mutex<Vec<Vec<String>>>,
    }

    impl<F: Fn(&[String]) -> Result<Finished, RunError>> StandIn<F> {
        fn new(guard: F) -> Self {
            Self::with_status(guard, STATUS)
        }

        fn with_status(guard: F, status: &'static str) -> Self {
            StandIn {
                guard,
                status,
                seen: Mutex::new(vec![]),
            }
        }

        fn run(&self, child: &Child) -> Result<Finished, RunError> {
            if child.args.first() == Some(&OsStr::new("--version")) {
                return answered(0, "v24.15.0");
            }
            assert!(child.args[0]
                .to_string_lossy()
                .ends_with(r"clotr-guard\bin\clotr-guard.js"));
            let words: Vec<String> = child.args[1..]
                .iter()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect();
            if words == ["status", "--json"] {
                return answered(0, self.status);
            }
            self.seen.lock().unwrap().push(words.clone());
            (self.guard)(&words)
        }

        fn guard_commands(&self) -> Vec<Vec<String>> {
            self.seen.lock().unwrap().clone()
        }
    }

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|word| word.to_string()).collect()
    }

    fn never(_: &Child) -> Result<Finished, RunError> {
        panic!("nothing runs for an editor the switch can't name")
    }

    // ---------- The page names an editor, Rust picks the words ----------

    #[test]
    fn on_and_off_start_guard_with_fixed_words_and_never_project() {
        let pc = FakePc::new("words", true);
        let answer = format!(
            r#"{{"action":"setup","tool":"claude","dryRun":false,
            "hooks":{{"file":"{}","changed":true,"keptBackup":null}},
            "mcp":{{"file":"{}","changed":true,"personsEntry":false,"entry":{{}}}}}}"#,
            pc.json_path(r".claude\settings.json"),
            pc.json_path(".claude.json")
        );
        let stand_in = StandIn::new(|_: &[String]| answered(0, &answer));
        let run = |child: &Child| stand_in.run(child);
        let editors = editor_list::built_in();
        set(&editors, &pc.roots, "claude", true, None, &run).unwrap();
        set(&editors, &pc.roots, "claude", false, None, &run).unwrap();
        assert_eq!(
            stand_in.guard_commands(),
            [
                words(&["setup", "claude", "--mcp", "--json"]),
                words(&["remove", "claude", "--mcp", "--json"])
            ]
        );
    }

    #[test]
    fn an_unknown_id_a_link_or_an_editor_not_on_this_pc_runs_nothing() {
        let pc = FakePc::new("refused", true);
        let editors = editor_list::built_in();
        for id in ["cmd", "", "claude --project", "vscode", "jetbrains", "cursor", "CLAUDE"] {
            let refused = set(&editors, &pc.roots, id, true, None, &never);
            assert!(refused.is_err(), "{id}");
            assert!(preview(&editors, &pc.roots, id, true, &never).is_err(), "{id}");
        }
        assert_eq!(
            set(&editors, &pc.roots, "cursor", true, None, &never).unwrap_err(),
            "editor-not-found"
        );
        assert_eq!(plain_id("claude"), Ok(()));
        assert!(plain_id("claude --project").is_err());
        assert!(plain_id(&"a".repeat(21)).is_err());
    }

    // ---------- Seeing it first ----------

    #[test]
    fn the_preview_names_the_files_the_hooks_and_the_backup_and_writes_nothing() {
        let pc = FakePc::new("preview", true);
        std::fs::write(pc.roots.home.join(r".claude\settings.json"), b"{}").unwrap();
        let json = format!(
            r#"{{"action":"setup","tool":"claude","dryRun":true,
            "hooks":{{"file":"{}","changed":true,"keptBackup":null,
                "hooks":{{"UserPromptSubmit":[{{"hooks":[{{}},{{}}]}}],"PreToolUse":[{{"hooks":[{{}}]}}]}}}},
            "mcp":{{"file":"{}","changed":true,"personsEntry":false,"entry":{{"command":"node"}}}}}}"#,
            pc.json_path(r".claude\settings.json"),
            pc.json_path(".claude.json")
        );
        let lines = "Set up claude hooks at C:\\made\\up (dry run).\n";
        let stand_in = StandIn::new(|words: &[String]| {
            assert!(
                words.contains(&"--dry-run".to_string()),
                "a preview is always a dry run"
            );
            answered(
                0,
                if words.contains(&"--json".to_string()) {
                    &json
                } else {
                    lines
                },
            )
        });
        let shown = preview(&editor_list::built_in(), &pc.roots, "claude", true, &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert_eq!(shown.files, [r"~\.claude\settings.json", r"~\.claude.json"]);
        assert_eq!(shown.hooks, 3);
        assert!(shown.mcp);
        assert_eq!(
            shown.backups,
            [r"~\.claude\settings.json.clotr-guard.bak"],
            "no copy of .claude.json"
        );
        assert_eq!(shown.lines, lines.trim_end());
        assert_eq!(shown.problem, None);
        assert_eq!(
            stand_in.guard_commands(),
            [
                words(&["setup", "claude", "--mcp", "--dry-run", "--json"]),
                words(&["setup", "claude", "--mcp", "--dry-run"])
            ]
        );
    }

    #[test]
    fn a_preview_without_guard_gives_the_top_line_and_runs_no_guard() {
        let pc = FakePc::new("preview-no-guard", false);
        let stand_in = StandIn::new(|_: &[String]| panic!("no Guard to run"));
        let shown = preview(&editor_list::built_in(), &pc.roots, "claude", true, &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert_eq!(shown.guard.readiness, editor_commands::Readiness::NoGuard);
        assert!(shown.files.is_empty());
    }

    #[test]
    fn hooks_are_counted_in_both_shapes_guard_previews() {
        let events: Value =
            serde_json::from_str(r#"{"a":[{"hooks":[1,2]}],"b":[{"command":"x"},{"command":"y"}]}"#).unwrap();
        assert_eq!(count_hooks(&events), 4);
        let cline: Value = serde_json::from_str(r#"[{"name":"x"}]"#).unwrap();
        assert_eq!(count_hooks(&cline), 1);
        assert_eq!(count_hooks(&Value::Null), 0);
    }

    // ---------- Doing it ----------

    #[test]
    fn a_done_switch_names_the_changed_files_and_reads_the_rows_again() {
        let pc = FakePc::new("done", true);
        let answer = format!(
            r#"{{"action":"setup","tool":"claude","dryRun":false,
            "hooks":{{"file":"{}","changed":true,"keptBackup":null}},
            "mcp":{{"file":"{}","changed":false,"personsEntry":true,"entry":null}}}}"#,
            pc.json_path(r".claude\settings.json"),
            pc.json_path(".claude.json")
        );
        let stand_in = StandIn::new(|_: &[String]| answered(0, &answer));
        let done = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert!(done.done);
        assert_eq!(done.files, [r"~\.claude\settings.json"]);
        assert_eq!(done.problem, None);
        let claude = done.status.editors.iter().find(|row| row.id == "claude").unwrap();
        assert_eq!(
            claude.state.as_deref(),
            Some("set-up"),
            "the rows come from a fresh status run"
        );
        assert!(claude.hooks_on && claude.mcp_on);
    }

    #[test]
    fn exit_one_with_clean_json_is_not_done() {
        let pc = FakePc::new("exit-one", true);
        let answer = format!(
            r#"{{"hooks":{{"file":"{}","changed":false}},"mcp":null}}"#,
            pc.json_path(r".claude\settings.json")
        );
        let stand_in = StandIn::new(|_: &[String]| answered(1, &answer));
        let result = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert!(!result.done);
    }

    #[test]
    fn setup_with_a_status_that_still_says_off_is_not_done() {
        let pc = FakePc::new("status-off", true);
        let answer = format!(
            r#"{{"hooks":{{"file":"{}","changed":false}},"mcp":null}}"#,
            pc.json_path(r".claude\settings.json")
        );
        let stand_in = StandIn::with_status(|_: &[String]| answered(0, &answer), STATUS_OFF);
        let result = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert!(!result.done);
    }

    #[test]
    fn turning_on_does_not_replace_a_stricter_user_hook() {
        let pc = FakePc::new("strict-options", true);
        let strict = r#"{"format":1,"tools":[{"tool":"claude","state":"set-up","hooks":{"file":"C:\\Users\\me\\.claude\\settings.json","error":null,"entries":[{"minimum":"high","includePersonalDetails":false}]},"mcp":{"entry":{"ours":true}}}]}"#;
        let stand_in = StandIn::with_status(|_: &[String]| answered(0, "{}"), strict);
        let result = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| stand_in.run(child)).unwrap();
        assert_eq!(result.problem.as_deref(), Some("guard-stricter"));
        assert!(stand_in.guard_commands().is_empty(), "Guard was not asked to replace the hook");
    }

    #[test]
    fn a_claude_config_dir_setting_refuses_setup() {
        let pc = FakePc::new("settings-elsewhere", true);
        let editors = editor_list::built_in();
        let mut before = editor_commands::without_ready(
            &editors,
            &pc.roots,
            GuardLine { readiness: editor_commands::Readiness::Ready, version: None },
        );
        let claude = before.editors.iter_mut().find(|row| row.id == "claude").unwrap();
        claude.settings_elsewhere = true;
        assert_eq!(setup_block(Some(claude), true, true), Some("settings-elsewhere"));
        assert_eq!(setup_block(Some(claude), false, true), Some("settings-elsewhere"));
    }

    #[test]
    fn guards_refusal_comes_back_with_its_own_line() {
        let pc = FakePc::new("refusal", true);
        let line = "Clotr can't change ~/.claude/settings.json because it has comments in it.";
        let answer = format!(r#"{{"error":"settings-jsonc","message":"{line}"}}"#);
        let stand_in = StandIn::new(|_: &[String]| answered(1, &answer));
        let refused = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert!(!refused.done);
        assert_eq!(refused.problem.as_deref(), Some("settings-jsonc"));
        assert_eq!(refused.message.as_deref(), Some(line));
    }

    #[test]
    fn a_run_past_its_limit_or_an_answer_that_isnt_json_is_guard_failed() {
        let pc = FakePc::new("failed", true);
        let ended = || {
            Ok(Finished {
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                timed_out: true,
            })
        };
        let answers: [&dyn Fn() -> Result<Finished, RunError>; 3] = [&ended, &|| answered(0, "not json"), &|| {
            Err(RunError::CouldNotStart("5".into()))
        }];
        for answer in answers {
            let stand_in = StandIn::new(|_: &[String]| answer());
            let failed = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| {
                stand_in.run(child)
            });
            let failed = failed.unwrap();
            assert!(!failed.done);
            assert_eq!(failed.problem.as_deref(), Some("guard-failed"));
            assert_eq!(
                failed.status.guard.readiness,
                editor_commands::Readiness::Ready,
                "the rows are read again"
            );
        }
    }

    #[test]
    fn without_guard_a_switch_changes_nothing_and_says_not_ready() {
        let pc = FakePc::new("no-guard", false);
        let stand_in = StandIn::new(|_: &[String]| panic!("no Guard to run"));
        let answer = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert!(!answer.done);
        assert_eq!(answer.problem.as_deref(), Some("not-ready"));
        assert_eq!(answer.status.guard.readiness, editor_commands::Readiness::NoGuard);
    }

    // ---------- The redirect check ----------

    #[test]
    fn a_write_that_lands_in_the_package_folder_is_reported_and_setup_taken_back_out() {
        let pc = FakePc::new("redirected", true);
        let family = "Clotr.Desktop_made0up0family";
        let cline_file = pc
            .roots
            .app_data
            .join(r"Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json");
        let copy = package_redirect_check::private_copy(&cline_file, &pc.roots, family).unwrap();
        let answer = format!(
            r#"{{"action":"setup","tool":"cline","dryRun":false,"hooks":null,
            "mcp":{{"file":"{}","changed":true,"personsEntry":false,"entry":{{}}}}}}"#,
            cline_file.display().to_string().replace('\\', "\\\\")
        );
        let stand_in = StandIn::with_status(|words: &[String]| {
            // Inside a package, Windows puts Guard's write in the package's own folder.
            if words[0] == "setup" {
                std::fs::create_dir_all(copy.parent().unwrap()).unwrap();
                std::fs::write(&copy, b"{}").unwrap();
            }
            answered(0, &answer)
        }, STATUS_CLINE_ON);
        let run = |child: &Child| stand_in.run(child);
        let answer = set(&editor_list::built_in(), &pc.roots, "cline", true, Some(family), &run).unwrap();
        assert!(!answer.done, "a redirected write is never shown as done");
        assert_eq!(answer.problem.as_deref(), Some("redirected"));
        assert_eq!(answer.files.len(), 1);
        assert_eq!(
            stand_in.guard_commands(),
            [
                words(&["setup", "cline", "--mcp", "--json"]),
                words(&["remove", "cline", "--mcp", "--json"])
            ],
            "the setup is taken back out"
        );

        // The same run outside a package is done: there's no package folder to look in.
        let outside = set(&editor_list::built_in(), &pc.roots, "cline", true, None, &run).unwrap();
        assert!(outside.done);
    }

    #[test]
    fn a_timed_out_run_checks_every_tool_file_for_redirects() {
        let pc = FakePc::new("redirect-timeout", true);
        let family = "Clotr.Desktop_made0up0family";
        let hooks_file = pc.roots.app_data.join(r"Code\User\settings.json");
        let mcp_file = pc.roots.app_data.join(r"Code\User\mcp.json");
        let hooks_copy = package_redirect_check::private_copy(&hooks_file, &pc.roots, family).unwrap();
        let json = format!(
            r#"{{"hooks":{{"file":"{}","changed":false}},"mcp":{{"file":"{}","changed":true,"personsEntry":false,"entry":{{}}}}}}"#,
            hooks_file.display().to_string().replace('\\', "\\\\"),
            mcp_file.display().to_string().replace('\\', "\\\\")
        );
        let stand_in = StandIn::new(|words: &[String]| {
            if words[0] == "setup" {
                std::fs::create_dir_all(hooks_copy.parent().unwrap()).unwrap();
                std::fs::write(&hooks_copy, b"redirected").unwrap();
                return Ok(Finished {
                    exit_code: None,
                    stdout: json.clone(),
                    stderr: String::new(),
                    timed_out: true,
                });
            }
            answered(0, &json)
        });
        let result = set(&editor_list::built_in(), &pc.roots, "claude", true, Some(family), &|child| {
            stand_in.run(child)
        })
        .unwrap();
        assert!(!result.done);
        assert_eq!(result.problem.as_deref(), Some("redirected"));
        assert_eq!(result.files, [r"~\AppData\Roaming\Code\User\settings.json"]);
    }

    #[test]
    fn a_timed_out_run_with_no_json_still_checks_redirects_and_takes_setup_back_out() {
        let pc = FakePc::new("redirect-timeout-empty", true);
        let family = "Clotr.Desktop_made0up0family";
        let cline_file = pc.roots.app_data.join(r"Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json");
        let copy = package_redirect_check::private_copy(&cline_file, &pc.roots, family).unwrap();
        let stand_in = StandIn::with_status(|words: &[String]| {
            if words[0] == "setup" {
                std::fs::create_dir_all(copy.parent().unwrap()).unwrap();
                std::fs::write(&copy, b"redirected").unwrap();
                return Ok(Finished { exit_code: None, stdout: String::new(), stderr: String::new(), timed_out: true });
            }
            answered(0, "{}")
        }, STATUS_CLINE_ON);
        let result = set(&editor_list::built_in(), &pc.roots, "cline", true, Some(family), &|child| stand_in.run(child)).unwrap();
        assert!(!result.done);
        assert_eq!(result.problem.as_deref(), Some("redirected"));
        assert_eq!(result.files, [r"~\AppData\Roaming\Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json"]);
        assert_eq!(
            stand_in.guard_commands(),
            [words(&["setup", "cline", "--mcp", "--json"]), words(&["remove", "cline", "--mcp", "--json"])],
        );
    }

    #[test]
    fn one_set_command_checks_node_version_once() {
        let pc = FakePc::new("one-version", true);
        let answer = format!(
            r#"{{"hooks":{{"file":"{}","changed":false}},"mcp":null}}"#,
            pc.json_path(r".claude\settings.json")
        );
        let stand_in = StandIn::new(|_: &[String]| answered(0, &answer));
        let versions = AtomicUsize::new(0);
        let result = set(&editor_list::built_in(), &pc.roots, "claude", true, None, &|child| {
            if child.args.first() == Some(&OsStr::new("--version")) {
                versions.fetch_add(1, Ordering::SeqCst);
            }
            stand_in.run(child)
        })
        .unwrap();
        assert!(result.done);
        assert_eq!(versions.load(Ordering::SeqCst), 1);
    }

    // ---------- One Guard run at a time ----------

    #[test]
    fn two_switches_at_once_never_run_guard_together() {
        let pc = FakePc::new("queue", true);
        let answer = format!(
            r#"{{"hooks":{{"file":"{}","changed":true}},"mcp":null}}"#,
            pc.json_path(r".claude\settings.json")
        );
        let running = AtomicBool::new(false);
        let runs = AtomicUsize::new(0);
        let stand_in = StandIn::new(|_: &[String]| {
            assert!(!running.swap(true, Ordering::SeqCst), "two Guard runs overlapped");
            std::thread::sleep(std::time::Duration::from_millis(50));
            runs.fetch_add(1, Ordering::SeqCst);
            running.store(false, Ordering::SeqCst);
            answered(0, &answer)
        });
        let editors = editor_list::built_in();
        std::thread::scope(|scope| {
            for on in [true, false, true, false] {
                let (editors, roots, stand_in) = (&editors, &pc.roots, &stand_in);
                scope.spawn(move || set(editors, roots, "claude", on, None, &|child| stand_in.run(child)).unwrap());
            }
        });
        assert_eq!(runs.load(Ordering::SeqCst), 4);
    }
}
