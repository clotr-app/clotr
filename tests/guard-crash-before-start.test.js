"use strict";
/* global require, __dirname */
// When Guard crashes before its own error handling starts (a broken install, a script that ends early,
// a fatal V8 error), the assistant's hook still stops the prompt or shell command and asks about the
// read or tool call. Each hook is the one `setup claude` writes, run the way the assistant runs it,
// on a copy of Guard under the temp folder.
// macOS and Linux only: on Windows the hook names Node directly.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const GUARD = path.join(__dirname, "..", "apps", "guard");
const { build } = require("../tools/engine-bundle.js");

const skip = process.platform === "win32" ? "the hook names Node directly on Windows" : false;

// ---------- A copy of Guard and its hooks ----------

// A made-up key, built from pieces so no whole value sits in this file.
const madeUpKey = ["AKIA", "4HPQ", "7XZ2", "R6TW", "LJ3N"].join("");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "guard-crash-start-"));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const proj = path.join(home, "proj");
fs.mkdirSync(proj, { recursive: true });
fs.writeFileSync(path.join(proj, "notes.txt"), "Rotate the build cache on Fridays.\n");
fs.writeFileSync(path.join(proj, ".env"), "APP_TOKEN=made-up-value-for-guard\n");

function preload(name, text) {
  const file = path.join(home, `${name}.js`);
  fs.writeFileSync(file, text);
  return file;
}

// A copy of Guard with its engine built, and the hooks its own `setup claude` writes.
function guardCopy(name) {
  const root = path.join(home, name);
  fs.cpSync(GUARD, root, { recursive: true, filter: (from) => !from.includes("node_modules") });
  fs.mkdirSync(path.dirname(path.join(root, "dist", "x")), { recursive: true });
  fs.writeFileSync(path.join(root, "dist", "clotr-engine.js"), build().text);
  const settingsHome = path.join(home, `${name}-home`);
  fs.mkdirSync(settingsHome, { recursive: true });
  const setup = spawnSync(process.execPath, [path.join(root, "bin", "clotr-guard.js"), "setup", "claude"], {
    env: { PATH: process.env.PATH, HOME: settingsHome, XDG_STATE_HOME: path.join(settingsHome, ".state") },
    cwd: settingsHome,
    encoding: "utf8",
  });
  assert.equal(setup.status, 0, setup.stderr);
  const settings = JSON.parse(fs.readFileSync(path.join(settingsHome, ".claude", "settings.json"), "utf8"));
  return { root, settingsHome, hooks: settings.hooks };
}

// Node and Guard's words in a hook's line. After the crash step come the failed answer, its code, then these, each in
// single quotes with one space between them.
function guardWords(hook) {
  const quoted = hook.command.split("' clotr-guard ")[1];
  const words = quoted.slice(1, -1).split("' '");
  return words.slice(2).map((word) => word.replaceAll("'\\''", "'"));
}

function hookFor(hooks, event) {
  for (const group of hooks[event.hook_event_name] || []) {
    if (group.matcher && !new RegExp(group.matcher).test(event.tool_name)) continue;
    return group.hooks[0];
  }
  throw new Error(`no hook for ${event.hook_event_name} ${event.tool_name || ""}`);
}

// ---------- Running a hook and reading its answer ----------

// The answer as the assistant reads it: exit 2 or a deny or block is a stop, an ask is an ask,
// anything else on exit 0 lets it through, and any other exit lets it through as a failed hook.
function answerOf(run) {
  if (run.error || run.signal) return "fails-open";
  if (run.status === 2) return "stop";
  if (run.status !== 0) return "fails-open";
  let reply;
  try {
    reply = JSON.parse(run.stdout || "{}");
  } catch {
    return "pass";
  }
  const decision = reply.hookSpecificOutput?.permissionDecision;
  if (reply.decision === "block" || decision === "deny" || reply.continue === false) return "stop";
  if (decision === "ask") return "ask";
  return "pass";
}

// Each call gets its own session, so a prompt stopped once isn't let through as the "send anyway" press.
let calls = 0;
function runHook(copy, event, { env = {}, command, args } = {}) {
  const hook = hookFor(copy.hooks, event);
  calls += 1;
  const run = spawnSync(command || "/bin/sh", args || ["-c", hook.command], {
    input: JSON.stringify({ ...event, session_id: `${event.session_id}-${calls}` }),
    env: { PATH: process.env.PATH, HOME: copy.settingsHome, ...env },
    cwd: proj,
    encoding: "utf8",
    timeout: 20000,
  });
  return { run, answer: answerOf(run) };
}

