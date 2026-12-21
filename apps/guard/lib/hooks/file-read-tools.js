"use strict";
/* global module */

// ---------- Add-on tool calls ----------

// How deep a tool call's arguments may nest. JSON.stringify, which checks them serialized, needs the stack
// for each level and ran out of it at 10,000 levels, which let the call through as a failed check. Real tool
// calls nest a few levels; a thousand is far past them and well inside the stack.
const TOOL_ARGS_MAX_DEPTH = 1000;

// The tool names that read a file whatever add-on server they come from. Where each takes its file differs
// between servers, so any file field may name it (see namedReadPaths).
const ADDON_FILE_READS = new Set([
  "read_file",
  "read_text_file",
  "read_media_file",
  "get_file_contents",
  "view_file",
  "open_file",
  "read_multiple_files",
  "read_many_files",
]);
const MCP_FILE_READS = new Set(ADDON_FILE_READS);
// The reads that take a list of files, where a pattern in the list names the files they read.
const MANY_FILE_READS = new Set(["read_multiple_files", "read_many_files"]);
// The add-on reads Claude Code's tool hook opens itself; a file it can't open gets the "couldn't check" note.
const CLAUDE_OPENED_READS = new Set(["read_file", "read_text_file", "read_media_file", "read_multiple_files"]);
// Cursor's tool hook reads 16 KiB of each file, 50 ms in all, for a secret file's shape only, to keep its
// speed.
const CURSOR_DISK_READ = { bytes: 16 * 1024, ms: 50 };

// The last `__` part of a name: `read_file` in `mcp__fs__read_file`.
function lastPart(name) {
  return name.split("__").pop();
}

// Gemini CLI and Antigravity name an add-on server's tool `mcp_<server>_<tool>`, or Gemini `<server>__<tool>`. Their
// own bare `read_file` and `read_many_files` keep their own checks.
function mcpUnderscoreRead(name) {
  if (name.includes("__")) return lastPart(name);
  if (!name.startsWith("mcp_")) return null;
  for (const read of ADDON_FILE_READS.keys()) {
    if (name.endsWith(`_${read}`) && name.length > `mcp__${read}`.length) return read;
  }
  return null;
}

// For each assistant whose hooks see add-on server tools, the read name in what the hook sends, or null.
// Claude's and Cursor's tool hooks, and Gemini CLI's and Antigravity's read hooks, use it; the reads are
// ADDON_FILE_READS for all of them.
const FILE_READ_TABLE = {
  // Claude Code names an add-on tool `mcp__<server>__<tool>`; its own tools have names of their own.
  claude: (name) => (name.startsWith("mcp__") ? lastPart(name) : null),
  // Cursor's tool hook sees only add-on tools, by the tool's own name or as `mcp__<server>__<tool>`.
  cursor: (name) => lastPart(name),
  gemini: mcpUnderscoreRead,
  antigravity: mcpUnderscoreRead,
};

// The add-on read a tool call makes for this assistant, from FILE_READ_TABLE, or null.
function addOnFileRead(tool, name) {
  const known = Object.prototype.hasOwnProperty.call(FILE_READ_TABLE, tool) && typeof name === "string";
  const ownName = known ? FILE_READ_TABLE[tool] : null;
  const read = ownName && ownName(name.toLowerCase());
  return read && ADDON_FILE_READS.has(read) ? read : null;
}

// ---------- The files a read names ----------

