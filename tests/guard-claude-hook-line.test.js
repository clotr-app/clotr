"use strict";
/* global require, process, __dirname */

// Claude's own hook names no bare shell: on a Mac or Linux PC `command` holds the whole line, and on Windows
// it's node.exe. A tool that runs `command` and drops `args` would start a bare shell, which then reads the prompt
// as commands. Guard's hooks also read as Guard's from any folder, and the older shapes are still replaced and
// removed. All names, paths and events are made up.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { hookCommand } = require("../apps/guard/lib/setup/hook-command-writer.js");
const { hasManagedHook, hookCommandWords } = require("../apps/guard/lib/setup/hook-command-reader.js");
const { mergeHook, updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const { guardStatus } = require("../apps/guard/lib/commands/status-command.js");

const POSIX = process.platform !== "win32";
const SYSTEM = POSIX ? "linux" : "win32";
const MODES = ["prompt", "read", "shell", "tool"];
const GUARD_SCRIPT = path.join(__dirname, "..", "apps", "guard", "bin", "clotr-guard.js");

// The hooks Guard 0.1.6 wrote, built by its own setup code with made-up node and Guard paths.
const HOOKS_016 = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "guard-0.1.6-claude-hooks.json"), "utf8"),
);

// A made-up PC: its home folder, a project, and where npm and VS Code put Guard under that home.
const PC = POSIX
  ? {
      home: "/home/made-up",
      top: "/",
      project: "/work/proj",
      node: "/usr/local/bin/node",
      npmGuard: "/home/made-up/.npm-global/lib/node_modules/clotr-guard/bin/clotr-guard.js",
      editorGuard: "/home/made-up/.vscode/extensions/clotr-app.clotr-1.2.0/guard/bin/clotr-guard.js",
      projectGuard: "/work/proj/node_modules/clotr-guard/bin/clotr-guard.js",
    }
  : {
      home: "C:\\Users\\made-up",
      top: "C:\\",
      project: "C:\\work\\proj",
      node: "C:\\Program Files\\nodejs\\node.exe",
      npmGuard: "C:\\Users\\made-up\\AppData\\Roaming\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js",
      editorGuard: "C:\\Users\\made-up\\.vscode\\extensions\\clotr-app.clotr-1.2.0\\guard\\bin\\clotr-guard.js",
      projectGuard: "C:\\work\\proj\\node_modules\\clotr-guard\\bin\\clotr-guard.js",
    };

function claudeHook(mode, options = {}) {
  return hookCommand("claude", mode, "medium", false, { platform: SYSTEM, node: PC.node, ...options });
}

// Every shape a Claude hook has had, for the same node and Guard.
function olderShapes(mode, node, script) {
  const action = mode === "prompt" ? "hook" : mode;
  const words = [action, "claude", "--min-severity", "medium"];
  const wrapped = JSON.parse(JSON.stringify(HOOKS_016[SYSTEM][mode]));
  const at = wrapped.args.length - words.length - 2;
  wrapped.args.splice(at, 2, node, script);
  return {
    "0.1.0": {
      type: "command",
      command: [node, script].map((word) => JSON.stringify(word)).join(" ") + ` ${words.join(" ")}`,
      timeout: 15,
    },
    "0.1.4": { type: "command", command: node, args: [script, ...words], timeout: 15 },
    "0.1.6": wrapped,
  };
}

// ---------- Held before the change, and still does ----------

test("the npm and VS Code Guards are ours from a project folder", () => {
  for (const script of [PC.npmGuard, PC.editorGuard]) {
    for (const mode of MODES) {
      assert.equal(hasManagedHook(claudeHook(mode, { script }), "claude", mode, PC.project), true, `${mode} ${script}`);
    }
  }
});

test("a project hook that names a Guard inside that project isn't ours", () => {
  for (const mode of MODES) {
    const hook = claudeHook(mode, { script: PC.projectGuard });
    assert.equal(hasManagedHook(hook, "claude", mode, PC.project, true), false, mode);
  }
});

