"use strict";
/* global module */

// ---------- .NET file reads in PowerShell ----------

// PowerShell can call .NET straight, so `[IO.File]::ReadAllText('.env')` prints a file as `gc .env` does.
// The parser keeps such a call as one word, its name with `…` where each `(…)` was, and the words inside
// the brackets as that word's `values`. A type may be written with `System.` or `IO.` or neither.
const TYPE_LEAD = String.raw`(?:System\.)?(?:IO\.)?`;
const FILE_READ_METHODS = "ReadAllText|ReadAllLines|ReadAllBytes|ReadLines|OpenText|OpenRead|Open";
// A read's `Async` twin reads the same: `[IO.File]::ReadAllTextAsync('.env').Result`.
const FILE_READ_CALL = new RegExp(String.raw`^\[${TYPE_LEAD}File\]::(?:${FILE_READ_METHODS})(?:Async)?\u2026`, "i");
// A reader made with `::new`: `[IO.StreamReader]::new('.env')`.
const READER_TYPES = "StreamReader|FileStream";
const NEW_READER_CALL = new RegExp(String.raw`^\[${TYPE_LEAD}(?:${READER_TYPES})\]::new\u2026`, "i");
// The same made with New-Object: `New-Object IO.StreamReader '.env'`, `New-Object IO.StreamReader('.env')`.
const NEW_OBJECT = /^New-Object$/i;
const READER_TYPE_NAME = new RegExp(String.raw`^${TYPE_LEAD}(?:${READER_TYPES})(?:\u2026|$)`, "i");
const TYPE_NAME_PARAMETER = /^-t(?:y(?:p(?:e(?:n(?:a(?:m(?:e)?)?)?)?)?)?)?$/i;
// File.Open and a FileStream given a mode that makes, empties or only writes the file don't read it.
const TAKES_MODE = /^\[?(?:System\.)?(?:IO\.)?(?:File\]::Open\u2026|FileStream\b)/i;
const WRITE_MODE = /\b(?:CreateNew|Create|Truncate|Append|Write)\b/i;

// The words a .NET call among `words` reads as a file: its values, or New-Object's words after the type.
// Words a call only passes a mode in are left out.
function dotNetReadPaths(words) {
  const paths = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];
    if (word.quoted) continue;
    if (FILE_READ_CALL.test(word.value) || NEW_READER_CALL.test(word.value)) {
      paths.push(...readArguments(word.values || [], TAKES_MODE.test(word.value)));
    } else if (NEW_OBJECT.test(word.value)) {
      paths.push(...newObjectPaths(words.slice(at + 1)));
    }
  }
  return paths;
}

// A call's words, or none when it takes a mode and a later word sets a write mode.
function readArguments(values, takesMode) {
  const modes = takesMode ? values.slice(1) : [];
  if (modes.some((value) => WRITE_MODE.test(value.value))) return [];
  return values.map((value) => value.value);
}

// New-Object's words past a reader's type name, or none for any other type.
function newObjectPaths(words) {
  let at = 0;
  if (words[at] && TYPE_NAME_PARAMETER.test(words[at].value)) at += 1;
  const type = words[at];
  if (!type || !READER_TYPE_NAME.test(type.value)) return [];
  const given = [...(type.values || []), ...words.slice(at + 1).flatMap((word) => [word, ...(word.values || [])])];
  const named = given.filter((word) => word.quoted || !word.value.startsWith("-"));
  return readArguments(named, TAKES_MODE.test(type.value));
}

module.exports = {
  dotNetReadPaths,
};
