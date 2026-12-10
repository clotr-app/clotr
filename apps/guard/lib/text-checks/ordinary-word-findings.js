"use strict";
/* global require, module */

const { credsSearchFileSpans } = require("../shell-reading/creds-search-files.js");

// The engine's password finding on a few everyday shapes that send nothing: a grep for "creds" and the file
// it reads, a GitHub Actions `id-token:` setting, and a branch name.
// Each test below sets that one finding aside. Every other finding, and every other shape, keeps its answer.

const PASSWORD_KIND = "password";

// ---------- A shell command ----------

// A function that tells whether a finding in `command`, run by Bash, is the file word of a grep for "creds".
function ordinaryInCommand(command) {
  let spans = null;
  // The same path may be named again by another command, so a copy counts only when a check still finds it.
  isOrdinary.recheckCopies = true;
  return isOrdinary;
  function isOrdinary(finding) {
    if (!isPasswordFinding(finding)) return false;
    if (spans === null) spans = credsSearchFileSpans(command);
    return insideSpans(command, finding, spans);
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

// A function that tells whether a finding in `prompt` is one of the everyday shapes above.
function ordinaryInNotes(prompt) {
  let codeSpans = null;
  return function isOrdinary(finding) {
    if (!isPasswordFinding(finding)) return false;
    const value = prompt.slice(finding.start, finding.end);
    const before = prompt.slice(0, finding.start);
    if (isIdTokenSetting(before, value)) return true;
    if (BRANCH_LABEL.test(before) && BRANCH_NAME.test(value)) return true;
    if (CREDS_NOTE.test(prompt.trim()) && before.trim().length > "creds".length) return true;
    if (codeSpans === null) codeSpans = quotedCodeFileSpans(prompt);
    return insideSpans(prompt, finding, codeSpans);
  };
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
  const repeated = aside.filter((finding) => copiesOf(finding).length);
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
