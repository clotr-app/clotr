"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { mcpSettingsPath } = require("../apps/guard/lib/setup/mcp-settings-paths.js");
const { toolSettingsPath } = require("../apps/guard/lib/setup/assistant-settings-paths.js");
const { updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const { updateMcpSettings } = require("../apps/guard/lib/setup/mcp-settings.js");

// Save as remove reaches the original path, then again after it moves.
function removeDuringSave(file, remove, saved, newer) {
  const { renameSync, unlinkSync } = fs;
  let fired = false;
  function save(contents) {
    fs.writeFileSync(`${file}.editor-save`, contents);
    renameSync(`${file}.editor-save`, file);
  }
  fs.renameSync = (from, to) => {
    const moving = from === file && !fired;
    if (moving) {
      fired = true;
      save(saved);
    }
    renameSync(from, to);
    if (moving && newer) save(newer);
  };
  fs.unlinkSync = (target) => {
    if (target === file && !fired) {
      fired = true;
      save(saved);
    }
    unlinkSync(target);
    if (target === file && newer) save(newer);
  };
  try {
    remove();
  } finally {
    fs.renameSync = renameSync;
    fs.unlinkSync = unlinkSync;
  }
  assert.ok(fired, "the save landed at the original path when remove acted");
}

function countSave(counts, file, text, bytesAtPath, bytesBesideIt, beforeMove) {
  if (bytesAtPath === text) {
    counts[beforeMove ? "restored" : "kept"] += 1;
  } else if (bytesBesideIt.includes(text)) {
    counts.kept += 1;
  } else {
    counts[fs.existsSync(file) && !beforeMove ? "overwritten" : "deleted"] += 1;
  }
}

const settings = [
  {
    name: "Claude hook settings",
    file: (home) => toolSettingsPath("claude", { home }),
    update: (home, remove = false) => updateSettings("claude", { home, platform: "linux", remove }),
    contents: (i) => `{"theme":"demo-${i}"}\n`,
  },
  {
    name: "Codex MCP settings",
    file: (home) => mcpSettingsPath("codex", { home }),
    update: (home, remove = false) => updateMcpSettings("codex", { home, remove }),
    contents: (i) => `model = "demo-${i}"\n`,
  },
];

for (const tool of settings) {
  test(`${tool.name}: keeps saves that land as remove acts on the original path`, (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-remove-save-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const counts = { deleted: 0, overwritten: 0, kept: 0, restored: 0 };
    for (let i = 0; i < 1000; i += 1) {
      const home = path.join(root, String(i));
      const file = tool.file(home);
      tool.update(home);
      const saved = tool.contents(i);
      const newer = i % 2 ? tool.contents(i + 1000) : null;
      removeDuringSave(file, () => tool.update(home, true), saved, newer);
      const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
      const folder = path.dirname(file);
      const beside = fs
        .readdirSync(folder)
        .filter((name) => name.startsWith(`${path.basename(file)}.clotr-guard.kept-`))
        .map((name) => fs.readFileSync(path.join(folder, name), "utf8"));
      countSave(counts, file, saved, current, beside, true);
      if (newer) countSave(counts, file, newer, current, [], false);
      fs.rmSync(home, { recursive: true, force: true });
    }
    t.diagnostic(`${tool.name} (1000 runs, 1500 saves): ${JSON.stringify(counts)}`);
    assert.deepEqual(counts, { deleted: 0, overwritten: 0, kept: 1000, restored: 500 });
  });
}
