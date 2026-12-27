"use strict";
/* global require, module */

const { ShellCheckTooLong } = require("../check-budget.js");
const { isLinkTarget } = require("../path-forms/windows-paths.js");
const { isSecretFile } = require("../secret-files.js");
const { SHELL_INVOKERS, SHELL_NEST_MAX } = require("../shell-reading/nested-commands.js");
const {
  FILE_OPERAND_READERS,
  SHELL_READER_NAME,
  CMD_GLUED_READER,
} = require("../shell-reading/file-reading-commands.js");
const { parseShellCommands } = require("../shell-reading/command-line-parser.js");
const { secretInComposeWrite } = require("../shell-reading/written-text.js");
const { dotNetReadPaths } = require("../shell-reading/dotnet-file-reads.js");
const { spelledOutCommand } = require("../shell-reading/brace-and-folder-spellings.js");
const {
  EMPTY_FILTERS,
  parseShellArgs,
  stdinIsFile,
  recursiveReadTargets,
  copySources,
} = require("../shell-reading/recursive-read-targets.js");
const { SHELL_ESCAPES, unescapedCommand } = require("../shell-reading/shell-quoting.js");
const { searchPatternAt, patternMayBeFile } = require("../shell-reading/search-pattern-words.js");
const {
  copyItemArgs,
  cpRefuses,
  copyCannotRun,
  templateCopySource,
  copyMayBeRenamed,
} = require("../shell-reading/copy-commands.js");
const {
  commandName,
  commandStart,
  nestedShellTexts,
  shellRedirection,
  withGroupValues,
  leadInRuns,
  containerCommand,
  startedProcess,
  START_PROCESS,
  scriptReadOperands,
  SHELL_WRAPPER_WORD,
} = require("../shell-reading/nested-commands.js");
const { copyLastIsSource } = require("./recursive-read-check.js");
const { secretInGitOrGh } = require("./git-and-gh-reads.js");
const { gitConfigCommands } = require("../shell-reading/git-config-commands.js");
const {
  followStart,
  followedValue,
  followedWords,
  noteFollowed,
  inFollowedFolder,
  REMOTE_LEAD_INS,
  RECURSIVE_COPIES,
} = require("./folder-changes-and-variables.js");
const { secretOperandOpened, secretInReaderTargets } = require("./opened-file-check.js");
const {
  plainWord,
  secretInListedFiles,
  listFileNames,
  shellLineReads,
  xargsArgFile,
  xargsOptions,
  secretInXargsWords,
  patternWords,
  namesFed,
  findReads,
  secretInFindTargets,
  secretInCopiedFolders,
} = require("./xargs-find-and-copies.js");
const {
  namesThroughPipe,
  isUnseenPlace,
  powershellPipeNames,
  savedNames,
  whileReadVariable,
  forListingVariable,
  bodyWithName,
  listingSaved,
  commandFilterBudget,
} = require("./listing-pipes.js");

// ---------- Words to verdict ----------

function secretInReaderWords(
  reader,
  words,
  cwd,
  shellGlobs,
  recursive = true,
  command = null,
  work = null,
  inputKnown = false,
) {
  const args = words.map((word) => word.value);
  const plainWords = wordsWithoutRedirections(words);
  const plain = plainWords.map((word) => word.value);
  const readFiles = FILE_OPERAND_READERS.get(reader.toLowerCase());
  if (readFiles) {
    const files = readFiles(plain).filter((file) => file && file !== "-");
    return secretOperandAmong(shellGlobs.followFile ? files.map(shellGlobs.followFile) : files, cwd, shellGlobs);
  }
  // In PowerShell, cp and copy are Copy-Item, whose parameters are PowerShell's (see copyItemArgs).
  const powershellCopy = command && command.dialect === "powershell" && /^(?:cp|copy)$/i.test(reader);
  const copyItem = powershellCopy ? copyItemArgs(plainWords) : null;
  // GNU's and BSD's cp copy nothing when given a short option they don't know: in Cursor's terminal, a
  // PowerShell `cp a b -WhatIf` read as Bash's.
  if (command && command.dialect === "bash" && /^cp$/i.test(reader) && cpRefuses(plain)) return null;
  // Copy-Item written in full where only its `copy` is matched (see SHELL_READER_AT): the words after `-Item`
  // are Copy-Item's, read as PowerShell reads them in every shell's reading, so its destination is never a
  // source. Not with a `+` in any word: cmd's copy joins the files around it, and `-Item` can be a file's
  // name there. Only where it's PowerShell's own Copy-Item (see COPY_REDEFINED) and the reading accounts for
  // every word (see copyItemArgs); otherwise it's read as the other copies are.
  // A copy the command may rename first reads every word as any reader does (see COPY_RENAMED).
  const renamed = copyMayBeRenamed(reader, shellGlobs);
  const asCopyItem = renamed ? null : copyReadingOf(reader, plainWords, copyItem, shellGlobs);
  // A copy of an example env file to the real one reads only the example (see templateCopySource).
  const template = renamed ? null : exampleEnvCopySource(reader, plainWords, command, shellGlobs);
  const searched = searchedWord(reader, words, plainWords, { command, cwd, shellGlobs });
  // Inside the command xargs runs, a search's patterns and a script aren't files it opens.
  const unread = work?.xargsCommand ? patternWords(reader, plainWords) : null;
  let operands;
  // A copy reads its sources, not the destination it writes, which stays its last word with an output
  // redirection after it (`cp a .env &>/dev/null`): a redirection, and its target when apart from it, aren't
  // copy words. `2\>x` and `"2>x"` are words cp copies.
  if (template) operands = [template];
  else if (asCopyItem) operands = asCopyItem.sources;
  else if (/^(?:cp|copy)$/i.test(reader) && !renamed) operands = copyOperands(reader, plain, cwd, shellGlobs);
  else {
    const listDialect = /^findstr$/i.test(reader) ? null : command?.dialect;
    operands = readerOperands(wordsWithoutWrites(words, command?.dialect), searched, listDialect, unread);
  }
  const named = secretOperandAmong(operands, cwd, shellGlobs, command && command.dialect === "powershell");
  if (named) return named;
  if (work && words.some((word) => word.deep)) work.deep = true;
  if (!recursive) return null;
  // rg reads its input in place of the working folder when that's a pipe, or a file its redirections give it,
  // and stream 0 isn't closed or sent elsewhere after them (`0>&-`, `0>/dev/null`). A redirection of its
  // input after the pipe wins over the pipe.
  const stdin = rgReadsInput(reader, command, inputKnown, cwd, shellGlobs);
  return secretInReaderFolders(reader, { args, plain, asCopyItem, stdin, command }, cwd, shellGlobs);
}

// How a copy reads its words as Copy-Item, or null. Copy-Item written in full where only its `copy` is matched
// (see SHELL_READER_AT): the words after `-Item` are Copy-Item's, read as PowerShell reads them in every shell's
// reading, so its destination is never a source. Not with a `+` in any word: cmd's copy joins the files around
// it, and `-Item` can be a file's name there. Only where it's PowerShell's own Copy-Item (see COPY_REDEFINED)
// and the reading accounts for every word (see copyItemArgs); otherwise it's read as the other copies are, as
// `copyItem` says. A copy no shell runs (see copyCannotRun) has only its first word read, as Guard first read a
// copy. Not cp, which outside Windows is cp in PowerShell too. Words read as Guard first read them run on past
// the reader's line, where the shell's end at it.
function copyReadingOf(reader, plainWords, copyItem, shellGlobs) {
  const item = /^copy$/i.test(reader) && copyItemInFull(plainWords);
  const redefined = shellGlobs?.copyRedefined !== false;
  const inFull = item && !redefined ? copyItemArgs(plainWords.slice(1), { full: true, splat: shellGlobs.splat }) : null;
  const fullCopyItem = inFull && !inFull.unsure ? inFull : null;
  const copyWords = copyLineWords(reader, plainWords);
  let asCopyItem = fullCopyItem || copyItem;
  if (/^copy$/i.test(reader) && !redefined && copyCannotRun(copyWords)) {
    asCopyItem = { sources: [copyWords[0].value], recurse: false };
  }
  return asCopyItem;
}

