"use strict";
// Remove never deletes a settings file, as in 0.1.4. A file setup made stays with Guard's entries taken out,
// and a file the person had stays, even one holding only empty hooks, or `{}` whose backup they deleted.
// Made-up homes only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const { toolSettingsPath } = require("../apps/guard/lib/setup/assistant-settings-paths.js");

// ---------- Helpers ----------

function withHome(run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-guard-own-file-"));
  try {
    run(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function seedFile(home, tool, contents) {
  const file = toolSettingsPath(tool, { home });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
  return file;
}

function textOrNone(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}

// ---------- A file holding only empty hooks ----------

const EMPTY_HOOKS = {
  claude: '{\n  "hooks": {}\n}\n',
  cursor: '{\n  "version": 1,\n  "hooks": {}\n}\n',
  gemini: '{\n  "hooks": {}\n}\n',
  codex: '{"hooks": {}}\n',
  windsurf: '{\n  "hooks": {}\n}\n',
};

for (const [tool, contents] of Object.entries(EMPTY_HOOKS)) {
  test(`${tool}: a file the person made with only empty hooks comes back byte for byte`, () => {
    withHome((home) => {
      const file = seedFile(home, tool, contents);
      updateSettings(tool, { home, platform: "linux" });
      assert.equal(fs.existsSync(`${file}.clotr-guard.bak`), true, "setup keeps a backup of the person's file");
      updateSettings(tool, { home, platform: "linux", remove: true });
      assert.equal(textOrNone(file), contents);
      assert.equal(fs.existsSync(`${file}.clotr-guard.bak`), false);
    });
  });
}

test("claude: empty hook events the person wrote come back byte for byte", () => {
  withHome((home) => {
    const contents = '{\n  "hooks": {\n    "UserPromptSubmit": []\n  }\n}\n';
    const file = seedFile(home, "claude", contents);
    updateSettings("claude", { home, platform: "linux" });
    updateSettings("claude", { home, platform: "linux", remove: true });
    assert.equal(textOrNone(file), contents);
  });
});

// ---------- A near-empty file whose backup the person deleted ----------

const NEAR_EMPTY = {
  claude: "{}\n",
  cursor: '{\n  "version": 1\n}\n',
  gemini: "{}",
  codex: "{}\n",
  windsurf: "{}\n",
};

for (const [tool, contents] of Object.entries(NEAR_EMPTY)) {
  test(`${tool}: a near-empty file the person made stays after its backup is deleted by hand`, () => {
    withHome((home) => {
      const file = seedFile(home, tool, contents);
      updateSettings(tool, { home, platform: "linux" });
      fs.rmSync(`${file}.clotr-guard.bak`);
      updateSettings(tool, { home, platform: "linux", remove: true });
      assert.notEqual(textOrNone(file), null, "the person's file is still there");
      assert.deepEqual(JSON.parse(textOrNone(file)), JSON.parse(contents));
    });
  });
}

// ---------- A file setup made ----------

test("a file setup made stays without Guard on remove even after its backup-free setup ran twice", () => {
  withHome((home) => {
    const file = toolSettingsPath("cursor", { home });
    updateSettings("cursor", { home, platform: "linux" });
    updateSettings("cursor", { home, platform: "linux" });
    updateSettings("cursor", { home, platform: "linux", remove: true });
    assert.equal(textOrNone(file), '{\n  "version": 1\n}\n');
    assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)]);
  });
});

test("a file setup made, then deleted and made again by the person, stays", () => {
  withHome((home) => {
    const file = toolSettingsPath("claude", { home });
    updateSettings("claude", { home, platform: "linux" });
    fs.rmSync(file);
    fs.writeFileSync(file, "{}\n");
    updateSettings("claude", { home, platform: "linux" });
    updateSettings("claude", { home, platform: "linux", remove: true });
    assert.equal(textOrNone(file), "{}\n");
  });
});

// ---------- A file the person made again after deleting setup's ----------

for (const tool of ["claude", "cursor", "codex"]) {
  test(`${tool}: the person's own {} file, made again with its backup deleted, stays on remove`, () => {
    withHome((home) => {
      const file = toolSettingsPath(tool, { home });
      updateSettings(tool, { home, platform: "linux" });
      fs.rmSync(file);
      fs.writeFileSync(file, "{}\n");
      updateSettings(tool, { home, platform: "linux" });
      fs.rmSync(`${file}.clotr-guard.bak`);
      updateSettings(tool, { home, platform: "linux", remove: true });
      assert.notEqual(textOrNone(file), null, "the person's file is still there");
      const settings = JSON.parse(textOrNone(file));
      // Cursor adds version 1 to a file whose backup is gone, as live does.
      if (tool === "cursor") delete settings.version;
      assert.deepEqual(settings, {});
    });
  });
}

test("a file setup made and the tool saved again stays as {} on remove", () => {
  withHome((home) => {
    const file = toolSettingsPath("claude", { home });
    updateSettings("claude", { home, platform: "linux" });
    // The tool saves the same settings again, as a new file.
    const saved = fs.readFileSync(file);
    fs.rmSync(file);
    fs.writeFileSync(file, saved);
    updateSettings("claude", { home, platform: "linux", remove: true });
    assert.equal(textOrNone(file), "{}\n");
  });
});

// ---------- A file system with a coarse clock ----------

// Some file systems keep write times in whole seconds, or in ticks long enough that a file saved
// again right away gets the same time, and a deleted file's number often comes back. This reads
// every file time that way while `run` runs.
const STAT_READERS = ["statSync", "lstatSync", "fstatSync"];
const SECOND_NS = 1000000000n;

function inWholeSeconds(stats) {
  for (const time of ["atime", "mtime", "ctime", "birthtime"]) {
    if (typeof stats[`${time}Ns`] === "bigint") {
      stats[`${time}Ns`] = (stats[`${time}Ns`] / SECOND_NS) * SECOND_NS;
      stats[`${time}Ms`] = stats[`${time}Ns`] / 1000000n;
    } else {
      stats[`${time}Ms`] = Math.floor(stats[`${time}Ms`] / 1000) * 1000;
    }
  }
  return stats;
}

function withWholeSecondTimes(run) {
  const originals = STAT_READERS.map((name) => fs[name]);
  STAT_READERS.forEach((name, index) => {
    fs[name] = (...args) => inWholeSeconds(originals[index](...args));
  });
  try {
    run();
  } finally {
    STAT_READERS.forEach((name, index) => {
      fs[name] = originals[index];
    });
  }
}

test("a file the tool saves again in the same second as setup's write stays as {} on remove", () => {
  withHome((home) => {
    withWholeSecondTimes(() => {
      const file = toolSettingsPath("claude", { home });
      updateSettings("claude", { home, platform: "linux" });
      const saved = fs.readFileSync(file);
      fs.rmSync(file);
      fs.writeFileSync(file, saved);
      updateSettings("claude", { home, platform: "linux", remove: true });
      assert.equal(textOrNone(file), "{}\n");
    });
  });
});

test("a file setup made and nobody saved again stays as {} with a coarse clock", () => {
  withHome((home) => {
    withWholeSecondTimes(() => {
      const file = toolSettingsPath("claude", { home });
      updateSettings("claude", { home, platform: "linux" });
      updateSettings("claude", { home, platform: "linux", remove: true });
      assert.equal(textOrNone(file), "{}\n");
    });
  });
});
