"use strict";
/* global require, module, process, __dirname */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { HOOK_TIMEOUT_SECONDS, GUARD_SCRIPT } = require("../limits-and-messages.js");
const { pathInside } = require("../safe-file-writes.js");
const { isPackageBinFolder } = require("../git-repository.js");
const { minSeverity } = require("../text-checks/check-text.js");
const { failedHookOutput } = require("../hooks/hook-output.js");
const { withCrashStep, CRASH_STEP, CRASH_STEP_NAME } = require("./hook-crash-step.js");

// ---------- The Git hook ----------

function shellQuote(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}
// ---------- Settings files and Node ----------

// Return the actual executable instead of leaving `node` for a hook's later PATH lookup. The workspace is
// excluded because a repository can put its own node.exe or node binary on PATH.
function nodeOnPath(env = process.env, platform = process.platform, cwd = process.cwd()) {
  return executableOnPath(platform === "win32" ? "node.exe" : "node", env, platform, cwd);
}

// The real path of the first file named `fileName` in an absolute PATH folder outside the workspace, or
// null. Off Windows it has to be executable.
function executableOnPath(fileName, env, platform, cwd) {
  for (const entry of (env.PATH || "").split(path.delimiter)) {
    if (!entry.trim()) continue;
    const directory = entry.trim().replace(/^"(.*)"$/, "$1");
    if (!path.isAbsolute(directory)) continue;
    let realDirectory;
    try {
      realDirectory = fs.realpathSync(directory);
    } catch {
      continue;
    }
    if (pathInside(cwd, realDirectory)) continue;
    const found = executableIn(realDirectory, fileName, platform);
    if (found) return found;
  }
  return null;
}

// The real path of `fileName` in `directory` when it is a file, executable off Windows, or null.
function executableIn(directory, fileName, platform) {
  try {
    const real = fs.realpathSync(path.join(directory, fileName));
    if (!fs.statSync(real).isFile()) return null;
    if (platform !== "win32") fs.accessSync(real, fs.constants.X_OK);
    return real;
  } catch {
    return null;
  }
}

// Whether a project hook that runs Guard by its command name can find it on this PC.
// Each PATH folder is read as sh reads it, with no quotes or spaces taken off.
// A node_modules/.bin folder is left out, in this project or above it, since npm and npx put those on PATH
// only while they run, and an editor started from the Dock or Start menu doesn't have them. So is the
// xfs-<hex> folder Yarn 2 and later make in the temp folder for `yarn <bin>`, which is gone once it ends.
function guardOnPath(env = process.env, platform = process.platform, cwd = process.cwd()) {
  const fileName = platform === "win32" ? GUARD_COMMAND_WINDOWS : GUARD_COMMAND;
  for (const directory of (env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(directory) || isPackageBinFolder(directory)) continue;
    let realDirectory;
    try {
      realDirectory = fs.realpathSync(directory);
    } catch {
      continue;
    }
    if (pathInside(cwd, realDirectory) || isPackageBinFolder(realDirectory)) continue;
    if (executableIn(realDirectory, fileName, platform)) return true;
  }
  return false;
}

// The Node that the hook commands name. Inside an Electron host (VS Code's extension host runs setup with
// the editor's own binary as process.execPath) that binary would open a window instead of running a script,
// so the command falls back to the node on PATH.
function nodeCommand({
  env = process.env,
  platform = process.platform,
  electron = process.versions.electron,
  execPath = process.execPath,
  cwd = process.cwd(),
} = {}) {
  if (electron) return nodeOnPath(env, platform, cwd);
  return path.resolve(execPath);
}
// ---------- Hook commands ----------

