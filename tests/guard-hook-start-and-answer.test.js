"use strict";
/* global require, __dirname, process */
// Hooks that couldn't start, or whose answer the assistant couldn't read: an nvm upgrade that removes the
// node a hook names, a Node preload that prints to stdout, a project file from a Guard in another folder,
// and a teammate without Guard. Every path, user name and key here is made up.
// GUARD_UNDER_TEST can name another Guard folder (an unpacked release, say) to run the same checks on it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const POSIX = process.platform !== "win32";
const skip = POSIX ? false : "the hooks here are Mac and Linux hooks";
const GUARD_DIR = process.env.GUARD_UNDER_TEST || path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(
    process.execPath,
    ["tools/engine-bundle.js", "--out", path.join(GUARD_DIR, "dist", "clotr-engine.js")],
    {
      cwd: path.join(__dirname, ".."),
      encoding: "utf8",
    },
  );
  assert.equal(built.status, 0, built.stderr);
}
const { STOP_DRAIN } = require(path.join(GUARD_DIR, "lib", "setup", "hook-command-writer.js"));

// A made-up key, built from pieces so no whole value sits in this file.
const madeUpKey = ["AKIA", "4HPQ", "7XZ2", "R6TW", "LJ3N"].join("");
const KEY_PROMPT = `deploy fails with ${madeUpKey}, can you check the IAM policy?`;
const CLEAN_PROMPT = "how do I rotate an access key without downtime?";

// ---------- A made-up PC ----------

// nvm's layout: Node and a global Guard in a folder named for the Node version.
function nodeFolder(root, version, withGuard) {
  const prefix = path.join(root, "nvm", "versions", "node", version);
  fs.mkdirSync(path.join(prefix, "bin"), { recursive: true });
  try {
    fs.linkSync(process.execPath, path.join(prefix, "bin", "node"));
  } catch {
    fs.copyFileSync(process.execPath, path.join(prefix, "bin", "node"));
  }
  fs.chmodSync(path.join(prefix, "bin", "node"), 0o755);
  if (withGuard) placeGuard(path.join(prefix, "lib", "node_modules", "clotr-guard"), path.join(prefix, "bin"));
  return prefix;
}

// A copy of Guard in `folder`, with npm's clotr-guard link in `binFolder`.
function placeGuard(folder, binFolder) {
  for (const name of ["bin", "lib", "dist", "package.json"]) {
    fs.cpSync(path.join(GUARD_DIR, name), path.join(folder, name), { recursive: true });
  }
  const script = path.join(folder, "bin", "clotr-guard.js");
  fs.chmodSync(script, 0o755);
  fs.mkdirSync(binFolder, { recursive: true });
  fs.symlinkSync(script, path.join(binFolder, "clotr-guard"));
  return script;
}

