"use strict";
/* global require, module */

const path = require("path");
const { isSecretFile } = require("../secret-files.js");
const { isLinkTarget, realPathAt, resolvedPath } = require("../path-forms/windows-paths.js");
const { SHELL_PARSE_STEPS_PER_CHAR, SHELL_PARSE_MIN_STEPS, parseShellCommands } = require("./command-line-parser.js");
const { shellRedirection } = require("./nested-commands.js");
const { markQuotedText } = require("./commit-message-words.js");
const { gitCommandWords, isPlainCommand, mayRunOutside } = require("./plain-commands.js");

// ---------- Text a command only writes ----------

// A command can name `.env` in text it never runs: a comment, the words `echo` prints, `gh` posts or git
// keeps as a message, or a here-document `cat` writes to a file. Each is turned to spaces here, so no reading
// takes it for a command. Line breaks stay, so every line is where it was. Each form is only taken when the
// command can't run that text some other way: it's the last thing in the command, and nothing before it
// could change what its command is. A here-document written to a file that runs later is left whole.

// What may come before the command whose text is turned: only these commands, each run to its end before
// the next, joined by `&&`, `;` or a line break. Any other command could start a shell in the background
// (`tail -f x | sh &`), or rename the command.
const PLAIN_BEFORE_COMMAND = /^(?:mkdir|printf|echo|cd|touch)(?:[ \t]+[^&|<>`$(){}=;\r\n]*)?$/;
// Where a command starts on its line: at the line's start, or after `;`, `&&` or `||`.
const COMMAND_START_BEFORE = /(?:^|\n|;|&&|\|\|)[ \t]*$/;

// Whether the text before `at` lets the command there be read as it's written (see PLAIN_BEFORE_COMMAND).
function plainBefore(text, at) {
  const before = text.slice(0, at);
  if (!COMMAND_START_BEFORE.test(before)) return false;
  for (const part of before.split(/&&|;|\r?\n/)) {
    const command = part.trim();
    if (command !== "" && !PLAIN_BEFORE_COMMAND.test(command)) return false;
    if (setsVariable(command)) return false;
  }
  return true;
}

// `printf -v NAME` sets a variable, so `printf -v PATH .` renames the command after it. Any option at all is
// left out, quoted or escaped as it may be, and so is a pattern (`[-]v`, `?v`), which a file name can turn into
// `-v`. `--` alone only ends the options.
function setsVariable(command) {
  const words = command.split(/[ \t]+/);
  if (words[0] !== "printf" || words.length < 2) return false;
  if (/[[?*]/.test(words[1])) return true;
  const first = words[1].replace(/['"\\]/g, "");
  return first.startsWith("-") && first !== "--";
}

// What a mark takes a letter out of: every reading of the command, or only the first one, which reads a
// written file's lines as more words of the `cat` that writes it.
const EVERY_READING = 1;
const FIRST_READING = 2;

function blankRange(marks, start, end) {
  marks.fill(EVERY_READING, start, end);
}

function parsed(text, dialect, budget) {
  const work = { left: SHELL_PARSE_MIN_STEPS + SHELL_PARSE_STEPS_PER_CHAR * text.length, budget };
  return parseShellCommands(text, dialect, work);
}

// ---------- Files that run later ----------

// A file a shell, git or make runs later: a hook, a shell profile, a script, a Makefile. A here-document
// written to one is left whole, whatever its text says. Its name is read after links are followed.
const RUNS_FOLDERS = new Set([
  ...["hooks", ".githooks", "githooks", "git-hooks", ".husky"],
  ...[".bashrc.d", ".zshrc.d", "conf.d", "profile.d", "bash_completion.d"],
  ...["cron.d", "cron.hourly", "cron.daily", "cron.weekly", "cron.monthly"],
]);
const PROFILE_NAMES = new Set([
  ...[".bashrc", ".bash_profile", ".bash_login", ".bash_logout", ".bash_aliases", ".profile"],
  ...[".zshrc", ".zprofile", ".zshenv", ".zlogin", ".zlogout", ".kshrc", ".cshrc", ".tcshrc"],
  ...["config.fish", ".envrc", "makefile", "gnumakefile", "justfile", "cmakelists.txt"],
  // Build, test and service files whose lines a tool runs: docker build, tox, setuptools, systemd, cron.
  ...["dockerfile", "containerfile", "tox.ini", "setup.cfg", "crontab", "procfile"],
]);
const RUNS_ENDING = /\.(?:sh|bash|zsh|ksh|fish|command|ps1|psm1|psd1|bat|cmd|mk|cmake|ini|service|timer|dockerfile)$/;
// `Dockerfile.dev`, and a crontab whatever it ends with, since `crontab crontab.txt` installs one.
const RUNS_START = /^(?:dockerfile\.|containerfile\.|crontab)/;
// The only file in a `.git` folder that git doesn't read as settings or run: the commit message.
const GIT_MESSAGE_FILE = "commit_editmsg";
// Windows drops a name's last dots, so `run.sh.` writes `run.sh`.
// Only from the first dot of the last run, so a long run is read once.
const TRAILING_DOTS = /(?<!\.)\.+$/;

// The folders and the file name of a path, lowercased, each with its last dots dropped.
function pathParts(fullPath) {
  return fullPath
    .toLowerCase()
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((part) => part.replace(TRAILING_DOTS, ""));
}

function runsLater(fullPath) {
  return inWorkflows(fullPath) || runsHere(fullPath);
}

// A GitHub workflow runs later too, but on GitHub's computers.
function inWorkflows(fullPath) {
  const folders = pathParts(fullPath).slice(0, -1);
  const githubAt = folders.indexOf(".github");
  return githubAt >= 0 && folders[githubAt + 1] === "workflows";
}

function runsHere(fullPath) {
  const parts = pathParts(fullPath);
  const file = parts[parts.length - 1] || "";
  const folders = parts.slice(0, -1);
  if (PROFILE_NAMES.has(file) || RUNS_ENDING.test(file) || RUNS_START.test(file)) return true;
  if (folders.some((folder) => RUNS_FOLDERS.has(folder))) return true;
  const inGitFolder = folders.some((folder) => folder.endsWith(".git"));
  return inGitFolder && file !== GIT_MESSAGE_FILE;
}

// The path a write to `name` from `folder` lands on, with every link on the way followed, or null when a
// link there points nowhere yet (the write would follow it) or the path can't be read.
function landingPath(folder, name) {
  const rest = [];
  let existing = resolvedPath(name, folder);
  for (;;) {
    const real = realPathAt(existing, folder);
    if (real !== null) return path.join(real, ...rest);
    if (isLinkTarget(existing, folder)) return null;
    const parent = path.dirname(existing);
    if (parent === existing) return null;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
}

// ---------- Notes ----------

// A note: Markdown, text or reStructuredText, or git's commit message. Its whole text is taken out.
const NOTE_ENDING = /\.(?:md|markdown|txt|rst)$/;
// Files named like notes that a tool reads as code: cmake's build file, the `test*.txt` files pytest runs as
// doctests, and pip's requirements and constraints files.
const BUILD_FILE_NAME = /^(?:cmakelists\.txt|test.*\.txt|requirements.*\.txt|constraints.*\.txt)$/;
// A line pip reads as another file to read, in a file of any name: `-r .env`. Such a text is left whole.
const PIP_INCLUDE_LINE = /^[ \t]*(?:-r|-c|--requirement|--constraint)(?:[ \t=]|$)/m;

// The other files whose lines are read one by one: ignore files and source code. Code may run later, but a
// line there that reads a secret file as a command still stops the write. Any other file (a compose file, a
// cron, ssh or git settings file, a desktop entry) may run a line Guard can't read as a command, so its write
// is read whole.
const IGNORE_FILE = /^\..*ignore$/;
const CODE_ENDING = /\.(?:go|ts|tsx|js|jsx|mjs|cjs|py|rb|java|kt|rs|c|h|cc|cpp|hpp|cs|swift|php)$/;

function linesReadOneByOne(fullPath) {
  const parts = pathParts(fullPath);
  const file = parts[parts.length - 1] || "";
  return IGNORE_FILE.test(file) || CODE_ENDING.test(file);
}

function isNote(fullPath) {
  const parts = pathParts(fullPath);
  const file = parts[parts.length - 1] || "";
  if (BUILD_FILE_NAME.test(file)) return false;
  return NOTE_ENDING.test(file) || file === GIT_MESSAGE_FILE;
}

// ---------- Parts of a written file a tool runs ----------

// Some notes hold text a tool runs later. A slash command or skill runs its !`…` and a ```! block when
// it's used, and a doctest runs its `>>>` and `...` lines. When one of these may name a secret file, the
// write is left whole, so it's read as it was before notes were read apart.
const INLINE_RUN = /!`([^`]*)`/;
// A doctest's `...` lines only count right after its `>>>` line.
const DOCTEST_RUN = /^[ \t]*>>>[ \t]([^\n]*(?:\n[ \t]*\.\.\.[ \t][^\n]*)*)/;
// A fence of three or more backticks or tildes.
const FENCE_RUN = /^[ \t]*(`{3,}|~{3,})!(.*?)^[ \t]*\3/;
const NOTE_RUN_PART = new RegExp([INLINE_RUN, DOCTEST_RUN, FENCE_RUN].map((part) => part.source).join("|"), "gms");
// What splits a run part into the names it may read: blanks, list marks and shell operators.
const NAME_EDGES = /[\s,()[\]{}=:;|&<>@]+/;
// Quotes and backslashes a shell takes out of a word: `.e""nv` is `.env`.
const SHELL_QUOTING = /["'`\\]/g;
// A pattern may match a secret file: one whose last part starts with a dot (`.env*`, `.en?`), since most
// secret files are dotfiles, or one that names a secret file once its marks are taken out (`id_rsa*`).
const PATTERN_MARK = /[*?[]/;
const PATTERN_MARKS = /[*?[\]]/g;
const DOTFILE_PATTERN = /(?:^|\/)\.[^/]*$/;
// A pattern in brackets, like `.en[v]`, which the split above would cut apart. It's looked for in words
// split only at blanks, quotes and commas.
const BRACKET_PATTERN = /\[[^\]]+\]/;
const WORD_EDGES = /[\s"',]+/;
// A shell joins a line ending in a backslash to the next.
const JOINED_LINE = /\\\r?\n/g;
// A shell default, `${NAME:-word}`, gives its word when the variable is unset, so the word is
// read in place of the whole form: `${X:-.e}nv` is `.env`.
const DEFAULT_FORM = /\$\{\w*:?[-+?=]([^{}$]*)\}/g;

function namesSecretFile(runPart) {
  const text = runPart.replace(JOINED_LINE, "").replace(DEFAULT_FORM, "$1");
  for (const word of text.split(WORD_EDGES)) {
    if (BRACKET_PATTERN.test(word) && mayMatchSecretFile(word.replace(SHELL_QUOTING, ""))) return true;
  }
  for (const word of text.split(NAME_EDGES)) {
    const name = word.replace(SHELL_QUOTING, "");
    if (name === "") continue;
    if (isSecretFile(name) || mayMatchSecretFile(name)) return true;
  }
  return false;
}

function mayMatchSecretFile(name) {
  if (!PATTERN_MARK.test(name)) return false;
  return DOTFILE_PATTERN.test(name) || isSecretFile(name.replace(PATTERN_MARKS, ""));
}

function noteRunsSecretFile(body) {
  for (const match of body.matchAll(NOTE_RUN_PART)) {
    if (namesSecretFile(match[1] ?? match[2] ?? match[4])) return true;
  }
  return false;
}

// ---------- Here-documents cat writes to a file ----------

// `compose.yml`, `docker-compose.yaml`, `compose.override.yml`, `docker-compose-dev.yml`.
const COMPOSE_FILE = /^(?:docker-)?compose(?:[.-][\w.-]+)?\.ya?ml$/i;

function isComposeFile(name) {
  return COMPOSE_FILE.test(path.basename(name));
}

function writesComposeFile(word, at, words) {
  const redirect = shellRedirection(word);
  if (!redirect || !/^[1&]?>/.test(word.value)) return false;
  const target = redirect === "word" ? words[at + 1]?.value : word.value.replace(/^[1&]?>[>|]?/, "");
  return target && isComposeFile(target);
}

// A shell operator in a service command can end the outer reader's arguments before the settings path.
// Check the whole document for secret names, whichever field comes first.
function secretInComposeWrite({ words, heredocs }) {
  if (!heredocs.length || !words.some(writesComposeFile)) return null;
  for (const body of heredocs) {
    if (!body.includes("env_file")) continue;
    for (const word of body.split(NAME_EDGES)) {
      const name = word.replace(/^['"]|['"]$/g, "");
      if (name && isSecretFile(name)) return name;
    }
  }
  return null;
}

// ---------- Names in a compose file that only a tool reads later ----------

// Writing a compose file reads nothing. The file names under `env_file:` are read when it's run, and a
// comment is never read. Where the file is written and nothing else runs, those two are taken out of what
// the write reads. Every other word stays, so a secret file named anywhere else in it still stops the write.

// A path: quoted without escapes or substitutions, or plain with no blank or shell operator.
const PATH_VALUE = String.raw`(?:"[^"\\$\`]*"|'[^'\\$\`]*'|[\w./~@+-][\w./~@+:-]*)`;
const ENV_FILE_VALUE = new RegExp(
  `^(?:${PATH_VALUE}|\\[[ \\t]*(?:${PATH_VALUE}(?:[ \\t]*,[ \\t]*${PATH_VALUE})*)?[ \\t]*\\])$`,
);
// A line under `env_file:`: a path in a list, a long form's `path:`, and its other two settings.
const ENV_FILE_ITEM = new RegExp(`^ *(?:- +)?(?:path[ \\t]*:[ \\t]*)?(${PATH_VALUE})$`);
const ENV_FILE_SETTING = /^ *(?:- +)?(?:required|format)[ \t]*:[ \t]*[\w"']+$/;
const QUOTE_OPENERS = /[\s[{,]/;

// Where a line's comment starts, -1 when it has none, or null when a quote is left open on it, which may
// run on to the next line.
function commentStart(line) {
  let quote = "";
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (quote) {
      if (char === "\\" && quote === '"') at += 1;
      else if (char === quote) quote = "";
      continue;
    }
    const before = at === 0 ? " " : line[at - 1];
    if ((char === '"' || char === "'") && QUOTE_OPENERS.test(before)) quote = char;
    else if (char === "#" && /\s/.test(before)) return at;
  }
  return quote ? null : -1;
}

// A mapping key at the start of a line, past its indent: `app:`, `"app":`. Its colon is followed by a blank.
const MAPPING_KEY = /^( *)("[^"]*"|'[^']*'|[^\s#:'"[\]{},&*!|>%@`-][^#]*?)[ \t]*:(?=[ \t]|$)/;
// A block scalar's header (`|`, `>-`), after which every deeper line is text a tool runs.
const BLOCK_SCALAR = /^[ \t]*[|>][+\-0-9]*[ \t]*$/;

function unquoted(key) {
  return key.replace(/^(["'])(.*)\1$/, "$2");
}

// The longest compose line read for its keys. A real compose line is far shorter, and the key pattern above
// slows down a lot on a very long run of spaces, so a longer line leaves the file whole, as 0.1.4 does.
const MAX_COMPOSE_LINE = 4096;

// The ranges of a compose file's text that a write doesn't read: comments, and the paths under a service's
// `env_file:` (in a text, a list, or a long form). Null when a line can't be read that way, so the file is
// left whole. A line is a service's own `env_file:` only when its parents are `services:` and the service.
function composeUnreadRanges(body) {
  const ranges = [];
  const parents = [];
  let lineStart = 0;
  let envIndent = -1;
  let scalarIndent = -1;
  for (const line of body.split("\n")) {
    const at = lineStart;
    lineStart += line.length + 1;
    const lineBlank = line.trim() === "";
    const indent = line.length - line.trimStart().length;
    if (scalarIndent >= 0 && (lineBlank || indent > scalarIndent)) continue;
    scalarIndent = -1;
    // A very long line, or one indented with a tab, leaves the file whole before any pattern runs on it.
    if (line.length > MAX_COMPOSE_LINE || /^ *\t/.test(line)) return null;
    const comment = commentStart(line);
    if (comment === null) return null;
    const code = (comment < 0 ? line : line.slice(0, comment)).trimEnd();
    if (comment >= 0) ranges.push([at + comment, at + line.length]);
    if (code.trim() === "") continue;
    if (envIndent >= 0 && (indent > envIndent || (indent === envIndent && /^ *- /.test(code)))) {
      if (ENV_FILE_ITEM.test(code)) ranges.push([at + indent, at + code.length]);
      else if (!ENV_FILE_SETTING.test(code)) return null;
      continue;
    }
    envIndent = -1;
    const key = MAPPING_KEY.exec(code);
    if (/^ *- /.test(code)) {
      while (parents.length && parents[parents.length - 1].indent > indent) parents.pop();
    }
    if (!key) continue;
    while (parents.length && parents[parents.length - 1].indent >= indent) parents.pop();
    const value = code.slice(key[0].length).trim();
    if (BLOCK_SCALAR.test(value)) scalarIndent = indent;
    const isEnvFile =
      unquoted(key[2]) === "env_file" && parents.length === 2 && unquoted(parents[0].key) === "services";
    if (!isEnvFile) {
      parents.push({ indent, key: key[2] });
      continue;
    }
    if (value === "") envIndent = indent;
    else if (ENV_FILE_VALUE.test(value)) ranges.push([at + code.length - value.length, at + code.length]);
    else return null;
  }
  return ranges;
}

// `cat` (after `nohup`, and given `-`), output redirections to plain names, and one here-document marker,
// on a line of their own. The marker's word: quoted (`'EOF'`, `"EOF"`, `\EOF`), or bare.
const CAT_START = String.raw`^(?:nohup[ \t]+)?cat(?:[ \t]+-(?=[ \t<>]|$))?`;
const TO_FILE = String.raw`[ \t]*(?:>>?|>\|)[ \t]*[\w./-]+`;
const MARKER = String.raw`[ \t]*<<-?[ \t]*(?:'[\w.-]+'|"[\w.-]+"|\\?[\w.-]+)`;
const CAT_TO_FILE_LINE = new RegExp(`${CAT_START}(?:${TO_FILE}|${MARKER})+[ \\t]*$`);
const HEREDOC_MARKER = /<<(-?)[ \t]*(?:'([\w.-]+)'|"([\w.-]+)"|(\\?)([\w.-]+))/g;
const OUTPUT_TARGET = /(?:>>?|>\|)[ \t]*([\w./-]+)/g;
// What may follow the end word's line: `git status` or `git diff` alone, or `git add` given only the written
// files. A path or option there could show another file.
const PLAIN_AFTER_COMMAND = /^git[ \t]+(?:status|diff)$/;
// The names start at the first letter that isn't blank, so the blanks before them are read once.
const GIT_ADD = /^git[ \t]+add[ \t]+(?=[^ \t])(.+)$/;
// A folder a `cd` names that may land anywhere: a pattern, a variable, home or a backslash.
const UNSURE_FOLDER = /[*?[\\~$]/;
// A line's key and list dash (`  command: `, `- `). It's taken out so the value is read as a command.
const YAML_PREFIX = /^[ \t]*(?:-[ \t]+)*(?:[\w.-]+:(?=[ \t]|$))?/;
// Past this many lines, a written text is left whole, so the check stays quick.
const WRITTEN_LINES_MOST = 500;

// The folder the plain commands before a write `cd` into, from `cwd`, or null when it can't be told.
function folderAfterCd(cwd, before) {
  let folder = cwd;
  for (const part of before.split(/&&|;|\r?\n/)) {
    const words = part.trim().split(/[ \t]+/);
    if (words[0] !== "cd") continue;
    const target = words.slice(1).find((word) => !word.startsWith("-"));
    // A bare `cd` goes home, and `cd -` back to a folder not on the line.
    if (!target || UNSURE_FOLDER.test(target)) return null;
    folder = resolvedPath(target.replace(/["']/g, ""), folder);
  }
  return folder;
}

// Where a here-document's body ends: the start of its end word's line and the end of that line, or null.
function heredocEnd(text, bodyStart, word, tabs) {
  let from = bodyStart;
  for (let count = 0; from <= text.length && count <= WRITTEN_LINES_MOST; count += 1) {
    const lineEnd = text.indexOf("\n", from);
    const to = lineEnd < 0 ? text.length : lineEnd;
    const line = text.slice(from, to);
    if ((tabs ? line.replace(/^\t+/, "") : line) === word) return { bodyEnd: from, lineEnd: to };
    if (lineEnd < 0) return null;
    from = lineEnd + 1;
  }
  return null;
}

// Whether the text after a here-document's end is only blank space, the `)` of a group the command opened
// with, and plain git commands (see PLAIN_AFTER_COMMAND).
function plainAfter(text, grouped, targets) {
  let rest = text.trim();
  if (grouped) {
    if (!rest.endsWith(")")) return false;
    rest = rest.slice(0, -1);
  }
  return rest.split(/&&|;|\r?\n/).every((part) => plainAfterCommand(part.trim(), targets));
}

function plainAfterCommand(command, targets) {
  if (command === "" || PLAIN_AFTER_COMMAND.test(command)) return true;
  const added = GIT_ADD.exec(command);
  if (!added) return false;
  return added[1].split(/[ \t]+/).every((name) => targets.includes(name));
}

// A write that only writes compose files: the names under `env_file:` and the comments in its body are
// taken out (see composeUnreadRanges). A body the shell expands (`$(…)` or a backtick in a bare marker's
// text), or a file that lands on a link or a secret file, is left whole.
function markComposeWrite({ marks, targets, folder, body, bodyAt, runsShell }) {
  if (runsShell && /\$\(|`/.test(body)) return;
  for (const target of targets) {
    const landing = landingPath(folder, target);
    if (landing === null || runsLater(landing) || isSecretFile(target) || isSecretFile(landing)) return;
  }
  const ranges = composeUnreadRanges(body);
  if (!ranges) return;
  // A secret file named anywhere else (a volume, a command, a `${NAME:-.env}` default) keeps the write whole.
  const kept = new Uint8Array(body.length);
  for (const [from, to] of ranges) kept.fill(1, from, to);
  let rest = "";
  for (let at = 0; at < body.length; at += 1) rest += kept[at] ? " " : body[at];
  if (namesSecretFile(rest)) return;
  for (const [from, to] of ranges) blankRange(marks, bodyAt + from, bodyAt + to);
}

// What a here-document writes: a "note", "lines" for a file read line by line, "settings" for any other file,
// or null for one left whole (see markCatHeredoc). With several files, the one checked most decides.
function writtenKind(targets, folder, body) {
  let kind = "note";
  for (const target of targets) {
    const landing = landingPath(folder, target);
    if (landing === null || runsHere(landing) || isSecretFile(target) || isSecretFile(landing)) return null;
    const note = isNote(landing) && !inWorkflows(landing);
    if (note && noteRunsSecretFile(body)) return null;
    if (note) continue;
    const lines = linesReadOneByOne(landing) && !inWorkflows(landing);
    if (!lines) kind = "settings";
    else if (kind === "note") kind = "lines";
  }
  return kind;
}

// A name with a wildcard in a written file's text, up to a blank, a quote or a bracket. It's only looked for
// where a name starts, so a long name with no wildcard, like an image's letters, is read once.
const WRITTEN_PATTERN = /(?<![^\s"'`,;|&<>(){}[\]])[^\s"'`,;|&<>(){}[\]*?]*[*?][^\s"'`,;|&<>(){}[\]]*/g;

// Marks the wildcards in the text of a file `cat` writes (`"include": ["**/*.ts"]`), for the first reading
// only. Nothing expands them there. Every other word stays, so `run: cat .env` still stops the write.
function markWrittenPatterns(marks, body, bodyAt) {
  for (const { 0: pattern, index } of body.matchAll(WRITTEN_PATTERN)) {
    const start = bodyAt + index;
    marks.fill(FIRST_READING, start, start + pattern.length);
  }
}

// Pages and drawings, where a `<` starts a tag.
const MARKUP_ENDING = /\.(?:html?|svg|vue|xml)$/i;

// Marks each `<` in a written file's text (`Promise<Credentials>`, `a.key < b.key`), which redirects nothing
// there. A line's other words stay, so one that starts `cat < .env` still stops the write.
function blankAngles(marks, body, bodyAt) {
  for (let at = body.indexOf("<"); at >= 0; at = body.indexOf("<", at + 1)) {
    blankRange(marks, bodyAt + at, bodyAt + at + 1);
  }
}

// Marks a `cat > file <<'EOF'` write that ends the command. Its `cat` line and end word are taken out, so its
// lines are read as commands of their own: a line that reads a secret file (`open('.env')`) still stops it.
// For a note, every line is taken out. A write to a file that runs later, to a secret file, through a link
// that points nowhere, or with a part a tool runs that names a secret file is left whole. Any other file, such
// as JSON or YAML, only has its wildcards taken out (see markWrittenPatterns).
function markCatHeredoc(text, marks, budget, cwd) {
  const grouped = /^[ \t]*\(/.test(text);
  const opened = grouped ? text.replace(/\(/, " ") : text;
  const { commands, unclosed } = parsed(text, "bash", budget);
  if (unclosed) return;
  const writes = commands.filter((command) => command.heredocs.length > 0);
  if (writes.length !== 1 || writes[0].heredocs.length !== 1) return;
  const names = writes[0].words;
  const nameStart = names[0]?.value === "nohup" ? names[0].start : names[0]?.start;
  if (nameStart === undefined || !plainBefore(opened, nameStart)) return;
  const lineEnd = text.indexOf("\n", nameStart);
  if (lineEnd < 0) return;
  const line = text.slice(nameStart, lineEnd);
  if (!CAT_TO_FILE_LINE.test(line) || !line.includes(">")) return;
  const markers = [...line.matchAll(HEREDOC_MARKER)];
  if (markers.length !== 1) return;
  const [, dash, single, double, escaped, bare] = markers[0];
  const word = single || double || bare;
  const quoted = Boolean(single || double || escaped);
  const end = heredocEnd(text, lineEnd + 1, word, dash === "-");
  const targets = [...line.matchAll(OUTPUT_TARGET)].map((match) => match[1]);
  if (!end || !plainAfter(text.slice(end.lineEnd), grouped, targets)) return;
  const folder = folderAfterCd(cwd, opened.slice(0, nameStart));
  if (folder === null) return;
  const body = text.slice(lineEnd + 1, end.bodyEnd);
  if (PIP_INCLUDE_LINE.test(body)) return;
  if (targets.length > 0 && targets.every(isComposeFile)) {
    markComposeWrite({ marks, targets, folder, body, bodyAt: lineEnd + 1, runsShell: !quoted });
    return;
  }
  const kind = writtenKind(targets, folder, body);
  if (kind === null) return;
  // A bare marker's body runs `$(…)` and backticks as it's written, so a body with one is still checked.
  if (kind === "settings") {
    if (quoted || !/\$\(|`/.test(body)) markWrittenPatterns(marks, body, lineEnd + 1);
    if (quoted && targets.every((target) => MARKUP_ENDING.test(target))) blankAngles(marks, body, lineEnd + 1);
    return;
  }
  blankRange(marks, nameStart, lineEnd);
  blankRange(marks, end.bodyEnd, end.lineEnd);
  if (kind === "note" && (quoted || !/[$`]/.test(body))) {
    blankRange(marks, lineEnd + 1, end.bodyEnd);
    return;
  }
  if (quoted) blankAngles(marks, body, lineEnd + 1);
  let at = lineEnd + 1;
  for (const bodyLine of body.split("\n")) {
    blankRange(marks, at, at + YAML_PREFIX.exec(bodyLine)[0].length);
    at += bodyLine.length + 1;
  }
}

// ---------- Comments ----------

// A `#` where a comment could start: after a blank, `;`, `&` or `|`, or at a line's start.
const COMMENT_START = /(?:^|[\s;&|])#/m;
const BASH_WORD_END = /[ \t\n;&|()<>]/;

// Marks every Bash comment outside a group, as the parser found them.
function markComments(text, marks, budget) {
  for (const [start, end] of parsed(text, "bash", budget).comments) {
    // Bash starts a comment only after its own blanks or an operator; Guard's parser also takes a `\v` there.
    if (start > 0 && !BASH_WORD_END.test(text[start - 1])) continue;
    blankRange(marks, start, end);
  }
}

// ---------- Text echo prints, gh posts and git keeps ----------

// `echo` (PowerShell's Write-Output and its alias too) prints its words. `gh pr create` and the like send
// their --title and --body text to GitHub. git keeps a tag's, merge's, stash's or note's `-m` text. None of
// them runs it.
const PRINTS_WORDS = /^(?:echo|Write-Output)$/i;
const GH_POSTS = /^(?:pr|issue)$/;
const GH_POST_ACTION = /^(?:create|comment|edit)$/;
// A quick look for such a call with quoted text, before any shell reads the command.
const PRINTING_CALL = /(?:^|[;&|][ \t]*)(?:echo|Write-Output|gh|git)[ \t][^\r\n]*['"]/i;
const WHOLE_QUOTE = /^(?:"[^"$`\\]*"|'[^'$`\\]*')$/;
// A short option may follow gh's switches that take no value: `-db` is `--draft --body`.
const GH_TEXT_OPTION = /^(?:--title|--body|-[dwfe]*[tb])$/;
// gh's options that post a file's text: such a call reads a file, so it's left as it is.
const GH_FILE_OPTION = /^(?:--body-file|-F)/;

// git's commands that keep a message, and the options that give it.
const GIT_KEEPS_MESSAGE = /^(?:tag|merge|stash|notes)$/;
const GIT_MESSAGE_OPTION = /^(?:-m|--message)$/;
// git's options before its command that take the next word as their value: `git -C src tag`.
const GIT_VALUE_OPTION = /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/;

// The words of one command whose quoted text is printed or posted, or null when it isn't such a command.
// `withMessages` adds git's kept messages, for Bash alone.
function printedWords(words, withMessages) {
  const name = words[0];
  if (!name || name.partQuoted) return null;
  if (PRINTS_WORDS.test(name.value)) return words.slice(1);
  if (name.value === "git") return withMessages ? gitMessageWords(words) : null;
  if (!isGhPost(words) || words.some((word) => GH_FILE_OPTION.test(word.value))) return null;
  return ghTextWords(words);
}

// Whether a command is `gh pr create` or another that posts text to GitHub.
function isGhPost(words) {
  if (words.length <= 3 || words[0].value !== "gh" || words[0].partQuoted) return false;
  return GH_POSTS.test(words[1].value) && GH_POST_ACTION.test(words[2].value);
}

function ghTextWords(words) {
  const texts = [];
  for (let index = 3; index + 1 < words.length; index += 1) {
    if (GH_TEXT_OPTION.test(words[index].value)) texts.push(words[index + 1]);
  }
  return texts;
}

// The `-m` words of `git tag`, `merge`, `stash` or `notes`, or null when it isn't one of them.
function gitMessageWords(words) {
  let index = 1;
  while (index < words.length && words[index].value.startsWith("-")) {
    index += GIT_VALUE_OPTION.test(words[index].value) ? 2 : 1;
  }
  if (index >= words.length || !GIT_KEEPS_MESSAGE.test(words[index].value)) return null;
  const messages = [];
  for (index += 1; index + 1 < words.length; index += 1) {
    if (words[index].value === "--") break;
    if (GIT_MESSAGE_OPTION.test(words[index].value)) messages.push(words[index + 1]);
  }
  return messages;
}

// A word that starts as a quote. In Bash a quote's text is marked up to the first `$(…)` or backtick
// that runs (see markQuotedText), and letters outside the quotes stay.
const QUOTE_START = /^['"]/;

// One shell's marks for printed text, or null when the command can't be read that way. Only a command that
// ends with the printing command is taken, so nothing after it runs what it prints, and nothing is piped
// from it. With `bashOnly` (Claude Code's Bash), gh's and git's text may run over several lines and hold
// escapes or a `$(cat <<'EOF'` … `EOF` ⏎ `)`, as git commit messages may. With `powershellOnly`, gh's text may
// be a here-string. Otherwise it's one line.
function printedMarks(text, dialect, budget, { bashOnly, powershellOnly }) {
  const { commands, unclosed } = parsed(text, dialect, budget);
  if (unclosed) return null;
  const marks = new Uint8Array(text.length);
  const last = commands[commands.length - 1];
  const words = last ? printedWords(last.words, bashOnly) : null;
  if (!words || last.piped || !plainBefore(text, last.words[0].start)) return marks;
  const end = last.words[last.words.length - 1].end;
  if (text.slice(end).trim() !== "") return marks;
  // echo keeps its one-line reading everywhere.
  const posts = !PRINTS_WORDS.test(last.words[0].value);
  const fullQuotes = bashOnly && posts;
  const hereStrings = powershellOnly && posts;
  if (!fullQuotes && !hereStrings && /[\r\n]/.test(text)) return marks;
  for (const word of words) {
    const written = text.slice(word.start, word.end);
    if (fullQuotes && QUOTE_START.test(written)) {
      markQuotedText(text, word.start, word.end, dialect, marks, true);
      continue;
    }
    if (hereStrings && written.startsWith("@")) markQuotedText(text, word.start, word.end, dialect, marks, false);
    if (/[\r\n]/.test(written)) continue;
    // Only a word that is one whole quote, with no `$`, backtick or backslash, which may expand or escape.
    // A word with more, like `>(cat '.env')` or `(gc '.env')`, runs a command around its quote.
    if (!WHOLE_QUOTE.test(written)) continue;
    markQuotedText(text, word.start, word.end, dialect, marks, false);
  }
  return marks;
}

function markPrinted(text, marks, dialects, budget) {
  const bashOnly = dialects.length === 1 && dialects[0] === "bash";
  const powershellOnly = dialects.length === 1 && dialects[0] === "powershell";
  if (!bashOnly && !powershellOnly && /[\r\n]/.test(text)) return;
  let shared = null;
  for (const dialect of dialects) {
    const each = printedMarks(text, dialect, budget, { bashOnly, powershellOnly });
    if (each === null) return;
    if (shared) for (let i = 0; i < shared.length; i += 1) shared[i] &= each[i];
    else shared = each;
  }
  if (shared) for (let i = 0; i < shared.length; i += 1) marks[i] |= shared[i];
}

// ---------- A message in a here-document ----------

// `git commit -F -` and `gh pr create --body-file -` take their message from their input. A here-document with
// a quoted marker gives it to them as it's written.
const QUOTED_MARKER = /<<-?[ \t]*['"\\]/;
const GIT_FILE_OPTION = /^(?:-F|--file)$/;
const GIT_FILE_IS_INPUT = /^(?:-F-|--file=-)$/;
const GH_BODY_OPTION = /^(?:-F|--body-file)$/;
const GH_BODY_IS_INPUT = /^(?:-F-|--body-file=-)$/;

function readsMessageFromInput({ words }) {
  if (gitCommandWords(words)[0]?.value === "commit") return givenInput(words, GIT_FILE_OPTION, GIT_FILE_IS_INPUT);
  return isGhPost(words) && givenInput(words, GH_BODY_OPTION, GH_BODY_IS_INPUT);
}

function givenInput(words, option, glued) {
  return words.some(({ value }, at) => glued.test(value) || (option.test(value) && words[at + 1]?.value === "-"));
}

// Marks a message given as a here-document, and gh's title beside it. Every other command on the line must be
// one that runs nothing it's given, so none of them is a shell, or makes `git` or `gh` mean something else.
function markMessageHeredoc(text, marks, budget) {
  const { commands, unclosed } = parsed(text, "bash", budget);
  if (unclosed) return;
  const [message, ...others] = commands.filter((command) => command.heredocs.length > 0);
  if (!message || others.length || !readsMessageFromInput(message)) return;
  // The here-document is all the command is given: no second one, and no file.
  if (message.stdinFrom.length !== 1 || message.inputs.length || message.literalPlaces.length !== 1) return;
  if (!commands.every((command) => command === message || isPlainCommand(command))) return;
  const quoted = new Uint8Array(text.length);
  quoted.fill(1, ...message.literalPlaces[0]);
  if (isGhPost(message.words)) {
    for (const word of ghTextWords(message.words)) markQuotedText(text, word.start, word.end, "bash", quoted, false);
  }
  if (mayRunOutside(text, quoted)) return;
  for (let at = 0; at < text.length; at += 1) if (quoted[at]) marks[at] |= EVERY_READING;
}

// ---------- The way in ----------

// The command with the text it only writes turned to spaces (see the top of this file): `text` for every
// reading, and `firstText` for the first one, which also loses a written file's wildcards. `kind` is the
// shell that runs it: "bash" or "powershell" for Claude Code's tools, "any" for Cursor's terminal. `dialects`
// are the shells that could run it. The command is left whole where any part can't be read.
function withoutWrittenText(command, { kind, dialects, budget, cwd }) {
  const marks = new Uint8Array(command.length);
  try {
    if (kind === "bash" && COMMENT_START.test(command)) markComments(command, marks, budget);
    if (kind === "bash" && cwd && command.includes("<<")) markCatHeredoc(command, marks, budget, cwd);
    if (kind === "bash" && QUOTED_MARKER.test(command)) markMessageHeredoc(command, marks, budget);
    // Cursor's terminal may be cmd, which has no single quotes, so its reading is always one of them there.
    const printing = kind === "any" ? [...new Set([...dialects, "cmd"])] : dialects;
    if (PRINTING_CALL.test(command)) markPrinted(command, marks, printing, budget);
  } catch {
    return { text: command, firstText: command };
  }
  return {
    text: withMarksBlank(command, marks, EVERY_READING),
    firstText: withMarksBlank(command, marks, EVERY_READING | FIRST_READING),
  };
}

// The command with each letter whose mark is one of `taken` made a space. Line breaks stay.
function withMarksBlank(command, marks, taken) {
  if (!marks.some((mark) => mark & taken)) return command;
  let out = "";
  for (let i = 0; i < command.length; i += 1) {
    out += marks[i] & taken && !/[\r\n]/.test(command[i]) ? " " : command[i];
  }
  return out;
}

module.exports = {
  withoutWrittenText,
  secretInComposeWrite,
};
