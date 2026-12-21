"use strict";
/* global require, module */

const { parseShellArgs } = require("./recursive-read-targets.js");

// ---------- Commands that read files ----------

// The commands that read the files they're given, as the shell check knows them.
const LEGACY_READER_NAMES = [
  "cat|type|Get-Content|less|more|head|tail|grep|sed|awk|base64|xxd|strings|gc|cp|copy|source|tac|nl|od",
  "hexdump|rev|paste|fold|cut|sort|uniq|diff|bat|Select-String|sls|findstr|rg",
  // PowerShell's imports print what they read: `Import-Csv .env` shows each line as a row.
  "Import-Csv|ipcsv|Import-PowerShellDataFile",
].join("|");
// File-byte readers: their argument syntax says which file they open to read, send or archive.
// Use the parsed words for these so a filter, a literal payload or an output name stays just that.
const FILE_OPERAND_READERS = new Map([
  ["curl", curlFiles],
  ["dd", ddFiles],
  ["jq", jqFiles],
  ["tar", tarFiles],
]);
const SHELL_READER_NAMES = [LEGACY_READER_NAMES, ...FILE_OPERAND_READERS.keys()].join("|");
const SHELL_READER_NAME = new RegExp(`^(?:${SHELL_READER_NAMES})$`, "i");
// A blank that isn't a line break.
const LINE_BLANK = "[^\\S\\r\\n\\u2028\\u2029]";
// Words before a reader that run it: `sudo cat`, `cmd /c type`.
const READER_LEAD = `(?:sudo|command|exec|nohup|time|env|cmd(?:\\.exe)?${LINE_BLANK}+\\/c)`;
// A legacy reader's name found anywhere a command could start, even inside quotes, where it may be the text of a
// nested shell such as `ssh host "x; cat .env"`; see secretInParsedShell for how its arguments are read. The
// match ends at the name, so the next search starts there and finds a reader inside this one's words too.
const SHELL_READER_AT = new RegExp(
  `(?:^|[;&|(\`])${LINE_BLANK}*(?:${READER_LEAD}${LINE_BLANK}+"?)*(${LEGACY_READER_NAMES})\\b`,
  "gim",
);
// Where Guard's first shell check ended a reader's words: at any of these, quoted or not.
const SHELL_OLD_STOPS = ";&|)`";
// ---------- Shells inside shells ----------

// cmd's `type` and `copy` glued to what they're given: `type.env`, `copy/b a b`.
const CMD_GLUED_READER = /^(type|copy)([^A-Za-z0-9].*)$/i;

const CURL_AT_FILE = ["d", "data", "data-ascii", "data-binary", "json", "H", "header", "proxy-header"];
const CURL_FORM = ["F", "form"];
const CURL_OPTIONS = {
  shortValues: "AbcCdDeEFHKmoPQrTtuUwxXyYz",
  longValues: [
    ...CURL_AT_FILE.filter((name) => name.length > 1),
    "form",
    "form-string",
    "data-raw",
    "data-urlencode",
    "upload-file",
    "output",
    "url",
    "request",
    "user",
    "user-agent",
    "cookie",
    "cookie-jar",
    "referer",
    "config",
    "resolve",
    "write-out",
  ],
};

function curlFiles(args) {
  const parsed = parseShellArgs(args, CURL_OPTIONS);
  const files = parsed.values("T", "upload-file", "K", "config");
  for (const value of parsed.values(...CURL_AT_FILE)) {
    if (value.startsWith("@")) files.push(value.slice(1));
  }
  for (const value of parsed.values("data-urlencode")) {
    const file = /^[^=@]*@(.+)$/.exec(value);
    if (file) files.push(file[1]);
  }
  for (const value of parsed.values(...CURL_FORM)) {
    const field = /^[^=]+=[@<](.*)$/.exec(value);
    if (!field) continue;
    for (const file of field[1].matchAll(/(?:^|,)(?:"([^"]+)"|([^;,]+))(?:;[^,]*)?(?=,|$)/g)) {
      files.push(file[1] ?? file[2]);
    }
  }
  return files;
}

function ddFiles(args) {
  return args.filter((value) => value.startsWith("if=")).map((value) => value.slice(3));
}

const JQ_VARIABLE_ARGS = /^--(?:arg|argjson|argfile|slurpfile|rawfile)$/;
const JQ_FILE_ARGS = /^--(?:argfile|slurpfile|rawfile)$/;
const JQ_OPTIONS = { shortValues: "fL", longValues: ["from-file", "indent"] };

function jqFiles(args) {
  const files = [];
  const rest = [];
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    if (value === "--") {
      rest.push(...args.slice(at));
      break;
    }
    if (JQ_VARIABLE_ARGS.test(value)) {
      if (JQ_FILE_ARGS.test(value) && args[at + 2] !== undefined) files.push(args[at + 2]);
      at += 2;
    } else rest.push(value);
  }
  const parsed = parseShellArgs(rest, JQ_OPTIONS);
  const filters = parsed.values("f", "from-file");
  const inputs = parsed.has("n", "null-input", "args", "jsonargs") ? [] : parsed.operands.slice(filters.length ? 0 : 1);
  return [...files, ...filters, ...inputs];
}

const TAR_OPTIONS = {
  shortValues: "bCfgIKLTNX",
  longValues: ["file", "directory", "files-from", "exclude", "exclude-from", "use-compress-program", "format"],
};

function tarFiles(args) {
  // tar also takes a first word of option letters without a dash.
  const [first, ...rest] = args;
  const flags = /^[A-Za-z]+$/.test(first ?? "") ? [`-${first}`, ...rest] : args;
  const parsed = parseShellArgs(flags, TAR_OPTIONS);
  const archives = parsed.values("f", "file");
  const archive = archives[archives.length - 1];
  return parsed.has("c", "create") && (archive === undefined || archive === "-") ? parsed.operands : [];
}

module.exports = {
  FILE_OPERAND_READERS,
  SHELL_READER_NAMES,
  SHELL_READER_NAME,
  SHELL_READER_AT,
  SHELL_OLD_STOPS,
  CMD_GLUED_READER,
};