// PowerShell reads U+2018, U+2019, U+201A and U+201B as single quotes too, so a path like C:\Users\O’Brien
// would end the string early. Doubling each one keeps it inside, as PowerShell reads two quote marks in a row
// as the second.
const POWERSHELL_QUOTES = /['\u2018\u2019\u201a\u201b]/g;

function powershellQuote(value) {
  return `'${String(value).replace(POWERSHELL_QUOTES, "$&$&")}'`;
}

function hookCommand(tool, mode = "prompt", minimum = "medium", includePersonalDetails = false, options = {}) {
  if (options.portable) return portableHookCommand(tool, mode, minimum, includePersonalDetails, options);
  const platform = options.platform || process.platform;
  const node = options.node || nodeCommand(options);
  if (!node) throw new Error("node-not-found");
  const cli = path.resolve(options.script || GUARD_SCRIPT);
  const args = [cli, ...hookArgs(tool, mode, minimum, { includePersonalDetails, unattended: options.unattended })];
  const powershellCommand = `& ${[node, ...args].map(powershellQuote).join(" ")}`;
  if (tool === "claude") return claudeHook([node, ...args], platform, mode, options);
  if (tool === "antigravity") return antigravityHook([node, ...args], platform, options);
  const posixCommand = platform === "win32" ? [node, ...args].map(shellQuote).join(" ") : ownHookLine([node, ...args]);
  if (tool === "cursor") return { command: platform === "win32" ? powershellCommand : posixCommand };
  if (tool === "gemini") {
    return {
      type: "command",
      command: platform === "win32" ? powershellCommand : posixCommand,
      timeout: HOOK_TIMEOUT_SECONDS * 1000,
    };
  }
  if (tool === "windsurf") {
    return {
      command: posixCommand,
      ...(platform === "win32" ? { powershell: powershellCommand } : {}),
      show_output: true,
    };
  }
  if (tool === "codex") {
    return {
      type: "command",
      command: posixCommand,
      ...(platform === "win32" ? { commandWindows: powershellCommand } : {}),
      timeout: HOOK_TIMEOUT_SECONDS,
    };
  }
  return { type: "command", command: posixCommand, timeout: HOOK_TIMEOUT_SECONDS };
}

// Claude Code's hook. On macOS and Linux it runs through the crash step, so a Guard that crashes
// before it can answer still stops the prompt or shell command, and asks about the read or tool call.
// Windows has no sh to run it, so the hook there names node.exe itself.
// A tool that reads Claude Code's settings may run `command` and drop `args`. If `command` were only a shell,
// that shell would read the event on stdin, prompt and all, as commands to run. So it never is.
function claudeHook(words, platform, mode, options) {
  if (platform === "win32") {
    const [node, ...args] = words;
    return { type: "command", command: node, args, timeout: HOOK_TIMEOUT_SECONDS };
  }
  const unattended = mode !== "prompt" && options.unattended;
  const failed = failedHookOutput("claude", hookAction(mode), { unattended });
  return {
    type: "command",
    command: crashStepLine(withCrashStep(words, failed)),
    timeout: HOOK_TIMEOUT_SECONDS,
  };
}

// The line up to the crash step's own words. The person's shell reads it first, and `exec` puts the step's sh in
// that shell's place. Without it, a timeout would end the shell and leave the step and Guard running.
const CRASH_LINE_START = `exec /bin/sh -c ${shellQuote(CRASH_STEP)} ${CRASH_STEP_NAME} `;

// The line that runs withCrashStep's words, each one after the step in quotes.
function crashStepLine(shWords) {
  const [, , , ...stepWords] = shWords;
  return `${CRASH_LINE_START}${stepWords.map(shellQuote).join(" ")}`;
}

// The words Guard 0.1.5 and 0.1.6 gave cmd.exe before Node's on Windows, to clear NODE_OPTIONS. Setup no longer
// writes them, and still reads that hook as Guard's.
const WINDOWS_CLEAR = ["/d", "/s", "/c", "set", "NODE_OPTIONS=&"];

// cmd.exe named by its full path, since a bare cmd.exe is looked up in the project folder first.
function windowsShell(env) {
  const systemRoot = env.SystemRoot || env.SYSTEMROOT || env.windir || "C:\\Windows";
  return path.win32.join(systemRoot, "System32", "cmd.exe");
}

// ---------- Antigravity's own hook ----------

// Antigravity runs a hook's command through sh on macOS and Linux, where it gets Cursor's and Gemini CLI's line, and
// through cmd.exe on Windows, where it gets this one. How Antigravity hands cmd.exe the line isn't known: if it
// wraps it in quotes and writes each quote inside as \", as Go programs do, a quoted path reaches cmd.exe as
// \"C:\...\node.exe\", which isn't a command, and the hook exits 1, which Antigravity takes as allow. So the line
// has no quote mark at all, and runs the same whichever way Antigravity passes it. Spaces and the other marks
// cmd.exe reads as its own (see windowsLineWord) are kept out of its paths with the 8.3 short names.
// `set NODE_OPTIONS=&` clears a Node preload that could print before Guard's answer.
const ANTIGRAVITY_WINDOWS_START = "set NODE_OPTIONS=& ";
// A mark cmd.exe reads as its own in a line with no quotes, which a short name can't help: none of these goes in.
const CMD_OWN_MARKS = /["%^&|<>!\r\n]/;
// A word whose path needs its folders' short names: a space, or a mark that separates cmd.exe's arguments.
const NEEDS_SHORT_NAME = /[ (),;=]/;
// What a short name must be free of for cmd.exe to read the word as one.
const STILL_SPLIT = /[ ,;=]/;

// The 8.3 short name of an existing folder, or null where the drive keeps none. cmd.exe's own `for` gives it, so
// it's the name any other program gets.
// The names found, so a setup that writes two hooks asks cmd.exe once for each folder.
const SHORT_NAMES = new Map();

function windowsShortName(folder, env = process.env) {
  if (SHORT_NAMES.has(folder)) return SHORT_NAMES.get(folder);
  const run = spawnSync(windowsShell(env), ["/d", "/c", `for %I in ("${folder}") do @echo %~sI`], {
    windowsVerbatimArguments: true,
    windowsHide: true,
    timeout: 2000,
    encoding: "utf8",
  });
  const short = run.status === 0 ? String(run.stdout).split(/\r?\n/)[0].trim() : "";
  if (short) SHORT_NAMES.set(folder, short);
  return short || null;
}

function antigravityPathError(word, reason) {
  const error = new Error("antigravity-windows-path");
  error.code = "antigravity-windows-path";
  error.path = word;
  error.reason = reason;
  return error;
}

// One word of the line. A path with a space or another of cmd.exe's separators gets the short name of its folders
// up to the last of them, and keeps the rest as written, so the script's `node_modules\clotr-guard\bin` still shows.
function windowsLineWord(word, shortName) {
  if (CMD_OWN_MARKS.test(word)) throw antigravityPathError(word, "mark");
  if (!NEEDS_SHORT_NAME.test(word)) return word;
  const parts = word.split("\\");
  // The last folder that needs one, found without findLastIndex, which VS Code's older Node doesn't have.
  let last = parts.length - 1;
  while (last > 0 && !NEEDS_SHORT_NAME.test(parts[last])) last -= 1;
  const short = shortName(parts.slice(0, last + 1).join("\\"));
  const line = short ? [short, ...parts.slice(last + 1)].join("\\") : word;
  if (CMD_OWN_MARKS.test(line) || STILL_SPLIT.test(line)) throw antigravityPathError(word, "space");
  return line;
}

// Antigravity's hook line on Windows for these words (node, Guard's script and the options), or an error with code
// antigravity-windows-path when one can't be written with no quote. Only the first two are paths.
function antigravityWindowsLine(words, shortName = windowsShortName) {
  const noShortName = () => null;
  const line = words.map((word, index) => windowsLineWord(word, index < 2 ? shortName : noShortName));
  return `${ANTIGRAVITY_WINDOWS_START}${line.join(" ")}`;
}

function antigravityHook(words, platform, options) {
  const command = platform === "win32" ? antigravityWindowsLine(words, options.shortName) : ownHookLine(words);
  return { type: "command", command, timeout: HOOK_TIMEOUT_SECONDS };
}

// ---------- Claude Code's own hook on a Mac or Linux PC ----------

// The command name npm puts on PATH for Guard.
const GUARD_COMMAND = "clotr-guard";

// npm's Windows launcher for Guard. PowerShell runs a .cmd file under any execution policy, while a bare
// clotr-guard can resolve to npm's clotr-guard.ps1, which the default Restricted policy refuses.
const GUARD_COMMAND_WINDOWS = "clotr-guard.cmd";

// nvm and Homebrew keep node, and a global Guard with it, in a folder named for the Node version. Upgrading
// Node and removing the old one takes both away. The hook runs this PC's node and Guard while they are
// there, and the clotr-guard on PATH once they are gone, so the hook still starts.
// Setup no longer writes it, since the clotr-guard on PATH could be a project's own. It still reads this line
// as Guard's, so it replaces or removes one already written.
function withFallback(words) {
  const [node, script, ...options] = words;
  const named = words.map(shellQuote).join(" ");
  const onPath = [GUARD_COMMAND, ...options].join(" ");
  return `if [ -x ${shellQuote(node)} ] && [ -f ${shellQuote(script)} ]; then exec ${named}; else exec ${onPath}; fi`;
}

// ---------- The person's own Cursor, Gemini CLI, Codex CLI and Windsurf hook on a Mac or Linux PC ----------

// These tools may run a hook with the person's own shell, so the line hands one quoted script to /bin/sh,
// which sh, bash, zsh, fish and tcsh all pass on as it is. The script has no quote mark or !.
// Node and Guard's words follow it as quoted words, so no path has to sit inside the script.
const OWN_HOOK_START = "/bin/sh -c '";
const OWN_HOOK_END = "' clotr-guard ";
// A Node preload in NODE_OPTIONS that prints to stdout would spoil Guard's JSON answer, so it's cleared.
// Then the node and Guard named run, and nothing else. When an upgrade has taken the node away the hook
// can't start, as 0.1.4's couldn't, since a node or clotr-guard found on PATH could be a project's own.
const OWN_HOOK_SCRIPT = 'unset NODE_OPTIONS; exec "$@"';

function ownHookLine(words) {
  return `${OWN_HOOK_START}${OWN_HOOK_SCRIPT}${OWN_HOOK_END}${words.map(shellQuote).join(" ")}`;
}

function posixHookEntry(tool, command) {
  if (tool === "cursor") return { command };
  if (tool === "windsurf") return { command, show_output: true };
  if (tool === "gemini") return { type: "command", command, timeout: HOOK_TIMEOUT_SECONDS * 1000 };
  return { type: "command", command, timeout: HOOK_TIMEOUT_SECONDS };
}

// ---------- Project hooks ----------

// A project file is committed and pulled on other PCs, so its hooks name only Guard's command, never this
// PC's node, Guard install or user folder. Setup writes them only where it finds clotr-guard on PATH.
// The command sh runs is bareProjectCommand's line. Claude Code on Windows gets this PC's node and Guard
// instead, as its hooks there may run in PowerShell. Codex CLI and Windsurf keep a separate Windows command,
// windowsProjectCommand's line, so their files run on every PC. Cursor and Gemini CLI keep one command,
// which PowerShell runs on Windows, so setup on Windows writes windowsProjectCommand's line there.
function portableHookCommand(tool, mode, minimum, includePersonalDetails, options) {
  const platform = options.platform || process.platform;
  const args = hookArgs(tool, mode, minimum, { includePersonalDetails, unattended: options.unattended });
  // Claude Code on Windows runs a hook's command with Git Bash, or with PowerShell where Git Bash isn't
  // installed, and PowerShell can't read the sh line. So there it gets the node and Guard of this PC.
  if (tool === "claude" && platform === "win32") {
    return hookCommand(tool, mode, minimum, includePersonalDetails, { ...options, portable: false });
  }
  const command = bareProjectCommand(tool, args);
  const windowsCommand = windowsProjectCommand(tool, args);
  if (tool === "codex") {
    return { type: "command", command, commandWindows: windowsCommand, timeout: HOOK_TIMEOUT_SECONDS };
  }
  if (tool === "windsurf") return { command, powershell: windowsCommand, show_output: true };
  const onWindows = platform === "win32" && (tool === "cursor" || tool === "gemini");
  return posixHookEntry(tool, onWindows ? windowsProjectCommand(tool, args) : command);
}

// ---------- Reading the input before a stop ----------

// A stop that exits before the tool writes the prompt makes the write fail, which may read as a crash.
// So a stop drops its input first, for a second at most: a reader and a timer each print a line, and the
// first ends the wait. A reader still going keeps the input open, so the tool's write lands.
// Only builtins and the system's sleep run. No $, %, backtick, quote or !, so the Windows tail takes it.
// Each part has its own redirections, so no copy of the hook's stdout or stderr outlives it.
// A tool may start the hook with fd 0 closed. A plain exec then ends a POSIX sh with 1, so `command`
// keeps it going and the reader gets /dev/null instead. The braces keep stderr for the stop's message,
// and `|| :` gets past set -e.
const STOP_KEEP_INPUT = "{ command exec 3<&0 || command exec 3</dev/null; } 2>/dev/null || :";
const STOP_READER = "{ while read -r line; do :; done; echo; } <&3 2>/dev/null &";
const STOP_TIMER = "{ command -p sleep 1; echo; } 3<&- 2>/dev/null &";
const STOP_WAIT = `{ ${STOP_READER} ${STOP_TIMER} } | read -r line`;
const STOP_DRAIN = `${STOP_KEEP_INPUT}; ${STOP_WAIT}`;

// What the reader still counts as Guard's, so setup replaces it: the 8 Dec drain, which a closed stdin
// could end with 1, and "" for the 2 Dec lines, which exited without reading.
const OLDER_STOP_DRAINS = [`exec 3<&0; ${STOP_WAIT}`, ""];

function stopStepsFor(drain) {
  return drain ? [drain] : [];
}

// ---------- A project hook on a Mac or Linux PC ----------

// bareProjectCommand's line is one sh command in single quotes. It has no other single quote, $, backtick
// or !, and its backslashes aren't before a quote, so sh, dash, bash, zsh, fish and tcsh all pass it to sh
// as it is. It names /bin/sh, since a tool may run the hook with a PATH that has only node and Guard on it.
// It clears NODE_OPTIONS first, so a preload that prints can't spoil Guard's answer on stdout.
const BARE_START = "/bin/sh -c 'unset NODE_OPTIONS; ";
// clotr-guard starts with #!/usr/bin/env node, so it runs by name only when node is on PATH too.
const BARE_BY_NAME = `if command -v ${GUARD_COMMAND} >/dev/null && command -v node >/dev/null; then `;
const BARE_STOP_START = " || exit 2; elif ";
// The launcher setup writes, tried only when ~ is an absolute path. dash leaves ~ as it is when HOME isn't
// set, and then the path would be inside the project, where a repository could put its own file. -f keeps
// a folder from being run.
const LAUNCHER = "~/.config/clotr/guard";
const LAUNCHER_CHECK = `case ~ in /*) [ -f ${LAUNCHER} ] && [ -x ${LAUNCHER} ];; *) false;; esac; then `;
// printf writes \047 as an apostrophe, which can't go inside the single quotes.
const APOSTROPHE = "\\047";

// One command line that runs the clotr-guard on PATH, else the launcher this PC's setup wrote, else stops
// the prompt, read, shell command or tool call with exit 2, which every tool reads as a block, and prints
// how to set the hook up again. Without the stop, the shell exits 127 and the tools let the action go.
// Guard's own answers exit 0, or 2 for a block, so each `|| exit 2` only turns a crash into a stop.
// The tries are if and elif, so a stop from Guard never starts Guard a second time.
// It all runs in sh, since fish and tcsh read if lines their own way.
function bareProjectCommand(tool, args, { drain = STOP_DRAIN } = {}) {
  const message =
    `Clotr couldn't check ${STOPPED_THING[args[0]]}, so it stopped it. This PC has no clotr-guard and node on ` +
    `the hook's PATH. To fix it, install Clotr Guard and run clotr-guard setup ${tool} --project here.`;
  const printed = message.replace(/'/g, APOSTROPHE);
  const byName = [GUARD_COMMAND, ...args].join(" ");
  const throughLauncher = [LAUNCHER, ...args].join(" ");
  const launcherTry = `${LAUNCHER_CHECK}${throughLauncher} || exit 2; `;
  const stopSteps = [...stopStepsFor(drain), `printf "${printed}\\n" >&2`, "exit 2"];
  const stop = `else ${stopSteps.join("; ")}; fi'`;
  return `${BARE_START}${BARE_BY_NAME}${byName}${BARE_STOP_START}${launcherTry}${stop}`;
}

// The sh steps of a Windows project hook's tail: run the clotr-guard on PATH, or print `message` and exit 2.
function missingGuardSteps(args, message, drain) {
  const onPath = [GUARD_COMMAND, ...args].join(" ");
  const guardTry = `type ${GUARD_COMMAND} >/dev/null 2>&1 && exec ${onPath}`;
  // The tail may run in the tool's own shell, which may not be sh, so the drain runs in its own sh.
  const drainInSh = drain ? [`/bin/sh -c ${shellQuote(drain)}`] : [];
  return [guardTry, ...drainInSh, `echo ${shellQuote(message)} >&2`, "exit 2"];
}

// What the hook stops, named by its action.
const STOPPED_THING = { hook: "this prompt", read: "this file read", shell: "this command", tool: "this tool call" };

// ---------- A project hook on Windows ----------

// Every Windows project hook runs one line that sh, PowerShell and cmd.exe each read their own way. It
// tries the launcher setup writes on Windows first, found through APPDATA, so a clotr-guard.cmd that the
// project ships can't stand in for Guard on a PC that ran setup. Then clotr-guard.cmd by name, then a stop.

// `set clotr=\"` is quiet in all three shells. sh reads \" as a quote mark, runs its part, and # hides the
// rest. PowerShell and cmd.exe read a string up to #". PowerShell's # then hides cmd.exe's part, and
// cmd.exe reads up to the & as its set. So no part holds what another shell reads outside its own quotes.
const WINDOWS_TAIL_START = 'set clotr=\\";';
const WINDOWS_TAIL_END = ';#"; ';

// PowerShell's part. Get-Command looks only on PATH, never in the project folder. The launcher counts only
// when APPDATA is a rooted path, so an unset one never points into the project. The dot runs the launcher
// as & would, and keeps & out of the line cmd.exe reads.
const WINDOWS_LAUNCHER_PICK = "$launcher = $env:APPDATA + '\\clotr\\guard.cmd'; ";
const WINDOWS_LAUNCHER_TRY =
  "if ($env:APPDATA -and [IO.Path]::IsPathRooted($env:APPDATA) -and " +
  "(Test-Path -LiteralPath $launcher -PathType Leaf)) { . $launcher ";
const WINDOWS_BY_NAME_TRY = ` } elseif (Get-Command ${GUARD_COMMAND_WINDOWS} -CommandType Application -ErrorAction Ignore) { `;
// PowerShell's own exit code for a native command can be 1 whatever it returned, so the line reads
// Guard's. As in cmd.exe's part, anything but 0 is a block, so a crash never reads as Gemini CLI's warning.
const WINDOWS_PASS_EXIT = " }; if ($LASTEXITCODE -ne 0) { exit 2 }; exit 0";
const WINDOWS_CMD_START = " # & ";

function windowsPowerShellPart(args, message) {
  const words = args.join(" ");
  const launcherTry = `${WINDOWS_LAUNCHER_TRY}${words}`;
  const byNameTry = `${WINDOWS_BY_NAME_TRY}${GUARD_COMMAND_WINDOWS} ${words}`;
  const stop = ` } else { [Console]::Error.WriteLine(${powershellQuote(message)}); exit 2`;
  return `${WINDOWS_LAUNCHER_PICK}${launcherTry}${byNameTry}${stop}${WINDOWS_PASS_EXIT}`;
}

// cmd.exe's part. It finds clotr-guard.cmd on PATH with %~$PATH: before running it, so a missing Guard
// never depends on the errorlevel cmd.exe sets for a command it can't find, 1 on a command line and 9009
// in a batch file. %~$PATH: looks on PATH only, never in the project folder. Only Guard's own exit goes
// through ||, and anything but 0 becomes 2, a block. Every way out is an explicit exit /b, since cmd /c's
// own exit code can't be trusted after an if that doesn't run.
const CMD_LAUNCHER = '"%APPDATA%\\clotr\\guard.cmd"';
const CMD_FIND_GUARD = `for %I in (${GUARD_COMMAND_WINDOWS}) do `;
const CMD_FOUND_GUARD = 'set "clotr_g=%~$PATH:I" & if defined clotr_g ';
const CMD_FOUND_PATH = '"%~$PATH:I"';
const CMD_BLOCK = "exit /b 2";
const CMD_ALLOW = " & exit /b 0";

function windowsCmdPart(args, message) {
  const words = args.join(" ");
  const runFound = `(${CMD_FOUND_PATH} ${words} || ${CMD_BLOCK})`;
  const stop = `(echo ${message} 1>&2 & ${CMD_BLOCK})`;
  const byName = `(${CMD_FIND_GUARD}(${CMD_FOUND_GUARD}${runFound} else ${stop}))`;
  const runLauncher = `(${CMD_LAUNCHER} ${words} || ${CMD_BLOCK})`;
  const launcherOrName = `if exist ${CMD_LAUNCHER} ${runLauncher} else ${byName}`;
  return `(if defined APPDATA (${launcherOrName}) else ${byName})${CMD_ALLOW}`;
}

// One line for every Windows project hook: Codex CLI's commandWindows, Windsurf's powershell, and Cursor's
// and Gemini CLI's command, which a Mac or Linux teammate runs in sh.
function windowsProjectCommand(tool, args, { drain = STOP_DRAIN } = {}) {
  const tail = missingGuardSteps(args, setUpOnWindows(tool, args), drain).join(";");
  const message =
    `Clotr couldn't check ${STOPPED_THING[args[0]]}, so it stopped it. This PC has no Clotr Guard for the ` +
    `hook to run. To fix it, install Clotr Guard and run clotr-guard setup ${tool} --project here.`;
  const powershell = windowsPowerShellPart(args, message);
  const cmd = windowsCmdPart(args, message);
  return `${WINDOWS_TAIL_START}${tail}${WINDOWS_TAIL_END}${powershell}${WINDOWS_CMD_START}${cmd}`;
}

// Builds before this one started the line with clotr-guard.cmd by name and had no PowerShell part. The
// reader still counts that line as Guard's, so setup replaces it and remove takes it away.
const BY_NAME_TAIL_START = ' \\";';
const BY_NAME_TAIL_END = ';#"';

function byNameWindowsCommand(tool, args, { drain = STOP_DRAIN } = {}) {
  const byName = [GUARD_COMMAND_WINDOWS, ...args].join(" ");
  const tail = missingGuardSteps(args, setUpOnWindows(tool, args), drain).join(";");
  return `${byName}${BY_NAME_TAIL_START}${tail}${BY_NAME_TAIL_END}`;
}

// What the sh part prints on a Mac or Linux PC without Guard.
function setUpOnWindows(tool, args) {
  return (
    `Clotr couldn't check ${STOPPED_THING[args[0]]}, so it stopped it. This project's hook was set up on Windows. ` +
    `To set it up again on this PC, install Clotr Guard and run clotr-guard setup ${tool} --project there.`
  );
}

// The hook command's action for a hook mode: "read", "shell" and "tool" as they are, "hook" for a prompt's.
function hookAction(mode) {
  if (mode === "read" || mode === "shell" || mode === "tool") return mode;
  return "hook";
}

// ---------- A hook's options ----------

// Every option a hook can carry after its severity, in the order the writer puts them on. The reader takes
// a hook as Guard's only when its options come from this list, in this order, and fit its tool and mode.
// So a new option goes here, and a second setup or a remove then finds the hooks that carry it.
const HOOK_FLAGS = [
  { flag: "--personal-details", chosen: "includePersonalDetails", fits: () => true },
  // Only Claude Code's read, shell and tool hooks can ask, so only they answer unattended.
  { flag: "--unattended", chosen: "unattended", fits: (tool, mode) => tool === "claude" && mode !== "prompt" },
];

// The words after Guard's script or command: the action, the tool, the severity, then the chosen options.
function hookArgs(tool, mode, minimum, chosen) {
  const flags = HOOK_FLAGS.filter((entry) => chosen[entry.chosen] && entry.fits(tool, mode));
  return [hookAction(mode), tool, "--min-severity", minSeverity(minimum), ...flags.map((entry) => entry.flag)];
}

function managedHook(
  tool,
  mode = "prompt",
  minimum = "medium",
  includePersonalDetails = false,
  unattended = false,
  portable = false,
) {
  return hookCommand(tool, mode, minimum, includePersonalDetails, { unattended, portable });
}

// ---------- The shell hook's process ----------

function isNpxCachePath(scriptPath = __dirname) {
  return path
    .resolve(scriptPath)
    .split(/[\\/]+/)
    .some((part) => part.toLowerCase() === "_npx");
}

module.exports = {
  shellQuote,
  nodeOnPath,
  nodeCommand,
  guardOnPath,
  powershellQuote,
  hookCommand,
  hookAction,
  HOOK_FLAGS,
  GUARD_COMMAND,
  GUARD_COMMAND_WINDOWS,
  WINDOWS_TAIL_START,
  WINDOWS_LAUNCHER_TRY,
  windowsProjectCommand,
  byNameWindowsCommand,
  BY_NAME_TAIL_START,
  bareProjectCommand,
  BARE_START,
  BARE_BY_NAME,
  BARE_STOP_START,
  STOP_DRAIN,
  OLDER_STOP_DRAINS,
  withFallback,
  ownHookLine,
  OWN_HOOK_START,
  OWN_HOOK_SCRIPT,
  OWN_HOOK_END,
  CRASH_LINE_START,
  crashStepLine,
  WINDOWS_CLEAR,
  ANTIGRAVITY_WINDOWS_START,
  CMD_OWN_MARKS,
  windowsShortName,
  antigravityWindowsLine,
  managedHook,
  isNpxCachePath,
};
