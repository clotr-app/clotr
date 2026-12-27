"use strict";
/* global require, process, __dirname */

// Every hook `clotr-guard setup claude --unattended` installs denies with a message and never asks,
// so a background session (claude --bg) never waits on a question nobody can answer.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { build } = require("../tools/engine-bundle.js");

// ---------- Setup ----------

const SCRIPT = path.join(__dirname, "..", "apps", "guard", "bin", "clotr-guard.js");
const ENGINE = path.join(__dirname, "..", "apps", "guard", "dist", "clotr-engine.js");

// Made-up values only.
const MADE_UP_KEY = "AKIA4HPQ7XZ2R6TWLJ3N";
const MADE_UP_TOKEN = "ghp_R8mK2vQ9xT4wL7nP3sZ6yB1cF5hJ0dG8aE2u";

const posixOnly = { skip: process.platform === "win32" ? "the hooks run through /bin/sh here" : false };

// The hooks need Guard's engine beside it, as guard.test.js builds it.
if (!fs.existsSync(ENGINE)) {
  fs.mkdirSync(path.dirname(ENGINE), { recursive: true });
  fs.writeFileSync(ENGINE, build().text);
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "guard-unattended-"));
}

function setUp(home, extra = []) {
  const run = spawnSync(process.execPath, [SCRIPT, "setup", "claude", ...extra], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

// Each hook Guard wrote, with the event it answers: the prompt hook, then the PreToolUse hooks by matcher.
function installedHooks(home) {
  const settings = JSON.parse(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
  const hooks = [];
  for (const [event, groups] of Object.entries(settings.hooks)) {
    for (const group of groups) {
      for (const hook of group.hooks) hooks.push({ event, matcher: group.matcher || "", hook });
    }
  }
  return hooks;
}

// Runs a hook as Claude does: a command with args directly, and a whole line through sh.
function runHook(hook, input, env) {
  const [command, args] = hook.args ? [hook.command, hook.args] : ["/bin/sh", ["-c", hook.command]];
  return spawnSync(command, args, { input: JSON.stringify(input), encoding: "utf8", env });
}

function hookEnv(home, extra = {}) {
  return { PATH: process.env.PATH, HOME: home, USERPROFILE: home, LANG: "C.UTF-8", ...extra };
}

// ---------- Events with a made-up secret ----------

function readEvent(dir) {
  const file = path.join(dir, "report.md");
  fs.writeFileSync(file, `# Job report\n\naws_access_key_id = ${MADE_UP_KEY}\n`);
  return { cwd: dir, hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: file } };
}

function shellEvent(dir) {
  return { cwd: dir, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: `echo ${MADE_UP_KEY}` } };
}

function toolEvent(dir) {
  const input = { channel: "dev", text: `deploy with ${MADE_UP_TOKEN}` };
  return { cwd: dir, hook_event_name: "PreToolUse", tool_name: "mcp__chat__send", tool_input: input };
}

function promptEvent(dir) {
  return { cwd: dir, hook_event_name: "UserPromptSubmit", prompt: `my key is ${MADE_UP_KEY}` };
}

function eventFor(entry, dir) {
  if (entry.event === "UserPromptSubmit") return promptEvent(dir);
  if (entry.matcher.includes("Read")) return readEvent(dir);
  if (entry.matcher.includes("Bash")) return shellEvent(dir);
  if (entry.matcher.includes("mcp__")) return toolEvent(dir);
  throw new Error(`no test event for the hook on ${entry.event} ${entry.matcher}`);
}

function hookName(entry) {
  return `${entry.event} ${entry.matcher || "(all)"}`;
}

// ---------- Reading an answer ----------

function answerOf(run) {
  const line = run.stdout.split("\n").find((each) => each.trim().startsWith("{"));
  assert.ok(line, `no JSON answer: ${run.stdout} ${run.stderr}`);
  return JSON.parse(line);
}

function assertStoppedWithoutAsking(entry, answer) {
  const name = hookName(entry);
  assert.doesNotMatch(JSON.stringify(answer), /"ask"/, `${name} asked`);
  if (entry.event === "UserPromptSubmit") {
    assert.equal(answer.decision, "block", `${name} let the prompt through`);
    assert.ok(answer.reason, `${name} gave no message`);
    return;
  }
  const decision = answer.hookSpecificOutput;
  assert.equal(decision.permissionDecision, "deny", `${name} didn't deny`);
  assert.match(decision.permissionDecisionReason, /Clotr/, `${name} gave no message`);
  assert.ok(!decision.permissionDecisionReason.includes(MADE_UP_KEY), `${name} repeated the key`);
}

// ---------- Tests ----------

test("setup claude --unattended installs a prompt, read, shell and tool hook and nothing else", posixOnly, () => {
  const home = tempDir();
  try {
    setUp(home, ["--unattended"]);
    const names = installedHooks(home).map(hookName).sort();
    assert.deepEqual(names, [
      "PreToolUse ^(?:Bash|PowerShell)$",
      "PreToolUse ^(?:Read|Grep)$",
      "PreToolUse ^mcp__",
      "UserPromptSubmit (all)",
    ]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("each hook setup claude --unattended installs stops a made-up secret without asking", posixOnly, () => {
  const home = tempDir();
  const dir = tempDir();
  try {
    setUp(home, ["--unattended"]);
    for (const entry of installedHooks(home)) {
      const run = runHook(entry.hook, eventFor(entry, dir), hookEnv(home));
      assert.equal(run.status, 0, `${hookName(entry)}: ${run.stderr}`);
      assertStoppedWithoutAsking(entry, answerOf(run));
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A Node that dies before Guard answers gets the answer setup wrote into the hook's own step.
test("each unattended hook still stops without asking when Guard crashes before it answers", posixOnly, () => {
  const home = tempDir();
  const dir = tempDir();
  try {
    setUp(home, ["--unattended"]);
    const crash = { NODE_OPTIONS: `--require=${path.join(dir, "missing-module.js")}` };
    for (const entry of installedHooks(home)) {
      const run = runHook(entry.hook, eventFor(entry, dir), hookEnv(home, crash));
      assertStoppedWithoutAsking(entry, answerOf(run));
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The default keeps asking, so a person at the keyboard can still say yes.
test("a default setup still asks on the read, shell and tool hooks", posixOnly, () => {
  const home = tempDir();
  const dir = tempDir();
  try {
    setUp(home);
    for (const entry of installedHooks(home)) {
      if (entry.event === "UserPromptSubmit") continue;
      const run = runHook(entry.hook, eventFor(entry, dir), hookEnv(home));
      assert.equal(answerOf(run).hookSpecificOutput.permissionDecision, "ask", hookName(entry));
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("setup claude says in one line when to use --unattended, and not once it's used", () => {
  const home = tempDir();
  try {
    const regular = setUp(home);
    const hints = regular.split("\n").filter((line) => line.includes("--unattended"));
    assert.equal(hints.length, 1, regular);
    assert.match(hints[0], /claude --bg/);
    assert.doesNotMatch(setUp(home, ["--unattended"]), /--unattended/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
