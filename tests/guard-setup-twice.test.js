"use strict";
/* global require, process, __dirname */

// Running `clotr-guard setup claude` again, like after an update, keeps one set of Guard's hooks, and remove
// takes them all out. Every option mix the hook writer can write must read back as Guard's own hook, or a
// second setup adds a copy and remove leaves it behind. All names and paths are made up.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
const SCRIPT = path.join(GUARD_DIR, "bin", "clotr-guard.js");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.equal(built.status, 0, built.stderr);
}

const { SEVERITIES } = require("../apps/guard/lib/limits-and-messages.js");
const { hookCommand, HOOK_FLAGS } = require("../apps/guard/lib/setup/hook-command-writer.js");
const { hasManagedHook, hookCommandWords } = require("../apps/guard/lib/setup/hook-command-reader.js");
const { mergeHook, updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const { managedHooks } = require("../apps/guard/lib/setup/installed-hooks.js");

const POSIX = process.platform !== "win32";
const TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf"];
const MODES = ["prompt", "read", "shell", "tool"];

// The person's own hook, which setup and remove must leave as it is.
const OWN_HOOK = { type: "command", command: "/home/made-up/bin/my-prompt-log", timeout: 5 };

// ---------- Counting hooks ----------

function allHooks(settings) {
  const hooks = [];
  for (const entries of Object.values(settings?.hooks || {})) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (Array.isArray(entry?.hooks)) hooks.push(...entry.hooks);
      else hooks.push(entry);
    }
  }
  return hooks;
}

