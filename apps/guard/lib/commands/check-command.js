"use strict";
/* global require, module, process, console, Buffer */

const fs = require("fs");
const { check } = require("../text-checks/engine-loader.js");
const { SEVERITIES, MAX_CHECK_BYTES } = require("../limits-and-messages.js");
const textDecode = require("../text-checks/text-decode.js");
const { readText, looseText, utf16Shaped, mostlyText, readUnmarkedUtf16, STRAY } = textDecode;
const { sqliteText } = require("../text-checks/sqlite-text.js");
const { clotrIgnoreFor } = require("../git-repository.js");
const { atLeastSeverity } = require("../text-checks/check-text.js");
const { printable, decodeInput } = require("./piped-input.js");

// ---------- The check command's text ----------

// The .clotrignore that `check` uses, with a note when it holds a raw value.
function checkIgnore(cwd) {
  const ignore = clotrIgnoreFor(cwd);
  if (ignore.config.reason === "raw-value") console.error("Use clotr-guard ignore-value.");
  return ignore;
}

// Checks one text for `check` and prints what it finds. With a name, each line starts with it, so the output
// of many files says which file each finding is in. Returns 1 for a finding or a text not checked to the end,
// else 0, and throws when the text can't be checked.
function checkText(read, { ignore, minimum, json, name }) {
  const options = {
    ignoreSalt: ignore.config.valid ? ignore.config.salt : null,
    ignoreFingerprints: ignore.config.valid ? [...ignore.config.fingerprints] : [],
  };
  const result = check(read.text, options);
  if (read.otherText !== undefined) addFindings(result, check(read.otherText, options));
  const belowMinimum =
    minimum !== "low" &&
    result.findings.some((finding) => SEVERITIES.indexOf(finding.severity) < SEVERITIES.indexOf(minimum));
  result.findings = atLeastSeverity(result.findings, minimum);
  // A file that isn't text, with nothing found, may still hold a value the engine can't see in its bytes, so
  // it isn't called clean.
  if (read.notText && !result.findings.length) throw new Error("not-text");
  // A text not checked to the end isn't called clean: it returns 1, as a finding does.
  result.decision = result.findings.length || result.truncated ? "block" : "allow";
  const where = name === undefined ? "" : `${printable(name)}: `;
  const which = name === undefined ? "this text" : printable(name);
  if (json) console.log(JSON.stringify(result));
  else for (const finding of result.findings) console.log(`${where}${finding.kind}: ${finding.masked}`);
  if (result.truncated) console.error(`Clotr ran out of time, so part of ${which} wasn't checked.`);
  if (belowMinimum) console.error(`Clotr found details below the stop level; ${which} will pass.`);
  // Someone at a terminal can't tell silence from a check that never ran; a script reading the output gets
  // none.
  else if (name === undefined && !json && !result.findings.length && saysNothingFound(result)) {
    console.log("Nothing found.");
  }
  return result.decision === "block" ? 1 : 0;
}

// Adds the kinds a second reading of the same bytes found and the first didn't, like a UTF-8 key
// in piped UTF-16. One key can read a little differently in each, so a kind the first found is not added.
function addFindings(result, other) {
  const seen = new Set(result.findings.map((finding) => finding.kind));
  for (const finding of other.findings) {
    if (seen.has(finding.kind)) continue;
    result.findings.push(finding);
  }
  if (other.truncated) result.truncated = true;
}

// Whether `check` says so at a terminal when a whole text had nothing found.
function saysNothingFound(result) {
  return !result.truncated && process.stdout.isTTY;
}

// Checks each file in the order given. Returns 2 when any file couldn't be checked, after checking the rest,
// else 1 when any file has a finding or wasn't checked to the end, else 0. The JSON for many files isn't
// settled yet, so --json takes one file.
function checkFiles(files, { cwd, minimum, json }) {
  if (json) {
    console.error("clotr-guard check --json takes one file.");
    return 2;
  }
  let ignore;
  try {
    ignore = checkIgnore(cwd);
  } catch {
    console.error("Clotr couldn't check these files.");
    return 2;
  }
  let status = 0;
  let failed = false;
  for (const file of files) {
    try {
      status = Math.max(status, checkText(readCheckFile(file), { ignore, minimum, json, name: file }));
    } catch {
      console.error(`Clotr couldn't check ${printable(file)}.`);
      failed = true;
    }
  }
  if (failed) return 2;
  if (!status && process.stdout.isTTY) console.log("Nothing found.");
  return status;
}

function readCheckFile(file) {
  const descriptor = fs.openSync(file, "r");
  try {
    const stat = fs.fstatSync(descriptor);
    if (!stat.isFile() || stat.size > MAX_CHECK_BYTES) throw new Error("file-too-large");
    const buffer = Buffer.alloc(MAX_CHECK_BYTES + 1);
    const bytesRead = fs.readSync(descriptor, buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_CHECK_BYTES) throw new Error("file-too-large");
    return readCheckBytes(buffer.subarray(0, bytesRead));
  } finally {
    fs.closeSync(descriptor);
  }
}

