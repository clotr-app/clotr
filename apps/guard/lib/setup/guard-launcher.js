"use strict";
/* global require, module */

const fs = require("fs");
const path = require("path");
const { atomicWriteFile } = require("../safe-file-writes.js");
const { shellQuote, STOP_DRAIN } = require("./hook-command-writer.js");

// ---------- The launcher in the person's own folder ----------

// A project hook runs clotr-guard by name, but an editor started from the Dock or a desktop menu, or a
// Node switch with nvm, can leave Guard and node off the hook's PATH. So setup on a Mac or Linux PC writes
// a small sh script at this fixed place, naming the node and Guard script it ran with, and the project
// line runs it when Guard isn't on PATH. The place has no space and needs no variable, so the line can
// name it as ~/.config/clotr/guard.
const LAUNCHER_FOLDER = [".config", "clotr"];
const LAUNCHER_NAME = "guard";

function launcherPath(home) {
  return path.join(home, ...LAUNCHER_FOLDER, LAUNCHER_NAME);
}

// The launcher's text. Once an nvm or Homebrew change removes that node or Guard, it stops the action
// with exit 2 and says how to set Guard up again. $2 is the tool's name in the hook's own words.
// Like the project line's stop, it reads the tool's input first, so the tool's write never fails.
function launcherText(node, script) {
  const quotedNode = shellQuote(node);
  const quotedScript = shellQuote(script);
  const stop =
    "Clotr couldn't check this, so it stopped it. The Guard set up on this PC is gone, maybe with an old " +
    "Node version. To fix it, install Clotr Guard and run clotr-guard setup $2 --project here.";
  return [
    "#!/bin/sh",
    "# Written by clotr-guard setup. Runs the Guard this PC set up, with the node it was installed with.",
    `if [ -x ${quotedNode} ] && [ -f ${quotedScript} ]; then exec ${quotedNode} ${quotedScript} "$@"; fi`,
    STOP_DRAIN,
    `echo "${stop}" >&2`,
    "exit 2",
    "",
  ].join("\n");
}

// ---------- Writing it ----------

// Every project hook on this PC runs the launcher, so setup won't write through a link someone else put
// there: a symlinked ~/.config/clotr or launcher is refused. Returns the launcher's path.
function writeLauncher(home, node, script) {
  const folder = path.join(home, ...LAUNCHER_FOLDER);
  const file = launcherPath(home);
  refuseLink(folder);
  refuseLink(file);
  makeFolder(path.join(home, LAUNCHER_FOLDER[0]));
  makeFolder(folder);
  refuseLink(folder);
  atomicWriteFile(file, launcherText(node, script), { mode: 0o700 });
  return file;
}

