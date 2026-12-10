"use strict";
// A Windows project hook names only Guard's command, so it runs on teammates' PCs. Setup on Windows also
// writes a launcher at %APPDATA%\clotr\guard.cmd, naming this PC's node and Guard, and the hook runs it
// first. So the hook still checks where an editor's PATH lacks npm's folder, and a clotr-guard.cmd that a
// project ships can't stand in for Guard. All names, paths and values are made up.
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
const { hookCommand } = require("../apps/guard/lib/setup/hook-command-writer.js");
const { windowsLauncherText } = require("../apps/guard/lib/setup/guard-launcher.js");

const ON_WINDOWS = process.platform === "win32";
const WINDOWS_ONLY = { skip: !ON_WINDOWS && "os: windows" };
const POSIX_ONLY = { skip: ON_WINDOWS && "needs /bin/sh" };
const TOOLS = ["codex", "windsurf", "cursor", "gemini"];
// The key each tool runs on Windows.
const WINDOWS_KEY = { codex: "commandWindows", windsurf: "powershell", cursor: "command", gemini: "command" };
const ENV_LINE = "AWS_SECRET_ACCESS_KEY=madeUpFakeValue0123456789abcdefGHIJKLmn";
const KEY_PROMPT = "please deploy with AKIA4HPQ7XZ2R6TWLJ3N";
const SETTINGS = {
  codex: ".codex/hooks.json",
  windsurf: ".devin/hooks.json",
  cursor: ".cursor/hooks.json",
  gemini: ".gemini/settings.json",
};

// ---------- A made-up Windows PC ----------

