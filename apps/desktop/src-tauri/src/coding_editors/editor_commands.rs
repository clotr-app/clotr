//! The card's status command. `editors_status` finds the editors, finds Node and Guard, and asks Guard once what
//! it has set up. It only reads. The switches are in `editor_switch.rs` and share its lock and its search.

use super::editor_list::{self, Editor, GuardKind};
use super::find_editors::{self, Found, Roots};
use super::find_node_and_guard::{self, Guard, GuardSearch, MIN_NODE_MAJOR};
use super::run_guard::{self, Child, Finished, RunError, GUARD_LIMIT, VERSION_LIMIT};
use super::settings_elsewhere;
use crate::only;
use serde::Serialize;
use serde_json::Value;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{State, WebviewWindow};
use crate::{lock, Clotr};
use std::sync::Arc;

// ---------- What the card gets ----------

/// The one line at the top of the card. Anything but `Ready` turns every switch off.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Readiness {
    Ready,
    NoNode,
    NodeTimedOut,
    NodeTooOld,
    NoGuard,
    GuardTooOld,
    /// Guard started but gave no answer Clotr can read, or ran past its limit.
    GuardFailed,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GuardLine {
    pub readiness: Readiness,
    /// Guard's version when one was found, for the "too old" line.
    pub version: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EditorRow {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    pub found: Found,
    /// Guard's word for this editor (`not-set-up`, `set-up`, `needs-refresh`, `partly-set-up`, `error`), or
    /// `None` when Guard wasn't asked.
    pub state: Option<String>,
    /// A clotr server entry the person added to the editor by hand, which Clotr leaves alone.
    pub own_mcp_entry: bool,
    /// Which of Guard's parts are in the editor's files, for the "partly set up" line.
    pub hooks_on: bool,
    pub mcp_on: bool,
    pub minimum: Option<String>,
    pub include_personal_details: bool,
    pub custom_options: bool,
    pub settings_elsewhere: bool,
    pub guard_gone: bool,
    /// Why this row can't show its state: Guard's error code, or `guard-failed`.
    pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EditorsStatus {
    pub guard: GuardLine,
    pub editors: Vec<EditorRow>,
    pub find_timed_out: bool,
}

// ---------- Asking Guard ----------

/// The format `clotr-guard status --json` answers in. A different number is an answer Clotr can't read.
const STATUS_FORMAT: u64 = 1;

/// Guard's own words for a tool's state. Anything else is shown as an error.
const KNOWN_STATES: &[&str] = &["not-set-up", "set-up", "needs-refresh", "partly-set-up", "error"];

/// One Guard run at a time, so two quick opens or two switches can't overlap or write the same file.
static ONE_RUN: Mutex<()> = Mutex::new(());

pub(super) fn one_run_at_a_time() -> MutexGuard<'static, ()> {
    ONE_RUN.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What Guard said about one tool.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct ToolAnswer {
    state: String,
    own_mcp_entry: bool,
    hooks_on: bool,
    mcp_on: bool,
    error: Option<String>,
    minimum: Option<String>,
    include_personal_details: bool,
    custom_options: bool,
}

fn has_non_default_options(tool: &Value) -> bool {
    tool.pointer("/hooks/entries")
        .and_then(Value::as_array)
        .is_some_and(|entries| {
            entries.iter().any(|entry| {
                entry.get("minimum").and_then(Value::as_str).is_some_and(|minimum| minimum != "medium")
                    || entry.get("includePersonalDetails") == Some(&Value::Bool(true))
            })
        })
}

fn receive_before_budget<T>(
    _receiver: &std::sync::mpsc::Receiver<T>,
    _budget: Duration,
) -> Option<T> {
    _receiver.recv_timeout(_budget).ok()
}

fn tool_answers(stdout: &str) -> Option<Vec<(String, ToolAnswer)>> {
    let status: Value = serde_json::from_str(stdout.trim()).ok()?;
    if status.get("format")?.as_u64()? != STATUS_FORMAT {
        return None;
    }
    let tools = status.get("tools")?.as_array()?;
    let answers = tools.iter().filter_map(|tool| {
        let name = tool.get("tool")?.as_str()?.to_string();
        let state = tool.get("state")?.as_str()?;
        let state = if KNOWN_STATES.contains(&state) { state } else { "error" };
        let entry = tool.pointer("/mcp/entry");
        let own_mcp_entry = entry.is_some_and(|entry| entry.get("ours") == Some(&Value::Bool(false)));
        let mcp_on = entry.is_some_and(|entry| entry.get("ours") == Some(&Value::Bool(true)));
        let hook_entries = tool.pointer("/hooks/entries").and_then(Value::as_array);
        let hooks_on = hook_entries.is_some_and(|entries| !entries.is_empty());
        let minimum = hook_entries
            .and_then(|entries| entries.iter().find_map(|entry| entry.get("minimum").and_then(Value::as_str)))
            .map(str::to_string);
        let include_personal_details = hook_entries.is_some_and(|entries| {
            entries.iter().any(|entry| entry.get("includePersonalDetails") == Some(&Value::Bool(true)))
        });
        let custom_options = has_non_default_options(tool);
        let code = |part: &str| tool.pointer(&format!("/{part}/error")).and_then(Value::as_str).map(short_code);
        let error = code("hooks").or_else(|| code("mcp"));
        let state = state.to_string();
        Some((name, ToolAnswer { state, own_mcp_entry, hooks_on, mcp_on, error, minimum, include_personal_details, custom_options }))
    });
    Some(answers.collect())
}

pub(super) fn status_files_for_tool(stdout: &str, wanted: &str) -> Option<Vec<PathBuf>> {
    let status: Value = serde_json::from_str(stdout.trim()).ok()?;
    if status.get("format")?.as_u64()? != STATUS_FORMAT {
        return None;
    }
    let tools = status.get("tools")?.as_array()?;
    let Some(tool) = tools.iter().find(|tool| tool.get("tool").and_then(Value::as_str) == Some(wanted)) else {
        return Some(Vec::new());
    };
    Some(["hooks", "mcp"]
        .into_iter()
        .filter_map(|part| tool.pointer(&format!("/{part}/file")).and_then(Value::as_str))
        .map(PathBuf::from)
        .collect())
}

/// Guard's error codes are short words. Anything longer isn't shown.
pub(super) fn short_code(code: &str) -> String {
    let plain = code.len() <= 40 && code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if plain {
        code.to_string()
    } else {
        "error".to_string()
    }
}

// ---------- Putting it together ----------

fn kind_word(kind: GuardKind) -> &'static str {
    match kind {
        GuardKind::HooksAndMcp => "hooks-and-mcp",
        GuardKind::McpOnly => "mcp-only",
        GuardKind::Link => "link",
    }
}

fn rows(editors: &[Editor], roots: &Roots, answers: Option<&[(String, ToolAnswer)]>, failed: bool) -> Vec<EditorRow> {
    let rows = editors
        .iter()
        .map(|editor| EditorRow {
            id: editor.id.clone(),
            name: editor.name.clone(),
            kind: kind_word(editor.guard),
            found: find_editors::find(editor, roots),
            state: None,
            own_mcp_entry: false,
            hooks_on: false,
            mcp_on: false,
            minimum: None,
            include_personal_details: false,
            custom_options: false,
            settings_elsewhere: editor.id == "claude" && settings_elsewhere::from_environment(),
            guard_gone: false,
            error: None,
        })
        .collect();
    rows_with_answers(rows, answers, failed)
}

fn rows_with_answers(
    mut rows: Vec<EditorRow>,
    answers: Option<&[(String, ToolAnswer)]>,
    failed: bool,
) -> Vec<EditorRow> {
    for row in &mut rows {
        let asks_guard = row.kind != "link" && row.found.any();
        let answer = answers
            .filter(|_| asks_guard)
            .and_then(|answers| answers.iter().find(|(tool, _)| *tool == row.id))
            .map(|(_, answer)| answer);
        if let Some(answer) = answer {
            row.state = Some(answer.state.clone());
            row.own_mcp_entry = answer.own_mcp_entry;
            row.hooks_on = answer.hooks_on;
            row.mcp_on = answer.mcp_on;
            row.minimum = answer.minimum.clone();
            row.include_personal_details = answer.include_personal_details;
            row.custom_options = answer.custom_options;
            row.error = answer.error.clone();
        } else if asks_guard && failed {
            row.error = Some("guard-failed".to_string());
        }
    }
    rows
}

fn line(readiness: Readiness, version: Option<String>) -> GuardLine {
    GuardLine { readiness, version }
}

/// The line when Node and Guard are both there.
pub(super) fn ready_line() -> GuardLine {
    line(Readiness::Ready, None)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NodeVersionCheck {
    NewEnough,
    TooOld,
    TimedOut,
    Unavailable,
}

fn node_is_new_enough(run: &Result<Finished, RunError>) -> NodeVersionCheck {
    let Ok(finished) = run else {
        return NodeVersionCheck::Unavailable;
    };
    if finished.timed_out {
        return NodeVersionCheck::TimedOut;
    }
    if finished.exit_code != Some(0) {
        return NodeVersionCheck::Unavailable;
    }
    let Some((major, _, _)) = find_node_and_guard::version_numbers(&finished.stdout) else {
        return NodeVersionCheck::Unavailable;
    };
    if major >= MIN_NODE_MAJOR {
        NodeVersionCheck::NewEnough
    } else {
        NodeVersionCheck::TooOld
    }
}

/// Node and the Guard beside it, both new enough to run.
pub(super) struct Ready {
    pub node: PathBuf,
    pub guard: Guard,
}

struct FindSnapshot {
    roots: Roots,
    rows: Vec<EditorRow>,
    node: Option<PathBuf>,
    guard: Option<GuardSearch>,
}

fn find_snapshot(editors: Vec<Editor>, roots: Roots) -> FindSnapshot {
    let rows = rows(&editors, &roots, None, false);
    let node = find_node_and_guard::find_node(&roots.path_folders);
    let guard = node
        .as_ref()
        .map(|node| find_node_and_guard::find_guard(node, &roots.path_folders, &roots.app_data));
    FindSnapshot { roots, rows, node, guard }
}

/// A child that runs `node` with `args` for this user, or for a dk check's fixture home.
pub(super) fn child<'a>(node: &'a Path, args: &'a [&'a OsStr], roots: &'a Roots, limit: Duration) -> Child<'a> {
    Child {
        node,
        args,
        home: &roots.home,
        path_folders: &roots.path_folders,
        limit,
        app_folders: Some((&roots.app_data, &roots.local_app_data)),
    }
}

/// Finds Node and Guard and checks both are new enough, or gives the line the card shows instead.
pub(super) fn find_ready(
    roots: &Roots,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> Result<Ready, GuardLine> {
    let Some(node) = find_node_and_guard::find_node(&roots.path_folders) else {
        return Err(line(Readiness::NoNode, None));
    };
    let version_args = [OsStr::new("--version")];
    let version_run = run(&child(&node, &version_args, roots, VERSION_LIMIT));
    match node_is_new_enough(&version_run) {
        NodeVersionCheck::NewEnough => {}
        NodeVersionCheck::TooOld => return Err(line(Readiness::NodeTooOld, None)),
        NodeVersionCheck::TimedOut => return Err(line(Readiness::NodeTimedOut, None)),
        NodeVersionCheck::Unavailable => return Err(line(Readiness::NoNode, None)),
    }
    match find_node_and_guard::find_guard(&node, &roots.path_folders, &roots.app_data) {
        GuardSearch::Found(guard) => Ok(Ready { node, guard }),
        GuardSearch::TooOld(version) => Err(line(Readiness::GuardTooOld, Some(version))),
        GuardSearch::Missing => Err(line(Readiness::NoGuard, None)),
    }
}

/// How long the folder and program look may take before the card says it timed out.
const FIND_BUDGET: Duration = Duration::from_secs(10);

/// Everything the card shows. `run` starts node, so a test can stand in for it.
#[cfg(test)]
pub fn collect(editors: &[Editor], roots: &Roots, run: &dyn Fn(&Child) -> Result<Finished, RunError>) -> EditorsStatus {
    let _one_at_a_time = one_run_at_a_time();
    let editors = editors.to_vec();
    let roots = roots.clone();
    collect_with_find_budget(FIND_BUDGET, move || find_snapshot(editors, roots), run)
}

fn run_find_before_budget<T: Send + 'static>(budget: Duration, find: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let found = find();
        let _ = send.send(found);
    });
    receive_before_budget(&receive, budget)
}

