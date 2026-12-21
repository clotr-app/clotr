"use strict";
// Remove takes away only a settings file setup made. A file the person had stays, even one holding only
// empty hooks, or `{}` whose backup they deleted. Made-up homes only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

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

// ---------- Setup's own note ----------

test("a file setup made goes on remove even after its backup-free setup ran twice", () => {
  withHome((home) => {
    const file = toolSettingsPath("cursor", { home });
    updateSettings("cursor", { home, platform: "linux" });
    updateSettings("cursor", { home, platform: "linux" });
    updateSettings("cursor", { home, platform: "linux", remove: true });
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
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

// ---------- A note left behind from a file the person deleted ----------

// A Guard that knows no note sets up the person's file and leaves any note where it was.
function setupFromGuardWithoutNote(tool, home, file) {
  const note = `${file}.clotr-guard.made`;
  const aside = `${note}.aside`;
  fs.renameSync(note, aside);
  updateSettings(tool, { home, platform: "linux" });
  fs.renameSync(aside, note);
}

for (const tool of ["claude", "cursor", "codex"]) {
  test(`${tool}: a stale note doesn't make remove delete the person's own {} file`, () => {
    withHome((home) => {
      const file = toolSettingsPath(tool, { home });
      updateSettings(tool, { home, platform: "linux" });
      fs.rmSync(file);
      fs.writeFileSync(file, "{}\n");
      setupFromGuardWithoutNote(tool, home, file);
      assert.equal(fs.existsSync(`${file}.clotr-guard.made`), true, "the stale note is still there");
      fs.rmSync(`${file}.clotr-guard.bak`);
      updateSettings(tool, { home, platform: "linux", remove: true });
      assert.notEqual(textOrNone(file), null, "the person's file is still there");
      const settings = JSON.parse(textOrNone(file));
      // Cursor adds version 1 to a file whose backup is gone, as live does.
      if (tool === "cursor") delete settings.version;
      assert.deepEqual(settings, {});
      assert.equal(fs.existsSync(`${file}.clotr-guard.made`), false, "the stale note is dropped");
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
    assert.equal(fs.existsSync(`${file}.clotr-guard.made`), false);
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

test("a file setup made and nobody saved again is still removed with a coarse clock", () => {
  withHome((home) => {
    withWholeSecondTimes(() => {
      const file = toolSettingsPath("claude", { home });
      updateSettings("claude", { home, platform: "linux" });
      updateSettings("claude", { home, platform: "linux", remove: true });
      assert.equal(textOrNone(file), null);
      assert.equal(fs.existsSync(`${file}.clotr-guard.made`), false);
    });
  });
});

// ---------- A tool's save next to setup's own write ----------

function claudeSettings(home, remove = false) {
  updateSettings("claude", { home, platform: "linux", remove });
}

function unchangedSetupFileIsRemoved(t, home) {
  const control = path.join(home, "control");
  const file = toolSettingsPath("claude", { home: control });
  claudeSettings(control);
  claudeSettings(control, true);
  const exists = fs.existsSync(file);
  t.diagnostic(`unchanged setup file: ${exists ? "kept" : "deleted"}`);
  assert.equal(exists, false);
}

// Save the same bytes as the editor, as soon as Guard publishes its settings.
function saveAfterRename(home) {
  const file = toolSettingsPath("claude", { home });
  const rename = fs.renameSync;
  let toolMtime;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (to !== file) return;
    const saved = `${file}.editor-save`;
    fs.writeFileSync(saved, fs.readFileSync(file));
    fs.utimesSync(saved, 1620000000, 1620000000);
    rename(saved, file);
    toolMtime = fs.statSync(file, { bigint: true }).mtimeNs;
  };
  try {
    claudeSettings(home);
  } finally {
    fs.renameSync = rename;
  }
  assert.equal(typeof toolMtime, "bigint");
  return { file, toolMtime };
}

test("review row 1: setup leaves the time of a tool save after rename alone", (t) => {
  withHome((home) => {
    const { file, toolMtime } = saveAfterRename(home);
    const untouched = fs.statSync(file, { bigint: true }).mtimeNs === toolMtime;
    t.diagnostic(`tool's file time: ${untouched ? "untouched" : "changed"}`);
    assert.equal(untouched, true);
    unchangedSetupFileIsRemoved(t, home);
  });
});

test("review row 2: remove keeps the tool save after rename", (t) => {
  withHome((home) => {
    const { file } = saveAfterRename(home);
    claudeSettings(home, true);
    const after = textOrNone(file);
    t.diagnostic(`tool's file: ${after === null ? "deleted" : "kept"}`);
    assert.equal(after, "{}\n");
    unchangedSetupFileIsRemoved(t, home);
  });
});

// Linux only: the open descriptors that point at a settings file or Guard's temp file.
function openSettingsDescriptors(file) {
  const descriptors = "/proc/self/fd";
  if (!fs.existsSync(descriptors)) return null;
  const directory = path.dirname(file);
  const open = [];
  for (const name of fs.readdirSync(descriptors)) {
    let target;
    try {
      target = fs.readlinkSync(path.join(descriptors, name));
    } catch {
      continue;
    }
    if (target.startsWith(`${directory}${path.sep}`)) open.push(target);
  }
  return open;
}

test("review row 5: a tool's own save right after Guard's rename goes through", (t) => {
  withHome((home) => {
    const file = toolSettingsPath("claude", { home });
    const saved = `${file}.editor-save`;
    const rename = fs.renameSync;
    let toolSave;
    let openAtSave;
    fs.renameSync = (from, to) => {
      rename(from, to);
      if (to !== file || toolSave) return;
      openAtSave = openSettingsDescriptors(file);
      fs.writeFileSync(saved, '{\n  "theme": "dark"\n}\n');
      try {
        rename(saved, file);
        toolSave = "saved";
      } catch (error) {
        toolSave = error.code;
      }
    };
    try {
      claudeSettings(home);
    } finally {
      fs.renameSync = rename;
    }
    t.diagnostic(`tool's save: ${toolSave}, open files beside it: ${openAtSave ? openAtSave.length : "not listed"}`);
    assert.equal(toolSave, "saved");
    if (openAtSave) assert.deepEqual(openAtSave, []);
    assert.equal(fs.existsSync(`${file}.clotr-guard.made`), false);
    claudeSettings(home, true);
    assert.equal(textOrNone(file), '{\n  "theme": "dark"\n}\n');
    unchangedSetupFileIsRemoved(t, home);
  });
});

function restoreTar(file, home) {
  const archive = path.join(home, "backup.tar");
  const directory = path.dirname(file);
  const name = path.basename(file);
  execFileSync("tar", ["-cf", archive, "-C", directory, name]);
  fs.unlinkSync(file);
  execFileSync("tar", ["-xf", archive, "-C", directory]);
}

function copyBack(file, home) {
  const backup = path.join(home, "backup.json");
  execFileSync("cp", ["-p", file, backup]);
  execFileSync("cp", ["-p", backup, file]);
}

for (const [name, restore] of [
  ["review row 3: remove keeps a tar restore with the original time", restoreTar],
  ["review row 4: remove keeps a cp -p save with the original time", copyBack],
]) {
  test(name, { skip: process.platform === "win32" && "uses tar and cp -p" }, (t) => {
    withHome((home) => {
      const file = toolSettingsPath("claude", { home });
      claudeSettings(home);
      const saved = fs.readFileSync(file);
      const before = fs.statSync(file, { bigint: true });
      restore(file, home);
      const after = fs.statSync(file, { bigint: true });
      assert.deepEqual(fs.readFileSync(file), saved);
      assert.notEqual(after.ctimeNs, before.ctimeNs);
      if (before.mtimeNs % SECOND_NS === 0n) assert.equal(after.mtimeNs, before.mtimeNs);

      // Model a file system that reuses the inode on restore.
      for (const method of ["statSync", "lstatSync"]) {
        const stat = fs[method];
        t.mock.method(fs, method, (target, options) => {
          const value = stat(target, options);
          if (target === file && options?.bigint) value.ino = before.ino;
          return value;
        });
      }
      claudeSettings(home, true);
      const contents = textOrNone(file);
      t.diagnostic(
        `same mtime: ${after.mtimeNs === before.mtimeNs}, restored file: ${contents === null ? "deleted" : "kept"}`,
      );
      assert.equal(contents, "{}\n");
      unchangedSetupFileIsRemoved(t, home);
    });
  });
}

test("setup and remove keep a person's file at the note path", (t) => {
  withHome((home) => {
    const file = toolSettingsPath("claude", { home });
    const note = `${file}.clotr-guard.made`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(note, "My own note.\n");
    claudeSettings(home);
    assert.equal(textOrNone(note), "My own note.\n");
    claudeSettings(home, true);
    assert.equal(textOrNone(file), "{}\n");
    assert.equal(textOrNone(note), "My own note.\n");
    unchangedSetupFileIsRemoved(t, home);
  });
});
