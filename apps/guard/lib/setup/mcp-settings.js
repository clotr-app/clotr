"use strict";
/* global require, module, process */

const fs = require("fs");
const path = require("path");
const { GUARD_ROOT, cloneJson } = require("../limits-and-messages.js");
const { readConfigFile, assertNoSymlinkComponents } = require("../safe-file-writes.js");
const { userHome } = require("./assistant-settings-paths.js");
const { writeSettingsFile, updateSettings } = require("./assistant-settings.js");
const { readSettingsFile } = require("./settings-file-reader.js");
const { readConfigIfThere } = require("./git-hook-setup.js");
const { mcpSettingsPath, keepsNoCopy } = require("./mcp-settings-paths.js");
const { setupMade, removeSetupMade, writeSettingsWithNote } = require("./setup-made-file.js");
const {
  CLAUDE_JSON_MAX_BYTES,
  ownMcpEntry,
  codexBlock,
  isOwnEntry,
  findCodexBlock,
  hasPersonsCodexEntry,
} = require("./installed-mcp-entry.js");

// ---------- Which part a tool takes ----------

// Cline's hooks don't run on Windows, so there `--mcp` adds only the MCP server.
function mcpOnly(tool, platform = process.platform) {
  return tool === "cline" && platform === "win32";
}

function settingsError(code, file) {
  const error = new Error(code);
  error.code = code;
  error.file = file;
  return error;
}

// ---------- JSON files: mcpServers.clotr ----------

// The settings with Guard's `clotr` entry added, brought up to date or taken out.
// A `clotr` entry Guard didn't write is the person's, so it stays as it is either way.
function mergeMcpEntry(settings, remove, entry, guardRoot = GUARD_ROOT) {
  const servers = settings.mcpServers;
  if (servers !== undefined && (!servers || typeof servers !== "object" || Array.isArray(servers))) {
    throw settingsError("settings-mcp-shape");
  }
  const existing = servers ? servers.clotr : undefined;
  if (existing !== undefined && !isOwnEntry(existing, guardRoot)) return settings;
  if (remove) return withoutOwnEntry(settings, existing);
  const next = cloneJson(settings);
  if (!next.mcpServers) next.mcpServers = {};
  if (existing === undefined) {
    next.mcpServers.clotr = { command: entry.command, args: [...entry.args] };
    return next;
  }
  // Keys a tool added, like `disabled`, stay where they are.
  next.mcpServers.clotr.command = entry.command;
  next.mcpServers.clotr.args = [...entry.args];
  return next;
}

function withoutOwnEntry(settings, existing) {
  if (existing === undefined) return settings;
  const next = cloneJson(settings);
  delete next.mcpServers.clotr;
  // Setup added mcpServers when the file had none, so an empty one goes with the entry.
  if (Object.keys(next.mcpServers).length === 0) delete next.mcpServers;
  return next;
}

function personsEntryIn(settings, guardRoot) {
  const existing = settings?.mcpServers?.clotr;
  return existing !== undefined && !isOwnEntry(existing, guardRoot);
}

// Claude Code rewrites .claude.json all the time and keeps account details in it, so Guard keeps no copy of
// it and changes the one key only. That holds only when rewriting the file gives back the same bytes.
function assertRewritesExactly(read, file) {
  const raw = read.originalContent;
  if (raw === null) return;
  const rewritten = `${JSON.stringify(read.settings, null, read.indent)}${read.finalNewline ? "\n" : ""}`;
  if (rewritten !== raw) throw settingsError("settings-not-round-trip", file);
}

function updateJsonMcp(tool, { file, home, dryRun, remove, entry, guardRoot }) {
  const root = path.resolve(home);
  assertNoSymlinkComponents(root, file);
  const noCopy = keepsNoCopy(tool);
  const read = readSettingsFile(file, noCopy ? CLAUDE_JSON_MAX_BYTES : undefined, { keepsNoCopy: noCopy });
  if (noCopy) assertRewritesExactly(read, file);
  const { settings } = read;
  let next;
  try {
    next = mergeMcpEntry(settings, remove, entry, guardRoot);
  } catch (error) {
    error.file = file;
    throw error;
  }
  const changed = JSON.stringify(settings) !== JSON.stringify(next);
  const backup = noCopy ? null : `${file}.clotr-guard.bak`;
  if (backup) assertNoSymlinkComponents(root, backup);
  const previousBackup = backup ? readConfigIfThere(backup) : null;
  const guardAlreadyPresent = isOwnEntry(settings.mcpServers?.clotr, guardRoot);
  if (!dryRun && changed) {
    const shared = { tool: "mcp", file, root, backup, next, read, remove };
    writeSettingsFile({ ...shared, previousBackup, guardAlreadyPresent });
  }
  return {
    file,
    changed,
    dryRun,
    remove,
    personsEntry: personsEntryIn(settings, guardRoot),
    entry: next.mcpServers?.clotr ?? null,
  };
}

// ---------- Codex's config.toml as text ----------

