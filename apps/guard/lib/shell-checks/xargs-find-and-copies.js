"use strict";
/* global require, module */

const path = require("path");
const { isSecretFile } = require("../secret-files.js");
const { runReadOnlyGit } = require("./read-only-git.js");
const { GIT_LIST_MOST_MS, secretAmongListed, folderWildcard } = require("./git-and-gh-reads.js");
const { EMPTY_FILTERS, GREP_PARSE, RG_PARSE } = require("../shell-reading/recursive-read-targets.js");
const { searchToolOf } = require("../shell-reading/search-pattern-words.js");
const { SHELL_READER_AT } = require("../shell-reading/file-reading-commands.js");
const { commandName, commandStart, shellRedirection } = require("../shell-reading/nested-commands.js");
const { FOLLOW_PLAIN } = require("./folder-changes-and-variables.js");
const { secretOperandOpened, secretInReaderTargets } = require("./opened-file-check.js");
const { unseenLocation } = require("../path-forms/windows-paths.js");
const {
  copyExclusion,
  rsyncFilters,
  linesOfSmallFile,
  splitsAtNul,
} = require("../shell-reading/rsync-filter-rules.js");

// ---------- Names passed on ----------

function plainWord(value) {
  return { value, start: -1, end: -1, quoted: false, partQuoted: false };
}

// The file `xargs -a` takes its names from: its lines become the command's words, so the command shows what's
// in it.
function xargsArgFile(options) {
  for (let at = 0; at < options.length; at += 1) {
    const { value } = options[at];
    if (value === "-a" || value === "--arg-file") return options[at + 1]?.value ?? null;
    const glued = /^(?:-a|--arg-file=)([\s\S]+)$/.exec(value);
    if (glued) return glued[1];
  }
  return null;
}

// ---------- xargs' own options ----------

// xargs' short options. Valued ones take the rest of the word or the next word; GNU's -e, -i and -l take
// only the rest of the word. -J, -R and -S are the BSD and macOS ones.
const XARGS_SHORT_VALUED = "adEILnPsJRS";
const XARGS_SHORT_GLUED = "eil";
const XARGS_SHORT_FLAGS = "0rtpxo";
// xargs' long options: those that take a value, those that take one only after `=`, and switches.
const XARGS_LONG_VALUED = ["arg-file", "delimiter", "max-args", "max-procs", "max-chars", "process-slot-var"];
const XARGS_LONG_GLUED = ["replace", "max-lines", "eof"];
const XARGS_LONG_FLAGS = [
  ...["null", "no-run-if-empty", "verbose", "interactive", "exit", "open-tty", "show-limits", "help", "version"],
];
const XARGS_LONG_ALL = [...XARGS_LONG_VALUED, ...XARGS_LONG_GLUED, ...XARGS_LONG_FLAGS];

// The options that put each name where a replace string is, so xargs adds none at the end.
const XARGS_REPLACE = ["I", "i", "J", "replace"];

// How xargs' options read: `{ start, argFiles, replaces }`, where the command it runs starts in `words`, past
// its options and their values, the files `-a` or `--arg-file` give it names from, and whether it puts names
// in place of a replace string (see XARGS_REPLACE). Null when an option can't
// be read. xargs stops at its first word that isn't an option, so the rest is the command's.
function xargsOptions(words, nameAt) {
  const argFiles = [];
  let replaces = false;
  let at = nameAt + 1;
  while (at < words.length) {
    const word = words[at];
    const redirection = shellRedirection(word);
    if (redirection) {
      at += redirection === "word" ? 2 : 1;
      continue;
    }
    const { value } = word;
    if (value === "--") return { start: at + 1, argFiles, replaces };
    if (!/^-./.test(value)) return { start: at, argFiles, replaces };
    const option = value.startsWith("--") ? xargsLongOption(value) : xargsShortOption(value);
    if (!option) return null;
    const given = option.takesNext ? words[at + 1]?.value : option.glued;
    if (option.takesNext && given === undefined) return null;
    if (option.name === "a" || option.name === "arg-file") argFiles.push(given);
    if (XARGS_REPLACE.includes(option.name)) replaces = true;
    at += option.takesNext ? 2 : 1;
  }
  return { start: at, argFiles, replaces };
}

