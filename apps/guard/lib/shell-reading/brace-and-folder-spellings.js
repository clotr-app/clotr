"use strict";
/* global module */

// ---------- Brace lists and working-folder names ----------

// Bash opens `cat {.env,a}` as `cat .env a`, and `$PWD/cfg` or `$(pwd)/cfg` as `./cfg`. The command is read
// once more with those written out, so a reader's words show the files it opens.

// Most words one brace list may become. A longer list is left as written, as before.
const BRACE_WORDS_MOST = 256;
// Where a word ends outside quotes.
const WORD_END = /[\s;&|()<>]/;
// The working folder's names at a word's start, each followed by a `/`. Only these four, since `$PWD` and
// `pwd` are the shell's own; any other variable may hold anything.
const FOLDER_NAMES = [
  { written: "${PWD}", length: 6 },
  { written: "$PWD", length: 4 },
  { written: "$(pwd)", length: 6 },
  { written: "`pwd`", length: 5 },
];

// The command with each unquoted brace list written out and each working-folder name at a word's start as
// `.`, or the command itself when it has neither. Not for PowerShell, whose braces hold a script block.
function spelledOutCommand(text, kind) {
  if (kind === "powershell") return text;
  if (!text.includes("{") && !/\$\{?PWD|pwd/.test(text)) return text;
  const words = shellWordsWithPlaces(text);
  if (!words) return text;
  let out = "";
  let last = 0;
  for (const word of words) {
    const spelled = spelledOutWord(text.slice(word.start, word.end), word.quotes);
    if (spelled === null) continue;
    out += text.slice(last, word.start) + spelled;
    last = word.end;
  }
  return last ? out + text.slice(last) : text;
}

// The words of the text, each with its place and the places inside it that are quoted. Null when a quote is
// left open, since Bash runs nothing of that.
function shellWordsWithPlaces(text) {
  const words = [];
  let word = null;
  let quote = "";
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (!word && !WORD_END.test(char)) word = { start: at, end: at, quotes: [] };
    if (!word) continue;
    if (quote) {
      if (char === "\\" && quote === '"') at += 1;
      else if (char === quote) quote = "";
      word.quotes.push(at - word.start);
      continue;
    }
    if (char === "\\") {
      word.quotes.push(at - word.start, at + 1 - word.start);
      at += 1;
    } else if ((char === "$" && text[at + 1] === "(") || char === "`") {
      // A command substitution stays in its word, and nothing inside it is written out.
      const close = substitutionEnd(text, at);
      if (close < 0) return null;
      for (let inside = at; inside <= close; inside += 1) word.quotes.push(inside - word.start);
      at = close;
    } else if (char === "'" || char === '"') {
      quote = char;
      word.quotes.push(at - word.start);
    } else if (WORD_END.test(char)) {
      word.end = at;
      words.push(word);
      word = null;
    }
  }
  if (quote) return null;
  if (word) {
    word.end = text.length;
    words.push(word);
  }
  return words;
}

// Where the substitution starting at `at` ends, or -1 when it's left open.
function substitutionEnd(text, at) {
  if (text[at] === "`") return text.indexOf("`", at + 1);
  let depth = 0;
  for (let index = at + 1; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")" && --depth === 0) return index;
  }
  return -1;
}

// One word written out, or null when it stays as it is.
function spelledOutWord(word, quotes) {
  const mask = quotedMask(word.length, quotes);
  let changed = false;
  let value = word;
  let valueMask = mask;
  const folder = FOLDER_NAMES.find((name) => word.startsWith(name.written) && word[name.length] === "/");
  if (folder) {
    // The name's last letter becomes the `.`, so the mask keeps from there.
    value = "." + word.slice(folder.length);
    valueMask = mask.slice(folder.length - 1);
    changed = true;
  } else if (word.startsWith('"$PWD"/') || word.startsWith('"${PWD}"/')) {
    value = "." + word.slice(word.indexOf("/"));
    valueMask = mask.slice(word.indexOf("/") - 1);
    changed = true;
  }
  const expanded = expandBraces(value, valueMask);
  if (expanded) return expanded.join(" ");
  return changed ? value : null;
}

// ---------- Quoted places ----------

// A word's quoted places are kept as a mask, one letter for each of the word's letters, so a brace choice
// takes its part of the mask with one slice instead of copying every quoted place.
const QUOTED = "q";
const PLAIN = ".";

function quotedMask(length, quotes) {
  const letters = new Array(length).fill(PLAIN);
  for (const at of quotes) {
    if (at >= 0 && at < length) letters[at] = QUOTED;
  }
  return letters.join("");
}

// ---------- Brace lists ----------

// The words a brace list in `word` makes, outermost first, or null for none. `mask` marks the quoted
// places, where a brace or comma is a letter. A `${` is a variable, not a list.
function expandBraces(word, mask) {
  let results = [{ text: word, mask }];
  let grew = false;
  for (let round = 0; round < 8; round += 1) {
    const lists = results.map((item) => firstBraceList(item.text, item.mask));
    if (!lists.some(Boolean)) break;
    // The round's words are counted before any is made, so a list past the limit makes none.
    const count = lists.reduce((sum, list) => sum + (list ? list.choices.length : 1), 0);
    if (count > BRACE_WORDS_MOST) return null;
    results = results.flatMap((item, index) => wordsOfList(item, lists[index]));
    grew = true;
  }
  return grew ? results.map((item) => item.text) : null;
}

// The words one item makes with its first brace list written out, or the item itself when it has none.
function wordsOfList(item, list) {
  if (!list) return [item];
  const { open, close } = list;
  return list.choices.map((choice) => ({
    text: item.text.slice(0, open) + choice.text + item.text.slice(close + 1),
    mask: item.mask.slice(0, open) + choice.mask + item.mask.slice(close + 1),
  }));
}

// The first brace list in the text, with a comma at its top level, as `{ open, close, choices }`, or null.
// One pass: each open brace waits on a stack for its close, and keeps the commas at its own top level.
function firstBraceList(text, mask) {
  const waiting = [];
  let listsWaiting = 0;
  let first = null;
  for (let at = 0; at < text.length; at += 1) {
    if (mask[at] === QUOTED) continue;
    const char = text[at];
    if (char === "{") {
      // A `${` is a variable. It still holds the braces inside it, but it's never a list.
      const canList = text[at - 1] !== "$";
      waiting.push({ open: at, canList, commas: [] });
      if (canList) listsWaiting += 1;
    } else if (char === "," && waiting.length) {
      waiting[waiting.length - 1].commas.push(at);
    } else if (char === "}" && waiting.length) {
      const brace = waiting.pop();
      if (brace.canList) listsWaiting -= 1;
      if (brace.canList && brace.commas.length && (!first || brace.open < first.open)) {
        first = braceList(text, mask, brace, at);
      }
      // Once no earlier brace could still close as a list, the first list is known.
      if (first && !listsWaiting) return first;
    }
  }
  return first;
}

// The list from `brace` to the close at `close`, its choices split at the commas.
function braceList(text, mask, brace, close) {
  const edges = [brace.open, ...brace.commas, close];
  const choices = [];
  for (let index = 0; index + 1 < edges.length; index += 1) {
    const from = edges[index] + 1;
    const to = edges[index + 1];
    choices.push({ text: text.slice(from, to), mask: mask.slice(from, to) });
  }
  return { open: brace.open, close, choices };
}

module.exports = {
  spelledOutCommand,
};
