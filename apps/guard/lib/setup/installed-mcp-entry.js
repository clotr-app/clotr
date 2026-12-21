"use strict";
/* global require, module, process */

const fs = require("fs");
const path = require("path");
const { GUARD_ROOT, MAX_SETTINGS_BYTES } = require("../limits-and-messages.js");
const { readConfigFile, assertNoSymlinkComponents } = require("../safe-file-writes.js");
const { userHome } = require("./assistant-settings-paths.js");
const { mcpSettingsPath, keepsNoCopy } = require("./mcp-settings-paths.js");
const { readSettingsFile } = require("./settings-file-reader.js");

// ---------- The entry Guard writes ----------

// Claude Code's own file also holds its history for every project, so it grows past other settings files.
const CLAUDE_JSON_MAX_BYTES = 16 * MAX_SETTINGS_BYTES;

// The MCP script and node this Guard writes into a new entry.
function ownMcpEntry({ node = process.execPath, guardRoot = GUARD_ROOT } = {}) {
  return { command: path.resolve(node), args: [path.join(guardRoot, "bin", "clotr-mcp.js")] };
}

// The block Codex's config.toml gets, the same text `clotr-mcp --print-config codex` prints.
function codexBlock({ command, args }) {
  return `[mcp_servers.clotr]\ncommand = ${JSON.stringify(command)}\nargs = [${JSON.stringify(args[0])}]\n`;
}

// ---------- Telling Guard's entry from the person's ----------

const NODE_NAME = /^node(?:\.exe)?$/i;

function pathParts(file) {
  return file.split(/[\\/]+/).filter(Boolean);
}

function isAbsoluteAnywhere(file) {
  return path.posix.isAbsolute(file) || path.win32.isAbsolute(file);
}

// A clotr-mcp.js in the bin folder of a clotr-guard package, or of this Guard wherever it sits.
function isGuardMcpScript(script, guardRoot = GUARD_ROOT) {
  if (typeof script !== "string" || !isAbsoluteAnywhere(script)) return false;
  const parts = pathParts(script);
  if (parts.length < 3) return false;
  const [packageName, binName, scriptName] = parts.slice(-3);
  if (scriptName !== "clotr-mcp.js" || binName !== "bin") return false;
  if (packageName === "clotr-guard") return true;
  return path.resolve(script) === path.join(guardRoot, "bin", "clotr-mcp.js");
}

// Guard's entry runs a node by its full path with one argument, Guard's MCP script. Other keys a tool adds
// later, like `disabled`, don't change whose it is.
function isOwnEntry(entry, guardRoot = GUARD_ROOT) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const { command, args } = entry;
  if (typeof command !== "string" || !isAbsoluteAnywhere(command)) return false;
  if (!NODE_NAME.test(pathParts(command).pop() || "")) return false;
  if (!Array.isArray(args) || args.length !== 1) return false;
  return isGuardMcpScript(args[0], guardRoot);
}

// ---------- Codex's config.toml as text ----------

const TOML_STRING = String.raw`"(?:[^"\\\r\n]|\\.)*"`;
const CODEX_OWN_BLOCK = new RegExp(
  String.raw`(?:^|\n)\[mcp_servers\.clotr\]\ncommand = (${TOML_STRING})\nargs = \[(${TOML_STRING})\]\n`,
);

