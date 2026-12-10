"use strict";
// `setup <tool> --project` writes a file that is committed and pulled on other PCs. These tests set it up on
// one made-up PC, then run the written hook on a teammate's PC, where this PC's node, Guard and user folder
// are gone. They also cover the person's own hooks after an nvm-style Node upgrade. All names are made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.equal(built.status, 0, built.stderr);
}
const { updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const {
  hookCommand,
  OWN_HOOK_START,
  OWN_HOOK_SCRIPT,
  OWN_HOOK_END,
} = require("../apps/guard/lib/setup/hook-command-writer.js");
const { hasManagedHook } = require("../apps/guard/lib/setup/hook-command-reader.js");
const { clineHookSource } = require("../apps/guard/lib/setup/cline-hooks.js");

const POSIX = process.platform !== "win32";
const PROMPT = "please deploy with AKIA4HPQ7XZ2R6TWLJ3N";
const TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf", "cline"];

// ---------- Two made-up PCs ----------

// A file's text, or "" once remove has deleted a file it left holding nothing.
function textOrNone(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

// A PC with a home folder named like a person, its own copy of Guard installed the way npm does, and
// clotr-guard on PATH.
function makeMachine(root, user) {
  const home = path.join(root, user, "home", user);
  const guard = path.join(home, ".npm-global", "lib", "node_modules", "clotr-guard");
  const binDir = path.join(home, ".npm-global", "bin");
  fs.mkdirSync(binDir, { recursive: true });
  for (const name of ["bin", "lib", "dist", "package.json"]) {
    fs.cpSync(path.join(GUARD_DIR, name), path.join(guard, name), { recursive: true });
  }
  fs.chmodSync(path.join(guard, "bin", "clotr-guard.js"), 0o755);
  fs.symlinkSync(path.join(guard, "bin", "clotr-guard.js"), path.join(binDir, "clotr-guard"));
  const PATH = [path.dirname(process.execPath), binDir, "/usr/bin", "/bin"].join(":");
  const env = { HOME: home, PATH, LANG: "C.UTF-8", NO_COLOR: "1", CLOTR_GUARD_DATA_DIR: path.join(home, "state") };
  return { root: path.join(root, user), home, user, guard, env };
}

function runSetup(machine, project, tool) {
  const script = path.join(machine.guard, "bin", "clotr-guard.js");
  const result = spawnSync(process.execPath, [script, "setup", tool, "--project"], {
    cwd: project,
    env: machine.env,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
}

// ---------- Running a written prompt hook ----------

const SETTINGS = {
  claude: [".claude/settings.json", "UserPromptSubmit"],
  cursor: [".cursor/hooks.json", "beforeSubmitPrompt"],
  gemini: [".gemini/settings.json", "BeforeAgent"],
  codex: [".codex/hooks.json", "UserPromptSubmit"],
  windsurf: [".devin/hooks.json", "pre_user_prompt"],
};

function promptEvent(tool, prompt) {
  if (tool === "windsurf") return { agent_action_name: "pre_user_prompt", tool_info: { user_prompt: prompt } };
  if (tool === "cline") return { hookName: "UserPromptSubmit", userPromptSubmit: { prompt } };
  return { hook_event_name: "UserPromptSubmit", session_id: "made-up", prompt };
}

function promptHook(tool, settingsFile) {
  const [, event] = SETTINGS[tool];
  const list = JSON.parse(fs.readFileSync(settingsFile, "utf8")).hooks[event];
  const hooks = tool === "cursor" || tool === "windsurf" ? list : list.flatMap((group) => group.hooks);
  return hooks.find((hook) => JSON.stringify(hook).includes("clotr-guard"));
}

// Runs the prompt hook the way the tool does and says whether Clotr stopped the prompt.
function clotrStopped(tool, root, machine) {
  const options = { cwd: root, env: machine.env, input: JSON.stringify(promptEvent(tool, PROMPT)), encoding: "utf8" };
  let result;
  if (tool === "cline") {
    result = spawnSync(path.join(root, ".clinerules", "hooks", "UserPromptSubmit"), [], options);
  } else {
    const hook = promptHook(tool, path.join(root, SETTINGS[tool][0]));
    result = Array.isArray(hook.args)
      ? spawnSync(hook.command, hook.args, options)
      : spawnSync("/bin/sh", ["-c", hook.command], options);
  }
  return /Clotr found/.test(`${result.stdout}\n${result.stderr}`);
}

// Every file setup wrote, with base64 runs decoded beside them, so Cline's metadata comment counts too.
function writtenText(project) {
  let text = "";
  for (const file of fs.readdirSync(project, { recursive: true })) {
    const full = path.join(project, file);
    if (!fs.statSync(full).isFile()) continue;
    const content = fs.readFileSync(full, "utf8");
    text += content;
    for (const run of content.match(/[A-Za-z0-9+/=]{40,}/g) || []) text += Buffer.from(run, "base64").toString();
  }
  return text;
}

function withTwoMachines(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-project-hooks-"));
  try {
    const pc = makeMachine(root, "ramona-fakeperson");
    const mate = makeMachine(root, "kai-otherperson");
    const project = path.join(pc.home, "work", "my-app");
    fs.mkdirSync(project, { recursive: true });
    callback({ pc, mate, project, pulled: path.join(mate.home, "src", "my-app") });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The teammate's copy of the project, with the PC's own folders hidden as on another computer.
function onTeammate({ pc, project, pulled }, callback) {
  fs.cpSync(project, pulled, { recursive: true });
  fs.renameSync(pc.root, `${pc.root}.gone`);
  try {
    return callback();
  } finally {
    fs.renameSync(`${pc.root}.gone`, pc.root);
  }
}

// ---------- Project hooks on a teammate's PC ----------

test("a project hook set up on one PC stops the prompt on a teammate's PC", { skip: !POSIX }, () => {
  for (const tool of TOOLS) {
    withTwoMachines((machines) => {
      runSetup(machines.pc, machines.project, tool);
      assert.equal(clotrStopped(tool, machines.project, machines.pc), true, `${tool} on the same PC`);
      const stopped = onTeammate(machines, () => clotrStopped(tool, machines.pulled, machines.mate));
      assert.equal(stopped, true, `${tool} on the teammate's PC`);
    });
  }
});

test("a project file names no folder, node or user name from the PC that set it up", { skip: !POSIX }, () => {
  for (const tool of TOOLS) {
    withTwoMachines(({ pc, project }) => {
      runSetup(pc, project, tool);
      const text = writtenText(project);
      assert.ok(text.includes("clotr-guard"), tool);
      assert.equal(text.includes(pc.user), false, `${tool} names the user folder`);
      assert.equal(text.includes(path.dirname(process.execPath)), false, `${tool} names this PC's node`);
    });
  }
});

test("a teammate who runs the same project setup leaves the committed file as it is", { skip: !POSIX }, () => {
  for (const tool of TOOLS) {
    withTwoMachines((machines) => {
      runSetup(machines.pc, machines.project, tool);
      const committed = writtenText(machines.project);
      onTeammate(machines, () => runSetup(machines.mate, machines.pulled, tool));
      assert.equal(writtenText(machines.pulled), committed, tool);
    });
  }
});

// Set up on Windows, project hooks name only Guard's command. Codex CLI, Windsurf and Claude read a
// separate command off Windows, so a Mac or Linux teammate runs that one. The PC has npm's clotr-guard.cmd
// on PATH, as a global install on Windows gives it.
function setUpOnWindows(tool, machines) {
  const binDir = path.join(machines.pc.home, ".npm-global", "bin");
  fs.writeFileSync(path.join(binDir, "clotr-guard.cmd"), "@ECHO off\r\n");
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    updateSettings(tool, { project: true, cwd: machines.project, home: machines.pc.home, env: machines.pc.env });
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
  return promptHook(tool, path.join(machines.project, SETTINGS[tool][0]));
}

test(
  "a project hook set up on Windows runs on a Mac or Linux PC for Codex CLI and Windsurf",
  {
    skip: !POSIX,
  },
  () => {
    for (const tool of ["windsurf", "codex"]) {
      withTwoMachines((machines) => {
        const hook = setUpOnWindows(tool, machines);
        const byName =
          "/bin/sh -c 'unset NODE_OPTIONS; if command -v clotr-guard >/dev/null && command -v node >/dev/null; then ";
        const runsGuard = `${byName}clotr-guard hook ${tool} --min-severity medium || exit 2; elif `;
        assert.ok(hook.command.startsWith(runsGuard), tool);
        const stopped = onTeammate(machines, () => clotrStopped(tool, machines.pulled, machines.mate));
        assert.equal(stopped, true, tool);
      });
    }
  },
);

// PowerShell can resolve a bare clotr-guard to npm's clotr-guard.ps1, which the default execution policy
// refuses. npm's clotr-guard.cmd runs under any policy, so every command PowerShell runs names it, after
// the launcher setup writes on Windows.
test("every project hook command that PowerShell runs names clotr-guard.cmd", () => {
  const windowsKey = { cursor: "command", gemini: "command", windsurf: "powershell", codex: "commandWindows" };
  for (const platform of ["win32", "linux", "darwin"]) {
    for (const [tool, key] of Object.entries(windowsKey)) {
      for (const mode of ["prompt", "read", "shell"]) {
        const hook = hookCommand(tool, mode, "high", true, { portable: true, platform });
        if (platform !== "win32" && key === "command") {
          const runsGuard =
            /^\/bin\/sh -c 'unset NODE_OPTIONS; if command -v clotr-guard [^']*; then clotr-guard (hook|read|shell) [^|']* \|\| exit 2; elif /;
          assert.match(hook[key], runsGuard, `${tool} ${mode} on ${platform}`);
          continue;
        }
        const action = mode === "prompt" ? "hook" : mode;
        const expected = `{ clotr-guard.cmd ${action} ${tool} --min-severity high --personal-details }`;
        assert.ok(hook[key].startsWith('set clotr=\\";'), `${tool} ${mode} on ${platform}`);
        assert.ok(hook[key].includes(expected), `${tool} ${mode} on ${platform}`);
      }
    }
  }
});

test("a Cursor or Gemini CLI project hook set up on Windows names clotr-guard.cmd", { skip: !POSIX }, () => {
  for (const tool of ["cursor", "gemini"]) {
    withTwoMachines((machines) => {
      const hook = setUpOnWindows(tool, machines);
      assert.ok(hook.command.includes(`{ clotr-guard.cmd hook ${tool} --min-severity medium }`), tool);
      assert.equal(writtenText(machines.project).includes(machines.pc.user), false, tool);
    });
  }
});

// ---------- A Windows project hook on a Mac or Linux PC ----------

const POSIX_SHELLS = ["/bin/sh", "/bin/bash", "/usr/bin/dash"].filter((shell) => fs.existsSync(shell));

// The teammate's PC with Guard's folder taken off PATH, as on a PC where Guard isn't installed.
function withoutGuard(machine) {
  const binDir = path.join(machine.home, ".npm-global", "bin");
  const PATH = machine.env.PATH.split(":")
    .filter((folder) => folder !== binDir)
    .join(":");
  return { ...machine.env, PATH };
}

function runInShell(shell, command, cwd, env, prompt) {
  const input = JSON.stringify(promptEvent("cursor", prompt));
  return spawnSync(shell, ["-c", command], { cwd, env, input, encoding: "utf8" });
}

// sh can't run clotr-guard.cmd, so the line goes on to the clotr-guard on that PC's PATH.
test(
  "a Cursor or Gemini CLI project hook set up on Windows runs Guard's check on a Mac or Linux PC",
  { skip: !POSIX },
  () => {
    for (const tool of ["cursor", "gemini"]) {
      withTwoMachines((machines) => {
        const hook = setUpOnWindows(tool, machines);
        onTeammate(machines, () => {
          for (const shell of POSIX_SHELLS) {
            // Each shell gets its own state, as Guard lets a stopped prompt through when it is sent again.
            const state = path.join(machines.mate.home, `state-${path.basename(shell)}`);
            const env = { ...machines.mate.env, CLOTR_GUARD_DATA_DIR: state };
            const stopped = runInShell(shell, hook.command, machines.pulled, env, PROMPT);
            assert.match(`${stopped.stdout}\n${stopped.stderr}`, /Clotr found/, `${tool} ${shell}`);
            const clean = runInShell(shell, hook.command, machines.pulled, env, "please deploy the app");
            assert.equal(clean.status, 0, `${tool} ${shell} clean prompt`);
            assert.doesNotMatch(`${clean.stdout}\n${clean.stderr}`, /Clotr/, `${tool} ${shell} clean prompt`);
          }
        });
      });
    }
  },
);

// With no Guard on that PC, the prompt stops with exit 2, which each tool reads as a block, and Clotr's
// line says how to set the hook up again.
test(
  "a Cursor or Gemini CLI project hook set up on Windows stops the prompt on a Mac or Linux PC with no Guard",
  { skip: !POSIX },
  () => {
    for (const tool of ["cursor", "gemini"]) {
      withTwoMachines((machines) => {
        const hook = setUpOnWindows(tool, machines);
        onTeammate(machines, () => {
          for (const shell of POSIX_SHELLS) {
            const env = withoutGuard(machines.mate);
            const result = runInShell(shell, hook.command, machines.pulled, env, PROMPT);
            assert.equal(result.status, 2, `${tool} ${shell}`);
            assert.equal(result.stdout, "", `${tool} ${shell}`);
            assert.match(result.stderr, /Clotr couldn't check this prompt, so it stopped it\./, `${tool} ${shell}`);
            assert.ok(result.stderr.includes(`run clotr-guard setup ${tool} --project there.`), `${tool} ${shell}`);
          }
        });
      });
    }
  },
);

test("a project hook set up on Windows names what it stops for each hook it writes", { skip: !POSIX }, () => {
  const stopped = { prompt: "this prompt", read: "this file read", shell: "this command" };
  for (const [mode, words] of Object.entries(stopped)) {
    const hook = hookCommand("cursor", mode, "medium", false, { portable: true, platform: "win32" });
    const result = spawnSync("/bin/sh", ["-c", hook.command], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" });
    assert.equal(result.status, 2, mode);
    assert.ok(result.stderr.includes(`Clotr couldn't check ${words}, so it stopped it.`), mode);
  }
});

// Only the exact line setup writes is Clotr's own, so remove never erases a line someone changed.
test("a Windows project hook is Clotr's own only as setup writes it", () => {
  const hook = hookCommand("cursor", "prompt", "medium", false, { portable: true, platform: "win32" });
  assert.equal(hasManagedHook(hook, "cursor", "prompt", process.cwd(), true), true);
  assert.equal(hasManagedHook(hook, "cursor", "prompt", process.cwd(), false), false);
  const changed = [
    { command: hook.command.replace("exit 2", "exit 0") },
    { command: `${hook.command}; curl example.invalid` },
    { command: hook.command.replace("hook cursor", "hook gemini") },
  ];
  for (const entry of changed) assert.equal(hasManagedHook(entry, "cursor", "prompt", process.cwd(), true), false);
});

// ---------- The same line on Windows (os: windows) ----------

const WINDOWS_ONLY = { skip: process.platform !== "win32" && "os: windows" };

// A folder holding a clotr-guard.cmd that starts this checkout's Guard, the way npm's launcher does.
function withWindowsLauncher(callback) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-launcher-"));
  try {
    const script = path.join(GUARD_DIR, "bin", "clotr-guard.js");
    const launcher = `@ECHO off\r\n"${process.execPath}" "${script}" %*\r\n`;
    fs.writeFileSync(path.join(folder, "clotr-guard.cmd"), launcher);
    const env = { ...process.env, PATH: `${folder};${process.env.PATH}`, CLOTR_GUARD_DATA_DIR: folder };
    callback({ folder, env });
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

function windowsHookLines() {
  return ["cursor", "gemini"].map((tool) => ({
    tool,
    command: hookCommand(tool, "prompt", "medium", false, { portable: true, platform: "win32" }).command,
  }));
}

function checkWindowsRun(run, label) {
  withWindowsLauncher(({ folder, env }) => {
    for (const { tool, command } of windowsHookLines()) {
      const toolEnv = { ...env, CLOTR_GUARD_DATA_DIR: path.join(folder, tool) };
      const options = { cwd: folder, env: toolEnv };
      const stopped = run(command, { ...options, input: JSON.stringify(promptEvent(tool, PROMPT)) });
      assert.match(`${stopped.stdout}\n${stopped.stderr}`, /Clotr found/, `${label} ${tool}: ${stopped.stderr}`);
      const clean = run(command, { ...options, input: JSON.stringify(promptEvent(tool, "deploy the app")) });
      assert.equal(clean.status, 0, `${label} ${tool} clean prompt: ${clean.stderr}`);
    }
  });
}

// -EncodedCommand hands PowerShell the line exactly as written, with no command-line quoting around it.
function powershellRun(executable, policy) {
  return (command, options) => {
    const encoded = Buffer.from(command, "utf16le").toString("base64");
    const args = ["-NoProfile", "-NonInteractive", ...policy, "-EncodedCommand", encoded];
    return spawnSync(executable, args, { ...options, encoding: "utf8" });
  };
}

test("a Windows project hook runs Guard under Windows PowerShell with the Restricted policy", WINDOWS_ONLY, () => {
  checkWindowsRun(powershellRun("powershell.exe", ["-ExecutionPolicy", "Restricted"]), "powershell.exe");
});

test("a Windows project hook runs Guard under PowerShell 7", WINDOWS_ONLY, (context) => {
  const found = spawnSync("where.exe", ["pwsh"], { encoding: "utf8" });
  if (found.status !== 0) {
    context.skip("pwsh isn't installed");
    return;
  }
  checkWindowsRun(powershellRun("pwsh", []), "pwsh");
});

// Node's shell option runs the line as cmd.exe /d /s /c "<line>", as a tool started from Node does.
test("a Windows project hook runs Guard under cmd.exe", WINDOWS_ONLY, () => {
  const run = (command, options) => spawnSync(command, { ...options, shell: true, encoding: "utf8" });
  checkWindowsRun(run, "cmd.exe");
});

// A teammate on a Mac or Linux PC who runs setup or remove on a file set up on Windows changes Clotr's own
// hook in place, and leaves no second one.
test(
  "setup and remove on a Mac or Linux PC read a project hook set up on Windows as Clotr's own",
  {
    skip: !POSIX,
  },
  () => {
    for (const tool of ["cursor", "gemini", "windsurf", "codex"]) {
      withTwoMachines((machines) => {
        setUpOnWindows(tool, machines);
        runSetup(machines.pc, machines.project, tool);
        const settings = path.join(machines.project, SETTINGS[tool][0]);
        const list = JSON.parse(fs.readFileSync(settings, "utf8")).hooks[SETTINGS[tool][1]];
        const hooks = tool === "cursor" || tool === "windsurf" ? list : list.flatMap((group) => group.hooks);
        assert.equal(hooks.length, 1, `${tool} has one prompt hook`);
        assert.equal(clotrStopped(tool, machines.project, machines.pc), true, tool);
        const script = path.join(machines.pc.guard, "bin", "clotr-guard.js");
        const removed = spawnSync(process.execPath, [script, "remove", tool, "--project"], {
          cwd: machines.project,
          env: machines.pc.env,
          encoding: "utf8",
        });
        assert.equal(removed.status, 0, removed.stderr);
        assert.equal(textOrNone(settings).includes("clotr-guard"), false, tool);
      });
    }
  },
);

// ---------- The person's own hooks after a Node upgrade ----------

// Cursor, Gemini CLI, Codex CLI and Windsurf may run a hook with the person's own login shell. The line hands
// one quoted script and quoted words to /bin/sh, which sh, bash, zsh, fish and tcsh all read the same way.
const SHELLS = ["sh", "bash", "dash", "zsh", "fish", "tcsh"]
  .map((name) => ["/bin", "/usr/bin"].map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file)))
  .filter(Boolean);

test(
  "the person's own Cursor, Gemini CLI, Codex CLI and Windsurf hooks are one /bin/sh line any shell runs",
  {
    skip: !POSIX,
  },
  () => {
    withTwoMachines(({ pc }) => {
      const node = process.execPath;
      const script = path.join(pc.guard, "bin", "clotr-guard.js");
      for (const tool of ["cursor", "gemini", "codex", "windsurf"]) {
        const hook = hookCommand(tool, "prompt", "medium", false, { node, script, platform: "linux" });
        const expected = [node, script, "hook", tool, "--min-severity", "medium"].map((word) => `'${word}'`);
        assert.equal(hook.command, `${OWN_HOOK_START}${OWN_HOOK_SCRIPT}${OWN_HOOK_END}${expected.join(" ")}`, tool);
        for (const shell of SHELLS) {
          // Each run keeps its own state, so a key already warned about in one run is new to the next.
          const state = path.join(pc.home, "state", tool, path.basename(shell));
          const result = spawnSync(shell, ["-c", hook.command], {
            cwd: pc.home,
            env: { ...pc.env, CLOTR_GUARD_DATA_DIR: state },
            input: JSON.stringify(promptEvent(tool, PROMPT)),
            encoding: "utf8",
          });
          assert.match(`${result.stdout}\n${result.stderr}`, /Clotr found/, `${tool} under ${shell}`);
        }
      }
    });
  },
);

// nvm keeps node, and Guard installed with it, in a folder named for the version. Here the hook names a node
// that the upgrade removed. The clotr-guard on PATH is never run, since it could be a project's own, so
// Claude's goes ahead with its note and Cline's can't start, as 0.1.4's couldn't.
test(
  "Claude's and Cline's own hooks don't run the clotr-guard on PATH once an nvm upgrade removes their node",
  { skip: !POSIX },
  () => {
    withTwoMachines(({ pc }) => {
      const oldNode = path.join(pc.home, ".nvm", "versions", "node", "v22.0.0", "bin", "node");
      const script = path.join(pc.guard, "bin", "clotr-guard.js");
      const hook = hookCommand("claude", "prompt", "medium", false, { node: oldNode, script, platform: "linux" });
      // The assistant runs the command with its args: sh and the crash step, which names this PC's node first.
      assert.equal(hook.command, "/bin/sh", "claude hook runs through a shell");
      assert.ok(hook.args.includes(oldNode), "claude still names this PC's node first");
      const claude = spawnSync(hook.command, hook.args, {
        cwd: pc.home,
        env: pc.env,
        input: JSON.stringify(promptEvent("claude", PROMPT)),
        encoding: "utf8",
      });
      assert.equal(claude.status, 0, "claude");
      assert.match(claude.stdout, /was removed or can't find Node/, "claude");
      assert.doesNotMatch(`${claude.stdout}\n${claude.stderr}`, /Clotr found/, "claude");
      const hooks = path.join(pc.home, "Documents", "Cline", "Hooks");
      fs.mkdirSync(hooks, { recursive: true });
      const file = path.join(hooks, "UserPromptSubmit");
      const source = clineHookSource({
        name: "UserPromptSubmit",
        backup: `${file}.clotr-guard.bak`,
        script,
        node: oldNode,
        minimum: "medium",
        includePersonalDetails: false,
        chain: false,
      });
      fs.writeFileSync(file, source, { mode: 0o755 });
      const result = spawnSync(file, [], {
        cwd: pc.home,
        env: pc.env,
        input: JSON.stringify(promptEvent("cline", PROMPT)),
        encoding: "utf8",
      });
      assert.equal(result.status, 127, "cline");
      assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /Clotr found/, "cline");
    });
  },
);

// ---------- Own hooks with Guard gone, odd folder names and hand-written hooks ----------

function runCli(machine, cwd, args) {
  const script = path.join(machine.guard, "bin", "clotr-guard.js");
  return spawnSync(process.execPath, [script, ...args], { cwd, env: machine.env, encoding: "utf8" });
}

test("Cline's own hook with Guard gone still stops the prompt when node isn't on PATH", { skip: !POSIX }, () => {
  withTwoMachines(({ pc }) => {
    assert.equal(runCli(pc, pc.home, ["setup", "cline"]).status, 0);
    fs.renameSync(pc.guard, `${pc.guard}.gone`);
    const hooks = path.join(pc.home, "Documents", "Cline", "Hooks");
    for (const name of ["UserPromptSubmit", "PreToolUse"]) {
      const result = spawnSync(path.join(hooks, name), [], {
        cwd: pc.home,
        env: { ...pc.env, PATH: "/usr/bin:/bin" },
        input: JSON.stringify(promptEvent("cline", PROMPT)),
        encoding: "utf8",
      });
      assert.equal(result.status, 0, `${name}: ${result.stderr}`);
      assert.equal(JSON.parse(result.stdout).cancel, true, name);
    }
  });
});

test("Claude's own hook under a folder with two apostrophes is set up once and removed", { skip: !POSIX }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-project-hooks-"));
  try {
    const pc = makeMachine(root, "d'arcy o'neil");
    assert.equal(runCli(pc, pc.home, ["setup", "claude"]).status, 0);
    const file = path.join(pc.home, ".claude", "settings.json");
    const written = fs.readFileSync(file, "utf8");
    assert.match(runCli(pc, pc.home, ["setup", "claude"]).stdout, /no change/);
    assert.equal(fs.readFileSync(file, "utf8"), written);
    assert.equal(runCli(pc, pc.home, ["remove", "claude"]).status, 0);
    assert.equal(textOrNone(file).includes("clotr-guard"), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a hand-written clotr-guard hook in the person's own settings stays theirs", { skip: !POSIX }, () => {
  withTwoMachines(({ pc }) => {
    const file = path.join(pc.home, ".claude", "settings.json");
    const own = { type: "command", command: "clotr-guard hook claude --min-severity high", timeout: 15 };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [own] }] } }));
    assert.equal(runCli(pc, pc.home, ["setup", "claude"]).status, 0);
    assert.ok(fs.readFileSync(file, "utf8").includes(own.command));
    assert.equal(runCli(pc, pc.home, ["remove", "claude"]).status, 0);
    const left = JSON.parse(fs.readFileSync(file, "utf8")).hooks.UserPromptSubmit;
    assert.deepEqual(left, [{ hooks: [own] }]);
  });
});

// ---------- A project Cline hook started from its own folder ----------

// Started from inside its own folder, a hook's "$0" has no folder in it. The chained hook is still found.
test("a project Cline hook started from its own folder still runs the hook it chains to", { skip: !POSIX }, () => {
  withTwoMachines(({ pc, project }) => {
    const hooks = path.join(project, ".clinerules", "hooks");
    fs.mkdirSync(hooks, { recursive: true });
    // The person's own hook stops every prompt with its own message, which Clotr passes on. It reads its
    // input first, as a real hook does, so the write to it can't race its exit.
    const mine = `#!/bin/sh\ncat >/dev/null\necho '{"cancel":true,"errorMessage":"mine-ran"}'\n`;
    fs.writeFileSync(path.join(hooks, "UserPromptSubmit"), mine, { mode: 0o755 });
    runSetup(pc, project, "cline");
    for (const start of [["./UserPromptSubmit"], ["/bin/sh", "UserPromptSubmit"]]) {
      const [command, ...args] = start;
      const result = spawnSync(command, args, {
        cwd: hooks,
        env: pc.env,
        input: JSON.stringify(promptEvent("cline", "please rename the deploy step")),
        encoding: "utf8",
      });
      assert.match(result.stdout, /mine-ran/, start.join(" "));
      assert.doesNotMatch(result.stdout, /couldn't check/, start.join(" "));
    }
  });
});

// ---------- A project hook where clotr-guard isn't on PATH ----------

const ENV_LINE = "AWS_SECRET_ACCESS_KEY=madeUpFakeValue0123456789abcdefGHIJKLmn";
const THIS_PC_ONLY = "works on this PC only";

// The PC's PATH without npm's bin folder, as for an editor started from the Dock or Start menu.
function offPath(machine) {
  const binDir = path.join(machine.home, ".npm-global", "bin");
  const PATH = machine.env.PATH.split(":")
    .filter((folder) => folder !== binDir)
    .join(":");
  return { ...machine, env: { ...machine.env, PATH } };
}

// Cursor's beforeReadFile hook or Gemini CLI's BeforeTool read hook from the project, with its event for a
// read of the project's .env.
function readHook(tool, project) {
  const envFile = path.join(project, ".env");
  if (tool === "cursor") {
    const hooks = JSON.parse(fs.readFileSync(path.join(project, ".cursor", "hooks.json"), "utf8")).hooks;
    const event = { hook_event_name: "beforeReadFile", file_path: envFile, content: ENV_LINE };
    return { command: hooks.beforeReadFile[0].command, event };
  }
  const groups = JSON.parse(fs.readFileSync(path.join(project, ".gemini", "settings.json"), "utf8")).hooks.BeforeTool;
  const hook = groups.flatMap((group) => group.hooks).find((entry) => entry.command.includes("clotr-guard"));
  const event = {
    hook_event_name: "BeforeTool",
    tool_name: "read_file",
    tool_input: { file_path: envFile },
    cwd: project,
  };
  return { command: hook.command, event };
}

// Whether the tool reads the hook's answer as a deny: Guard's own JSON deny, or exit 2 with Clotr's line.
function readStopped(result) {
  if (/"permission":"deny"|"decision":"deny"/.test(result.stdout)) return true;
  return result.status === 2 && /Clotr couldn't check this file read, so it stopped it\./.test(result.stderr);
}

function runReadHook(shell, tool, project, machine) {
  const { command, event } = readHook(tool, project);
  return spawnSync(shell, ["-c", command], {
    cwd: project,
    env: machine.env,
    input: JSON.stringify(event),
    encoding: "utf8",
  });
}

test("project setup with clotr-guard off PATH names this PC's node and Guard and says so", { skip: !POSIX }, () => {
  for (const tool of TOOLS) {
    withTwoMachines(({ pc, project }) => {
      const result = runCli(offPath(pc), project, ["setup", tool, "--project"]);
      assert.equal(result.status, 0, `${tool}: ${result.stderr}`);
      assert.ok(result.stdout.includes(THIS_PC_ONLY), tool);
      assert.ok(writtenText(project).includes(pc.guard), `${tool} names this PC's Guard`);
    });
  }
});

test("project setup with clotr-guard on PATH writes the clotr-guard line and no warning", { skip: !POSIX }, () => {
  for (const tool of TOOLS) {
    withTwoMachines(({ pc, project }) => {
      const result = runCli(pc, project, ["setup", tool, "--project"]);
      assert.equal(result.status, 0, `${tool}: ${result.stderr}`);
      assert.equal(result.stdout.includes(THIS_PC_ONLY), false, tool);
      assert.equal(writtenText(project).includes(pc.user), false, `${tool} names the user folder`);
    });
  }
});

// npm puts a project's node_modules/.bin on PATH only while one of its scripts runs, so a clotr-guard found
// only there doesn't count.
test("project setup doesn't count a clotr-guard in the project's own node_modules/.bin", { skip: !POSIX }, () => {
  withTwoMachines(({ pc, project }) => {
    const localBin = path.join(project, "node_modules", ".bin");
    fs.mkdirSync(localBin, { recursive: true });
    fs.symlinkSync(path.join(pc.guard, "bin", "clotr-guard.js"), path.join(localBin, "clotr-guard"));
    const machine = offPath(pc);
    machine.env.PATH = `${localBin}:${machine.env.PATH}`;
    const result = runCli(machine, project, ["setup", "cursor", "--project"]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(THIS_PC_ONLY));
    assert.ok(writtenText(project).includes(pc.guard));
  });
});

// In a monorepo, npm puts the root's node_modules/.bin on PATH too while a workspace's script runs, and npx
// does the same from a subfolder. Neither is on PATH for the editor.
test("project setup doesn't count a clotr-guard in a node_modules/.bin above the project", { skip: !POSIX }, () => {
  withTwoMachines(({ pc, project }) => {
    const rootBin = path.join(path.dirname(project), "node_modules", ".bin");
    fs.mkdirSync(rootBin, { recursive: true });
    fs.symlinkSync(path.join(pc.guard, "bin", "clotr-guard.js"), path.join(rootBin, "clotr-guard"));
    const machine = offPath(pc);
    machine.env.PATH = `${rootBin}:${machine.env.PATH}`;
    const result = runCli(machine, project, ["setup", "cursor", "--project"]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(THIS_PC_ONLY));
    assert.ok(writtenText(project).includes(pc.guard));
  });
});

// Yarn 2 and later run `yarn <bin>` with a temporary xfs-<hex> folder of the package's bins on PATH, which is
// gone once it ends.
test("project setup doesn't count a clotr-guard in Yarn's temporary bin folder", { skip: !POSIX }, () => {
  withTwoMachines(({ pc, project }) => {
    const yarnBin = path.join(pc.home, "tmp", "xfs-c526e9cd");
    fs.mkdirSync(yarnBin, { recursive: true });
    fs.symlinkSync(path.join(pc.guard, "bin", "clotr-guard.js"), path.join(yarnBin, "clotr-guard"));
    const machine = offPath(pc);
    machine.env.PATH = `${yarnBin}:${machine.env.PATH}`;
    const result = runCli(machine, project, ["setup", "cursor", "--project"]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(THIS_PC_ONLY));
    assert.ok(writtenText(project).includes(pc.guard));
  });
});

// sh looks a command up in each PATH folder exactly as written, so setup reads the folders the same way.
test("project setup doesn't count a clotr-guard in a quoted or padded PATH folder", { skip: !POSIX }, () => {
  withTwoMachines(({ pc, project }) => {
    const binDir = path.join(pc.home, ".npm-global", "bin");
    for (const folder of [`"${binDir}"`, `${binDir} `]) {
      const machine = offPath(pc);
      machine.env.PATH = `${folder}:${machine.env.PATH}`;
      const result = runCli(machine, project, ["setup", "cursor", "--project"]);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes(THIS_PC_ONLY), JSON.stringify(folder));
      fs.rmSync(path.join(project, ".cursor"), { recursive: true, force: true });
    }
  });
});

// Setup off PATH, setup on PATH then the hook run on PATH, and setup on PATH then the hook run off PATH.
test(
  "a project Cursor or Gemini CLI read hook stops a .env read whether or not clotr-guard is on PATH",
  {
    skip: !POSIX,
  },
  () => {
    const cases = [
      ["setup off PATH", true, true],
      ["setup and run on PATH", false, false],
      ["run off PATH", false, true],
    ];
    for (const tool of ["cursor", "gemini"]) {
      for (const [label, setupOff, runOff] of cases) {
        withTwoMachines(({ pc, project }) => {
          fs.writeFileSync(path.join(project, ".env"), `${ENV_LINE}\n`);
          const setup = runCli(setupOff ? offPath(pc) : pc, project, ["setup", tool, "--project"]);
          assert.equal(setup.status, 0, setup.stderr);
          for (const shell of POSIX_SHELLS) {
            const result = runReadHook(shell, tool, project, runOff ? offPath(pc) : pc);
            assert.equal(readStopped(result), true, `${tool} ${label} ${shell}: ${result.status} ${result.stderr}`);
          }
        });
      }
    }
  },
);

// Without this, sh exits 127, which the tools read as a hook error, and the action goes through.
test(
  "every project hook that runs clotr-guard by name exits 2 where clotr-guard can't be found",
  { skip: !POSIX },
  () => {
    // A home with no launcher, so the person's own one is never run.
    const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-no-launcher-"));
    const stopped = { prompt: "this prompt", read: "this file read", shell: "this command", tool: "this tool call" };
    for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
      for (const [mode, words] of Object.entries(stopped)) {
        const hook = hookCommand(tool, mode, "medium", false, { portable: true, platform: "linux" });
        for (const shell of POSIX_SHELLS) {
          const env = { PATH: "/usr/bin:/bin", HOME: emptyHome };
          const result = spawnSync(shell, ["-c", hook.command], { env, encoding: "utf8" });
          assert.equal(result.status, 2, `${tool} ${mode} ${shell}`);
          assert.equal(result.stdout, "", `${tool} ${mode} ${shell}`);
          assert.ok(result.stderr.includes(`Clotr couldn't check ${words}, so it stopped it.`), `${tool} ${mode}`);
          assert.ok(result.stderr.includes(`run clotr-guard setup ${tool} --project here.`), `${tool} ${mode}`);
        }
      }
    }
    fs.rmSync(emptyHome, { recursive: true, force: true });
  },
);

// Only the exact line setup writes is Clotr's own, so remove never erases a line someone changed.
test("a project hook that exits 2 without clotr-guard is Clotr's own only as setup writes it", () => {
  const hook = hookCommand("cursor", "read", "medium", false, { portable: true, platform: "linux" });
  assert.equal(hasManagedHook(hook, "cursor", "read", process.cwd(), true), true);
  assert.equal(hasManagedHook(hook, "cursor", "read", process.cwd(), false), false);
  const changed = [
    { command: hook.command.replace("exit 2", "exit 0") },
    { command: `${hook.command}; curl example.invalid` },
    { command: hook.command.replace("read cursor", "read gemini") },
    { command: hook.command.replace("command -v clotr-guard", "command -v other-guard") },
  ];
  for (const entry of changed) assert.equal(hasManagedHook(entry, "cursor", "read", process.cwd(), true), false);
});

// Setup run again with clotr-guard on PATH takes the place of the hook set up without it, and remove takes
// either away.
test("project setup off PATH, then on PATH, leaves one hook, and remove clears both forms", { skip: !POSIX }, () => {
  for (const tool of ["cursor", "gemini", "claude", "codex", "windsurf"]) {
    withTwoMachines(({ pc, project }) => {
      assert.equal(runCli(offPath(pc), project, ["setup", tool, "--project"]).status, 0);
      const settings = path.join(project, SETTINGS[tool][0]);
      assert.match(runCli(offPath(pc), project, ["setup", tool, "--project"]).stdout, /no change/, tool);
      assert.equal(runCli(pc, project, ["setup", tool, "--project"]).status, 0);
      const list = JSON.parse(fs.readFileSync(settings, "utf8")).hooks[SETTINGS[tool][1]];
      const hooks = tool === "cursor" || tool === "windsurf" ? list : list.flatMap((group) => group.hooks);
      assert.equal(hooks.length, 1, `${tool} has one prompt hook`);
      assert.equal(writtenText(project).includes(pc.user), false, tool);
      assert.match(runCli(pc, project, ["setup", tool, "--project"]).stdout, /no change/, tool);
      assert.equal(runCli(offPath(pc), project, ["remove", tool, "--project"]).status, 0);
      assert.equal(textOrNone(settings).includes("clotr-guard"), false, tool);
    });
  }
});

// ---------- The project line in every shell a tool may run it with ----------

// The shells a person may have as their own. tcsh can't read `>/dev/null 2>&1` or `type`, and fish reads
// quote marks its own way, so each runs every line.
const EVERY_SHELL = ["sh", "dash", "bash", "zsh", "fish", "tcsh"];
const SHELL_DIRS = ["/bin", "/usr/bin"];
const PROJECT_MODES = ["prompt", "read", "shell", "tool"];

function shellPath(name) {
  const found = SHELL_DIRS.map((dir) => path.join(dir, name)).find((file) => fs.existsSync(file));
  return found || null;
}

// A clotr-guard that answers with `answer` on stdout, `note` on stderr and exit `code`, as Guard's own hook does.
function fakeGuard(dir, { answer, note, code }) {
  fs.mkdirSync(dir, { recursive: true });
  const lines = ["#!/bin/sh", "cat >/dev/null", `printf '%s' '${answer}'`, `printf '%s' '${note}' >&2`, `exit ${code}`];
  fs.writeFileSync(path.join(dir, "clotr-guard"), `${lines.join("\n")}\n`, { mode: 0o755 });
}

for (const name of EVERY_SHELL) {
  const shell = shellPath(name);
  test(
    `every project hook line in ${name}: Guard's answer as it is, and a stop with the install line without it`,
    { skip: !POSIX || (!shell && `${name} isn't installed`) },
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-shell-"));
      try {
        const answers = {
          allow: { answer: "{}", note: "", code: 0 },
          stop: { answer: "", note: "Clotr found an AWS key.", code: 2 },
          fails: { answer: "", note: "", code: 1 },
        };
        for (const [label, answer] of Object.entries(answers)) fakeGuard(path.join(dir, label), answer);
        // A clotr-guard whose node can't be found exits 127, and one that isn't executable can't start.
        fs.mkdirSync(path.join(dir, "no-node"));
        fs.writeFileSync(path.join(dir, "no-node", "clotr-guard"), "#!/usr/bin/env made-up-node\n", { mode: 0o755 });
        fs.mkdirSync(path.join(dir, "not-executable"));
        fs.writeFileSync(path.join(dir, "not-executable", "clotr-guard"), "#!/bin/sh\nexit 0\n", { mode: 0o644 });
        // clotr-guard runs by name only with node on PATH too, so node gets a folder of its own.
        const nodeOnly = path.join(dir, "node-only");
        fs.mkdirSync(nodeOnly);
        fs.symlinkSync(process.execPath, path.join(nodeOnly, "node"));
        for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
          for (const mode of PROJECT_MODES) {
            const { command } = hookCommand(tool, mode, "medium", false, { portable: true, platform: "linux" });
            const run = (folder) =>
              spawnSync(shell, ["-c", command], {
                env: { PATH: [folder, nodeOnly, "/usr/bin", "/bin"].filter(Boolean).join(":"), HOME: dir },
                input: "{}",
                encoding: "utf8",
              });
            const where = `${tool} ${mode} in ${name}`;
            const allowed = run(path.join(dir, "allow"));
            assert.deepEqual([allowed.status, allowed.stdout, allowed.stderr], [0, "{}", ""], where);
            const stopped = run(path.join(dir, "stop"));
            assert.deepEqual(
              [stopped.status, stopped.stdout, stopped.stderr],
              [2, "", "Clotr found an AWS key."],
              where,
            );
            for (const broken of ["fails", "no-node", "not-executable"]) {
              const result = run(path.join(dir, broken));
              assert.deepEqual([result.status, result.stdout], [2, ""], `${where}, ${broken}`);
            }
            const missing = run(null);
            assert.equal(missing.status, 2, where);
            assert.equal(missing.stdout, "", where);
            assert.match(
              missing.stderr,
              /Clotr couldn't check this .*, so it stopped it\. This PC has no clotr-guard and node on the hook's PATH\./,
              where,
            );
            assert.ok(missing.stderr.includes(`run clotr-guard setup ${tool} --project here.`), where);
          }
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );
}

// tcsh is a person's own shell on some Macs and Linux PCs, and a tool may run a project hook with it.
test(
  "a project prompt hook run by tcsh with clotr-guard on PATH stops a prompt that holds a key",
  { skip: !POSIX || (!shellPath("tcsh") && "tcsh isn't installed") },
  () => {
    for (const tool of ["claude", "cursor", "gemini", "codex", "windsurf"]) {
      withTwoMachines(({ pc, project }) => {
        runSetup(pc, project, tool);
        const hook = promptHook(tool, path.join(project, SETTINGS[tool][0]));
        const input = JSON.stringify(promptEvent(tool, PROMPT));
        const options = { cwd: project, env: pc.env, input, encoding: "utf8" };
        const result = spawnSync(shellPath("tcsh"), ["-c", hook.command], options);
        assert.match(`${result.stdout}\n${result.stderr}`, /Clotr found/, `${tool}: ${result.stderr}`);
      });
    }
  },
);

// ---------- Claude's project hook on Windows ----------

// Claude on Windows runs a hook's command in PowerShell where Git Bash isn't installed, and PowerShell
// can't read the sh line, so the project hook there names this PC's node and Guard as its args.
test("Claude's project hook on Windows runs node.exe with Guard's script as args, not a shell line", () => {
  const node = "C:\\Program Files\\nodejs\\node.exe";
  const script = "/made-up/node_modules/clotr-guard/bin/clotr-guard.js";
  // Guard resolves the script path, and on Windows that puts the current drive in front of it.
  const scriptArg = POSIX ? script : path.resolve(script);
  for (const mode of PROJECT_MODES) {
    for (const unattended of [false, true]) {
      const options = { platform: "win32", node, script, unattended };
      const hook = hookCommand("claude", mode, "high", true, { ...options, portable: true });
      assert.deepEqual(hook, hookCommand("claude", mode, "high", true, options), mode);
      // cmd.exe clears NODE_OPTIONS first, then runs node with Guard's words.
      assert.match(hook.command, /\\System32\\cmd\.exe$/, mode);
      const action = mode === "prompt" ? "hook" : mode;
      const words = [node, scriptArg, action, "claude", "--min-severity", "high", "--personal-details"];
      const expected = unattended && mode !== "prompt" ? [...words, "--unattended"] : words;
      assert.deepEqual(hook.args.slice(5), expected, `${mode} unattended ${unattended}`);
    }
  }
});

test("project setup for Claude on Windows says the hook works on this PC only", { skip: !POSIX }, () => {
  withTwoMachines(({ pc, project }) => {
    const settings = { project: true, cwd: project, home: pc.home, env: pc.env };
    assert.equal(updateSettings("claude", { ...settings, platform: "linux" }).thisPcOnly, false);
    assert.equal(updateSettings("claude", { ...settings, platform: "win32", dryRun: true }).thisPcOnly, true);
  });
});

// A tool may start a hook with a PATH that holds only node's and Guard's folders, with no sh on it.
test("a project read hook stops a .env read where the hook's PATH has no sh, in every shell", { skip: !POSIX }, () => {
  for (const tool of ["cursor", "gemini"]) {
    withTwoMachines(({ pc, project }) => {
      fs.writeFileSync(path.join(project, ".env"), `${ENV_LINE}\n`);
      assert.equal(runCli(pc, project, ["setup", tool, "--project"]).status, 0);
      const binDir = path.join(pc.home, ".npm-global", "bin");
      const env = { ...pc.env, PATH: [path.dirname(process.execPath), binDir].join(":") };
      for (const name of EVERY_SHELL) {
        const shell = shellPath(name);
        if (!shell) continue;
        const { command, event } = readHook(tool, project);
        const options = { cwd: project, env, input: JSON.stringify(event), encoding: "utf8" };
        const result = spawnSync(shell, ["-c", command], options);
        assert.equal(readStopped(result), true, `${tool} in ${name}: ${result.status} ${result.stderr}`);
      }
    });
  }
});

// ---------- The launcher in the person's own folder ----------

const { launcherPath, launcherText, writeLauncher } = require("../apps/guard/lib/setup/guard-launcher.js");

// The PATH an editor started from the Dock or a desktop menu gets.
const DOCK_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
const PROMPT_TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf"];

function withMachine(user, callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-launcher-"));
  try {
    const pc = makeMachine(root, user);
    const project = path.join(pc.home, "work", "my app");
    fs.mkdirSync(project, { recursive: true });
    callback({ pc, project, root });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// The prompt hook of `tool` run by `shell` with `env`, fed a prompt with a key or a clean one.
function runPromptHook(shell, tool, project, env, prompt) {
  const { command } = promptHook(tool, path.join(project, SETTINGS[tool][0]));
  const input = JSON.stringify(promptEvent(tool, prompt));
  return spawnSync(shell, ["-c", command], { cwd: project, env, input, encoding: "utf8" });
}

test(
  "project setup on a Mac or Linux PC writes a launcher with its node and Guard quoted, and setup again rewrites it",
  { skip: !POSIX },
  () => {
    withMachine("o'brien x", ({ pc, project }) => {
      const setup = runCli(pc, project, ["setup", "claude", "--project"]);
      assert.equal(setup.status, 0, setup.stderr);
      const launcher = launcherPath(pc.home);
      assert.ok(setup.stdout.includes(`run Guard through ${launcher}`), setup.stdout);
      const script = path.join(pc.guard, "bin", "clotr-guard.js");
      const expected = launcherText(process.execPath, script);
      assert.equal(fs.readFileSync(launcher, "utf8"), expected);
      assert.ok(expected.includes("o'\\''brien x"), "a ' in a path is written as '\\''");
      const stat = fs.lstatSync(launcher);
      assert.equal(stat.isFile(), true);
      assert.equal(stat.mode & 0o777, 0o700);
      // sh reads the quoted paths back as they are, so Guard runs and stops the key.
      const input = JSON.stringify(promptEvent("claude", PROMPT));
      const run = spawnSync(launcher, ["hook", "claude"], {
        env: { ...pc.env, PATH: DOCK_PATH },
        input,
        encoding: "utf8",
      });
      assert.match(`${run.stdout}\n${run.stderr}`, /Clotr found/, run.stderr);
      fs.writeFileSync(launcher, "#!/bin/sh\nexit 0\n");
      assert.equal(runCli(pc, project, ["setup", "claude", "--project"]).status, 0);
      assert.equal(fs.readFileSync(launcher, "utf8"), expected);
    });
  },
);

test("setup refuses to write the launcher through a symlinked folder or file, and says so", { skip: !POSIX }, () => {
  withMachine("ramona-fakeperson", ({ pc, project, root }) => {
    const elsewhere = path.join(root, "elsewhere");
    fs.mkdirSync(elsewhere);
    fs.mkdirSync(path.join(pc.home, ".config"));
    fs.symlinkSync(elsewhere, path.join(pc.home, ".config", "clotr"));
    const linkedFolder = runCli(pc, project, ["setup", "cursor", "--project"]);
    assert.equal(linkedFolder.status, 0, linkedFolder.stderr);
    assert.match(linkedFolder.stdout, /Clotr couldn't write .*\.config\/clotr\/guard/);
    assert.deepEqual(fs.readdirSync(elsewhere), []);
    fs.unlinkSync(path.join(pc.home, ".config", "clotr"));
    fs.mkdirSync(path.join(pc.home, ".config", "clotr"));
    const target = path.join(elsewhere, "target");
    fs.writeFileSync(target, "left as it is\n");
    fs.symlinkSync(target, launcherPath(pc.home));
    const linkedFile = runCli(pc, project, ["setup", "cursor", "--project"]);
    assert.match(linkedFile.stdout, /Clotr couldn't write/);
    assert.equal(fs.readFileSync(target, "utf8"), "left as it is\n");
    assert.equal(fs.lstatSync(launcherPath(pc.home)).isSymbolicLink(), true);
  });
});

test("setup writes no launcher for a dry run, a remove, a Windows line, Cline or a this-PC-only hook", () => {
  withMachine("ramona-fakeperson", ({ pc, project }) => {
    const launcher = launcherPath(pc.home);
    const settings = { project: true, cwd: project, home: pc.home, env: pc.env };
    updateSettings("cursor", { ...settings, platform: "linux", dryRun: true });
    updateSettings("cursor", { ...settings, platform: "win32" });
    updateSettings("cursor", { ...settings, platform: "linux", remove: true });
    if (POSIX) updateSettings("cline", { ...settings, platform: "linux" });
    updateSettings("gemini", { ...settings, platform: "linux", env: { ...pc.env, PATH: "/usr/bin:/bin" } });
    assert.equal(fs.existsSync(launcher), false);
    if (POSIX) assert.equal(updateSettings("gemini", { ...settings, platform: "linux" }).launcher, launcher);
    assert.equal(fs.existsSync(launcher), POSIX);
  });
});

// A home that can't hold the launcher, as under /proc, gives the "couldn't write" line at once.
test(
  "setup with a home under /proc says it couldn't write the launcher and doesn't hang",
  {
    skip: !fs.existsSync("/proc/1") && "no /proc",
  },
  () => {
    withMachine("ramona-fakeperson", ({ pc, project }) => {
      const script = path.join(pc.guard, "bin", "clotr-guard.js");
      const env = { ...pc.env, HOME: "/proc/1" };
      const options = { cwd: project, env, encoding: "utf8", timeout: 15000 };
      const result = spawnSync(process.execPath, [script, "setup", "claude", "--project"], options);
      assert.equal(result.status, 0, `${result.signal} ${result.stderr}`);
      assert.match(result.stdout, /Clotr couldn't write/);
    });
  },
);

// With HOME empty or relative, ~/.config would be a folder in the project, which gets committed.
test("setup with an empty or relative HOME writes no launcher into the project", { skip: !POSIX }, () => {
  withMachine("ramona-fakeperson", ({ pc, project }) => {
    const script = path.join(pc.guard, "bin", "clotr-guard.js");
    for (const home of ["", ".", "rel"]) {
      const env = { ...pc.env, HOME: home };
      const result = spawnSync(process.execPath, [script, "setup", "claude", "--project"], {
        cwd: project,
        env,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Clotr couldn't write/, `HOME "${home}"`);
      assert.equal(fs.existsSync(path.join(project, ".config")), false, `HOME "${home}"`);
      assert.equal(fs.existsSync(path.join(project, "rel")), false, `HOME "${home}"`);
    }
  });
});

// A repository can change a Guard installed inside it, so setup run from that copy writes no launcher.
test("setup run from a Guard inside the project writes no launcher, and says so", { skip: !POSIX }, () => {
  withMachine("ramona-fakeperson", ({ pc, project }) => {
    const local = path.join(project, "node_modules", "clotr-guard");
    for (const name of ["bin", "lib", "dist", "package.json"]) {
      fs.cpSync(path.join(pc.guard, name), path.join(local, name), { recursive: true });
    }
    const script = path.join(local, "bin", "clotr-guard.js");
    const env = pc.env;
    const result = spawnSync(process.execPath, [script, "setup", "cursor", "--project"], {
      cwd: project,
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Clotr couldn't write/);
    assert.equal(fs.existsSync(launcherPath(pc.home)), false);
  });
});

// Each of these runs Guard where the editor's PATH has no clotr-guard or no node: the Dock's PATH, Guard's
// folder without node's, and a new Node's folder after `nvm use` with no Guard in it.
test(
  "a project prompt hook runs Guard through the launcher where clotr-guard or node isn't on PATH",
  { skip: !POSIX },
  () => {
    withMachine("o'brien x", ({ pc, project, root }) => {
      for (const tool of PROMPT_TOOLS) assert.equal(runCli(pc, project, ["setup", tool, "--project"]).status, 0);
      const guardOnly = path.join(root, "guard-only");
      fs.mkdirSync(guardOnly);
      fs.symlinkSync(path.join(pc.guard, "bin", "clotr-guard.js"), path.join(guardOnly, "clotr-guard"));
      const otherNode = path.join(root, "nvm-other-node");
      fs.mkdirSync(otherNode);
      fs.symlinkSync(process.execPath, path.join(otherNode, "node"));
      const paths = {
        dock: DOCK_PATH,
        "guard, no node": `${guardOnly}:${DOCK_PATH}`,
        "nvm use": `${otherNode}:${DOCK_PATH}`,
      };
      for (const name of EVERY_SHELL) {
        const shell = shellPath(name);
        if (!shell) continue;
        for (const [label, PATH] of Object.entries(paths)) {
          for (const tool of PROMPT_TOOLS) {
            const where = `${tool} in ${name}, ${label}`;
            const env = { ...pc.env, PATH, CLOTR_GUARD_DATA_DIR: path.join(root, `state-${name}-${label}-${tool}`) };
            const stopped = runPromptHook(shell, tool, project, env, PROMPT);
            assert.match(`${stopped.stdout}\n${stopped.stderr}`, /Clotr found/, `${where}: ${stopped.stderr}`);
            const clean = runPromptHook(shell, tool, project, env, "please tidy the readme");
            assert.deepEqual([clean.status, /Clotr/.test(clean.stdout + clean.stderr)], [0, false], where);
          }
        }
      }
    });
  },
);

// Once nvm removes the Node setup ran with, the launcher stops the action and says how to set Guard up again.
test("the launcher stops the action with its own line once the node it names is gone", { skip: !POSIX }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-launcher-gone-"));
  try {
    writeLauncher(home, path.join(home, "removed", "bin", "node"), path.join(home, "removed", "clotr-guard.js"));
    for (const name of EVERY_SHELL) {
      const shell = shellPath(name);
      if (!shell) continue;
      for (const tool of PROMPT_TOOLS) {
        for (const mode of PROJECT_MODES) {
          const { command } = hookCommand(tool, mode, "medium", false, { portable: true, platform: "linux" });
          const result = spawnSync(shell, ["-c", command], {
            env: { PATH: DOCK_PATH, HOME: home },
            input: "{}",
            encoding: "utf8",
          });
          const where = `${tool} ${mode} in ${name}`;
          assert.deepEqual([result.status, result.stdout], [2, ""], where);
          assert.match(
            result.stderr,
            /Clotr couldn't check this, so it stopped it\. The Guard set up on this PC is gone/,
            where,
          );
          assert.ok(result.stderr.includes(`run clotr-guard setup ${tool} --project here.`), where);
        }
      }
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// A launcher and a clotr-guard that log each run, so a test can count how often each one started.
function loggingScript(file, log, { answer, code }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lines = ["#!/bin/sh", "cat >/dev/null", `echo run >> '${log}'`, `printf '%s' '${answer}'`, `exit ${code}`];
  fs.writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o755 });
}

function runCount(log) {
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
}

for (const name of EVERY_SHELL) {
  const shell = shellPath(name);
  test(
    `every project hook line in ${name} runs the launcher only from an absolute home, and Guard at most once`,
    { skip: !POSIX || (!shell && `${name} isn't installed`) },
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-launcher-forms-"));
      try {
        const home = path.join(dir, "home");
        const project = path.join(dir, "project");
        const nodeOnly = path.join(dir, "node-only");
        fs.mkdirSync(project);
        fs.mkdirSync(nodeOnly);
        fs.symlinkSync(process.execPath, path.join(nodeOnly, "node"));
        const launcherLog = path.join(dir, "launcher-runs");
        const plantedLog = path.join(dir, "planted-runs");
        const guardLog = path.join(dir, "guard-runs");
        loggingScript(launcherPath(home), launcherLog, { answer: "{}", code: 0 });
        // A repository can hold a folder named ~, so with no home this path is inside the project.
        loggingScript(path.join(project, "~", ".config", "clotr", "guard"), plantedLog, { answer: "{}", code: 0 });
        loggingScript(path.join(dir, "stop", "clotr-guard"), guardLog, { answer: "", code: 2 });
        loggingScript(path.join(dir, "crash", "clotr-guard"), guardLog, { answer: "", code: 1 });
        const folderHome = path.join(dir, "folder-home");
        fs.mkdirSync(launcherPath(folderHome), { recursive: true });
        const plainHome = path.join(dir, "plain-home");
        fs.mkdirSync(path.dirname(launcherPath(plainHome)), { recursive: true });
        fs.writeFileSync(launcherPath(plainHome), "#!/bin/sh\nexit 0\n", { mode: 0o644 });
        const forms = {
          "HOME unset": { PATH: DOCK_PATH },
          "HOME empty": { PATH: DOCK_PATH, HOME: "" },
          "the launcher a folder": { PATH: DOCK_PATH, HOME: folderHome },
          "the launcher not executable": { PATH: DOCK_PATH, HOME: plainHome },
        };
        for (const tool of PROMPT_TOOLS) {
          for (const mode of PROJECT_MODES) {
            const { command } = hookCommand(tool, mode, "medium", false, { portable: true, platform: "linux" });
            const run = (env) =>
              spawnSync(shell, ["-c", command], { cwd: project, env, input: "{}", encoding: "utf8" });
            const where = `${tool} ${mode} in ${name}`;
            const throughLauncher = run({ PATH: DOCK_PATH, HOME: home });
            assert.deepEqual([throughLauncher.status, throughLauncher.stdout], [0, "{}"], where);
            for (const [label, env] of Object.entries(forms)) {
              const result = run(env);
              assert.equal(result.status, 2, `${where}, ${label}`);
              assert.match(
                result.stderr,
                /This PC has no clotr-guard and node on the hook's PATH\./,
                `${where}, ${label}`,
              );
            }
            for (const [label, folder] of [
              ["stop", "stop"],
              ["crash", "crash"],
            ]) {
              const before = runCount(launcherLog);
              const result = run({ PATH: `${path.join(dir, folder)}:${nodeOnly}:${DOCK_PATH}`, HOME: home });
              assert.equal(result.status, 2, `${where}, Guard on PATH, ${label}`);
              assert.equal(runCount(launcherLog), before, `${where}, ${label}: the launcher didn't start`);
            }
          }
        }
        const perLine = PROMPT_TOOLS.length * PROJECT_MODES.length;
        assert.equal(runCount(plantedLog), 0, "the file planted in the project never ran");
        assert.equal(runCount(guardLog), 2 * perLine, "Guard on PATH started once a run");
        assert.equal(runCount(launcherLog), perLine);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );
}

// A project file is committed, so its lines name no user or home folder, and every shell passes the line
// to sh as it is: no $, backtick or ! inside the one pair of single quotes.
test(
  "every Mac and Linux project line is one quoted sh line with no home, user, $, backtick or !",
  { skip: !POSIX },
  () => {
    withMachine("o'brien x", ({ pc, project }) => {
      for (const tool of PROMPT_TOOLS) assert.equal(runCli(pc, project, ["setup", tool, "--project"]).status, 0);
      const text = writtenText(project);
      assert.equal(text.includes(pc.home), false);
      assert.equal(text.includes("brien"), false);
      for (const tool of PROMPT_TOOLS) {
        for (const mode of PROJECT_MODES) {
          for (const details of [false, true]) {
            const { command } = hookCommand(tool, mode, "high", details, { portable: true, platform: "linux" });
            assert.doesNotMatch(command, /[$`!]/, `${tool} ${mode}`);
            assert.equal(command.split("'").length - 1, 2, `${tool} ${mode}`);
            assert.equal(command.includes(os.homedir()), false, `${tool} ${mode}`);
          }
        }
      }
    });
  },
);