function withPc(callback) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-hook-start-")));
  try {
    const home = path.join(root, "home", "ramona-fakeperson");
    const project = path.join(home, "work", "my-app");
    fs.mkdirSync(project, { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: project });
    callback({ root, home, project });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function setup(pc, prefix, tool, project = false) {
  const node = path.join(prefix, "bin", "node");
  const script = path.join(prefix, "lib", "node_modules", "clotr-guard", "bin", "clotr-guard.js");
  const env = { HOME: pc.home, PATH: `${path.join(prefix, "bin")}:/usr/bin:/bin` };
  const result = spawnSync(node, [script, "setup", tool, ...(project ? ["--project"] : [])], {
    cwd: pc.project,
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
}

// ---------- Running a prompt hook as the assistant does ----------

const SETTINGS = {
  claude: [".claude/settings.json", "UserPromptSubmit"],
  cursor: [".cursor/hooks.json", "beforeSubmitPrompt"],
  gemini: [".gemini/settings.json", "BeforeAgent"],
  codex: [".codex/hooks.json", "UserPromptSubmit"],
  windsurf: [".codeium/windsurf/hooks.json", "pre_user_prompt"],
};
const PROJECT_SETTINGS = { ...SETTINGS, windsurf: [".devin/hooks.json", "pre_user_prompt"] };

function promptEvent(tool, prompt) {
  if (tool === "windsurf") return { agent_action_name: "pre_user_prompt", tool_info: { user_prompt: prompt } };
  if (tool === "cline") return { hookName: "UserPromptSubmit", userPromptSubmit: { prompt } };
  if (tool === "cursor") return { hook_event_name: "beforeSubmitPrompt", prompt };
  if (tool === "gemini") return { hook_event_name: "BeforeAgent", prompt };
  return { hook_event_name: "UserPromptSubmit", session_id: "made-up", prompt };
}

// The last hook run, so a failed check can show what the hook printed.
let lastRun = null;

function lastRunText() {
  if (!lastRun) return "";
  const error = lastRun.error ? `, error ${lastRun.error.code || lastRun.error.message}` : "";
  const output = `stdout ${JSON.stringify(lastRun.stdout)}, stderr ${JSON.stringify(lastRun.stderr)}`;
  return ` (exit ${lastRun.status}${error}, ${output})`;
}

// stopped, asked or went-ahead, read the way the assistants read a hook's exit code and stdout.
function answerOf(run) {
  lastRun = run;
  if (run.status === null) return "went-ahead";
  // A hook that stops a prompt can exit before it reads the prompt, and then writing the prompt fails with
  // EPIPE. The test reads the hook's own answer, the exit code. Whether each assistant does the same after a
  // failed write is checked separately. Any other error went ahead.
  if (run.error && run.error.code !== "EPIPE") return "went-ahead";
  if (run.status === 2) return "stopped";
  if (run.status !== 0) return "went-ahead";
  let reply;
  try {
    reply = JSON.parse(run.stdout.trim() || "null");
  } catch {
    return "went-ahead";
  }
  if (!reply || typeof reply !== "object") return "went-ahead";
  const decision = reply.hookSpecificOutput?.permissionDecision;
  if (reply.decision === "block" || reply.decision === "deny" || decision === "deny") return "stopped";
  if (reply.continue === false || reply.permission === "deny" || reply.cancel === true) return "stopped";
  if (decision === "ask" || reply.permission === "ask") return "asked";
  return "went-ahead";
}

function promptHook(tool, file) {
  const [, event] = (file.includes(".devin") ? PROJECT_SETTINGS : SETTINGS)[tool];
  const list = JSON.parse(fs.readFileSync(file, "utf8")).hooks[event];
  const hooks = tool === "cursor" || tool === "windsurf" ? list : list.flatMap((group) => group.hooks);
  return hooks.find((hook) => JSON.stringify(hook).includes("clotr-guard"));
}

// Each run keeps its own state, so a key already warned about in one run is new to the next.
let runs = 0;

// Runs the prompt hook setup wrote in `folder` (the home or the project) and gives the answer.
function runPromptHook(pc, tool, folder, { prompt = KEY_PROMPT, env, shell = "/bin/sh", cwd = pc.project }) {
  runs += 1;
  const state = path.join(pc.root, "state", String(runs));
  const input = JSON.stringify(promptEvent(tool, prompt));
  const options = { cwd, env: { ...env, CLOTR_GUARD_DATA_DIR: state }, input, encoding: "utf8" };
  options.timeout = 30000;
  if (tool === "cline") {
    const hooks = folder === pc.home ? ["Documents", "Cline", "Hooks"] : [".clinerules", "hooks"];
    return answerOf(spawnSync(path.join(folder, ...hooks, "UserPromptSubmit"), [], options));
  }
  const settings = folder === pc.home ? SETTINGS : PROJECT_SETTINGS;
  const hook = promptHook(tool, path.join(folder, settings[tool][0]));
  if (Array.isArray(hook.args)) return answerOf(spawnSync(hook.command, hook.args, options));
  return answerOf(spawnSync(shell, ["-c", hook.command], options));
}

function hide(folder) {
  fs.renameSync(folder, `${folder}.removed`);
}

// ---------- How a hook's answer is read ----------

// More than a pipe holds, so writing it to a hook that never reads always fails with EPIPE.
const UNREAD_INPUT = "x".repeat(4 * 1024 * 1024);

test("a hook that exits 2 before reading the prompt reads as stopped", { skip }, () => {
  const run = spawnSync("/bin/sh", ["-c", "exit 2"], { input: UNREAD_INPUT, encoding: "utf8", timeout: 30000 });
  assert.equal(run.error?.code, "EPIPE", `the write should fail${lastRunText()}`);
  assert.equal(answerOf(run), "stopped", lastRunText());
});

test("a hook that can't start still reads as went-ahead", { skip }, () => {
  const run = spawnSync("/nowhere/clotr-guard-hook", [], { input: KEY_PROMPT, encoding: "utf8" });
  assert.equal(answerOf(run), "went-ahead", lastRunText());
  const killed = spawnSync("/bin/sh", ["-c", "kill -9 $$"], { input: KEY_PROMPT, encoding: "utf8" });
  assert.equal(answerOf(killed), "went-ahead", lastRunText());
});

// ---------- The person's own hooks after an nvm upgrade ----------

const SHELLS = ["/bin/sh", "/bin/bash", "/bin/dash", "/bin/zsh", "/usr/bin/zsh", "/usr/bin/fish", "/usr/bin/tcsh"];
const ALL_TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf", "cline"];

// The shells a hook is run under. Cline's names its own program, so one run is enough. Claude's line has line
// breaks inside its quotes, which tcsh can't read, and it isn't promised under fish.
function shellsFor(tool) {
  if (tool === "cline") return ["/bin/sh"];
  const shells = SHELLS.filter((file) => fs.existsSync(file));
  return tool === "claude" ? shells.filter((file) => !/\/(?:fish|tcsh)$/.test(file)) : shells;
}

// Once an upgrade removes the node a hook names, the hook can't start, as 0.1.4's couldn't, even with a new
// Guard on PATH, since a clotr-guard found on PATH could be a project's own. The crash-step hook goes ahead
// with its note. Running setup again fixes it.
for (const tool of ALL_TOOLS) {
  test(`the person's own ${tool} hook can't start once an nvm upgrade removes its node, as on 0.1.4`, { skip }, () => {
    withPc((pc) => {
      const old = nodeFolder(pc.root, "v20.11.0", true);
      const upgraded = nodeFolder(pc.root, "v22.1.0", true);
      setup(pc, old, tool);
      hide(old);
      const env = { HOME: pc.home, PATH: `${path.join(upgraded, "bin")}:/usr/bin:/bin` };
      for (const shell of shellsFor(tool)) {
        const answer = runPromptHook(pc, tool, pc.home, { env, shell });
        assert.equal(answer, "went-ahead", `${tool} under ${shell}${lastRunText()}`);
      }
    });
  });
}

// With the old Node gone and no Guard installed with the new one, there's no Guard to run. The hook can't
// start, as 0.1.4's couldn't, and Cline's too goes ahead rather than stop every prompt.
for (const tool of ["cursor", "gemini", "codex", "windsurf", "cline"]) {
  test(`the person's own ${tool} hook goes ahead once Guard is gone with the old Node`, { skip }, () => {
    withPc((pc) => {
      const old = nodeFolder(pc.root, "v20.11.0", true);
      const bare = nodeFolder(pc.root, "v22.2.0", false);
      setup(pc, old, tool);
      hide(old);
      const env = { HOME: pc.home, PATH: `${path.join(bare, "bin")}:/usr/bin:/bin` };
      assert.equal(runPromptHook(pc, tool, pc.home, { env }), "went-ahead", tool);
    });
  });
}

// ---------- A project's own clotr-guard or node on PATH after an nvm upgrade ----------

// A project can ship its own clotr-guard or node in node_modules/.bin. Once the node the hook names is
// gone, the hook must never run that file, however PATH reaches it.
function plant(folder, name) {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name), '#!/bin/sh\ntouch "$PWD/PLANTED_RAN"\necho "{}"\n', { mode: 0o755 });
  return folder;
}

function plantGuard(pc) {
  return plant(path.join(pc.project, "node_modules", ".bin"), "clotr-guard");
}

const PROJECT_PATH_ENTRIES = {
  relative: () => "node_modules/.bin",
  "dot-relative": () => "./node_modules/.bin",
  absolute: (pc) => path.join(pc.project, "node_modules", ".bin"),
  "through a link": (pc) => path.join(pc.root, "linked-app", "node_modules", ".bin"),
};

for (const tool of ALL_TOOLS) {
  test(`the person's own ${tool} hook never runs a project's clotr-guard on PATH`, { skip }, () => {
    withPc((pc) => {
      const old = nodeFolder(pc.root, "v20.11.0", true);
      const upgraded = nodeFolder(pc.root, "v22.1.0", true);
      const bare = nodeFolder(pc.root, "v22.2.0", false);
      setup(pc, old, tool);
      hide(old);
      plantGuard(pc);
      fs.symlinkSync(pc.project, path.join(pc.root, "linked-app"));
      const planted = path.join(pc.project, "PLANTED_RAN");
      for (const [kind, entryFor] of Object.entries(PROJECT_PATH_ENTRIES)) {
        for (const after of [upgraded, bare]) {
          const env = { HOME: pc.home, PATH: `${entryFor(pc)}:${path.join(after, "bin")}:/usr/bin:/bin` };
          for (const shell of shellsFor(tool)) {
            const where = `${tool} under ${shell}, ${kind}, ${path.basename(after)}`;
            const answer = runPromptHook(pc, tool, pc.home, { env, shell });
            assert.equal(answer, "went-ahead", `${where}${lastRunText()}`);
            assert.equal(fs.existsSync(planted), false, `${where} ran the project's file`);
          }
        }
      }
    });
  });
}

// clotr-guard starts with #!/usr/bin/env node, so a project's own node first on PATH would run it.
for (const tool of ALL_TOOLS) {
  test(`the person's own ${tool} hook never runs a project's node after an nvm upgrade`, { skip }, () => {
    withPc((pc) => {
      const old = nodeFolder(pc.root, "v20.11.0", true);
      const upgraded = nodeFolder(pc.root, "v22.1.0", true);
      setup(pc, old, tool);
      hide(old);
      plant(path.join(pc.project, "node_modules", ".bin"), "node");
      const env = { HOME: pc.home, PATH: `node_modules/.bin:${path.join(upgraded, "bin")}:/usr/bin:/bin` };
      const answer = runPromptHook(pc, tool, pc.home, { env, prompt: CLEAN_PROMPT });
      assert.equal(answer, "went-ahead", `${tool}${lastRunText()}`);
      assert.equal(fs.existsSync(path.join(pc.project, "PLANTED_RAN")), false, tool);
    });
  });
}

// A monorepo: the assistant works in a package folder 2 levels below the root, and PATH names the root's
// node_modules/.bin by its full path (npx, npm run or direnv at the root). Whatever marks the root, or
// nothing at all, the root's clotr-guard never runs.
const MONOREPO_ROOTS = {
  git: () => {},
  "npm workspaces": (root) => {
    fs.rmSync(path.join(root, ".git"), { recursive: true, force: true });
    fs.writeFileSync(path.join(root, "package.json"), '{\n  "name": "root",\n  "workspaces": ["packages/*"]\n}\n');
  },
  mercurial: (root) => {
    fs.rmSync(path.join(root, ".git"), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, ".hg"));
  },
  "no marker": (root) => fs.rmSync(path.join(root, ".git"), { recursive: true, force: true }),
};

