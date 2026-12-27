"use strict";
/* global require, module, process, console */

const fs = require("fs");
const path = require("path");
const { GUARD_ROOT, IMPLEMENTED_TOOL_NAMES } = require("../limits-and-messages.js");
const { assertNoSymlinkComponents } = require("../safe-file-writes.js");
const { userHome, toolSettingsPath } = require("../setup/assistant-settings-paths.js");
const { validateSettingsShape } = require("../setup/assistant-settings.js");
const { readSettingsFile } = require("../setup/settings-file-reader.js");
const { managedHooks } = require("../setup/installed-hooks.js");
const { MCP_TOOL_NAMES } = require("../setup/mcp-settings-paths.js");
const { installedMcpEntry, readErrorCode } = require("../setup/installed-mcp-entry.js");
const { mcpOnly } = require("../setup/mcp-settings.js");

// ---------- What `clotr-guard status` reports ----------

// Bumped when a field changes meaning, so Clotr for Windows can tell an answer it can't read.
const STATUS_FORMAT = 1;

// Every tool Guard can set up something for: the hook tools, then the ones with an MCP entry only.
const STATUS_TOOLS = [
  ...IMPLEMENTED_TOOL_NAMES,
  ...MCP_TOOL_NAMES.filter((tool) => !IMPLEMENTED_TOOL_NAMES.includes(tool)),
];

// ---------- Hooks ----------

// Why a hook tool's settings file can't be set up, or null when it can (or isn't there).
function hookFileError(tool, file, home) {
  if (tool === "cline") return null;
  // The read setup makes, so an empty file is {} here as it is there, and a file that isn't there has no error.
  let settings;
  try {
    assertNoSymlinkComponents(home, file);
    ({ settings } = readSettingsFile(file));
  } catch (error) {
    return error.code === "settings-jsonc" ? "settings-jsonc" : readErrorCode(error);
  }
  try {
    validateSettingsShape(settings, tool);
  } catch {
    return "settings-hooks-shape";
  }
  return null;
}

function hookStatus(tool, { home, cwd, platform, guardRoot, node }) {
  if (mcpOnly(tool, platform)) return null;
  const file = toolSettingsPath(tool, { home });
  const error = hookFileError(tool, file, home);
  const guardScript = path.join(guardRoot, "bin", "clotr-guard.js");
  const hooks = error ? [] : managedHooks(tool, { home, cwd, withNode: true });
  const entries = hooks.map((hook) => ({
    script: hook.script,
    scriptExists: fs.existsSync(hook.script),
    node: hook.node,
    nodeExists: typeof hook.node === "string" && fs.existsSync(hook.node),
    minimum: hook.minimum,
    includePersonalDetails: hook.includePersonalDetails,
    current: hook.script === guardScript && hook.node === node && hook.todaysShape,
  }));
  return { file, fileExists: fs.existsSync(file), error, entries };
}

// ---------- The MCP entry ----------

function mcpStatus(tool, { home, guardRoot, node }) {
  if (!MCP_TOOL_NAMES.includes(tool)) return null;
  const found = installedMcpEntry(tool, { home, guardRoot });
  const { entry } = found;
  if (!entry || !entry.ours) return found;
  const ownScript = path.join(guardRoot, "bin", "clotr-mcp.js");
  const current = entry.command === node && entry.script === ownScript;
  return { ...found, entry: { ...entry, current } };
}

// ---------- One word for each tool ----------

// What a row would say: not set up, set up, needs a refresh, partly set up, or error.
function toolState(hooks, mcp) {
  if (hooks?.error || mcp?.error) return "error";
  const hooksOn = Boolean(hooks?.entries.length);
  const mcpOn = Boolean(mcp?.entry?.ours);
  // A clotr entry the person wrote stands in for Guard's, so the row follows the hooks.
  const personsEntry = Boolean(mcp?.entry && !mcp.entry.ours);
  const wanted = [hooks, mcp && !personsEntry].filter(Boolean).length;
  const on = [hooksOn, mcpOn].filter(Boolean).length;
  if (wanted === 0 || on === 0) return "not-set-up";
  if (on < wanted) return "partly-set-up";
  const stale = hooks?.entries.some(needsRefresh) || (mcpOn && needsRefresh(mcp.entry));
  return stale ? "needs-refresh" : "set-up";
}

function needsRefresh(entry) {
  if (!entry.current) return true;
  const nodeThere = entry.nodeExists ?? entry.commandExists;
  return !nodeThere || !entry.scriptExists;
}

// ---------- The whole answer ----------

function guardStatus({
  home = userHome(),
  cwd = process.cwd(),
  platform = process.platform,
  guardRoot = GUARD_ROOT,
  node = path.resolve(process.execPath),
  version,
} = {}) {
  const options = { home, cwd, platform, guardRoot, node };
  const tools = STATUS_TOOLS.map((tool) => {
    const hooks = hookStatus(tool, options);
    const mcp = mcpStatus(tool, options);
    return { tool, state: toolState(hooks, mcp), hooks, mcp };
  });
  const guard = {
    version,
    node,
    script: path.join(guardRoot, "bin", "clotr-guard.js"),
    mcpScript: path.join(guardRoot, "bin", "clotr-mcp.js"),
  };
  return { format: STATUS_FORMAT, guard, tools };
}

// ---------- The command ----------

const STATE_WORDS = {
  "not-set-up": "not set up",
  "set-up": "set up",
  "needs-refresh": "set up with an older Guard or Node, so run setup again",
  "partly-set-up": "partly set up",
  error: "can't read its settings",
};

const OLD_HOOKS_WORDS = "from an older Guard or Node, so run setup again";

function printStatusLines(status) {
  for (const { tool, state, hooks, mcp } of status.tools) {
    const parts = [STATE_WORDS[state]];
    if (hooks?.entries.length) parts.push("hooks on");
    // The words for "partly set up" say nothing about old hooks, so they get their own.
    if (state === "partly-set-up" && hooks?.entries.some(needsRefresh)) parts.push(OLD_HOOKS_WORDS);
    if (mcp?.entry?.ours) parts.push("MCP on");
    if (mcp?.entry && !mcp.entry.ours) parts.push("your own clotr MCP entry, left as it is");
    console.log(`${tool}: ${parts.join(", ")}`);
  }
}

// `clotr-guard status [--json]`. Reads only, so it never changes a file.
function runStatus(rest, { home, cwd, platform, scriptPath, version }) {
  const guardRoot = path.resolve(scriptPath, "..");
  const status = guardStatus({ home, cwd, platform, guardRoot, version });
  if (rest.includes("--json")) console.log(JSON.stringify(status, null, 2));
  else printStatusLines(status);
  return 0;
}

module.exports = { STATUS_FORMAT, STATUS_TOOLS, guardStatus, runStatus };
