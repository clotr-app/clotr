"use strict";
/* global require, module, console */

const path = require("path");
const {
  IMPLEMENTED_TOOL_NAMES,
  CHOOSE_TOOL,
  ANTIGRAVITY_USER_ONLY,
  hasMcpServer,
  NO_MCP_MESSAGE,
} = require("../limits-and-messages.js");
const { updateSettings } = require("../setup/assistant-settings.js");
const { hookSetupOptions } = require("../setup/setup-options.js");
const { previewManagedHooks } = require("../setup/installed-hooks.js");
const { MCP_TOOL_NAMES } = require("../setup/mcp-settings-paths.js");
const { codexBlock } = require("../setup/installed-mcp-entry.js");
const { printable } = require("./piped-input.js");
const { mcpOnly, updateMcpSettings, updateGeminiWithMcp } = require("../setup/mcp-settings.js");

// ---------- What `setup` and `remove` refuse with --mcp or --json ----------

const CHOOSE_MCP_TOOL = `Choose ${MCP_TOOL_NAMES.slice(0, -1).join(", ")} or ${MCP_TOOL_NAMES[MCP_TOOL_NAMES.length - 1]}.`;

// The line and exit code for a command these options can't run, or null.
function refusal(action, tool, rest, withMcp) {
  const needsServer = withMcp && action === "setup";
  if (needsServer && !hasMcpServer()) return { message: NO_MCP_MESSAGE, code: 2 };
  if (tool === "git") return { message: "--mcp and --json are for an assistant's settings, not Git.", code: 2 };
  if (tool === undefined) return { message: withMcp ? CHOOSE_MCP_TOOL : CHOOSE_TOOL, code: 2 };
  const mcpOrHookTools = withMcp ? MCP_TOOL_NAMES : IMPLEMENTED_TOOL_NAMES;
  if (!mcpOrHookTools.includes(tool)) {
    return { message: `Unknown tool '${printable(tool)}'. ${withMcp ? CHOOSE_MCP_TOOL : CHOOSE_TOOL}`, code: 2 };
  }
  if (tool === "antigravity" && rest.includes("--project")) return { message: ANTIGRAVITY_USER_ONLY, code: 2 };
  if (withMcp && rest.includes("--project")) {
    return { message: "--mcp is for your own settings only, so leave out --project.", code: 2 };
  }
  if (rest.includes("--windsurf-jetbrains") && tool !== "windsurf") {
    return { message: "--windsurf-jetbrains is only for Windsurf.", code: 2 };
  }
  if ((rest.includes("--unattended") || rest.includes("--no-unattended")) && tool !== "claude") {
    return { message: "--unattended is only for Claude Code.", code: 2 };
  }
  return null;
}

// ---------- Doing it ----------

function runParts(action, tool, rest, { cwd, home, platform, minimum, scriptPath }) {
  const withMcp = rest.includes("--mcp");
  const remove = action === "remove";
  const dryRun = rest.includes("--dry-run");
  const guardRoot = path.resolve(scriptPath, "..");
  const hookOptions = hookSetupOptions(action, tool, rest, { cwd, home, platform, minimum });
  const { windsurfJetBrains } = hookOptions;
  if (withMcp && tool === "gemini") {
    return { ...updateGeminiWithMcp({ ...hookOptions, guardRoot }), hookOptions };
  }
  const mcpOptions = { home, dryRun, remove, windsurfJetBrains, guardRoot };
  // A dry run of the MCP part first, so a file it refuses leaves the hooks as they were.
  if (withMcp && !dryRun) updateMcpSettings(tool, { ...mcpOptions, dryRun: true });
  const hooks = withMcp && mcpOnly(tool, platform) ? null : updateSettings(tool, hookOptions);
  if (!withMcp) return { hooks, mcp: null, hookOptions };
  try {
    return { hooks, mcp: updateMcpSettings(tool, mcpOptions), hookOptions };
  } catch (error) {
    // The write itself failed after the hooks changed, so the answer says what did change.
    error.hooksDone = hooks;
    error.hookOptions = hookOptions;
    throw error;
  }
}