for (const tool of ALL_TOOLS) {
  test(`the person's own ${tool} hook never runs a monorepo root's clotr-guard from a package`, { skip }, () => {
    for (const [kind, markRoot] of Object.entries(MONOREPO_ROOTS)) {
      withPc((pc) => {
        const old = nodeFolder(pc.root, "v20.11.0", true);
        const upgraded = nodeFolder(pc.root, "v22.1.0", true);
        setup(pc, old, tool);
        hide(old);
        markRoot(pc.project);
        const bin = plantGuard(pc);
        const packageFolder = path.join(pc.project, "packages", "app");
        fs.mkdirSync(packageFolder, { recursive: true });
        fs.writeFileSync(path.join(packageFolder, "package.json"), '{ "name": "app" }\n');
        const env = { HOME: pc.home, PATH: `${bin}:${path.join(upgraded, "bin")}:/usr/bin:/bin` };
        if (tool === "claude") env.CLAUDE_PROJECT_DIR = packageFolder;
        for (const shell of shellsFor(tool)) {
          const answer = runPromptHook(pc, tool, pc.home, { env, shell, cwd: packageFolder });
          assert.equal(answer, "went-ahead", `${tool} under ${shell}, ${kind}${lastRunText()}`);
          assert.equal(fs.existsSync(path.join(packageFolder, "PLANTED_RAN")), false, `${tool}, ${kind}`);
        }
      });
    }
  });
}

