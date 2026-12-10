"use strict";
/* global require, module, process */

const fs = require("fs");
const path = require("path");
const { READ_TOOLS, GUARD_SCRIPT, hasOwn, cloneJson } = require("../limits-and-messages.js");
const {
  removeFile,
  atomicWriteFile,
  readConfigFile,
  assertNoSymlinkComponents,
  pathInside,
} = require("../safe-file-writes.js");
const { minSeverity } = require("../text-checks/check-text.js");
const { userHome, toolSettingsPath } = require("./assistant-settings-paths.js");
const { managedHook, guardOnPath, nodeCommand } = require("./hook-command-writer.js");
const { hasManagedHook } = require("./hook-command-reader.js");
const { readConfigIfThere } = require("./git-hook-setup.js");
const { updateClineHooks } = require("./cline-hooks.js");
const {
  launcherPath,
  writeLauncher,
  windowsLauncherPath,
  writeWindowsLauncher,
  removeWindowsLauncher,
} = require("./guard-launcher.js");
const { managedHooks } = require("./installed-hooks.js");
const { ADDON_FILE_READS } = require("../hooks/file-read-tools.js");

// ---------- Settings ----------

// Each assistant's hook event for a prompt, and for a read, a shell command or a tool call.
const PROMPT_EVENTS = {
  claude: "UserPromptSubmit",
  cursor: "beforeSubmitPrompt",
  gemini: "BeforeAgent",
  codex: "UserPromptSubmit",
  windsurf: "pre_user_prompt",
};

const READ_EVENTS = { claude: "PreToolUse", cursor: "beforeReadFile", gemini: "BeforeTool", windsurf: "pre_read_code" };

function hookEventOf(tool, mode) {
  if (mode !== "read" && mode !== "shell" && mode !== "tool") return PROMPT_EVENTS[tool];
  return {
    claude: "PreToolUse",
    cursor: cursorToolEvent(mode),
    gemini: "BeforeTool",
    codex: "PreToolUse",
    windsurf: "pre_read_code",
  }[tool];
}

function cursorToolEvent(mode) {
  if (mode === "tool") return "beforeMCPExecution";
  return mode === "shell" ? "beforeShellExecution" : "beforeReadFile";
}

// ---------- Hook matchers ----------

// Gemini CLI's own read tools, which its read hook always took.
const GEMINI_OWN_READS = ["read_file", "read_many_files", "search_file_content", "grep_search"];

// A word in any letter case, for Gemini's matcher: it's a plain regular expression, without flags, and the
// read check takes an add-on tool's name in any case.
function anyCase(word) {
  return word.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
}

// Gemini CLI names an add-on server's tool `mcp_<server>_<tool>`, or `<server>__<tool>`. The matcher takes
// the same add-on reads the read check does (FILE_READ_TABLE), so they reach it. A name that's only
// `mcp__<tool>` has no server, and the check's table takes it as `<server>__<tool>`; it stays out, as before.
function geminiReadMatcher() {
  const addOnReads = [...ADDON_FILE_READS.keys()].map(anyCase).join("|");
  const prefix = anyCase("mcp_");
  const addOnNames = `(?:${prefix}.+_|(?!${prefix}_).+__)(?:${addOnReads})`;
  return `^(?:${GEMINI_OWN_READS.join("|")}|${addOnNames})$`;
}

// The matcher a hook group of Clotr's gets, or undefined for none.
function hookMatcher(tool, mode) {
  if (mode === "shell") return "^(?:Bash|PowerShell)$";
  if (mode === "read") {
    return {
      claude: "^(?:Read|Grep)$",
      gemini: geminiReadMatcher(),
      codex: ".*[Rr]ead.*",
    }[tool];
  }
  return mode === "tool" ? "^mcp__" : undefined;
}