fn collect_with_find_budget(
    budget: Duration,
    find: impl FnOnce() -> FindSnapshot + Send + 'static,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> EditorsStatus {
    run_find_before_budget(budget, find).map_or_else(timed_out_find, |snapshot| collect_snapshot(snapshot, run))
}

fn collect_snapshot(
    FindSnapshot { roots, rows, node, guard }: FindSnapshot,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> EditorsStatus {
    let Some(node) = node else {
        return EditorsStatus { guard: line(Readiness::NoNode, None), editors: rows, find_timed_out: false };
    };
    let version_args = [OsStr::new("--version")];
    let version_run = run(&child(&node, &version_args, &roots, VERSION_LIMIT));
    match node_is_new_enough(&version_run) {
        NodeVersionCheck::NewEnough => {}
        NodeVersionCheck::TooOld => {
            return EditorsStatus { guard: line(Readiness::NodeTooOld, None), editors: rows, find_timed_out: false }
        }
        NodeVersionCheck::TimedOut => {
            return EditorsStatus { guard: line(Readiness::NodeTimedOut, None), editors: rows, find_timed_out: false }
        }
        NodeVersionCheck::Unavailable => {
            return EditorsStatus { guard: line(Readiness::NoNode, None), editors: rows, find_timed_out: false }
        }
    }
    let Some(guard) = guard else {
        return EditorsStatus { guard: line(Readiness::NoGuard, None), editors: rows, find_timed_out: false };
    };
    match guard {
        GuardSearch::TooOld(version) => {
            EditorsStatus { guard: line(Readiness::GuardTooOld, Some(version)), editors: rows, find_timed_out: false }
        }
        GuardSearch::Missing => EditorsStatus { guard: line(Readiness::NoGuard, None), editors: rows, find_timed_out: false },
        GuardSearch::Found(guard) => {
            collect_with_rows(rows, &roots, &Ready { node, guard }, run)
        }
    }
}

pub(super) fn without_ready(editors: &[Editor], roots: &Roots, guard: GuardLine) -> EditorsStatus {
    EditorsStatus { guard, editors: rows(editors, roots, None, false), find_timed_out: false }
}

pub(super) fn collect_with_ready(
    editors: &[Editor],
    roots: &Roots,
    ready: &Ready,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> EditorsStatus {
    collect_with_rows(rows(editors, roots, None, false), roots, ready, run)
}

fn collect_with_rows(
    rows: Vec<EditorRow>,
    roots: &Roots,
    ready: &Ready,
    run: &dyn Fn(&Child) -> Result<Finished, RunError>,
) -> EditorsStatus {
    let args = [ready.guard.script.as_os_str(), OsStr::new("status"), OsStr::new("--json")];
    let status_run = run(&child(&ready.node, &args, roots, GUARD_LIMIT));
    let answers = status_run
        .ok()
        .filter(|finished| finished.exit_code == Some(0))
        .and_then(|finished| tool_answers(&finished.stdout));
    let readiness = if answers.is_some() { Readiness::Ready } else { Readiness::GuardFailed };
    EditorsStatus {
        guard: line(readiness, Some(ready.guard.version.clone())),
        editors: rows_with_answers(rows, answers.as_deref(), answers.is_none()),
        find_timed_out: false,
    }
}

fn timed_out_find() -> EditorsStatus {
    EditorsStatus { guard: line(Readiness::GuardFailed, None), editors: Vec::new(), find_timed_out: true }
}

fn mark_guard_gone(status: &mut EditorsStatus, record: &Value) {
    for row in &mut status.editors {
        row.guard_gone = if row.state.as_deref() == Some("not-set-up") {
            false
        } else {
            super::switched_on_record::guard_is_gone(record, &row.id, Path::is_file)
        };
    }
}

// ---------- Whose folders ----------

/// This user's folders. A dk-test-app build can point them at a fixture home (CLOTR_EDITORS_HOME) and a
/// fixture PATH (CLOTR_EDITORS_PATH), the way CLOTR_EXT_LOCALAPPDATA points the extension check.
pub(super) fn roots() -> Roots {
    #[cfg(feature = "dk-test-app")]
    if let Some(home) = std::env::var_os("CLOTR_EDITORS_HOME").map(PathBuf::from) {
        let raw_path = std::env::var_os("CLOTR_EDITORS_PATH")
            .or_else(|| std::env::var_os("PATH"))
            .unwrap_or_default();
        return Roots {
            app_data: home.join("AppData").join("Roaming"),
            local_app_data: home.join("AppData").join("Local"),
            home,
            program_files: vec![],
            editor_path_folders: find_node_and_guard::absolute_editor_path_folders(&raw_path),
            path_folders: find_node_and_guard::absolute_path_folders(&raw_path),
        };
    }
    Roots::of_this_user()
}

// ---------- The Tauri command ----------

/// The card's rows, worked out off the window's thread so a slow or stuck Guard never freezes the window.
#[tauri::command]
pub(crate) async fn editors_status(window: WebviewWindow, clotr: State<'_, Arc<Clotr>>) -> Result<EditorsStatus, String> {
    only(&window, "main")?;
    let task = tauri::async_runtime::spawn_blocking(|| {
        let _one_at_a_time = one_run_at_a_time();
        collect_with_find_budget(
            FIND_BUDGET,
            || find_snapshot(editor_list::built_in(), roots()),
            &run_guard::run,
        )
    });
    let mut status = task.await.map_err(|_| "editors-failed".to_string())?;
    let record = {
        let mut store = lock(&clotr.store);
        let mut record = store.coding_editors_record();
        if status.guard.readiness == Readiness::Ready {
            let original = record.clone();
            for row in status.editors.iter().filter(|row| row.state.as_deref() == Some("not-set-up")) {
                record = super::switched_on_record::forget(&record, &row.id);
            }
            if record != original {
                store
                    .set_coding_editors_record(&record)
                    .map_err(|_| "editors-failed".to_string())?;
            }
        }
        record
    };
    mark_guard_gone(&mut status, &record);
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    // ---------- A made-up PC with Node and Guard ----------

    struct FakePc {
        top: PathBuf,
        roots: Roots,
    }

    impl FakePc {
        fn new(name: &str, guard_version: Option<&str>) -> FakePc {
            let top = std::env::temp_dir().join(format!("clotr-editor-status-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&top);
            let home = top.join("home");
            let nodejs = top.join("nodejs");
            let app_data = home.join("AppData").join("Roaming");
            std::fs::create_dir_all(home.join(".claude")).unwrap();
            std::fs::create_dir_all(home.join(".cline")).unwrap();
            std::fs::create_dir_all(&nodejs).unwrap();
            std::fs::write(nodejs.join("node.exe"), b"made up").unwrap();
            if let Some(version) = guard_version {
                let package = app_data.join("npm").join("node_modules").join("clotr-guard");
                std::fs::create_dir_all(package.join("bin")).unwrap();
                let text = format!("{{\"name\":\"clotr-guard\",\"version\":\"{version}\"}}");
                std::fs::write(package.join("package.json"), text).unwrap();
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
    }

    impl Drop for FakePc {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.top);
        }
    }

    fn answered(stdout: &str) -> Result<Finished, RunError> {
        Ok(Finished { exit_code: Some(0), stdout: stdout.into(), stderr: String::new(), timed_out: false })
    }

    /// A stand-in node: a version for `--version`, and `status` for anything else.
    fn stand_in(version: &'static str, status: &'static str) -> impl Fn(&Child) -> Result<Finished, RunError> {
        move |child: &Child| {
            if child.args.first() == Some(&OsStr::new("--version")) {
                return answered(version);
            }
            assert_eq!(&child.args[1..], [OsStr::new("status"), OsStr::new("--json")]);
            assert!(child.args[0].to_string_lossy().ends_with(r"clotr-guard\bin\clotr-guard.js"));
            answered(status)
        }
    }

    const STATUS: &str = r#"{"format":1,"guard":{"version":"0.1.6"},"tools":[
        {"tool":"claude","state":"set-up","hooks":{"error":null,"entries":[]},"mcp":{"entry":{"ours":true}}},
        {"tool":"cursor","state":"not-set-up","hooks":null,"mcp":null},
        {"tool":"cline","state":"not-set-up","hooks":null,"mcp":{"entry":{"ours":false}}}]}"#;

    fn row<'a>(status: &'a EditorsStatus, id: &str) -> &'a EditorRow {
        status.editors.iter().find(|row| row.id == id).unwrap()
    }

    #[test]
    fn a_remembered_missing_guard_is_carried_by_its_editor_row() {
        let pc = FakePc::new("guard-gone-row", None);
        let editors = editor_list::built_in();
        let mut status = without_ready(&editors, &pc.roots, line(Readiness::NoGuard, None));
        let record = serde_json::json!({"editors":[{
            "id":"claude",
            "node":pc.roots.home.join("node.exe").to_string_lossy(),
            "guard":pc.roots.home.join("clotr-guard.js").to_string_lossy()
        }]});
        mark_guard_gone(&mut status, &record);
        assert!(row(&status, "claude").guard_gone);
        assert!(!row(&status, "codex").guard_gone);
    }

    // ---------- Every line of question 2 ----------

    #[test]
    fn found_editors_get_guards_state_and_others_get_none() {
        let pc = FakePc::new("ready", Some("0.1.6"));
        let status = collect(&editor_list::built_in(), &pc.roots, &stand_in("v24.15.0\n", STATUS));
        assert_eq!(status.guard, line(Readiness::Ready, Some("0.1.6".into())));
        assert_eq!(row(&status, "claude").state.as_deref(), Some("set-up"));
        assert_eq!(row(&status, "claude").kind, "hooks-and-mcp");
        assert!(row(&status, "claude").found.used);
        // Cursor isn't on this PC, so its row says nothing about Guard even though Guard answered for it.
        assert_eq!(row(&status, "cursor").state, None);
        assert!(!row(&status, "cursor").found.any());
        assert_eq!(row(&status, "cline").kind, "mcp-only");
        assert!(row(&status, "cline").own_mcp_entry);
        assert_eq!(status.editors.len(), 9);
    }

    #[test]
    fn no_node_on_path_gives_the_node_line() {
        let pc = FakePc::new("no-node", Some("0.1.6"));
        let mut roots = pc.roots.clone();
        roots.path_folders.clear();
        let never = |_: &Child| -> Result<Finished, RunError> { panic!("nothing runs without node") };
        let status = collect(&editor_list::built_in(), &roots, &never);
        assert_eq!(status.guard.readiness, Readiness::NoNode);
        assert!(status.editors.iter().all(|row| row.state.is_none() && row.error.is_none()));
        assert!(row(&status, "claude").found.used, "the editors are still listed");
    }

    #[test]
    fn an_old_node_gives_its_own_line() {
        let pc = FakePc::new("old-node", Some("0.1.6"));
        let status = collect(&editor_list::built_in(), &pc.roots, &stand_in("v18.20.0", STATUS));
        assert_eq!(status.guard.readiness, Readiness::NodeTooOld);
    }

    #[test]
    fn a_node_version_run_that_times_out_gets_its_own_readiness() {
        let pc = FakePc::new("slow-node", Some("0.1.6"));
        let run = |child: &Child| {
            assert_eq!(child.args.first(), Some(&OsStr::new("--version")));
            Ok(Finished {
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                timed_out: true,
            })
        };
        let line = match find_ready(&pc.roots, &run) {
            Err(line) => line,
            Ok(_) => panic!("a timed-out Node cannot be ready"),
        };
        assert_eq!(format!("{:?}", line.readiness), "NodeTimedOut");
    }

    #[test]
    fn both_locales_have_a_line_for_a_slow_node() {
        let en: Value = serde_json::from_str(include_str!("../../../../locales/en.json")).unwrap();
        let es: Value = serde_json::from_str(include_str!("../../../../locales/es.json")).unwrap();
        for locale in [&en, &es] {
            assert!(locale.get("ce.nodeTimedOut").and_then(Value::as_str).is_some());
        }
    }

    #[test]
    fn a_stricter_guard_setup_is_recognized_from_status() {
        let high = serde_json::json!({"hooks":{"entries":[{"minimum":"high","includePersonalDetails":false}]}});
        let personal = serde_json::json!({"hooks":{"entries":[{"minimum":"medium","includePersonalDetails":true}]}});
        let ordinary = serde_json::json!({"hooks":{"entries":[{"minimum":"medium","includePersonalDetails":false}]}});
        assert!(has_non_default_options(&high));
        assert!(has_non_default_options(&personal));
        assert!(!has_non_default_options(&ordinary));
    }

    #[test]
    fn a_find_result_arriving_within_its_budget_is_kept() {
        let (send, receive) = std::sync::mpsc::channel();
        let sender = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(10));
            send.send("found").unwrap();
        });
        assert_eq!(receive_before_budget(&receive, Duration::from_secs(1)), Some("found"));
        sender.join().unwrap();
    }

    #[test]
    fn a_find_sender_that_never_answers_returns_within_its_budget() {
        let (send, receive) = std::sync::mpsc::channel::<()>();
        let sender = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            drop(send);
        });
        let started = std::time::Instant::now();
        assert!(receive_before_budget(&receive, Duration::from_millis(100)).is_none());
        assert!(started.elapsed() < Duration::from_millis(400), "the receive exceeded its 100 ms budget");
        sender.join().unwrap();
    }

    #[test]
    fn a_folder_look_that_never_returns_ends_at_its_budget() {
        let (release, wait) = std::sync::mpsc::channel();
        let sender = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            release.send(()).unwrap();
        });
        let started = std::time::Instant::now();
        let found = run_find_before_budget(Duration::from_millis(100), move || {
            let _ = wait.recv();
            true
        });
        let elapsed = started.elapsed();
        sender.join().unwrap();
        assert!(found.is_none(), "a find that did not answer is timed out");
        assert!(elapsed < Duration::from_millis(400), "the folder look exceeded its 100 ms budget");
    }

    #[test]
    fn a_status_whose_find_never_returns_ends_at_the_budget_as_timed_out() {
        let pc = FakePc::new("stuck-find", Some("0.1.6"));
        let roots = pc.roots.clone();
        let (release, wait) = std::sync::mpsc::channel();
        let sender = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            release.send(()).unwrap();
        });
        let run = |_: &Child| -> Result<Finished, RunError> { panic!("no Guard run starts after a timed-out find") };
        let started = std::time::Instant::now();
        let status = collect_with_find_budget(
            Duration::from_millis(100),
            move || {
                let _ = wait.recv();
                find_snapshot(editor_list::built_in(), roots)
            },
            &run,
        );
        let elapsed = started.elapsed();
        sender.join().unwrap();
        assert!(status.find_timed_out, "a find past its budget gives the timed-out status");
        assert!(elapsed < Duration::from_millis(400), "the status waited past its 100 ms budget");
    }

    #[test]
    fn the_cards_find_budget_is_ten_seconds() {
        assert_eq!(FIND_BUDGET, Duration::from_secs(10));
    }

    #[test]
    fn a_guard_status_read_can_take_twelve_seconds_and_still_return_full_rows() {
        let pc = FakePc::new("slow-status", Some("0.1.6"));
        let roots = pc.roots.clone();
        let run = |child: &Child| {
            if child.args.first() == Some(&OsStr::new("--version")) {
                return answered("v24.15.0");
            }
            assert_eq!(child.limit, GUARD_LIMIT);
            std::thread::sleep(Duration::from_secs(12));
            answered(STATUS)
        };
        let status = collect_with_find_budget(
            Duration::from_secs(10),
            move || find_snapshot(editor_list::built_in(), roots),
            &run,
        );
        assert_eq!(status.guard.readiness, Readiness::Ready);
        assert_eq!(row(&status, "claude").state.as_deref(), Some("set-up"));
    }

    #[test]
    fn no_guard_gives_the_install_line() {
        let pc = FakePc::new("no-guard", None);
        let status = collect(&editor_list::built_in(), &pc.roots, &stand_in("v24.15.0", STATUS));
        assert_eq!(status.guard, line(Readiness::NoGuard, None));
    }

    #[test]
    fn an_old_guard_gives_the_too_old_line_and_isnt_run() {
        let pc = FakePc::new("old-guard", Some("0.1.3"));
        let status = collect(&editor_list::built_in(), &pc.roots, &stand_in("v24.15.0", "not json"));
        assert_eq!(status.guard, line(Readiness::GuardTooOld, Some("0.1.3".into())));
        assert!(status.editors.iter().all(|row| row.state.is_none()));
    }

    #[test]
    fn an_answer_in_another_format_or_not_json_is_guard_failed() {
        let pc = FakePc::new("bad-answer", Some("0.1.6"));
        for answer in ["not json", r#"{"format":2,"tools":[]}"#, ""] {
            let status = collect(&editor_list::built_in(), &pc.roots, &stand_in("v24.15.0", answer));
            assert_eq!(status.guard.readiness, Readiness::GuardFailed, "{answer}");
            assert_eq!(row(&status, "claude").error.as_deref(), Some("guard-failed"));
            assert_eq!(row(&status, "cursor").error, None, "an editor that isn't here shows no error");
        }
    }

    #[test]
    fn guards_error_code_reaches_the_row_and_an_odd_state_is_an_error() {
        let answer = r#"{"format":1,"tools":[
            {"tool":"claude","state":"error","hooks":{"error":"settings-jsonc","entries":[]},"mcp":null},
            {"tool":"cline","state":"made-up-state","hooks":null,"mcp":{"error":"a very long message that is not a code"}}]}"#;
        let answers = tool_answers(answer).unwrap();
        assert_eq!(answers[0].1.error.as_deref(), Some("settings-jsonc"));
        assert_eq!(answers[1].1.state, "error");
        assert_eq!(answers[1].1.error.as_deref(), Some("error"));
    }

    #[test]
    fn a_partly_set_up_row_says_which_part_is_on() {
        let answer = r#"{"format":1,"tools":[
            {"tool":"claude","state":"partly-set-up","hooks":{"error":null,"entries":[{}]},"mcp":{"entry":null}},
            {"tool":"cursor","state":"partly-set-up","hooks":{"error":null,"entries":[]},"mcp":{"entry":{"ours":true}}},
            {"tool":"codex","state":"not-set-up","hooks":null,"mcp":{"entry":{"ours":false}}}]}"#;
        let answers = tool_answers(answer).unwrap();
        let parts: Vec<(bool, bool)> = answers.iter().map(|(_, answer)| (answer.hooks_on, answer.mcp_on)).collect();
        assert_eq!(parts, [(true, false), (false, true), (false, false)], "a person's own entry isn't Guard's");
    }

    // ---------- A node that never exits ----------

    #[test]
    fn a_status_run_that_never_ends_is_killed_and_the_rows_show_an_error() {
        let pc = FakePc::new("hang", Some("0.1.6"));
        let node = pc.roots.path_folders[0].join("node.exe");
        std::fs::copy(std::env::current_exe().unwrap(), &node).unwrap();
        let helper = "coding_editors::run_guard::tests::helper_never_exits";
        let hang_args = ["--exact", helper, "--ignored", "--nocapture"].map(OsStr::new);
        // The version check answers at once. The status run is the real runner on a program that never ends.
        let real_runner_that_hangs = |child: &Child| {
            if child.args.first() == Some(&OsStr::new("--version")) {
                return answered("v24.15.0");
            }
            assert_eq!(child.limit, GUARD_LIMIT);
            run_guard::run(&Child { args: &hang_args, ..child.clone() })
        };
        let started = std::time::Instant::now();
        let status = collect(&editor_list::built_in(), &pc.roots, &real_runner_that_hangs);
        assert!(started.elapsed() < GUARD_LIMIT + std::time::Duration::from_secs(5));
        assert_eq!(status.guard.readiness, Readiness::GuardFailed);
        assert_eq!(row(&status, "claude").error.as_deref(), Some("guard-failed"));
        assert!(wait_until_removable(&node), "the stand-in node still runs after the limit");
    }

    fn wait_until_removable(file: &Path) -> bool {
        for _ in 0..50 {
            if std::fs::remove_file(file).is_ok() {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        false
    }

    #[test]
    fn timeout_status_uses_the_card_field_name() {
        let status = EditorsStatus {
            guard: GuardLine { readiness: Readiness::GuardFailed, version: None },
            editors: vec![],
            find_timed_out: true,
        };
        let value = serde_json::to_value(status).unwrap();
        assert_eq!(value.get("findTimedOut"), Some(&Value::Bool(true)));
    }

    // ---------- This PC ----------

    /// The card's answer for the PC it runs on, the same call the window makes. It only checks that files
    /// exist and runs `node --version`, plus the global Guard's `status --json` when that Guard is new
    /// enough. Run it by hand with `--ignored --nocapture`.
    #[test]
    #[ignore = "reads this PC's own folders; run by hand"]
    fn prints_this_pcs_answer() {
        let status = collect(&editor_list::built_in(), &Roots::of_this_user(), &run_guard::run);
        println!("{}", serde_json::to_string_pretty(&status).unwrap());
    }
}