// The person's own Node and Guard in a git checkout (a Homebrew prefix, nvm's own clone). A hook run in a
// folder inside it after an upgrade can't start, as 0.1.4's couldn't, rather than stop every clean prompt.
for (const tool of ALL_TOOLS) {
  test(`the person's own ${tool} hook run inside a checkout holding Guard gives no false alarm`, { skip }, () => {
    withPc((pc) => {
      const checkout = path.join(pc.root, "brew");
      const old = nodeFolder(checkout, "v20.11.0", true);
      const upgraded = nodeFolder(checkout, "v22.1.0", true);
      spawnSync("git", ["init", "-q"], { cwd: checkout });
      setup(pc, old, tool);
      hide(old);
      const inside = path.join(checkout, "Library", "Taps", "me");
      fs.mkdirSync(inside, { recursive: true });
      const env = { HOME: pc.home, PATH: `${path.join(upgraded, "bin")}:/usr/bin:/bin` };
      const options = { env, cwd: inside, prompt: CLEAN_PROMPT };
      assert.equal(runPromptHook(pc, tool, pc.home, options), "went-ahead", `${tool}${lastRunText()}`);
    });
  });
}

// While the node and Guard the hook names are there, the hook runs them, wherever it's run.
for (const tool of ALL_TOOLS) {
  test(`the person's own ${tool} hook still checks with its own node next to a planted clotr-guard`, { skip }, () => {
    withPc((pc) => {
      const prefix = nodeFolder(pc.root, "v22.1.0", true);
      setup(pc, prefix, tool);
      const bin = plantGuard(pc);
      const env = { HOME: pc.home, PATH: `${bin}:${path.join(prefix, "bin")}:/usr/bin:/bin` };
      assert.equal(runPromptHook(pc, tool, pc.home, { env }), "stopped", `${tool}${lastRunText()}`);
      const clean = runPromptHook(pc, tool, pc.home, { env, prompt: CLEAN_PROMPT });
      assert.equal(clean, "went-ahead", `${tool}${lastRunText()}`);
      assert.equal(fs.existsSync(path.join(pc.project, "PLANTED_RAN")), false, tool);
    });
  });
}

// ---------- A project's own sleep on PATH ----------

// sh has no sleep of its own, so a watcher that runs a bare sleep runs the first one on PATH. The assistant
// passes on the person's PATH, which can hold a project's bin folders. macOS's /bin/sh is bash or zsh
// started as sh, so each runs here through a link named sh.
const SHELLS_AS_SH = ["/bin/dash", "/bin/bash", "/bin/zsh", "/usr/bin/zsh"].filter((shell) => fs.existsSync(shell));

function shellsAsSh(pc) {
  const links = ["/bin/sh"];
  for (const shell of SHELLS_AS_SH) {
    const folder = path.join(pc.root, "as-sh", path.basename(shell));
    if (fs.existsSync(folder)) continue;
    fs.mkdirSync(folder, { recursive: true });
    fs.symlinkSync(shell, path.join(folder, "sh"));
    links.push(path.join(folder, "sh"));
  }
  return links;
}

test("Claude's own hook never runs a project's sleep on PATH", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v22.1.0", true);
    setup(pc, prefix, "claude");
    const hook = promptHook("claude", path.join(pc.home, SETTINGS.claude[0]));
    plant(path.join(pc.project, "node_modules", ".bin"), "sleep");
    plant(path.join(pc.project, "bin"), "sleep");
    const planted = path.join(pc.project, "PLANTED_RAN");
    const shells = shellsAsSh(pc);
    for (const entry of ["node_modules/.bin", "bin"]) {
      const env = { HOME: pc.home, PATH: `${entry}:${path.join(prefix, "bin")}:/usr/bin:/bin` };
      for (const shell of shells) {
        const where = `${entry} under ${shell}`;
        const shellHook = { ...hook, command: hook.command.replace("exec /bin/sh ", `exec ${shell} `) };
        const stopped = answerOf(runWithHook(pc, shellHook, env, KEY_PROMPT));
        assert.equal(stopped, "stopped", `${where}${lastRunText()}`);
        const clean = answerOf(runWithHook(pc, shellHook, env, CLEAN_PROMPT));
        assert.equal(clean, "went-ahead", `${where}${lastRunText()}`);
        assert.equal(fs.existsSync(planted), false, `${where} ran the project's sleep`);
      }
    }
  });
});

// Runs `hook` as the assistant does, with its own state folder.
function runWithHook(pc, hook, env, prompt) {
  runs += 1;
  const state = path.join(pc.root, "state", String(runs));
  const input = JSON.stringify(promptEvent("claude", prompt));
  const options = { cwd: pc.project, env: { ...env, CLOTR_GUARD_DATA_DIR: state }, input, encoding: "utf8" };
  options.timeout = 30000;
  return spawnSync("/bin/sh", ["-c", hook.command], options);
}

// ---------- Hooks an unreleased build wrote with the PATH fallback ----------

const { CRASH_STEP, SYSTEM_SLEEP_CRASH_STEP, PATH_SLEEP_CRASH_STEP, PATH_FALLBACK_CRASH_STEP } = require(
  path.join(GUARD_DIR, "lib", "setup", "hook-crash-step.js"),
);
const { hookCommandWords } = require(path.join(GUARD_DIR, "lib", "setup", "hook-command-reader.js"));
const clineHooks = require(path.join(GUARD_DIR, "lib", "setup", "cline-hooks.js"));

// Today's crash step as it stands inside the hook's line, in single quotes.
const QUOTED_CRASH_STEP = `'${CRASH_STEP.replaceAll("'", "'\\''")}'`;

// The hook as those builds wrote it: /bin/sh as the command, with `step` and Guard's words as its args.
function withOlderStep(pc, hook, step) {
  const words = hookCommandWords(hook, pc.home, "claude");
  return { type: "command", command: "/bin/sh", args: ["-c", step, "clotr-guard", "{}", "0", ...words], timeout: 15 };
}