function mergeHookMode(
  settings,
  tool,
  mode,
  minimum = "medium",
  remove = false,
  includePersonalDetails = false,
  cwd = process.cwd(),
  unattended = false,
  portable = false,
  bareLine = portable,
) {
  const out = cloneJson(settings);
  out.hooks = out.hooks || {};
  const event = hookEventOf(tool, mode);
  if (!event) return out;
  if (tool === "cursor" || tool === "windsurf") {
    const hooks = Array.isArray(out.hooks[event]) ? out.hooks[event] : [];
    const kept = hooks.filter((hook) => !hasManagedHook(hook, tool, mode, cwd, portable));
    if (!remove) kept.push(managedHook(tool, mode, minimum, includePersonalDetails, false, bareLine));
    if (kept.length) out.hooks[event] = kept;
    else delete out.hooks[event];
  } else {
    const groups = Array.isArray(out.hooks[event]) ? out.hooks[event] : [];
    const kept = groups.map((group) => {
      const handlers = Array.isArray(group.hooks)
        ? group.hooks.filter((hook) => !hasManagedHook(hook, tool, mode, cwd, portable))
        : [];
      return { ...group, hooks: handlers };
    });
    if (!remove && (tool === "claude" || tool === "gemini" || tool === "codex" || tool === "windsurf")) {
      const matcher = hookMatcher(tool, mode);
      kept.push({
        ...(matcher ? { matcher } : {}),
        hooks: [managedHook(tool, mode, minimum, includePersonalDetails, unattended, bareLine)],
      });
    }
    const nonempty = kept.filter((group) => group.hooks.length);
    if (nonempty.length) out.hooks[event] = nonempty;
    else delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

function mergeHook(
  settings,
  tool,
  remove = false,
  minimum = "medium",
  includePersonalDetails = false,
  cwd = process.cwd(),
  unattended = false,
  portable = false,
  bareLine = portable,
) {
  // Cursor reads hooks.json only when it carries a version field, so a file Guard starts gets one.
  const needsVersion = tool === "cursor" && !remove && !hasOwn(settings, "version");
  const base = needsVersion ? { version: 1, ...settings } : settings;
  let next = mergeHookMode(
    base,
    tool,
    "prompt",
    minimum,
    remove,
    includePersonalDetails,
    cwd,
    unattended,
    portable,
    bareLine,
  );
  // No real Codex read event has confirmed this matcher.
  if (READ_TOOLS.has(tool) && tool !== "codex") {
    next = mergeHookMode(
      next,
      tool,
      "read",
      minimum,
      remove,
      includePersonalDetails,
      cwd,
      unattended,
      portable,
      bareLine,
    );
  }
  if (tool === "claude") {
    next = mergeHookMode(
      next,
      tool,
      "shell",
      minimum,
      remove,
      includePersonalDetails,
      cwd,
      unattended,
      portable,
      bareLine,
    );
  }
  if (tool === "claude" || tool === "cursor") {
    next = mergeHookMode(
      next,
      tool,
      "tool",
      minimum,
      remove,
      includePersonalDetails,
      cwd,
      unattended,
      portable,
      bareLine,
    );
    if (tool === "cursor") {
      next = mergeHookMode(
        next,
        tool,
        "shell",
        minimum,
        remove,
        includePersonalDetails,
        cwd,
        unattended,
        portable,
        bareLine,
      );
    }
  }
  return next;
}

function validateSettingsShape(settings, tool) {
  if (settings.hooks === undefined) return;
  if (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks)) {
    throw new Error("invalid-settings");
  }
  const events = new Set(
    [
      PROMPT_EVENTS[tool],
      ...(READ_TOOLS.has(tool) && tool !== "codex" ? [READ_EVENTS[tool]] : []),
      ...(tool === "claude" ? ["PreToolUse"] : []),
      ...(tool === "cursor" ? ["beforeShellExecution", "beforeMCPExecution"] : []),
    ].filter(Boolean),
  );
  const flat = tool === "cursor" || tool === "windsurf";
  for (const event of events) {
    if (!hasOwn(settings.hooks, event)) continue;
    const hooks = settings.hooks[event];
    if (!Array.isArray(hooks)) throw new Error("invalid-settings");
    if (flat) {
      if (hooks.some((hook) => !hook || typeof hook !== "object" || Array.isArray(hook))) {
        throw new Error("invalid-settings");
      }
    } else if (!hooks.every(isHookGroup)) {
      throw new Error("invalid-settings");
    }
  }
}

// A hook group as Claude, Gemini and Codex write one: an object with a `hooks` list.
function isHookGroup(group) {
  return Boolean(group) && typeof group === "object" && !Array.isArray(group) && Array.isArray(group.hooks);
}

function isJsonc(raw) {
  let plain = "";
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index];
    if (quoted) {
      plain += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      plain += char;
    } else if (char === "/" && (raw[index + 1] === "/" || raw[index + 1] === "*")) {
      const block = raw[index + 1] === "*";
      index += 1;
      while (
        index + 1 < raw.length &&
        (block ? !(raw[index] === "*" && raw[index + 1] === "/") : raw[index] !== "\n")
      ) {
        if (raw[index] === "\n" || raw[index] === "\r") plain += raw[index];
        else plain += " ";
        index += 1;
      }
      if (block && index + 1 < raw.length) index += 1;
      else if (block) return false;
      plain += " ";
    } else plain += char;
  }

  let withoutTrailingCommas = "";
  quoted = false;
  escaped = false;
  for (let i = 0; i < plain.length; i++) {
    const char = plain[i];
    if (quoted) {
      withoutTrailingCommas += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
      withoutTrailingCommas += char;
    } else if (char === ",") {
      let next = i + 1;
      while (/\s/.test(plain[next] || "")) next += 1;
      withoutTrailingCommas += plain[next] === "]" || plain[next] === "}" ? " " : char;
    } else withoutTrailingCommas += char;
  }
  try {
    JSON.parse(withoutTrailingCommas);
    return true;
  } catch {
    return false;
  }
}

