"use strict";
/* global require, module, process */

const fs = require("fs");
const path = require("path");
const { SEVERITIES, HOOK_TIMEOUT_SECONDS, GUARD_ROOT, GUARD_SCRIPT } = require("../limits-and-messages.js");
const { pathInside } = require("../safe-file-writes.js");
const {
  shellQuote,
  hookAction,
  HOOK_FLAGS,
  GUARD_COMMAND,
  GUARD_COMMAND_WINDOWS,
  WINDOWS_LAUNCHER_TRY,
  windowsProjectCommand,
  byNameWindowsCommand,
  BY_NAME_TAIL_START,
  bareProjectCommand,
  BARE_START,
  BARE_BY_NAME,
  BARE_STOP_START,
  withFallback,
  ownHookLine,
  OWN_HOOK_START,
  OWN_HOOK_SCRIPT,
  OWN_HOOK_END,
  CRASH_LINE_START,
  crashStepLine,
  WINDOWS_CLEAR,
  ANTIGRAVITY_WINDOWS_START,
  antigravityWindowsLine,
  STOP_DRAIN,
  OLDER_STOP_DRAINS,
} = require("./hook-command-writer.js");
const { CRASH_STEP, CRASH_STEP_NAME, wordsInsideCrashStep } = require("./hook-crash-step.js");

// ---------- Recognising a hook ----------