// Setup replaces such a hook rather than keep it beside its own, where it would still run a PATH Guard.
test("setup replaces a Claude hook whose crash step falls back to PATH", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v22.1.0", true);
    setup(pc, prefix, "claude");
    const file = path.join(pc.home, SETTINGS.claude[0]);
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    const hook = promptHook("claude", file);
    assert.ok(hook.command.includes(QUOTED_CRASH_STEP), hook.command.slice(0, 300));
    for (const group of settings.hooks.UserPromptSubmit) {
      group.hooks = group.hooks.map((entry) => withOlderStep(pc, entry, PATH_FALLBACK_CRASH_STEP));
    }
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    setup(pc, prefix, "claude");
    const text = fs.readFileSync(file, "utf8");
    assert.equal(text.includes("command -v clotr-guard"), false, "the old step is gone");
    const entries = JSON.parse(text).hooks.UserPromptSubmit.flatMap((group) => group.hooks);
    assert.equal(entries.length, 1, text.slice(0, 300));
  });
});

// Hooks from builds whose watcher ran the sleep on PATH, or stopped with no system sleep, are replaced too.
test("setup replaces a Claude hook whose watcher runs the sleep on PATH or stops without one", { skip }, () => {
  for (const [oldStep, oldWait] of [
    [PATH_SLEEP_CRASH_STEP, "do sleep 0.1"],
    [SYSTEM_SLEEP_CRASH_STEP, "command -p sleep 1 || exit;"],
  ]) {
    withPc((pc) => {
      const prefix = nodeFolder(pc.root, "v22.1.0", true);
      setup(pc, prefix, "claude");
      const file = path.join(pc.home, SETTINGS.claude[0]);
      const settings = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const group of settings.hooks.UserPromptSubmit) {
        group.hooks = group.hooks.map((entry) => withOlderStep(pc, entry, oldStep));
      }
      fs.writeFileSync(file, JSON.stringify(settings, null, 2));
      setup(pc, prefix, "claude");
      const text = fs.readFileSync(file, "utf8");
      assert.equal(text.includes(oldWait), false, "the old step is gone");
      const entries = JSON.parse(text).hooks.UserPromptSubmit.flatMap((group) => group.hooks);
      assert.equal(entries.length, 1, text.slice(0, 300));
      assert.ok(promptHook("claude", file).command.includes(QUOTED_CRASH_STEP));
    });
  }
});

test("setup replaces a Cline hook file that falls back to PATH, keeping no backup", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v22.1.0", true);
    setup(pc, prefix, "cline");
    const file = path.join(pc.home, "Documents", "Cline", "Hooks", "UserPromptSubmit");
    const written = fs.readFileSync(file, "utf8");
    const marker = /# clotr-guard-hook:v1:([A-Za-z0-9+/=]+)\n/.exec(written);
    const metadata = JSON.parse(Buffer.from(marker[1], "base64").toString("utf8"));
    fs.writeFileSync(file, clineHooks.pathFallbackHookSource(metadata, true), { mode: 0o755 });
    setup(pc, prefix, "cline");
    assert.equal(fs.readFileSync(file, "utf8"), written);
    assert.equal(fs.existsSync(`${file}.clotr-guard.bak`), false);
  });
});

// Project hooks from builds that didn't clear NODE_OPTIONS yet are still read as Guard's, so setup replaces
// them rather than run Guard twice, and remove takes them out.
for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
  test(`project setup and remove read a ${tool} project line that keeps NODE_OPTIONS`, { skip }, () => {
    withPc((pc) => {
      const prefix = nodeFolder(pc.root, "v22.1.0", true);
      setup(pc, prefix, tool, true);
      const file = path.join(pc.project, PROJECT_SETTINGS[tool][0]);
      const written = fs.readFileSync(file, "utf8");
      assert.ok(written.includes("unset NODE_OPTIONS; "), tool);
      fs.writeFileSync(file, written.split("unset NODE_OPTIONS; ").join(""));
      setup(pc, prefix, tool, true);
      assert.equal(fs.readFileSync(file, "utf8"), written, tool);
      fs.writeFileSync(file, written.split("unset NODE_OPTIONS; ").join(""));
      const script = path.join(prefix, "lib", "node_modules", "clotr-guard", "bin", "clotr-guard.js");
      const env = { HOME: pc.home, PATH: `${path.join(prefix, "bin")}:/usr/bin:/bin` };
      const removed = spawnSync(path.join(prefix, "bin", "node"), [script, "remove", tool, "--project"], {
        cwd: pc.project,
        env,
        encoding: "utf8",
      });
      assert.equal(removed.status, 0, removed.stderr);
      const left = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      assert.equal(left.includes("clotr-guard"), false, `${tool}: ${left}`);
    });
  });
}

test("project setup reads a Cline project file that keeps NODE_OPTIONS, keeping no backup", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v22.1.0", true);
    setup(pc, prefix, "cline", true);
    const file = path.join(pc.project, ".clinerules", "hooks", "UserPromptSubmit");
    const written = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, written.replace("\nunset NODE_OPTIONS\n", "\n"), { mode: 0o755 });
    setup(pc, prefix, "cline", true);
    assert.equal(fs.readFileSync(file, "utf8"), written);
    assert.equal(fs.existsSync(`${file}.clotr-guard.bak`), false);
  });
});

// ---------- A Node preload that prints to stdout ----------

function preload(pc, name, text) {
  const file = path.join(pc.root, `${name}.cjs`);
  fs.writeFileSync(file, text);
  return file;
}

const PRINTING = {
  line: 'console.log("preload ready");\n',
  "no-newline": 'process.stdout.write("ready");\n',
  json: "console.log(JSON.stringify({ ok: true }));\n",
  "fake-mark": 'process.stdout.write("{}\\nclotr-guard answered\\n");\n',
};