// The indent a settings file was written with: its own, none for one written on one line, else two spaces.
function settingsIndent(raw) {
  const indented = /^([ \t]+)"/m.exec(raw);
  if (indented) return indented[1];
  return raw.trim().length > 2 && !raw.trim().includes("\n") ? 0 : 2;
}

function updateSettings(
  tool,
  {
    project = false,
    dryRun = false,
    remove = false,
    cwd,
    home = userHome(),
    minimum = "medium",
    includePersonalDetails = false,
    unattended = false,
    platform = process.platform,
    windsurfJetBrains = false,
    env = process.env,
    mcp = null,
  } = {},
) {
  // A project hook runs Guard by its command name only when this PC can find that command. Otherwise it
  // names this PC's node and Guard, as the person's own hooks do, and works on this PC only.
  const bareLine = project && guardOnPath(env, platform, cwd || process.cwd());
  if (tool === "cline") {
    const options = { project, cwd, home, dryRun, remove, minimum, includePersonalDetails, platform, bareLine };
    return { ...updateClineHooks(options), thisPcOnly: project && !remove && !bareLine };
  }
  const file = toolSettingsPath(tool, { project, cwd, home, windsurfJetBrains });
  const root = path.resolve(project ? cwd : home);
  assertNoSymlinkComponents(root, file);
  const read = readSettingsFile(file);
  const { settings } = read;
  try {
    validateSettingsShape(settings, tool);
  } catch (error) {
    error.code = "settings-hooks-shape";
    error.file = file;
    throw error;
  }
  const settingsCwd = cwd || process.cwd();
  // A project file goes to every PC that clones the project, so where clotr-guard is on PATH its hooks name
  // no path from this one.
  const withHooks = mergeHook(
    settings,
    tool,
    remove,
    minimum,
    includePersonalDetails,
    settingsCwd,
    unattended,
    project,
    bareLine,
  );
  // Gemini CLI keeps its MCP servers in this file too, so `--mcp` changes them in the same write.
  const next = mcp ? withMcp(mcp, withHooks, remove, file) : withHooks;
  const changed = JSON.stringify(settings) !== JSON.stringify(next);
  const backup = `${file}.clotr-guard.bak`;
  assertNoSymlinkComponents(root, backup);
  const previousBackup = readConfigIfThere(backup);
  // In a project file, hooks a Guard in another folder wrote count too, so they don't go into a backup.
  const withoutHooks = mergeHook(settings, tool, true, minimum, includePersonalDetails, settingsCwd, false, project);
  const withoutGuard = mcp ? withMcp(mcp, withoutHooks, true, file) : withoutHooks;
  // Empty hooks are the person's, so Guard counts as there only when taking it out changes more.
  const guardAlreadyPresent =
    JSON.stringify(withoutEmptyHooks(withoutGuard)) !== JSON.stringify(withoutEmptyHooks(settings));
  // A remove on a changed file leaves the backup, so a later setup finds it with no Guard hooks in the file.
  // That backup can be the person's only copy of their original file, so setup keeps it as it is and makes no
  // new one.
  const keptBackup = !remove && changed && Boolean(previousBackup) && !guardAlreadyPresent ? backup : null;
  if (!dryRun && changed) {
    writeSettingsFile({ tool, file, root, backup, next, read, remove, previousBackup, guardAlreadyPresent });
  }
  const result = settingsResult(tool, { file, changed, next, dryRun, remove, keptBackup, minimum, project });
  // Claude Code's project hook on Windows names this PC's node and Guard, so it works on this PC only.
  const namesThisPc = !bareLine || (tool === "claude" && platform === "win32");
  const launcherOptions = { tool, project, bareLine, platform, remove, dryRun, home, env, cwd: settingsCwd };
  const launcher = projectLauncher(launcherOptions);
  return { ...result, thisPcOnly: project && !remove && namesThisPc, ...launcher };
}

