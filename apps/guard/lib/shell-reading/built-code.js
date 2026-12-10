"use strict";
/* global require, module, Buffer */

const { runPlaces, pipelineStart, languageParts } = require("./run-places.js");
const { hereStringWord } = require("./shell-quoting.js");

// Code a command builds or decodes as it runs and then runs: `iex ('g'+'c .e'+'nv')`,
// `eval "$(echo Y2F0IC5lbnY= | base64 -d)"`, Python's `exec(b64decode(...))`. Only text that's run is
// worked out, so a name made for a plain reader, `cat $(echo LmVudg== | base64 -d)`, is left as it was.

// ---------- Limits ----------

// How much of a group is read to find where it closes, and how long a worked-out text may be.
const GROUP_MAX = 2000;
const BUILT_TEXT_MAX = 4096;
// How many texts one command may give, and how deep a worked-out text is read for more.
const BUILT_TEXTS_MAX = 64;
// How many places that run built code are read in one command, so a long run of them costs no more.
const RUN_SITES_MAX = 32;
const BUILT_DEPTH_MAX = 3;
// A quick look for any place built code is run, so most commands skip the rest.
const MAY_RUN_BUILT =
  /eval|exec|iex|invoke-expression|scriptblock|sh\b|source|\.\s*<\(|\$\(|&\s*[($]|InvokeScript|system|popen|spawn|subprocess|Command|execute|qx|passthru|shell\s+script|System\.cmd/i;

// ---------- Groups and lists ----------

// Where the `)` closing the `(` at `open` is, past quoted text, or -1. A backslash or a backtick escapes
// the next character inside double quotes.
function closingAt(text, open) {
  let depth = 0;
  let quote = null;
  const end = Math.min(text.length, open + GROUP_MAX);
  for (let at = open; at < end; at += 1) {
    const character = text[at];
    if (quote) {
      if (quote === '"' && (character === "\\" || character === "`")) at += 1;
      else if (character === quote) quote = null;
    } else if (character === "'" || character === '"') quote = character;
    else if (character === "(") depth += 1;
    else if (character === ")") {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return -1;
}

// The `(` that opens the group closing at `close`, read backwards without quotes, or -1.
function openingAt(text, close) {
  let depth = 0;
  for (let at = close; at >= Math.max(0, close - GROUP_MAX); at -= 1) {
    if (text[at] === ")") depth += 1;
    else if (text[at] === "(") {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return -1;
}

// The places in `text` outside quotes and brackets where `separator` matches, as a sticky pattern.
function topLevelMatches(text, separator) {
  const found = [];
  let depth = 0;
  let quote = null;
  for (let at = 0; at < text.length; at += 1) {
    const character = text[at];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"') quote = character;
    else if ("([{".includes(character)) depth += 1;
    else if (")]}".includes(character)) depth -= 1;
    else if (depth === 0) {
      separator.lastIndex = at;
      const match = separator.exec(text);
      if (match) found.push({ at, length: match[0].length });
    }
  }
  return found;
}

// `text` split where `separator` matches at its top level.
function splitTopLevel(text, separator) {
  const parts = [];
  let from = 0;
  for (const { at, length } of topLevelMatches(text, separator)) {
    if (at < from) continue;
    parts.push(text.slice(from, at));
    from = at + length;
  }
  parts.push(text.slice(from));
  return parts;
}

// The first matches of a global pattern where the text runs (see runPlaces), up to RUN_SITES_MAX.
function firstMatches(text, pattern, keep = () => true) {
  const runsAt = runPlaces(text);
  const matches = [];
  for (const match of text.matchAll(pattern)) {
    if (!runsAt(match.index) || !keep(match)) continue;
    matches.push(match);
    if (matches.length >= RUN_SITES_MAX) break;
  }
  return matches;
}

function withoutOuterParentheses(text) {
  let inner = text.trim();
  while (inner.startsWith("(") && closingAt(inner, 0) === inner.length - 1) inner = inner.slice(1, -1).trim();
  return inner;
}

// ---------- PowerShell's values ----------

const POWERSHELL_PLUS = /\+/y;
const POWERSHELL_COMMA = /,/y;
const POWERSHELL_FORMAT = /\s-f\s/iy;
const POWERSHELL_SINGLE = /^'((?:[^']|'')*)'$/;
// A double-quoted string with nothing PowerShell would expand in it.
const POWERSHELL_DOUBLE = /^"([^"$`]*)"$/;
const POWERSHELL_CHAR = /^\[char\]\s*(\d{1,5})$/i;
const POWERSHELL_VARIABLE = /^\$(\w+)$/;
const POWERSHELL_JOIN = /^-join\s*([\s\S]+)$/i;
const ENCODING_GET_STRING = String.raw`\[(?:System\.)?Text\.Encoding\]::(UTF8|ASCII|Unicode)\.GetString`;
const FROM_BASE64 = String.raw`\[(?:System\.)?Convert\]::FromBase64String`;
const POWERSHELL_BASE64 = new RegExp(String.raw`^${ENCODING_GET_STRING}\(\s*${FROM_BASE64}\(([\s\S]+)\)\s*\)$`, "i");
const POWERSHELL_CONCAT = /^\[(?:System\.)?String\]::Concat\(([\s\S]*)\)$/i;
const POWERSHELL_REPLACE_CALL = /\.Replace$/i;

// The string a PowerShell expression makes, when it's built only from strings: quoted pieces joined with `+`,
// `[char]46`, `-join`, `-f`, Base64 decoded with [Convert], and variables set that way. Null otherwise.
function powershellValue(expression, variables, depth = 0) {
  if (depth > 8) return null;
  const text = withoutOuterParentheses(expression);
  const single = POWERSHELL_SINGLE.exec(text);
  if (single) return single[1].replace(/''/g, "'");
  const double = POWERSHELL_DOUBLE.exec(text);
  if (double) return double[1];
  const character = POWERSHELL_CHAR.exec(text);
  if (character) return String.fromCharCode(Number(character[1]));
  const variable = POWERSHELL_VARIABLE.exec(text);
  if (variable) return variables.get(variable[1].toLowerCase()) ?? null;
  const decoded = POWERSHELL_BASE64.exec(text);
  if (decoded) return powershellBase64(decoded, variables, depth);
  const join = POWERSHELL_JOIN.exec(text);
  if (join) return joinedValues(splitTopLevel(withoutOuterParentheses(join[1]), POWERSHELL_COMMA), variables, depth);
  const concat = POWERSHELL_CONCAT.exec(text);
  if (concat) return joinedValues(splitTopLevel(concat[1], POWERSHELL_COMMA), variables, depth);
  const replaced = replacedValue(text, variables, depth);
  if (replaced !== undefined) return replaced;
  const format = topLevelMatches(text, POWERSHELL_FORMAT);
  if (format.length === 1) return formattedValue(text, format[0], variables, depth);
  const pieces = splitTopLevel(text, POWERSHELL_PLUS);
  if (pieces.length > 1) return joinedValues(pieces, variables, depth);
  return null;
}

function joinedValues(pieces, variables, depth) {
  const values = pieces.map((piece) => powershellValue(piece, variables, depth + 1));
  return values.includes(null) ? null : values.join("");
}

// `'{0}{1}' -f 'gc .e','nv'`.
function formattedValue(text, { at, length }, variables, depth) {
  const template = powershellValue(text.slice(0, at), variables, depth + 1);
  const values = splitTopLevel(text.slice(at + length), POWERSHELL_COMMA).map((piece) =>
    powershellValue(piece, variables, depth + 1),
  );
  if (template === null || values.includes(null)) return null;
  return template.replace(/\{(\d+)\}/g, (_, index) => values[Number(index)] ?? "");
}

// `'gc .exx'.Replace('xx','nv')`: undefined when the text isn't a Replace call, null when its parts aren't
// strings.
function replacedValue(text, variables, depth) {
  if (!text.endsWith(")")) return undefined;
  const open = openingAt(text, text.length - 1);
  if (open <= 0 || !POWERSHELL_REPLACE_CALL.test(text.slice(0, open))) return undefined;
  const receiver = powershellValue(text.slice(0, open - ".Replace".length), variables, depth + 1);
  const parts = splitTopLevel(text.slice(open + 1, -1), POWERSHELL_COMMA);
  if (receiver === null || parts.length !== 2) return null;
  const [from, to] = parts.map((part) => powershellValue(part, variables, depth + 1));
  if (from === null || to === null || from === "") return null;
  return receiver.split(from).join(to);
}

function powershellBase64(match, variables, depth) {
  const encoded = powershellValue(match[2], variables, depth + 1);
  if (encoded === null || !/^[A-Za-z0-9+/=\s]+$/.test(encoded)) return null;
  return Buffer.from(encoded, "base64").toString(/^unicode$/i.test(match[1]) ? "utf16le" : "utf8");
}

// Each `$name = …` the command sets to a string it builds, in the order they're set.
const POWERSHELL_SET = /\$(\w+)\s*=\s*([^;\r\n]+)/g;

function powershellVariables(command) {
  const variables = new Map();
  for (const match of command.matchAll(POWERSHELL_SET)) {
    const value = powershellValue(match[2], variables);
    if (value !== null) variables.set(match[1].toLowerCase(), value);
  }
  return variables;
}

// ---------- PowerShell's runs ----------

// iex or Invoke-Expression given a group or a variable, also when it's found by `& (gcm iex)`, a scriptblock
// made from a string, `$ExecutionContext.InvokeCommand.InvokeScript(…)`, and pwsh's -Command given a group.
const IEX = String.raw`(?:iex|Invoke-Expression)`;
const IEX_FOUND = String.raw`&\s*\(\s*(?:gcm|Get-Command)\s+${IEX}\s*\)`;
const IEX_RUN = String.raw`(?<![\w-])(?:${IEX}(?:\s+-C(?:ommand)?)?|${IEX_FOUND})\s*(?=[($])`;
const SCRIPTBLOCK_RUN = String.raw`\[scriptblock\]::Create\s*(?=\()`;
const INVOKE_SCRIPT_RUN = String.raw`\$ExecutionContext\.InvokeCommand\.(?:InvokeScript|NewScriptBlock)\s*(?=\()`;
const PWSH_NAME = String.raw`(?<![\w-])(?:pwsh|powershell)(?:\.exe)?`;
const PWSH_GROUP_RUN = String.raw`${PWSH_NAME}(?:\s+-\w+)*?\s+-c(?:ommand)?\s+(?=\()`;
const POWERSHELL_RUNS = new RegExp([IEX_RUN, SCRIPTBLOCK_RUN, INVOKE_SCRIPT_RUN, PWSH_GROUP_RUN].join("|"), "gi");
// A value piped into iex: `('g'+'c .e'+'nv') | iex`, `"gc .e" + "nv" | iex`, `| & (gcm iex)`, and into a
// loop that runs each value, `| ForEach-Object { iex $_ }`.
const POWERSHELL_PIPED_RUN = new RegExp(
  String.raw`\|\s*(?:${IEX}(?![\w-])|${IEX_FOUND}|(?:ForEach-Object|foreach|%)\s*\{\s*${IEX}\s+\$_\s*\})`,
  "gi",
);
// The call operator given a name it builds: `& ('g'+'c') .env`, `& $c .env`. Not `&&`.
const POWERSHELL_CALL = /(?<![\w&-])&(?!&)\s*(?=[($])/g;
// A built name a command can have, with nothing to run in it.
const POWERSHELL_COMMAND_NAME = /^[\w.\\/:-]+$/;

function powershellRuns(command) {
  const expressions = [];
  for (const match of firstMatches(command, POWERSHELL_RUNS)) {
    const from = match.index + match[0].length;
    if (command[from] === "$") {
      expressions.push(/^\$\w+/.exec(command.slice(from))[0]);
      continue;
    }
    const close = closingAt(command, from);
    if (close > from) expressions.push(command.slice(from, close + 1));
  }
  for (const match of firstMatches(command, POWERSHELL_PIPED_RUN)) {
    const piped = pipedValue(command, match.index);
    if (piped) expressions.push(piped);
  }
  const called = powershellCalls(command);
  if (!expressions.length && !called.length) return [];
  const variables = powershellVariables(command);
  const texts = expressions.map((expression) => powershellValue(expression, variables));
  for (const { expression, rest } of called) {
    const name = powershellValue(expression, variables);
    if (name !== null && POWERSHELL_COMMAND_NAME.test(name)) texts.push(name + rest);
  }
  return texts.filter((text) => text !== null);
}

// Each `&` given a group or a variable, with the rest of its command: up to the next `;`, `|` or line, and
// before a quote left open, where the command sat in a quote run by `pwsh -Command "…"`.
function powershellCalls(command) {
  const calls = [];
  for (const match of firstMatches(command, POWERSHELL_CALL)) {
    const from = match.index + match[0].length;
    const end =
      command[from] === "$" ? from + /^\$\w*/.exec(command.slice(from))[0].length : closingAt(command, from) + 1;
    if (end <= from + 1) continue;
    let rest = /^[^;|\n]*/.exec(command.slice(end))[0];
    for (const quote of ['"', "'"]) {
      if (rest.split(quote).length % 2 === 0) rest = rest.slice(0, rest.lastIndexOf(quote));
    }
    calls.push({ expression: command.slice(from, end), rest });
  }
  return calls;
}

// The text piped into iex at `pipe`: a group just before it, or the pipeline's start up to it.
function pipedValue(command, pipe) {
  const before = command.slice(0, pipe).trimEnd();
  if (!before.endsWith(")")) return before.slice(pipelineStart(before, before.length));
  const open = openingAt(before, before.length - 1);
  return open >= 0 ? before.slice(open) : null;
}

// ---------- Bash's decoded text ----------

// A word of a decoding pipeline: quoted with nothing to expand, or plain letters, digits and `.-/=+:,%@_`.
// A backslash inside double quotes stays, as Bash keeps it before most characters: `"\x63"`.
const PIPELINE_WORD = /\s*(?:'([^']*)'|"((?:[^"$`\\]|\\[^"$`\\\n])*)"|([\w.\-/=+:,%@]+)|(<<<))/y;
const BASE64_TEXT = /^[A-Za-z0-9+/=\s]+$/;
const HEX_TEXT = /^[0-9A-Fa-f\s]+$/;

// A pipeline stage's words, or null when the shell would expand any of it.
function pipelineWords(stage) {
  const words = [];
  PIPELINE_WORD.lastIndex = 0;
  let at = 0;
  const text = stage.trimEnd();
  while (at < text.length) {
    PIPELINE_WORD.lastIndex = at;
    const match = PIPELINE_WORD.exec(text);
    if (!match) return null;
    words.push(match[1] ?? match[2] ?? match[3] ?? match[4]);
    at = PIPELINE_WORD.lastIndex;
  }
  return words;
}

// What `printf` prints for a format and its values, `%s` only, with its `\n`, `\xHH` and octal escapes.
function printfValue(format, values) {
  let next = 0;
  const filled = format.replace(/%s/g, () => values[next++] ?? "");
  return filled
    .replace(/\\n/g, "\n")
    .replace(/\\x([0-9A-Fa-f]{1,2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\(0?[0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
}

// What `tr` makes of its input with two sets of letters, as rot13 is written: `tr 'a-z' 'n-za-m'`.
function trValue(input, from, to) {
  const sources = trSet(from);
  const targets = trSet(to);
  if (!sources || !targets || !targets.length) return null;
  const map = new Map(sources.map((character, index) => [character, targets[Math.min(index, targets.length - 1)]]));
  return [...input].map((character) => map.get(character) ?? character).join("");
}

// The character classes a tr set may name, as the ranges they stand for.
const TR_CLASSES = { "[:upper:]": "A-Z", "[:lower:]": "a-z", "[:digit:]": "0-9" };

// A tr set's characters, with its ranges and classes spelled out. A bracket outside a class stands for
// itself, so `[a-z]` maps `[` and `]` to the brackets of `[n-za-m]`. Null for another class or an escape.
function trSet(written) {
  const set = written.replace(/\[:\w+:\]/g, (name) => TR_CLASSES[name] ?? name);
  if (/\\|\[[:=]|\[.\*/.test(set)) return null;
  const characters = [];
  for (let at = 0; at < set.length; at += 1) {
    if (set[at + 1] === "-" && at + 2 < set.length) {
      for (let code = set.charCodeAt(at); code <= set.charCodeAt(at + 2); code += 1) {
        characters.push(String.fromCharCode(code));
      }
      at += 2;
    } else characters.push(set[at]);
  }
  return characters;
}

// RFC 4648's Base32, as `base32 -d` reads it. Null when the text isn't Base32.
function base32Value(input) {
  const text = input.replace(/\s|=+$/g, "").toUpperCase();
  if (!/^[A-Z2-7]*$/.test(text)) return null;
  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const character of text) bits += ALPHABET.indexOf(character).toString(2).padStart(5, "0");
  const bytes = bits.match(/.{8}/g) || [];
  return Buffer.from(bytes.map((byte) => parseInt(byte, 2))).toString("utf8");
}

function base64Value(input) {
  return BASE64_TEXT.test(input) ? Buffer.from(input, "base64").toString("utf8") : null;
}

const DECODE_OPTION = /^(?:-[di]*d[di]*|--decode|-D)$/;

// What a decoding step makes of its input: base64 -d, base32 -d, `openssl base64 -d`, `python3 -m base64
// -d`, tr, rev, xxd -r -p. Null for any other step.
function decodedBy(words, input) {
  const [name, ...options] = words;
  const decodes = options.some((option) => DECODE_OPTION.test(option));
  if (name === "base64" && decodes) return base64Value(input);
  if (name === "base32" && decodes) return base32Value(input);
  const openssl = name === "openssl" && /^(?:base64|enc)$/.test(options[0] ?? "") && options.includes("-d");
  if (openssl) return base64Value(input);
  const pythonModule = /^python[\d.]*$/.test(name) && options[0] === "-m" && options[1] === "base64";
  if (pythonModule && options.slice(2).some((option) => DECODE_OPTION.test(option))) return base64Value(input);
  if (name === "tr" && options.length === 2) return trValue(input, options[0], options[1]);
  if (name === "rev" && options.length === 0) {
    return input
      .split("\n")
      .map((line) => [...line].reverse().join(""))
      .join("\n");
  }
  const xxdReverse = name === "xxd" && options.join("").replace(/-/g, "").split("").sort().join("") === "pr";
  if (xxdReverse && HEX_TEXT.test(input)) return Buffer.from(input.replace(/\s/g, ""), "hex").toString("utf8");
  return null;
}

// The text a pipeline that decodes a literal prints: `echo Y2F0IC5lbnY= | base64 -d`, `printf 'cat .e%s'
// nv`, `base64 -d <<< Y2F0IC5lbnY=`. Null when any stage isn't one of these.
function pipelineValue(pipeline) {
  const stages = pipeline.split("|").map(pipelineWords);
  if (stages.some((words) => !words || !words.length)) return null;
  const start = decodingStart(stages);
  if (!start) return null;
  let { text } = start;
  for (const step of start.steps) {
    text = decodedBy(step, text.trim());
    if (text === null) return null;
  }
  return text;
}

// The text a pipeline starts from, and the steps that decode it: echo's or printf's words, or a here-string
// given to the first step.
function decodingStart([first, ...rest]) {
  if (first[0] === "echo") {
    const text = first
      .slice(1)
      .filter((word) => !/^-[neE]+$/.test(word))
      .join(" ");
    return { text, steps: rest };
  }
  if (first[0] === "printf" && first.length > 1) return { text: printfValue(first[1], first.slice(2)), steps: rest };
  const hereString = first.indexOf("<<<");
  if (hereString < 0 || hereString !== first.length - 2) return null;
  return { text: first[first.length - 1], steps: [first.slice(0, -2), ...rest] };
}

// ---------- Bash's runs ----------

// The runs read first: eval or `sh -c` given a substitution, source given a process's output, and a pipeline
// piped into `sh` or `bash -s`. Each has its own RUN_SITES_MAX, so the forms read later can't use it up.
const FIRST_BASH_RUNS = new RegExp(
  String.raw`(?<![\w-])(?:(?:eval|(?:ba|z|da|k)?sh\s+-c)\s+"?(?=\$\(|${"`"})|(?:source|\.)\s+(?=<\())`,
  "g",
);
const FIRST_PIPED_TO_SHELL = /\|\s*(?:[\w./-]*\/)?(?:ba|z|da|k)?sh(?:\s+-s?)?\s*(?=$|[;&)\n])/g;

// Runs read after every other built text, so a long run of harmless ones can't take the places the others
// need, nor the sites the first runs are found at. The wider forms of those: eval or a shell's -c given a
// substitution (`bash -lc "$(…)"`), source or a shell given a process's output (`bash -x <(…)`).
const SHELL = String.raw`(?:ba|z|da|k|mk|a|fi)?sh`;
// The letters before a shell's first c leave c out, so a long run of c is read once.
const SUBSTITUTION_RUN = String.raw`(?:eval|${SHELL}\s+-[A-Zabd-z]*c[A-Za-z]*)\s+"?(?=\$\(|${"`"})`;
const PROCESS_SOURCE = String.raw`(?:source|\.|${SHELL}(?:\s+-[A-Za-z]+)*)\s+(?=<\()`;
const BASH_RUNS = new RegExp(String.raw`(?<![\w-])(?:${SUBSTITUTION_RUN}|${PROCESS_SOURCE})`, "g");
// A bare substitution standing where a command's name goes, `$(echo Y2F0IC5lbnY= | base64 -d)`. The
// separator before it is matched, not looked back for, so a long run of spaces is read once.
const SUBSTITUTION_AS_COMMAND = /(?:^|[;&|\n])[^\S\n]*(?=\$\()/g;
// `source /dev/stdin` given a here-string of a substitution, `. /dev/stdin <<< "$(…)"`. A shell given
// one, `bash -s <<< "$(…)"`, or a plain one, `bash <<< 'cat .env'`, is found by hereStringSites.
const STDIN_SOURCE_RUN = /(?<![\w-])(?:source|\.)\s+\/dev\/stdin\s*<<<\s*"?(?=\$\()/g;
// A pipeline piped into a shell that runs what it reads: `… | sh`, `… | bash -s`, `| sudo bash`, `| busybox
// sh`, `| /usr/bin/env bash`, and xargs handing each line to `sh -c '{}'`.
const PIPED_SHELL_NAME = String.raw`(?:sudo\s+|busybox\s+|(?:[\w./-]*\/)?env\s+)?(?:[\w./-]*\/)?${SHELL}`;
const PIPED_XARGS = String.raw`xargs\s+(?:-\S+\s+)*?-I\s*(\S+)\s+${SHELL}\s+-c\s+(['"]?)\1\2`;
const PIPED_TO_SHELL = new RegExp(
  String.raw`\|\s*(?:${PIPED_SHELL_NAME}(?:\s+-[A-Za-z]*)*|${PIPED_XARGS})\s*(?=$|[;&)\n])`,
  "g",
);
// eval of a variable set to a substitution: `x=$(…); eval "$x"`.
const EVAL_VARIABLE = /(?<![\w-])eval\s+"?\$\{?(\w+)\}?"?/g;

function bashRuns(command) {
  const pipelines = substitutionsAt(command, FIRST_BASH_RUNS);
  pipelines.push(...pipedToShell(command, FIRST_PIPED_TO_SHELL));
  return pipelines.map(pipelineValue).filter((text) => text !== null);
}

// The pipeline before each place the pattern finds it piped into a shell.
function pipedToShell(command, pattern) {
  const pipelines = [];
  for (const match of firstMatches(command, pattern)) {
    const before = command.slice(0, match.index);
    const start = Math.max(before.lastIndexOf(";"), before.lastIndexOf("&"), before.lastIndexOf("\n"));
    pipelines.push(before.slice(start + 1));
  }
  return pipelines;
}

// The pipeline inside each substitution or backtick text that starts where the pattern matches.
function substitutionsAt(command, pattern, keep) {
  return firstMatches(command, pattern, keep)
    .map((match) => substitutionAt(command, match.index + match[0].length))
    .filter((text) => text !== null);
}

// The pipeline inside the substitution or backtick text that starts at `from`, or null.
function substitutionAt(command, from) {
  if (command[from] === "`") {
    const close = command.indexOf("`", from + 1);
    return close > from ? command.slice(from + 1, close) : null;
  }
  const open = from + 1;
  const close = closingAt(command, open);
  return close > open ? command.slice(open + 1, close) : null;
}

// What the runs read last give the shell: the decoded text of a wider run, a bare substitution or a
// here-string, and a plain here-string's own text. A text the first runs gave too is read once.
function lateBashRuns(command) {
  const pipelines = substitutionsAt(command, BASH_RUNS);
  pipelines.push(...pipedToShell(command, PIPED_TO_SHELL));
  pipelines.push(...evaluatedVariables(command));
  pipelines.push(...substitutionsAt(command, SUBSTITUTION_AS_COMMAND));
  pipelines.push(...substitutionsAt(command, STDIN_SOURCE_RUN));
  const sites = hereStringSites(command);
  for (const site of sites) {
    const from = command[site.end] === '"' ? site.end + 1 : site.end;
    if (command.startsWith("$(", from)) pipelines.push(substitutionAt(command, from));
  }
  const decoded = pipelines
    .filter((text) => text !== null)
    .map(pipelineValue)
    .filter((text) => text !== null);
  const settings = sites.length ? variableSettings(command) : [];
  const hereStrings = sites.flatMap((site) => {
    const known = knownBefore(settings, site.index);
    return hereStringReadings(command, site.end, known);
  });
  return decoded.concat(hereStrings);
}

// A variable in a here-string may be empty, or set by the command to a blank or a `;` that splits the word
// there (`x=' '; bash <<< 'cat .env'$x'.example'` reads `.env`). Guard can't see its value, so the word is
// read each way, and each different reading is checked. Null cuts the word at its first variable. A reading
// over the cap on a built text keeps its first part, so padding can't get it dropped unread.
const VARIABLE_READINGS = ["", " ", ";", null];

function hereStringReadings(command, start, known = null) {
  const readings = VARIABLE_READINGS.flatMap((variableAs) => [
    hereStringWord(command, start, variableAs),
    knownReading(command, start, variableAs, known),
  ])
    .filter((text) => text !== null)
    .map(firstPart)
    .map((text) => withExported(text, known));
  return [...new Set(readings)];
}

// The word read again with the values the command set earlier filled in (see knownBefore). It's read as well
// as the ways above, not instead, so a value read wrong can't let through what they stop.
function knownReading(command, start, variableAs, known) {
  if (!known || !known.values.size) return null;
  return hereStringWord(command, start, variableAs, known.values);
}

// ---------- Variables set before a here-string ----------

// A command that only sets variables, alone or after `export` or `declare`, gives them values a here-string
// later in the same command reads, as Guard's plain reading follows them (see noteAssignments):
// `x=.env; bash <<< "cat $x"`. A value with a `$`, a backtick or a group in it isn't known.
const COMMAND_START = /(?:^|[;&|\n(){])[^\S\n]*/g;
const DECLARE_WORD = /(export|declare|typeset|local|readonly)((?:[^\S\n]+-[A-Za-z]+)*)[^\S\n]+/y;
const ASSIGNMENT = /([A-Za-z_]\w*)=((?:[^\s;&|<>()'"\\]|\\.|'[^']*'|"(?:[^"\\]|\\.)*")*)/y;
const DECLARED_NAME = /([A-Za-z_]\w*)(?=[\s;&|)}]|$)/y;
const ASSIGNMENTS_GAP = /[^\S\n]+/y;
const ASSIGNMENTS_END = /[^\S\n]*(?:$|[;&|\n)}])/y;

// Each variable a command sets or exports, where it does: `{ at, name, value, exported }`. A null value is
// one Guard can't know, and an undefined one leaves the value as it was (`export x`).
function variableSettings(command) {
  const settings = [];
  for (const start of command.matchAll(COMMAND_START)) {
    settings.push(...commandSettings(command, start.index + start[0].length));
  }
  return settings;
}

// What the command at `at` sets, when it only sets variables. One that sets them for a command it runs,
// `x=.env bash`, sets nothing here.
function commandSettings(command, at) {
  DECLARE_WORD.lastIndex = at;
  const declare = DECLARE_WORD.exec(command);
  const exported = Boolean(declare) && (declare[1] === "export" || /-[A-Za-z]*x/.test(declare[2]));
  let from = declare ? DECLARE_WORD.lastIndex : at;
  const settings = [];
  while (from < command.length) {
    const setting = settingAt(command, from, exported);
    if (!setting && !declare) return [];
    if (!setting) break;
    settings.push(setting);
    if (setting.value === null) return settings;
    ASSIGNMENTS_END.lastIndex = setting.end;
    if (ASSIGNMENTS_END.test(command)) return settings;
    ASSIGNMENTS_GAP.lastIndex = setting.end;
    if (!ASSIGNMENTS_GAP.test(command)) return declare ? settings : [];
    from = ASSIGNMENTS_GAP.lastIndex;
  }
  return settings;
}

// The assignment at `at` (`x=.env`, `x=".env"`), or a name alone after `export`.
function settingAt(command, at, exported) {
  ASSIGNMENT.lastIndex = at;
  const set = ASSIGNMENT.exec(command);
  if (set) {
    const end = ASSIGNMENT.lastIndex;
    const plain = !/[$`]/.test(set[2]) && !/[$`(]/.test(command[end] ?? "");
    const value = plain ? (hereStringWord(set[2], 0) ?? "") : null;
    return { at, end, name: set[1], value, exported };
  }
  if (!exported) return null;
  DECLARED_NAME.lastIndex = at;
  const name = DECLARED_NAME.exec(command);
  return name ? { at, end: DECLARED_NAME.lastIndex, name: name[1], value: undefined, exported } : null;
}

// The values and exported names the settings before `index` leave.
function knownBefore(settings, index) {
  const values = new Map();
  const exported = new Set();
  for (const setting of settings) {
    if (setting.at >= index) break;
    if (setting.value === null) values.delete(setting.name);
    else if (setting.value !== undefined) values.set(setting.name, setting.value);
    if (setting.exported) exported.add(setting.name);
  }
  return { values, exported };
}

// A shell reads an exported variable in its own script too: `export x=.env; bash <<< 'cat $x'`. Each one
// the text names is set before it, so the text is read with its value followed.
const NAMED_VARIABLE = /\$\{?([A-Za-z_]\w*)/g;

function withExported(text, known) {
  if (!known || !known.exported.size) return text;
  const named = new Set([...text.matchAll(NAMED_VARIABLE)].map((match) => match[1]));
  const sets = [];
  for (const name of named) {
    if (!known.exported.has(name) || !known.values.has(name)) continue;
    const value = known.values.get(name).replace(/'/g, "'\\''");
    sets.push(`${name}='${value}'; `);
  }
  return sets.join("") + text;
}

const WORD_BREAKS = [" ", "\t", "\n", ";"];

// A long reading's first part ends at its last break, so a cut can't turn `.env.example` into `.env`.
function firstPart(text) {
  if (text.length <= BUILT_TEXT_MAX) return text;
  const cut = text.slice(0, BUILT_TEXT_MAX);
  const lastBreak = Math.max(...WORD_BREAKS.map((mark) => cut.lastIndexOf(mark)));
  return lastBreak > 0 ? cut.slice(0, lastBreak) : cut;
}

// ---------- A shell's words before its here-string ----------

// A name after a dot is a file, like `script.sh`, not the shell.
const SHELL_NAME = new RegExp(String.raw`(?<![\w.-])${SHELL}`, "g");
// The words run over spaces, tabs and a `\`-newline. A plain newline ends the command.
const WORD_GAP = /(?:[^\S\n]|\\\n)+/y;
const TARGET_GAP = /(?:[^\S\n]|\\\n)*/y;
// A word ends at a blank or at one of these, outside quotes and substitutions.
const WORD_END = new Set([";", "&", "|", "<", ">", "(", ")"]);
// A run of plain characters in a word, read in one step.
const PLAIN_RUN = /[^\s;&|<>()'"`$\\]+/y;
// A plain variable as one part of a word: `$x`, `$1`, `$@`.
const VARIABLE_PART = /\$(?:[A-Za-z_]\w*|[\d@*#?$!-])/y;
// A redirect's operator, with its file number: `2>`, `>>`, `>&`, `&>`, `<`. Not `<<`, `<<<`, `<(` or `>(`.
const REDIRECT = /(\d*)(?:&>>?|<&|>&|<>|>>|>\||<(?![<(])|>(?!\())/y;
const HERE_STRING_START = /\s*<<<\s*/y;

// Each place a shell is given a here-string it runs as the script, where the text runs, up to
// RUN_SITES_MAX. A site keeps where the here-string's own word starts (`end`). Every shell name is
// tried, so one turned down doesn't hide the next. The end of a run of words is kept for each word
// in it, and so is the answer read from each word, so a long run with many shell names in it is
// read once, not once for each.
function hereStringSites(command) {
  const runsAt = runPlaces(command);
  const runEnds = new Map();
  const answers = new Map();
  const skips = new Map();
  const sites = [];
  for (const name of command.matchAll(SHELL_NAME)) {
    const wordsFrom = name.index + name[0].length;
    HERE_STRING_START.lastIndex = wordRunEnd(command, wordsFrom, runEnds);
    if (!HERE_STRING_START.test(command)) continue;
    if (!runsAt(name.index) || !readsHereString(command, wordsFrom, answers, skips)) continue;
    sites.push({ index: name.index, end: HERE_STRING_START.lastIndex });
    if (sites.length >= RUN_SITES_MAX) break;
  }
  return sites;
}

// Where the run of words after `from` ends. Each word start it passes is kept in runEnds with that end.
function wordRunEnd(command, from, runEnds) {
  const passed = [];
  let end = from;
  for (let word = nextShellWord(command, from); word; word = nextShellWord(command, word.end)) {
    if (runEnds.has(word.start)) {
      end = runEnds.get(word.start);
      break;
    }
    passed.push(word.start);
    end = word.end;
  }
  for (const start of passed) runEnds.set(start, end);
  return end;
}

// The word or redirect after the gap at `from`, or null where the run of words ends. A redirect may
// follow a word with no gap (`-x>log`).
function nextShellWord(command, from) {
  WORD_GAP.lastIndex = from;
  const gap = WORD_GAP.test(command);
  const start = gap ? WORD_GAP.lastIndex : from;
  const redirect = redirectAt(command, start, gap);
  if (redirect) return redirect;
  if (!gap) return null;
  const end = shellWordEnd(command, start);
  if (end === start) return null;
  return { start, end, text: command.slice(start, end) };
}

// A redirect and its file at `start`, like `2>/dev/null` or `2>&1`, or null. Bash reads a file number
// only as a word of its own, so after no gap the digits belong to the word before (`sh2>x` isn't sh).
function redirectAt(command, start, afterGap) {
  REDIRECT.lastIndex = start;
  const operator = REDIRECT.exec(command);
  if (!operator || (operator[1] && !afterGap)) return null;
  TARGET_GAP.lastIndex = REDIRECT.lastIndex;
  TARGET_GAP.test(command);
  const fileStart = TARGET_GAP.lastIndex;
  const end = shellWordEnd(command, fileStart);
  if (end === fileStart) return null;
  return { start, end, text: command.slice(start, end), redirect: true };
}

// Where the shell word at `start` ends. It may join plain text, quotes, variables, `$'…'` and
// substitutions: `$( )`, backticks and `${…}`. One left open ends the word before it.
function shellWordEnd(command, start) {
  let at = start;
  while (at < command.length) {
    PLAIN_RUN.lastIndex = at;
    if (PLAIN_RUN.test(command)) at = PLAIN_RUN.lastIndex;
    const character = command[at];
    if (at >= command.length || /\s/.test(character) || WORD_END.has(character)) break;
    // A `\`-newline is a gap between words, as WORD_GAP reads it.
    if (character === "\\" && command[at + 1] === "\n") break;
    const partEnd = wordPartEnd(command, at);
    if (partEnd < 0) break;
    at = partEnd;
  }
  return at;
}

// Where the part of a word at `at` ends, or -1 when it's left open.
function wordPartEnd(command, at) {
  const character = command[at];
  if (character === "\\") return Math.min(at + 2, command.length);
  if (character === "'") return quoteEnd(command, at, "'");
  if (character === '"') return doubleQuoteEnd(command, at);
  if (character === "`") return quoteEnd(command, at, "`");
  if (character === "$") return dollarEnd(command, at);
  return at + 1;
}

// The end of a `'…'`, a backtick or a flat `"…"` part, past its closing mark, or -1. A backslash escapes
// the next character in a backtick or double quotes.
function quoteEnd(command, open, mark) {
  for (let at = open + 1; at < command.length; at += 1) {
    if (mark !== "'" && command[at] === "\\") at += 1;
    else if (command[at] === mark) return at + 1;
  }
  return -1;
}

// The end of a `"…"` part, past substitutions inside it, or -1. A `$'` in double quotes is plain text.
function doubleQuoteEnd(command, open) {
  let at = open + 1;
  while (at < command.length) {
    const character = command[at];
    if (character === '"') return at + 1;
    const opensGroup = character === "$" && (command[at + 1] === "(" || command[at + 1] === "{");
    if (character === "\\") at += 2;
    else if (character === "`") at = quoteEnd(command, at, "`");
    else if (opensGroup) at = dollarEnd(command, at);
    else at += 1;
    if (at < 0) return -1;
  }
  return -1;
}

// The end of a part that starts with `$`: `$( )`, `$(( ))`, `${…}`, `$'…'` or a plain variable. A
// lone `$` is a plain character.
function dollarEnd(command, at) {
  const next = command[at + 1];
  if (next === "(") {
    const close = closingAt(command, at + 1);
    return close < 0 ? -1 : close + 1;
  }
  if (next === "{") return bracedEnd(command, at + 1);
  if (next === "'") return ansiQuoteEnd(command, at + 1);
  VARIABLE_PART.lastIndex = at;
  return VARIABLE_PART.test(command) ? VARIABLE_PART.lastIndex : at + 1;
}

// The end of a `${…}`, past nested ones, quotes and `$( )` inside, or -1. It is read in one pass, up to
// GROUP_MAX characters, so a long run of nested ones can't go deep.
function bracedEnd(command, open) {
  let depth = 0;
  const end = Math.min(command.length, open + GROUP_MAX);
  let at = open;
  while (at < end) {
    const character = command[at];
    if (character === "{") depth += 1;
    if (character === "}") depth -= 1;
    if (depth === 0) return at + 1;
    at = bracedPartEnd(command, at);
    if (at < 0) return -1;
  }
  return -1;
}

// The end of one part inside a `${…}`, or -1. Its quotes are read flat, without what's inside them.
function bracedPartEnd(command, at) {
  const character = command[at];
  if (character === "\\") return at + 2;
  if (character === "'" || character === "`") return quoteEnd(command, at, character);
  if (character === '"') return quoteEnd(command, at, '"');
  if (character === "$" && command[at + 1] === "(") {
    const close = closingAt(command, at + 1);
    return close < 0 ? -1 : close + 1;
  }
  return at + 1;
}

// The end of a `$'…'` part, where a backslash escapes the next character, or -1.
function ansiQuoteEnd(command, open) {
  for (let at = open + 1; at < command.length; at += 1) {
    if (command[at] === "\\") at += 1;
    else if (command[at] === "'") return at + 1;
  }
  return -1;
}

// The next word Bash passes to the shell. Bash takes redirects out of the words, so they are passed over.
// The word found is kept in `skips` for each redirect passed, so a long run of them is walked once.
function nextArgument(command, from, skips = new Map()) {
  const passed = [];
  let word = nextShellWord(command, from);
  while (word && word.redirect) {
    if (skips.has(word.start)) {
      word = skips.get(word.start);
      break;
    }
    passed.push(word.start);
    word = nextShellWord(command, word.end);
  }
  for (const start of passed) skips.set(start, word);
  return word;
}

// Whether a word holds a variable, a substitution or a `$'…'` outside single quotes. It could be
// anything, even nothing.
const WORD_PART = /\\.|'[^']*'|"(?:[^"\\]|\\.)*"|[^\\'"]+/g;

function holdsVariable(text) {
  const parts = text.match(WORD_PART) || [];
  return parts.some((part) => {
    if (part.startsWith("'") || part.startsWith("\\")) return false;
    // Inside double quotes `\$` and a `\`` backtick are plain characters.
    const plain = part.replace(/\\./g, "");
    return plain.includes("$") || plain.includes("`");
  });
}

// Options that take the next word as their value: `--rcfile f`, and `-o pipefail` or `-O extglob`, also
// in a cluster like `-eo pipefail`.
const LONG_OPTION_WITH_WORD = /^--(?:rcfile|init-file)$/;
const CLUSTER_WITH_WORD = /^[-+][A-Za-z]*[oO][A-Za-z]*$/;

// Whether the shell whose words start at `from` runs its here-string as the script. It does unless `-c`
// gives it one or a word after the options names a script file. With `-s`, every word after the options
// is an argument. A word holding a variable could be anything, so the here-string may be the script. The
// words are read one at a time, up to the first that decides. The answer is kept in `answers` for each
// word read on the way, with whether arguments follow it, so the next shell name in the run stops there.
function readsHereString(command, from, answers = new Map(), skips = new Map()) {
  const passed = [];
  let state = { word: nextArgument(command, from, skips), argumentsFollow: false };
  let answer;
  while (answer === undefined) {
    if (!state.word) {
      answer = true;
      break;
    }
    const key = `${state.word.start}${state.argumentsFollow ? "s" : ""}`;
    if (answers.has(key)) {
      answer = answers.get(key);
      break;
    }
    passed.push(key);
    const step = optionStep(command, state, skips);
    if (typeof step === "boolean") answer = step;
    else state = step;
  }
  for (const key of passed) answers.set(key, answer);
  return answer;
}

// One of the shell's words read: true or false where it decides, or else the next word to read.
function optionStep(command, { word: current, argumentsFollow }, skips) {
  if (holdsVariable(current.text)) return true;
  const word = current.text.replace(/^(['"])(.*)\1$/, "$2");
  const after = nextArgument(command, current.end, skips);
  if (word === "--" || word === "-") {
    if (after && holdsVariable(after.text)) return true;
    return argumentsFollow || after === null;
  }
  if (/^--[\w-]/.test(word)) {
    const takesWord = LONG_OPTION_WITH_WORD.test(word) && after;
    return { word: takesWord ? nextArgument(command, after.end, skips) : after, argumentsFollow };
  }
  if (!/^[-+][A-Za-z]+$/.test(word)) return argumentsFollow;
  if (/^-[A-Za-z]*c/.test(word)) return false;
  const takesWord = CLUSTER_WITH_WORD.test(word) && after;
  return {
    word: takesWord ? nextArgument(command, after.end, skips) : after,
    argumentsFollow: argumentsFollow || /^-[A-Za-z]*s/.test(word),
  };
}

// The substitution each `eval "$x"` runs, where the command sets x to one before it.
function evaluatedVariables(command) {
  const pipelines = [];
  for (const match of firstMatches(command, EVAL_VARIABLE)) {
    const name = match[1];
    const set = new RegExp(String.raw`(?<![\w$])${name}=\$\(`, "g");
    let last = null;
    for (const found of command.slice(0, match.index).matchAll(set)) last = found;
    if (!last) continue;
    const open = last.index + last[0].length - 1;
    const close = closingAt(command, open);
    if (close > open) pipelines.push(command.slice(open + 1, close));
  }
  return pipelines;
}

// ---------- Python's and Node's decoded code ----------

// exec or eval of Base64 Python decodes: `exec(__import__('base64').b64decode('...'))`, or with the module
// imported under a name, `exec(b.b64decode('...'))`.
const PYTHON_BASE64 = String.raw`(?:__import__\s*\(\s*\\*['"]base64\\*['"]\s*\)|\w+)\s*\.\s*b64decode`;
const PYTHON_DECODED_RUN = new RegExp(
  String.raw`\b(?:exec|eval)\s*\(\s*${PYTHON_BASE64}\s*\(\s*\\*['"]([A-Za-z0-9+/=]+)\\*['"]`,
  "g",
);
// Node's eval of Base64 it decodes: `eval(atob('...'))`, `eval(Buffer.from('...','base64').toString())`.
const NODE_BASE64 = String.raw`(?:atob|Buffer\s*\.\s*from)\s*\(\s*\\*['"]([A-Za-z0-9+/=]+)\\*['"]`;
const NODE_DECODED_RUN = new RegExp(String.raw`\beval\s*\(\s*${NODE_BASE64}`, "g");

function decodedCodeRuns(command) {
  const runs = [...firstMatches(command, PYTHON_DECODED_RUN), ...firstMatches(command, NODE_DECODED_RUN)];
  return runs.map((match) => Buffer.from(match[1], "base64").toString("utf8"));
}

// ---------- Other languages' decoded text and command runners ----------

// A quoted string in code, its quotes escaped or not, with Python's `b` before it.
const CODE_TEXT = String.raw`b?\\*(?:'([^'"\\]*)\\*'|"([^'"\\]*)\\*")`;
// Calls that decode a literal: Base64 in Python, Ruby, Perl, PHP and Node, hex, and codecs or Buffer
// told which.
const BASE64_CALL = [
  "b64decode|decodebytes|decodestring|standard_b64decode|urlsafe_b64decode|a2b_base64",
  "decode64|strict_decode64|urlsafe_decode64|decode_base64|base64_decode|atob",
].join("|");
const DECODE_CALL = new RegExp(
  String.raw`(?:(?:\b\w+|__import__\s*\(\s*\\*['"]base64\\*['"]\s*\))\s*\.\s*|::)?` +
    String.raw`(?:(${BASE64_CALL})|(?:bytes|bytearray)\s*\.\s*(fromhex)|(unhexlify|hex2bin|a2b_hex)|` +
    String.raw`codecs\s*\.\s*(decode)|Buffer\s*\.\s*(from))\s*\(\s*${CODE_TEXT}` +
    String.raw`(?:\s*,\s*\\*['"](base64|base64url|hex|rot13|rot_13)\\*['"])?\s*\)`,
  "g",
);
// Code that runs a decoded text in its own language: `exec(…)`, `eval …`.
const CODE_EVAL_BEFORE = /\b(?:exec|eval)\s*\(?\s*$/;
// The calls each language runs a command with. The text or list given to one is read as a command.
const RUNNER_CALLS = {
  python:
    String.raw`\b(?:os\s*\.\s*(?:system|popen|exec\w*|spawn\w*)|commands\s*\.\s*getoutput|pty\s*\.\s*spawn|` +
    String.raw`subprocess\s*\.\s*(?:run|call|check_call|check_output|Popen|getoutput|getstatusoutput))\s*\(`,
  node:
    String.raw`(?<![\w$])(?:execSync|execFileSync|spawnSync|exec|execFile|spawn)\s*\(|` +
    String.raw`\bnew\s+Deno\s*\.\s*Command\s*\(|\b(?:Deno\s*\.\s*run|Bun\s*\.\s*spawn(?:Sync)?)\s*\(`,
  ruby:
    String.raw`(?<![\w.$:])(?:system|exec|spawn)\b\s*\(?|` +
    String.raw`\b(?:IO\s*\.\s*popen|Process\s*\.\s*spawn)\s*\(?|` +
    String.raw`\bOpen3\s*\.\s*(?:capture2e?|capture3|popen2e?|popen3)\s*\(?`,
  perl: String.raw`(?<![\w$>:])(?:system|exec)\b\s*\(?|\bqx\s*(?=[({[/])`,
  php: String.raw`(?<![\w$>:])(?:system|exec|shell_exec|passthru|popen|proc_open)\s*\(`,
  osascript: String.raw`\bdo\s+shell\s+script\s+`,
  elixir: String.raw`\b(?:System\s*\.\s*cmd|:os\s*\.\s*cmd)\s*\(?`,
};
const RUNNER_LANGUAGE = {
  python: "python",
  py: "python",
  node: "node",
  nodejs: "node",
  bun: "node",
  deno: "node",
  ruby: "ruby",
  jruby: "ruby",
  pry: "ruby",
  crystal: "ruby",
  perl: "perl",
  php: "php",
  osascript: "osascript",
  elixir: "elixir",
  groovy: "groovy",
};
// Groovy runs a string or a list with `.execute()`.
const GROOVY_EXECUTE = new RegExp(String.raw`(?:${CODE_TEXT}|\[([^\]]*)\])\s*\.\s*execute\s*\(`, "g");
// A string given as a key's value, `{stdio: 'inherit'}` or `shell => 1`, is an option, not part of the
// command.
const OPTION_BEFORE = /(?:[\w$]+\s*:|=>|=)\s*$/;
// A mode popen takes after its command: `r`, `w`, `rb`, `r+`, Ruby's `r:UTF-8`.
const POPEN_MODE = /^[rwa][bt]?\+?(?::[\w-]+)?$/;
// How far a call's arguments are read.
const RUNNER_ARGUMENT_MAX = 400;
const CODE_RUNS_DECODED =
  /system|popen|spawn|exec|eval|subprocess|Command|qx|passthru|shell\s+script|System\.cmd|:os\.cmd/;

// The texts code in another language runs: a command it hands to a runner (`os.system`, `execSync`, Perl's
// and Ruby's `system`, `IO.popen`, `do shell script`), read as Bash would, and code it decodes and runs in
// its own language, read with that language's name before it. A literal it decodes counts as the text.
function languageRuns(command) {
  const texts = [];
  for (const part of languageParts(command)) {
    const language = RUNNER_LANGUAGE[part.name];
    if (!language || !CODE_RUNS_DECODED.test(part.code)) continue;
    const { code, evaluated } = withDecodedText(part.code);
    for (const text of evaluated) {
      texts.push({ text: `${part.name} <<'CLOTR_CODE'\n${text}\nCLOTR_CODE`, dialect: "bash" });
    }
    for (const text of runnerTexts(code, language)) texts.push({ text, dialect: "bash" });
  }
  return texts;
}

// The code with each decoded literal written as the text it decodes to, and the texts it runs as code.
function withDecodedText(code) {
  const evaluated = [];
  const rewritten = code.replace(DECODE_CALL, (whole, ...groups) => {
    const [base64, fromhex, unhex, , , single, double, kind, at] = groups;
    const value = decodedLiteral(single ?? double, decodingKind(base64, fromhex || unhex, kind));
    if (value === null) return whole;
    if (CODE_EVAL_BEFORE.test(code.slice(Math.max(0, at - 20), at))) evaluated.push(value);
    if (!value.includes('"')) return `"${value}"`;
    return value.includes("'") ? whole : `'${value}'`;
  });
  return { code: rewritten, evaluated };
}

// What a decode call reads its literal as: Base64 or hex by its own name, or the kind it was told.
function decodingKind(base64, hex, told) {
  if (base64) return "base64";
  if (hex) return "hex";
  return told;
}

function decodedLiteral(literal, kind) {
  if (!kind) return null;
  if (/^base64/.test(kind)) {
    if (!/^[A-Za-z0-9+/=_-]+$/.test(literal)) return null;
    return Buffer.from(literal, "base64").toString("utf8");
  }
  if (kind === "hex") {
    if (!/^(?:[0-9A-Fa-f]{2}\s*)+$/.test(literal)) return null;
    return Buffer.from(literal.replace(/\s/g, ""), "hex").toString("utf8");
  }
  return rot13(literal);
}

function rot13(text) {
  return text.replace(/[a-z]/gi, (letter) => {
    const base = letter <= "Z" ? 65 : 97;
    return String.fromCharCode(((letter.charCodeAt(0) - base + 13) % 26) + base);
  });
}

// The command each runner call in the code is given: its quoted strings, past any given as an option's value,
// joined with spaces. One string is a command line; a list is a program and its words.
function runnerTexts(code, language) {
  const texts = [];
  const runner = RUNNER_CALLS[language];
  if (runner) {
    for (const match of code.matchAll(new RegExp(runner, "g"))) {
      const from = match.index + match[0].length;
      const text = commandOfArguments(callArguments(code, from, match[0].trimEnd().endsWith("(")));
      if (text) texts.push(text);
    }
  }
  if (language === "groovy") {
    for (const match of code.matchAll(GROOVY_EXECUTE)) {
      const text = match[1] ?? match[2] ?? commandOfArguments(match[3]);
      if (text) texts.push(text);
    }
  }
  return texts;
}

// A call's arguments: to its closing bracket, or without one to the end of the statement. Perl's `qx(…)`
// gives the text inside its brackets.
function callArguments(code, from, bracketed) {
  const text = code.slice(from, from + RUNNER_ARGUMENT_MAX).replace(/\\+(?=['"])/g, "");
  let depth = bracketed ? 1 : 0;
  let quote = null;
  for (let at = 0; at < text.length; at += 1) {
    const character = text[at];
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === "'" || character === '"') quote = character;
    else if ("([{".includes(character)) depth += 1;
    else if (")]}".includes(character)) {
      depth -= 1;
      if (depth <= 0 && (bracketed || depth < 0)) return text.slice(0, at);
    } else if (!bracketed && depth === 0 && /[;\n]/.test(character)) return text.slice(0, at);
  }
  return text;
}

function commandOfArguments(argumentsText) {
  if (!argumentsText) return null;
  // Perl's `qx(cat .env)` gives its text bare inside its brackets.
  const bracketed = /^[({[/]([^)}\]/]*)/.exec(argumentsText);
  const strings = [];
  for (const match of argumentsText.matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)) {
    if (OPTION_BEFORE.test(argumentsText.slice(0, match.index))) continue;
    strings.push(match[1] ?? match[2] ?? match[3]);
  }
  if (!strings.length) return bracketed && !/['"]/.test(bracketed[1]) ? bracketed[1] : null;
  if (strings.length === 1) return strings[0];
  // popen's mode after a command line: `os.popen('cat .env', 'r')`, `IO.popen("cat .env", "rb")`.
  const commandLine = /\s/.test(strings[0]);
  if (strings.length === 2 && commandLine && POPEN_MODE.test(strings[1])) return strings[0];
  return strings.map((word) => (/^[\w./=:@%+,-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`)).join(" ");
}

// ---------- All of them ----------

// One plain word run alone, like `step0`, has no file name in it and no code to read further, so it isn't
// given one of the places a command's texts are read in.
function namesNothing(text) {
  return /^\s*[\w-]*\s*$/.test(text);
}

// The texts a command builds or decodes and then runs, each with the shell that reads it. Python's decoded
// code is read as a command is, where its file opens are found (see embeddedReaders).
function builtCodeTexts(command, depth = 0) {
  if (depth >= BUILT_DEPTH_MAX || !MAY_RUN_BUILT.test(command)) return [];
  const found = [
    ...powershellRuns(command).map((text) => ({ text, dialect: "powershell" })),
    ...bashRuns(command).map((text) => ({ text, dialect: "bash" })),
    ...decodedCodeRuns(command).map((text) => ({ text, dialect: "bash" })),
    ...languageRuns(command),
    ...lateBashRuns(command).map((text) => ({ text, dialect: "bash" })),
  ].filter(({ text }) => text.length <= BUILT_TEXT_MAX && !namesNothing(text));
  // The same text run again is read once, so a long run of one harmless text can't hide another after it.
  const seen = new Set();
  const texts = found.filter(({ text, dialect }) => {
    const key = dialect + "\n" + text;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const deeper = texts.flatMap(({ text }) => builtCodeTexts(text, depth + 1));
  return texts.concat(deeper).slice(0, BUILT_TEXTS_MAX);
}

module.exports = {
  builtCodeTexts,
};