// One folder at a time: Node's recursive mkdir never returns for a home under /proc.
function makeFolder(folder) {
  try {
    fs.mkdirSync(folder, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

function refuseLink(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (stat.isSymbolicLink()) throw new Error("launcher-symbolic-link");
}

// ---------- The launcher on Windows ----------

// A Windows project hook runs this batch file first, found through APPDATA, so a clotr-guard.cmd that a
// project ships can't stand in for Guard. It names the node.exe and Guard script setup ran with, each in
// double quotes, so a profile path with spaces works. Windows paths can't hold a double quote.
const WINDOWS_LAUNCHER_FOLDER = "clotr";
const WINDOWS_LAUNCHER_NAME = "guard.cmd";
// The first line after @echo off, which marks the file as Guard's, so remove only takes away its own.
const WINDOWS_LAUNCHER_MARK = "rem Written by clotr-guard setup.";

function windowsLauncherPath(appData) {
  return path.join(appData, WINDOWS_LAUNCHER_FOLDER, WINDOWS_LAUNCHER_NAME);
}

// A batch file reads % as the start of a variable, so a path keeps it as %%.
function batchText(value) {
  return value.replace(/%/g, "%%");
}

function batchQuote(value) {
  return `"${batchText(value)}"`;
}

// ---------- Paths outside ASCII ----------

// cmd.exe reads a batch file in the console's code page, never as UTF-8, so a path with a letter outside
// ASCII (a user folder like José or Müller) would miss. A path under one of these folders is written
// through its variable, which cmd.exe expands from the environment as it is. Program Files is left out,
// since its own name is ASCII and a 32-bit editor sees a different one.
const WINDOWS_FOLDER_VARIABLES = [
  "APPDATA",
  "LOCALAPPDATA",
  "USERPROFILE",
  "NVM_HOME",
  "NVM_SYMLINK",
  "VOLTA_HOME",
  "FNM_DIR",
];
const ASCII_ONLY = /^[\x20-\x7e]*$/;

// How the launcher names one path: as it is, through a folder variable, or as it is with the launcher
// switched to UTF-8 for the rest of its lines.
function launcherPathWords(file, env) {
  if (ASCII_ONLY.test(file)) return { words: batchQuote(file) };
  const folder = nearestFolderVariable(file, env);
  if (!folder) return { words: batchQuote(file), needsUtf8: true };
  return { words: `"%${folder.name}%${batchText(folder.rest)}"`, variable: folder.name };
}

// The longest folder variable whose folder holds the file and leaves an ASCII rest.
function nearestFolderVariable(file, env) {
  let best = null;
  for (const name of WINDOWS_FOLDER_VARIABLES) {
    const folder = (env[name] || "").replace(/\\+$/, "");
    if (!/^[A-Za-z]:\\/.test(folder)) continue;
    if (!file.toLowerCase().startsWith(`${folder.toLowerCase()}\\`)) continue;
    const rest = file.slice(folder.length);
    if (!ASCII_ONLY.test(rest)) continue;
    if (!best || folder.length > best.length) best = { name, rest, length: folder.length };
  }
  return best;
}

// ---------- The launcher's text ----------

// A path still outside ASCII switches the console to UTF-8 (65001) for the lines after it, so cmd.exe
// reads them right. The console may be the editor's own, so the page it had is saved first and put back
// on every way out. chcp's line ends in the number, with a dot after it in some languages, so %%~nb
// keeps the last word without the dot.
const SAVE_CODE_PAGE = 'for /f "tokens=*" %%a in (\'chcp\') do for %%b in (%%a) do set "clotr_page=%%~nb"';
const TO_UTF8 = "chcp 65001 >nul 2>nul";
const RESTORE_CODE_PAGE = "if defined clotr_page chcp %clotr_page% >nul 2>nul";

// Where that node or Guard is gone, as after an fnm or Volta upgrade, the clotr-guard.cmd that npm put on
// PATH runs instead, found by %~$PATH: on PATH only. npm's file runs node by name, which cmd.exe would look
// for in the project folder first, so NoDefaultCurrentDirectoryInExePath turns that off. It's started
// without call, so its exit is the hook's. With neither, it prints how to set Guard up again and exits 2.
// %2 is the tool's name in the hook's words. NODE_OPTIONS is cleared, so a preload can't spoil the answer.
function windowsLauncherText(node, script, env = {}) {
  const stop =
    "Clotr couldn't check this, so it stopped it. The Guard set up on this PC is gone, maybe with an old " +
    "Node version. To fix it, install Clotr Guard and run clotr-guard setup %2 --project here.";
  const paths = [launcherPathWords(node, env), launcherPathWords(script, env)];
  const toUtf8 = paths.some((written) => written.needsUtf8) ? [SAVE_CODE_PAGE, TO_UTF8] : [];
  const variables = [...new Set(paths.map((written) => written.variable).filter(Boolean))];
  const [quotedNode, quotedScript] = paths.map((written) => written.words);
  const lines = [
    "@echo off",
    `${WINDOWS_LAUNCHER_MARK} Runs the Guard this PC set up, with the node it was installed with.`,
    "setlocal",
    "set NODE_OPTIONS=",
    "set NoDefaultCurrentDirectoryInExePath=1",
    "set clotr_page=",
    "set clotr_guard=",
    "set clotr_exit=2",
    ...toUtf8,
    ...variables.map((name) => `if not defined ${name} goto by_name`),
    `if not exist ${quotedNode} goto by_name`,
    `if not exist ${quotedScript} goto by_name`,
    `${quotedNode} ${quotedScript} %*`,
    "set clotr_exit=%errorlevel%",
    "goto done",
    ":by_name",
    'for %%g in (clotr-guard.cmd) do set "clotr_guard=%%~$PATH:g"',
    "if not defined clotr_guard goto gone",
    RESTORE_CODE_PAGE,
    '"%clotr_guard%" %*',
    ":gone",
    `>&2 echo ${stop}`,
    ":done",
    RESTORE_CODE_PAGE,
    "exit /b %clotr_exit%",
    "",
  ];
  return lines.join("\r\n");
}

function writeWindowsLauncher(appData, node, script, env = {}) {
  const folder = path.join(appData, WINDOWS_LAUNCHER_FOLDER);
  const file = windowsLauncherPath(appData);
  refuseLink(folder);
  refuseLink(file);
  makeFolder(folder);
  refuseLink(folder);
  atomicWriteFile(file, windowsLauncherText(node, script, env));
  return file;
}

// Takes the launcher away when it is still the one setup wrote. Returns its path when it did.
function removeWindowsLauncher(appData) {
  const file = windowsLauncherPath(appData);
  try {
    refuseLink(file);
    const text = fs.readFileSync(file, "utf8");
    if (!text.split("\r\n")[1]?.startsWith(WINDOWS_LAUNCHER_MARK)) return null;
    fs.unlinkSync(file);
  } catch {
    return null;
  }
  try {
    fs.rmdirSync(path.dirname(file));
  } catch {
    // A folder holding something else stays.
  }
  return file;
}

module.exports = {
  launcherPath,
  launcherText,
  writeLauncher,
  windowsLauncherPath,
  windowsLauncherText,
  writeWindowsLauncher,
  removeWindowsLauncher,
};