// Codex starts every `[mcp_servers.<name>]` table the same way, so the clotr server is the block
// `clotr-mcp --print-config codex` prints. Guard has no TOML reader, so it adds that block at the end and
// takes out that exact text only.
const INLINE_MCP_SERVERS = /^\s*mcp_servers\s*=/m;
const BYTE_ORDER_MARK = "\uFEFF";
const BLANK_OR_COMMENT = /^\s*(?:#.*)?$/;
const TABLE_HEADER = /^\s*\[/;

// The file's text without a byte order mark, and whether it had one, so the mark goes back on write.
function readTextIfThere(file) {
  try {
    const { content, stat } = readConfigFile(file, undefined, { keepBom: true });
    const bom = content.startsWith(BYTE_ORDER_MARK);
    return { content: bom ? content.slice(1) : content, mode: stat.mode & 0o777, bom };
  } catch (error) {
    if (error.code === "ENOENT") return { content: null, mode: 0o600, bom: false };
    throw error;
  }
}

// Guard's block as it sits in the text: where, its text, and whether this Guard would write it so.
// A key added under it, by the person or by Codex, makes the table theirs, so it isn't Guard's to cut.
function ownCodexBlock(text, guardRoot) {
  const block = findCodexBlock(text);
  if (!block) return null;
  const blockText = codexBlock(block);
  if (!text.startsWith(blockText, block.start) || !isOwnEntry(block, guardRoot)) return null;
  if (!tableEndsAt(text, block.start + blockText.length)) return null;
  return { start: block.start, text: blockText };
}

// Whether a TOML table ends here: only blank lines and comments come before the next table or the end.
function tableEndsAt(text, index) {
  for (const line of text.slice(index).split(/\r?\n/)) {
    if (TABLE_HEADER.test(line)) return true;
    if (!BLANK_OR_COMMENT.test(line)) return false;
  }
  return true;
}

// The text without Guard's block, and without the line break setup put before it.
function cutCodexBlock(text, block) {
  const before = text.slice(0, block.start);
  const after = text.slice(block.start + block.text.length);
  return before.endsWith("\n") ? before.slice(0, -1) + after : before + after;
}

function nextCodexText(text, { remove, entry, guardRoot }) {
  const own = ownCodexBlock(text, guardRoot);
  const withoutOwn = own ? cutCodexBlock(text, own) : text;
  if (hasPersonsCodexEntry(withoutOwn)) return { next: text, personsEntry: true };
  if (remove) return { next: withoutOwn, personsEntry: false };
  const wanted = codexBlock(entry);
  if (own) {
    const next = text.slice(0, own.start) + wanted + text.slice(own.start + own.text.length);
    return { next, personsEntry: false };
  }
  if (INLINE_MCP_SERVERS.test(text)) throw settingsError("settings-mcp-shape");
  return { next: text === "" ? wanted : `${text}\n${wanted}`, personsEntry: false };
}

function updateCodexMcp({ file, home, dryRun, remove, entry, guardRoot }) {
  const root = path.resolve(home);
  assertNoSymlinkComponents(root, file);
  const { content, mode, bom } = readTextIfThere(file);
  const text = content ?? "";
  let result;
  try {
    result = nextCodexText(text, { remove, entry, guardRoot });
  } catch (error) {
    error.file = file;
    throw error;
  }
  const changed = content === null ? !remove && !result.personsEntry : result.next !== text;
  if (!dryRun && changed) {
    const hadOwnBlock = Boolean(ownCodexBlock(text, guardRoot));
    writeCodexText({ file, root, text: result.next, mode, bom, remove, madeNow: content === null, hadOwnBlock });
  }
  const own = ownCodexBlock(result.next, guardRoot);
  const written = own ? findCodexBlock(result.next) : null;
  return {
    file,
    changed,
    dryRun,
    remove,
    personsEntry: result.personsEntry,
    entry: written ? { command: written.command, args: written.args } : null,
  };
}

function writeCodexText({ file, root, text, mode, bom, remove, madeNow, hadOwnBlock }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  assertNoSymlinkComponents(root, file);
  const madeBySetup = hadOwnBlock && setupMade(file, root);
  if (remove && text === "" && madeBySetup) {
    removeSetupMade(file, root, madeBySetup);
    return;
  }
  writeSettingsWithNote(file, root, bom ? BYTE_ORDER_MARK + text : text, mode, madeNow || madeBySetup);
}

// ---------- Setup and remove ----------

// Adds or takes out Guard's `clotr` MCP entry in the person's own settings for one tool.
function updateMcpSettings(
  tool,
  {
    home = userHome(),
    dryRun = false,
    remove = false,
    windsurfJetBrains = false,
    guardRoot = GUARD_ROOT,
    node = process.execPath,
  } = {},
) {
  const file = mcpSettingsPath(tool, { home, windsurfJetBrains });
  const entry = ownMcpEntry({ node, guardRoot });
  const options = { file, home, dryRun, remove, entry, guardRoot };
  if (tool === "codex") return updateCodexMcp(options);
  return updateJsonMcp(tool, options);
}

// Gemini CLI's hooks and MCP entry share settings.json, so both change in one write with one backup.
function updateGeminiWithMcp(options) {
  const { guardRoot = GUARD_ROOT, node = process.execPath, remove = false } = options;
  const entry = ownMcpEntry({ node, guardRoot });
  // The first merge sees the file's own entry, since adding hooks leaves mcpServers alone.
  let firstEntry = null;
  function merge(settings, removing) {
    if (!firstEntry) firstEntry = { value: settings.mcpServers?.clotr };
    return mergeMcpEntry(settings, removing, entry, guardRoot);
  }
  const hooks = updateSettings("gemini", { ...options, mcp: { merge } });
  const entryAfter = hooks.settings.mcpServers?.clotr;
  const mcp = {
    file: hooks.file,
    changed: JSON.stringify(firstEntry?.value) !== JSON.stringify(entryAfter),
    dryRun: hooks.dryRun,
    remove,
    personsEntry: personsEntryIn(hooks.settings, guardRoot),
    entry: entryAfter ?? null,
  };
  return { hooks, mcp };
}

module.exports = { mcpOnly, mergeMcpEntry, updateMcpSettings, updateGeminiWithMcp };
