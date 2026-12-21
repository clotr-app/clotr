//! The small record of which editors Clotr last switched on.

use serde_json::{json, Value};
use crate::saved_data::store_file::clean_coding_editors_record;
use std::path::Path;

pub fn updated(record: &Value, id: &str, node: Option<&Path>, guard: Option<&Path>) -> Value {
    let mut next = forget(record, id);
    if let (Some(node), Some(guard)) = (node, guard) {
        let editors = next.get_mut("editors").and_then(Value::as_array_mut);
        if let Some(editors) = editors {
            editors.push(json!({ "id": id, "node": node.to_string_lossy(), "guard": guard.to_string_lossy() }));
        }
    }
    next
}

pub fn forget(record: &Value, id: &str) -> Value {
    let mut editors = clean_coding_editors_record(Some(record))
        .and_then(|clean| clean.get("editors").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    editors.retain(|entry| entry.get("id").and_then(Value::as_str) != Some(id));
    json!({ "editors": editors })
}

pub fn guard_is_gone(record: &Value, id: &str, exists: impl Fn(&Path) -> bool) -> bool {
    clean_coding_editors_record(Some(record))
        .and_then(|clean| clean.get("editors").and_then(Value::as_array).cloned())
        .unwrap_or_default()
        .iter()
        .find(|entry| entry.get("id").and_then(Value::as_str) == Some(id))
        .and_then(|entry| {
            Some((entry.get("node")?.as_str()?, entry.get("guard")?.as_str()?))
        })
        .is_some_and(|(node, guard)| {
            let node_exists = exists(Path::new(node));
            let guard_exists = exists(Path::new(guard));
            !node_exists || !guard_exists
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_remembered_guard_missing_from_disk_marks_its_editor() {
        let record = json!({"editors":[{"id":"claude","node":"C:\\Program Files\\nodejs\\node.exe","guard":"C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js"}]});
        assert!(guard_is_gone(&record, "claude", |_| false));
        assert!(!guard_is_gone(&record, "codex", |_| false));
        assert_eq!(forget(&record, "claude"), json!({"editors":[]}));
    }
}
