"use strict";
/* global require, module */

const { isEnvTemplate, isPlainLookalike, ordinarilyNamed } = require("../secret-paths/secret-lookalikes.js");
const { pathReadings } = require("../path-forms/path-readings.js");
const { statsAt } = require("../path-forms/windows-paths.js");
const { recursiveReadTargets } = require("./recursive-read-targets.js");

// A lookalike such as `secrets.ts` can be read by name only when nothing on the line could have put a secret in it.
// So the line has to be plain all through: commands from a short list that only read, joined by `&&`, `;` or a pipe,
// with words every shell reads the same way. Anything else keeps the name rule.

const LINE_MAX_LENGTH = 4000;
const SEPARATOR = /[ \t]*(&&|;|\|(?!\|))[ \t]*/y;
const WORD =
  /[ \t]*(?:((?:[A-Za-z]:(?=[\\/]))?[\w./\\-]+|\d+,\d+p)|(["'])((?:[A-Za-z]:(?=[\\/]))?[\w ./\\=,-]+)\2)(?=[ \t;&|]|$)/y;

// The options each kind of command may have. One that writes a file, runs a program or isn't known isn't here.
const FILE_READER = {
  letters: /^-(?:\d+|[AbcEeFfhiLlmNnpqRruvwXx]+\d*)$/,
  names: ["-path", "-literalpath", "-raw", "-totalcount", "-tail", "-head", "-first", "-last"],
};
const SEARCH = {
  letters: /^-(?:[abcEeFGHhIilNnoPpqrSsvwx]+|[ABCm]\d*)$/,
  names: [
    ...["--hidden", "--line-number", "--ignore-case", "--no-heading", "--fixed-strings", "--word-regexp", "--count"],
    ...["-path", "-literalpath", "-pattern", "-simplematch", "-casesensitive", "-notmatch", "-quiet", "-list"],
    ...["-context", "-allmatches", "-raw"],
  ],
};
const LISTING = { letters: /^-[1AahlRrSt]+$/, names: ["-recurse", "-force", "-name", "-file", "-directory"] };
const READ_ONLY_COMMANDS = new Map([
  ...["cat", "type", "gc", "get-content", "head", "tail", "less", "more", "bat", "nl", "wc"].map((name) => [
    name,
    FILE_READER,
  ]),
  ...["grep", "rg", "select-string"].map((name) => [name, SEARCH]),
  ...["ls", "dir"].map((name) => [name, LISTING]),
]);
const FINDSTR_OPTION = /^[-/][beilmnoprsvx]+$/i;
const SED_PRINTED_LINES = /^\d+(?:,\d+)?p$/;

function matchAt(pattern, line, index) {
  pattern.lastIndex = index;
  return pattern.exec(line);
}

// The line's commands, each with its words and what joins it to the next, or null when any part isn't plain.
function plainCommands(line) {
  const commands = [{ words: [] }];
  let index = 0;
  while (index < line.length) {
    const command = commands[commands.length - 1];
    const separator = matchAt(SEPARATOR, line, index);
    const word = separator ? null : matchAt(WORD, line, index);
    if (!separator && !word) return null;
    if (separator) {
      if (!command.words.length) return null;
      command.joinedBy = separator[1];
      commands.push({ words: [], readsPipe: separator[1] === "|" });
      index = SEPARATOR.lastIndex;
      continue;
    }
    index = WORD.lastIndex;
    const quoted = word[2] !== undefined;
    const text = quoted ? word[3] : word[1];
    command.words.push({ text, quoted, start: index - text.length - (quoted ? 1 : 0) });
  }
  return commands[commands.length - 1].words.length ? commands : null;
}

function onlyReads(command, place, kind) {
  const [name, ...operands] = command.words.map((word) => word.text);
  const called = name.toLowerCase();
  if (command.words[0].quoted) return false;
  if (called === "pwd") return !operands.length;
  if (called === "cd") {
    return place === 0 && operands.length === 1 && !operands[0].startsWith("-") && command.joinedBy !== "|";
  }
  if (called === "sed") {
    const [option, printed, ...files] = operands;
    return option === "-n" && SED_PRINTED_LINES.test(printed) && !files.some((file) => file.startsWith("-"));
  }
  if (called === "findstr") {
    return operands.every((word) => !/^[-/]/.test(word) || FINDSTR_OPTION.test(word));
  }
  const options = READ_ONLY_COMMANDS.get(called);
  if (!options) return false;
  // PowerShell hands the files a listing found to the next command, which can open them.
  if (options === LISTING && command.joinedBy === "|" && kind !== "bash") return false;
  const isKnown = (word) => options.letters.test(word) || options.names.includes(word.toLowerCase());
  return operands.every((word) => !word.startsWith("-") || isKnown(word));
}

// `cp .env.local.example .env.local`, the setup step a README gives, and nothing else.
function copiesOneTemplate(commands) {
  if (commands.length !== 1 || commands[0].words.length !== 3) return false;
  const [name, source, target] = commands[0].words;
  return (
    !name.quoted &&
    /^(?:cp|copy-item)$/i.test(name.text) &&
    isEnvTemplate(source.text) &&
    !source.text.startsWith("-") &&
    !target.text.startsWith("-")
  );
}

// The path a word opens, once a `cd` that starts the line has run.
function openedPath(word, folder, kind) {
  const isAbsolute = /^(?:[A-Za-z]:)?[\\/]/.test(word);
  const written = folder && !isAbsolute ? `${folder}/${word}` : word;
  return (kind === "bash" && pathReadings(written, { gitBash: true })[0]) || written;
}

// Whether a command searches anything but files it names, such as a whole folder. That prints files nobody named, and
// one of them may hold a real secret under a name Guard doesn't know (`config/prod.env`).
function searchesFolder({ words, readsPipe }, folder, { cwd, kind }) {
  const [name, ...operands] = words.map((word) => word.text);
  const searched = recursiveReadTargets(name, operands, undefined, { stdin: readsPipe, pattern: true });
  return searched.some((target) => !statsAt(openedPath(target.path, folder, kind), cwd)?.isFile());
}

// The line with an ordinary name in place of each lookalike it reads, for the shell check to look at again, or null
// when the line names no lookalike, does more than read, or searches a folder. `kind` is the shell's (see
// shellKindOf).
function lineWithOrdinaryNames(given, { cwd, kind }) {
  const line = given.trim();
  if (line.length > LINE_MAX_LENGTH) return null;
  // Only PowerShell reads a backslash as a folder's separator; in Bash it's an escape.
  if (kind !== "powershell" && line.includes("\\")) return null;
  const commands = plainCommands(line);
  if (!commands) return null;
  const copies = copiesOneTemplate(commands);
  if (!copies && !commands.every((command, place) => onlyReads(command, place, kind))) return null;

  const changesFolder = commands[0].words[0].text.toLowerCase() === "cd";
  const folder = changesFolder ? commands[0].words[1].text : "";
  if (!copies && commands.some((command) => searchesFolder(command, folder, { cwd, kind }))) return null;
  const files = copies
    ? [commands[0].words[1]]
    : commands.slice(changesFolder ? 1 : 0).flatMap((read) => read.words.slice(1));
  let ordinary = "";
  let copiedTo = 0;
  for (const { text, start } of files) {
    if (!isPlainLookalike(openedPath(text, folder, kind), cwd)) continue;
    ordinary += line.slice(copiedTo, start) + ordinarilyNamed(text);
    copiedTo = start + text.length;
  }
  return copiedTo ? ordinary + line.slice(copiedTo) : null;
}

module.exports = { lineWithOrdinaryNames };