// ---------- What it prints ----------

function hookSummary(tool, hooks, { kept, wentBackFrom }, cwd) {
  const summary = {
    file: hooks.file,
    changed: hooks.changed,
    keptBackup: hooks.keptBackup ?? null,
    ...(kept.length ? { keptOptions: kept } : {}),
    ...(wentBackFrom ? { severityWentBackFrom: wentBackFrom } : {}),
  };
  if (!hooks.dryRun) return summary;
  if (tool === "cline") return { ...summary, hooks: hooks.remove ? [] : hooks.hooks };
  return { ...summary, hooks: previewManagedHooks(hooks.settings, tool, cwd, hooks.project) };
}

function mcpSummary(mcp) {
  return { file: mcp.file, changed: mcp.changed, personsEntry: mcp.personsEntry, entry: mcp.entry };
}

function printMcpLines(tool, action, mcp, platform) {
  if (mcp.personsEntry) {
    console.log(`Clotr left the clotr MCP server in ${mcp.file} as it was, since Clotr didn't write it.`);
    return;
  }
  const done = action === "remove" ? "Removed" : "Set up";
  const dryRun = mcp.dryRun ? " (dry run)" : "";
  console.log(`${done} ${tool} MCP server at ${mcp.file}${dryRun}${mcp.changed ? "." : " (no change)."}`);
  if (tool === "cline" && platform === "win32") {
    console.log("Cline hooks are supported on macOS and Linux only, so Clotr set up the MCP server only.");
  }
  if (!mcp.dryRun || !mcp.entry) return;
  if (tool === "codex") console.log(codexBlock(mcp.entry).trimEnd());
  else console.log(JSON.stringify({ file: mcp.file, mcpServers: { clotr: mcp.entry } }, null, 2));
}

// `setup <tool> --mcp` and `remove <tool> --mcp` add or take out the Clotr MCP server with the hooks, and
// `--json` prints what was done as JSON. `helpers` are the command line's own printing.
function runMcpSetup(action, tool, rest, { cwd, home, platform, minimum, scriptPath, helpers }) {
  const json = rest.includes("--json");
  const withMcp = rest.includes("--mcp");
  const refused = refusal(action, tool, rest, withMcp);
  if (refused) return answerError({ ...refused, error: "refused" }, json);
  let parts;
  try {
    parts = runParts(action, tool, rest, { cwd, home, platform, minimum, scriptPath });
  } catch (error) {
    const answer = { ...helpers.settingsSetupMessage(error), error: error.code || error.message };
    if (!error.hooksDone) return answerError(answer, json);
    if (json)
      return answerError({ ...answer, hooks: hookSummary(tool, error.hooksDone, error.hookOptions, cwd) }, json);
    helpers.printHookLines(tool, action, error.hookOptions, error.hooksDone, cwd);
    return answerError(answer, json);
  }
  const { hooks, mcp, hookOptions } = parts;
  if (json) {
    const answer = {
      action,
      tool,
      dryRun: rest.includes("--dry-run"),
      hooks: hooks ? hookSummary(tool, hooks, hookOptions, cwd) : null,
      mcp: mcp ? mcpSummary(mcp) : null,
    };
    console.log(JSON.stringify(answer, null, 2));
    return 0;
  }
  if (hooks) helpers.printHookLines(tool, action, hookOptions, hooks, cwd);
  if (mcp) printMcpLines(tool, action, mcp, platform);
  return 0;
}

// With --json, `hooks` is there only when the hooks changed before the MCP file failed.
function answerError({ message, code, error = null, hooks }, json) {
  if (json) console.log(JSON.stringify({ error, message, ...(hooks ? { hooks } : {}) }, null, 2));
  else console.error(message);
  return code;
}

module.exports = { runMcpSetup };
