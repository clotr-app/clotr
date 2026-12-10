"use strict";
// A settings file that setup made, because the tool had none, stays on remove with Guard's entries taken out,
// as 0.1.4 does: `{}`, or Cursor's `{"version": 1}`. Remove never deletes a settings file. Cline's hooks are
// Guard's own scripts, so they go. Made-up homes only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const { toolSettingsPath } = require("../apps/guard/lib/setup/assistant-settings-paths.js");

// What a remove leaves in a home that had no settings file before setup.
const LEFT_AFTER_REMOVE = {
  claude: { ".claude/settings.json": "{}\n" },
  cursor: { ".cursor/hooks.json": '{\n  "version": 1\n}\n' },
  gemini: { ".gemini/settings.json": "{}\n" },
  codex: { ".codex/hooks.json": "{}\n" },
  windsurf: { ".codeium/windsurf/hooks.json": "{}\n" },
  cline: {},
};

// ---------- Helpers ----------

// Every file under a folder, as relative path and contents, so a test can compare a whole home.
function filesUnder(root) {
  const found = {};
  function walk(folder) {
    for (const name of fs.readdirSync(folder)) {
      const full = path.join(folder, name);
      if (fs.lstatSync(full).isDirectory()) walk(full);
      else found[path.relative(root, full)] = fs.readFileSync(full, "utf8");
    }
  }
  walk(root);
  return found;
}

function withHome(run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-guard-no-file-"));
  try {
    run(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// Paths in the form filesUnder gives them on this system.
function onThisSystem(files) {
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [path.join(...name.split("/")), text]));
}

// ---------- No file, setup, remove, Guard's entries gone ----------

for (const [tool, left] of Object.entries(LEFT_AFTER_REMOVE)) {
  test(`${tool}: setup then remove on a home with no settings file keeps the file without Guard`, () => {
    withHome((home) => {
      const setup = updateSettings(tool, { home, platform: "linux" });
      assert.equal(setup.changed, true);
      assert.notDeepEqual(filesUnder(home), {});
      const removed = updateSettings(tool, { home, platform: "linux", remove: true });
      assert.equal(removed.changed, true);
      assert.deepEqual(filesUnder(home), onThisSystem(left));
    });
  });
}

test("windsurf for JetBrains: setup then remove keeps the file without Guard", () => {
  withHome((home) => {
    updateSettings("windsurf", { home, windsurfJetBrains: true });
    updateSettings("windsurf", { home, windsurfJetBrains: true, remove: true });
    assert.deepEqual(filesUnder(home), onThisSystem({ ".codeium/hooks.json": "{}\n" }));
  });
});

// ---------- Files the person made stay ----------

const PERSON_FILES = {
  claude: "{}\n",
  cursor: '{\n  "version": 1\n}\n',
  gemini: "{}",
  codex: "{}\n",
  windsurf: "{}\n",
};

for (const [tool, contents] of Object.entries(PERSON_FILES)) {
  test(`${tool}: a near-empty file the person made comes back as it was`, () => {
    withHome((home) => {
      const file = toolSettingsPath(tool, { home });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, contents);
      updateSettings(tool, { home });
      updateSettings(tool, { home, remove: true });
      assert.deepEqual(filesUnder(home), { [path.relative(home, file)]: contents });
    });
  });
}

test("a file with the person's settings added after setup stays on remove", () => {
  withHome((home) => {
    const file = toolSettingsPath("claude", { home });
    updateSettings("claude", { home });
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    settings.theme = "dark";
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    updateSettings("claude", { home, remove: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { theme: "dark" });
  });
});

test("a dry run of remove keeps the file setup made", () => {
  withHome((home) => {
    const file = toolSettingsPath("cursor", { home });
    updateSettings("cursor", { home });
    const before = fs.readFileSync(file, "utf8");
    updateSettings("cursor", { home, remove: true, dryRun: true });
    assert.equal(fs.readFileSync(file, "utf8"), before);
  });
});

// Windsurf's project hooks live in .devin.
const PROJECT_LEFT_AFTER_REMOVE = {
  ".claude/settings.json": "{}\n",
  ".codex/hooks.json": "{}\n",
  ".cursor/hooks.json": '{\n  "version": 1\n}\n',
  ".devin/hooks.json": "{}\n",
  ".gemini/settings.json": "{}\n",
};

test("project files setup made stay on remove too, without Guard", () => {
  withHome((root) => {
    const home = path.join(root, "home");
    const cwd = path.join(root, "project");
    fs.mkdirSync(home);
    fs.mkdirSync(cwd);
    for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
      updateSettings(tool, { home, cwd, project: true, env: {} });
      updateSettings(tool, { home, cwd, project: true, env: {}, remove: true });
    }
    assert.deepEqual(filesUnder(cwd), onThisSystem(PROJECT_LEFT_AFTER_REMOVE));
  });
});