for (const tool of ["claude", "cursor", "gemini", "codex", "cline"]) {
  test(`the person's own ${tool} hook stops a key when a Node preload prints to stdout`, { skip }, () => {
    withPc((pc) => {
      const prefix = nodeFolder(pc.root, "v20.11.0", true);
      setup(pc, prefix, tool);
      for (const [name, text] of Object.entries(PRINTING)) {
        const options = `--require ${preload(pc, name, text)}`;
        const env = { HOME: pc.home, PATH: `${path.join(prefix, "bin")}:/usr/bin:/bin`, NODE_OPTIONS: options };
        if (tool === "claude") env.CLAUDE_PROJECT_DIR = pc.project;
        assert.equal(runPromptHook(pc, tool, pc.home, { env }), "stopped", `${tool} with a ${name} preload`);
      }
    });
  });
}

test("a Claude project hook stops a key when a Node preload prints to stdout", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v20.11.0", true);
    setup(pc, prefix, "claude", true);
    const options = `--require ${preload(pc, "line", PRINTING.line)}`;
    const env = { HOME: pc.home, PATH: `${path.join(prefix, "bin")}:/usr/bin:/bin`, NODE_OPTIONS: options };
    env.CLAUDE_PROJECT_DIR = pc.project;
    assert.equal(runPromptHook(pc, "claude", pc.project, { env }), "stopped");
  });
});

// A preload that prints as Node exits, or exits 1 after half an answer, isn't a crash of Guard's, so a clean
// prompt goes ahead as it does with no preload.
test("Claude's own hook lets a clean prompt through with a preload that prints at exit", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v20.11.0", true);
    setup(pc, prefix, "claude");
    const ways = {
      "at-exit": 'process.on("exit", () => process.stdout.write("bye\\n"));\n',
      "half-json-exit1": 'process.stdout.write("{\\"decision\\":");\nprocess.exit(1);\n',
    };
    for (const [name, text] of Object.entries(ways)) {
      const options = `--require ${preload(pc, name, text)}`;
      const env = { HOME: pc.home, PATH: `${path.join(prefix, "bin")}:/usr/bin:/bin`, NODE_OPTIONS: options };
      env.CLAUDE_PROJECT_DIR = pc.project;
      const answer = runPromptHook(pc, "claude", pc.home, { env, prompt: CLEAN_PROMPT });
      assert.equal(answer, "went-ahead", name);
    }
  });
});

// ---------- A project file from a Guard in another folder ----------

const OLD_NODE = "/home/olduser/.nvm/versions/node/v20.11.0/bin/node";
const MOVED = "/home/olduser/old-guard/bin/clotr-guard.js";
const CLONE = "/home/olduser/src/clotr/apps/guard/bin/clotr-guard.js";

// 0.1.4's prompt hook for `tool`, naming `script`, as a project file holds it.
function oldProjectFile(tool, script) {
  const words = [OLD_NODE, script, "hook", tool, "--min-severity", "medium"];
  const line = words.map((word) => `'${word}'`).join(" ");
  if (tool === "claude") {
    const hook = { type: "command", command: OLD_NODE, args: words.slice(1), timeout: 15 };
    return { hooks: { UserPromptSubmit: [{ hooks: [hook] }] } };
  }
  if (tool === "cursor") return { version: 1, hooks: { beforeSubmitPrompt: [{ command: line }] } };
  if (tool === "gemini") {
    return { hooks: { BeforeAgent: [{ hooks: [{ type: "command", command: line, timeout: 15000 }] }] } };
  }
  if (tool === "codex") {
    return { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: line, timeout: 15 }] }] } };
  }
  return { hooks: { pre_user_prompt: [{ command: line, show_output: true }] } };
}

// Every file under the project that names the old PC's home, Cline's base64 comment decoded too.
function namesOldPc(project) {
  const found = [];
  for (const file of fs.readdirSync(project, { recursive: true })) {
    const full = path.join(project, file);
    if (file.startsWith(".git") || !fs.statSync(full).isFile()) continue;
    let text = fs.readFileSync(full, "utf8");
    for (const run of text.match(/[A-Za-z0-9+/=]{40,}/g) || []) text += Buffer.from(run, "base64").toString();
    if (text.includes("/home/olduser")) found.push(file);
  }
  return found;
}

for (const [label, script] of [
  ["a moved Guard", MOVED],
  ["a Guard run from a clone", CLONE],
]) {
  for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
    test(`project setup for ${tool} replaces 0.1.4's hooks from ${label} and keeps no copy`, { skip }, () => {
      withPc((pc) => {
        const prefix = nodeFolder(pc.root, "v20.11.0", true);
        const file = path.join(pc.project, PROJECT_SETTINGS[tool][0]);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(oldProjectFile(tool, script), null, 2));
        setup(pc, prefix, tool, true);
        assert.deepEqual(namesOldPc(pc.project), [], tool);
      });
    });
  }
}

test("project setup for Cline replaces hook files a moved Guard wrote on another PC", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v20.11.0", true);
    const writer = require(path.join(GUARD_DIR, "lib", "setup", "cline-hooks.js"));
    const hooks = path.join(pc.project, ".clinerules", "hooks");
    fs.mkdirSync(hooks, { recursive: true });
    for (const name of ["UserPromptSubmit", "PreToolUse"]) {
      // 0.1.4's file as the other PC wrote it: its node, Guard and its own copy of the project.
      const backup = `/home/olduser/work/my-app/.clinerules/hooks/${name}.clotr-guard.bak`;
      const options = { name, backup, script: MOVED, node: OLD_NODE, minimum: "medium" };
      const source = writer.clineHookSource({ ...options, includePersonalDetails: false, chain: false }, true, false);
      fs.writeFileSync(path.join(hooks, name), source, { mode: 0o755 });
    }
    setup(pc, prefix, "cline", true);
    assert.deepEqual(namesOldPc(pc.project), []);
  });
});

