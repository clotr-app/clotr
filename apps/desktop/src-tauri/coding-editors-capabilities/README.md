# Coding editors grant

Tauri reads this folder's grant only in a build with the `coding-editors` Cargo feature (`main.rs` names it in
`generate_context!`). It lets the main window call `editors_status`, `editors_preview` and `editors_set`, and nothing else.

| File | What it does |
| --- | --- |
| `coding-editors.json` | The main window's grant for the card's three commands |

## Testing it

```
cd apps/desktop/src-tauri
cargo test --features coding-editors --test built_feature_gates
```