// A copy's words on its own line, past `-Item` where Copy-Item is written in full (see copyItemInFull).
function copyLineWords(reader, plainWords) {
  const item = /^copy$/i.test(reader) && copyItemInFull(plainWords);
  return plainWords.filter((word) => !word.afterLine).slice(item ? 1 : 0);
}

// The example env file a PowerShell or cmd copy makes the real one from (see templateCopySource), or null for
// any other copy, and for every copy where Bash runs it. Also null where the command may make the copy
// another command first (see COPY_REDEFINED), since a function or alias named Copy-Item can print the file.
function exampleEnvCopySource(reader, plainWords, command, shellGlobs) {
  if (!/^(?:cp|copy)$/i.test(reader)) return null;
  if (shellGlobs?.copyRedefined !== false) return null;
  const dialect = command ? command.dialect : null;
  if (shellGlobs?.kind === "bash" || dialect === "bash") return null;
  return templateCopySource(copyLineWords(reader, plainWords), dialect === "cmd");
}

// The word a search takes for its pattern on the reader's line, the same with the redirections left out,
// which isn't a file it reads; null for none.
function searchedWord(reader, words, plainWords, { command, cwd, shellGlobs }) {
  const mayBeFile = (value, rg) => patternMayBeFile(value, cwd, shellGlobs, rg);
  const gitBash = command ? command.dialect === "bash" : shellGlobs?.kind !== "powershell";
  const searchedAt = searchPatternAt(reader, words, mayBeFile, gitBash);
  const plainSearchedAt =
    searchedAt >= 0 && !words[searchedAt].afterLine ? searchPatternAt(reader, plainWords, mayBeFile, gitBash) : -1;
  return searchedAt >= 0 && plainWords[plainSearchedAt] === words[searchedAt] ? words[searchedAt] : null;
}

// The first operand that opens a secret file, as written or with an empty command substitution taken out
// (`.e$()nv`); undefined for none.
function secretOperandAmong(operands, cwd, shellGlobs, fromFolder = false) {
  for (const operand of operands) {
    if (operand && secretOperandOpened(operand, cwd, shellGlobs)) return operand;
    // A file under the working folder can be a link. Bash already expands its unquoted paths separately.
    if (fromFolder && operand.startsWith("$")) {
      const local = operand.replace(/^\$(?:PWD|\{PWD\})(?=[/\\])/i, ".");
      if (local !== operand && secretOperandOpened(local, cwd, shellGlobs)) return operand;
    }
    // A command substitution that prints nothing, as in `.e$()nv`, leaves the rest of the name as it is.
    const bare = operand.includes("…") ? operand.replace(/[$@]?…/g, "") : "";
    if (bare && secretOperandOpened(bare, cwd, shellGlobs)) return bare;
  }
  return undefined;
}

// `grep -r`, `rg`, `findstr /s`, `diff -r` and `cp -r` read every file under a folder they're given.
function secretInReaderFolders(reader, { args, plain, asCopyItem, stdin, command }, cwd, shellGlobs) {
  const lastIsSource = (last) => copyLastIsSource(last, cwd, shellGlobs);
  const pattern = command !== null;
  if (asCopyItem) {
    const copied = asCopyItem.recurse ? asCopyItem.sources : [];
    return secretInReaderTargets(
      copied.map((operand) => ({ path: operand, filters: EMPTY_FILTERS })),
      reader,
      cwd,
      shellGlobs,
    );
  }
  const targets = recursiveReadTargets(reader, args, lastIsSource, { stdin, pattern });
  // Read without its redirections too, as the first reading reads them (see withoutRedirections).
  if (plain.length !== args.length) {
    const seen = new Set(targets.map((target) => JSON.stringify(target)));
    for (const target of recursiveReadTargets(reader, plain, lastIsSource, { stdin, pattern })) {
      if (!seen.has(JSON.stringify(target))) targets.push(target);
    }
  }
  return secretInReaderTargets(targets, reader, cwd, shellGlobs);
}

// The words without their redirections (see shellRedirection), and a redirection's target when apart from it.
function wordsWithoutRedirections(words) {
  const plainWords = [];
  for (let index = 0; index < words.length; index += 1) {
    const redirection = shellRedirection(words[index]);
    if (redirection === "word") index += 1;
    else if (!redirection) plainWords.push(words[index]);
  }
  return plainWords;
}

// What each shell reads as "write to the next word": Bash takes any stream number, PowerShell only 1 to 6 and
// `*`, so its `0>` and `a>` are words the reader gets.
const WRITE_WORD = {
  bash: /^(?:\d*>>?|\d*>\||&>>?)$/,
  powershell: /^[1-6*]?>>?$/,
  cmd: /^\d?>>?$/,
};

// A variable at a name's start that PowerShell reads as one word with the rest: alone, or before a slash.
const LEADING_VARIABLE = /^\$(?:(?:\w+:)?\w+|\{\w+\})(?:[\\/]|$)/;

// Whether PowerShell may end an unquoted name inside it: after a variable's member or index at its start, so
// `$a[0]/.env` is `$a[0]` and then `/.env`.
function endsAtVariable(name) {
  return name.startsWith("$") && !LEADING_VARIABLE.test(name);
}

// Whether the word after a `>` is the written file and nothing more. Bash writes to the whole word. PowerShell
// ends the file at a group's closing bracket and gives what's glued on to the reader (`> (echo o)'.env'`), and
// it and cmd can end it at a `,`, `;` or `=`. So outside Bash the file is one plain word, or one that starts
// with its quote: the parser already ends that one at the closing quote in PowerShell.
function isWholeWrittenFile(target, dialect) {
  if (dialect === "bash") return true;
  if (target.grouped || /[,;=]/.test(target.value)) return false;
  return target.partQuoted ? target.quoted : !endsAtVariable(target.value);
}

// The words without a write to another file (`> .env`), which the reader never opens. Only the plain form, a
// `>` and one file: anything else stays a word the reader may open. PowerShell hands over everything after
// `--%` as written.
function wordsWithoutWrites(words, dialect) {
  const write = WRITE_WORD[dialect];
  if (!write) return words;
  const kept = [];
  let asWritten = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const target = words[index + 1];
    if (dialect === "powershell" && word.value === "--%") asWritten = true;
    const writes = !asWritten && word.quotedAt === -1 && write.test(word.value);
    if (writes && target && isWholeWrittenFile(target, dialect)) index += 1;
    else kept.push(word);
  }
  return kept;
}

// Whether copy's words start `-Item` as Copy-Item written in full does, with no `+` in any word.
function copyItemInFull(plainWords) {
  if (plainWords.length === 0) return false;
  const [first] = plainWords;
  if (first.quoted || first.partQuoted || !/^-item$/i.test(first.value)) return false;
  return !plainWords.some((word) => word.value.includes("+"));
}

// What cp or cmd's copy reads: its sources (see copySources).
function copyOperands(reader, plain, cwd, shellGlobs) {
  const cp = /^cp$/i.test(reader);
  const lastIsSource = cp && ((last) => copyLastIsSource(last, cwd, shellGlobs));
  const operands = copySources(parseShellArgs(plain, cp ? { shortValues: "tS" } : {}), lastIsSource);
  if (cp) return operands;
  // cmd's copy joins files given with `+`, and takes a switch glued on: `copy a.txt+.env/b out.txt`.
  const parts = (operand) => operand.split("+").flatMap((part) => [part, part.split("/")[0]]);
  return [...new Set(operands.flatMap((operand) => [operand, ...parts(operand)]))];
}

