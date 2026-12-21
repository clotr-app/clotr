# Coding editors

The Rust side of the Coding editors card on the Protection screen. It finds the coding editors on this PC, finds
Node and Clotr Guard, and runs `clotr-guard status --json` to show what Guard has set up in each editor. Each
editor's switch runs Guard's `setup` or `remove` with `--mcp`, and Guard does all the writing. It's built only with
the `coding-editors` Cargo feature, which is on by default (`--no-default-features` leaves it out).

The editor list is the shared `coding-editors.json` one folder above this app, and the card is `ui/main-window/coding-editors-card.js`.

| File | What it does |
| --- | --- |
| `editor_list.rs` | Reads the built-in editor list |
| `find_editors.rs` | Looks for each editor's signs on disk: installed, used before, Clotr already in it |
| `find_node_and_guard.rs` | Finds node.exe on PATH and the global Guard package beside it, never a project's copy or npx's |
| `find_node_junction_tests.rs` | Tests that a junction or a `..` on PATH never reaches a package's bin folder |
| `run_guard.rs` | Starts node.exe, and only node.exe, with a small environment, a time limit and a job object |
| `editor_commands.rs` | The `editors_status` command the card calls, run off the window's thread |
| `editor_switch.rs` | `editors_preview` and `editors_set`: an editor id and on or off become fixed words for Guard |
| `package_redirect_check.rs` | After a switch, looks for a copy of each changed file in the package's own folder |
| `plugin_links.rs` | Opens the fixed install page for VS Code or JetBrains plugins |
| `settings_elsewhere.rs` | Checks whether Claude Code settings live outside the usual folder |
| `switched_on_record.rs` | Remembers Clotr's editor setup paths and spots a Guard file that has gone |

`apps/desktop/tools/msix-editor-check.ps1` checks from an installed package where node's writes land.
`apps/desktop/tools/msix-editor-switch-check.ps1` registers the Store package under a test identity, uses its
execution alias and UI Automation to switch Claude Code and Cursor on and off, and checks the real files from
outside the package.

## Testing it

```
cd apps/desktop/src-tauri
cargo test --features coding-editors coding_editors
```

From `apps/desktop`, `node tools/run-cargo.js test` runs everything with the feature on. `cargo test --no-default-features`
runs it with the feature off, which checks the built app has none of this in it.

The packaged switch check needs Developer Mode already on and a try MSIX built with `dk-test-app` and
`coding-editors`. From `apps/desktop`, prepare the feature page, build the try binary and package it, then run the
check:

```
$env:CLOTR_CODING_EDITORS_ENABLED = "true"
node tools/prepare-ui.js
node -e "const t=require('./tools/rust-toolchain');const r=t.cargo(['build','--locked','--profile','try','--features','dk-test-app,coding-editors','--bin','clotr']);process.exit(r.status)"
powershell -NoProfile -ExecutionPolicy Bypass -File tools/msix.ps1 -Profile try
npm run test:msix-editors
```

The check needs Developer Mode already on. It registers an unsigned folder under a test identity, so it needs no
admin rights or certificate.
