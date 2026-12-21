"use strict";
/* global require, module */

const { readConfigFile } = require("../safe-file-writes.js");

// ---------- Reading a settings file ----------

// Every path that reads a tool's settings as JSON reads them here: setup, remove and status. A file with nothing in
// it, or only blank space, has no settings yet, so it reads as {}. An editor leaves one when it starts for the first
// time. A file Guard keeps no copy of is the exception, see `readSettingsFile`.

function isBlank(raw) {
  return raw.trim() === "";
}

// The settings in a settings file's text. Anything that isn't plain JSON, or isn't a JSON object, throws.
function parseSettings(raw) {
  if (isBlank(raw)) return {};
  let settings;
  try {
    settings = JSON.parse(raw);
  } catch (error) {
    if (isJsonc(raw)) error.code = "settings-jsonc";
    throw error;
  }
  if (!settings || Array.isArray(settings) || typeof settings !== "object") throw new Error("invalid-settings");
  return settings;
}

// A settings file's settings, with the indentation, final newline, mode and text it came with; an empty
// object for a file that isn't there, and for one with nothing in it. A file that isn't plain JSON, or isn't a
// JSON object, throws.
// `keepsNoCopy` is for a file Guard changes without keeping a copy of the original (Claude Code's .claude.json,
// which Claude Code rewrites all the time). An empty read there is most likely a read in the middle of a write, and
// writing Guard's entry over it could wipe the person's whole file, with no copy to give back, so it throws.
function readSettingsFile(file, maxBytes = undefined, { keepsNoCopy = false } = {}) {
  const read = { settings: {}, indent: 2, finalNewline: true, fileMode: 0o600, originalContent: null };
  try {
    const existingFile = readConfigFile(file, maxBytes);
    read.originalContent = existingFile.content;
    read.fileMode = existingFile.stat.mode & 0o777;
    const raw = existingFile.content;
    if (isBlank(raw)) {
      if (keepsNoCopy) throw settingsFileError("settings-empty", file);
      return read;
    }
    try {
      read.settings = parseSettings(raw);
    } catch (error) {
      if (error.code === "settings-jsonc") error.file = file;
      throw error;
    }
    // The file keeps the indentation and final newline it came with, so removal leaves it as it was.
    read.indent = settingsIndent(raw);
    read.finalNewline = raw.endsWith("\n");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return read;
}

function settingsFileError(code, file) {
  const error = new Error(code);
  error.code = code;
  error.file = file;
  return error;
}

// The indent a settings file was written with: its own, none for one written on one line, else two spaces.
function settingsIndent(raw) {
  const indented = /^([ \t]+)"/m.exec(raw);
  if (indented) return indented[1];
  return raw.trim().length > 2 && !raw.trim().includes("\n") ? 0 : 2;
}

// ---------- JSON with comments ----------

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

module.exports = { isBlank, parseSettings, readSettingsFile, isJsonc };