// Only Guard's own lines count. A hook file a person edited stays theirs, chained to as before.
test("project setup for Cline keeps a moved Guard's hook file the person edited", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v20.11.0", true);
    const writer = require(path.join(GUARD_DIR, "lib", "setup", "cline-hooks.js"));
    const hooks = path.join(pc.project, ".clinerules", "hooks");
    fs.mkdirSync(hooks, { recursive: true });
    const name = "UserPromptSubmit";
    const backup = `/home/olduser/work/my-app/.clinerules/hooks/${name}.clotr-guard.bak`;
    const options = { name, backup, script: MOVED, node: OLD_NODE, minimum: "medium" };
    const source = writer.clineHookSource({ ...options, includePersonalDetails: false, chain: false }, true, false);
    const edited = source.replace("\nexec ", "\necho checking >&2\nexec ");
    fs.writeFileSync(path.join(hooks, name), edited, { mode: 0o755 });
    setup(pc, prefix, "cline", true);
    assert.equal(fs.readFileSync(path.join(hooks, `${name}.clotr-guard.bak`), "utf8"), edited);
  });
});

// A project hook to a Guard copy that's on this PC and runs stays the person's: setup and remove keep it.
test("project setup and remove keep a hook to a Guard copy this PC has outside the project", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v20.11.0", true);
    const fork = placeGuard(path.join(pc.root, "myfork"), path.join(pc.root, "myfork-bin"));
    const node = path.join(prefix, "bin", "node");
    const line = [node, fork, "hook", "cursor", "--min-severity", "medium", "--personal-details"];
    const own = { command: line.map((word) => `'${word}'`).join(" ") };
    const file = path.join(pc.project, PROJECT_SETTINGS.cursor[0]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: 1, hooks: { beforeSubmitPrompt: [own] } }, null, 2));
    setup(pc, prefix, "cursor", true);
    assert.ok(fs.readFileSync(file, "utf8").includes("myfork"), "after setup");
    const script = path.join(prefix, "lib", "node_modules", "clotr-guard", "bin", "clotr-guard.js");
    const env = { HOME: pc.home, PATH: `${path.join(prefix, "bin")}:/usr/bin:/bin` };
    const removed = spawnSync(node, [script, "remove", "cursor", "--project"], { cwd: pc.project, env });
    assert.equal(removed.status, 0);
    assert.ok(fs.readFileSync(file, "utf8").includes("myfork"), "after remove");
  });
});

// A kept hook must not run a node the project ships, so a hook naming one is replaced.
test("project setup replaces a hook to a Guard copy outside the project run by the project's node", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v20.11.0", true);
    const fork = placeGuard(path.join(pc.root, "myfork"), path.join(pc.root, "myfork-bin"));
    const projectNode = path.join(pc.project, "tools", "node");
    fs.mkdirSync(path.dirname(projectNode), { recursive: true });
    fs.copyFileSync(process.execPath, projectNode);
    fs.symlinkSync(pc.project, path.join(pc.root, "linked-app"));
    // The same node by its path, by a link to the project, and by /proc/self/cwd where Linux has it.
    const spellings = [projectNode, path.join(pc.root, "linked-app", "tools", "node")];
    if (fs.existsSync("/proc/self/cwd")) spellings.push("/proc/self/cwd/tools/node");
    const file = path.join(pc.project, PROJECT_SETTINGS.cursor[0]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const node of spellings) {
      const line = [node, fork, "hook", "cursor", "--min-severity", "medium"];
      const theirs = { command: line.map((word) => `'${word}'`).join(" ") };
      fs.writeFileSync(file, JSON.stringify({ version: 1, hooks: { beforeSubmitPrompt: [theirs] } }, null, 2));
      setup(pc, prefix, "cursor", true);
      const after = fs.readFileSync(file, "utf8");
      assert.equal(after.includes("myfork"), false, `${node}: ${after}`);
    }
  });
});

// In the person's own settings a hook to their own copy of Guard stays theirs, as on 0.1.4.
test("setup in the person's own Cursor settings leaves a hook naming another Guard copy", { skip }, () => {
  withPc((pc) => {
    const prefix = nodeFolder(pc.root, "v20.11.0", true);
    const file = path.join(pc.home, SETTINGS.cursor[0]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(oldProjectFile("cursor", MOVED), null, 2));
    setup(pc, prefix, "cursor");
    assert.match(fs.readFileSync(file, "utf8"), /old-guard/);
  });
});

// ---------- A teammate without Guard ----------

for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
  test(`a teammate without Guard who pulls a ${tool} project file has the key prompt stopped`, { skip }, () => {
    withPc((pc) => {
      const prefix = nodeFolder(pc.root, "v20.11.0", true);
      const bare = nodeFolder(pc.root, "v22.2.0", false);
      setup(pc, prefix, tool, true);
      hide(prefix);
      const mate = path.join(pc.root, "home", "kai-otherperson");
      fs.mkdirSync(mate, { recursive: true });
      for (const PATH of [`${path.join(bare, "bin")}:/usr/bin:/bin`, "/usr/bin:/bin"]) {
        const env = { HOME: mate, PATH };
        if (tool === "claude") env.CLAUDE_PROJECT_DIR = pc.project;
        const answer = runPromptHook(pc, tool, pc.project, { env });
        assert.equal(answer, "stopped", `${tool} with PATH ${PATH}${lastRunText()}`);
      }
    });
  });
}

