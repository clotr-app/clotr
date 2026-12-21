"use strict";
/* global require, module */

const { addOnFileRead } = require("./file-read-tools.js");

// ---------- Antigravity's hook event ----------

// Antigravity sends a PreToolUse hook the call as `toolCall: { id, name, args }`, with `cwd` (empty when the
// conversation has no workspace) and `workspacePaths` beside it. The checks read Claude Code's and Cursor's
// shapes, so this file turns the event into one of those and nothing else learns Antigravity's field names.

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// The folder the call runs in: `cwd` when it names one, else the first workspace, else undefined.
function cwdOf(event) {
  if (typeof event.cwd === "string" && event.cwd) return event.cwd;
  const paths = Array.isArray(event.workspacePaths) ? event.workspacePaths : [];
  return paths.find((value) => typeof value === "string" && value) || undefined;
}

// The arguments of Antigravity's `call_mcp_tool`, which names the server and its tool as arguments and sends
// the tool's own arguments under `Arguments`, as an object or as JSON text.
function mcpCallOf(args) {
  const { ServerName: server, ToolName: tool } = isObject(args) ? args : {};
  if (typeof server !== "string" || typeof tool !== "string") return null;
  return { name: `mcp_${server}_${tool}`, input: args.Arguments };
}

// What a read hook checks: `{ tool_name, tool_input, cwd }`, as Claude Code and Gemini CLI send a read. Null
// for a call that isn't a file read (an MCP server's other tools, which Antigravity sends through
// `call_mcp_tool` too), which Guard lets through without judging it. A call with no tool name at all comes
// back with none, so the read check stops it as input it couldn't read.
function readEventOf(event) {
  const call = isObject(event?.toolCall) ? event.toolCall : {};
  const cwd = isObject(event) ? cwdOf(event) : undefined;
  if (typeof call.name !== "string") return { tool_name: undefined, tool_input: undefined, cwd };
  if (call.name === "read_file") return { tool_name: call.name, tool_input: call.args, cwd };
  // An MCP server's tool is named `mcp_<server>_<tool>` whether Antigravity sends it that way or by name in
  // `call_mcp_tool`.
  const mcp = call.name === "call_mcp_tool" ? mcpCallOf(call.args) : { name: call.name, input: call.args };
  if (!mcp || !addOnFileRead("antigravity", mcp.name)) return null;
  return { tool_name: mcp.name, tool_input: mcp.input, cwd };
}

// What the shell hook checks: Cursor's `{ command, cwd }`, from `run_command`'s `CommandLine`.
function shellEventOf(event) {
  const args = isObject(event?.toolCall?.args) ? event.toolCall.args : {};
  return { command: args.CommandLine, cwd: isObject(event) ? cwdOf(event) : undefined };
}

module.exports = { readEventOf, shellEventOf };
