"use strict";
/* global require, module */

const path = require("path");
const { userHome } = require("./assistant-settings-paths.js");

// ---------- Where each tool keeps its MCP servers ----------

// The tools `setup <tool> --mcp` can add the Clotr MCP server to, in the person's own settings only.
const MCP_TOOL_NAMES = ["claude", "cursor", "gemini", "codex", "windsurf", "cline", "antigravity"];

// The file each tool reads its own MCP servers from.
function mcpSettingsPath(tool, { home = userHome(), windsurfJetBrains = false } = {}) {
  if (!MCP_TOOL_NAMES.includes(tool)) throw new Error("unknown-tool");
  if (tool === "claude") return path.join(home, ".claude.json");
  if (tool === "cursor") return path.join(home, ".cursor", "mcp.json");
  // Gemini CLI keeps its MCP servers in the same file as its hooks.
  if (tool === "gemini") return path.join(home, ".gemini", "settings.json");
  if (tool === "codex") return path.join(home, ".codex", "config.toml");
  if (tool === "windsurf") {
    return path.join(home, ".codeium", ...(windsurfJetBrains ? [] : ["windsurf"]), "mcp_config.json");
  }
  if (tool === "cline") return path.join(home, ".cline", "data", "settings", "cline_mcp_settings.json");
  // Antigravity support was asked for by gilnett in #57.
  // Antigravity's own docs name this file for every project; older builds read .gemini/antigravity instead.
  return path.join(home, ".gemini", "config", "mcp_config.json");
}

// Claude Code rewrites its .claude.json all the time and keeps account details in it, so Guard keeps no copy of it
// and changes the one key only. Every other file Guard changes, it keeps a copy of first. Setup, remove and status
// ask here, so a file Guard keeps no copy of is treated the same way in each.
function keepsNoCopy(tool) {
  return tool === "claude";
}

module.exports = { MCP_TOOL_NAMES, mcpSettingsPath, keepsNoCopy };