// A long option as `{ name, glued, takesNext }`, or null for one xargs doesn't have. Like getopt, it takes
// any start of a name that only one name has.
function xargsLongOption(value) {
  const [written, glued] = value.slice(2).split(/=([\s\S]*)/);
  const name = xargsLongName(written);
  if (!name) return null;
  if (glued !== undefined) return XARGS_LONG_FLAGS.includes(name) ? null : { name, glued, takesNext: false };
  return { name, glued: undefined, takesNext: XARGS_LONG_VALUED.includes(name) };
}

// The long option a written name stands for: itself, or the one name it starts. Null for none, or for a
// start of more than one name.
function xargsLongName(written) {
  if (XARGS_LONG_ALL.includes(written)) return written;
  const matches = XARGS_LONG_ALL.filter((long) => long.startsWith(written));
  return matches.length === 1 ? matches[0] : null;
}

// A word of short options as its last one, `{ name, glued, takesNext }`, or null for a letter xargs doesn't
// have.
function xargsShortOption(value) {
  for (let at = 1; at < value.length; at += 1) {
    const letter = value[at];
    const rest = value.slice(at + 1);
    if (XARGS_SHORT_GLUED.includes(letter)) return { name: letter, glued: rest, takesNext: false };
    if (XARGS_SHORT_VALUED.includes(letter)) return { name: letter, glued: rest, takesNext: !rest };
    if (!XARGS_SHORT_FLAGS.includes(letter)) return null;
  }
  return { name: value[value.length - 1], glued: undefined, takesNext: false };
}

// ---------- Patterns and scripts in xargs' command ----------

// How each reader's words are read for its patterns or script: the short and long options that take a value,
// those whose value is a pattern or script, and those that give them from a file instead. Without one of
// those, the first operand is the pattern or script. sed's -i takes only the rest of its word.
const PATTERN_READERS = {
  grep: { parse: GREP_PARSE, pattern: ["e", "regexp"], fromFile: ["f", "file"] },
  rg: { parse: RG_PARSE, pattern: ["e", "regexp"], fromFile: ["f", "file"] },
  sed: {
    parse: { shortValues: "efl", longValues: ["expression", "file", "line-length"] },
    pattern: ["e", "expression"],
    fromFile: ["f", "file"],
    glued: "i",
  },
  awk: { parse: { shortValues: "fvF", longValues: [] }, pattern: [], fromFile: ["f"] },
};

// The words of a reader that are its search patterns or its script, never files it opens (`grep -e .env`,
// `sed 's/.env/x/'`, `awk '/id_rsa/'`). Guard reads them so only inside the command xargs runs, where the
// names xargs adds come after them. `words` are the reader's words past its name.
function patternWords(reader, words) {
  const tool = searchToolOf(reader) || reader.toLowerCase();
  const readerSpec = PATTERN_READERS[tool];
  const found = new Set();
  if (!readerSpec) return found;
  const { parse, pattern, fromFile, glued = "" } = readerSpec;
  let fromOptions = false;
  let firstOperand = null;
  let onlyOperands = false;
  for (let at = 0; at < words.length; at += 1) {
    const { value } = words[at];
    if (onlyOperands || value === "-" || !value.startsWith("-")) {
      firstOperand = firstOperand ?? words[at];
      continue;
    }
    if (value === "--") {
      onlyOperands = true;
      continue;
    }
    const option = optionAt(value, parse, glued);
    if (pattern.includes(option.name) || fromFile.includes(option.name)) fromOptions = true;
    if (!option.takesNext || at + 1 >= words.length) continue;
    at += 1;
    if (pattern.includes(option.name)) found.add(words[at]);
  }
  if (!fromOptions && firstOperand) found.add(firstOperand);
  return found;
}