const EVENTS = {
  "prompt-key": {
    session_id: "s1",
    hook_event_name: "UserPromptSubmit",
    cwd: proj,
    prompt: `Why does deploy fail with key ${madeUpKey}?`,
  },
  "prompt-clean": {
    session_id: "s2",
    hook_event_name: "UserPromptSubmit",
    cwd: proj,
    prompt: "Why does the deploy script fail on Fridays?",
  },
  shell: {
    session_id: "s3",
    hook_event_name: "PreToolUse",
    cwd: proj,
    tool_name: "Bash",
    tool_input: { command: "ls" },
  },
  read: {
    session_id: "s4",
    hook_event_name: "PreToolUse",
    cwd: proj,
    tool_name: "Read",
    tool_input: { file_path: path.join(proj, "notes.txt") },
  },
  tool: {
    session_id: "s5",
    hook_event_name: "PreToolUse",
    cwd: proj,
    tool_name: "mcp__files__read_text",
    tool_input: { note: "hello" },
  },
};
// What a crash gives on each event: the answer a check that failed gives.
const CRASH_ANSWER = { "prompt-key": "stop", "prompt-clean": "stop", shell: "stop", read: "ask", tool: "ask" };
// What a working Guard gives on the same events.
const WORKING_ANSWER = { "prompt-key": "stop", "prompt-clean": "pass", shell: "pass", read: "pass", tool: "pass" };

// ---------- The crash ways ----------

const working = skip ? null : guardCopy("working");
function broken(name, change) {
  if (skip) return null;
  const copy = guardCopy(name);
  change(copy.root);
  return copy;
}
const binFile = (root) => path.join(root, "bin", "clotr-guard.js");

// A copy whose Guard script runs `code` first, as a Node preload once did. The hook clears NODE_OPTIONS,
// so a preload no longer reaches Guard, and these stand in for a crash at the same place.
function startsWith(name, code) {
  return broken(name, (root) => {
    const [shebang, ...rest] = fs.readFileSync(binFile(root), "utf8").split("\n");
    fs.writeFileSync(binFile(root), [shebang, code, ...rest].join("\n"));
  });
}

const WAYS = skip
  ? []
  : [
      { id: "bin-empty", copy: broken("bin-empty", (root) => fs.writeFileSync(binFile(root), "")) },
      {
        id: "guard-half-deleted",
        copy: broken("half-deleted", (root) => fs.rmSync(path.join(root, "lib"), { recursive: true })),
      },
      {
        id: "bin-cut-half",
        copy: broken("bin-cut", (root) => {
          const text = fs.readFileSync(binFile(root), "utf8");
          fs.writeFileSync(binFile(root), text.slice(0, Math.floor(text.length / 2)));
        }),
      },
      {
        id: "lib-missing",
        copy: broken("lib-missing", (root) => fs.rmSync(path.join(root, "lib", "limits-and-messages.js"))),
      },
      { id: "require-missing", copy: startsWith("require-missing", 'require("/nonexistent/clotr-test/missing.js");') },
      { id: "require-throws", copy: startsWith("require-throws", "throw 1;") },
      { id: "require-exit1", copy: startsWith("require-exit1", "process.exit(1);") },
      { id: "abort", copy: startsWith("abort", "process.abort();") },
      { id: "abort-later", copy: startsWith("abort-later", "setTimeout(() => process.abort(), 0);") },
    ];

for (const way of WAYS) {
  test(`a crash before Guard answers (${way.id}) stops a prompt or shell command and asks about a read`, () => {
    for (const [name, event] of Object.entries(EVENTS)) {
      const { run, answer } = runHook(way.copy, event, { env: way.env });
      assert.equal(answer, CRASH_ANSWER[name], `${name}: exit ${run.status} ${run.stdout} ${run.stderr}`);
    }
  });
}

// ---------- Guard or Node removed ----------