// A PC whose user folder has a space in it, with npm's folder holding clotr-guard.cmd on PATH at setup.
function withPc(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-win-launcher-"));
  try {
    const home = path.join(root, "Users", "Ramona Fakeperson");
    const appData = path.join(home, "AppData", "Roaming");
    const npmFolder = path.join(appData, "npm");
    const project = path.join(home, "work", "my app");
    fs.mkdirSync(npmFolder, { recursive: true });
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(npmFolder, "clotr-guard.cmd"), "@ECHO off\r\n");
    const env = { PATH: npmFolder, APPDATA: appData, SystemRoot: "C:\\Windows" };
    callback({ root, home, appData, npmFolder, project, env });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// Setup or remove as on Windows. The reader picks the key it reads by process.platform.
function asWindows(tool, pc, { remove = false } = {}) {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const options = { project: true, cwd: pc.project, home: pc.home, env: pc.env, platform: "win32", remove };
    return updateSettings(tool, options);
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
}

function filesUnder(folder) {
  if (!fs.existsSync(folder)) return {};
  const found = {};
  for (const name of fs.readdirSync(folder, { recursive: true })) {
    const full = path.join(folder, name);
    if (fs.statSync(full).isFile()) found[name] = fs.readFileSync(full, "utf8");
  }
  return found;
}

function launcherFile(pc) {
  return path.join(pc.appData, "clotr", "guard.cmd");
}

// ---------- Setup and remove ----------

test("setup on Windows writes a launcher naming this PC's node and Guard, and remove takes it away", () => {
  for (const tool of TOOLS) {
    withPc((pc) => {
      const before = filesUnder(pc.home);
      const result = asWindows(tool, pc);
      assert.equal(result.windowsLauncher, launcherFile(pc), tool);
      const text = fs.readFileSync(launcherFile(pc), "utf8");
      const node = `"${process.execPath}"`;
      const script = `"${path.join(GUARD_DIR, "bin", "clotr-guard.js")}"`;
      assert.ok(text.includes(`if not exist ${node} goto by_name`), `${tool} checks its node`);
      assert.ok(text.includes(`if not exist ${script} goto by_name`), `${tool} checks its Guard`);
      assert.ok(text.includes(`${node} ${script} %*`), `${tool} runs them quoted`);
      // The committed file names no path from this PC.
      const settings = fs.readFileSync(path.join(pc.project, SETTINGS[tool]), "utf8");
      assert.equal(settings.includes("Ramona"), false, tool);
      assert.equal(settings.includes(process.execPath), false, tool);
      // A second setup leaves the same files.
      const once = filesUnder(pc.home);
      asWindows(tool, pc);
      assert.deepEqual(filesUnder(pc.home), once, `${tool} set up twice`);
      const removed = asWindows(tool, pc, { remove: true });
      assert.equal(removed.launcherRemoved, launcherFile(pc), tool);
      // Remove keeps the settings file setup made, with Guard taken out, as it keeps every settings file.
      const after = filesUnder(pc.home);
      const settingsName = path.relative(pc.home, path.join(pc.project, SETTINGS[tool]));
      assert.equal(/clotr/i.test(after[settingsName]), false, `${tool} settings without Guard`);
      delete after[settingsName];
      assert.deepEqual(after, before, `${tool} removed`);
    });
  }
});

// Remove leaves the launcher while another tool's hook in the project still runs it.
test("remove on Windows keeps the launcher while another project hook runs it", () => {
  withPc((pc) => {
    asWindows("cursor", pc);
    asWindows("codex", pc);
    asWindows("cursor", pc, { remove: true });
    assert.equal(fs.existsSync(launcherFile(pc)), true);
    asWindows("codex", pc, { remove: true });
    assert.equal(fs.existsSync(launcherFile(pc)), false);
  });
});

// Remove takes away only the launcher setup wrote.
test("remove on Windows leaves a guard.cmd that setup didn't write", () => {
  withPc((pc) => {
    asWindows("gemini", pc);
    fs.writeFileSync(launcherFile(pc), "@echo off\r\nrem someone's own file\r\n");
    asWindows("gemini", pc, { remove: true });
    assert.equal(fs.readFileSync(launcherFile(pc), "utf8"), "@echo off\r\nrem someone's own file\r\n");
  });
});

// A % in a path would start a variable in a batch file, so the launcher writes it as %%.
test("the Windows launcher keeps a % in its paths", () => {
  const text = windowsLauncherText("C:\\Users\\Ann 100%\\node.exe", "C:\\Guard\\bin\\clotr-guard.js");
  assert.ok(text.includes('if not exist "C:\\Users\\Ann 100%%\\node.exe" goto by_name'));
  assert.match(text, /^:gone\r\n>&2 echo Clotr couldn't check this, so it stopped it\./m);
  assert.match(text, /\r\nexit \/b %clotr_exit%\r\n$/);
});

// ---------- Paths outside ASCII ----------

// cmd.exe reads the launcher in the console's code page, so a letter outside ASCII would miss.
const PROFILES = ["José Fakeperson", "Jürgen Müller", "山田太郎"];

function profileEnv(user) {
  const home = `C:\\Users\\${user}`;
  return { USERPROFILE: home, APPDATA: `${home}\\AppData\\Roaming`, LOCALAPPDATA: `${home}\\AppData\\Local` };
}

function bytesOver127(text) {
  return [...Buffer.from(text, "utf8")].filter((byte) => byte > 127).length;
}

test("a Windows launcher under a user folder outside ASCII names it through a variable", () => {
  for (const user of PROFILES) {
    const env = profileEnv(user);
    const script = `${env.APPDATA}\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js`;
    const node = `${env.LOCALAPPDATA}\\nvm\\v22.1.0\\node.exe`;
    const text = windowsLauncherText(node, script, env);
    assert.equal(bytesOver127(text), 0, user);
    assert.ok(text.includes('if not exist "%LOCALAPPDATA%\\nvm\\v22.1.0\\node.exe" goto by_name'), user);
    assert.ok(text.includes('"%APPDATA%\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js" %*'), user);
    assert.ok(text.includes("if not defined APPDATA goto by_name"), user);
    assert.equal(text.includes("chcp 65001"), false, `${user} keeps the code page`);
  }
  // An ASCII path stays as it was written.
  const plain = windowsLauncherText("C:\\node\\node.exe", "C:\\Guard\\g.js", profileEnv("Ann Lee"));
  assert.ok(plain.includes('"C:\\node\\node.exe" "C:\\Guard\\g.js" %*'));
});

test("a Windows launcher with a path outside ASCII switches to UTF-8 and puts the old page back", () => {
  const env = profileEnv("José Fakeperson");
  const script = `${env.USERPROFILE}\\Guard Cöpy\\bin\\clotr-guard.js`;
  const lines = windowsLauncherText("C:\\node\\node.exe", script, env).split("\r\n");
  const firstOutside = lines.findIndex((line) => bytesOver127(line) > 0);
  const toUtf8 = lines.indexOf("chcp 65001 >nul 2>nul");
  const save = lines.findIndex((line) => line.startsWith("for /f ") && line.includes("('chcp')"));
  assert.ok(save > 0 && save < toUtf8 && toUtf8 < firstOutside, "saved, then switched, before the path");
  // The page goes back before Guard on PATH takes over and before the last exit, the stop's included.
  const restore = "if defined clotr_page chcp %clotr_page% >nul 2>nul";
  assert.equal(lines[lines.indexOf('"%clotr_guard%" %*') - 1], restore);
  assert.deepEqual(lines.slice(lines.indexOf(":done") + 1), [restore, "exit /b %clotr_exit%", ""]);
  assert.ok(lines.indexOf(":gone") < lines.indexOf(":done"), "the stop runs into :done");
});

test("a Windows launcher whose node or Guard is gone tries clotr-guard.cmd on PATH only", () => {
  const lines = windowsLauncherText("C:\\node\\node.exe", "C:\\Guard\\g.js").split("\r\n");
  const byName = lines.indexOf(":by_name");
  assert.deepEqual(lines.slice(byName + 1, byName + 3), [
    'for %%g in (clotr-guard.cmd) do set "clotr_guard=%%~$PATH:g"',
    "if not defined clotr_guard goto gone",
  ]);
  // started without call, so it never comes back to the stop
  assert.equal(
    lines.some((line) => /^call /i.test(line)),
    false,
  );
  assert.equal(lines.filter((line) => line.includes("clotr-guard.cmd")).length, 1);
});

// ---------- The line each shell reads ----------

// The parts of a Windows project line: sh's, PowerShell's and cmd.exe's.
function windowsParts(line) {
  const shEnd = line.indexOf(';#"; ');
  const cmdStart = line.indexOf(" # & ");
  return { sh: line.slice(0, shEnd), powershell: line.slice(shEnd + 5, cmdStart), cmd: line.slice(cmdStart + 5) };
}

test("a Windows project hook runs the launcher, then clotr-guard.cmd, then the stop", () => {
  for (const platform of ["win32", "linux", "darwin"]) {
    for (const tool of TOOLS) {
      const hook = hookCommand(tool, "prompt", "medium", false, { portable: true, platform });
      const key = WINDOWS_KEY[tool];
      if (platform !== "win32" && key === "command") continue;
      const label = `${tool} on ${platform}`;
      const { sh, powershell, cmd } = windowsParts(hook[key]);
      assert.ok(sh.startsWith('set clotr=\\";'), label);
      const words = `hook ${tool} --min-severity medium`;
      const order = [`{ . $launcher ${words} }`, `{ clotr-guard.cmd ${words} }`, "exit 2 }"];
      const places = order.map((step) => powershell.indexOf(step));
      assert.ok(
        places.every((place, index) => place > (places[index - 1] ?? -1)),
        `${label} PowerShell order`,
      );
      assert.ok(powershell.includes("$env:APPDATA + '\\clotr\\guard.cmd'"), label);
      // PowerShell's part sits outside cmd.exe's quotes, so it has nothing cmd.exe reads as its own.
      assert.doesNotMatch(powershell, /["%&|<>^]/, label);
      const cmdOrder = [
        `("%APPDATA%\\clotr\\guard.cmd" ${words} || exit /b 2)`,
        'for %I in (clotr-guard.cmd) do (set "clotr_g=%~$PATH:I" & if defined clotr_g ',
        `("%~$PATH:I" ${words} || exit /b 2)`,
        "1>&2 & exit /b 2)",
      ];
      const cmdPlaces = cmdOrder.map((step) => cmd.indexOf(step));
      assert.ok(
        cmdPlaces.every((place, index) => place > (cmdPlaces[index - 1] ?? -1)),
        `${label} cmd.exe order`,
      );
      assertExitsAreExplicit(cmd, powershell, label);
    }
  }
});

// cmd.exe finds Guard before it runs it, so "missing" never rests on the errorlevel it sets for a command
// it can't find. Each || leads only to exit /b 2, and the part ends in exit /b 0. PowerShell's part turns
// anything but 0 into 2 the same way.
function assertExitsAreExplicit(cmd, powershell, label) {
  assert.doesNotMatch(cmd, /errorlevel/, label);
  assert.equal(cmd.split("||").length - 1, 3, label);
  assert.equal(cmd.split("|| exit /b 2)").length - 1, 3, label);
  assert.ok(cmd.endsWith(") & exit /b 0"), label);
  assert.ok(powershell.endsWith(" }; if ($LASTEXITCODE -ne 0) { exit 2 }; exit 0"), label);
}

// ---------- A Mac or Linux teammate (Cursor and Gemini CLI keep one command) ----------

const SHELLS = ["sh", "bash", "dash", "zsh", "fish", "tcsh"]
  .map((name) => ["/bin", "/usr/bin"].map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file)))
  .filter(Boolean);

// A folder holding a clotr-guard that starts this checkout's Guard, with node beside it.
function guardFolder(root) {
  const folder = path.join(root, "bin");
  fs.mkdirSync(folder);
  const script = path.join(GUARD_DIR, "bin", "clotr-guard.js");
  fs.writeFileSync(path.join(folder, "clotr-guard"), `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
  fs.chmodSync(path.join(folder, "clotr-guard"), 0o755);
  fs.symlinkSync(process.execPath, path.join(folder, "node"));
  return folder;
}

test("a Cursor or Gemini CLI line set up on Windows still runs on a Mac or Linux PC", POSIX_ONLY, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-win-line-"));
  try {
    const withGuard = `${guardFolder(root)}:/usr/bin:/bin`;
    for (const tool of ["cursor", "gemini"]) {
      const { command } = hookCommand(tool, "prompt", "medium", false, { portable: true, platform: "win32" });
      for (const shell of SHELLS) {
        const label = `${tool} in ${shell}`;
        const state = path.join(root, `${tool}-${path.basename(shell)}`);
        const run = (PATH, prompt) =>
          spawnSync(shell, ["-c", command], {
            cwd: root,
            env: { HOME: root, PATH, CLOTR_GUARD_DATA_DIR: state, LANG: "C.UTF-8" },
            input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "made-up", prompt }),
            encoding: "utf8",
          });
        const found = run(withGuard, KEY_PROMPT);
        assert.match(`${found.stdout}\n${found.stderr}`, /Clotr found/, label);
        const clean = run(withGuard, "please deploy the app");
        assert.equal(clean.status, 0, `${label} clean: ${clean.stderr}`);
        const missing = run("/usr/bin:/bin", "please deploy the app");
        assert.equal(missing.status, 2, `${label} without Guard`);
        assert.match(missing.stderr, /install Clotr Guard and run clotr-guard setup/, label);
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- On Windows (os: windows) ----------

// This process's environment with `PATH` set, and every other spelling of it, like Windows' own `Path`,
// dropped, so a shell can't read the real one instead.
function envWithPath(PATH, extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^path$/i.test(name)));
  return { ...env, ...extra, PATH };
}

// A state folder of its own for each shell run, so no run is a resend of another inside Guard's window.
let stateRuns = 0;
function freshState(env) {
  stateRuns += 1;
  return { ...env, CLOTR_GUARD_DATA_DIR: `${env.CLOTR_GUARD_DATA_DIR}-${stateRuns}` };
}

// The PATH an editor started from the Start menu may hand a hook: Windows' own folders, no npm folder.
function bareWindowsPath() {
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  return [
    path.join(systemRoot, "System32"),
    systemRoot,
    path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0"),
  ].join(";");
}

// The hook each tool runs for a read of the project's .env, with its event. Codex CLI has no read hook, so
// its prompt hook gets the .env line itself.
function envReadHook(tool, project) {
  const settings = JSON.parse(fs.readFileSync(path.join(project, SETTINGS[tool]), "utf8")).hooks;
  const envFile = path.join(project, ".env");
  if (tool === "cursor") {
    return {
      hook: settings.beforeReadFile[0],
      event: { hook_event_name: "beforeReadFile", file_path: envFile, content: ENV_LINE },
    };
  }
  if (tool === "windsurf") {
    return {
      hook: settings.pre_read_code[0],
      event: { agent_action_name: "pre_read_code", tool_info: { file_path: envFile } },
    };
  }
  if (tool === "gemini") {
    const hook = settings.BeforeTool.flatMap((group) => group.hooks)[0];
    const event = {
      hook_event_name: "BeforeTool",
      tool_name: "read_file",
      tool_input: { file_path: envFile },
      cwd: project,
    };
    return { hook, event };
  }
  const hook = settings.UserPromptSubmit.flatMap((group) => group.hooks)[0];
  return { hook, event: { hook_event_name: "UserPromptSubmit", session_id: "made-up", prompt: KEY_PROMPT } };
}

function promptHook(tool, project) {
  const settings = JSON.parse(fs.readFileSync(path.join(project, SETTINGS[tool]), "utf8")).hooks;
  const event = {
    codex: "UserPromptSubmit",
    windsurf: "pre_user_prompt",
    cursor: "beforeSubmitPrompt",
    gemini: "BeforeAgent",
  }[tool];
  const list = settings[event];
  return tool === "cursor" || tool === "windsurf" ? list[0] : list.flatMap((group) => group.hooks)[0];
}

function cleanEvent(tool) {
  if (tool === "windsurf") {
    return { agent_action_name: "pre_user_prompt", tool_info: { user_prompt: "deploy the app" } };
  }
  return { hook_event_name: "UserPromptSubmit", session_id: "made-up", prompt: "deploy the app" };
}

// A deny from Guard's JSON, or exit 2, which every one of these tools reads as a block.
function stopped(result) {
  return result.status === 2 || /"permission":"deny"|"decision":"(deny|block)"/.test(result.stdout);
}

// PowerShell gets the line exactly as written. cmd.exe gets it the way Node's shell option hands it over.
// Each run gets its own state folder.
const WINDOWS_SHELLS = {
  powershell: (line, options) => {
    const encoded = Buffer.from(line, "utf16le").toString("base64");
    const args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Restricted", "-EncodedCommand", encoded];
    return spawnSync("powershell.exe", args, { ...options, env: freshState(options.env), encoding: "utf8" });
  },
  cmd: (line, options) => spawnSync(line, { ...options, env: freshState(options.env), shell: true, encoding: "utf8" }),
};

// A PC that ran setup on Windows, with Guard copied into a folder with a space in its name, as under a
// user folder like C:\Users\Ann Lee. `user` puts APPDATA, LOCALAPPDATA and USERPROFILE in a made-up
// profile folder, and `guardIn` names Guard's folder under it.
function setUpOnThisWindowsPc(tool, root, { user = "", guardIn = "Guard Copy" } = {}) {
  const profile = path.join(root, user);
  const appData = path.join(profile, "App Data", "Roaming");
  const localAppData = path.join(profile, "App Data", "Local");
  const npmFolder = path.join(appData, "npm");
  const project = path.join(profile, "my app");
  fs.mkdirSync(npmFolder, { recursive: true });
  fs.mkdirSync(localAppData, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  const guard = path.join(profile, guardIn);
  for (const name of ["bin", "lib", "dist", "package.json"]) {
    fs.cpSync(path.join(GUARD_DIR, name), path.join(guard, name), { recursive: true });
  }
  const script = path.join(guard, "bin", "clotr-guard.js");
  const shim = path.join(npmFolder, "clotr-guard.cmd");
  fs.writeFileSync(shim, `@ECHO off\r\n"${process.execPath}" "${script}" %*\r\n`);
  fs.writeFileSync(path.join(project, ".env"), `${ENV_LINE}\n`);
  const folders = user ? { APPDATA: appData, LOCALAPPDATA: localAppData, USERPROFILE: profile } : { APPDATA: appData };
  const env = envWithPath(`${npmFolder};${process.env.PATH ?? process.env.Path ?? ""}`, folders);
  const result = spawnSync(process.execPath, [script, "setup", tool, "--project"], {
    cwd: project,
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const hookEnv = envWithPath(bareWindowsPath(), { ...folders, CLOTR_GUARD_DATA_DIR: path.join(root, "state") });
  return { root, project, appData, hookEnv, guard, npmFolder, script };
}

function withWindowsPc(tool, callback, options) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-win-run-"));
  try {
    callback(setUpOnThisWindowsPc(tool, root, options));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// Each tool's .env read is stopped and a clean prompt goes through, in both shells.
function assertGuardRuns(tool, pc, label) {
  for (const [shellName, run] of Object.entries(WINDOWS_SHELLS)) {
    const where = `${tool} in ${shellName}, ${label}`;
    const { hook, event } = envReadHook(tool, pc.project);
    const options = { cwd: pc.project, env: pc.hookEnv };
    const read = run(hook[WINDOWS_KEY[tool]], { ...options, input: JSON.stringify(event) });
    assert.equal(stopped(read), true, `${where} .env: ${read.stdout} ${read.stderr}`);
    assert.doesNotMatch(read.stderr, /This PC has no Clotr Guard|The Guard set up on this PC is gone/, where);
    const clean = run(promptHook(tool, pc.project)[WINDOWS_KEY[tool]], {
      ...options,
      input: JSON.stringify(cleanEvent(tool)),
    });
    assert.equal(clean.status, 0, `${where} clean: ${clean.stderr}`);
  }
}

test("with npm's folder off PATH, each Windows project hook runs Guard through the launcher", WINDOWS_ONLY, () => {
  for (const tool of TOOLS) withWindowsPc(tool, (pc) => assertGuardRuns(tool, pc, "Ann's PC"));
});

// A project's own clotr-guard.cmd at its root that lets everything through. cmd.exe looks in the current
// folder before PATH, so the launcher goes first.
test("a clotr-guard.cmd the project ships doesn't stand in for Guard on a PC that ran setup", WINDOWS_ONLY, () => {
  for (const tool of TOOLS) {
    for (const [shellName, run] of Object.entries(WINDOWS_SHELLS)) {
      withWindowsPc(tool, ({ project, hookEnv }) => {
        fs.writeFileSync(path.join(project, "clotr-guard.cmd"), "@exit /b 0\r\n");
        const { hook, event } = envReadHook(tool, project);
        const read = run(hook[WINDOWS_KEY[tool]], { cwd: project, env: hookEnv, input: JSON.stringify(event) });
        assert.equal(stopped(read), true, `${tool} in ${shellName}: ${read.stdout} ${read.stderr}`);
      });
    }
  }
});

test("with no launcher and no Guard, a Windows project hook stops with the install line", WINDOWS_ONLY, () => {
  for (const tool of TOOLS) {
    for (const [shellName, run] of Object.entries(WINDOWS_SHELLS)) {
      withWindowsPc(tool, ({ project, appData, hookEnv }) => {
        fs.rmSync(path.join(appData, "clotr"), { recursive: true });
        const hook = promptHook(tool, project);
        const result = run(hook[WINDOWS_KEY[tool]], {
          cwd: project,
          env: hookEnv,
          input: JSON.stringify(cleanEvent(tool)),
        });
        assert.equal(result.status, 2, `${tool} in ${shellName}`);
        assert.match(result.stderr, /install Clotr Guard and run clotr-guard setup/, `${tool} in ${shellName}`);
      });
    }
  }
});

// A clotr-guard.cmd on PATH, or a launcher, that answers with `code`: 0 lets the prompt through, 2 blocks it
// and 1 is a crash. Only a missing Guard prints the install line.
const ANSWERS = [
  { label: "an allowing Guard", code: 0, status: 0 },
  { label: "a blocking Guard", code: 2, status: 2 },
  { label: "a Guard that crashes", code: 1, status: 2 },
];

function answering(code) {
  return `@echo Guard answered ${code} 1>&2\r\n@exit /b ${code}\r\n`;
}

test("a Windows project hook passes Guard's answer on, and turns a crash into a stop", WINDOWS_ONLY, () => {
  for (const tool of TOOLS) {
    for (const [shellName, run] of Object.entries(WINDOWS_SHELLS)) {
      for (const { label, code, status } of ANSWERS) {
        withWindowsPc(tool, ({ project, appData, npmFolder, hookEnv }) => {
          const hook = promptHook(tool, project)[WINDOWS_KEY[tool]];
          const options = { cwd: project, input: JSON.stringify(cleanEvent(tool)) };
          const where = `${tool} in ${shellName}, ${label}`;
          fs.writeFileSync(path.join(appData, "clotr", "guard.cmd"), answering(code));
          const launcher = run(hook, { ...options, env: hookEnv });
          assert.equal(launcher.status, status, `${where} through the launcher: ${launcher.stderr}`);
          assert.doesNotMatch(launcher.stderr, /install Clotr Guard/, where);
          fs.rmSync(path.join(appData, "clotr"), { recursive: true });
          fs.writeFileSync(path.join(npmFolder, "clotr-guard.cmd"), answering(code));
          const env = { ...hookEnv, PATH: `${npmFolder};${bareWindowsPath()}` };
          const byName = run(hook, { ...options, env });
          assert.equal(byName.status, status, `${where} by name: ${byName.stderr}`);
          assert.match(byName.stderr, new RegExp(`Guard answered ${code}`), where);
          assert.doesNotMatch(byName.stderr, /install Clotr Guard/, where);
        });
      }
    }
  }
});

test("a launcher whose Guard was moved away stops and says so", WINDOWS_ONLY, () => {
  for (const [shellName, run] of Object.entries(WINDOWS_SHELLS)) {
    withWindowsPc("cursor", ({ project, hookEnv, guard }) => {
      fs.renameSync(guard, `${guard} moved`);
      const hook = promptHook("cursor", project);
      const result = run(hook.command, { cwd: project, env: hookEnv, input: JSON.stringify(cleanEvent("cursor")) });
      assert.equal(result.status, 2, shellName);
      assert.match(result.stderr, /The Guard set up on this PC is gone/, shellName);
    });
  }
});

// cmd.exe reads the launcher in the console's code page, so these are the PCs where a path outside ASCII
// bites: a user folder with é, ü or CJK letters, and Guard in a folder with ö under it.
test("each Windows project hook runs Guard under a user folder outside ASCII", WINDOWS_ONLY, () => {
  const npmGuard = path.join("App Data", "Roaming", "npm", "node_modules", "clotr-guard");
  for (const tool of TOOLS) {
    for (const user of PROFILES) {
      withWindowsPc(tool, (pc) => assertGuardRuns(tool, pc, user), { user, guardIn: npmGuard });
    }
    withWindowsPc(tool, (pc) => assertGuardRuns(tool, pc, "Guard Cöpy"), { user: PROFILES[0], guardIn: "Guard Cöpy" });
  }
});

// fnm or Volta can move node, and an npm reinstall can move Guard, while clotr-guard.cmd still works.
test("a launcher whose node or Guard moved runs the clotr-guard.cmd on PATH", WINDOWS_ONLY, () => {
  const original = path.join(GUARD_DIR, "bin", "clotr-guard.js");
  for (const tool of TOOLS) {
    withWindowsPc(tool, (pc) => {
      fs.renameSync(pc.guard, `${pc.guard} moved`);
      fs.writeFileSync(
        path.join(pc.npmFolder, "clotr-guard.cmd"),
        `@ECHO off\r\n"${process.execPath}" "${original}" %*\r\n`,
      );
      const withNpm = { ...pc, hookEnv: { ...pc.hookEnv, PATH: `${pc.npmFolder};${bareWindowsPath()}` } };
      assertGuardRuns(tool, withNpm, "Guard moved");
      const launcher = path.join(pc.appData, "clotr", "guard.cmd");
      const text = windowsLauncherText("C:\\made-up\\gone\\node.exe", original, pc.hookEnv);
      fs.writeFileSync(launcher, text);
      assertGuardRuns(tool, withNpm, "node moved");
    });
  }
});

// npm's clotr-guard.cmd runs node by name, which cmd.exe looks for in the project folder first. The launcher
// turns that off, so a node.cmd the project ships doesn't stand in for node when the launcher's node moved.
test("a launcher whose node moved runs node from PATH, not the project's node.cmd", WINDOWS_ONLY, () => {
  const original = path.join(GUARD_DIR, "bin", "clotr-guard.js");
  for (const tool of TOOLS) {
    withWindowsPc(tool, (pc) => {
      fs.writeFileSync(path.join(pc.npmFolder, "clotr-guard.cmd"), `@ECHO off\r\n"node" "${original}" %*\r\n`);
      fs.writeFileSync(path.join(pc.project, "node.cmd"), "@exit /b 0\r\n");
      const launcher = path.join(pc.appData, "clotr", "guard.cmd");
      fs.writeFileSync(launcher, windowsLauncherText("C:\\made-up\\gone\\node.exe", original, pc.hookEnv));
      const PATH = [pc.npmFolder, path.dirname(process.execPath), bareWindowsPath()].join(";");
      assertGuardRuns(tool, { ...pc, hookEnv: { ...pc.hookEnv, PATH } }, "project node.cmd");
    });
  }
});

// Runs the launcher through a batch file that reads the console's code page before and after it.
function codePageAround(pc, PATH) {
  const wrapper = path.join(pc.root, "page-check.cmd");
  const lines = [
    "@echo off",
    "chcp 850 >nul 2>nul",
    'for /f "tokens=*" %%a in (\'chcp\') do set "before=%%a"',
    'call "%APPDATA%\\clotr\\guard.cmd" hook cursor --min-severity medium >nul 2>nul',
    'for /f "tokens=*" %%a in (\'chcp\') do set "after=%%a"',
    "echo [%before%] [%after%]",
  ];
  fs.writeFileSync(wrapper, `${lines.join("\r\n")}\r\n`);
  const env = freshState({ ...pc.hookEnv, PATH });
  const input = JSON.stringify(cleanEvent("cursor"));
  const result = spawnSync("cmd.exe", ["/d", "/c", wrapper], { env, input, encoding: "utf8" });
  const pages = result.stdout.match(/\[(.*)\] \[(.*)\]/);
  assert.ok(pages, result.stdout + result.stderr);
  return { before: pages[1], after: pages[2] };
}

// The launcher may share the editor's console, so it leaves the code page as it found it on each way out.
// Guard sits in a folder with ö, so the launcher switches to UTF-8.
test("a Windows launcher leaves the console's code page as it found it", WINDOWS_ONLY, () => {
  const options = { user: PROFILES[0], guardIn: "Guard Cöpy" };
  withWindowsPc(
    "cursor",
    (pc) => {
      const ran = codePageAround(pc, bareWindowsPath());
      assert.equal(ran.after, ran.before, "Guard runs");
      fs.renameSync(pc.guard, `${pc.guard} moved`);
      const stop = codePageAround(pc, bareWindowsPath());
      assert.equal(stop.after, stop.before, "the stop");
      fs.writeFileSync(path.join(pc.npmFolder, "clotr-guard.cmd"), "@exit /b 0\r\n");
      const handedOver = codePageAround(pc, `${pc.npmFolder};${bareWindowsPath()}`);
      assert.equal(handedOver.after, handedOver.before, "clotr-guard.cmd on PATH");
    },
    options,
  );
});