// The option a word ends on, as `{ name, takesNext }`: the last short letter or the long name, and whether
// its value is the next word.
function optionAt(value, parse, glued) {
  if (value.startsWith("--")) {
    const name = value.slice(2).split("=")[0];
    return { name, takesNext: !value.includes("=") && parse.longValues.includes(name) };
  }
  for (let at = 1; at < value.length; at += 1) {
    const letter = value[at];
    if (glued.includes(letter)) return { name: letter, takesNext: false };
    if (parse.shortValues.includes(letter)) return { name: letter, takesNext: at + 1 === value.length };
  }
  return { name: value[value.length - 1], takesNext: false };
}

// The first word after xargs that's a secret file, for options Guard can't read: any word might be a file
// the command it runs opens.
function secretInXargsWords(words, nameAt, cwd, shellGlobs) {
  for (const word of words.slice(nameAt + 1)) {
    if (!shellRedirection(word) && secretOperandOpened(word.value, cwd, shellGlobs)) return word.value;
  }
  return null;
}

// The names a command prints for `xargs`, as `{ names }` or, from `find` or `ls -R`, `{ targets }` for a
// walk. Null for one whose names Guard can't know before it runs.
function namesFed(prev, dialect, cwd, shellGlobs = {}) {
  // A list file, Git, fd or a script is read only with the folder it runs in, so without one this reads only
  // the names the command itself shows (`ls`, `find`, `echo`).
  const known = cwd === undefined ? undefined : namesFedByListers(prev, dialect, cwd, shellGlobs);
  if (known !== undefined) return known;
  const { words } = prev;
  const nameAt = commandStart(words, dialect);
  if (nameAt >= words.length) return null;
  const name = commandName(words[nameAt].value).toLowerCase();
  const args = words.slice(nameAt + 1).filter((word) => !shellRedirection(word));
  const values = args.map((word) => word.value);
  if (name === "echo" || name === "printf") {
    const given =
      name === "echo" ? values.filter((value) => !/^-[neE]+$/.test(value)) : values.slice(values.length > 1);
    const names = given.filter((value) => FOLLOW_PLAIN.test(value)).flatMap((value) => value.split(/\s+|\\[nt0]/));
    return { names: names.filter(Boolean) };
  }
  if (name === "find") return { targets: findReads(words, nameAt, words.length) };
  if (name === "ls") return namesFedByLs(values);
  return null;
}

// ---------- Names from lists, Git, fd and scripts ----------

// Commands that print the lines of the files they're given, so a list file's names reach xargs.
const LINE_PRINTERS = /^(?:cat|head|tail|sort|uniq|tac)$/;
// Script runners whose script prints what it writes, so a name written in the script is what xargs gets:
// `awk 'BEGIN{print ".env"}'`. Searches (grep, rg) are left out, since they print names they find.
const SCRIPT_PRINTERS = /^(?:awk|gawk|mawk|nawk|perl|python3?|node|ruby)$/;
// The most lines of a list file read here.
const LIST_LINES_MOST = 4096;