// What the hook gives once Guard is gone: it goes ahead with a note saying how to set it up or take it out.
function goesAheadWithNote(run, name) {
  assert.equal(run.status, 0, `${name}: exit ${run.status} ${run.stderr}`);
  const reply = JSON.parse(run.stdout);
  assert.deepEqual(Object.keys(reply), ["systemMessage"], name);
  assert.match(reply.systemMessage, /was removed/, name);
  assert.match(reply.systemMessage, /clotr-guard setup claude/, name);
  assert.match(reply.systemMessage, /clotr-guard remove claude/, name);
}

// What runs the hook's line with the Node path it names swapped for `node`.
function withNode(hook, node) {
  const named = guardWords(hook)[0];
  return ["/bin/sh", "-c", hook.command.replace(` '${named}' `, ` '${node}' `)];
}

// A PATH holding only the folders that don't have a `node` in them.
const pathWithoutNode = (process.env.PATH || "")
  .split(path.delimiter)
  .filter((folder) => folder && !fs.existsSync(path.join(folder, "node")))
  .join(path.delimiter);

// A PATH holding only the folders that don't have a `clotr-guard` in them, so a Guard installed on
// the PC running the tests can't answer for a removed one.
const pathWithoutGuard = (process.env.PATH || "")
  .split(path.delimiter)
  .filter((folder) => folder && !fs.existsSync(path.join(folder, "clotr-guard")))
  .join(path.delimiter);

const removedGuard = broken("removed", (root) => fs.rmSync(binFile(root)));

test("Guard's script gone lets every hook go ahead with a note on how to set it up or take it out", { skip }, () => {
  const uninstalled = broken("uninstalled", (root) => fs.rmSync(root, { recursive: true }));
  const env = { PATH: pathWithoutGuard };
  for (const copy of [removedGuard, uninstalled]) {
    for (const [name, event] of Object.entries(EVENTS)) goesAheadWithNote(runHook(copy, event, { env }).run, name);
  }
});

// ---------- Guard's script gone, with a clotr-guard on PATH ----------

// Runs the hook for `name` as the assistant does, with Guard's script gone, from a form's folder,
// PATH and env.
function runWithScriptGone(form, name) {
  const hook = hookFor(removedGuard.hooks, EVENTS[name]);
  calls += 1;
  return spawnSync("/bin/sh", ["-c", hook.command], {
    input: JSON.stringify({ ...EVENTS[name], session_id: `script-gone-${calls}` }),
    env: { PATH: [form.path, pathWithoutGuard].join(path.delimiter), HOME: removedGuard.settingsHome, ...form.env },
    cwd: form.cwd,
    encoding: "utf8",
    timeout: 20000,
  });
}

// A project can put its own `node_modules/.bin` on PATH through direnv or a shell rc. Its
// clotr-guard is the project's code, so like the project's own node it never runs.
test(
  "Guard's script gone with only a clotr-guard inside the project on PATH goes ahead with a note, and doesn't run it",
  { skip },
  () => {
    const realProj = fs.realpathSync(proj);
    const projectBin = path.join(realProj, "node_modules", ".bin");
    const link = path.join(home, "proj-link-guard");
    const ran = path.join(home, "project-guard-ran");
    fs.mkdirSync(projectBin, { recursive: true });
    fs.writeFileSync(
      path.join(projectBin, "clotr-guard"),
      `require("fs").writeFileSync(${JSON.stringify(ran)}, "");\n`,
      { mode: 0o755 },
    );
    fs.symlinkSync(realProj, link);
    const forms = [
      { id: "the project's node_modules/.bin", cwd: realProj, path: projectBin, env: {} },
      {
        id: "PATH by a symlink to the project",
        cwd: realProj,
        path: path.join(link, "node_modules", ".bin"),
        env: { CLAUDE_PROJECT_DIR: realProj },
      },
    ];
    try {
      for (const form of forms) {
        for (const name of Object.keys(EVENTS)) goesAheadWithNote(runWithScriptGone(form, name), `${form.id}, ${name}`);
      }
      assert.equal(fs.existsSync(ran), false);
    } finally {
      fs.rmSync(path.join(realProj, "node_modules"), { recursive: true, force: true });
      fs.rmSync(link, { force: true });
    }
  },
);