// A file's bytes as `check` reads them: { text, notText }, or a "not-text" error when no reading finds text.
// commit-check reads a staged file that isn't text the same way.
function readCheckBytes(bytes) {
  // Read like a file an assistant opens: Windows PowerShell 5.1's `>` writes UTF-16, which as UTF-8 is a
  // NUL between every character and nothing to find. Text with stray bytes (a NUL, a database page) is
  // still read as UTF-8, with those bytes as spaces, so a key in it is reported; only when nothing is found
  // does the check say it couldn't check it. A UTF-16 file with a part that isn't text is the same.
  const read = readText(bytes, false);
  if (read.text !== undefined) {
    // 16-bit pixels that fit in a byte read as UTF-16 letters, so they aren't called clean.
    return { text: read.text, notText: !read.whole || textDecode.pixelsAsUtf16(bytes) };
  }
  if (mostlyText(bytes.toString("utf8")) && !utf16Shaped(bytes)) return { text: looseRead(bytes), notText: true };
  // UTF-16 without a byte order mark that readText can't vouch for, like big-endian text
  // or a UTF-16 .env with a UTF-8 line added. Read in full, with lines, it's as clean as any text.
  const utf16 = readUnmarkedUtf16(bytes);
  if (utf16.text !== undefined) {
    return { text: utf16.text, notText: !utf16.whole || !textDecode.hasUtf16LineBreak(bytes) };
  }
  return readOtherFile(bytes);
}

// Text with stray bytes, read loosely. A SQLite database that is mostly text has its rows read too,
// since the loose reading runs a key into the column before it.
function looseRead(bytes) {
  const rows = sqliteText(bytes);
  const loose = looseText(bytes);
  return rows ? `${rows.replace(STRAY, " ")}\n${loose}` : loose;
}

// A file that no reading takes as text: a SQLite database's rows, or the UTF-16 lines in it,
// like a key line in one byte order after text in the other. With nothing found it isn't clean.
function readOtherFile(bytes) {
  const rows = sqliteText(bytes);
  if (rows !== undefined) return { text: rows.replace(STRAY, " "), notText: true };
  const lines = textDecode.utf16Lines(bytes);
  if (lines.text === undefined) throw new Error("not-text");
  return { text: lines.text, notText: true };
}

// ---------- Text on stdin ----------

// Text piped to `check`. Windows tools write UTF-16, some without the mark decodeInput reads it by,
// so unmarked UTF-16 is read the way a file is, with any UTF-8 lines in it.
// Runs of UTF-8 in it are checked too, since a UTF-8 key glued to UTF-16 text
// reads as CJK letters there.
// Text that isn't UTF-16 is read as UTF-8.
function readCheckInput(bytes) {
  const text = decodeInput(bytes);
  if (!bytes.includes(0) || hasByteOrderMark(bytes)) return { text, notText: false };
  let utf16 = {};
  if (textDecode.looksLikeUtf16(bytes)) utf16 = textDecode.readUtf16(bytes, 0, false);
  else if (utf16Shaped(bytes)) utf16 = readUnmarkedUtf16(bytes);
  if (utf16.text === undefined) return { text, notText: false };
  const utf8 = utf8Runs(bytes);
  if (!utf8) return { text: utf16.text, notText: false };
  return { text: utf16.text, otherText: utf8, notText: false };
}

// ---------- UTF-8 among UTF-16 ----------

// Latin, Greek and Cyrillic UTF-16 have a zero or a byte below 32 in every letter,
// so 4 or more bytes of plain ASCII or whole UTF-8 letters in a row are UTF-8 written into it.
// Only those runs are checked again, one a line, so big UTF-16 is checked about once, not twice.
// A label like contraseña or пароль stays in one run with its value.
const UTF8_RUN = 4;

function isPlainAscii(byte) {
  if (byte === 0x09 || byte === 0x0a || byte === 0x0d) return true;
  return byte >= 0x20 && byte <= 0x7e;
}

// The length of the whole UTF-8 letter past ASCII at index, or 0 when there isn't one.
function utf8LetterLength(bytes, index) {
  const length = utf8LeadLength(bytes[index]);
  if (!length) return 0;
  for (let next = index + 1; next < index + length; next += 1) {
    if (next >= bytes.length || bytes[next] < 0x80 || bytes[next] > 0xbf) return 0;
  }
  return length;
}

// How many bytes a UTF-8 letter past ASCII takes, from its first byte, or 0 for any other byte.
function utf8LeadLength(lead) {
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 0;
}

function utf8Runs(bytes) {
  const runs = [];
  let start = 0;
  let index = 0;
  while (index <= bytes.length) {
    if (index < bytes.length && isPlainAscii(bytes[index])) {
      index += 1;
      continue;
    }
    const letter = index < bytes.length ? utf8LetterLength(bytes, index) : 0;
    if (letter) {
      index += letter;
      continue;
    }
    if (index - start >= UTF8_RUN) runs.push(bytes.toString("utf8", start, index));
    index += 1;
    start = index;
  }
  return runs.join("\n");
}

function hasByteOrderMark(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return true;
  return (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
}

module.exports = {
  checkIgnore,
  checkText,
  checkFiles,
  readCheckFile,
  readCheckBytes,
  readCheckInput,
};
