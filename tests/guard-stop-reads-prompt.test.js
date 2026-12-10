"use strict";
/* global require, __dirname, process, setTimeout, clearTimeout */

// A project hook on a teammate's PC without Guard stops the prompt with exit 2. If it exits before the
// tool has written the prompt, that write fails, and a tool might read the failed write as a crash. So
// each stop reads the prompt first, and never waits long for a tool that keeps the input open.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const GUARD_DIR = process.env.GUARD_UNDER_TEST || path.join(__dirname, "..", "apps", "guard");
const { hookCommand } = require(path.join(GUARD_DIR, "lib", "setup", "hook-command-writer.js"));
const { writeLauncher, launcherPath } = require(path.join(GUARD_DIR, "lib", "setup", "guard-launcher.js"));

const skip = process.platform === "win32" ? "the stop lines here are Mac and Linux lines" : false;

// ---------- The stops ----------

const SH_SHELLS = ["/bin/sh", "/bin/bash", "/bin/dash", "/usr/bin/dash", "/bin/zsh", "/usr/bin/zsh"];
const SHELLS = SH_SHELLS.filter((shell) => fs.existsSync(shell));
const DOCK_PATH = "/usr/bin:/bin";
const TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf"];

// A prompt far bigger than a pipe holds, so a stop that never reads it always makes the tool's write fail.
const BIG_PROMPT = JSON.stringify({ prompt: `deploy with the made-up key ${"x".repeat(256 * 1024)}` });

// The project line on a Mac or Linux PC, the line a project set up on Windows runs there, and the
// launcher once the node it names is gone. Each is run with no clotr-guard on PATH, so each one stops.
function stops(home) {
  const lines = [];
  for (const tool of TOOLS) {
    const bare = hookCommand(tool, "prompt", "medium", false, { portable: true, platform: "linux" });
    lines.push({ name: `${tool} project line`, command: bare.command, home });
  }
  for (const tool of ["cursor", "gemini"]) {
    const windows = hookCommand(tool, "prompt", "medium", false, { portable: true, platform: "win32" });
    lines.push({ name: `${tool} line set up on Windows`, command: windows.command, home });
  }
  return lines;
}