test("somebody else's shell hook isn't ours", () => {
  const others = [
    { type: "command", command: '/bin/sh -c "echo hi"', timeout: 15 },
    { type: "command", command: "/bin/sh -c 'echo hi'", timeout: 15 },
    { type: "command", command: "exec /bin/sh -c 'echo hi' clotr-guard", timeout: 15 },
    { type: "command", command: "/bin/sh", args: ["-c", "echo hi"], timeout: 15 },
    { type: "command", command: "C:\\Windows\\System32\\cmd.exe", args: ["/d", "/c", "echo hi"], timeout: 15 },
  ];
  for (const hook of others) {
    for (const mode of MODES) {
      for (const project of [false, true]) {
        assert.equal(hasManagedHook(hook, "claude", mode, PC.project, project), false, `${mode} ${hook.command}`);
      }
    }
  }
});

test("Guard 0.1.6's hooks for this PC still read as ours, in every mode", () => {
  for (const mode of MODES) {
    const hook = HOOKS_016[SYSTEM][mode];
    assert.equal(hasManagedHook(hook, "claude", mode, PC.project), true, mode);
    const plain = olderShapes(mode, PC.node, PC.npmGuard)["0.1.4"];
    assert.equal(hasManagedHook(plain, "claude", mode, PC.project), true, `${mode}, 0.1.4's plain node`);
  }
});

// ---------- True after the change ----------

test("no Claude hook is a bare shell, for a person or a project", () => {
  for (const platform of ["linux", "darwin", "win32"]) {
    for (const mode of MODES) {
      for (const portable of [false, true]) {
        for (const unattended of [false, true]) {
          const options = { platform, node: PC.node, script: PC.npmGuard, portable, unattended };
          const { command } = hookCommand("claude", mode, "medium", false, options);
          const label = `${platform} ${mode} portable=${portable}`;
          assert.doesNotMatch(command, /^(?:\S*[\\/])?(?:sh|bash|dash|zsh|cmd(?:\.exe)?)\s*$/i, label);
          if (platform === "win32") assert.equal(command, PC.node, label);
        }
      }
    }
  }
});

test("a Windows path with cmd.exe's own marks gets the same node.exe hook as any other", { skip: POSIX }, () => {
  const script = "C:\\Users\\made & up\\AppData\\Roaming\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js";
  const hook = claudeHook("prompt", { script });
  assert.equal(hook.command, PC.node);
  assert.deepEqual(hook.args, [script, "hook", "claude", "--min-severity", "medium"]);
  assert.deepEqual(Object.keys(claudeHook("prompt", { script: PC.npmGuard })), Object.keys(hook));
});

test("a tool that runs only `command` never runs the prompt as shell commands", { skip: !POSIX }, () => {
  const event = JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "$(echo RAN-FROM-PROMPT 1>&2)" });
  for (const mode of MODES) {
    const { command } = claudeHook(mode, { node: process.execPath, script: GUARD_SCRIPT });
    const run = spawnSync("/bin/sh", ["-c", command], { input: `${event}\n`, encoding: "utf8" });
    assert.doesNotMatch(run.stdout + run.stderr, /RAN-FROM-PROMPT/, mode);
  }
});

test("Guard's hooks are ours from home, the top of the drive and a folder above Guard", () => {
  for (const script of [PC.npmGuard, PC.editorGuard]) {
    for (const cwd of [PC.home, PC.top, path.dirname(path.dirname(script))]) {
      for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
        for (const mode of MODES) {
          const hook = hookCommand(tool, mode, "medium", false, { platform: SYSTEM, node: PC.node, script });
          assert.equal(hasManagedHook(hook, tool, mode, cwd), true, `${tool} ${mode} ${cwd}`);
        }
      }
    }
  }
});