// A link to a web page or another service, `https://...`. A read never opens one as a file here.
const OTHER_LINK = /^[a-z][a-z0-9+.-]*:\/\//i;
const FILE_LINK = /^file:/i;
// A folder mark, a dot or a `~` makes a value read as a path. A bare word like `hello` doesn't.
const PATH_MARK = /[\\/.~]/;
// A note or a file's text, never a path.
const NOT_ONE_LINE = /[\r\n\0]/;
// Glob syntax: `*`, `?`, a `[...]` set or a `{a,b}` choice. A Windows long path's `\\?\` start isn't one.
// A choice is looked for once per stretch between two `}`, from its first `{`: tried from every `{`, a long
// run of `{{,` took seconds. A `[...]` set is matched from its last `[`, which gives the same answer, so a
// long run of `[` isn't read to the end from every one.
const GLOB_SYNTAX = /[*?]|\[[^[\]]*\]|(?:^|\})[^{}]*\{[^},]*,[^}]*\}/;
const LONG_PATH_START = /^[\\/]{2}\?[\\/]/;
// A key's words: `excludePatterns` is exclude and patterns, `ignore_files` ignore and files.
const KEY_WORD = /[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g;
// A key that says what to leave out starts with one of these words, whole, and says nothing else but what
// it leaves out: `exclude`, `excludePaths`, `ignore_files`, `skipList`. `skipCache` and `exceptFor` don't.
const LEAVE_OUT_WORDS = new Set([
  "except",
  "exclude",
  "excluded",
  "excludes",
  "ignore",
  "ignored",
  "ignores",
  "omit",
  "skip",
]);
const LEFT_OUT_WORDS = new Set([
  ...["path", "paths", "file", "files", "pattern", "patterns", "glob", "globs"],
  ...["dir", "dirs", "folder", "folders", "directories", "name", "names", "list"],
]);
// A key that says it holds paths or files. A pattern there names the files the read opens.
const PATH_WORDS = new Set(["path", "paths", "pathname", "file", "files", "filename", "filenames", "filepath"]);

// The path a `file:` link names: `file:///srv/.env` and `file://localhost/srv/.env` name `/srv/.env`,
// `file:///C:/proj/.env` names `C:/proj/.env`, and `file://server/share/.env` that server's share.
function filePathOfLink(link) {
  // A query or fragment isn't part of the name; a `#` or `?` in a name is escaped.
  let rest = link.replace(FILE_LINK, "").replace(/[?#].*$/s, "");
  if (rest.startsWith("//")) {
    const host = rest.slice(2).split("/")[0];
    const local = host === "" || host.toLowerCase() === "localhost";
    rest = local ? rest.slice(2 + host.length) : rest;
  }
  if (/^\/[A-Za-z]:[\\/]/.test(rest)) rest = rest.slice(1);
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

// The path a field's value names, as { path, bare }, or null for a value that isn't one.
function pathOfValue(value) {
  if (!value || NOT_ONE_LINE.test(value)) return null;
  if (FILE_LINK.test(value)) return { path: filePathOfLink(value), bare: false };
  if (OTHER_LINK.test(value)) return null;
  return { path: value, bare: !PATH_MARK.test(value) };
}

// What a key says about its value, from its words: "leave out" for `exclude`, `ignore` or `skipFiles`, whose
// values are what not to read, "paths" for `path`, `paths` or `filePath`, or nothing.
function keyMeaning(key) {
  const words = (String(key).match(KEY_WORD) || []).map((word) => word.toLowerCase());
  const [first, ...rest] = words;
  if (LEAVE_OUT_WORDS.has(first) && rest.every((word) => LEFT_OUT_WORDS.has(word))) return "leave out";
  if (words.some((word) => PATH_WORDS.has(word))) return "paths";
  return null;
}

// A glob, `**/*.pem`, is a filter rather than a file the read opens (see namedReadPaths for where it isn't).
// A real file by that exact name, like a Next.js `app/[id]/.env`, is that file.
function isPattern(value, exists) {
  if (!GLOB_SYNTAX.test(value.replace(LONG_PATH_START, ""))) return false;
  return !exists(value);
}

// Without a way to look, no glob-shaped name is taken for a real file.
function noFileLookup() {
  return false;
}

// The files a read names. A read takes its file from a file field: a key whose words say path or file
// (`path`, `filePath`, `paths`, `args.path`), or a `file:` link. When one names a file, the other fields
// name something else (a branch, a repository, a note) and aren't read as paths, however they end. When
// none does, Guard has no schema for the tool, so any field may name it: nested objects and arrays,
// relative and absolute paths. Either way it leaves out what a key says to leave out and patterns that are
// filters (see keyMeaning and isPattern). Each is { path, quiet }. Bare words (`hello`) count only when the
// read names nothing else. A file that isn't there passes quietly when it's a bare word or one of several
// values, since Guard can't tell which one the tool opens. Null when the input nests past
// TOOL_ARGS_MAX_DEPTH.
function namedReadPaths(args, { many = false, exists = noFileLookup } = {}) {
  const found = fieldValues(args, many, exists);
  if (found === null) return null;
  const fromFileFields = found.filter((item) => item.fileField);
  const named = namesAFile(fromFileFields, exists) ? fromFileFields : found;
  return readPaths(named);
}

// Every value of the input that may be a path, as { path, bare, fileField }, or null past
// TOOL_ARGS_MAX_DEPTH.
function fieldValues(args, many, exists) {
  const found = [];
  const pending = [[args, 0, null, false]];
  while (pending.length) {
    const [item, depth, meaning, listed] = pending.pop();
    if (meaning === "leave out") continue;
    if (typeof item === "string") {
      // A link's query (`?version=2`) is gone by now, so only the name is tested for a pattern.
      const named = pathOfValue(item);
      if (!named) continue;
      const fileField = meaning === "paths" || FILE_LINK.test(item);
      const seen = found.find((other) => other.path === named.path);
      if (seen) {
        seen.fileField = seen.fileField || fileField;
        continue;
      }
      // A pattern names the files a read opens under a path key, in its list only on a read of many files.
      // There it's judged by its name.
      const namesFiles = meaning === "paths" && (many || !listed);
      if (!namesFiles && isPattern(named.path, exists)) continue;
      found.push({ ...named, fileField });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    if (depth >= TOOL_ARGS_MAX_DEPTH) return null;
    // An array's items mean what its key says; an object's values what their own keys say.
    const children = Array.isArray(item)
      ? item.map((child) => [child, depth + 1, meaning, true])
      : Object.entries(item).map(([key, child]) => [child, depth + 1, keyMeaning(key), false]);
    // One at a time: spreading a list of a million values would overflow the stack.
    for (const child of children.reverse()) pending.push(child);
  }
  return found;
}

// Whether file fields say where the read goes: a path, or a bare name that's a file here. A bare word that
// isn't one (`id_rsa_link`) doesn't, so the other fields are read too.
function namesAFile(values, exists) {
  return values.some((item) => !item.bare || exists(item.path));
}

// The paths to check among the values, with whether each passes quietly when it isn't there.
function readPaths(values) {
  const paths = values.filter((item) => !item.bare);
  const named = paths.length ? paths : values;
  const quiet = named.length > 1 || !paths.length;
  return named.map((item) => ({ path: item.path, quiet }));
}

module.exports = {
  TOOL_ARGS_MAX_DEPTH,
  ADDON_FILE_READS,
  MCP_FILE_READS,
  MANY_FILE_READS,
  CLAUDE_OPENED_READS,
  CURSOR_DISK_READ,
  FILE_READ_TABLE,
  addOnFileRead,
  namedReadPaths,
};