function withHome(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-stop-reads-"));
  const home = path.join(root, "kai-otherperson");
  const launcherHome = path.join(root, "ramona-fakeperson");
  fs.mkdirSync(home);
  fs.mkdirSync(launcherHome);
  writeLauncher(launcherHome, path.join(root, "removed", "bin", "node"), path.join(root, "removed", "clotr-guard.js"));
  try {
    const launcherLine = hookCommand("cursor", "prompt", "medium", false, { portable: true, platform: "linux" });
    callback([
      ...stops(home),
      { name: "launcher with its node gone", command: launcherLine.command, home: launcherHome },
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ---------- The tool's write lands ----------

test("every stop reads the whole prompt, so the tool's write never fails", { skip }, () => {
  withHome((lines) => {
    for (const shell of SHELLS) {
      for (const line of lines) {
        const env = { HOME: line.home, PATH: DOCK_PATH };
        const run = spawnSync(shell, ["-c", line.command], { env, input: BIG_PROMPT, encoding: "utf8" });
        const where = `${line.name} in ${shell}`;
        assert.equal(run.error?.code, undefined, `${where}: the tool's write failed`);
        assert.equal(run.status, 2, where);
        assert.equal(run.stdout, "", where);
        assert.match(run.stderr, /Clotr couldn't check this/, where);
      }
    }
  });
});

// ---------- A tool that never closes the input ----------

// The stop waits for the input a second at most. A stop that waited for the tool to close it would
// run into the tool's hook timeout, which a tool may read as "go ahead".
const PROMPT_BOUND_MS = 5000;

function exitWithInputOpen(shell, line) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(shell, ["-c", line.command], { env: { HOME: line.home, PATH: DOCK_PATH } });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    // Still running well past the bound: end it, so the test reports it rather than hanging.
    const ender = setTimeout(() => child.kill("SIGKILL"), PROMPT_BOUND_MS * 2);
    child.stdin.write('{"prompt":"made-up text, then the input stays open"}\n');
    child.on("close", (status) => {
      clearTimeout(ender);
      child.stdin.destroy();
      resolve({ status, stderr, ms: Date.now() - started });
    });
  });
}

test("every stop still exits 2 promptly when the tool never closes the input", { skip }, async () => {
  const shell = SHELLS[0];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-stop-open-"));
  try {
    const launcherHome = path.join(root, "ramona-fakeperson");
    fs.mkdirSync(launcherHome);
    writeLauncher(launcherHome, path.join(root, "gone", "node"), path.join(root, "gone", "clotr-guard.js"));
    const lines = stops(root);
    lines.push({ ...lines[1], name: "launcher with its node gone", home: launcherHome });
    const runs = await Promise.all(lines.map((line) => exitWithInputOpen(shell, line)));
    runs.forEach((run, index) => {
      const where = `${lines[index].name}: exit ${run.status} after ${run.ms} ms`;
      assert.equal(run.status, 2, where);
      assert.ok(run.ms < PROMPT_BOUND_MS, where);
      assert.match(run.stderr, /Clotr couldn't check this/, where);
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- Lines from the 2 Dec builds ----------

const { STOP_DRAIN } = require(path.join(GUARD_DIR, "lib", "setup", "hook-command-writer.js"));
const { hasManagedHook } = require(path.join(GUARD_DIR, "lib", "setup", "hook-command-reader.js"));

// Those builds wrote the same lines with a stop that didn't read the prompt. They stay Clotr's own, so
// setup replaces them and remove takes them out, while a line someone changed stays theirs.
test("project lines whose stop doesn't read the prompt are still Clotr's own", () => {
  const forms = [
    { platform: "linux", drain: `${STOP_DRAIN}; ` },
    { platform: "win32", drain: `/bin/sh -c '${STOP_DRAIN}';` },
  ];
  for (const { platform, drain } of forms) {
    for (const tool of ["cursor", "gemini"]) {
      for (const mode of ["prompt", "read", "shell"]) {
        const hook = hookCommand(tool, mode, "medium", false, { portable: true, platform });
        const where = `${tool} ${mode} set up on ${platform}`;
        assert.ok(hook.command.includes(drain), where);
        const older = { ...hook, command: hook.command.replace(drain, "") };
        assert.equal(hasManagedHook(older, tool, mode, process.cwd(), true), true, where);
        const changed = { ...hook, command: hook.command.replace(drain, drain.replace("sleep 1", "sleep 9")) };
        assert.equal(hasManagedHook(changed, tool, mode, process.cwd(), true), false, where);
      }
    }
  }
});

// ---------- A tool that starts the hook with no input at all ----------

// Any of these may be /bin/sh. The first two are on every Linux runner, so a missing one fails rather than
// skips. The rest run where they're installed: GitHub's Ubuntu image has no busybox, for one.
const AS_SH = [
  { name: "dash", argv: ["dash"], required: true },
  { name: "bash --posix", argv: ["bash", "--posix"], required: true },
  { name: "busybox ash", argv: ["busybox", "ash"] },
  { name: "zsh --emulate sh", argv: ["zsh", "--emulate", "sh"] },
  { name: "ksh", argv: ["ksh"] },
  { name: "mksh", argv: ["mksh"] },
];

function onDockPath(program) {
  return DOCK_PATH.split(":").some((folder) => fs.existsSync(path.join(folder, program)));
}

// The text the project line hands to /bin/sh, so it can run in each shell that may be sh.
function innerLine(command) {
  const start = "/bin/sh -c '";
  assert.ok(command.startsWith(start) && command.endsWith("'"), command);
  return command.slice(start.length, -1);
}

// Runs the shell on `words` with fd 0 closed, which isn't the same as an empty input.
function runWithInputClosed(argv, words, home) {
  const closer = ["-c", 'exec "$@" <&-', "closer", ...argv, ...words];
  const env = { HOME: home, PATH: DOCK_PATH };
  return spawnSync("/bin/sh", closer, { env, encoding: "utf8", timeout: PROMPT_BOUND_MS * 2 });
}

test("every stop still exits 2 when the tool starts it with no input", { skip }, (t) => {
  const misses = [];
  withHome((lines) => {
    const launcher = lines.find((line) => line.name.startsWith("launcher"));
    const launcherScript = launcherPath(launcher.home);
    const texts = lines.map((line) => {
      const text = line.name.endsWith("project line") ? innerLine(line.command) : line.command;
      return { ...line, words: ["-c", text] };
    });
    texts.push({ name: "launcher script", words: [launcherScript, "prompt", "cursor"], home: launcher.home });
    for (const shell of AS_SH) {
      if (!onDockPath(shell.argv[0])) {
        assert.ok(!shell.required, `${shell.name} isn't installed, and this test needs it`);
        t.diagnostic(`${shell.name}: not installed, 0 runs`);
        continue;
      }
      let passed = 0;
      for (const line of texts) {
        const run = runWithInputClosed(shell.argv, line.words, line.home);
        const stopped = run.status === 2 && /Clotr couldn't check this/.test(run.stderr);
        if (stopped) passed += 1;
        else misses.push(`${line.name} in ${shell.name}: exit ${run.status}, ${run.stderr.trim()}`);
      }
      t.diagnostic(`${shell.name}: ${texts.length} runs, ${passed} exit 2 with the message`);
    }
  });
  assert.deepEqual(misses, []);
});

// ---------- Lines from the 8 Dec builds ----------

// Their stop opened the input with a plain exec, which a closed stdin could end with exit 1.
const EIGHT_DEC_DRAIN =
  "exec 3<&0; { { while read -r line; do :; done; echo; } <&3 2>/dev/null & " +
  "{ command -p sleep 1; echo; } 3<&- 2>/dev/null & } | read -r line";

test("project lines with the 8 Dec stop are still Clotr's own, so setup repairs them", () => {
  for (const platform of ["linux", "win32"]) {
    for (const tool of TOOLS) {
      for (const mode of ["prompt", "read", "shell"]) {
        const hook = hookCommand(tool, mode, "medium", false, { portable: true, platform });
        if (!hook.command.includes(STOP_DRAIN)) continue;
        const where = `${tool} ${mode} set up on ${platform}`;
        const older = { ...hook, command: hook.command.replace(STOP_DRAIN, EIGHT_DEC_DRAIN) };
        assert.notEqual(older.command, hook.command, where);
        assert.equal(hasManagedHook(older, tool, mode, process.cwd(), true), true, where);
        // On Windows a hook with a powershell (Windsurf) or commandWindows (Codex) line is read by that line,
        // which has no stop.
        if (process.platform === "win32" && (hook.powershell || hook.commandWindows)) continue;
        const changed = { ...hook, command: older.command.replace("sleep 1", "sleep 9") };
        assert.equal(hasManagedHook(changed, tool, mode, process.cwd(), true), false, where);
      }
    }
  }
});