// A table or key the person wrote for a `clotr` server, in any of TOML's ways to write one.
const CLOTR_TABLE = /^\s*\[\[?\s*mcp_servers\s*\.\s*["']?clotr["']?\s*[\].]/;
const CLOTR_DOTTED_KEY = /^\s*mcp_servers\s*\.\s*["']?clotr["']?\s*[.=]/;
const CLOTR_KEY = /^\s*["']?clotr["']?\s*[.=]/;
const TABLE_HEADER = /^\s*\[/;
const MCP_SERVERS_TABLE = /^\s*\[\s*mcp_servers\s*\]/;

// Guard's block in the text, with where it starts and its command and script, or null.
function findCodexBlock(text) {
  const match = CODEX_OWN_BLOCK.exec(text);
  if (!match) return null;
  let command;
  let script;
  try {
    command = JSON.parse(match[1]);
    script = JSON.parse(match[2]);
  } catch {
    return null;
  }
  const blockStart = match.index + (match[0].startsWith("\n") ? 1 : 0);
  return { start: blockStart, command, args: [script] };
}

// Whether the text, Guard's own block aside, names a `clotr` MCP server.
function hasPersonsCodexEntry(text) {
  let inMcpServers = false;
  for (const line of text.split(/\r?\n/)) {
    if (CLOTR_TABLE.test(line) || CLOTR_DOTTED_KEY.test(line)) return true;
    if (TABLE_HEADER.test(line)) {
      inMcpServers = MCP_SERVERS_TABLE.test(line);
      continue;
    }
    if (inMcpServers && CLOTR_KEY.test(line)) return true;
  }
  return false;
}

// ---------- Reading the entry ----------

function readJsonEntry(settings) {
  const servers = settings.mcpServers;
  if (servers === undefined) return null;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) throw new Error("settings-mcp-shape");
  return Object.prototype.hasOwnProperty.call(servers, "clotr") ? servers.clotr : null;
}

function readCodexEntry(content) {
  const block = findCodexBlock(content);
  const rest = block ? content.replace(codexBlock(block), "") : content;
  if (hasPersonsCodexEntry(rest)) return { personsTable: true };
  return block ? { command: block.command, args: block.args } : null;
}

// The `clotr` entry in a tool's MCP file: what it runs, whether Guard wrote it, and whether both files are
// still there. Reads only.
function installedMcpEntry(tool, { home = userHome(), windsurfJetBrains = false, guardRoot = GUARD_ROOT } = {}) {
  const file = mcpSettingsPath(tool, { home, windsurfJetBrains });
  const found = { file, fileExists: false, entry: null, error: null };
  let entry;
  try {
    assertNoSymlinkComponents(home, file);
    const noCopy = keepsNoCopy(tool);
    const maxBytes = noCopy ? CLAUDE_JSON_MAX_BYTES : MAX_SETTINGS_BYTES;
    if (tool === "codex") {
      found.fileExists = true;
      entry = readCodexEntry(readConfigFile(file, maxBytes).content);
    } else {
      // The same read setup and remove make, so a file reads the same way in all three.
      const read = readSettingsFile(file, maxBytes, { keepsNoCopy: noCopy });
      if (read.originalContent === null) return found;
      found.fileExists = true;
      entry = readJsonEntry(read.settings);
    }
  } catch (error) {
    if (error.code === "ENOENT") return found;
    found.fileExists = fs.existsSync(file);
    found.error = readErrorCode(error);
    return found;
  }
  if (entry === null || entry === undefined) return found;
  found.entry = describeEntry(entry, guardRoot);
  return found;
}

function describeEntry(entry, guardRoot) {
  if (entry.personsTable) return { ours: false };
  const ours = isOwnEntry(entry, guardRoot);
  const command = entry?.command ?? null;
  const args = Array.isArray(entry?.args) ? entry.args : null;
  const described = { ours, command, args };
  if (!ours) return described;
  const script = entry.args[0];
  return {
    ...described,
    script,
    commandExists: fs.existsSync(entry.command),
    scriptExists: fs.existsSync(script),
  };
}

// A short name for why a settings file couldn't be read, for status and the editors.
function readErrorCode(error) {
  if (error.code === "settings-empty") return "settings-empty";
  if (error instanceof SyntaxError) return "settings-not-json";
  if (error.message === "settings-symbolic-link") return "settings-symbolic-link";
  if (error.message === "unsafe-settings-file") return "settings-unsafe-file";
  if (error.message === "settings-mcp-shape") return "settings-mcp-shape";
  if (error.message === "invalid-settings") return "settings-not-object";
  return "settings-unreadable";
}

module.exports = {
  CLAUDE_JSON_MAX_BYTES,
  ownMcpEntry,
  codexBlock,
  isGuardMcpScript,
  isOwnEntry,
  findCodexBlock,
  hasPersonsCodexEntry,
  installedMcpEntry,
  readErrorCode,
};