test("the line reads back only as setup writes it", { skip: !POSIX }, () => {
  const written = claudeHook("prompt", { script: PC.npmGuard });
  const words = hookCommandWords(written, PC.project, "claude");
  assert.deepEqual(words, [PC.node, PC.npmGuard, "hook", "claude", "--min-severity", "medium"]);
  const edits = [
    `${written.command}; echo hi`,
    `${written.command} `,
    `${written.command} '--made-up'`,
    written.command.replace("exec /bin/sh", "/bin/sh"),
    written.command.replace("unset NODE_OPTIONS", "unset NODE_OPTION"),
    written.command.replace("'0'", "'1'"),
    written.command.slice(0, -1),
  ];
  for (const command of edits) {
    assert.notEqual(command, written.command);
    assert.equal(hasManagedHook({ ...written, command }, "claude", "prompt", PC.project), false, command.slice(-60));
  }
});

// fish reads a backslash before a quote mark as part of the text, so the step holds none, though its note says "can't".
test("the line's quoted step has no backslash right before a quote mark", () => {
  const { command } = claudeHook("prompt", { platform: "linux", script: PC.npmGuard });
  const step = command.slice(command.indexOf("'") + 1, command.indexOf("' clotr-guard '"));
  assert.ok(step.length > 1000);
  assert.match(step, /can\\u0027t find Node/);
  // Each of the step's own quote marks is written '\'' here, which every shell reads the same.
  assert.doesNotMatch(step.replaceAll("'\\''", "<quote>"), /'|\\(?=<quote>)|\\$/);
});

// ---------- The line, run by each shell a tool may use ----------

const SHELLS = ["/bin/sh", "/bin/bash", "/bin/dash", "/bin/zsh", "/usr/bin/zsh", "/bin/ksh"].filter(
  (shell) => POSIX && fs.existsSync(shell),
);

// A made-up folder with stand-in Guards: one says what it got, one crashes, and one name isn't there.
function withStandIns(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "guard-claude-hook-line-it's-"));
  const bin = path.join(root, "node_modules", "clotr-guard", "bin");
  const script = path.join(bin, "clotr-guard.js");
  fs.mkdirSync(bin, { recursive: true });
  try {
    run({ script, write: (body) => fs.writeFileSync(script, body) });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const SAYS_WHAT_IT_GOT = `
let input = "";
process.stdin.on("data", (part) => (input += part)).on("end", () => {
  const got = { input, args: process.argv.slice(2), options: process.env.NODE_OPTIONS ?? null };
  process.stdout.write(JSON.stringify(got) + "\\nclotr-guard answered\\n");
});`;

for (const shell of SHELLS) {
  test(`${shell} runs the line: it passes the event on, clears NODE_OPTIONS and stops on a crash`, () => {
    withStandIns(({ script, write }) => {
      const { command } = claudeHook("prompt", { node: process.execPath, script });
      const event = JSON.stringify({ prompt: "It's $(echo RAN-FROM-PROMPT) `date` \\ made up!" });
      const env = { ...process.env, NODE_OPTIONS: "--no-warnings" };
      const run = () => spawnSync(shell, ["-c", command], { input: event, env, encoding: "utf8" });

      write(SAYS_WHAT_IT_GOT);
      const answered = run();
      assert.equal(answered.status, 0, answered.stderr);
      assert.deepEqual(JSON.parse(answered.stdout), {
        input: event,
        args: ["hook", "claude", "--min-severity", "medium"],
        options: null,
      });

      write("process.exit(1);");
      const crashed = run();
      assert.equal(crashed.status, 0, crashed.stderr);
      assert.equal(JSON.parse(crashed.stdout).decision, "block");

      fs.renameSync(script, `${script}.moved`);
      const missing = run();
      assert.equal(missing.status, 0, missing.stderr);
      assert.match(JSON.parse(missing.stdout).systemMessage, /can't find Node\.js, so this wasn't checked/);
    });
  });
}

// ---------- Setup, status and remove over each older shape ----------

const EVENTS = { prompt: "UserPromptSubmit", read: "PreToolUse", shell: "PreToolUse", tool: "PreToolUse" };
const OWN_HOOK = { type: "command", command: "/home/made-up/bin/my-prompt-log", timeout: 5 };

function settingsWith(hooksByMode) {
  const settings = { hooks: { UserPromptSubmit: [{ hooks: [OWN_HOOK] }], PreToolUse: [] } };
  for (const [mode, hook] of Object.entries(hooksByMode)) {
    settings.hooks[EVENTS[mode]].push({ ...(mode === "prompt" ? {} : { matcher: `made-up-${mode}` }), hooks: [hook] });
  }
  return settings;
}

function allHooks(settings) {
  return Object.values(settings.hooks || {}).flatMap((groups) => groups.flatMap((group) => group.hooks));
}

for (const shape of ["0.1.0", "0.1.4", "0.1.6"]) {
  for (const [place, cwd] of [
    ["a project", PC.project],
    ["home", PC.home],
  ]) {
    test(`setup from ${place} replaces each ${shape} hook with one, and remove leaves none`, () => {
      const old = {};
      for (const mode of MODES) old[mode] = olderShapes(mode, PC.node, PC.npmGuard)[shape];
      const settings = settingsWith(old);
      const today = MODES.map((mode) => hookCommand("claude", mode, "medium", false, { platform: SYSTEM }));

      const updated = mergeHook(settings, "claude", false, "medium", false, cwd);
      const hooks = allHooks(updated);
      assert.equal(hooks.length, 5);
      for (const hook of today) {
        const same = hooks.filter((entry) => JSON.stringify(entry) === JSON.stringify(hook));
        assert.equal(same.length, 1);
      }

      assert.deepEqual(allHooks(mergeHook(settings, "claude", true, "medium", false, cwd)), [OWN_HOOK]);
      assert.deepEqual(allHooks(mergeHook(updated, "claude", true, "medium", false, cwd)), [OWN_HOOK]);
    });
  }
}

// A made-up home whose Claude hooks are `write(mode)`'s, and what status says about them.
function statusWith(write) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "guard-claude-hook-line-"));
  try {
    updateSettings("claude", { home, cwd: home });
    const file = path.join(home, ".claude", "settings.json");
    if (write) {
      const settings = JSON.parse(fs.readFileSync(file, "utf8"));
      const hooks = allHooks(settings);
      assert.equal(hooks.length, 4);
      hooks.forEach((hook) => {
        const mode = MODES.find((name) => hasManagedHook(hook, "claude", name, home));
        for (const key of Object.keys(hook)) delete hook[key];
        Object.assign(hook, write(mode));
      });
      fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    }
    const status = guardStatus({ home, cwd: home, version: "0.0.0-test" });
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLOTR_GUARD_DATA_DIR: path.join(home, "data") };
    const printed = spawnSync(process.execPath, [GUARD_SCRIPT, "status"], { cwd: home, env, encoding: "utf8" });
    assert.equal(printed.status, 0, printed.stderr);
    return { claude: status.tools.find((entry) => entry.tool === "claude"), text: printed.stdout };
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test("status calls today's hooks current, from home too", () => {
  const { claude, text } = statusWith(null);
  assert.equal(claude.hooks.entries.length, 1);
  assert.equal(claude.hooks.entries[0].current, true);
  assert.doesNotMatch(text, /run setup again/);
});

for (const shape of ["0.1.0", "0.1.4", "0.1.6"]) {
  // Windows gets 0.1.4's own shape back, so there it's today's.
  const isToday = !POSIX && shape === "0.1.4";
  test(`status ${isToday ? "calls" : "says run setup again for"} the ${shape} shape${isToday ? " current" : ""}`, () => {
    const node = path.resolve(process.execPath);
    const { claude, text } = statusWith((mode) => olderShapes(mode, node, GUARD_SCRIPT)[shape]);
    assert.equal(claude.hooks.entries.length, 1);
    assert.equal(claude.hooks.entries[0].current, isToday);
    if (!isToday) assert.match(text, /^claude: .*run setup again$/m);
  });
}