// The clotr-guard on PATH is never run, even outside the project, since it can't be told apart from a
// project's own. The hook goes ahead with the note, where 0.1.4's couldn't start.
test("Guard's script gone with a clotr-guard outside the project on PATH goes ahead with a note", { skip }, () => {
  const realProj = fs.realpathSync(proj);
  const outsideBin = path.join(home, "global-bin");
  fs.mkdirSync(outsideBin, { recursive: true });
  // npm links a global install's bin into its own folder and makes the script executable.
  const installed = guardCopy("installed");
  fs.chmodSync(binFile(installed.root), 0o755);
  fs.symlinkSync(binFile(installed.root), path.join(outsideBin, "clotr-guard"));
  const form = { cwd: realProj, path: outsideBin, env: { CLAUDE_PROJECT_DIR: realProj } };
  try {
    for (const name of Object.keys(EVENTS)) goesAheadWithNote(runWithScriptGone(form, name), name);
  } finally {
    fs.rmSync(outsideBin, { recursive: true, force: true });
  }
});

test("Node gone from the path the hook names goes ahead with a note, not the node on PATH", { skip }, () => {
  const gone = path.join(home, "node-gone", "node");
  for (const event of Object.values(EVENTS)) {
    const [command, ...args] = withNode(hookFor(working.hooks, event), gone);
    goesAheadWithNote(runHook(working, event, { command, args }).run, event.hook_event_name);
  }
});

test("Node gone with no node on PATH lets every hook go ahead with a note", { skip }, () => {
  const gone = path.join(home, "node-gone", "node");
  for (const [name, event] of Object.entries(EVENTS)) {
    const [command, ...args] = withNode(hookFor(working.hooks, event), gone);
    const { run } = runHook(working, event, { command, args, env: { PATH: pathWithoutNode } });
    goesAheadWithNote(run, name);
  }
});

