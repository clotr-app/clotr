"use strict";
/* global require, module */

const { parseShellCommands, SHELL_PARSE_MIN_STEPS, SHELL_PARSE_STEPS_PER_CHAR } = require("./command-line-parser.js");
const { SEARCH_VALUE_OPTIONS } = require("./search-pattern-words.js");
const { isSecretFile } = require("../secret-files.js");

// ---------- A grep for "creds" ----------

// The engine reads "creds" followed by a path, `creds docs/a.md`, as a login and its password. A grep that
// searches for the word in a notes file is the common case, and it sends nothing. This finds the file words
// of such a grep in Bash, so the check can set that one finding aside. Every other form keeps its answer.

// grep and its two old names, ripgrep, and `git grep`. ack, ag and zgrep aren't read here.
const GREP_NAME = /^[ef]?grep$/;
const RIPGREP_NAME = "rg";
// Where a shell finds these tools. A name under another folder keeps its answer.
const SYSTEM_FOLDER = /^\/(?:usr\/)?(?:local\/)?bin\//;
// Words that start a command or a condition, and leave the command after them as it is.
const COMMAND_KEYWORD = /^(?:if|elif|while|until|then|do|else|!)$/;
// Words that run the next word as the command, with nothing else changed.
const RUN_AS_IS = /^(?:time|nice|nohup|command|sudo|env)$/;
// `timeout 10 grep ...`: the time limit, in seconds or with a unit.
const TIMEOUT_LIMIT = /^\d+(?:\.\d+)?[smhd]?$/;
// Shells that run a script given after `-c`.
const SCRIPT_SHELL = /^(?:sh|bash|zsh|dash|ksh)$/;
// What may come just before a command's first word, past any spaces: the start, a separator, or a `$( )`,
// `( )` or backtick opening. An array, `x=(grep creds a.md)`, isn't a command.
const SEPARATOR = /[;&|\n`]/;
const SPACE = /[ \t]/;
// How deep `bash -c` scripts are read.
const SCRIPT_DEPTH_MAX = 1;

// ---------- File words ----------

// A file word: a relative path of plain letters, with no `..` step.
const PLAIN_PATH = /^(?![-~/])[\w.\-/]+$/;
const PARENT_STEP = /(?:^|\/)\.\.(?:\/|$)/;
// Files that hold encrypted or key material keep the check's answer.
const KEY_FILE_END = /\.(?:enc|gpg|pgp|age|asc|kdbx|key|pem|p12|pfx|jks|keystore)$/i;
// A glob only in the last step and only over notes files, `docs/*.md`, so it can't match a key or a
// secrets file.
const NOTES_GLOB = /^(?:[\w.-]+\/)*\*\.(?:md|txt|rst|adoc)$/;

// ---------- Redirects ----------

// An output redirect: `>`, `>>`, `2>`, `&>`, written alone or with its target, `2>/dev/null`.
const OUTPUT_REDIRECT = /^(?:\d*|&)>>?(.*)$/;
// A copy or close of a stream, `2>&1`, `>&2`, `2>&-`.
const STREAM_COPY = /^&(?:\d+|-)$/;
// Where output may go: nowhere, or a plain file in the temporary folder or the project.
const DISCARD = "/dev/null";
const TEMP_FILE = /^\/tmp\/[\w-][\w.-]*$/;
const DOT_STEP = /(?:^|\/)\./;

// ---------- Options ----------

// The search options read here. Any other option that takes a value keeps the check's answer, since it may
// name a file the search reads (`-f`) or search folders (`-r` alone is fine, `--include=` is not read).
// Context and count options take a number.
const NUMBER_LETTERS = "ABCm";
const NUMBER_OPTION = /^--(?:after-context|before-context|context|max-count)$/;
// `-e` and `--regexp` give the pattern.
const PATTERN_LETTER = "e";
const PATTERN_OPTION = "--regexp";
// `--color=never` and the like only change how lines are shown.
const COLOR_OPTION = /^--colou?r(?:=(?:never|always|auto))?$/;
const NUMBER = /^\d+$/;

// The [start, end) spans of the file words of each grep for "creds" in `text`, a Bash command, moved by
// `offset`. None when the command can't be read.
function credsSearchFileSpans(text, offset = 0, depth = 0) {
  let commands;
  try {
    const work = { left: SHELL_PARSE_MIN_STEPS + SHELL_PARSE_STEPS_PER_CHAR * text.length };
    const parsed = parseShellCommands(text, "bash", work);
    if (parsed.unclosed || parsed.stray) return [];
    commands = parsed.commands;
  } catch {
    return [];
  }
  const spans = [];
  for (const command of commands) {
    spans.push(...commandFileSpans(text, command, offset, depth));
  }
  return spans;
}

function commandFileSpans(text, command, offset, depth) {
  if (!plainCommand(command) || !command.words.length) return [];
  if (!startsCommand(text, command.words[0].start)) return [];
  const words = withoutOutputRedirects(text, command.words);
  if (!words) return [];
  const rest = afterLeadingWords(text, words);
  if (!rest.length || !plainWord(text, rest[0])) return [];
  const name = rest[0].value.replace(SYSTEM_FOLDER, "");
  if (SCRIPT_SHELL.test(name)) return scriptFileSpans(text, rest, offset, depth);
  const search = searchTool(text, name, rest);
  if (!search) return [];
  const spans = grepFileSpans(text, search.tool, search.words);
  return spans.map(([start, end]) => [start + offset, end + offset]);
}

// Whether a command may start at `at`. Read back from there only, so a long text costs no more per command.
function startsCommand(text, at) {
  let before = at - 1;
  while (before >= 0 && SPACE.test(text[before])) before -= 1;
  if (before < 0 || SEPARATOR.test(text[before])) return true;
  if (text[before] !== "(") return false;
  return text[before - 1] !== "=";
}

// The words after any keyword or runner in front: `if`, `!`, `sudo`, `timeout 10`.
function afterLeadingWords(text, words) {
  let at = 0;
  while (at < words.length && bareWord(text, words[at])) {
    const word = words[at].value;
    if (COMMAND_KEYWORD.test(word) || RUN_AS_IS.test(word)) at += 1;
    else if (word === "timeout" && TIMEOUT_LIMIT.test(words[at + 1]?.value ?? "")) at += 2;
    else break;
  }
  return words.slice(at);
}

// The tool and its words after the name, for grep, rg and `git grep`.
function searchTool(text, name, words) {
  if (GREP_NAME.test(name)) return { tool: "grep", words: words.slice(1) };
  if (name === RIPGREP_NAME) return { tool: "rg", words: words.slice(1) };
  if (name !== "git" || words.length < 2) return null;
  if (!plainWord(text, words[1]) || words[1].value !== "grep") return null;
  return { tool: "git-grep", words: words.slice(2) };
}

// `bash -c "grep ..."`: the script is read on its own, when it is one quoted word with nothing escaped.
function scriptFileSpans(text, words, offset, depth) {
  if (depth >= SCRIPT_DEPTH_MAX || words.length !== 3) return [];
  const [, flag, script] = words;
  if (!plainWord(text, flag) || flag.value !== "-c") return [];
  const quote = text[script.start];
  if ((quote !== '"' && quote !== "'") || text[script.end - 1] !== quote) return [];
  if (text.slice(script.start + 1, script.end - 1) !== script.value) return [];
  return credsSearchFileSpans(script.value, offset + script.start + 1, depth + 1);
}

// ---------- The grep's words ----------

// The file words after a pattern that holds "creds", when every word is one this reads.
function grepFileSpans(text, tool, words) {
  const options = readOptions(text, tool, words);
  if (!options) return [];
  let rest = words.slice(options.end);
  const patterns = options.patterns;
  if (!patterns.length) {
    if (!rest.length) return [];
    patterns.push(rest[0].value);
    rest = rest.slice(1);
  }
  if (!patterns.some((pattern) => /creds/i.test(pattern))) return [];
  if (patterns.some((pattern) => pattern.startsWith("-"))) return [];
  // `git grep creds -- docs/a.md`: a `--` may end the options after the pattern too.
  if (rest.length && bareWord(text, rest[0]) && rest[0].value === "--") rest = rest.slice(1);
  if (!rest.length || !rest.every((word) => plainFileWord(text, word))) return [];
  return rest.map((word) => [word.start, word.end]);
}

// The options before the pattern: where they end, and any pattern given by `-e`. Null when one isn't read.
function readOptions(text, tool, words) {
  const patterns = [];
  let at = 0;
  while (at < words.length) {
    const word = words[at];
    if (!plainWord(text, word)) return null;
    const option = word.value;
    if (option === "--") return { end: at + 1, patterns };
    if (!option.startsWith("-") || option === "-") break;
    const taken = option.startsWith("--")
      ? longOption(text, tool, option, words[at + 1], patterns)
      : shortOptions(text, tool, option, words[at + 1], patterns);
    if (taken === null) return null;
    at += 1 + taken;
  }
  return { end: at, patterns };
}

// A long option: how many words after it it takes, or null when it isn't read.
function longOption(text, tool, option, next, patterns) {
  if (COLOR_OPTION.test(option)) return 0;
  const [name, value] = splitAtEquals(option);
  if (NUMBER_OPTION.test(name)) return optionValue(text, value, next, (given) => NUMBER.test(given));
  if (name === PATTERN_OPTION) return optionValue(text, value, next, (given) => patterns.push(given) > 0);
  if (value !== null || valueOptions(tool).long.test(name)) return null;
  return 0;
}

// `git grep` takes grep's options, and `-O` or `--open-files-in-pager` runs a pager on the files, so any use of
// it keeps the answer.
const GIT_GREP_OPTIONS = {
  short: `${SEARCH_VALUE_OPTIONS.grep.short}O`,
  long: new RegExp(`${SEARCH_VALUE_OPTIONS.grep.long.source}|^--open-files-in-pager$`),
};

function valueOptions(tool) {
  return tool === "git-grep" ? GIT_GREP_OPTIONS : SEARCH_VALUE_OPTIONS[tool];
}

// A cluster of short options, `-n`, `-qi`, `-C2`, `-A 3`, `-ie creds`.
function shortOptions(text, tool, option, next, patterns) {
  // A cluster holding a letter that takes a value not read above keeps the answer.
  const valueLetters = valueOptions(tool).short;
  const letters = option.slice(1);
  const at = [...letters].findIndex((letter) => valueLetters.includes(letter));
  if (at < 0) return 0;
  const letter = letters[at];
  const attached = at < letters.length - 1 ? letters.slice(at + 1) : null;
  if (NUMBER_LETTERS.includes(letter)) return optionValue(text, attached, next, (given) => NUMBER.test(given));
  if (letter === PATTERN_LETTER) return optionValue(text, attached, next, (given) => patterns.push(given) > 0);
  return null;
}

// The option's value, written after it (`-A3`, `--context=3`) or as the next word: how many words it takes,
// or null when the value isn't one `accept` takes.
function optionValue(text, attached, next, accept) {
  if (attached !== null) return accept(attached) ? 0 : null;
  if (!next || !plainWord(text, next)) return null;
  return accept(next.value) ? 1 : null;
}

function splitAtEquals(option) {
  const at = option.indexOf("=");
  if (at < 0) return [option, null];
  return [option.slice(0, at), option.slice(at + 1)];
}

function plainFileWord(text, word) {
  if (!plainWord(text, word) && !globWord(text, word)) return false;
  const path = word.value;
  if (PARENT_STEP.test(path) || KEY_FILE_END.test(path)) return false;
  // A secret file's name keeps the answer. Guard's file check doesn't read every tool's file words
  // (`git grep`), so this can't lean on it.
  if (isSecretFile(path)) return false;
  return PLAIN_PATH.test(path) || NOTES_GLOB.test(path);
}

function globWord(text, word) {
  return bareWord(text, word) && NOTES_GLOB.test(word.value);
}

// ---------- Output redirects ----------

// The words without their output redirects, when each one writes to nowhere, a stream or a plain file. Null
// when one writes elsewhere.
function withoutOutputRedirects(text, words) {
  const kept = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];
    const redirect = bareWord(text, word) ? OUTPUT_REDIRECT.exec(word.value) : null;
    if (!redirect) {
      kept.push(word);
      continue;
    }
    let target = redirect[1];
    if (!target) {
      const next = words[at + 1];
      if (!next || !plainWord(text, next)) return null;
      target = next.value;
      at += 1;
    }
    if (!redirectTarget(target)) return null;
  }
  return kept;
}

function redirectTarget(target) {
  if (target === DISCARD || STREAM_COPY.test(target) || TEMP_FILE.test(target)) return true;
  // A file whose name starts with a dot, like `.env.local`, keeps the answer.
  return PLAIN_PATH.test(target) && !PARENT_STEP.test(target) && !DOT_STEP.test(target);
}

// ---------- Plain words ----------

// A command with nothing fed in: no here-doc, here-string or input redirection.
function plainCommand(command) {
  if (command.heredocs.length || command.hereStrings.length || command.inputs.length) return false;
  return !command.stdinFrom.length && !command.expands.length && !command.bodies.length;
}

// A word written as the shell takes it, with nothing quoted or escaped.
function bareWord(text, word) {
  return text.slice(word.start, word.end) === word.value;
}

// A plain word written as the shell takes it, or a pattern in plain quotes (`"creds"`, `'creds'`).
function plainWord(text, word) {
  const written = text.slice(word.start, word.end);
  if (written === word.value) return /^[\w.\-/|=]+$/.test(written);
  const quote = written[0];
  if ((quote !== '"' && quote !== "'") || written[written.length - 1] !== quote) return false;
  return written.slice(1, -1) === word.value && /^[\w.\-/| ]+$/.test(word.value);
}

module.exports = {
  credsSearchFileSpans,
};
