"use strict";
/* global require, module */

const {
  parseShellCommands,
  SHELL_PARSE_MIN_STEPS,
  SHELL_PARSE_STEPS_PER_CHAR,
} = require("../shell-reading/command-line-parser.js");
const { commandStart, commandName, containerCommand, SHELL_INVOKERS } = require("../shell-reading/nested-commands.js");
const { credsSearchFileSpans } = require("../shell-reading/creds-search-files.js");

// A path, a GitHub Actions `id-token:` setting, a branch name or a test title can look like a password.
// Each test below sets that one finding aside. Every other finding, and every other shape, keeps its answer.

const PASSWORD_KIND = "password";

// ---------- A shell command ----------

// Set aside only the password finding on the path. A second copy of the same text may still be a password.
function ordinaryInCommand(command, kind) {
  let spans = null;
  let folders = null;
  isOrdinary.recheckCopies = true;
  return isOrdinary;
  function isOrdinary(finding) {
    if (!isPasswordFinding(finding)) return false;
    if (spans === null) {
      spans = kind === "bash" ? credsSearchFileSpans(command) : [];
      folders = new Map();
      if (/\$pwd[:\\]/i.test(command)) {
        const work = { left: SHELL_PARSE_MIN_STEPS + SHELL_PARSE_STEPS_PER_CHAR * command.length };
        for (const dialect of kind === "any" ? ["bash", "powershell"] : [kind]) {
          markFolderPaths(command, dialect, folders, work);
        }
      }
    }
    return finding.end <= folders.get(finding.start) || insideSpans(command, finding, spans);
  }
}

// The engine reads PWD as a password label before a colon or an escaped line break. In a volume the
// colon separates two paths. In PowerShell a backslash starts the next part of a path, even before n.
const FOLDER_VOLUME = /^(?:--volume=|-v=?)?"?\$PWD:\/[\w./-]*(?::[\w,]+)?"?$/;
const FOLDER_PATH = /^(?:\$\w+=)?"?\$PWD\\[\w.\\/-]+"?$/i;

// Record where the engine would start and how far it can read inside each plain path.
function markFolderPaths(text, dialect, folders, work, offset = 0) {
  const parsed = parseShellCommands(text, dialect, work);
  if (parsed.unclosed || parsed.stray) return;
  for (const { words } of parsed.commands) {
    if (dialect === "powershell") {
      for (const word of words) {
        const raw = text.slice(word.start, word.end);
        if (FOLDER_PATH.test(raw)) folders.set(offset + word.start + raw.indexOf("\\") + 2, offset + word.end);
      }
      continue;
    }
    const at = commandStart(words, dialect);
    if (!words[at]) continue;
    const name = commandName(words[at].value);
    const container = containerCommand(words, at, name);
    if (container) {
      for (const word of container.volumes) {
        const raw = text.slice(word.start, word.end);
        if (FOLDER_VOLUME.test(raw)) folders.set(word.start + raw.indexOf(":") + 1, word.end);
      }
      continue;
    }
    // Bash passes a single-quoted -Command script to PowerShell unchanged.
    const shell = SHELL_INVOKERS.find((invoker) => invoker.dialect === "powershell" && invoker.name.test(name));
    if (!shell || !shell.run) continue;
    const flag = words.findIndex((word, index) => index > at && shell.run.test(word.value));
    const script = flag >= 0 && words[flag + 1];
    if (script && text.slice(script.start, script.end) === "'" + script.value + "'") {
      markFolderPaths(script.value, "powershell", folders, work, script.start + 1);
    }
  }
}

// ---------- Notes text ----------

// `id-token:` is GitHub Actions' OIDC permission. Its only values are read, write and none. Anything else
// after it, even write with a little glued on, reads as a password and keeps its finding.
const ID_TOKEN_KEY = /\bid-token:[ \t]*$/i;
const ID_TOKEN_VALUE = /^(?:read|write|none)$/;
// A closing HTML tag the engine took into the value: `write</p>`.
const CLOSING_TAG = /<\/[a-z]+>$/i;

// A branch name with a word like creds in it, `ap/fix-creds-docs`, after a short `pass:` or `token:` label.
// After "password" or `=` it keeps its finding.
const BRANCH_NAME = /^ap\/[a-z0-9]+(?:-[a-z0-9]+)+$/;
const BRANCH_LABEL = /(?:^|\s)(?:pass|token):[ \t]*$/i;

// A note that is only a grep's pattern and the Markdown file it ran on: `creds notes/today.md`.
const CREDS_NOTE = /^creds (?![-~/])(?!.*(?:^|\/)\.\.(?:\/|$))[\w.\-/]+\.md$/;