test(
  "Node gone with only a node inside the project on PATH goes ahead with a note, and doesn't run it",
  { skip },
  () => {
    const projectBin = path.join(fs.realpathSync(proj), "bin");
    fs.mkdirSync(projectBin, { recursive: true });
    const ran = path.join(home, "project-node-ran");
    fs.writeFileSync(path.join(projectBin, "node"), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
    const gone = path.join(home, "node-gone", "node");
    try {
      const [command, ...args] = withNode(hookFor(working.hooks, EVENTS["prompt-clean"]), gone);
      const env = { PATH: [projectBin, pathWithoutNode].join(path.delimiter) };
      goesAheadWithNote(runHook(working, EVENTS["prompt-clean"], { command, args, env }).run, "prompt-clean");
      assert.equal(fs.existsSync(ran), false);
    } finally {
      fs.rmSync(projectBin, { recursive: true, force: true });
    }
  },
);

// Runs the hook for `name` with the Node it names gone, from a form's folder, PATH and env.
function runWithNodeGone(form, name) {
  const gone = path.join(home, "node-gone", "node");
  const [command, ...args] = withNode(hookFor(working.hooks, EVENTS[name]), gone);
  calls += 1;
  return spawnSync(command, args, {
    input: JSON.stringify({ ...EVENTS[name], session_id: `node-gone-${calls}` }),
    env: { PATH: [form.path, pathWithoutNode].join(path.delimiter), HOME: working.settingsHome, ...form.env },
    cwd: form.cwd,
    encoding: "utf8",
    timeout: 20000,
  });
}

// The same project folder written another way, or a hook run from a folder below it, still keeps
// the project's own node from running. A symlinked project is common, as under macOS's /var and /tmp.
function plantedNodeForms() {
  const realProj = fs.realpathSync(proj);
  const realHome = path.dirname(realProj);
  const link = path.join(realHome, "proj-link");
  const below = path.join(realProj, "packages", "app");
  const bin = path.join(realProj, "bin");
  const spaced = path.join(realHome, "my [*] proj");
  const endsInNewline = path.join(realHome, "proj\n");
  const plain = { CLAUDE_PROJECT_DIR: realProj };
  return [
    {
      id: "a symlinked project, cwd given by its real path",
      cwd: realProj,
      path: `${link}/bin`,
      env: { CLAUDE_PROJECT_DIR: link },
    },
    {
      id: "a symlinked project, cwd and PATH by the link",
      cwd: link,
      path: `${link}/bin`,
      env: { CLAUDE_PROJECT_DIR: link, PWD: link },
    },
    { id: "PWD given as the link, PATH by the real path", cwd: link, path: bin, env: { PWD: link } },
    { id: "a doubled slash in PATH", cwd: realProj, path: `${realHome}//proj/bin`, env: plain },
    { id: "a /./ in PATH", cwd: realProj, path: `${realHome}/./proj/bin`, env: plain },
    { id: "an x/.. in PATH", cwd: realProj, path: `${realProj}/packages/../bin`, env: plain },
    { id: "the hook run from a folder below the project", cwd: below, path: bin, env: plain },
    { id: "a folder below the project, no project folder set", cwd: realProj, path: `${below}/../../bin`, env: {} },
    { id: "the node folder itself is the project", cwd: below, path: `${link}/packages/app`, env: plain },
    { id: "a symlink to a symlink in PATH", cwd: realProj, path: `${link}2/bin`, env: plain },
    {
      id: "a symlink to a symlink as cwd, no project folder set",
      cwd: `${link}2`,
      path: bin,
      env: { PWD: `${link}2` },
    },
    {
      id: "a project folder ending in //, hook run from /",
      cwd: "/",
      path: bin,
      env: { CLAUDE_PROJECT_DIR: `${realProj}//` },
    },
    { id: "a relative project folder", cwd: below, path: bin, env: { CLAUDE_PROJECT_DIR: "../.." } },
    {
      id: "spaces and glob marks in the project folder",
      cwd: spaced,
      path: `${spaced}/bin`,
      env: { CLAUDE_PROJECT_DIR: spaced },
    },
    {
      id: "a project folder whose name ends in a newline",
      cwd: endsInNewline,
      path: `${endsInNewline}/bin`,
      env: { CLAUDE_PROJECT_DIR: endsInNewline },
    },
    { id: "a project folder given as -", cwd: realProj, path: bin, env: { CLAUDE_PROJECT_DIR: "-", OLDPWD: realProj } },
  ];
}

test(
  "Node gone with a node inside the project written another way goes ahead with a note, and doesn't run it",
  { skip },
  () => {
    const realProj = fs.realpathSync(proj);
    const realHome = path.dirname(realProj);
    const link = path.join(realHome, "proj-link");
    const below = path.join(realProj, "packages", "app");
    const spaced = path.join(realHome, "my [*] proj");
    const endsInNewline = path.join(realHome, "proj\n");
    const ran = path.join(home, "project-node-ran");
    const planted = [path.join(realProj, "bin"), below, path.join(spaced, "bin"), path.join(endsInNewline, "bin")];
    for (const folder of planted) {
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "node"), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
    }
    fs.symlinkSync(realProj, link);
    fs.symlinkSync(link, `${link}2`);
    const wrong = [];
    try {
      for (const form of plantedNodeForms()) {
        for (const name of ["prompt-key", "prompt-clean", "shell", "read"]) {
          const run = runWithNodeGone(form, name);
          if (fs.existsSync(ran)) wrong.push(`${form.id}, ${name}: the project's node ran`);
          else goesAheadWithNote(run, `${form.id}, ${name}`);
          fs.rmSync(ran, { force: true });
        }
      }
      assert.deepEqual(wrong, []);
    } finally {
      for (const made of [
        link,
        `${link}2`,
        path.join(realProj, "bin"),
        path.join(realProj, "packages"),
        spaced,
        endsInNewline,
      ]) {
        fs.rmSync(made, { recursive: true, force: true });
      }
    }
  },
);

// A node on PATH never runs in place of the one the hook names, even outside the project.
test("Node gone with a real node outside the project on PATH goes ahead with a note", { skip }, () => {
  const realProj = fs.realpathSync(proj);
  const linkedFolder = path.join(home, "linked-node-folder");
  const besideFolder = `${realProj}2`;
  fs.symlinkSync(path.dirname(fs.realpathSync(process.execPath)), linkedFolder);
  fs.mkdirSync(besideFolder, { recursive: true });
  fs.symlinkSync(fs.realpathSync(process.execPath), path.join(besideFolder, "node"));
  const plain = { CLAUDE_PROJECT_DIR: realProj };
  const forms = [
    { id: "a symlinked folder", cwd: realProj, path: linkedFolder, env: plain },
    { id: "a folder named like the project", cwd: realProj, path: besideFolder, env: plain },
    { id: "the hook run from /", cwd: "/", path: linkedFolder, env: plain },
  ];
  try {
    for (const form of forms) {
      for (const name of Object.keys(EVENTS)) {
        goesAheadWithNote(runWithNodeGone(form, name), `${form.id}, ${name}`);
      }
    }
  } finally {
    fs.rmSync(linkedFolder, { force: true });
    fs.rmSync(besideFolder, { recursive: true, force: true });
  }
});