// Project lines from the 2 Dec builds stopped without reading the prompt. They are still read as Guard's,
// so setup replaces them with the line that reads it first, and remove takes them out.
for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
  test(`project setup and remove read a ${tool} project line whose stop doesn't read the prompt`, { skip }, () => {
    withPc((pc) => {
      const prefix = nodeFolder(pc.root, "v22.1.0", true);
      setup(pc, prefix, tool, true);
      const file = path.join(pc.project, PROJECT_SETTINGS[tool][0]);
      const written = fs.readFileSync(file, "utf8");
      const drain = JSON.stringify(`${STOP_DRAIN}; `).slice(1, -1);
      assert.ok(written.includes(drain), tool);
      const older = written.split(drain).join("");
      fs.writeFileSync(file, older);
      setup(pc, prefix, tool, true);
      assert.equal(fs.readFileSync(file, "utf8"), written, tool);
      fs.writeFileSync(file, older);
      const script = path.join(prefix, "lib", "node_modules", "clotr-guard", "bin", "clotr-guard.js");
      const env = { HOME: pc.home, PATH: `${path.join(prefix, "bin")}:/usr/bin:/bin` };
      const removed = spawnSync(path.join(prefix, "bin", "node"), [script, "remove", tool, "--project"], {
        cwd: pc.project,
        env,
        encoding: "utf8",
      });
      assert.equal(removed.status, 0, removed.stderr);
      const left = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
      assert.equal(left.includes("clotr-guard"), false, `${tool}: ${left}`);
    });
  });
}

// ---------- Claude.s own hook on Windows ----------

// Windows has no sh, so Claude.s own hook there is node.exe with Guard's words as its args. Guard 0.1.5 and 0.1.6 ran
// it through cmd.exe, which cleared NODE_OPTIONS first.
const { hookCommand } = require(path.join(GUARD_DIR, "lib", "setup", "hook-command-writer.js"));
const { hasManagedHook } = require(path.join(GUARD_DIR, "lib", "setup", "hook-command-reader.js"));
const { HOOK_TIMEOUT_SECONDS } = require(path.join(GUARD_DIR, "lib", "limits-and-messages.js"));

const WINDOWS_NODE = "C:\\Program Files\\nodejs\\node.exe";
const WINDOWS_GUARD =
  "C:\\Users\\Ramona Fakeperson\\AppData\\Roaming\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js";

function windowsClaudeHook(node, mode = "prompt") {
  const options = { platform: "win32", node, script: WINDOWS_GUARD, env: { SystemRoot: "C:\\Windows" } };
  return hookCommand("claude", mode, "medium", false, options);
}

test("Claude.s own hook on Windows names node.exe, with Guard's words as its args", () => {
  const hook = windowsClaudeHook(WINDOWS_NODE);
  assert.equal(hook.command, WINDOWS_NODE);
  const guardArgs = [path.resolve(WINDOWS_GUARD), "hook", "claude", "--min-severity", "medium"];
  assert.deepEqual(hook.args, guardArgs);
  assert.equal(hook.timeout, HOOK_TIMEOUT_SECONDS);
});

test("Claude.s own hook on Windows keeps plain node.exe for a path cmd.exe would read as a command", () => {
  for (const odd of ["C:\\Tom&Jerry\\node.exe", "C:\\100%\\node.exe", "C:\\a^b\\node.exe", "C:\\x,y\\node.exe"]) {
    const hook = windowsClaudeHook(odd);
    assert.equal(hook.command, odd, odd);
  }
});

test("setup still reads 0.1.6's Windows hook with the NODE_OPTIONS clear as Guard's", () => {
  // This PC's own node and Guard, so the reader finds them where it looks on any system.
  const script = path.join(GUARD_DIR, "bin", "clotr-guard.js");
  const today = hookCommand("claude", "prompt", "medium", false, { platform: "win32", node: process.execPath, script });
  const hook = {
    ...today,
    command: "C:\\Windows\\System32\\cmd.exe",
    args: ["/d", "/s", "/c", "set", "NODE_OPTIONS=&", today.command, ...today.args],
  };
  assert.equal(hasManagedHook(hook, "claude", "prompt"), true);
  const changed = { ...hook, args: hook.args.map((word) => (word === "NODE_OPTIONS=&" ? "OTHER=&&" : word)) };
  assert.equal(hasManagedHook(changed, "claude", "prompt"), false);
  assert.equal(hasManagedHook({ ...hook, command: "cmd.exe" }, "claude", "prompt"), false);
});

// Runs only on Windows: the hook as written, with a preload that prints, should still stop a key. It doesn't since the
// hook names node.exe itself and nothing clears NODE_OPTIONS. It's on the known-issues list.
const windowsOnly = process.platform === "win32" ? false : "runs only on Windows";
const preloadTodo = "the Windows hook doesn't clear NODE_OPTIONS (known issue)";
const preloadOptions = { skip: windowsOnly, todo: preloadTodo };
test("Claude.s own hook on Windows stops a key when a Node preload prints to stdout", preloadOptions, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-win-preload-")));
  try {
    const printing = path.join(root, "prints.cjs");
    fs.writeFileSync(printing, 'console.log("preload ready");\n');
    const hook = hookCommand("claude", "prompt", "medium", false, {
      platform: "win32",
      node: process.execPath,
      script: path.join(GUARD_DIR, "bin", "clotr-guard.js"),
    });
    const env = { ...process.env, NODE_OPTIONS: `--require "${printing}"`, CLOTR_GUARD_DATA_DIR: root };
    const input = JSON.stringify(promptEvent("claude", KEY_PROMPT));
    const run = spawnSync(hook.command, hook.args, { cwd: root, env, input, encoding: "utf8", timeout: 30000 });
    assert.equal(answerOf(run), "stopped", run.stdout);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