function parseHookCommand(source, { straightOnly = false } = {}) {
  if (typeof source !== "string" || source.length > 16 * 1024) return null;
  let index = 0;
  const words = [];
  function whitespace() {
    while (/\s/.test(source[index] || "")) index += 1;
  }
  whitespace();
  // Only the PowerShell form starts with `&`. In it, two of PowerShell's quote marks in a row stand for the
  // second. With straightOnly, only two straight marks do, the way Guard 0.1.3 wrote its hooks.
  const powershell = source[index] === "&";
  if (powershell) {
    index += 1;
    whitespace();
  }
  const curly = powershell && !straightOnly;
  const isQuote = (character) => character === "'" || (curly && character >= "\u2018" && character <= "\u201b");
  while (index < source.length) {
    let value = "";
    const quote = source[index];
    if (quote === "'" || quote === '"') {
      const quoted = readQuotedWord(source, index, isQuote);
      if (!quoted) return null;
      value = quoted.value;
      index = quoted.index;
    } else {
      while (index < source.length && !/\s/.test(source[index])) {
        if (/[;&|$`()<>\\]/.test(source[index])) return null;
        value += source[index++];
      }
    }
    if (!value) return null;
    words.push(value);
    if (index < source.length && !/\s/.test(source[index])) return null;
    whitespace();
  }
  return words;
}

// A quoted word of a hook command from its opening quote at `start`: its value and where reading goes on, or
// null when it isn't closed. In a single quote, two quote marks in a row are one, as PowerShell writes
// it, and so is `'\''`, as the POSIX form writes it.
function readQuotedWord(source, start, isQuote) {
  const quote = source[start];
  let index = start + 1;
  let value = "";
  while (index < source.length) {
    const character = source[index];
    if (quote === "'" && isQuote(character) && isQuote(source[index + 1])) {
      value += source[index + 1];
      index += 2;
    } else if (character === quote) {
      index += 1;
      if (quote === "'" && source.slice(index, index + 3) === "\\''") {
        value += "'";
        index += 3;
        while (index < source.length && source[index] !== "'") value += source[index++];
        if (source[index] !== "'") return null;
        index += 1;
      }
      return { value, index };
    } else value += source[index++];
  }
  return null;
}

// One word as shellQuote writes it: '...', with each ' inside written as '\''. The value and where reading
// goes on, or null.
function posixQuotedWord(source, start) {
  if (source[start] !== "'") return null;
  let value = "";
  let index = start + 1;
  for (;;) {
    const end = source.indexOf("'", index);
    if (end < 0) return null;
    value += source.slice(index, end);
    index = end + 1;
    if (!source.startsWith("\\''", index)) return { value, index };
    value += "'";
    index += 3;
  }
}

// The words of a hook with a fallback to the clotr-guard on PATH, when the source is exactly what Guard
// writes for them. Read step by step, with no regular expression that could backtrack on a long line.
function fallbackWords(source) {
  if (typeof source !== "string" || source.length > 16 * 1024) return null;
  let index = 0;
  function literal(text) {
    if (!source.startsWith(text, index)) return false;
    index += text.length;
    return true;
  }
  function word() {
    const read = posixQuotedWord(source, index);
    if (!read) return null;
    index = read.index;
    return read.value;
  }
  if (!literal("if [ -x ") || word() === null) return null;
  if (!literal(" ] && [ -f ") || word() === null) return null;
  if (!literal(" ]; then exec ")) return null;
  const words = [];
  do {
    const value = word();
    if (value === null) return null;
    words.push(value);
  } while (literal(" "));
  if (words.length < 2) return null;
  return withFallback(words) === source ? words : null;
}

// The words of the person's own hook on a Mac or Linux PC, when the source is exactly what ownHookLine
// writes for them.
function ownHookWords(source) {
  const words = quotedWordsAfter(OWN_HOOK_START + OWN_HOOK_SCRIPT + OWN_HOOK_END, source);
  return words && ownHookLine(words) === source ? words : null;
}

// Guard's words in Claude Code's own hook on a Mac or Linux PC, when the source is exactly what crashStepLine
// writes for them.
function crashLineWords(source) {
  const stepWords = quotedWordsAfter(CRASH_LINE_START, source);
  if (!stepWords) return null;
  const shWords = ["-c", CRASH_STEP, CRASH_STEP_NAME, ...stepWords];
  return crashStepLine(shWords) === source ? wordsInsideCrashStep(shWords) : null;
}

// The words after `start`, each as shellQuote writes it with one space between them, or null for any other line.
function quotedWordsAfter(start, source) {
  if (typeof source !== "string" || source.length > 16 * 1024 || !source.startsWith(start)) return null;
  let index = start.length;
  const words = [];
  for (;;) {
    const read = posixQuotedWord(source, index);
    if (!read) return null;
    words.push(read.value);
    index = read.index;
    if (source[index] !== " ") return words;
    index += 1;
  }
}

// The words of Antigravity's hook on Windows (node, Guard's script, then the options), when the source is exactly
// what antigravityWindowsLine writes for them. The paths come back in their long form, since the line names
// 8.3 short names where a folder has a space, and status compares them with this Node and Guard's.
function antigravityWindowsWords(source) {
  if (typeof source !== "string" || source.length > 16 * 1024 || !source.startsWith(ANTIGRAVITY_WINDOWS_START)) {
    return null;
  }
  const words = source.slice(ANTIGRAVITY_WINDOWS_START.length).split(" ");
  if (words.length < 6 || words.some((word) => word === "")) return null;
  // The words go back through the writer with no short names to look up: a word it would have changed or
  // refused isn't one it wrote.
  try {
    if (antigravityWindowsLine(words, (prefix) => prefix) !== source) return null;
  } catch {
    return null;
  }
  return words.map((word, index) => (index < 2 ? longPathOf(word) : word));
}

// A path in its long form, or as written for one that isn't there.
function longPathOf(word) {
  try {
    return fs.realpathSync.native(word);
  } catch {
    return word;
  }
}

// Whether `source` is a project line as setup writes it now, or with one of the older stops. Setup
// replaces an older one.
function writtenEitherWay(write, source) {
  return [STOP_DRAIN, ...OLDER_STOP_DRAINS].some((drain) => write(drain) === source);
}

// The words of a Windows project hook, when the source is exactly what windowsProjectCommand writes for
// them, or byNameWindowsCommand's older line.
function windowsProjectWords(source) {
  if (typeof source !== "string" || source.length > 16 * 1024) return null;
  const args = launcherArgs(source) || byNameArgs(source);
  if (!args || args.length < 4) return null;
  const tool = args[1];
  const writtenNow = writtenEitherWay((drain) => windowsProjectCommand(tool, args, { drain }), source);
  if (writtenNow || writtenEitherWay((drain) => byNameWindowsCommand(tool, args, { drain }), source)) {
    return [GUARD_COMMAND_WINDOWS, ...args];
  }
  return null;
}

// The words the launcher runs with, up to the closing brace.
function launcherArgs(source) {
  const start = source.indexOf(WINDOWS_LAUNCHER_TRY);
  if (start < 0) return null;
  const from = start + WINDOWS_LAUNCHER_TRY.length;
  const end = source.indexOf(" }", from);
  return end < 0 ? null : source.slice(from, end).split(" ");
}

// The words after clotr-guard.cmd in the older line.
function byNameArgs(source) {
  const tailStart = source.indexOf(BY_NAME_TAIL_START);
  if (tailStart < 0) return null;
  const words = source.slice(0, tailStart).split(" ");
  return words[0] === GUARD_COMMAND_WINDOWS ? words.slice(1) : null;
}

// The words of a Mac or Linux project hook, when the source is exactly what bareProjectCommand writes for
// them.
// Builds before this one wrote the same line without clearing NODE_OPTIONS, and that one counts too.
const UNCLEARED_BARE_START = "/bin/sh -c '";

function bareProjectWords(written) {
  if (typeof written !== "string" || written.length > 16 * 1024) return null;
  const source = withClearedStart(written);
  const start = BARE_START + BARE_BY_NAME;
  if (!source.startsWith(start)) return null;
  const stopStart = source.indexOf(BARE_STOP_START);
  if (stopStart < 0) return null;
  const words = source.slice(start.length, stopStart).split(" ");
  if (words[0] !== GUARD_COMMAND || words.length < 5) return null;
  const [, ...args] = words;
  return writtenEitherWay((drain) => bareProjectCommand(args[1], args, { drain }), source) ? words : null;
}

function withClearedStart(source) {
  if (source.startsWith(BARE_START) || !source.startsWith(UNCLEARED_BARE_START + BARE_BY_NAME)) return source;
  return BARE_START + source.slice(UNCLEARED_BARE_START.length);
}

// Whether `script` is a path Guard is installed at. A project file could name a Guard that the project ships, so one
// inside the folder `project` doesn't count. It's null for a hook in the person's own settings, where Guard sits
// under the home folder and setup may well run from there.
function isGuardScriptPath(script, project) {
  if (typeof script !== "string" || !path.isAbsolute(script)) return false;
  const resolved = path.resolve(script);
  if (resolved === GUARD_SCRIPT) return true;
  if (resolved === path.resolve(GUARD_ROOT, "../vscode/guard/bin/clotr-guard.js")) return true;
  if (pathInside(project, resolved)) return false;
  const parts = resolved
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .map((part) => part.toLowerCase());
  return parts.some(
    (part, index) =>
      (part === "node_modules" &&
        parts[index + 1] === "clotr-guard" &&
        parts[index + 2] === "bin" &&
        parts[index + 3] === "clotr-guard.js" &&
        index + 4 === parts.length) ||
      (part === "apps" &&
        parts[index + 1] === "vscode" &&
        parts[index + 2] === "guard" &&
        parts[index + 3] === "bin" &&
        parts[index + 4] === "clotr-guard.js" &&
        index + 5 === parts.length) ||
      (part.startsWith("clotr-app.clotr-") &&
        parts[index + 1] === "guard" &&
        parts[index + 2] === "bin" &&
        parts[index + 3] === "clotr-guard.js" &&
        index + 4 === parts.length),
  );
}

function isGuardCommand(word) {
  return word === GUARD_COMMAND || word === GUARD_COMMAND_WINDOWS;
}

// The words of a hook command, if they name node and Guard's script.
function guardWords(words, cwd, project = false) {
  // A project hook names Guard by its command alone. Its name fills both the node and the script place, so
  // callers read the options at the same index either way. In the person's own settings that form is theirs.
  // Setup on Windows names npm's clotr-guard.cmd launcher instead.
  // It holds the command, the action, the tool, the severity's two words and up to every option.
  const byCommand = words && words.length >= 5 && words.length <= 5 + HOOK_FLAGS.length;
  if (project && byCommand && isGuardCommand(words[0])) return [words[0], ...words];
  // 0.1.0 named a bare `node` when one was on PATH; that hook is still Clotr's to replace or remove.
  if (!words || words.length < 6 || (words[0] !== "node" && !path.isAbsolute(words[0]))) return null;
  if (!/^node(?:\.exe)?$/i.test(path.basename(words[0]))) return null;
  if (isGuardScriptPath(words[1], project ? cwd : null)) return words;
  return project && isMovedGuardScript(words[0], words[1], cwd) ? words : null;
}

// A project file may hold hooks that a Guard in another folder wrote: a moved copy, a clone, or a
// teammate's install. They name a bin/clotr-guard.js outside the project.
// Only a hook whose node or script isn't on this PC counts, since it can't run here. A person's own hook
// to a copy they keep still runs, so it stays theirs, and so does any hook in their own settings.
// A node inside the project counts too, so a kept hook never runs a file the project ships.
function isMovedGuardScript(node, script, cwd) {
  if (typeof script !== "string" || !path.isAbsolute(script)) return false;
  const resolved = path.resolve(script);
  if (pathInside(cwd, resolved)) return false;
  const folder = path.basename(path.dirname(resolved));
  if (path.basename(resolved) !== "clotr-guard.js" || folder !== "bin") return false;
  if (nodeInsideProject(node, cwd)) return true;
  return !fs.existsSync(node) || !fs.existsSync(resolved);
}

// Compared by real paths too, so a link or /proc/self/cwd can't hide the project.
function nodeInsideProject(node, cwd) {
  if (typeof node !== "string") return false;
  if (pathInside(cwd, path.resolve(node))) return true;
  try {
    return pathInside(fs.realpathSync(cwd), fs.realpathSync(node));
  } catch {
    return false;
  }
}

// Guard 0.1.3 doubled only the straight mark in its PowerShell form, so its hook for a folder like a’'b or
// a’’b reads differently now. Read that form the way 0.1.3 did, and take it only if 0.1.3 wrote exactly it,
// and wrote exactly the hook's other command too when it has one.
function guardWords013(sources, cwd, project) {
  const commands = sources.filter((source) => typeof source === "string");
  if (!commands.some((source) => /[\u2018-\u201b]/.test(source))) return null;
  for (const source of commands) {
    const words = parseHookCommand(source, { straightOnly: true });
    if (!words || source !== `& ${words.map((word) => `'${word.replace(/'/g, "''")}'`).join(" ")}`) continue;
    const posix = words.map(shellQuote).join(" ");
    return commands.every((other) => other === source || other === posix) ? guardWords(words, cwd, project) : null;
  }
  return null;
}

// Guard's words (Node first) in a Claude Code hook with args: node.exe's own, as setup writes them on Windows, or
// 0.1.5's and 0.1.6's, inside the crash step or after cmd.exe's NODE_OPTIONS clear.
function claudeHookWords(command, args) {
  if (command === "/bin/sh") return wordsInsideCrashStep(args);
  const clear = WINDOWS_CLEAR.length;
  const cleared = args.length > clear && WINDOWS_CLEAR.every((word, index) => args[index] === word);
  if (!cleared) return [command, ...args];
  if (!/^[A-Za-z]:\\.*\\System32\\cmd\.exe$/i.test(command)) return null;
  return args.slice(clear);
}

function hookCommandWords(entry, cwd, tool, project = false) {
  const keys = Object.keys(entry || {}).sort();
  let words = null;
  let sources = [];
  if (
    tool === "claude" &&
    entry?.type === "command" &&
    typeof entry.command === "string" &&
    Array.isArray(entry.args) &&
    keys.join(",") === ["args", "command", "timeout", "type"].sort().join(",") &&
    entry.timeout === HOOK_TIMEOUT_SECONDS
  ) {
    words = claudeHookWords(entry.command, entry.args);
  } else {
    // Guard 0.1.0 wrote every hook, Claude Code's too, as one command string: `"node" "<script>" hook <tool>
    // ...`.
    const shapes =
      {
        claude: [["command", "timeout", "type"]],
        cursor: [["command"]],
        gemini: [["command", "timeout", "type"]],
        windsurf: [
          ["command", "show_output"],
          ["command", "powershell", "show_output"],
        ],
        antigravity: [["command", "timeout", "type"]],
        codex: [
          ["command", "timeout", "type"],
          ["command", "commandWindows", "timeout", "type"],
        ],
      }[tool] || [];
    if (!shapes.some((shape) => keys.join(",") === [...shape].sort().join(","))) return null;
    if (tool === "gemini" && (entry.type !== "command" || entry.timeout !== HOOK_TIMEOUT_SECONDS * 1000)) return null;
    if (
      (tool === "codex" || tool === "claude" || tool === "antigravity") &&
      (entry.type !== "command" || entry.timeout !== HOOK_TIMEOUT_SECONDS)
    ) {
      return null;
    }
    if (tool === "windsurf" && entry.show_output !== true) return null;
    const commandKeys =
      process.platform === "win32"
        ? ["powershell", "commandWindows", "command"]
        : ["command", "powershell", "commandWindows"];
    sources = commandKeys.map((key) => entry?.[key]);
    for (const source of sources) {
      // bareProjectWords goes first, since its line also reads as plain words: sh, -c and one quoted word.
      words =
        bareProjectWords(source) ||
        crashLineWords(source) ||
        ownHookWords(source) ||
        antigravityWindowsWords(source) ||
        parseHookCommand(source) ||
        fallbackWords(source) ||
        windowsProjectWords(source);
      if (words) break;
    }
  }
  return guardWords(words, cwd, project) || guardWords013(sources, cwd, project);
}

// Match only the command Clotr wrote, with no wrapper or trailing user command that remove might erase.
function hasManagedHook(entry, tool, mode = "prompt", cwd = process.cwd(), project = false) {
  const words = hookCommandWords(entry, cwd, tool, project);
  if (!words || (tool !== "cursor" && tool !== "windsurf" && entry?.type !== "command")) return false;
  const [action, hookTool, severityFlag, severity, ...flags] = words.slice(2);
  if (action !== hookAction(mode) || hookTool !== tool) return false;
  if (severityFlag !== "--min-severity" || !SEVERITIES.includes(severity)) return false;
  return writtenFlags(flags, tool, mode);
}

// Whether `flags` are options the writer puts on this tool's hook for this mode, in the writer's order and
// each at most once. Guard 0.1.4 wrote --personal-details alone, so its hooks still count.
function writtenFlags(flags, tool, mode) {
  let next = 0;
  for (const flag of flags) {
    const place = HOOK_FLAGS.findIndex((entry) => entry.flag === flag);
    if (place < next || !HOOK_FLAGS[place].fits(tool, mode)) return false;
    next = place + 1;
  }
  return true;
}

// The options a hook Guard wrote carries, by the name the writer takes them under.
function hookFlagsChosen(words) {
  const flags = new Set(words.slice(6));
  return Object.fromEntries(HOOK_FLAGS.map((entry) => [entry.chosen, flags.has(entry.flag)]));
}

module.exports = {
  parseHookCommand,
  fallbackWords,
  ownHookWords,
  isGuardScriptPath,
  isMovedGuardScript,
  hookCommandWords,
  hasManagedHook,
  hookFlagsChosen,
};
