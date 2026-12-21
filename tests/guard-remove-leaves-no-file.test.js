"use strict";
// A settings file that setup made, because the tool had none, goes away again on remove. Before this, remove
// left a file holding only `{}`, or Cursor's `{"version": 1}`, that the person never made. Made-up homes only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const { toolSettingsPath } = require("../apps/guard/lib/setup/assistant-settings-paths.js");

const HOOK_TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf", "cline"];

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

// ---------- No file, setup, remove, no file ----------

for (const tool of HOOK_TOOLS) {
  test(`${tool}: setup then remove on a home with no settings file leaves no file`, () => {
    withHome((home) => {
      const setup = updateSettings(tool, { home, platform: "linux" });
      assert.equal(setup.changed, true);
      assert.notDeepEqual(filesUnder(home), {});
      const removed = updateSettings(tool, { home, platform: "linux", remove: true });
      assert.equal(removed.changed, true);
      assert.deepEqual(filesUnder(home), {});
    });
  });
}

test("windsurf for JetBrains: setup then remove leaves no file", () => {
  withHome((home) => {
    updateSettings("windsurf", { home, windsurfJetBrains: true });
    updateSettings("windsurf", { home, windsurfJetBrains: true, remove: true });
    assert.deepEqual(filesUnder(home), {});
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

test("project files setup made go away on remove too", () => {
  withHome((root) => {
    const home = path.join(root, "home");
    const cwd = path.join(root, "project");
    fs.mkdirSync(home);
    fs.mkdirSync(cwd);
    for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
      updateSettings(tool, { home, cwd, project: true, env: {} });
      updateSettings(tool, { home, cwd, project: true, env: {}, remove: true });
      assert.deepEqual(filesUnder(cwd), {}, tool);
    }
  });
});