// Code a note quotes: a fenced block's lines, or inline code in single backticks.
const FENCED_BLOCK = /^```[^\n`]*\n([\s\S]*?)\n```[ \t]*$/gm;
const INLINE_CODE = /(?<!`)`([^`\n]+)`(?!`)/g;

// Claude can send a test report as a system notice or without a source. In "ok 1 - API key: detects bare credentials",
// only the words describing what the test does can be set aside. A key or passphrase keeps its finding.
const TAP_TITLE = /^[ \t]*(?:# Subtest:|(?:not )?ok [0-9]+ -) /i;
const TEST_KEY = /^(?:[a-z0-9]+[ ._-])*(?:key|token):[ \t]+$/i;
const TEST_DESCRIPTION = new RegExp(
  "^(?:accepts|detects|finds|ignores|masks|matches|redacts|rejects|skips) " +
    "(?:bare|encoded|escaped|example|invalid|malformed|quoted|unquoted|valid) " +
    "(?:credentials|keys|secrets|tokens|values)$",
  "i",
);

const SPEC_TITLE = /^[ \t]*[✔✖✓✗] /;
// Keep the list closed so an unknown word stops the notice instead of letting a passphrase through.
const TEST_OPERATION = new RegExp(
  "^(?:test default|(?:de)?serialize " +
    "(?:uri|padding|text align|text overflow|font style|font weight|circle shape|rectangle shape)) values$",
  "i",
);
const TEST_ASSERTION = /^(?:rejects expired access tokens|catches pasted secrets)$/i;
const QUIET_RESULT = /^(?:ordinary encoded links|ambiguous camelCase values) stay quiet$/i;

function testDescription(prompt, { start, end }, systemNotice) {
  const words = prompt.slice(start, end);
  if (!systemNotice && !TEST_DESCRIPTION.test(words)) return false;
  if (!/^(?:\r?\n|$)/.test(prompt.slice(end))) return false;
  const lineStart = prompt.lastIndexOf("\n", start - 1) + 1;
  let before = prompt.slice(lineStart, start);
  if (systemNotice) before = before.replace(/^<(?:summary|result)>/, "");
  const marker = TAP_TITLE.exec(before) || (systemNotice && SPEC_TITLE.exec(before));
  if (!marker) return false;
  const label = before.slice(marker[0].length);
  if (TEST_KEY.test(label)) {
    if (!systemNotice || TEST_DESCRIPTION.test(words)) return true;
    return TEST_OPERATION.test(words) || TEST_ASSERTION.test(words) || QUIET_RESULT.test(words);
  }
  // A test about the word “password” can itself read as a password.
  return (
    systemNotice &&
    /^[a-z ]+ word password is $/i.test(label) &&
    /^(?:found|covered|hidden) without (?:its|the) (?:marks|quotes|backticks)$/i.test(words)
  );
}

// A function that tells whether a finding in `prompt` is one of the everyday shapes above.
function ordinaryInNotes(prompt, { allowTestDescriptions = false, systemNotice = false } = {}) {
  let codeSpans = null;
  // TAP can print the same name twice, once as a subtest and once as its result.
  if (allowTestDescriptions) isOrdinary.ordinaryCopy = (span) => testDescription(prompt, span, systemNotice);
  return isOrdinary;
  function isOrdinary(finding) {
    if (!isPasswordFinding(finding)) return false;
    if (allowTestDescriptions && isOrdinary.ordinaryCopy(finding)) return true;
    const value = prompt.slice(finding.start, finding.end);
    const before = prompt.slice(0, finding.start);
    if (isIdTokenSetting(before, value)) return true;
    if (BRANCH_LABEL.test(before) && BRANCH_NAME.test(value)) return true;
    if (CREDS_NOTE.test(prompt.trim()) && before.trim().length > "creds".length) return true;
    if (codeSpans === null) codeSpans = quotedCodeFileSpans(prompt);
    return insideSpans(prompt, finding, codeSpans);
  }
}

function isIdTokenSetting(before, value) {
  if (!ID_TOKEN_KEY.test(before)) return false;
  return ID_TOKEN_VALUE.test(value.replace(CLOSING_TAG, ""));
}

// The file words of each grep for "creds" in the note's quoted code.
function quotedCodeFileSpans(prompt) {
  const spans = [];
  for (const pattern of [FENCED_BLOCK, INLINE_CODE]) {
    for (const match of prompt.matchAll(pattern)) {
      const codeStart = match.index + match[0].indexOf(match[1]);
      spans.push(...credsSearchFileSpans(match[1], codeStart));
    }
  }
  return spans;
}

// ---------- Shared ----------

// How many set-aside values of one length make one pass over the text cheaper than a search for each.
const SHARED_PASS_MIN_VALUES = 32;

// The findings left once the ordinary ones are set aside. The engine names a value once, where it first
// appears, so a set-aside value written again, as in a real login later on, keeps its finding. In a command
// the text is first checked once more with the set-aside spans filled in, and only a finding there that covers
// another copy keeps it.
function keptFindings(text, findings, isOrdinary, checkText) {
  const aside = findings.filter((finding) => isOrdinary(finding));
  if (!aside.length) return findings;
  const kept = findings.filter((finding) => !aside.includes(finding));
  const places = placesOf(
    text,
    aside.map((finding) => copyValue(text, finding)),
  );
  const copiesOf = (finding) => otherCopies(text, finding, places);
  const repeated = aside.filter((finding) =>
    copiesOf(finding).some((copy) => !isOrdinary.ordinaryCopy || !isOrdinary.ordinaryCopy(copy)),
  );
  if (!repeated.length) return kept;
  if (!isOrdinary.recheckCopies) return kept.concat(repeated);
  const rechecked = checkText(filledIn(text, aside)).findings;
  for (const finding of repeated) {
    const copies = copiesOf(finding);
    const found = rechecked.some((other) => copies.some((at) => other.start < at.end && at.start < other.end));
    if (found) kept.push(finding);
  }
  return kept;
}

// The finding's value as a copy would be written: without a closing tag or backtick the engine took in.
function copyValue(text, finding) {
  return text.slice(finding.start, finding.end).replace(CLOSING_TAG, "").replace(/`$/, "");
}

// Where else the finding's value is written.
function otherCopies(text, finding, places) {
  const value = copyValue(text, finding);
  const length = value.length;
  if (!length) return [];
  const starts = places.get(value) ?? [];
  return starts.filter((at) => at !== finding.start).map((at) => ({ start: at, end: at + length }));
}

// Every place each value is written. A value is searched for on its own, unless many values share its length:
// then one pass over the text reads every place of that length once, so a long command with many set-aside
// values costs about as much per value as a short one.
function placesOf(text, values) {
  const byLength = new Map();
  for (const value of new Set(values)) {
    if (!value) continue;
    if (!byLength.has(value.length)) byLength.set(value.length, new Map());
    byLength.get(value.length).set(value, []);
  }
  const places = new Map();
  for (const [length, group] of byLength) {
    if (group.size >= SHARED_PASS_MIN_VALUES) slidePlaces(text, length, group);
    else for (const [value, starts] of group) searchPlaces(text, value, starts);
    for (const [value, starts] of group) places.set(value, starts);
  }
  return places;
}

function slidePlaces(text, length, group) {
  for (let at = 0; at + length <= text.length; at += 1) {
    group.get(text.slice(at, at + length))?.push(at);
  }
}

function searchPlaces(text, value, starts) {
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) starts.push(at);
}

// The text with each finding's span written as dots, so every other place stays where it was. Dots end the
// value, where spaces would let the engine read the next words as it.
function filledIn(text, findings) {
  const sorted = [...findings].sort((one, other) => one.start - other.start);
  const pieces = [];
  let at = 0;
  for (const finding of sorted) {
    const start = Math.max(at, finding.start);
    if (finding.end <= start) continue;
    pieces.push(text.slice(at, start), ".".repeat(finding.end - start));
    at = finding.end;
  }
  pieces.push(text.slice(at));
  return pieces.join("");
}

function isPasswordFinding(finding) {
  return finding?.kind === PASSWORD_KIND && Number.isInteger(finding.start) && Number.isInteger(finding.end);
}

// The finding starts in a span and ends with it, or one closing backtick after it.
function insideSpans(text, finding, spans) {
  const sorted = sortedSpans(spans);
  // Only spans that start at most the longest span's length before the finding can hold its start.
  for (let at = lastStartAtOrBefore(sorted, finding.start); at >= 0; at -= 1) {
    const [start, end] = sorted[at];
    if (finding.start - start >= sorted.longest) break;
    if (finding.start >= end) continue;
    if (finding.end <= end || text.slice(end, finding.end) === "`") return true;
  }
  return false;
}

// The spans by start, sorted once for every finding of a text, with the longest span's length.
const SORTED = new WeakMap();

function sortedSpans(spans) {
  if (SORTED.has(spans)) return SORTED.get(spans);
  const sorted = [...spans].sort((one, other) => one[0] - other[0]);
  sorted.longest = spans.reduce((longest, [start, end]) => Math.max(longest, end - start), 0);
  SORTED.set(spans, sorted);
  return sorted;
}

// The index of the last span that starts at or before `place`, or -1.
function lastStartAtOrBefore(sorted, place) {
  let low = 0;
  let high = sorted.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (sorted[middle][0] <= place) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

module.exports = {
  ordinaryInCommand,
  ordinaryInNotes,
  keptFindings,
};