// The settings with Guard's MCP entry added or taken out by `mcp.merge`. A bad `mcpServers` names this file.
function withMcp(mcp, settings, remove, file) {
  try {
    return mcp.merge(settings, remove);
  } catch (error) {
    error.file = file;
    throw error;
  }
}

// ---------- The launcher a Mac or Linux project hook falls back on ----------

// A Mac or Linux project hook runs clotr-guard by name, and the launcher in the person's own folder where
// clotr-guard or node isn't on the hook's PATH. Setup writes it each time, so it names the node and Guard
// this setup ran with. Where it can't be written, the project hook stays as it is and setup says so.
// Cline's project hook is a file of its own and doesn't run it. Every project on this PC runs the launcher,
// so it never names a node or Guard inside this project, which a repository could change.
function projectLauncher(options) {
  const { tool, project, bareLine, platform, remove, dryRun, home, env, cwd, script = GUARD_SCRIPT } = options;
  if (!project || dryRun || tool === "cline") return {};
  if (platform === "win32") return windowsProjectLauncher({ tool, bareLine, remove, env, cwd, script });
  if (!bareLine || remove) return {};
  const file = launcherPath(home);
  const node = nodeCommand({ env, platform, cwd });
  const projectFolder = realPathOrSame(cwd);
  if (!node || pathInside(projectFolder, node) || pathInside(projectFolder, script)) {
    return { launcherNotWritten: file };
  }
  // A home that isn't absolute, or one inside the project, would put the launcher in a committed folder.
  if (!path.isAbsolute(home) || pathInside(projectFolder, file)) return { launcherNotWritten: file };
  try {
    return { launcher: writeLauncher(home, node, script) };
  } catch {
    return { launcherNotWritten: file };
  }
}

// ---------- The launcher a Windows project hook runs first ----------

// Codex CLI, Windsurf, Cursor and Gemini CLI project hooks on Windows run %APPDATA%\clotr\guard.cmd when
// it's there. Claude Code's project hook on Windows names this PC's node and Guard itself.
const WINDOWS_LAUNCHER_TOOLS = ["codex", "windsurf", "cursor", "gemini"];

// Setup writes it with the node.exe and Guard it ran with. Remove takes it away once this project has no
// Guard hook left for those tools.
function windowsProjectLauncher({ tool, bareLine, remove, env, cwd, script }) {
  if (!WINDOWS_LAUNCHER_TOOLS.includes(tool)) return {};
  const appData = env.APPDATA;
  if (remove) return appData && path.isAbsolute(appData) ? removedWindowsLauncher(appData, cwd) : {};
  if (!bareLine) return {};
  const notWritten = { windowsLauncherNotWritten: "%APPDATA%\\clotr\\guard.cmd" };
  // An APPDATA that isn't absolute would put the launcher inside the project.
  if (!appData || !path.isAbsolute(appData)) return notWritten;
  const file = windowsLauncherPath(appData);
  const node = nodeCommand({ env, platform: "win32", cwd });
  const projectFolder = realPathOrSame(cwd);
  if (
    !node ||
    pathInside(projectFolder, node) ||
    pathInside(projectFolder, script) ||
    pathInside(projectFolder, file)
  ) {
    return notWritten;
  }
  try {
    return { windowsLauncher: writeWindowsLauncher(appData, node, script, env) };
  } catch {
    return notWritten;
  }
}

function removedWindowsLauncher(appData, cwd) {
  const stillNamed = WINDOWS_LAUNCHER_TOOLS.some((tool) => managedHooks(tool, { project: true, cwd }).length);
  if (stillNamed) return {};
  const removed = removeWindowsLauncher(appData);
  return removed ? { launcherRemoved: removed } : {};
}

// What updateSettings did, for the command line and the editors.
function settingsResult(tool, { file, changed, next, dryRun, remove, keptBackup, minimum, project }) {
  const event = {
    claude: "UserPromptSubmit",
    cursor: "beforeSubmitPrompt",
    gemini: "BeforeAgent",
    codex: "UserPromptSubmit",
    windsurf: "pre_user_prompt",
  }[tool];
  return {
    file,
    changed,
    settings: next,
    dryRun,
    remove,
    event,
    keptBackup,
    project,
    minimum: minSeverity(minimum),
    ...(tool === "gemini"
      ? {
          notice:
            "Gemini CLI loads .env files by default. Turn this off with advanced.ignoreLocalEnv in settings.json.",
        }
      : {}),
  };
}

