"use strict";
/* global require, module */

// What a staged file that isn't text can stop a commit for, and the parts of its reading worth checking.
// Such a file is read by its printable runs, and those aren't sentences. A reading that needs words around
// a value (a password told in a sentence, a guessed secret, a phone number) finds one there by chance, in
// a font's glyphs or a library's symbol names. So in a binary only a value with its own shape counts.

const { engineContext } = require("./engine-loader.js");

// ---------- Kinds a binary can hold ----------

// Kinds found by their own finder, each with a fixed shape: a key block's header, an AWS key's prefix,
// a login inside a connection link, a Twilio key pair. Every credential the engine finds by a regex counts
// too, since each of those is a service's prefix and a set length.
const OWN_SHAPE_FINDERS = ["private_key", "aws_access_key", "connection_string", "twilio_credentials"];

// An SSN has a fixed layout of digits, which the engine checks.
const SSN = "us_ssn";

// A card number written without spaces is only a run of digits, and a font's glyph data is full of those,
// one in ten passing the card check. So in a font or a program it needs a sign it's a card: the digits are grouped the
// way a card is printed, or a card word comes just before them. Every other file can hold people's data, with a
// column's name far from its values, so there any card counts.
const CARD = "credit_card";
const GROUPED_CARD = /^(?:(?:\d{4}[\s.-]){3,4}\d{1,4}|(?:\d{3}[\s.-]){5}\d|\d{4}[\s.-]\d{6}[\s.-]\d{4,5})$/;
const BARE_CARD = /(?<!\d)\d{12,19}(?!\d)/g;
const CARD_WORD_REACH = 32;
const CARD_WORDS = [
  // `card_number`, `customerCardNumber` and `CARD`, but not "discard" or "cardinality".
  /(?<![A-Za-z])card(?!i)|Card(?!i)|(?<![A-Z])CARD(?!I)/,
  /(?:credit|debit|bank)card|tarjeta|karte|(?<![a-z])(?:carte|cart[aã]o)(?![a-z])/i,
  /(?<![a-z])(?:visa|master ?card|amex|american express|discover|diners|jcb|union ?pay|maestro)(?![a-z])/i,
  // `cc=`, `ccnum: ` and `"cc_number": "`.
  /(?<![a-z])(?:cc|pan)(?:_?(?:num(?:ber)?|no))?["']?[ \t]*[:=][ \t]*["']?$/i,
];

// A password or a service's token counts only right after a setting name in its own run,
// like `aws_secret_access_key=` or `"db_password": "`. A value in backticks is code quoted in a
// message ("expected token: `,`"), and one past 128 characters is text, like a list of flags.
const LABELLED_KINDS = new Set(["password", "service_token"]);
const MAX_LABELLED_VALUE = 128;
const SETTING_NAME = String.raw`(?:pass|pwd|secret|token|key|auth|cred)[\w.-]*["']?[ \t]*[:=][ \t]*["']?`;
const SETTING_BEFORE_VALUE = new RegExp(`${SETTING_NAME}$`, "i");
// A library's own text can look like a setting too: `RefreshTokenRequest::ProcessResponse` is a C++ name, and
// `failed to open key: 0x%x` is a message with a place for a number.
const CPP_NAME = /::$/;
const PRINTF_NUMBER = /^0x%/;

let shapeKinds;

function ownShapeKinds() {
  if (shapeKinds) return shapeKinds;
  const patterns = engineContext().Clotr.PATTERNS;
  const byRegex = patterns.filter((pattern) => pattern.group === "credentials" && pattern.regex);
  shapeKinds = new Set([...byRegex.map((pattern) => pattern.id), ...OWN_SHAPE_FINDERS]);
  return shapeKinds;
}

// What a font starts with: TrueType (two marks), OpenType, a collection of fonts, WOFF and WOFF2.
const FONT_STARTS = ["\x00\x01\x00\x00", "true", "OTTO", "ttcf", "wOFF", "wOF2"];
// What a program or a library starts with: Linux, then macOS for one processor and for several, then WebAssembly.
const PROGRAM_STARTS = [
  "\x7fELF",
  "\xfe\xed\xfa\xce",
  "\xfe\xed\xfa\xcf",
  "\xce\xfa\xed\xfe",
  "\xcf\xfa\xed\xfe",
  "\xca\xfe\xba\xbe",
  "\x00asm",
];
// A Windows program starts "MZ", which is short enough to turn up elsewhere, so the place its header names has to
// hold "PE" too.
const WINDOWS_START = "MZ";
const WINDOWS_HEADER_PLACE = 60;
const WINDOWS_HEADER = "PE\0\0";

function startsWithAny(bytes, starts) {
  return starts.some((start) => bytes.subarray(0, start.length).toString("latin1") === start);
}

function isWindowsProgram(bytes) {
  if (!startsWithAny(bytes, [WINDOWS_START]) || bytes.length < WINDOWS_HEADER_PLACE + 4) return false;
  const place = bytes.readUInt32LE(WINDOWS_HEADER_PLACE);
  return bytes.subarray(place, place + WINDOWS_HEADER.length).toString("latin1") === WINDOWS_HEADER;
}

// Whether a file is a font or a program, the two kinds full of digits that only look like cards.
function isFontOrProgram(bytes) {
  return startsWithAny(bytes, [...FONT_STARTS, ...PROGRAM_STARTS]) || isWindowsProgram(bytes);
}

// Whether a find in a binary's piece counts. `start` and `end` are the find's place in `piece`, and `anyCard`
// is whether a card number counts with no other sign, as it does in every file but a font or a program.
function countsInBinary(kind, piece, start, end, anyCard) {
  if (ownShapeKinds().has(kind) || kind === SSN) return true;
  if (kind === CARD) return anyCard || looksLikeCard(piece, start, end);
  if (LABELLED_KINDS.has(kind)) return isLabelledValue(piece, start, end);
  return false;
}

function looksLikeCard(piece, start, end) {
  // The engine reads digits on across a line break, so a find can run past its piece.
  if (end <= piece.length && GROUPED_CARD.test(piece.slice(start, end))) return true;
  return hasCardWordBefore(piece, start);
}

function hasCardWordBefore(text, start) {
  const before = text.slice(Math.max(0, start - CARD_WORD_REACH), start);
  const onSameLine = before.slice(before.lastIndexOf("\n") + 1);
  return CARD_WORDS.some((word) => word.test(onSameLine));
}

// The found card numbers that have a card word before any of their copies in `text`. The engine gives a
// repeated value only where it first stands, and that copy may be the bare one.
function cardsWithCardWord(text, findings) {
  const cards = findings.filter((finding) => finding.kind === CARD);
  const found = new Set(cards.map((finding) => text.slice(finding.start, finding.end)));
  const named = new Set();
  if (!found.size) return named;
  for (const match of text.matchAll(BARE_CARD)) {
    if (found.has(match[0]) && hasCardWordBefore(text, match.index)) named.add(match[0]);
  }
  return named;
}

function isLabelledValue(piece, start, end) {
  if (end > piece.length || end - start > MAX_LABELLED_VALUE) return false;
  if (piece[start] === "`" || PRINTF_NUMBER.test(piece.slice(start, end))) return false;
  if (CPP_NAME.test(piece.slice(0, start + 1))) return false;
  return SETTING_BEFORE_VALUE.test(piece.slice(0, start));
}

// ---------- The pieces worth checking ----------

// A binary of a few megabytes has thousands of runs, and the engine takes seconds over them all. Only the
// places where a counted kind could start are checked: a match of a shape kind's own regex or finder, a
// setting name with a value after it, or nine or more digits standing alone (not inside a symbol's hash).
const SETTING_WITH_VALUE = new RegExp(`${SETTING_NAME}(?=[^\\s"'])`, "gi");
const DIGIT_RUN = /(?<!\w)\d(?:[ -]?\d){8,}(?!\w)/g;

// Around each match, this much of its line is kept, so a value and its setting name are read whole.
const BEFORE_MATCH = 64;
const AFTER_MATCH = 256;

// The parts of `lines` around every match, each a piece of one line.
function piecesWorthChecking(lines) {
  const text = lines.join("\n");
  const starts = lineStarts(lines);
  const windows = new Map();
  for (const [start, end] of matchesIn(text)) {
    const index = lineIndexAt(starts, start);
    const from = Math.max(0, start - starts[index] - BEFORE_MATCH);
    const to = Math.min(lines[index].length, end - starts[index] + AFTER_MATCH);
    if (!windows.has(index)) windows.set(index, []);
    windows.get(index).push([from, to]);
  }
  const pieces = [];
  for (const index of [...windows.keys()].sort((a, b) => a - b)) {
    for (const [from, to] of merged(windows.get(index))) pieces.push(lines[index].slice(from, to));
  }
  return pieces;
}

// Where each match starts and ends in `text`.
function matchesIn(text) {
  const found = [];
  const patterns = engineContext().Clotr.PATTERNS.filter((pattern) => ownShapeKinds().has(pattern.id));
  for (const pattern of patterns) {
    if (pattern.regex) addMatches(found, text, new RegExp(pattern.regex.source, pattern.regex.flags));
    else addValues(found, text, pattern.find(text));
  }
  addMatches(found, text, new RegExp(SETTING_WITH_VALUE.source, SETTING_WITH_VALUE.flags));
  addMatches(found, text, new RegExp(DIGIT_RUN.source, DIGIT_RUN.flags));
  return found;
}

function addMatches(found, text, regex) {
  for (const match of text.matchAll(regex)) found.push([match.index, match.index + match[0].length]);
}

// A finder gives the values it found, so each is looked up wherever it sits in the text.
function addValues(found, text, values) {
  for (const value of new Set(values.filter((item) => typeof item === "string" && item))) {
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
      found.push([at, at + value.length]);
    }
  }
}

function lineStarts(lines) {
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return starts;
}

// The index of the line `position` falls in, found by halving `starts`.
function lineIndexAt(starts, position) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= position) low = middle;
    else high = middle - 1;
  }
  return low;
}

// Overlapping [from, to] windows of one line, joined.
function merged(windows) {
  const sorted = [...windows].sort((a, b) => a[0] - b[0]);
  const joined = [sorted[0]];
  for (const [from, to] of sorted.slice(1)) {
    const last = joined[joined.length - 1];
    if (from <= last[1]) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

module.exports = { isFontOrProgram, countsInBinary, cardsWithCardWord, piecesWorthChecking, lineIndexAt };