// diff's options that name a file it compares.
const DIFF_FILE_OPTIONS = ["--from-file", "--to-file"];
// Whether a word is one name with a comma in it, kept in quotes so it isn't read as a PowerShell list (see
// listedPaths): a quoted word in Bash or PowerShell, `"notes,.env,draft.txt"`. PowerShell's parse already
// splits a list at a comma outside quotes into words of their own, and Bash has no lists. cmd splits at any
// comma, so there the word is read as a list, and so is findstr, which gets the word as written and isn't
// checked here.
function oneNameWithComma(word, dialect) {
  if (!word.quoted || !word.value.includes(",") || /["']/.test(word.value)) return false;
  return dialect === "bash" || dialect === "powershell";
}

// Any other reader's operands: its words that aren't options, past `--` all of them, and a PowerShell
// parameter's value glued on with a colon. The search pattern's word is left out.
function readerOperands(words, searched, dialect, unread = null) {
  const operands = [];
  const recursive = words.some((word) => /^-[a-zA-Z]*[rR]|^--recursive$/.test(word.value));
  let onlyOperands = false;
  for (const word of words) {
    const value = oneNameWithComma(word, dialect) ? `"${word.value}"` : word.value;
    if (word === searched || unread?.has(word)) continue;
    if (onlyOperands || word.quoted || !value.startsWith("-")) operands.push(value);
    else if (value === "--") onlyOperands = true;
    else {
      // PowerShell's `-Path:.env`.
      const named = /^-[A-Za-z]+:(.+)$/.exec(value);
      if (named) operands.push(named[1]);
      // diff's `--from-file=.env` and `--to-file=.env`, shortened as it allows (`--from-fi=.env`).
      // A recursive diff's folder there is walked as a recursive read instead.
      const [option, file] = value.split(/=(.*)/s);
      const diffFile = /^--(?:from|to)-f/.test(option) && DIFF_FILE_OPTIONS.some((full) => full.startsWith(option));
      if (diffFile && file && !recursive) operands.push(file);
    }
  }
  return operands;
}

// rg reads its input in place of the working folder when that's a pipe, or a file its redirections give it,
// and stream 0 isn't closed or sent elsewhere after them (`0>&-`, `0>/dev/null`). A redirection of its input
// after the pipe wins over the pipe.
function rgReadsInput(reader, command, inputKnown, cwd, shellGlobs) {
  if (!/^rg$/i.test(reader)) return false;
  if (command?.words.some((word) => /^0+>/.test(word.value) && shellRedirection(word))) return false;
  if (!command) return false;
  if (!command.stdinFrom.length) return command.piped;
  if (!inputKnown) return false;
  return command.stdinFrom.every((from) => from === null || stdinIsFile(from, cwd, shellGlobs.budget));
}

// The shells in `dialects` that can parse the text: PowerShell runs nothing of one with a `<` starting a word
// outside a string or comment (see unescapedCommand's `reservedLess`), read with its quotes ended at line
// breaks or not, so a Bash here-doc's Markdown (`cat > README.md <<'EOF'`) isn't read as PowerShell's
// commands. Linear in the text.
function shellsThatParse(text, dialects) {
  if (!dialects.includes("powershell") || !text.includes("<")) return dialects;
  const plain = text.replace(/[‘-‛]/g, "'").replace(/[“-„]/g, '"').replace(/[–-―]/g, "-");
  const parses = [false, true].some(
    (lineReset) => unescapedCommand(plain, { ...SHELL_ESCAPES.powershell, lineReset }) !== null,
  );
  return parses ? dialects : dialects.filter((dialect) => dialect !== "powershell");
}

// The first secret file the commands in shell text read, as each of the shells in `dialects` would split it.
// At the top level, `top.handled` gets where each reader's name starts, and `top.unclosed` whether a shell's
// reading ended inside a quote or a `(…)`.
function secretInShellText(text, dialects, cwd, shellGlobs, work, depth = 0, top = null) {
  for (const dialect of shellsThatParse(text, dialects)) {
    const watch = top && top.watch && dialect === "powershell" ? top.watch : null;
    const { commands, unclosed, stray } = parseShellCommands(text, dialect, work, { watch });
    // PowerShell parses all of a script before it runs any of it, so it runs nothing of one left open or with
    // a closing bracket that closes nothing: in Cursor's terminal, a Bash command such as `grep -rn {{ src`.
    // Text only PowerShell runs is still read, as Guard may misjudge where PowerShell's tokens end.
    if (dialect === "powershell" && dialects.length > 1 && (unclosed || stray)) {
      if (top) top.powershellFails = true;
      continue;
    }
    if (top && unclosed) top.unclosed = true;
    const location = secretInCommands(commands, dialect, cwd, shellGlobs, work, depth, top);
    if (location) return location;
    // Bash also reads it with its brace lists and working-folder names written out (see spelledOutCommand).
    const spelled = dialect === "bash" ? spelledOutCommand(text, "bash") : text;
    if (spelled === text) continue;
    const spelledCommands = parseShellCommands(spelled, dialect, work, {}).commands;
    const spelledLocation = secretInCommands(spelledCommands, dialect, cwd, shellGlobs, work, depth, null);
    if (spelledLocation) return spelledLocation;
  }
  return null;
}

// Each command is judged as it's written, then with what the commands before it did followed (see
// followStart).
function secretInCommands(commands, dialect, cwd, shellGlobs, work, depth, top) {
  const follow = followStart(cwd);
  for (const command of commands) {
    const location =
      secretInCommand(command, dialect, cwd, shellGlobs, work, depth, top) ||
      secretInFollowed(command, dialect, follow, cwd, shellGlobs, work, depth);
    if (location) return location;
    noteFollowed(command, dialect, follow, cwd, shellGlobs.budget);
    noteListing(command, dialect, follow, shellGlobs);
  }
  return null;
}

// cmd's `if` or `for` starting a word, past its `@`s.
const CMD_IF_OR_FOR = /^@*(?:if|for)(?![A-Za-z0-9_])/i;
// What may come before the command's first command, or an echo piped into it (see secretInCommand).
const STDIN_FIRST_PREFIX = /^\s*(?:(?:echo|printf)\b[^;&|<>()`$\\\n\r]*\|\s*)?$/;

// The first secret file one parsed command reads: through an input redirection, as a reader, or in a shell it
// runs.
function secretInCommand(command, dialect, cwd, shellGlobs, work, depth, top) {
  for (const input of command.inputs) {
    if (input && secretOperandOpened(input, cwd, shellGlobs)) return input;
  }
  const inHereText = secretInComposeWrite(command) || secretInHereTexts(command, dialect, cwd, shellGlobs, work, depth);
  if (inHereText) return inHereText;
  const { words } = command;
  const dotNetRead = dialect === "powershell" ? secretInDotNetReads(words, cwd, shellGlobs) : null;
  if (dotNetRead) return dotNetRead;
  let nameAt = commandStart(words, dialect);
  if (nameAt >= words.length) return null;
  const scan = { command, dialect, cwd, shellGlobs, work, depth, top };
  const head = words[nameAt];
  // A name PowerShell calls from a group too deep to keep stops it, as one in a reader's words does: `&
  // ((((...))))`.
  const called = nameAt === 0 ? command.called : !words[nameAt - 1].quoted && words[nameAt - 1].value === ".";
  if (head.deep && called && work) work.deep = true;
  const name = commandName(head.value);
  const reader =
    readerNamed(head, dialect) ||
    renamedCopyItem(head, dialect, shellGlobs) ||
    (name === "." && !head.quoted ? "source" : null);
  if (reader) {
    const location = readFromWord(scan, nameAt, reader);
    if (location) return location;
  }
  const listed = head.quoted ? null : secretInListedFiles(name, valuesAfter(words, nameAt), cwd, shellGlobs);
  if (listed) return listed;
  if (!reader && (name === "git" || name === "gh") && !head.quoted) {
    const shown = secretInGitOrGh(name, words.slice(nameAt + 1), cwd, shellGlobs);
    if (shown) return shown;
  }
  if (!reader) {
    const location = secretInOtherReaders(scan, nameAt);
    if (location) return location;
  }
  // Bash: a name made only by a substitution may be empty, so a word after it may be the command: `$(true)
  // cat .env`.
  if (dialect === "bash" && !reader) {
    const location = secretPastLoneSubstitutions(scan, nameAt);
    if (location) return location;
  }
  // cmd runs an internal command glued to what follows its name: `type.env` is `type` given `.env`.
  const mayGlue = dialect === "cmd" && !reader && !head.quoted;
  const glued = mayGlue && CMD_GLUED_READER.exec(head.value.replace(/^@+/, ""));
  if (glued) {
    const location = secretInGluedReader(scan, nameAt, head, glued);
    if (location) return location;
  }
  // cmd's `for /f` reads the files in its set, or runs the command text there: `in (.env)`, `in ('type
  // .env')`. Its `for` may start any command in the words: `if 1==1 for /f …`, `for %a in (x) do for /f …`.
  if (dialect === "cmd" && !command.scanned) {
    const location = secretInCmdForSets(command, cwd, shellGlobs, work, depth);
    if (location) return location;
  }
  const afterOpener = secretAfterCmdOpener(scan, nameAt);
  if (afterOpener) return afterOpener;
  // PowerShell's `.` runs the command after it, as `&` does, as well as a script it names: `. rg x`.
  if (dialect === "powershell" && name === "." && !head.quoted) {
    const dotted = secretAfterDotCall(scan, nameAt);
    if (dotted.location) return dotted.location;
    nameAt = dotted.nameAt;
  }
  const nested = secretInNestedShells(scan, nameAt) || secretInGitConfigCommands(scan, nameAt);
  if (nested) return nested;
  const scriptRead = secretInScriptOperands(words, nameAt, dialect, cwd, shellGlobs);
  if (scriptRead) return scriptRead;
  return secretInStartedProcess(scan, nameAt);
}

// PowerShell reads a file through .NET too, anywhere in a command: `$t = [IO.File]::ReadAllText('.env')`.
function secretInDotNetReads(words, cwd, shellGlobs) {
  return secretOperandAmong(dotNetReadPaths(words), cwd, shellGlobs, true) || null;
}

// A Perl or Ruby one-liner that reads the files it's given (see scriptReadOperands): `perl -ne print .env`.
function secretInScriptOperands(words, nameAt, dialect, cwd, shellGlobs) {
  // A wrapper given with its folder is passed over too: `/usr/bin/env perl`.
  let at = nameAt;
  while (at < words.length && SHELL_WRAPPER_WORD.test(commandName(words[at].value))) {
    at = commandStart(words, dialect, at + 1);
  }
  if (at >= words.length) return null;
  const operands = scriptReadOperands(words, at);
  if (!operands) return null;
  for (const word of wordsWithoutRedirections(operands)) {
    if (secretOperandOpened(word.value, cwd, shellGlobs)) return word.value;
  }
  return null;
}

// PowerShell's Start-Process runs its program with its arguments: `Start-Process cmd '/c type .env'`. One
// whose program is Start-Process again with the rest as its words, `start start cmd /c dir`, is read as the
// last one in that chain, so a long chain isn't read as shells nested too deep.
function secretInStartedProcess({ command, dialect, cwd, shellGlobs, work, depth }, nameAt) {
  if (dialect !== "powershell") return null;
  const { words } = command;
  let startAt = nameAt;
  while (startAt + 1 < words.length && startsProcess(words[startAt]) && startsProcess(words[startAt + 1])) {
    startAt += 1;
  }
  const started = startedProcess(words, startAt);
  if (!started) return null;
  if (started.input && secretOperandOpened(started.input, cwd, shellGlobs)) return started.input;
  if (depth >= SHELL_NEST_MAX) throw new ShellCheckTooLong();
  const location = secretInShellText(started.text, ["powershell"], cwd, shellGlobs, work, depth + 1);
  return location || null;
}

// Whether a word is Start-Process or one of its aliases, as written outright.
function startsProcess(word) {
  return !word.quoted && !word.partQuoted && START_PROCESS.test(word.value);
}

// Reads the reader named at `at` with the words after it. `lead`: words read before the ones after the
// reader's name.
function readFromWord({ command, dialect, cwd, shellGlobs, work, top }, at, reader, lead = []) {
  const { words } = command;
  const head = words[at];
  if (top) top.handled.add(head.start);
  // rg's input is taken as the file it names only in the command's first command, or one an echo pipes
  // into: one before it could change the working folder or make that file a folder, and a shell the command
  // runs may run later.
  const first = top !== null && head.start < 4096 && STDIN_FIRST_PREFIX.test(top.text.slice(0, head.start));
  // Bash: a `}` in the words of a reader after a `{` is taken as that group's end, as it's plainly meant
  // (`{ cp .env.example .env } else { ... }`, a PowerShell line read as Bash's), though Bash runs it as a
  // word unless a `;` comes before it, and the group then needs a later `}` to close it.
  let after = words.slice(at + 1);
  if (dialect === "bash" && words.slice(0, at).some((word) => isBareWord(word, "{"))) {
    const close = after.findIndex((word) => isBareWord(word, "}"));
    if (close >= 0) after = after.slice(0, close);
  }
  // A pipe is rg's input only when rg starts the command piped into, not inside a group or compound command
  // (`x | { rg y; } </dev/null`), whose redirection wins over the pipe.
  return secretInReaderWords(
    reader,
    withGroupValues(lead.concat(after)),
    cwd,
    shellGlobs,
    true,
    at === 0 ? command : { ...command, piped: false },
    work,
    first,
  );
}

// Bash: the reader after words made only by substitutions, which may be empty.
function secretPastLoneSubstitutions(scan, nameAt) {
  const { words } = scan.command;
  let at = nameAt;
  while (at < words.length && isLoneSubstitution(words[at])) at += 1;
  const runs = at > nameAt && at < words.length ? readerNamed(words[at], scan.dialect) : null;
  return runs ? readFromWord(scan, at, runs) : null;
}

// Readers the shell's own names don't cover: cmd's find, PowerShell's Copy-Item by its full name or `cpi`,
// and a PowerShell command after an assignment glued to it.
function secretInOtherReaders(scan, nameAt) {
  const { command, dialect, cwd, shellGlobs } = scan;
  const head = command.words[nameAt];
  const name = commandName(head.value.replace(/^@+/, ""));
  // cmd's find prints the lines of its files that hold its string: `find "x" .env`.
  if (dialect === "cmd" && !head.quoted && /^find$/i.test(name)) {
    return secretInCmdFind(command.words.slice(nameAt + 1), cwd, shellGlobs);
  }
  if (dialect !== "powershell") return null;
  // PowerShell has no `find` of its own, so on Windows it runs find.exe. Only with find.exe's quoted string
  // first and no `-` word, so a Unix `find . -name .env` in Cursor's terminal stays a find.
  if (/^find$/i.test(name) && findExeWords(command.words.slice(nameAt + 1))) {
    return secretInCmdFind(command.words.slice(nameAt + 1), cwd, shellGlobs);
  }
  // Copy-Item is read as `copy -Item` is (see copyItemInFull).
  if (!head.quoted && COPY_ITEM_NAME.test(name)) {
    const item = { ...head, value: "-Item", partQuoted: false };
    // Without `top`, the reading Guard first gave Copy-Item still runs on its words too.
    return readFromWord({ ...scan, top: null, shellGlobs: copyItemGlobs(name, shellGlobs) }, nameAt, "copy", [item]);
  }
  // `$r+=gc .env` is one word to the parser.
  return secretPastGluedAssignment(scan, nameAt);
}

// The first secret file cmd's find reads, or null. Its switches start with `/`, and its first other word is
// the string it looks for, even an empty `""`. The words after that are its files.
function secretInCmdFind(words, cwd, shellGlobs) {
  const given = wordsWithoutRedirections(words).filter((word) => word.quoted || !/^\//.test(word.value));
  for (const word of given.slice(1)) {
    if (secretOperandOpened(word.value, cwd, shellGlobs)) return word.value;
  }
  return null;
}

// Whether find's words read as find.exe's: its quoted string first, past its `/` switches, and no `-` word.
function findExeWords(words) {
  if (words.some((word) => !word.quoted && /^-/.test(word.value))) return false;
  const first = words.find((word) => word.quoted || !/^\//.test(word.value));
  return Boolean(first && first.quoted);
}

// PowerShell's Copy-Item by its full name and its own alias.
const COPY_ITEM_NAME = /^(?:Copy-Item|cpi)$/i;

// The shell's answers for a Copy-Item read by name. cpi may be renamed only where copyItemRenamedIn says so,
// since `Remove-Item alias:cpi` takes cpi away and gives it nothing to print.
function copyItemGlobs(name, shellGlobs) {
  if (!/^cpi$/i.test(name) || !shellGlobs || !("copyItemRenamed" in shellGlobs)) return shellGlobs;
  return { ...shellGlobs, copyRenamed: shellGlobs.copyRenamed !== false && shellGlobs.copyItemRenamed };
}

// A PowerShell variable and its assignment operator glued to a command's name: `$r+=gc`, `$a.b=Copy-Item`.
// The variable may be gone, as the empty-variable reading spells it (`+=gc`).
const GLUED_ASSIGNMENT = /^(?:\$[\w:]+(?:\.\w+|\[[^\]]*\])*)?(?:\?\?|[-+*/%])?=([A-Za-z_.&\\/][\s\S]*)$/;

// The command after a glued assignment, read as if it started the command.
function secretPastGluedAssignment(scan, nameAt) {
  const { command, dialect, cwd, shellGlobs, work, depth, top } = scan;
  const head = command.words[nameAt];
  const glued = head.quoted || head.partQuoted ? null : GLUED_ASSIGNMENT.exec(head.value);
  if (!glued) return null;
  const name = { ...head, value: glued[1] };
  const words = [name, ...command.words.slice(nameAt + 1)];
  return secretInCommand({ ...command, words }, dialect, cwd, shellGlobs, work, depth, top);
}

// cmd's `type` or `copy` glued to what follows its name, read as given that.
function secretInGluedReader(scan, nameAt, head, glued) {
  const rest = {
    value: glued[2],
    start: head.start,
    end: head.end,
    quoted: false,
    partQuoted: head.partQuoted,
    quotedAt: 0,
  };
  return readFromWord(scan, nameAt, glued[1].toLowerCase(), [rest]);
}

// cmd's `if` and `for` run a command after their condition or `do`: it's read from the first word naming a
// reader or a shell (`if 1==1 type .env`, `if(1)==(1) type .env`, `for %i in (x) do @type .env`), once: not
// again for an `if` in that command. An `if` is passed over as a wrapper to find the command's name, so it
// may be before it.
function secretAfterCmdOpener({ command, dialect, cwd, shellGlobs, work, depth, top }, nameAt) {
  const { words } = command;
  let opener = -1;
  if (dialect === "cmd" && !command.scanned) {
    opener = words.findIndex((word, at) => at <= nameAt && !word.quoted && CMD_IF_OR_FOR.test(word.value));
  }
  if (opener < 0) return null;
  for (let at = opener + 1; at < words.length; at += 1) {
    const bare = words[at].value.replace(/^@+/, "");
    const runs = commandName(bare);
    const glues = !words[at].quoted && CMD_GLUED_READER.test(bare);
    if (!readerNamed(words[at], dialect) && !glues && !SHELL_INVOKERS.some((entry) => entry.name.test(runs))) continue;
    const rest = words
      .slice(at)
      .map((word, index) => (index === 0 ? { ...word, value: word.value.replace(/^@+/, "") } : word));
    const after = { ...command, words: rest, inputs: [], expands: [], bodies: [], piped: false, scanned: true };
    return secretInCommand(after, dialect, cwd, shellGlobs, work, depth, top);
  }
  return null;
}

// PowerShell's `.` runs the command after it, as `&` does. Gives the `location` it reads, if any, and where
// the command's name is past the dots.
function secretAfterDotCall(scan, nameAt) {
  const { command, dialect } = scan;
  const { words } = command;
  let at = commandStart(words, dialect, nameAt + 1);
  while (at < words.length && words[at].value === "." && !words[at].quoted) at = commandStart(words, dialect, at + 1);
  if (at >= words.length) return { location: null, nameAt };
  const runs = readerNamed(words[at], dialect);
  return { location: runs ? readFromWord(scan, at, runs) : null, nameAt: at };
}

// `cmd /c "type .env"` is passed over as a wrapper to find the command's name, and run as a shell too.
function secretInNestedShells({ command, dialect, cwd, shellGlobs, work, depth }, nameAt) {
  const { words } = command;
  for (let at = 0; at <= nameAt; at += 1) {
    const texts = nestedShellTexts(words, at, dialect, command.heredocs);
    // Shells nested deeper than Guard reads stop the command, as one with too many paths does.
    if (texts.length && depth >= SHELL_NEST_MAX) throw new ShellCheckTooLong();
    for (const [inner, innerDialect] of texts) {
      const location = secretInShellText(inner, [innerDialect], cwd, shellGlobs, work, depth + 1);
      if (location) return location;
    }
  }
  return null;
}

// git runs some `-c key=value` settings as a shell command: `git -c core.pager='cat .env' log`. Read in
// Bash's rules and PowerShell's, since Git for Windows may be started from either.
function secretInGitConfigCommands({ command, cwd, shellGlobs, work, depth }, nameAt) {
  const { words } = command;
  if (!/^git$/i.test(commandName(words[nameAt].value))) return null;
  for (const text of gitConfigCommands(words, nameAt)) {
    if (depth >= SHELL_NEST_MAX) throw new ShellCheckTooLong();
    const location = secretInShellText(text, ["bash", "powershell"], cwd, shellGlobs, work, depth + 1);
    if (location) return location;
  }
  return null;
}

// The commands a here-document's or here-string's `$(…)` and backticks run, however they start, and the lines
// of one whose end Guard may place otherwise than the shell.
function secretInHereTexts(command, dialect, cwd, shellGlobs, work, depth) {
  for (const lines of command.expands) {
    if (!/\$\(|`/.test(lines)) continue;
    if (depth >= SHELL_NEST_MAX) throw new ShellCheckTooLong();
    const { commands } = parseShellCommands(lines, dialect, work, { body: true });
    for (const inner of commands) {
      const location = secretInCommand(inner, dialect, cwd, shellGlobs, work, depth + 1, null);
      if (location) return location;
    }
  }
  for (const lines of command.bodies) {
    if (depth >= SHELL_NEST_MAX) throw new ShellCheckTooLong();
    for (const inner of parseShellCommands(lines, dialect, work).commands) {
      const location = secretInCommand(inner, dialect, cwd, shellGlobs, work, depth + 1, null);
      if (location) return location;
    }
  }
  return null;
}

// The reader a word names, past the Windows terminal's `@` prefix. PowerShell can also give the name
// through a group: `& ('cat') .env`.
function readerNamed(word, dialect) {
  const allowsPrefix = dialect === "cmd" || (dialect === "powershell" && !word.partQuoted);
  const runs = commandName(allowsPrefix ? word.value.replace(/^@+/, "") : word.value);
  if (SHELL_READER_NAME.test(runs)) return runs;
  if (dialect !== "powershell" || !word.values) return null;
  const given = word.values.find((value) => SHELL_READER_NAME.test(commandName(value.value)));
  return given ? commandName(given.value) : null;
}

// The values of a command's words past its name, without its redirections.
function valuesAfter(words, nameAt) {
  return wordsWithoutRedirections(words.slice(nameAt + 1)).map((word) => word.value);
}

// PowerShell's cpi, Copy-Item's alias, read as copy where the command may rename a copy first (see
// copyItemRenamedIn): `New-Alias cpi gc; cpi .env.example .env` prints the destination. A plain cpi isn't
// read.
function renamedCopyItem(word, dialect, shellGlobs) {
  if (dialect !== "powershell" || word.partQuoted) return null;
  if (!/^cpi$/i.test(commandName(word.value))) return null;
  return shellGlobs?.copyItemRenamed ? "copy" : null;
}

function isBareWord(word, value) {
  return !word.partQuoted && word.value === value;
}

// A word made only by a substitution, which may be empty: `$(true)`.
function isLoneSubstitution(word) {
  return !word.partQuoted && !word.compound && /^\$?\u2026$/.test(word.value);
}

// cmd's `for /f` reads the files in its set, or runs the command text there: `in (.env)`, `in ('type .env')`.
function secretInCmdForSets(command, cwd, shellGlobs, work, depth) {
  for (const set of command.sets || []) {
    if (!set.lines) continue;
    const values = command.words.slice(set.from, set.to).map((word) => word.value);
    for (const value of values) {
      const file = value.replace(/^\(+|\)+$/g, "").replace(/['"`]/g, "");
      if (file && secretOperandOpened(file, cwd, shellGlobs)) return file;
    }
    const setText = values
      .join(" ")
      .replace(/^\(([\s\S]*)\)$/, "$1")
      .trim();
    const run = /^(['`])([\s\S]*)\1$/.exec(setText);
    if (!run) continue;
    if (depth >= SHELL_NEST_MAX) throw new ShellCheckTooLong();
    const location = secretInShellText(run[2], ["cmd"], cwd, shellGlobs, work, depth + 1);
    if (location) return location;
  }
  return null;
}
// ---------- Following names ----------

// The first secret file one command reads once what earlier commands did is followed (see followStart), or
// through a command that passes names on (see secretPassedOn).
function secretInFollowed(command, dialect, follow, cwd, shellGlobs, work, depth) {
  const words = followedWords(command.words, dialect, follow);
  const inputs = command.inputs.map((input) => (input ? followedValue(input, dialect, follow) : input));
  const changed = words !== command.words || inputs.some((input, at) => input !== command.inputs[at]);
  const step = changed ? { ...command, words, inputs } : command;
  const moved = follow.cwd !== cwd;
  // Git checks that query a repository use the followed folder.
  const gitAfterMove = !shellGlobs.staysInFolder && step.words.some((word) => word.value === "git");
  // A rename also changes the file part of an argument such as `if=notes.txt`.
  const hasFileOperands =
    follow.names.size > 0 && step.words.some((word) => FILE_OPERAND_READERS.has(commandName(word.value).toLowerCase()));
  let followedGlobs = gitAfterMove ? { ...shellGlobs, followed: true } : shellGlobs;
  if (hasFileOperands) {
    followedGlobs = { ...followedGlobs, followFile: (file) => followedValue(file, dialect, follow) };
  }
  function check() {
    const rerun = changed || moved || gitAfterMove || hasFileOperands;
    const found = rerun ? secretInCommand(step, dialect, follow.cwd, followedGlobs, work, depth, null) : null;
    return (
      found ||
      secretPassedOn(
        step,
        dialect,
        follow.cwd,
        hasFileOperands ? followedGlobs : shellGlobs,
        work,
        depth,
        follow.prev,
      ) ||
      secretInListing(step, dialect, follow, shellGlobs, work, depth)
    );
  }
  return inFollowedFolder(follow, cwd, shellGlobs.budget, check);
}
// ---------- Names passed on ----------

// The first secret file a command reads through a lead-in (`nice cat .env`), `xargs` given names by the
// command piped into it, `find -exec`, or a recursive copy (`robocopy`, `xcopy`, `rsync`, `scp`). `prev` is
// the command before it.
function secretPassedOn(command, dialect, cwd, shellGlobs, work, depth, prev) {
  const { words } = command;
  const nameAt = commandStart(words, dialect);
  if (nameAt >= words.length) return null;
  const name = commandName(words[nameAt].value).toLowerCase();
  if (dialect === "powershell" && command.piped && prev && PIPED_COPY_NAME.test(name)) {
    const location = secretInPipedCopy(words.slice(nameAt + 1), prev, cwd, shellGlobs);
    if (location) return location;
  }
  if (SHELL_READER_NAME.test(name)) return null;
  // A container can read a local file through a copy or mount. With a mount, check the command it runs too.
  const container = containerCommand(words, nameAt, name);
  if (container) {
    const file = secretOperandAmong(container.sources, cwd, shellGlobs, true);
    if (file || !container.volumes.length) return file;
  } else if (REMOTE_LEAD_INS.test(name)) return null;
  if (RECURSIVE_COPIES.test(name)) return secretInCopiedFolders(name, words.slice(nameAt + 1), cwd, shellGlobs);
  const runs = container ? container.runs : leadInRuns(words, nameAt, name, dialect);
  if (!runs) return null;
  if (depth >= SHELL_NEST_MAX) throw new ShellCheckTooLong();
  if (runs.text) return secretInShellText(runs.text, [runs.dialect], cwd, shellGlobs, work, depth + 1);
  const inner = {
    ...command,
    words: words.slice(runs.from, runs.to),
    inputs: [],
    expands: [],
    bodies: [],
    piped: false,
  };
  const reader = inner.words.length ? commandName(inner.words[0].value) : "";
  if (name === "find") {
    if (!SHELL_READER_NAME.test(reader) && !shellLineReads(inner.words)) return null;
    // Not the names find hands it, but a file the command's own words name is still read (`-exec tar -cO .env \;`).
    if (!readsHandedNames(inner.words, (file) => file.includes("{}"))) {
      return secretInCommand(inner, dialect, cwd, shellGlobs, work, depth + 1, null);
    }
    return secretInFindTargets(findReads(words, nameAt, runs.from - 1), cwd, shellGlobs);
  }
  if (name === "xargs") {
    const own = secretInXargsCommand(command, nameAt, dialect, cwd, shellGlobs, work, depth);
    if (own) return own;
    const file = xargsArgFile(words.slice(nameAt + 1, runs.from));
    if (file && secretOperandOpened(file, cwd, shellGlobs)) return file;
    // Names from a list file, given with `-a` or as its input (`xargs cat < list.txt`).
    // A Perl or Ruby one-liner reads the names it's given as files too: `echo .env | xargs perl -ne print`.
    const scripts = inner.words.length > 0 && scriptReadOperands(inner.words, 0) !== null;
    const reads = SHELL_READER_NAME.test(reader) || scripts;
    // Names are only looked for when xargs runs a reader, so `git ls-files | xargs wc -l` asks Git nothing.
    if (!reads) return null;
    const listed = file ? [file] : command.inputs.filter(Boolean);
    const piped = command.piped && prev && !file;
    let fed = piped ? namesFed(prev, dialect, cwd, shellGlobs) : null;
    if (listed.length) fed = { names: listed.flatMap((list) => listFileNames(list, cwd)) };
    if (!fed) return null;
    if (fed.targets) {
      if (!xargsReadsNames(inner.words, xargsOptions(words, nameAt))) return null;
      return secretInFindTargets(fed.targets, cwd, shellGlobs);
    }
    const given = { ...inner, words: inner.words.concat(fed.names.map(plainWord)) };
    // Names read from a list file, Git, fd or a script are judged the way xargs' own command is (see
    // secretInXargsCommand): its patterns aren't files, and an empty list adds nothing to it.
    const fromList = listed.length > 0 || (piped && !namesFed(prev, dialect));
    if (!fromList) return secretInCommand(given, dialect, cwd, shellGlobs, work, depth + 1, null);
    if (!fed.names.length) return null;
    return secretInXargsNames(given, dialect, cwd, shellGlobs, work, depth);
  }
  return (
    secretInCommand(inner, dialect, cwd, shellGlobs, work, depth + 1, null) ||
    secretPassedOn(inner, dialect, cwd, shellGlobs, work, depth + 1, null)
  );
}

// ---------- Names handed to tar, curl, dd and jq ----------

// Whether the command find or xargs runs opens the names it's handed, for tar, curl and jq (see
// FILE_OPERAND_READERS), whose own operand reader knows `tar -rf changed.tar` only writes a file. `handed` tells
// which of the files that reader names stand for the handed names. Any other command, or one with a name that
// can't be read, counts as reading them. dd isn't asked: it opens only what `if=` names, so a bare name handed
// to it is no file it reads, but the command isn't one anyone runs on a listing, so it stays stopped.
function readsHandedNames(commandWords, handed) {
  if (!commandWords.length) return true;
  const reader = commandName(commandWords[0].value).toLowerCase();
  const readFiles = FILE_OPERAND_READERS.get(reader);
  if (!readFiles || reader === "dd") return true;
  const args = wordsWithoutRedirections(commandWords.slice(1)).map((word) => word.value);
  return readFiles(args).some((file) => file && file !== "-" && handed(file));
}

// The same for xargs, which puts each name in place of its replace string (`-I {}`) or adds it to the end.
function xargsReadsNames(commandWords, options) {
  if (!options) return true;
  if (options.replaces) return readsHandedNames(commandWords, () => true);
  return readsHandedNames(commandWords.concat(XARGS_NAME), (file) => file === XARGS_NAME.value);
}

// A name xargs adds to its command's words. Any name does: it stands for what xargs reads, so a reader that
// walks a folder when given no names (`rg x`) isn't read as walking this one. It isn't added where xargs puts
// names in place of a replace string, or to a shell, whose words after its text are only arguments.
const XARGS_NAME = plainWord("xargs-input");

function runsShell(commandWords, dialect) {
  const nameAt = commandStart(commandWords, dialect);
  if (nameAt >= commandWords.length) return false;
  return /^(?:ba|z|da|k|mk|a|fi)?sh$/i.test(commandName(commandWords[nameAt].value));
}

// The first secret file xargs or the command it runs opens through their own words (`xargs cat .env`,
// `xargs -a .env cat`), whatever is fed into xargs. With options Guard can't read, any word may be one.
function secretInXargsCommand(command, nameAt, dialect, cwd, shellGlobs, work, depth) {
  const { words } = command;
  const options = xargsOptions(words, nameAt);
  if (!options) return secretInXargsWords(words, nameAt, cwd, shellGlobs);
  const file = options.argFiles.find((argFile) => secretOperandOpened(argFile, cwd, shellGlobs));
  if (file) return file;
  const commandWords = words.slice(options.start);
  if (!commandWords.length) return null;
  const own = {
    ...command,
    words: options.replaces || runsShell(commandWords, dialect) ? commandWords : commandWords.concat(XARGS_NAME),
    inputs: [],
    expands: [],
    bodies: [],
    piped: false,
  };
  // Patterns and scripts in this command, and in any shell text it runs, aren't files (see patternWords).
  const before = work?.xargsCommand;
  if (work) work.xargsCommand = true;
  try {
    return (
      secretInCommand(own, dialect, cwd, shellGlobs, work, depth + 1, null) ||
      secretPassedOn(own, dialect, cwd, shellGlobs, work, depth + 1, null)
    );
  } finally {
    if (work) work.xargsCommand = before;
  }
}

// The command xargs runs with the names a list file, Git, fd or a script gave it, read with its patterns and
// scripts as patterns (see patternWords).
function secretInXargsNames(given, dialect, cwd, shellGlobs, work, depth) {
  const before = work?.xargsCommand;
  if (work) work.xargsCommand = true;
  try {
    return secretInCommand(given, dialect, cwd, shellGlobs, work, depth + 1, null);
  } finally {
    if (work) work.xargsCommand = before;
  }
}

// ---------- Copy-Item fed through a pipe ----------

// The names PowerShell's Copy-Item goes by.
const PIPED_COPY_NAME = /^(?:copy-item|cpi|copy|cp)$/;
// The commands whose output names the files a piped Copy-Item copies: `Get-Item .env | Copy-Item …`.
const ITEM_LISTERS = /^(?:get-item|gi|get-childitem|gci|ls|dir)$/;

// A Copy-Item given no source of its own copies what's piped into it: a quoted name (`'.env' | Copy-Item`),
// or the items Get-Item or Get-ChildItem list. The first secret file among them, or null.
function secretInPipedCopy(copyWords, prev, cwd, shellGlobs) {
  const copied = copyItemArgs(wordsWithoutRedirections(copyWords), { full: true });
  if (copied.unsure || copied.sources.length) return null;
  for (const name of namesPipedOn(prev)) {
    if (secretOperandOpened(name, cwd, shellGlobs)) return name;
  }
  return null;
}

// The names a PowerShell command hands down a pipe as items: its quoted strings when it starts with one, or
// the paths given to a command that lists items.
function namesPipedOn(prev) {
  const words = wordsWithoutRedirections(prev.words).filter((word) => word.value !== ",");
  if (!words.length) return [];
  const [head] = words;
  if (head.quoted) return words.filter((word) => word.quoted).map((word) => word.value);
  if (!ITEM_LISTERS.test(commandName(head.value).toLowerCase())) return [];
  return words
    .slice(1)
    .filter((word) => !/^-/.test(word.value))
    .map((word) => word.value);
}

// ---------- Listings piped into a reader ----------

// The most names from one listing that are looked up as secret files.
const LISTING_MAX_LOOKUPS = 2000;
// The pipes kept for a PowerShell script block to look back past (see pipeBefore).
const PIPES_KEPT = 64;

// The listing context for listing-pipes.js: where it runs, the listings saved earlier in the line, how
// long its walks may take, the matching time all its pipes share, and the check's own settings.
function listingContext(follow, shellGlobs) {
  const budget = shellGlobs.budget;
  const deadline = budget ? budget.walkDeadline : Date.now() + 1000;
  if (budget && !budget.listingFilterTime) budget.listingFilterTime = commandFilterBudget();
  const filterTime = budget ? budget.listingFilterTime : commandFilterBudget();
  return { cwd: follow.cwd, saved: follow.saved, deadline, filterTime, powershell: false, shellGlobs };
}

// Notes the pipe a command is in, a listing it saves to a file, and a `while read` loop it starts or is
// inside (see secretInListing).
function noteListing(command, dialect, follow, shellGlobs) {
  const step = { ...command, words: followedWords(command.words, dialect, follow) };
  if (!follow.pipes) follow.pipes = [];
  const { stages, block, kept } = pipeBefore(command, follow);
  // A filter's script block (`?{ $_.Name -match 'env' }`), read by listing-pipes.js.
  if (block.length === 1) step.blockWords = block[0].words.map((word) => word.value);
  // A method call on the name (`?{ $_.Name.StartsWith('.env') }`), whose argument is a command of its own.
  if (block.length === 2) step.blockCommands = block.map((part) => part.words.map((word) => word.value));
  const listedBefore = follow.pipe;
  follow.pipes.length = kept;
  if (command.piped && stages.length) {
    // The pipe grows in place, so a long one costs no more than its length.
    stages.push(step);
    follow.pipe = stages;
  } else {
    if (follow.pipe) follow.pipes.push(follow.pipe);
    follow.pipe = groupedPipe(step, listedBefore) || [step];
  }
  if (follow.pipes.length > PIPES_KEPT) follow.pipes.shift();
  if (!follow.saved) follow.saved = new Map();
  const context = listingContext(follow, shellGlobs);
  const saved = listingSaved(follow.pipe, dialect, context);
  if (saved) follow.saved.set(saved.file, saved.names);
  const first = step.words[0]?.value;
  const variable = whileReadVariable(step);
  if (variable) {
    const before = follow.pipe.slice(0, -1);
    const names = () => (before.length ? namesThroughPipe(before, dialect, context) : null);
    follow.loop = { variable, names, body: [] };
  } else if (forListingVariable(step)) {
    follow.loop = forListingLoop(step, listedBefore, dialect, context);
  } else if (follow.loop && first === "done") follow.loop = null;
  else if (follow.loop && first === "do") follow.loop.body.push(step.words.slice(1));
  else if (follow.loop) follow.loop.body.push(step.words);
}

// A `( … )` subshell or `{ …; }` group ending in a pipe, as that pipe: what's piped on from the group is
// what the pipe prints (`(ls -a | head) | xargs cat`). Null for any other command.
function groupedPipe(step, listedBefore) {
  if (!listedBefore || step.words.length !== 1) return null;
  const [word] = step.words;
  const opensGroup = listedBefore[0].words[0]?.value === "{";
  if (word.value === "}" && opensGroup) return listedBefore.slice();
  if (word.value !== "\u2026" || word.start < 0) return null;
  return listedBefore.every((command) => insideSpan(command, word)) ? listedBefore.slice() : null;
}

// A `for f in $(ls -a)` loop, given the names of the pipe written inside its `$( )`, which runs just
// before it.
function forListingLoop(step, listedBefore, dialect, context) {
  const { variable, span } = forListingVariable(step);
  const inside = listedBefore && listedBefore.every((command) => insideSpan(command, span));
  const names = () => (inside ? namesThroughPipe(listedBefore, dialect, context) : null);
  return { variable, names, body: [] };
}

// The commands before a piped one in its pipe, and how many of the pipes noted before it stay. PowerShell
// gives a script block's commands before the command it's in (`% { gc $_ }`), so those are taken out of the
// pipe and given back as `block`.
function pipeBefore(command, follow) {
  const pipes = follow.pipes || [];
  if (!command.piped || !follow.pipe) return { stages: [], block: [], kept: pipes.length };
  const span = command.words.find((word) => isBlockMark(word.value) && word.start >= 0);
  let stages = follow.pipe;
  let kept = pipes.length;
  const block = [];
  while (span && stages && stages.length && insideSpan(stages[0], span)) {
    block.unshift(...stages);
    kept -= 1;
    stages = kept >= 0 ? pipes[kept] : null;
  }
  return { stages: stages || [], block, kept: Math.max(kept, 0) };
}

// A script block's mark: alone, or touching the command it's given to (`%{gc $_}` reads as `%…`).
function isBlockMark(value) {
  return value === "\u2026" || /^[%?][\u2026]$|^(?:foreach|where)(?:-object)?\u2026$/i.test(value);
}

function insideSpan(command, span) {
  return command.words.every((word) => word.start >= span.start && word.end <= span.end);
}

// The first secret file a listing hands to a reader: through `xargs` (piped, `< list.txt` or `-a list.txt`),
// a PowerShell reader (`ls -R | gc`), or a `while read` loop ending here. Only the names that are secret
// files are given to the reader, so it's judged as it is for those files.
function secretInListing(command, dialect, follow, shellGlobs, work, depth) {
  const context = listingContext(follow, shellGlobs);
  const { stages, block } = pipeBefore(command, follow);
  const cwd = follow.cwd;
  if (stages.length) {
    const blockWords = block.length === 1 ? block[0].words.map((word) => word.value) : null;
    const names = powershellPipeNames(stages, command, dialect, { ...context, blockWords });
    const found = names && secretNameAmong(names, cwd, shellGlobs);
    if (found) return found;
  }
  if (follow.loop && command.words[0]?.value === "done") return secretInWhileRead(command, follow, scanOf());
  const substituted = secretInSubstitutedListing(command, follow, context, scanOf());
  if (substituted) return substituted;
  const { words } = command;
  const nameAt = commandStart(words, dialect);
  if (nameAt >= words.length || commandName(words[nameAt].value).toLowerCase() !== "xargs") return null;
  const runs = leadInRuns(words, nameAt, "xargs", dialect);
  if (!runs || runs.text) return null;
  const readerWords = words.slice(runs.from, runs.to);
  if (!readerWords.length || !SHELL_READER_NAME.test(commandName(readerWords[0].value))) return null;
  const file = xargsArgFile(words.slice(nameAt + 1, runs.from)) || command.inputs.find(Boolean);
  // A listing piped straight into xargs from `ls`, `find` or `echo` is read by secretPassedOn already.
  const readBefore = stages.length === 1 && namesFed(stages[0], dialect);
  let names = null;
  if (file) names = savedNames(file, follow.saved, cwd, dialect);
  else if (stages.length && !readBefore) names = namesThroughPipe(stages, dialect, context);
  if (!names) return null;
  const secret = secretNamesAmong(names, cwd, shellGlobs);
  if (!secret.length) return null;
  const given = {
    ...command,
    words: readerWords.concat(secret.map((name) => listedWord(name, cwd))),
    inputs: [],
    piped: false,
  };
  return secretInCommand(given, dialect, cwd, shellGlobs, work, depth + 1, null);

  function scanOf() {
    return { dialect, cwd, shellGlobs, work, depth };
  }
}

// A reader given a listing as one of its words: `cat $(ls -A)`, `` head `find .` ``, PowerShell's
// `gc (gci -Force)`. The listing's commands run just before the reader, inside that word's span, so the
// reader is judged as it is for the secret files among the names.
function secretInSubstitutedListing(command, follow, context, { dialect, cwd, shellGlobs, work, depth }) {
  const listed = follow.pipe;
  const { words } = command;
  const nameAt = commandStart(words, dialect);
  if (!listed || nameAt >= words.length || !SHELL_READER_NAME.test(commandName(words[nameAt].value))) return null;
  const at = words.findIndex((word, index) => index > nameAt && listingWord(word, listed));
  if (at < 0) return null;
  const powershell = dialect === "powershell";
  const names = namesThroughPipe(listed, dialect, { ...context, powershell });
  if (!names) return null;
  const secret = secretNamesAmong(names, cwd, shellGlobs);
  if (!secret.length) return null;
  const readerWords = [...words.slice(0, at), ...secret.map((name) => listedWord(name, cwd)), ...words.slice(at + 1)];
  const given = { ...command, words: readerWords, inputs: [], piped: false };
  return secretInCommand(given, dialect, cwd, shellGlobs, work, depth + 1, null);
}

// Whether a word is made only by a substitution that holds every command of `listed`.
function listingWord(word, listed) {
  if (!isLoneSubstitution(word) || word.start < 0) return false;
  return listed.every((command) => insideSpan(command, word));
}

// A `while read f; do cat "$f"; done` loop given names by a pipe or by `< list.txt` after its `done`: each
// command in its body is judged with `$f` as each secret name.
function secretInWhileRead(command, follow, { dialect, cwd, shellGlobs, work, depth }) {
  const { variable, body } = follow.loop;
  const pattern = new RegExp(`^\\$(?:${variable}|\\{${variable}\\})$`);
  // Only a loop whose body reads its name looks at the listing.
  const reads = body.some((words) => readsLoopName(words, pattern, dialect));
  if (!reads) return null;
  const input = command.inputs.find(Boolean);
  const names = follow.loop.names() || (input ? savedNames(input, follow.saved, cwd, dialect) : null);
  if (!names) return null;
  const secret = secretNamesAmong(names, cwd, shellGlobs);
  for (const name of secret) {
    for (const words of body) {
      const given = {
        ...command,
        words: bodyWithName(words, variable, listedWord(name, cwd)),
        inputs: [],
        piped: false,
      };
      const found = secretInCommand(given, dialect, cwd, shellGlobs, work, depth + 1, null);
      if (found) return found;
    }
  }
  return null;
}

function readsLoopName(words, pattern, dialect) {
  const nameAt = commandStart(words, dialect);
  if (nameAt >= words.length || !SHELL_READER_NAME.test(commandName(words[nameAt].value))) return false;
  return words.some((word) => pattern.test(word.value));
}

// The names that are secret files, up to LISTING_MAX_LOOKUPS of them looked up. A listing's names are real
// names on disk, so only a secret name or a link is looked up in full; any other file can't be one. A folder
// Guard may not list counts by the wildcard for it.
function secretNamesAmong(names, cwd, shellGlobs) {
  const looked = names.filter((name) => mayBeSecretListed(name, cwd)).slice(0, LISTING_MAX_LOOKUPS);
  return looked.filter((name) => secretOperandOpened(name, cwd, shellGlobs));
}

function mayBeSecretListed(name, cwd) {
  return isSecretFile(name) || isLinkTarget(name, cwd) || isUnseenPlace(name, cwd);
}

function secretNameAmong(names, cwd, shellGlobs) {
  return secretNamesAmong(names, cwd, shellGlobs)[0] || null;
}

// A name a listing printed, as one quoted word: the reader gets it as it is, unglobbed. The wildcard for a
// folder Guard may not list is a wildcard to the reader too.
function listedWord(name, cwd) {
  return { value: name, start: -1, end: -1, quoted: !isUnseenPlace(name, cwd), partQuoted: false };
}

module.exports = {
  secretInReaderWords,
  shellsThatParse,
  secretInShellText,
  STDIN_FIRST_PREFIX,
  secretInCommand,
  endsAtVariable,
  secretInFollowed,
  secretPassedOn,
};