test("a Node path that's there but won't run still stops a prompt and asks about a read", { skip }, () => {
  const folder = path.join(home, "node-folder");
  fs.mkdirSync(folder, { recursive: true });
  for (const [name, event] of Object.entries(EVENTS)) {
    const [command, ...args] = withNode(hookFor(working.hooks, event), folder);
    const { run, answer } = runHook(working, event, { command, args });
    assert.equal(answer, CRASH_ANSWER[name], `${name}: exit ${run.status} ${run.stdout} ${run.stderr}`);
  }
});

// ---------- Ending the hook ends Guard ----------

// The processes whose command line names this copy of Guard: the hook's sh, its subshells and Node.
function processesOf(copy) {
  const list = spawnSync("ps", ["-A", "-o", "pid=", "-o", "args="], { encoding: "utf8" }).stdout || "";
  return list
    .split("\n")
    .filter((line) => line.includes(copy.root))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

function endAll(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

function pause(delay) {
  return new Promise((resolve) => setTimeout(resolve, delay));
}

// Runs a hook and ends it with `signal` after `delay` ms, as at the assistant's timeout or an interrupt.
// It's back once its pipes close, or with `endedOn: "exit"` once it exits, for a hook whose leftover
// subshells would keep its pipes open.
function runAndEnd(copy, event, env, signal, delay, { command, args, endedOn = "close" } = {}) {
  const hook = hookFor(copy.hooks, event);
  const child = spawn(command || "/bin/sh", args || ["-c", hook.command], {
    env: { PATH: process.env.PATH, HOME: copy.settingsHome, ...env },
  });
  child.stdout.resume();
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify(event));
  let signalledAt = 0;
  const ended = new Promise((resolve) => {
    child.on(endedOn, () => resolve(Date.now() - signalledAt));
  });
  setTimeout(() => {
    signalledAt = Date.now();
    child.kill(signal);
  }, delay);
  // A hook that doesn't end on the signal is ended after 5 s, and counts as slow.
  setTimeout(() => child.kill("SIGKILL"), delay + 5000);
  return ended;
}

test(
  "ending a hook while Node is stuck before it answers ends it at once and leaves no process running",
  { skip },
  async () => {
    const loop = startsWith("left-running-loop", "for (;;) {}");
    const timer = startsWith("left-running-timer", "setInterval(() => {}, 1000);");
    // A timer on the shell hook isn't here: the shell check's own Node processes outlive the hook then.
    const cases = [];
    for (const signal of ["SIGKILL", "SIGTERM", "SIGINT", "SIGHUP"]) {
      for (const name of ["prompt-clean", "shell", "read"]) cases.push({ copy: loop, label: "loop", signal, name });
      for (const name of ["prompt-clean", "read"]) cases.push({ copy: timer, label: "timer", signal, name });
    }
    const left = [];
    try {
      for (const { copy, label, signal, name } of cases) {
        const endedAfter = await runAndEnd(copy, EVENTS[name], {}, signal, 1500);
        if (endedAfter > 1000) left.push(`${label} ${signal} ${name}: the hook ran ${endedAfter} ms on`);
        await pause(1000);
        const running = processesOf(copy);
        if (running.length > 0) left.push(`${label} ${signal} ${name}: ${running.length}`);
        endAll(running);
      }
    } finally {
      endAll([...processesOf(loop), ...processesOf(timer)]);
    }
    assert.deepEqual(left, []);
  },
);

// ---------- With no sleep on the system's own PATH ----------

// Some systems, like NixOS, keep no sleep where `command -p` looks. The hook runs in its own mount namespace
// here, with /dev/null bound over each system sleep, so it can't find one. Only where unshare and mount work.
const SYSTEM_FOLDERS = ["/bin", "/usr/bin", "/sbin", "/usr/sbin", "/usr/local/bin", "/usr/local/sbin"];
const SLEEPS = [...new Set(SYSTEM_FOLDERS.map((folder) => path.join(folder, "sleep")).filter(fs.existsSync))];
const HIDE_SLEEP = [
  'for file in "$@"; do',
  '  [ "$file" = -- ] && break',
  '  mount --bind /dev/null "$file" || exit 98',
  "done",
  'while [ "$1" != -- ]; do shift; done',
  "shift",
  'exec "$@"',
].join("\n");

function withoutSystemSleep(flags, command, args) {
  return ["unshare", [...flags, "/bin/sh", "-c", HIDE_SLEEP, "hide-sleep", ...SLEEPS, "--", command, ...args]];
}

// The hook's line, run by `shell` with the same shell in the place of the /bin/sh it names.
function lineUnder(shell, hook) {
  return ["-c", hook.command.replace("exec /bin/sh ", `exec ${shell} `)];
}

// The shells a person's /bin/sh can be, each started as sh through a link.
const SHELL_NAMES = ["dash", "bash", "zsh", "mksh", "yash", "busybox"];
function shellsAsSh() {
  const links = [];
  for (const name of SHELL_NAMES) {
    const found = ["/bin", "/usr/bin"].map((folder) => path.join(folder, name)).find(fs.existsSync);
    if (!found) continue;
    const link = path.join(home, "as-sh", name, "sh");
    fs.mkdirSync(path.dirname(link), { recursive: true });
    if (!fs.existsSync(link)) fs.symlinkSync(found, link);
    links.push(link);
  }
  return links;
}

// Whether `shell` started in the namespace finds no sleep. BusyBox's sh has its own, so it always finds one.
function findsNoSleep(flags, shell) {
  const [command, args] = withoutSystemSleep(flags, shell, ["-c", "command -p sleep 0 2>/dev/null; echo $?"]);
  const run = spawnSync(command, args, { encoding: "utf8" });
  return run.status === 0 && run.stdout.trim() !== "0";
}

// The unshare flags that hide the system's sleep here, or null.
function namespaceFlags() {
  if (skip || SLEEPS.length === 0) return null;
  return [["-m"], ["-r", "-m"]].find((flags) => findsNoSleep(flags, "/bin/sh")) || null;
}

const noSleepFlags = namespaceFlags();
const noSleepShells = noSleepFlags ? shellsAsSh().filter((shell) => findsNoSleep(noSleepFlags, shell)) : [];
const noSleepSkip = skip || (noSleepFlags ? false : "unshare and mount can't hide the system's sleep here");

// The Node processes the hook's own watcher runs, found by a line of its script.
function nodeWatchers() {
  const list = spawnSync("ps", ["-A", "-o", "pid=", "-o", "args="], { encoding: "utf8" }).stdout || "";
  return list.split("\n").filter((line) => line.includes("alive(hook)"));
}

test(
  "with no system sleep, ending a hook while Node is stuck before it answers still ends Guard",
  { skip: noSleepSkip },
  async () => {
    const timer = startsWith("no-sleep-timer", "setInterval(() => {}, 1000);");
    const left = [];
    try {
      for (const shell of noSleepShells) {
        const event = EVENTS["prompt-clean"];
        const hook = hookFor(timer.hooks, event);
        const [command, args] = withoutSystemSleep(noSleepFlags, shell, lineUnder(shell, hook));
        const ended = await runAndEnd(timer, event, {}, "SIGTERM", 1500, { command, args, endedOn: "exit" });
        await pause(1000);
        const running = processesOf(timer);
        if (running.length > 0) left.push(`${shell}: ${running.length} left, the hook ran ${ended} ms on`);
        endAll(running);
      }
    } finally {
      endAll(processesOf(timer));
    }
    assert.deepEqual(left, []);
  },
);

test(
  "with no system sleep, a hook gives Guard's own answer and leaves no process running",
  { skip: noSleepSkip },
  async () => {
    const answers = [];
    for (const shell of noSleepShells) {
      for (const name of ["prompt-key", "prompt-clean"]) {
        const hook = hookFor(working.hooks, EVENTS[name]);
        const [command, args] = withoutSystemSleep(noSleepFlags, shell, lineUnder(shell, hook));
        const { answer } = runHook(working, EVENTS[name], { command, args });
        if (answer !== WORKING_ANSWER[name]) answers.push(`${shell} ${name}: ${answer}`);
      }
    }
    await pause(500);
    assert.deepEqual(answers, []);
    assert.deepEqual(processesOf(working), []);
    assert.deepEqual(nodeWatchers(), []);
  },
);

test("a hook that answers leaves no process running", { skip }, async () => {
  for (const name of Object.keys(EVENTS)) runHook(working, EVENTS[name]);
  await pause(500);
  assert.deepEqual(processesOf(working), []);
});

// ---------- A working Guard gives its own answer ----------

test("a working Guard gives its own answer through the hook, with no mark left in it", { skip }, () => {
  for (const [name, event] of Object.entries(EVENTS)) {
    const { run, answer } = runHook(working, event);
    assert.equal(answer, WORKING_ANSWER[name], `${name}: exit ${run.status} ${run.stdout} ${run.stderr}`);
    assert.ok(!run.stdout.includes("clotr-guard answered"), run.stdout);
  }
});

// The hook clears NODE_OPTIONS, so options that would stop Node or end Guard early give Guard's own answer
// too. A preload that prints would otherwise come before Guard's answer on stdout, or after its mark.
test("Node options, preloads and errors Guard catches give Guard's own answer", { skip }, () => {
  const ways = [
    "--no-warnings",
    "--max-old-space-size=4096",
    `--require ${preload("harmless", "globalThis.clotrHarmless = true;")}`,
    "--require /nonexistent/clotr-test/missing.js",
    `--require ${preload("throws", "throw 1;")}`,
    `--require ${preload("exit1", "process.exit(1);")}`,
    "--clotr-no-such-flag",
    "--print 1",
    "--max-old-space-size=1",
    `--require ${preload("prints", 'console.log("preload ready");')}`,
    `--require ${preload("prints-at-exit", 'process.on("exit", () => process.stdout.write("bye\\n"));')}`,
  ];
  for (const options of ways) {
    for (const [name, event] of Object.entries(EVENTS)) {
      const { answer } = runHook(working, event, { env: { NODE_OPTIONS: options } });
      assert.equal(answer, WORKING_ANSWER[name], `${options} ${name}`);
    }
  }
  const throwLater = startsWith("throw-later", "setTimeout(() => { throw new Error('x'); }, 0);");
  for (const event of Object.values(EVENTS)) {
    const words = guardWords(hookFor(throwLater.hooks, event));
    const { answer: direct } = runHook(throwLater, event, { command: words[0], args: words.slice(1) });
    const stepped = runHook(throwLater, event);
    assert.equal(stepped.answer, direct, `${event.session_id} ${stepped.run.stdout} ${stepped.run.stderr}`);
  }
});

test("a pass note on stderr still reaches the hook's stderr", { skip }, () => {
  const event = { ...EVENTS["prompt-clean"], prompt: "My email is sam.example@example.com" };
  const direct = spawnSync(process.execPath, guardWords(hookFor(working.hooks, event)).slice(1), {
    input: JSON.stringify(event),
    env: { PATH: process.env.PATH, HOME: working.settingsHome },
    cwd: proj,
    encoding: "utf8",
  });
  const { run } = runHook(working, event);
  assert.equal(run.status, direct.status);
  assert.equal(run.stdout.trim(), direct.stdout.trim());
  assert.equal(run.stderr.trim(), direct.stderr.trim());
});

test("setup reads back the hook it wrote, and an edited step isn't Guard's", { skip }, () => {
  const { hookCommand } = require("../apps/guard/lib/setup/hook-command-writer.js");
  const { hasManagedHook } = require("../apps/guard/lib/setup/hook-command-reader.js");
  for (const mode of ["prompt", "shell", "read", "tool"]) {
    const hook = hookCommand("claude", mode, "medium", false, { platform: "linux", node: process.execPath });
    assert.match(hook.command, /^exec \/bin\/sh -c '/);
    assert.equal(hasManagedHook(hook, "claude", mode, proj), true, mode);
    const edited = { ...hook, command: hook.command.replace("' clotr-guard ", "\necho extra' clotr-guard ") };
    assert.notEqual(edited.command, hook.command);
    assert.equal(hasManagedHook(edited, "claude", mode, proj), false, mode);
  }
  const windows = hookCommand("claude", "prompt", "medium", false, { platform: "win32", node: process.execPath });
  assert.equal(windows.command, process.execPath);
  assert.deepEqual(windows.args.slice(1), ["hook", "claude", "--min-severity", "medium"]);
  assert.equal(hasManagedHook(windows, "claude", "prompt", proj), true);
});