// What a list file, `git ls-files`, `fd` or a printing script hands xargs; undefined for any other command,
// and null where Guard can't know the names (a list file too big to read, or Git not answering).
function namesFedByListers(prev, dialect, cwd, shellGlobs) {
  const { words } = prev;
  const nameAt = commandStart(words, dialect);
  if (nameAt >= words.length) return undefined;
  const name = commandName(words[nameAt].value).toLowerCase();
  const args = words.slice(nameAt + 1).filter((word) => !shellRedirection(word));
  const values = args.map((word) => word.value);
  if (LINE_PRINTERS.test(name)) {
    const files = values.filter((value) => !value.startsWith("-"));
    return { names: files.concat(prev.inputs.filter(Boolean)).flatMap((file) => listFileNames(file, cwd)) };
  }
  if (name === "git" && values[0] === "ls-files") return { names: gitListedNames(values.slice(1), cwd, shellGlobs) };
  if (name === "fd" || name === "fdfind") return fdTargets(values);
  if (SCRIPT_PRINTERS.test(name)) {
    const pieces = values.flatMap((value) => value.match(/[^\s"'`{}()[\];,]+/g) || []);
    return { names: pieces.filter((piece) => isSecretFile(piece)) };
  }
  return undefined;
}

// The names in a list file, one a line, or a zero byte apart; none when it can't be read here. A list on another
// computer isn't opened (see unseenLocation), so it could name any file there.
function listFileNames(file, cwd) {
  if (unseenLocation(file, cwd)) return [unseenFilesBeside(file)];
  const lines = (linesOfSmallFile(file, cwd) || []).flatMap((line) => line.split("\0"));
  return lines.filter(Boolean).slice(0, LIST_LINES_MOST);
}

// The wildcard for the files in the folder a list on another computer is in.
function unseenFilesBeside(file) {
  return `${file.slice(0, Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1)}*`;
}

// The secret files `git ls-files` lists: tracked ones, and untracked ones with `-o`.
function gitListedNames(values, cwd, shellGlobs) {
  if (unseenLocation(".", cwd)) return [folderWildcard(cwd)];
  const listArgs = ["ls-files", "-z"];
  const has = (letter, long) => values.some((value) => new RegExp(`^-[a-z]*${letter}[a-z]*$|^${long}$`).test(value));
  if (has("o", "--others")) listArgs.push("--others");
  if (has("i", "--ignored")) listArgs.push("--ignored");
  if (values.includes("--exclude-standard")) listArgs.push("--exclude-standard");
  listArgs.push("--", ...values.filter((value) => !value.startsWith("-")));
  const listed = runReadOnlyGit(listArgs, cwd, GIT_LIST_MOST_MS, {
    checkFolder: shellGlobs.checkFolder ?? cwd,
    budget: shellGlobs.budget,
  });
  if (!listed || listed.error || listed.status !== 0) return [];
  return secretAmongListed(listed.stdout);
}

// What `fd` hands on: a walk of its folder, with a plain pattern or `-e` read as the names it keeps. Only
// with hidden files shown (`-H`, `-u`), since most secret files start with a dot and fd skips those.
function fdTargets(values) {
  const hidden = values.some((value) => /^-[a-zA-Z]*[Hu]|^--(?:hidden|unrestricted)$/.test(value));
  if (!hidden) return null;
  const operands = [];
  const include = [];
  for (let at = 0; at < values.length; at += 1) {
    const value = values[at];
    if (value === "-e" || value === "--extension") include.push(`*.${values[++at] ?? ""}`);
    else if (/^-[tdEcjxXSo]$|^--(?:type|max-depth|exclude|color|threads|exec|exec-batch|size)$/.test(value)) at += 1;
    else if (!value.startsWith("-")) operands.push(value);
  }
  const [pattern, ...folders] = operands;
  if (pattern !== undefined && /^[\w.-]+$/.test(pattern)) include.push(`*${pattern}*`);
  else if (pattern !== undefined && pattern !== "") return { targets: [] };
  const filters = include.length ? { include, exclude: [] } : EMPTY_FILTERS;
  return { targets: (folders.length ? folders : ["."]).map((folder) => ({ path: folder, filters })) };
}

// ---------- Files named in a list file ----------

// The commands that read every file a list file names, and their option that names it. tar also takes `-T`.
// du is left out: it prints only sizes.
const LIST_FILE_OPTIONS = { wc: "--files0-from", sort: "--files0-from", tar: "--files-from" };
// tar's modes that take names from an archive, not from the folder: extract and list, as a short option, its
// first word's letters (`tar xf`) or the long name.
// The letters before the first x or t leave out x and t, so a long run of them is read once.
const TAR_FROM_ARCHIVE = /^(?:-[a-su-wyzA-Z]*[xt][a-zA-Z]*|--extract|--get|--list)$/;
const TAR_FIRST_LETTERS = /^[a-su-wyzA-Z]*[xt][a-zA-Z]*$/;

// The first secret file named in the list file a command reads its files from (`wc --files0-from=list0`,
// `tar -T list.txt`), with the option shortened as GNU's tools allow (`--files0-f`), or null.
function secretInListedFiles(name, values, cwd, shellGlobs) {
  const option = LIST_FILE_OPTIONS[name];
  if (!option) return null;
  const fromArchive = values.some((value) => TAR_FROM_ARCHIVE.test(value)) || TAR_FIRST_LETTERS.test(values[0] ?? "");
  if (name === "tar" && fromArchive) return null;
  for (let at = 0; at < values.length; at += 1) {
    const [given, glued] = values[at].split(/=(.*)/s);
    let list = null;
    // Shortened no further than `--files`, so tar's own `--file` stays the archive's name.
    if (given.length >= 7 && option.startsWith(given)) list = glued ?? values[at + 1];
    else if (name === "tar" && given === "-T") list = values[at + 1];
    if (!list || list === "-") continue;
    if (secretOperandOpened(list, cwd, shellGlobs)) return list;
    const named = listFileNames(list, cwd).find((file) => secretOperandOpened(file, cwd, shellGlobs));
    if (named) return named;
  }
  return null;
}

// What `ls` prints for `xargs`: a walk of each folder with `-R`, else each folder's names as globs.
function namesFedByLs(values) {
  const options = values.filter((value) => /^-./.test(value));
  const folders = values.filter((value) => !/^-./.test(value));
  const all = options.some((option) => /^-[A-Za-z1]*[aA]|^--(?:all|almost-all)$/.test(option));
  const recursive = options.some((option) => /^-[A-Za-z1]*R|^--recursive$/.test(option));
  const listed = folders.length ? folders : ["."];
  if (recursive) return { targets: listed.map((folder) => ({ path: folder, filters: EMPTY_FILTERS })) };
  const names = listed.flatMap((folder) => [
    ...(folder === "." ? [] : [folder]),
    ...(all ? [globInFolder(folder, ".*")] : []),
    globInFolder(folder, "*"),
  ]);
  return { names };
}

function globInFolder(folder, glob) {
  return folder === "." ? glob : path.posix.join(folder, glob);
}

// What `find` hands on, from its words up to `end` (its `-exec`, or the end for a pipe): each folder it
// starts in, with the names its `-name` or `-iname` tests keep (see findNamesKept). When its test keeps no
// names Guard can be sure of, every file under the folder counts.
function findReads(words, nameAt, end) {
  const kept = [];
  for (let at = nameAt + 1; at < end; at += 1) {
    const redirection = shellRedirection(words[at]);
    if (redirection === "word") at += 1;
    else if (!redirection) kept.push(words[at].value);
  }
  let at = 0;
  while (at < kept.length && /^-(?:[HLP]|O\d|D)$/.test(kept[at])) at += kept[at] === "-D" ? 2 : 1;
  const starts = [];
  while (at < kept.length && !/^[-(!)]/.test(kept[at])) {
    starts.push(kept[at]);
    at += 1;
  }
  const names = findNamesKept(kept.slice(at), end < words.length);
  const include = [];
  for (const { pattern, folded } of names || []) {
    include.push(pattern);
    if (folded) include.push(pattern.toLowerCase(), pattern.toUpperCase());
  }
  const filters = include.length ? { include, exclude: [] } : EMPTY_FILTERS;
  return (starts.length ? starts : ["."]).map((start) => ({ path: start, filters }));
}

// The shells `find -exec` may start with a line to run on what it finds.
const LINE_SHELLS = /^(?:sh|bash|zsh|dash|ksh|ash)$/;

// Whether `find -exec` runs a shell whose line starts a reader: `sh -c 'cat "$1"' _ {} ;`. The reader is
// then taken to read what find hands on, as `-exec cat {}` does.
function shellLineReads(words) {
  if (!words.length || !LINE_SHELLS.test(commandName(words[0].value))) return false;
  const lineAt = words.findIndex((word, at) => at > 0 && /^-[abd-z]*c[a-z]*$/.test(word.value));
  const line = lineAt > 0 ? words[lineAt + 1]?.value : undefined;
  if (line === undefined) return false;
  SHELL_READER_AT.lastIndex = 0;
  return SHELL_READER_AT.test(line);
}

// find's tests that take no value, and those that take one.
const FIND_BARE = findTestPattern([
  "true",
  "false",
  "empty",
  "readable",
  "writable",
  "executable",
  "prune",
  "quit",
  "depth",
  "d",
  "mount",
  "xdev",
  "follow",
  "nowarn",
  "warn",
  "noleaf",
  "daystart",
  "ignore_readdir_race",
  "noignore_readdir_race",
  "delete",
  "ls",
  "print0?",
  "nouser",
  "nogroup",
]);
const FIND_VALUED = findTestPattern([
  "i?name",
  "i?path",
  "i?wholename",
  "i?regex",
  "i?lname",
  "x?type",
  "maxdepth",
  "mindepth",
  "size",
  "newer",
  "[acm]newer",
  "perm",
  "user",
  "group",
  "uid",
  "gid",
  "[acm](?:time|min)",
  "links",
  "inum",
  "samefile",
  "fstype",
  "used",
  "regextype",
  "printf",
  "fprint0?",
  "fls",
  "context",
]);
// The tests that print a name or run a command on it.
const FIND_ACTS = /^-(?:print0?|printf|fprint0?|fprintf|ls|fls|exec|execdir|ok|okdir)$/;

// A whole `-test` word among `names`.
function findTestPattern(names) {
  return new RegExp(`^-(?:${names.join("|")})$`);
}

// Reads find's test into a tree: `{ or }`, `{ and }`, `{ not }` and `{ test, value }`. Null when Guard can't
// read it: a test it doesn't know, a bracket left open, or a `,`.
function findTree(test) {
  let at = 0;
  function unary() {
    const word = test[at];
    if (word === "!" || word === "-not") {
      at += 1;
      const inner = unary();
      return inner && { not: inner };
    }
    if (word === "(") {
      at += 1;
      const inner = either();
      if (!inner || test[at] !== ")") return null;
      at += 1;
      return { group: inner };
    }
    if (word === "-fprintf" && at + 2 < test.length) {
      at += 3;
      return { test: word };
    }
    if (/^-(?:exec|execdir|ok|okdir)$/.test(word)) {
      while (at < test.length && test[at] !== ";" && !(test[at] === "+" && test[at - 1] === "{}")) at += 1;
      const ended = at < test.length;
      at += 1;
      return ended ? { test: word } : null;
    }
    if (FIND_BARE.test(word)) {
      at += 1;
      return { test: word };
    }
    if (FIND_VALUED.test(word) && at + 1 < test.length) {
      at += 2;
      return { test: word, value: test[at - 1] };
    }
    return null;
  }
  function both() {
    const and = [];
    for (;;) {
      const term = unary();
      if (!term) return null;
      and.push(term);
      if (test[at] === "-a" || test[at] === "-and") at += 1;
      else if (at >= test.length || /^(?:\)|-o|-or)$/.test(test[at])) return { and };
    }
  }
  function either() {
    const or = [];
    for (;;) {
      const branch = both();
      if (!branch) return null;
      or.push(branch);
      if (test[at] !== "-o" && test[at] !== "-or") return { or };
      at += 1;
    }
  }
  if (!test.length) return { or: [{ and: [] }] };
  const tree = either();
  return tree && at === test.length ? tree : null;
}

// The names a node of findTree keeps, as `[{ pattern, folded }]`; null when it keeps files of any name, and
// false when Guard can't tell. A branch of tests that must all hold keeps the names of any `-name` among
// them, as the others (`-not -path`, `-prune`, `! -name`) can only narrow it. A group joined by `-o` keeps
// names only when each of its branches does.
function namesOfFind(node) {
  if (node.test) {
    if (!/^-i?name$/.test(node.test)) return null;
    return [{ pattern: node.value, folded: node.test === "-iname" }];
  }
  if (node.not) return null;
  if (node.group) {
    const names = namesOfFind(node.group);
    // A group joined by `-o` with a branch that keeps any name is left to the whole tree's answer.
    return node.group.or.length > 1 && !names ? false : names;
  }
  if (node.and) {
    const names = node.and.map(namesOfFind);
    if (names.includes(false)) return false;
    const kept = names.filter(Boolean);
    return kept.length ? kept.flat() : null;
  }
  const names = node.or.map(namesOfFind);
  if (names.includes(false)) return false;
  return names.every(Boolean) ? names.flat() : null;
}

// The names find hands on, from its test (see findTree), or null for files of any name. Before an `-exec`
// (`atExec`), only the last branch of a top-level `-o` reaches it. For a pipe, the branches that print do,
// or, with no test that prints or runs a command, every branch.
function findNamesKept(test, atExec) {
  const tree = findTree(test);
  if (!tree) return null;
  // A test that prints from inside a group or a `!` is past what Guard reads here.
  if (!atExec && tree.or.some((branch) => branch.and.some((term) => !term.test && actsWithin(term)))) return null;
  return namesOfFind({ or: branchesHandedOn(tree, atExec) }) || null;
}

// The branches of find's top-level `-o` whose names reach what follows (see findNamesKept).
function branchesHandedOn(tree, atExec) {
  if (atExec) return tree.or.slice(-1);
  const acts = (branch) => branch.and.some((term) => term.test && FIND_ACTS.test(term.test));
  return tree.or.some(acts) ? tree.or.filter(acts) : tree.or;
}

function actsWithin(node) {
  if (node.test) return FIND_ACTS.test(node.test);
  if (node.not || node.group) return actsWithin(node.not || node.group);
  return (node.and || node.or).some(actsWithin);
}

// The first secret file under the folders `find` reads from (see findReads), or a start it names that is one.
function secretInFindTargets(targets, cwd, shellGlobs) {
  for (const target of targets) {
    if (target.filters === EMPTY_FILTERS && secretOperandOpened(target.path, cwd, shellGlobs)) return target.path;
  }
  return secretInReaderTargets(targets, "find", cwd, shellGlobs);
}
// ---------- Recursive copies ----------

// A recursive copy reads every file under the folders it copies. robocopy and xcopy are taken as reading the
// whole tree with or without their `/s` switch, which only a careful reading of each switch could tell apart;
// rsync and scp only with `-r` or rsync's `-a`. A source on another computer (`host:path`) isn't read here.
function secretInCopiedFolders(name, args, cwd, shellGlobs) {
  const values = args.filter((word) => !shellRedirection(word)).map((word) => word.value);
  const windows = name === "robocopy" || name === "xcopy";
  const { sources, include, exclude, recursive } = windows
    ? windowsCopyReads(name, values)
    : remoteCopyReads(name, values, cwd, shellGlobs);
  for (const source of sources) {
    if (secretOperandOpened(source, cwd, shellGlobs)) return source;
  }
  if (!recursive) return null;
  const filters = include.length || exclude.length ? { include, exclude } : EMPTY_FILTERS;
  return secretInReaderTargets(
    sources.map((source) => ({ path: source, filters })),
    "cp",
    cwd,
    shellGlobs,
  );
}

// What robocopy or xcopy reads: its first operand, robocopy's file names after its destination as the files
// kept, and `/xf` and `/xd` names left out.
function windowsCopyReads(name, values) {
  const operands = [];
  const exclude = [];
  let excluding = null;
  for (const value of values) {
    if (isWindowsSwitch(value)) excluding = name === "robocopy" ? /^\/x[fd]$/i.exec(value)?.[0].toLowerCase() : null;
    else if (!excluding) operands.push(value);
    else if (/^[^\\/:]+$/.test(value)) exclude.push(...copyExclusion(value, excluding === "/xd" ? "folder" : "file"));
  }
  const include = name === "robocopy" ? operands.slice(2) : [];
  return { sources: operands.slice(0, 1), include, exclude, recursive: true };
}

function isWindowsSwitch(value) {
  return /^\/[A-Za-z]{1,10}(?::\S*)?$/.test(value);
}

// What rsync or scp reads: every operand but the last that's on this computer, walked with `-r` (rsync's
// `-a` too), with rsync's rules (see rsyncFilters). rsync's `--files-from` list names what it copies from its
// one source folder instead, and walks a folder named there only with `-r` itself.
function remoteCopyReads(name, values, cwd, shellGlobs) {
  const valued = name === "scp" ? /^-[cFiJlLoPSDX]$/ : /^(?:-[eBfT]|--(?:rsh|filter|exclude|include|files-from))$/;
  const operands = [];
  const options = [];
  for (let at = 0; at < values.length; at += 1) {
    if (!/^-./.test(values[at])) operands.push(values[at]);
    else if (valued.test(values[at])) at += 1;
    else options.push(values[at]);
  }
  const sources = operands.slice(0, -1).filter(isLocalCopyPath);
  const pattern = name === "scp" ? /^-[A-Za-z46]*r/ : /^-[A-Za-z]*[ra]|^--(?:recursive|archive)$/;
  const recursive = options.some((option) => pattern.test(option));
  if (name !== "rsync") return { sources, include: [], exclude: [], recursive };
  // With `-R` rsync matches an anchored rule against the whole path it keeps, so none is applied.
  const relative = options.some((option) => /^-[A-Za-z0-9]*R|^--relative$/.test(option));
  const oneFolder = sources.length === 1 && /[\\/]$/.test(sources[0]) && !relative;
  const root = oneFolder ? path.resolve(cwd, sources[0]) : null;
  const { include, exclude } = rsyncFilters(values, cwd, root);
  const lists = filesFromLists(values);
  // A list on another computer could name any file under the source, dot names and folders included.
  if (lists.some((list) => list && list !== "-" && isLocalCopyPath(list) && unseenLocation(list, cwd))) {
    const unseen = sources.map((source) => (unseenLocation(source, cwd) ? folderWildcard(source) : source));
    return { sources: unseen, include, exclude, recursive: true };
  }
  const listed = filesFromSources(lists, values, operands, cwd, shellGlobs);
  if (!listed) return { sources, include, exclude, recursive };
  const explicitlyRecursive = options.some((option) => /^-[A-Za-z]*r|^--recursive$/.test(option));
  return { sources: listed, include, exclude, recursive: explicitlyRecursive };
}

// The list files rsync is given with `--files-from`.
function filesFromLists(values) {
  const lists = [];
  for (let at = 0; at < values.length; at += 1) {
    const option = /^--files-from(?:=([\s\S]*))?$/.exec(values[at]);
    if (option) lists.push(option[1] ?? values[(at += 1)]);
  }
  return lists;
}

// The paths an rsync `--files-from` list names, under the one local source folder, or null when there's no
// such list, or it's stdin, or not a small file here.
function filesFromSources(lists, values, operands, cwd, shellGlobs) {
  if (lists.length !== 1 || operands.length !== 2) return null;
  const [list] = lists;
  const [source] = operands;
  if (!list || list === "-" || !isLocalCopyPath(list) || !isLocalCopyPath(source)) return null;
  // rsync prints a list line it can't find in its error, so a secret file named as the list is read.
  if (values.some(splitsAtNul) || secretOperandOpened(list, cwd, shellGlobs)) return null;
  const lines = linesOfSmallFile(list, cwd);
  if (!lines) return null;
  return lines.map((line) => path.join(source, line));
}

// A copy's path that's on this computer: not `host:path`, though `C:\...` is.
function isLocalCopyPath(value) {
  return !/^[^/\\]*:/.test(value) || /^[A-Za-z]:[\\/]/.test(value);
}

// ---------- Environment dump check ----------

// The words of a command past its name that aren't redirections, so `env > e.txt` is `env` given nothing, and
// with any redirection written against them taken off.
function argumentsAfter(words, nameAt) {
  const kept = [];
  for (let at = nameAt + 1; at < words.length; at += 1) {
    const redirection = shellRedirection(words[at]);
    if (redirection === "word") at += 1;
    else if (!redirection) kept.push(beforeRedirection(words[at]));
  }
  return kept;
}

// A word with an output redirection written against it, as the shell reads it: `printenv>e.txt` is
// `printenv`, and `env:>e.txt` is `env:`. As in shellRedirection, the operator can't be quoted.
function beforeRedirection(word) {
  if (word.quoted || word.quotedAt === undefined) return word;
  const at = word.value.search(/&?>/);
  if (at <= 0 || (word.quotedAt !== -1 && word.quotedAt < at)) return word;
  return { ...word, value: word.value.slice(0, at) };
}

module.exports = {
  plainWord,
  secretInListedFiles,
  listFileNames,
  unseenFilesBeside,
  shellLineReads,
  xargsArgFile,
  xargsOptions,
  secretInXargsWords,
  patternWords,
  namesFed,
  findReads,
  secretInFindTargets,
  secretInCopiedFolders,
  argumentsAfter,
  beforeRedirection,
};