function readSettings(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

function guardHookCount(settings, tool, cwd, project) {
  const isGuards = (hook) => MODES.some((mode) => hasManagedHook(hook, tool, mode, cwd, project));
  return allHooks(settings).filter(isGuards).length;
}

// ---------- A made-up PC ----------

// Every made-up PC folder, removed once the file's tests end. Windows can hold a file open briefly, so retry.
const madeRoots = [];
test.after(() => {
  for (const root of madeRoots) fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

// A home folder, a project folder and, when asked for, clotr-guard on PATH, so a project file gets the
// line that names Guard by its command.
function makeMachine(guardOnPath) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guard-setup-twice-"));
  madeRoots.push(root);
  const home = path.join(root, "home", "made-up");
  const project = path.join(root, "made-up-project");
  const binDir = path.join(root, "bin");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  if (guardOnPath) fs.symlinkSync(SCRIPT, path.join(binDir, "clotr-guard"));
  const PATH = [path.dirname(process.execPath), binDir, ...(POSIX ? ["/usr/bin", "/bin"] : [])].join(path.delimiter);
  const env = {
    ...(POSIX ? {} : process.env),
    HOME: home,
    USERPROFILE: home,
    PATH,
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    CLOTR_GUARD_DATA_DIR: path.join(root, "state"),
  };
  return { root, home, project, env };
}

function runGuard(machine, args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: machine.project,
    env: machine.env,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
}

function settingsFile(machine, project) {
  return path.join(project ? machine.project : machine.home, ".claude", "settings.json");
}

// The setups this test runs: personal or project, with and without --personal-details, and a project with
// clotr-guard on PATH on a Mac or Linux PC, which writes the line that names Guard by its command.
const SETUPS = [];
for (const project of [false, true]) {
  for (const details of [false, true]) {
    SETUPS.push({ project, details, guardOnPath: false });
    if (project && POSIX) SETUPS.push({ project, details, guardOnPath: true });
  }
}

function setupLabel({ project, details, guardOnPath }) {
  const flags = [...(project ? ["--project"] : []), ...(details ? ["--personal-details"] : []), "--unattended"];
  return `${flags.join(" ")}${guardOnPath ? " (clotr-guard on PATH)" : ""}`;
}

// ---------- Setup twice, then remove ----------

for (const setup of SETUPS) {
  test(`setup claude ${setupLabel(setup)} twice keeps one set of hooks, and remove takes them out`, () => {
    const machine = makeMachine(setup.guardOnPath);
    const file = settingsFile(machine, setup.project);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const own = { hooks: { UserPromptSubmit: [{ hooks: [OWN_HOOK] }] } };
    fs.writeFileSync(file, `${JSON.stringify(own, null, 2)}\n`);
    const flags = [
      ...(setup.project ? ["--project"] : []),
      ...(setup.details ? ["--personal-details"] : []),
      "--unattended",
    ];

    runGuard(machine, ["setup", "claude", ...flags]);
    const once = readSettings(file);
    runGuard(machine, ["setup", "claude", ...flags]);
    const twice = readSettings(file);
    assert.equal(allHooks(once).length, 5, "a prompt, read, shell and tool hook beside the person's own");
    assert.deepEqual(twice, once);

    // remove takes no --unattended. It takes Guard's hooks out whichever options they carry.
    runGuard(machine, ["remove", "claude", ...flags.filter((flag) => flag !== "--unattended")]);
    const removed = readSettings(file);
    assert.equal(guardHookCount(removed, "claude", machine.project, setup.project), 0);
    assert.deepEqual(allHooks(removed), [OWN_HOOK]);
  });
}

test("setup claude without --unattended after a setup with it keeps one set of hooks and the option", () => {
  const machine = makeMachine(false);
  const file = settingsFile(machine, false);
  runGuard(machine, ["setup", "claude", "--unattended"]);
  runGuard(machine, ["setup", "claude"]);
  const settings = readSettings(file);
  assert.equal(allHooks(settings).length, 4);
  // The prompt hook has nobody to ask, so it never carries the option.
  assert.equal(JSON.stringify(settings).split("--unattended").length > 3, true);
  runGuard(machine, ["remove", "claude"]);
  runGuard(machine, ["setup", "claude"]);
  assert.equal(JSON.stringify(readSettings(file)).includes("--unattended"), false);
});

// ---------- Every option mix the writer can write ----------

const MADE_UP_PATHS = {
  posix: {
    node: "/home/made-up/.nvm/versions/node/v22.11.0/bin/node",
    script: "/home/made-up/.nvm/versions/node/v22.11.0/lib/node_modules/clotr-guard/bin/clotr-guard.js",
  },
  win32: {
    node: "C:\\Program Files\\nodejs\\node.exe",
    script: "C:\\Users\\made-up\\AppData\\Roaming\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js",
  },
};

// Every mix of the values in `axes`, one object for each, like { tool: "claude", details: true }.
function mixes(axes) {
  let found = [{}];
  for (const [name, values] of Object.entries(axes)) {
    found = found.flatMap((mix) => values.map((value) => ({ ...mix, [name]: value })));
  }
  return found;
}

function mixLabel(mix) {
  return Object.entries(mix)
    .map(([name, value]) => `${name}=${value}`)
    .join(" ");
}

// Every hook the writer can write: each tool, mode, severity and mix of options, for this PC's own platform
// (a path from the other one isn't absolute here), as a personal hook, a project hook naming this PC's node
// and Guard, and a project hook naming Guard by its command.
function everyWrittenHook() {
  const platform = POSIX ? "linux" : "win32";
  const { node, script } = MADE_UP_PATHS[POSIX ? "posix" : "win32"];
  const axes = {
    tool: TOOLS,
    mode: MODES,
    minimum: SEVERITIES,
    details: [false, true],
    unattended: [false, true],
    form: ["personal", "project", "by command"],
  };
  return mixes(axes).map((mix) => {
    const options = { platform, node, script, unattended: mix.unattended, portable: mix.form === "by command" };
    const hook = hookCommand(mix.tool, mix.mode, mix.minimum, mix.details, options);
    return { ...mix, project: mix.form !== "personal", hook, label: mixLabel(mix) };
  });
}

test("every hook the writer can write reads back as Guard's own, in its mode", () => {
  const cwd = path.join(os.tmpdir(), "made-up-project");
  for (const { tool, mode, project, hook, label } of everyWrittenHook()) {
    assert.equal(hasManagedHook(hook, tool, mode, cwd, project), true, label);
  }
});

test("the writer puts only options from its one list on a hook, in the list's order", () => {
  const cwd = path.join(os.tmpdir(), "made-up-project");
  const known = HOOK_FLAGS.map((entry) => entry.flag);
  for (const { tool, project, hook, label } of everyWrittenHook()) {
    const words = hookCommandWords(hook, cwd, tool, project);
    assert.ok(words, label);
    const flags = words.slice(6);
    const places = flags.map((flag) => known.indexOf(flag));
    assert.ok(
      places.every((place) => place >= 0),
      `${label}: ${flags.join(" ")}`,
    );
    assert.deepEqual(
      places,
      [...places].sort((a, b) => a - b),
      label,
    );
  }
});

// The hook with one more word at its end: in its args on Windows, and quoted on its line on a Mac or Linux PC.
function withWord(hook, word) {
  if (hook.args) return { ...hook, args: [...hook.args, word] };
  return { ...hook, command: `${hook.command} '${word}'` };
}

test("a hook with an option the writer doesn't write stays the person's", () => {
  const cwd = path.join(os.tmpdir(), "made-up-project");
  const { node, script } = MADE_UP_PATHS[POSIX ? "posix" : "win32"];
  const platform = POSIX ? "linux" : "win32";
  const options = { platform, node, script, unattended: true };
  const written = hookCommand("claude", "read", "medium", true, options);
  const edited = withWord(written, "--made-up-option");
  assert.equal(hasManagedHook(edited, "claude", "read", cwd, false), false);
  // --unattended goes only on the read, shell and tool hooks, never on the prompt hook.
  const prompt = hookCommand("claude", "prompt", "medium", false, options);
  const promptWithFlag = withWord(prompt, "--unattended");
  assert.equal(hasManagedHook(promptWithFlag, "claude", "prompt", cwd, false), false);
});

test("setup twice keeps the count, and remove leaves none, for every option mix on this PC", () => {
  const cwd = path.join(os.tmpdir(), "made-up-project");
  const axes = {
    tool: TOOLS,
    minimum: SEVERITIES,
    details: [false, true],
    unattended: [false, true],
    form: ["personal", "project", "by command"],
  };
  for (const mix of mixes(axes)) {
    const project = mix.form !== "personal";
    const bareLine = mix.form === "by command";
    const { tool, minimum, details, unattended } = mix;
    const merge = (settings, remove) =>
      mergeHook(settings, tool, remove, minimum, details, cwd, unattended, project, bareLine);
    const once = merge({ hooks: { Stop: [{ hooks: [OWN_HOOK] }] } }, false);
    const twice = merge(once, false);
    assert.deepEqual(twice, once, mixLabel(mix));
    const removed = merge(twice, true);
    assert.equal(guardHookCount(removed, tool, cwd, project), 0, mixLabel(mix));
    assert.deepEqual(allHooks(removed), [OWN_HOOK], mixLabel(mix));
  }
});

test("setup lists an unattended hook with its personal-details choice", () => {
  const machine = makeMachine(false);
  updateSettings("claude", {
    home: machine.home,
    cwd: machine.project,
    includePersonalDetails: true,
    unattended: true,
  });
  const found = managedHooks("claude", { home: machine.home, cwd: machine.project });
  assert.equal(found.length, 1);
  assert.equal(found[0].includePersonalDetails, true);
});

// ---------- Hooks Guard 0.1.4 wrote ----------

// Built by Guard 0.1.4's own setup code from its published package, with made-up node and Guard paths.
const HOOKS_014 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "guard-0.1.4-hooks.json"), "utf8"));

test("hooks Guard 0.1.4 wrote are still Guard's, so setup replaces them and remove takes them out", () => {
  const cwd = path.join(os.tmpdir(), "made-up-project");
  const written = HOOKS_014[POSIX ? "linux" : "win32"];
  const axes = { tool: TOOLS, options: ["plain", "personal-details"], project: [false, true] };
  for (const mix of mixes(axes)) {
    const old = written[mix.tool][mix.options];
    const count = allHooks(old).length;
    assert.ok(count > 0, mixLabel(mix));
    assert.equal(guardHookCount(old, mix.tool, cwd, mix.project), count, mixLabel(mix));
    for (const unattended of [false, true]) {
      const updated = mergeHook(old, mix.tool, false, "medium", false, cwd, unattended, mix.project, false);
      assert.equal(allHooks(updated).length, count, `${mixLabel(mix)} unattended=${unattended}`);
    }
    const removed = mergeHook(old, mix.tool, true, "medium", false, cwd, false, mix.project, false);
    assert.equal(allHooks(removed).length, 0, mixLabel(mix));
  }
});