// A settings file's settings, with the indentation, final newline, mode and text it came with; an empty
// object for a file that isn't there. An empty file, one that isn't plain JSON, or one that isn't a JSON object
// throws.
function readSettingsFile(file, maxBytes = undefined) {
  const read = { settings: {}, indent: 2, finalNewline: true, fileMode: 0o600, originalContent: null };
  try {
    const existingFile = readConfigFile(file, maxBytes);
    read.originalContent = existingFile.content;
    read.fileMode = existingFile.stat.mode & 0o777;
    const raw = existingFile.content;
    if (raw.trim() === "") {
      const error = new Error("settings-empty");
      error.code = "settings-empty";
      error.file = file;
      throw error;
    }
    try {
      read.settings = JSON.parse(raw);
    } catch (error) {
      if (isJsonc(raw)) {
        error.code = "settings-jsonc";
        error.file = file;
      }
      throw error;
    }
    const { settings } = read;
    if (!settings || Array.isArray(settings) || typeof settings !== "object") throw new Error("invalid-settings");
    // The file keeps the indentation and final newline it came with, so removal leaves it as it was.
    read.indent = settingsIndent(raw);
    read.finalNewline = raw.endsWith("\n");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return read;
}

// Writes the changed settings: the saved original back when a remove leaves just what it held, else the new
// settings, with a backup of the original the first time Guard adds a hook.
function writeSettingsFile({ tool, file, root, backup, next, read, remove, previousBackup, guardAlreadyPresent }) {
  const { originalContent, fileMode, indent, finalNewline } = read;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  assertNoSymlinkComponents(root, file);
  // A file with no backup (Claude Code's .claude.json) is changed by key only.
  if (backup) assertNoSymlinkComponents(root, backup);
  const restoreOriginal = remove && previousBackup ? restorableBackup(tool, previousBackup, next) : undefined;
  if (restoreOriginal) {
    atomicWriteFile(file, restoreOriginal.content, { mode: restoreOriginal.stat.mode & 0o777 });
    removeFile(backup, true);
    return;
  }
  // Keep the first backup; create one only when Guard adds its first hook to this file.
  if (backup && !remove && originalContent !== null && !guardAlreadyPresent && !previousBackup) {
    atomicWriteFile(backup, originalContent, { mode: fileMode });
  }
  atomicWriteFile(file, `${JSON.stringify(next, null, indent)}${finalNewline ? "\n" : ""}`, { mode: fileMode });
}

// The backup a remove can put back: when it holds what the file holds without Guard's hooks. Undefined for
// none.
function restorableBackup(tool, previousBackup, next) {
  try {
    const originalSettings = withoutEmptyHooks(JSON.parse(previousBackup.content));
    const restoredSettings = withoutEmptyHooks(cloneJson(next));
    // Cursor requires a version field, so Guard adds version: 1 to a file that had none. Remove that field
    // with Guard's hooks when restoring the saved original, but keep a version the person already had.
    if (tool === "cursor" && originalSettings.version === undefined && restoredSettings.version === 1) {
      delete restoredSettings.version;
    }
    // Remove takes out an mcpServers left empty, which the person's file may have held before setup.
    // Gemini CLI keeps its servers beside its hooks, so its file counts too.
    if (isEmptyObject(originalSettings.mcpServers) && restoredSettings.mcpServers === undefined) {
      restoredSettings.mcpServers = {};
    }
    if (JSON.stringify(originalSettings) === JSON.stringify(restoredSettings)) return previousBackup;
  } catch {
    // A backup that isn't plain JSON can't be restored as settings.
  }
  return undefined;
}

function isEmptyObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0;
}

// The settings without hook events left empty, or a `hooks` left empty. Neither runs anything, and
// taking Guard out leaves none, so a person's own empty hooks don't count as Guard.
function withoutEmptyHooks(settings) {
  const hooks = settings?.hooks;
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return settings;
  const kept = Object.entries(hooks).filter(([, list]) => !Array.isArray(list) || list.length > 0);
  if (kept.length === Object.keys(hooks).length && kept.length > 0) return settings;
  const next = { ...settings, hooks: Object.fromEntries(kept) };
  if (kept.length === 0) delete next.hooks;
  return next;
}

function realPathOrSame(folder) {
  try {
    return fs.realpathSync(folder);
  } catch {
    return folder;
  }
}

module.exports = {
  mergeHookMode,
  mergeHook,
  validateSettingsShape,
  isJsonc,
  updateSettings,
  readSettingsFile,
  writeSettingsFile,
};
