"use strict";
/* global require, module, process, Buffer */

const path = require("path");
const vm = require("vm");
const { commandName, commandStart, shellRedirection } = require("../shell-reading/nested-commands.js");
const { findReads, namesFed, unseenFilesBeside } = require("./xargs-find-and-copies.js");
const { isSecretFile } = require("../secret-files.js");
const {
  folderEntries,
  isDirectoryTarget,
  readSmallFile,
  unseenLocation,
  resolvedPath,
  statsAt,
} = require("../path-forms/windows-paths.js");

// A listing piped into a reader: `ls -a | grep env$ | xargs cat`, `tree -fi | xargs cat`, PowerShell's
// `ls -R | gc`, and a listing saved to a file and read back. Guard lists the folder itself, runs the names
// through each filter it can read, and hands the names that are left to the reader. A step it can't read
// keeps every name, so the reader is stopped when the listing holds a secret file.

// ---------- Limits ----------

// The most names one listing reads from disk. A bigger listing gives no names.
const LISTING_MAX_NAMES = 10000;
// The most of a saved listing read back from disk.
const SAVED_LISTING_MAX_BYTES = 256 * 1024;
// Folders a walk skips: Git's own files and installed packages, which are big and hold no project secrets.
const WALK_SKIPPED = new Set([".git", "node_modules"]);

// ---------- Folders on another computer ----------

// The wildcards for the folders the pipe being read lists that Guard may not look at (see unseenLocation). No name
// in them is known, so no filter can tell what's left: the reader is given every one, whatever the steps between
// keep. Null outside a pipe. Set by namesThroughPipe.
let unseenPlaces = null;

// The names a listing of an unseen place gives: none inside a pipe, which notes the place, or its wildcard.
function unseenNames(wildcard) {
  if (!unseenPlaces) return [wildcard];
  unseenPlaces.add(wildcard);
  return [];
}

// The wildcard for all a listing of `folder` gives. One already a wildcard (`//host/share/*.md`) says it itself.
function allIn(folder) {
  const part = folder.slice(Math.max(folder.lastIndexOf("/"), folder.lastIndexOf("\\")) + 1);
  return /[*?]/.test(part) ? folder : pathIn(folder, "*");
}

// Whether a name a pipe hands on is the wildcard for a folder on another computer.
function isUnseenPlace(name, cwd) {
  return /[*?]/.test(name) && unseenLocation(name, cwd);
}

// ---------- Walking a folder ----------

// The files and folders under `folder`, as paths joined to it, or null past the deadline. Past the limit,
// only the secret-looking files right inside `folder` (see secretNamesInside). `maxDepth` stops the walk that many
// folders down, as PowerShell's -Depth does.
function walkedNames(folder, cwd, deadline, maxDepth = Infinity) {
  if (unseenLocation(folder, cwd)) return unseenNames(allIn(folder));
  return listedOnce(["walk", folder, cwd, maxDepth], () => walkedNamesNow(folder, cwd, deadline, maxDepth));
}

function walkedNamesNow(folder, cwd, deadline, maxDepth) {
  const names = [];
  const pending = [{ current: folder, depth: 0 }];
  while (pending.length) {
    const { current, depth } = pending.pop();
    for (const entry of folderEntries(current, cwd, { withFileTypes: true }) || []) {
      const joined = current === "." && folder !== "." ? entry.name : joinName(current, entry.name);
      names.push(joined);
      const goesDown = entry.isDirectory() && !WALK_SKIPPED.has(entry.name) && depth < maxDepth;
      if (goesDown) pending.push({ current: joined, depth: depth + 1 });
    }
    if (names.length > LISTING_MAX_NAMES) return secretNamesInside(folder, cwd);
    if (Date.now() >= deadline) return null;
  }
  return names;
}

// The files right inside `folder` whose names look secret (`.env`, `id_rsa`, `credentials`), as paths joined
// to it. A big project (a `.venv`, a build folder) still hands its top secrets to the reader this way,
// without a deeper walk.
function secretNamesInside(folder, cwd) {
  const entries = folderEntries(folder, cwd, { withFileTypes: true });
  if (!entries) return null;
  const secrets = entries.filter((entry) => !entry.isDirectory() && looksSecret(entry.name));
  return secrets.map((entry) => joinName(folder, entry.name));
}

function looksSecret(name) {
  return ENV_FILE.test(name) || isSecretFile(name);
}

// ---------- Listing a folder once ----------

// The listings one command line has made, so a line that lists the same big folder in many pipes reads it
// once. Set by namesThroughPipe for the line it reads.
const LISTINGS_BY_LINE = new WeakMap();
let lineListings = null;

function listedOnce(parts, list) {
  if (!lineListings) return list();
  const key = JSON.stringify(parts);
  if (!lineListings.has(key)) lineListings.set(key, list());
  const listed = lineListings.get(key);
  return listed && listed.slice();
}

function joinName(folder, name) {
  return folder.endsWith("/") || folder.endsWith("\\") ? folder + name : `${folder}/${name}`;
}

// A name in `folder` as a command run where `folder` is named from would write it.
function pathIn(folder, name) {
  return folder === "." ? name : joinName(folder, name);
}

// The names right inside `folder`, or null when it can't be read. Dot names only with `all`. Past the
// walk's limit, only the names that look secret, as a walk gives (see walkedNames).
function folderNames(folder, cwd, all) {
  if (unseenLocation(folder, cwd)) return unseenNames(allIn(folder));
  const names = listedOnce(["folder", folder, cwd], () => folderNamesNow(folder, cwd));
  if (!names) return null;
  return all ? names : names.filter((name) => !name.startsWith("."));
}

function folderNamesNow(folder, cwd) {
  const names = folderEntries(folder, cwd);
  if (!names) return null;
  return names.length > LISTING_MAX_NAMES ? names.filter(looksSecret) : names;
}

// ---------- Saved listings ----------

// Devices named by path. Windows has no `/dev`, so `/dev/null` there resolves to `C:\dev\null`,
// a missing file, and only the name says it's a device.
// Other `/dev/...` names (`/dev/shm/list`) keep the stat.
const DEVICE_PATHS = ["null", "stdin", "stdout", "stderr", "tty", "zero", "urandom", "random"].map(
  (name) => `/dev/${name}`,
);
const FD_DEVICE = /^\/dev\/fd\/\d+$/;
// Windows device names, bare and in any case, in any folder. PowerShell and cmd open the device.
// Git Bash and every shell off Windows write a plain file named `nul`,
// and Windows 11 does for `nul.txt`, so those keep the stat.
const WINDOWS_DEVICE = /^(?:nul|con|prn|aux|com[1-9]|lpt[1-9])$/i;

// Whether `file` names a device in this dialect: writing to it saves nothing, and reading it lists nothing.
function isNamedDevice(file, dialect) {
  // PowerShell's `> $null` throws the output away.
  if (dialect === "powershell" && /^\$null$/i.test(file)) return true;
  const slashed = file.replace(/\\/g, "/");
  if (DEVICE_PATHS.includes(slashed) || FD_DEVICE.test(slashed)) return true;
  if (process.platform !== "win32" || dialect === "bash") return false;
  const base = slashed.slice(slashed.lastIndexOf("/") + 1);
  return WINDOWS_DEVICE.test(base);
}

// Whether a listing written to `file` stays there to read back: not `/dev/null` or another device.
function isPlainFileOrMissing(file, cwd, dialect) {
  if (isNamedDevice(file, dialect)) return false;
  const stats = statsAt(file, cwd);
  return !stats || stats.isFile();
}

// The names a saved listing holds: what an earlier command in the line wrote there, or else its lines on
// disk. Null when it's missing or too big. A list on another computer isn't opened, so it could name any file
// there. An earlier command's names are listed only once read back.
function savedNames(file, saved, cwd, dialect) {
  if (isNamedDevice(file, dialect)) return null;
  const absolute = resolvedPath(file, cwd);
  if (saved && saved.has(absolute)) return saved.get(absolute)();
  if (unseenLocation(file, cwd)) return unseenNames(unseenFilesBeside(file));
  const text = readSmallFile(file, cwd, SAVED_LISTING_MAX_BYTES);
  if (text === null) return null;
  const lines = text.split(/\r?\n/);
  return lines.map((line) => line.trim()).filter(Boolean);
}

// ---------- Words ----------

// A command's name in lower case and its words after it, redirections taken off.
function commandParts(command, dialect) {
  const { words } = command;
  const nameAt = commandStart(words, dialect);
  if (nameAt >= words.length) return null;
  const args = [];
  for (let at = nameAt + 1; at < words.length; at += 1) {
    const redirection = shellRedirection(words[at]);
    if (redirection === "word") at += 1;
    else if (!redirection) args.push(words[at].value);
  }
  return { name: commandName(words[nameAt].value).toLowerCase(), args };
}

// The file an output redirection writes (`> list.txt`, `>>list.txt`), or null.
function outputFile(command) {
  const { words } = command;
  for (let at = 0; at < words.length; at += 1) {
    const redirection = shellRedirection(words[at]);
    if (!redirection) continue;
    const glued = /^1?>>?([^&>][\s\S]*)$/.exec(words[at].value);
    if (redirection === "at" && glued) return glued[1];
    if (redirection === "word" && /^1?>>?$/.test(words[at].value)) return words[at + 1]?.value ?? null;
  }
  return null;
}

// ---------- Bash listings ----------

// What `ls` or `dir` prints, as names. With `-R`, the names in each folder under it bare, as `ls -R` prints
// them, so a reader opens each one in the current folder (see lsRecursiveNames).
function lsNames(args, cwd, deadline) {
  const options = args.filter((value) => /^-./.test(value));
  const folders = args.filter((value) => !/^-./.test(value));
  if (options.some((option) => !/^-[A-Za-z1]+$|^--(?:all|almost-all|recursive)$/.test(option))) return null;
  const all = options.some((option) => /^-[A-Za-z1]*[aA]|^--(?:all|almost-all)$/.test(option));
  const recursive = options.some((option) => /^-[A-Za-z1]*R|^--recursive$/.test(option));
  const listed = folders.length ? folders : ["."];
  const names = [];
  for (const folder of listed) {
    const found = recursive ? lsRecursiveNames(folder, cwd, deadline, all) : folderNames(folder, cwd, all);
    if (!found) return null;
    names.push(...found);
  }
  // `ls -a` prints `.` and `..` first, which counts for `head` (see namesAtEnd). Neither is a file.
  const dotsToo = options.some((option) => /^-[A-Za-z1]*a|^--all$/.test(option));
  if (dotsToo && !recursive && !options.some((option) => /A/.test(option))) names.unshift(".", "..");
  return names;
}

// The names `ls -R` prints under `folder`: each one bare, below a heading for its folder. Dot names, and
// what's inside a dot folder, only with `all`. A reader opens each bare name from the current folder, so
// a subfolder's `.env` opens nothing unless there's one here too, and only the names found here are kept.
function lsRecursiveNames(folder, cwd, deadline, all) {
  const walked = walkedNames(folder, cwd, deadline);
  if (!walked) return null;
  const start = folder.replace(/(?<![\\/])[\\/]+$/, "");
  const here = new Set(folderNames(".", cwd, true) || []);
  const names = new Set();
  for (const joined of walked) {
    const inside = joined.startsWith(`${start}/`) ? joined.slice(start.length + 1) : joined;
    const parts = inside.split(/[\\/]/);
    const name = parts[parts.length - 1];
    if (!all && parts.some((part) => part.startsWith("."))) continue;
    if (here.has(name)) names.add(name);
  }
  return [...names];
}

// What `find` prints: every path under each start, the start itself first, kept to the names its `-name`
// or `-iname` tests keep (see findReads), and as deep as its `-maxdepth` goes. Other tests aren't read,
// so they keep every name.
function findNames(command, dialect, cwd, deadline) {
  const nameAt = commandStart(command.words, dialect);
  const maxDepth = findMaxDepth(command.words.slice(nameAt + 1).map((word) => word.value));
  const names = [];
  for (const target of findReads(command.words, nameAt, command.words.length)) {
    if (maxDepth < 0) continue;
    const found = walkedNames(target.path, cwd, deadline, maxDepth);
    if (!found) return null;
    const globs = target.filters.include.map((glob) => nameGlob(glob, false));
    const kept = globs.length ? found.filter((name) => globs.some((glob) => glob.test(path.basename(name)))) : found;
    names.push(...kept.map((name) => (target.path === "." && !name.startsWith(".") ? `./${name}` : name)));
  }
  return names;
}

// How many folders down a find's walk goes past the names right inside its start: `-maxdepth 1` lists only
// those, so 0, and `-maxdepth 0` none, so -1. Infinity without one, or with a count not read here.
function findMaxDepth(args) {
  const at = args.indexOf("-maxdepth");
  if (at < 0 || !/^\d+$/.test(args[at + 1] ?? "")) return Infinity;
  return Number(args[at + 1]) - 1;
}

// What `tree -f -i` prints: one full path a line. Other forms draw a tree, whose lines aren't names.
function treeNames(args, cwd, deadline) {
  const options = args.filter((value) => /^-/.test(value));
  const folders = args.filter((value) => !/^-/.test(value));
  if (options.some((option) => !/^-[a-zA-Z]+$|^--noreport$/.test(option))) return null;
  const letters = options.filter((option) => option !== "--noreport").join("");
  if (!letters.includes("f") || !letters.includes("i")) return null;
  // `-P`, `-I` and `-L` take a value; `-d` lists folders only.
  if (/[PILdo]/.test(letters)) return null;
  const names = [];
  for (const folder of folders.length ? folders : ["."]) {
    const found = walkedNames(folder, cwd, deadline);
    if (!found) return null;
    names.push(...found.map((name) => (folder === "." && !name.startsWith(".") ? `./${name}` : name)));
  }
  return names;
}

// ---------- PowerShell listings ----------

// Get-ChildItem's parameters a listing here may have, and those that take a value.
const CHILD_ITEM_SWITCHES = ["recurse", "force", "file", "name", "hidden"];
const CHILD_ITEM_VALUED = ["path", "literalpath", "filter", "include", "exclude", "depth", "attributes"];
// Its other parameters, which aren't read. They're listed so a short form like `-fo` is ambiguous here as it
// is in PowerShell.
const CHILD_ITEM_UNREAD = ["directory", "readonly", "system", "followsymlink"];
// PowerShell's common parameters (about_CommonParameters). Each changes how errors, output or progress are
// reported, never which items a listing gives.
const COMMON_SWITCHES = ["debug", "verbose"];
const COMMON_VALUED = [
  "erroraction",
  "errorvariable",
  "informationaction",
  "informationvariable",
  "outbuffer",
  "outvariable",
  "pipelinevariable",
  "progressaction",
  "warningaction",
  "warningvariable",
];
// Their documented aliases.
const COMMON_ALIASES = {
  db: "debug",
  vb: "verbose",
  ea: "erroraction",
  ev: "errorvariable",
  infa: "informationaction",
  iv: "informationvariable",
  ob: "outbuffer",
  ov: "outvariable",
  pv: "pipelinevariable",
  proga: "progressaction",
  wa: "warningaction",
  wv: "warningvariable",
};
const PARAMETER_NAMES = [
  ...CHILD_ITEM_SWITCHES,
  ...CHILD_ITEM_VALUED,
  ...CHILD_ITEM_UNREAD,
  ...COMMON_SWITCHES,
  ...COMMON_VALUED,
];
const VALUED = [...CHILD_ITEM_VALUED, ...COMMON_VALUED];
// Short forms that match more than one name here but are read as one. PowerShell takes `-r` as -Recurse.
// Windows PowerShell 5.1 has no -FollowSymlink, so it takes `-fo` as -Force; PowerShell 7 stops with an
// error and reads nothing, so a stop is safe in both.
const SHORT_FORMS = { r: "recurse", fo: "force" };
// The file system's own aliases for Get-ChildItem's attribute switches. `-af` (-File) isn't read here yet.
const CHILD_ITEM_ALIASES = { ah: "hidden", ad: "directory", ar: "readonly", as: "system" };

// The parameter a Get-ChildItem word names (see powershellParameter).
function childItemParameter(value) {
  return powershellParameter(value, PARAMETER_NAMES, { ...COMMON_ALIASES, ...CHILD_ITEM_ALIASES }, SHORT_FORMS);
}

// The parameter a PowerShell word names out of `names`, from an alias, its full name, or a start only one
// name has (`-des` for `-Descending`), with the value glued on after a colon (`-ea:0`), or null.
function powershellParameter(value, names, aliases = {}, shortForms = {}) {
  const typed = /^-([A-Za-z]+)(?::([\s\S]*))?$/.exec(value);
  if (!typed) return null;
  const prefix = typed[1].toLowerCase();
  const glued = typed[2];
  const alias = aliases[prefix];
  if (alias) return { name: alias, glued };
  const exact = names.find((name) => name === prefix);
  if (exact) return { name: exact, glued };
  const matches = names.filter((name) => name.startsWith(prefix));
  if (matches.length === 1) return { name: matches[0], glued };
  const short = shortForms[prefix];
  return short ? { name: short, glued } : null;
}

// What an `-Attributes` value is read as: files only (`!Directory`), hidden items (`Hidden`), or both
// joined with `,` or `+`. Either way the names are kept whole. Null for any other value, which isn't read.
function attributesRead(value) {
  const terms = value.split(/[,+]/);
  const read = terms.map((term) => {
    if (/^!D(?:irectory)?$/i.test(term)) return "files";
    if (/^H(?:idden)?$/i.test(term)) return "hidden";
    return null;
  });
  if (read.includes(null)) return null;
  return read.includes("hidden") ? "hidden" : "files";
}

// What Get-ChildItem (`ls`, `dir`, `gci`) passes down a pipe, as paths. Null when it has a parameter not
// read here.
function childItemNames(args, cwd, deadline) {
  const given = childItemGiven(args);
  if (!given) return null;
  return childItemWalk(given, cwd, deadline);
}

// The parameters a Get-ChildItem was given, or null for one not read here.
function childItemGiven(args) {
  const given = { recurse: false, depth: Infinity, hidden: false, paths: [], include: [], exclude: [] };
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    if (!value.startsWith("-")) {
      given.paths.push(value);
      continue;
    }
    const parameter = childItemParameter(value);
    if (!parameter || CHILD_ITEM_UNREAD.includes(parameter.name)) return null;
    const { name } = parameter;
    if (name === "recurse") given.recurse = true;
    if (name === "force" || name === "hidden") given.hidden = true;
    if (!VALUED.includes(name)) continue;
    let next = parameter.glued;
    if (next === undefined) next = args[(at += 1)];
    if (next === undefined) return null;
    if (!childItemValueRead(given, name, next)) return null;
  }
  return given;
}

// Notes one valued parameter on `given`. False for a value not read here.
function childItemValueRead(given, name, value) {
  if (name === "attributes") {
    const read = attributesRead(value);
    if (read === "hidden") given.hidden = true;
    return read !== null;
  }
  if (name === "depth") {
    if (!/^\d+$/.test(value)) return false;
    // -Depth recurses as far as it says.
    given.recurse = true;
    given.depth = Number(value);
  }
  // A literal path is read only when it's a folder (see childItemWalk).
  if (name === "literalpath") given.paths.push({ literal: value });
  if (name === "path") given.paths.push(value);
  if (name === "filter" || name === "include") given.include.push(value);
  if (name === "exclude") given.exclude.push(value);
  return true;
}

// A path that isn't a folder is taken as a name filter on the folders given, or on the current folder when there are
// none. One on another computer may be a folder. Guard can't see what's there, so the current folder is listed too.
function childItemWalk(given, cwd, deadline) {
  const isFolder = (value) => isDirectoryTarget(value, cwd) || unseenLocation(value, cwd);
  const literal = given.paths.filter((value) => typeof value !== "string");
  if (literal.some((value) => !isFolder(value.literal))) return null;
  const paths = given.paths.map((value) => (typeof value === "string" ? value : value.literal));
  const folders = new Set(paths.filter((value) => isFolder(value)));
  const files = paths.filter((value) => !isFolder(value));
  const elsewhere = [...folders].some((folder) => unseenLocation(folder, cwd));
  if (!folders.size || (files.length && elsewhere)) folders.add(".");
  const names = [];
  for (const folder of folders) {
    const found = childItemFolder(folder, given, cwd, deadline);
    if (!found) return null;
    names.push(...found);
  }
  const kept = given.include.concat(files).map(nameGlob);
  const left = given.exclude.map(nameGlob);
  return names.filter((name) => {
    const base = path.basename(name);
    if (kept.length && !kept.some((glob) => glob.test(base))) return false;
    return !left.some((glob) => glob.test(base));
  });
}

// The paths Get-ChildItem lists in one folder. A recursive walk keeps hidden names, as before. One that
// doesn't recurse keeps dot names with -Force or -Hidden, and on Windows, where a dot name isn't hidden.
function childItemFolder(folder, given, cwd, deadline) {
  if (given.recurse) return walkedNames(folder, cwd, deadline, given.depth);
  const all = given.hidden || process.platform === "win32";
  const found = folderNames(folder, cwd, all);
  if (!found) return null;
  return found.map((name) => pathIn(folder, name));
}

// A wildcard (`*`, `?`) on a file's name, case folded as PowerShell matches unless `folded` is false.
function nameGlob(glob, folded = true) {
  const body = [...glob].map((char) => {
    if (char === "*") return ".*";
    if (char === "?") return ".";
    return char.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  });
  return new RegExp(`^${body.join("")}$`, folded ? "i" : "");
}

// ---------- Filters ----------

// grep's options that change how it matches, and those that only change how it prints.
const GREP_LONG = {
  "--invert-match": "v",
  "--ignore-case": "i",
  "--extended-regexp": "E",
  "--fixed-strings": "F",
  "--basic-regexp": "G",
  "--line-regexp": "x",
  "--word-regexp": "w",
};
// grep's options that change nothing a pipe of names keeps: `-a` reads binary as text, `-s` hides errors,
// `-I` skips binary files, `-U` keeps line ends, and `-H` and `-h` change only the file name grep puts in
// front of a match. With `-H` that's `(standard input):` before each name, which a reader may still open,
// so the names are kept as they are.
const GREP_PRINT_LETTERS = "aHhIU";
const GREP_PRINT_LONG = ["--text", "--with-filename", "--no-filename", "--no-messages", "--binary-files=text"];
const GREP_LETTERS = new RegExp(`^-[viEFGxwsP${GREP_PRINT_LETTERS}]+$`);

// The names a `grep`, `egrep`, `fgrep` or `rg` keeps, or null when it reads files of its own or has an option
// not read here.
function grepKept(name, args, names, budget) {
  const flags = new Set();
  if (name === "egrep" || name === "rg") flags.add("E");
  if (name === "fgrep") flags.add("F");
  const patterns = [];
  const operands = [];
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    // After `--` every word is a pattern or a file, even one that starts with `-`.
    if (value === "--") {
      operands.push(...args.slice(at + 1));
      break;
    }
    if (value === "-e" || value === "--regexp") {
      if (args[at + 1] === undefined) return null;
      patterns.push(args[(at += 1)]);
    } else if (value.startsWith("--regexp=")) patterns.push(value.slice("--regexp=".length));
    else if (GREP_LONG[value]) flags.add(GREP_LONG[value]);
    else if (/^--colou?r(?:=\w+)?$/.test(value) || GREP_PRINT_LONG.includes(value)) continue;
    else if (GREP_LETTERS.test(value)) [...value.slice(1)].forEach((letter) => flags.add(letter));
    else if (/^-e./.test(value)) patterns.push(value.slice(2));
    else if (value.startsWith("-")) return null;
    else operands.push(value);
  }
  if (!patterns.length) patterns.push(operands.shift());
  if (operands.length || patterns.includes(undefined)) return null;
  return namesMatching(names, patterns, flags, budget);
}

// ---------- Matching names ----------

// The most time all the filters in one pipe spend matching names. A pattern can backtrack for seconds on one
// long name, so the names are matched in a `vm` context whose timeout stops it mid-match.
const PIPE_FILTER_MAX_MS = 20;
// The most time all the pipes in one command line spend matching, so a line of many slow pipes still answers
// fast. Past it, a slow pattern that names `env` keeps the `.env` files, and any other gives no names.
const COMMAND_FILTER_MAX_MS = 500;
// When that runs out, a pattern that names `env` is run on the `.env` files alone, this long at most. If it
// can't finish there either, they're all kept.
const ENV_FILES_MAX_MS = 15;
// A `.env` file's name, as the last part of a path: `.env`, `.env.local`, `deploy/.env.production`.
const ENV_FILE = /(?:^|[\\/])\.env[^\\/]*$/i;
// A class that matches one character of a name (`.`, `[a-z.]`, `\S`, `\w`), and two or more of them in a
// row, each repeated by `*` or `+`.
const ANY_CLASS = String.raw`(?:\.|\[(?:\\.|[^\]\\])*\]|\\[sSwWdD])`;
const STACKED_RUNS = new RegExp(`(?:${ANY_CLASS}[*+]){2,}`, "g");

// A fresh time budget for one command line's filters.
function commandFilterBudget() {
  return { leftMs: COMMAND_FILTER_MAX_MS };
}

// A time budget for one pipe's filters, or for the `.env` files alone, taken out of the command line's.
function filterBudget(command = commandFilterBudget(), maxMs = PIPE_FILTER_MAX_MS) {
  return { leftMs: Math.min(maxMs, command.leftMs), command };
}

// The names some of `patterns` keep (or, with `-v`, none of them keep), or null when Guard can't tell.
function namesMatching(names, patterns, flags, budget = filterBudget()) {
  const sources = patterns.map((pattern) => grepSource(pattern, flags));
  const tests = sources.map((source) => (source === null ? null : patternTest(source, flags)));
  if (tests.includes(null)) return null;
  const invert = flags.has("v");
  const kept = keptWithin(names, tests, invert, budget);
  if (kept) return kept;
  if (invert) return null;
  const folded = foldedKept(names, sources, flags, budget.command);
  if (folded) return folded;
  if (!patterns.some((pattern) => /env/i.test(pattern))) return null;
  return envFilesKept(names, sources, flags, budget.command);
}

// The names the tests keep, or null when the budget runs out first, which is noted on it as `timedOut`.
// The time taken comes off the budget.
function keptWithin(names, tests, invert, budget) {
  const limit = Math.floor(budget.leftMs);
  if (limit < 1) {
    budget.timedOut = true;
    return null;
  }
  const context = vm.createContext({ names, tests, invert });
  const started = Date.now();
  try {
    const code = "names.filter((name) => tests.some((test) => test.test(name)) !== invert)";
    return vm.runInContext(code, context, { timeout: limit });
  } catch {
    budget.timedOut = true;
    return null;
  } finally {
    const spent = Date.now() - started;
    budget.leftMs -= spent;
    if (budget.command) budget.command.leftMs -= spent;
  }
}

// The names a pattern too slow to run keeps once each stack of repeated classes (`.*.*`, `[a-z.]*\S*`) is
// folded into one `.*`. That keeps every name the stack keeps, so a slow pattern naming `id_rsa` or
// `.npmrc` still hands it to the reader. Null when even that can't finish.
function foldedKept(names, sources, flags, command) {
  const folded = sources.map((source) => patternTest(source.replace(STACKED_RUNS, ".*"), flags));
  if (folded.includes(null)) return null;
  return keptWithin(names, folded, false, filterBudget(command, ENV_FILES_MAX_MS));
}

// The `.env` files a pattern too slow to run on every name keeps, so they still reach the reader. It's run
// on them alone with each stack of repeated classes (`.*.*`, `[a-z.]*\S*`) folded into one `.*`, which keeps
// every name the stack keeps. All of them are kept when even that can't finish.
function envFilesKept(names, sources, flags, command) {
  const envFiles = names.filter((name) => ENV_FILE.test(name));
  const folded = sources.map((source) => patternTest(source.replace(STACKED_RUNS, ".*"), flags));
  if (folded.includes(null)) return envFiles;
  return keptWithin(envFiles, folded, false, filterBudget(command, ENV_FILES_MAX_MS)) || envFiles;
}

// One grep pattern as JavaScript source, or null for a form not read here (`[[.a.]]`, a back-reference to a
// group the pattern doesn't have). A repeated group like `(a+)+` can backtrack for seconds, so it's read and
// left to the time budget.
function grepSource(pattern, flags) {
  // PowerShell's -match and Select-String read .NET patterns, which have no POSIX classes or GNU anchors.
  if (flags.has("N")) return backReferencesHeld(pattern) ? pattern : null;
  if (flags.has("F")) return pattern.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const perl = flags.has("P");
  let source = flags.has("E") || perl ? pattern : basicToExtended(pattern);
  if (source === null) return null;
  source = withPosixClasses(source);
  if (source === null) return null;
  if (!perl) source = withGnuAnchors(source);
  return backReferencesHeld(source) ? source : null;
}

// ---------- POSIX classes, GNU anchors and back-references ----------

// The POSIX classes, as the ASCII ranges they stand for in a bracket expression. A name outside ASCII
// isn't matched by them here, so such a name can be missed but never stopped by mistake.
const POSIX_CLASSES = {
  alpha: "a-zA-Z",
  digit: "0-9",
  alnum: "a-zA-Z0-9",
  upper: "A-Z",
  lower: "a-z",
  space: " \\t\\n\\v\\f\\r",
  blank: " \\t",
  punct: "!-\\/:-@\\[-`{-~",
  xdigit: "0-9A-Fa-f",
  cntrl: "\\x00-\\x1f\\x7f",
  print: "\\x20-\\x7e",
  graph: "\\x21-\\x7e",
};
// GNU grep's anchors, as JavaScript writes them: a word's start and end, and the text's start and end.
const GNU_ANCHORS = { "<": "\\b(?=\\w)", ">": "\\b(?<=\\w)", "`": "^", "'": "$" };

// Where a bracket expression that opens at `start` closes, past any `[:alpha:]` inside it, or -1.
function bracketClose(source, start) {
  let at = start + 1;
  if (source[at] === "^") at += 1;
  if (source[at] === "]") at += 1;
  while (at < source.length) {
    const inner = /^\[([:.=])/.exec(source.slice(at, at + 2));
    if (inner) {
      const end = source.indexOf(`${inner[1]}]`, at + 2);
      if (end < 0) return -1;
      at = end + 2;
      continue;
    }
    if (source[at] === "]") return at;
    at += 1;
  }
  return -1;
}

// Calls `onBracket(start, end)` for each bracket expression and `onEscape(at)` for each `\x` outside one.
function eachPart(source, onBracket, onEscape) {
  for (let at = 0; at < source.length; at += 1) {
    if (source[at] === "\\") {
      onEscape(at);
      at += 1;
    } else if (source[at] === "[") {
      const end = bracketClose(source, at);
      if (end < 0) return;
      onBracket(at, end);
      at = end;
    }
  }
}

// The source with each `[:name:]` inside a bracket written as its ASCII range. Null for an unknown class,
// or a collating element (`[.a.]`, `[=a=]`).
function withPosixClasses(source) {
  if (!source.includes("[:") && !source.includes("[.") && !source.includes("[=")) return source;
  let out = "";
  let from = 0;
  let unread = false;
  function onBracket(start, end) {
    const inside = source.slice(start, end + 1);
    const written = inside.replace(/\[([:.=])(\w*)\1\]/g, (whole, kind, name) => {
      if (kind !== ":" || !POSIX_CLASSES[name]) unread = true;
      return POSIX_CLASSES[name] || whole;
    });
    out += source.slice(from, start) + written;
    from = end + 1;
  }
  eachPart(source, onBracket, () => {});
  return unread ? null : out + source.slice(from);
}

// The source with GNU's `\<`, `\>`, `` \` `` and `\'` outside a bracket written as JavaScript anchors.
function withGnuAnchors(source) {
  if (!/\\[<>`']/.test(source)) return source;
  let out = "";
  let from = 0;
  function onEscape(at) {
    const anchor = GNU_ANCHORS[source[at + 1]];
    if (!anchor) return;
    out += source.slice(from, at) + anchor;
    from = at + 2;
  }
  eachPart(source, () => {}, onEscape);
  return out + source.slice(from);
}

// Whether each back-reference (`\1`) names a group the pattern has. JavaScript reads one past the groups as
// an octal escape, which isn't what grep means.
function backReferencesHeld(source) {
  let groups = 0;
  let highest = 0;
  function onEscape(at) {
    const digit = /[1-9]/.exec(source[at + 1] || "");
    if (digit) highest = Math.max(highest, Number(digit[0]));
  }
  eachPart(source, () => {}, onEscape);
  for (let at = 0; at < source.length; at += 1) {
    if (source[at] === "\\") at += 1;
    else if (source[at] === "[") at = Math.max(at, bracketClose(source, at));
    else if (source[at] === "(" && source[at + 1] !== "?") groups += 1;
  }
  return highest <= groups;
}

function patternTest(source, flags) {
  let full = source;
  if (flags.has("w")) full = `(?<![\\w])(?:${full})(?![\\w])`;
  if (flags.has("x")) full = `^(?:${full})$`;
  try {
    return new RegExp(full, flags.has("i") ? "i" : "");
  } catch {
    return null;
  }
}

// A basic regular expression (grep's and sed's default) as an extended one: `\(` `\|` `\+` are the
// operators there, and `(` `|` `+` plain characters. A `*` that starts it is a plain `*` too.
function basicToExtended(pattern) {
  let out = "";
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern[at];
    if (char === "\\") {
      const next = pattern[(at += 1)];
      if (next === undefined) return null;
      out += /[(){}|+?]/.test(next) ? next : `\\${next}`;
    } else if (char === "[") {
      const end = bracketClose(pattern, at);
      if (end < 0) return null;
      out += pattern.slice(at, end + 1).replace(/\\/g, "\\\\");
      at = end;
    } else if (/[(){}|+?]/.test(char)) out += `\\${char}`;
    else if (char === "*" && (out === "" || out === "^")) out += "\\*";
    else out += char;
  }
  return out;
}

// The names an `awk` program keeps: `/re/` and `$0 ~ /re/` (with or without `{print}`) filter, `$0 !~ /re/`
// leaves out, `{print $NF}` and `{print}` pass every name on. Null for any other program.
const AWK_PRINT = String.raw`(?:\{\s*print(?:\s+\$0)?\s*;?\s*\})?`;
const AWK_FILTER = new RegExp(String.raw`^(?:\$0\s*(!?)~\s*)?\/((?:[^/\\]|\\.)*)\/\s*` + AWK_PRINT + "$");

function awkKept(args, names, budget) {
  if (args.length !== 1) return null;
  const program = args[0].trim();
  if (/^\{\s*print(?:\s+\$(?:0|NF))?\s*(?:;\s*)?\}$/.test(program)) return names;
  const filter = AWK_FILTER.exec(program);
  if (!filter) return null;
  const flags = new Set(["E"]);
  if (filter[1]) flags.add("v");
  return namesMatching(names, [filter[2]], flags, budget);
}

// The names a `sed` keeps or changes: `-n '/re/p'` filters, `s|^|deploy/|` puts text in front of each.
// `-E` and `-r` make the pattern extended. The script may come after `-e`, and `--quiet` or `--silent` is
// `-n` written out. Null for any other option or script.
function sedKept(args, names, budget) {
  const given = sedGiven(args);
  if (!given) return null;
  const flags = given.extended ? new Set(["E"]) : new Set();
  const script = given.script.trim();
  if (given.quiet) {
    const filter = /^\/((?:[^/\\]|\\.)*)\/p$/.exec(script);
    return filter ? namesMatching(names, [filter[1]], flags, budget) : null;
  }
  const prefix = /^s(.)\^\1((?:(?!\1)[^\\&$`])*)\1g?$/.exec(script);
  return prefix ? names.map((name) => prefix[2] + name) : null;
}

// A sed's options and its one script, or null.
function sedGiven(args) {
  const given = { quiet: false, extended: false, script: null };
  const scripts = [];
  const operands = [];
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    if (/^-[nEr]+$/.test(value)) {
      if (value.includes("n")) given.quiet = true;
      if (/[Er]/.test(value)) given.extended = true;
    } else if (value === "--quiet" || value === "--silent") given.quiet = true;
    else if (value === "--regexp-extended") given.extended = true;
    else if (value === "-e" || value === "--expression") scripts.push(args[(at += 1)]);
    else if (value.startsWith("--expression=")) scripts.push(value.slice("--expression=".length));
    else if (value.startsWith("-")) return null;
    else operands.push(value);
  }
  if (!scripts.length) scripts.push(operands.shift());
  if (operands.length || scripts.length !== 1 || scripts[0] === undefined) return null;
  given.script = scripts[0];
  return given;
}

// ---------- Steps that keep lines whole ----------

// What `head` or `tail` keeps, as `{ count, bytes }`: lines from `-n 5`, `-n5`, `-5`, `--lines=5`, or
// 10, and bytes from `-c 100` or `--bytes=100` (head only). `-q` may share a word with `-n` or `-c`
// (`-qn 9`). Null for any other option or a file of its own.
function endCount(args, name) {
  const take = { count: 10, bytes: false };
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    const option = /^-q*([nc])(\d*)$|^--(lines|bytes)(?:=(\d+))?$/.exec(value);
    const bare = /^-(\d+)$/.exec(value);
    if (bare) take.count = Number(bare[1]);
    else if (option) {
      let count = option[2] || option[4];
      if (!count && option[4] === undefined) count = args[(at += 1)];
      if (!/^\d+$/.test(count ?? "")) return null;
      take.count = Number(count);
      take.bytes = option[1] === "c" || option[3] === "bytes";
    } else if (!/^(?:-q+|--quiet|--silent)$/.test(value)) return null;
  }
  // tail's `-c` counts from the end, a cut this file doesn't work out.
  if (take.bytes && name === "tail") return null;
  return take;
}

// How many names from the start of `sorted` a `head` keeps: `count` lines, or each name that ends inside
// `count` bytes. Its line break may fall outside, as `xargs` still reads the name whole.
function keptFromStart(sorted, { count, bytes }) {
  if (!bytes) return count;
  let used = 0;
  let kept = 0;
  for (const name of sorted) {
    const length = Buffer.byteLength(name);
    if (used + length > count) break;
    used += length + 1;
    kept += 1;
  }
  return kept;
}

// A name's place in a locale's order, which skips punctuation and case: `.env` sorts as `env`.
function localeKey(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function byteOrder(first, second) {
  if (first === second) return 0;
  return first < second ? -1 : 1;
}

// The names the first (or last) lines of a listing can be, or its first bytes (`take`, see endCount). A
// sorted listing (`ls`, `sort`) is sorted in byte order or a locale's, which Guard can't tell apart, so the
// names either order puts there are kept. A listing in an order Guard doesn't know gives names only when
// every name fits.
function namesAtEnd(listing, take, fromEnd) {
  const { names, order } = listing;
  if (keptFromStart(names, take) >= names.length) return names;
  if (!order) return null;
  const reversed = (order === "reversed") !== fromEnd;
  const kept = new Set();
  const cuts = new Set();
  const keys = new Map(names.map((name) => [name, localeKey(name)]));
  function localeOrder(first, second) {
    return byteOrder(keys.get(first), keys.get(second)) || byteOrder(first, second);
  }
  for (const compare of [byteOrder, localeOrder]) {
    let sorted = names.slice().sort(compare);
    if (order === "folders-first") sorted = foldersFirst(sorted, listing.folders);
    if (reversed) sorted.reverse();
    const count = keptFromStart(sorted, take);
    sorted.slice(0, count).forEach((name) => kept.add(name));
    const cut = take.bytes ? cutName(sorted, count, take.count) : "";
    if (cut) cuts.add(cut);
  }
  const whole = names.filter((name) => kept.has(name));
  return whole.concat([...cuts].filter((cut) => !kept.has(cut)));
}

// The names with the folders among them moved to the front, each part keeping its order.
function foldersFirst(sorted, folders) {
  const inFolders = sorted.filter((name) => folders.has(name));
  return inFolders.concat(sorted.filter((name) => !folders.has(name)));
}

// The start of the name a byte count cuts through, which a reader opens as a name of its own:
// `id_rsa.pub` cut after 6 bytes is `id_rsa`.
function cutName(sorted, count, bytes) {
  const before = sorted.slice(0, count).reduce((used, name) => used + Buffer.byteLength(name) + 1, 0);
  const next = sorted[count];
  if (next === undefined || bytes <= before) return "";
  return Buffer.from(next)
    .subarray(0, bytes - before)
    .toString();
}

// `uniq` keeps every name, as a listing's names are all different. `-c` puts a count in front, which a
// reader may still split off. Null for `-d` and any other option, which aren't read.
function uniqKeeps(args) {
  return args.every((value) => /^-[uic]+$|^--(?:unique|ignore-case|count)$/.test(value));
}

// What `cut -c`, `-b` or `-f` (with `-d` and `-s`) leaves of each name, or null for any other form.
function cutNames(args, names) {
  const given = { mode: null, list: null, delimiter: "\t", onlyDelimited: false };
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    const glued = /^-([cbfd])([\s\S]+)$/.exec(value);
    const alone = /^-([cbfd])$/.exec(value);
    if (value === "-s") given.onlyDelimited = true;
    else if (glued || alone) {
      const letter = (glued || alone)[1];
      const option = glued ? glued[2] : args[(at += 1)];
      if (option === undefined) return null;
      if (letter === "d") given.delimiter = option;
      else [given.mode, given.list] = [letter, option];
    } else return null;
  }
  const ranges = cutRanges(given.list);
  if (!ranges || given.delimiter.length !== 1) return null;
  const kept = (place) => ranges.some(([from, to]) => place >= from && place <= to);
  if (given.mode !== "f") return names.map((name) => cutCharacters(name, ranges));
  const cut = [];
  for (const name of names) {
    const fields = name.split(given.delimiter);
    if (fields.length === 1 && !given.onlyDelimited) cut.push(name);
    else if (fields.length > 1) cut.push(fields.filter((_, at) => kept(at + 1)).join(given.delimiter));
  }
  return cut.filter(Boolean);
}

// The characters of `name` in the ranges, in order.
function cutCharacters(name, ranges) {
  let cut = "";
  for (let place = 1; place <= name.length; place += 1) {
    if (ranges.some(([from, to]) => place >= from && place <= to)) cut += name[place - 1];
  }
  return cut;
}

// A cut list (`1`, `1-3`, `2-`, `-4`, `1,3`) as `[from, to]` pairs, or null.
function cutRanges(list) {
  if (!list) return null;
  const ranges = [];
  for (const part of list.split(",")) {
    const range = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!range || (!range[1] && !range[3])) return null;
    const from = range[1] ? Number(range[1]) : 1;
    let to = from;
    if (range[2]) to = range[3] ? Number(range[3]) : Infinity;
    if (from < 1 || to < from) return null;
    ranges.push([from, to]);
  }
  return ranges;
}

// ---------- Sorting ----------

// sort's options that keep a byte or locale order, and those that sort by something else. `-z` reads
// lines that end in a NUL, which a listing has none of, so the whole listing is one line and its order stays.
const SORT_KEEPS_ORDER = /^-[bdfirsu]+$/;
const SORT_OTHER_ORDER = /^-[bdfghiMmnRrsuVz]+$/;
const SORT_LONG = {
  "--ignore-case": "f",
  "--reverse": "r",
  "--unique": "u",
  "--version-sort": "V",
  "--zero-terminated": "z",
};

// The order a `sort` leaves: "sorted", "reversed", "other", or "unchanged" with `-z`. Null for an option not
// read here (`-o` writes a file, `-c` only checks) or a file of its own.
function sortOrder(args) {
  let order = "sorted";
  let zeroEnded = false;
  for (let at = 0; at < args.length; at += 1) {
    const value = SORT_LONG[args[at]] ? `-${SORT_LONG[args[at]]}` : args[at];
    if (/^-[kt]$/.test(value)) {
      if (args[(at += 1)] === undefined) return null;
      order = "other";
    } else if (/^-[kt]./.test(value)) order = "other";
    else if (!SORT_OTHER_ORDER.test(value)) return null;
    else if (value.includes("z")) zeroEnded = true;
    else if (!SORT_KEEPS_ORDER.test(value)) order = "other";
    if (order === "sorted" && value.includes("r")) order = "reversed";
  }
  return zeroEnded ? "unchanged" : order;
}

// Sort-Object's parameters, and the ones read here. The rest are listed so a short form like `-c` is
// ambiguous here as it is in PowerShell.
const SORT_OBJECT_READ = ["property", "descending", "unique", "casesensitive", "stable", "top", "bottom"];
const SORT_OBJECT_PARAMETERS = [...SORT_OBJECT_READ, "culture", "inputobject", ...COMMON_SWITCHES, ...COMMON_VALUED];

// What a PowerShell `Sort-Object` was given: its properties, -Descending, and the count -Top or -Bottom
// keeps. Null for a parameter not read here.
function sortObjectGiven(args) {
  const given = { properties: [], descending: false, top: null, bottom: null };
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    if (!value.startsWith("-")) {
      given.properties.push(value);
      continue;
    }
    const parameter = powershellParameter(value, SORT_OBJECT_PARAMETERS, COMMON_ALIASES);
    if (!parameter || !SORT_OBJECT_READ.includes(parameter.name)) return null;
    const { name, glued } = parameter;
    if (name === "descending") given.descending = true;
    if (!["property", "top", "bottom"].includes(name)) {
      if (glued !== undefined) return null;
      continue;
    }
    const next = glued ?? args[(at += 1)];
    // A -Property with nothing after it sorts by name, as before.
    if (next === undefined && name === "property") continue;
    if (name === "property") given.properties.push(next);
    else if (/^\d+$/.test(next ?? "")) given[name] = Number(next);
    else return null;
  }
  if (given.top !== null && given.bottom !== null) return null;
  return given;
}

// The order a `Sort-Object` leaves: by `Name` (or nothing named) sorted, reversed with -Descending; by any
// other property "other".
function sortObjectOrder(given) {
  if (given.properties.some((value) => !/^name$/i.test(value))) return "other";
  return given.descending ? "reversed" : "sorted";
}

// The names a `Sort-Object` passes on: every one, or those -Top or -Bottom keeps (see namesAtEnd).
function sortObjectKept(args, names) {
  const given = sortObjectGiven(args);
  if (!given) return null;
  const count = given.top ?? given.bottom;
  if (count === null) return names;
  const order = sortedOrder(sortObjectOrder(given));
  return namesAtEnd({ names, order }, { count, bytes: false }, given.bottom !== null);
}

// ---------- PowerShell filters ----------

// PowerShell's comparison operators a Where-Object filter is read with: wildcards, regular expressions,
// equality, a list of names, and -contains, which on one name is equality. Each is case folded unless it
// starts with `c`, and has a `-not` form.
const WHERE_OPERATOR = /^-([ic]?)(not)?([ic]?)(like|match|in|contains|eq|ne)$/i;

// .NET's string methods a script block may call on the name, each case sensitive as .NET's are unless a
// second argument asks it to ignore case (`'OrdinalIgnoreCase'`).
const NAME_METHODS = new Map([
  ["startswith", (base, text) => base.startsWith(text)],
  ["endswith", (base, text) => base.endsWith(text)],
  ["contains", (base, text) => base.includes(text)],
  ["equals", (base, text) => base === text],
]);
const NAME_METHOD_CALL = /^(!?)\$(?:_|PSItem)\.Name\.([A-Za-z]+)…$/i;
const STRING_COMPARISON = /^(?:Ordinal|CurrentCulture|InvariantCulture)(IgnoreCase)?$/i;

// PowerShell's `Where-Object Name -like '*env*'`, `? Name -eq .env`, `Where-Object -Property Name -In a,b`,
// `{ $_.Name -match 'env' }` and `{ $_.Name.StartsWith('.env') }` keep the paths whose name passes. Null for
// any other form.
function whereKept(args, names, budget, block) {
  const bases = names.map((name) => path.basename(name));
  const call = nameMethodCall(args, block.commands);
  const keptBases = call ? bases.filter(call) : comparisonKept(whereWords(args, block.words), bases, budget);
  if (!keptBases) return null;
  const kept = new Set(keptBases);
  return names.filter((name) => kept.has(path.basename(name)));
}

// The names a written-out comparison keeps: `Name`, an operator, and its value (or values, for -in).
function comparisonKept(words, bases, budget) {
  if (!words || words.length < 3 || !/^name$/i.test(words[0])) return null;
  const operator = WHERE_OPERATOR.exec(words[1]);
  if (!operator) return null;
  const [, caseBefore, not, caseAfter, written] = operator;
  const kind = written.toLowerCase();
  const values = words.slice(2);
  if (caseBefore && caseAfter) return null;
  if (kind !== "in" && values.length !== 1) return null;
  // A list ends at the next operator (`-and`), which isn't read.
  if (values.some((value) => value.startsWith("-"))) return null;
  if (not && (kind === "eq" || kind === "ne")) return null;
  const folded = (caseBefore || caseAfter).toLowerCase() !== "c";
  if (kind === "match") {
    const flags = new Set(["E", "N"]);
    if (folded) flags.add("i");
    if (not) flags.add("v");
    return namesMatching(bases, values, flags, budget);
  }
  const test = comparison(kind, values, folded);
  return bases.filter((base) => test(base) !== Boolean(not));
}

// A test on one name for -like, -eq, -ne, -in or -contains.
function comparison(kind, values, folded) {
  if (kind === "like") {
    const glob = nameGlob(values[0], folded);
    return (base) => glob.test(base);
  }
  const fold = (text) => (folded ? text.toLowerCase() : text);
  const wanted = new Set(values.map(fold));
  if (kind === "ne") return (base) => !wanted.has(fold(base));
  return (base) => wanted.has(fold(base));
}

// Whether a Where-Object's filter is a script block (`? {…}`, `-FilterScript {…}`).
function blockGiven(args) {
  if (args.length === 1 && args[0] === "…") return true;
  return /^-filterscript$/i.test(args[0] || "");
}

// The words a Where-Object compares: written out, or in a script block on `$_.Name`. A list in parentheses
// (`-in ('.env','.npmrc')`) comes as the block's words.
function whereWords(args, blockWords) {
  if (blockGiven(args)) {
    if (!blockWords || blockWords.length < 3) return null;
    if (!/^\$(?:_|PSItem)\.Name$/i.test(blockWords[0])) return null;
    return ["Name", ...blockWords.slice(1)];
  }
  const words = /^-property$/i.test(args[0] || "") ? args.slice(1) : args;
  if (words.length === 3 && words[2] === "…" && blockWords) return [...words.slice(0, 2), ...blockWords];
  return words;
}

// A test on one name for a script block that calls a string method on it, `{ $_.Name.EndsWith('.md') }`,
// or its opposite with `!` or `-not` in front. The parser keeps the method's argument as a command of its
// own, so the block is two commands. Null for any other block, or an argument that isn't plain text.
function nameMethodCall(args, blockCommands) {
  if (!blockGiven(args) || !blockCommands || blockCommands.length !== 2) return null;
  const call = blockCommands.find((words) => NAME_METHOD_CALL.test(words[words.length - 1]));
  if (!call) return null;
  const negated = call.length === 2 && /^(?:-not|!)$/i.test(call[0]);
  if (call.length !== 1 && !negated) return null;
  const [, bang, methodName] = NAME_METHOD_CALL.exec(call[call.length - 1]);
  const method = NAME_METHODS.get(methodName.toLowerCase());
  const argument = methodArgument(blockCommands.find((words) => words !== call));
  if (!method || !argument) return null;
  const fold = (text) => (argument.folded ? text.toLowerCase() : text);
  const text = fold(argument.text);
  const opposite = Boolean(bang) !== negated;
  return (base) => method(fold(base), text) !== opposite;
}

// A method's argument as `{ text, folded }`: plain text, with an optional comparison that may ignore case.
function methodArgument(words) {
  if (words.length > 2 || words[0].startsWith("$")) return null;
  if (words.length === 1) return { text: words[0], folded: false };
  const compared = STRING_COMPARISON.exec(words[1]);
  return compared ? { text: words[0], folded: Boolean(compared[1]) } : null;
}

// `Select-Object -ExpandProperty FullName` (or Select-String's `Path`) passes each path on as it is, and
// `-First 5` or `-Last 5` keeps that many of the listing (see namesAtEnd).
function selectKept(args, listing) {
  if (args.length !== 2) return null;
  if (/^-ExpandProperty$/i.test(args[0])) return /^(?:FullName|PSPath|Path)$/i.test(args[1]) ? listing.names : null;
  const ends = /^-(first|last)$/i.exec(args[0]);
  if (!ends || !/^\d+$/.test(args[1])) return null;
  return namesAtEnd(listing, { count: Number(args[1]), bytes: false }, ends[1].toLowerCase() === "last");
}

// Select-String's switches that don't change which items it passes on.
const SELECT_STRING_SWITCHES = ["-list", "-allmatches", "-simplematch", "-casesensitive", "-notmatch"];
// All its parameters, so a short form like `-co` (-Context) is read only when no other starts that way.
const SELECT_STRING_PARAMETERS = [
  "pattern",
  "path",
  "literalpath",
  "inputobject",
  "simplematch",
  "casesensitive",
  "quiet",
  "list",
  "noemphasis",
  "include",
  "exclude",
  "notmatch",
  "allmatches",
  "encoding",
  "context",
  "culture",
  "raw",
  ...COMMON_SWITCHES,
  ...COMMON_VALUED,
];

// The paths `Select-String` passes on. Given names (`gci -Name`), it keeps those its pattern matches.
// Given files, it searches what's in them, which Guard can't tell, so every path is kept: the reader after
// it then reads each file with a match (`% { gc $_.Path }`). Null for any other parameter.
function selectStringKept(args, names, budget, namesGiven) {
  const given = { patterns: [], switches: [], context: undefined };
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    if (/^-pattern$/i.test(value)) given.patterns.push(args[(at += 1)]);
    else if (SELECT_STRING_SWITCHES.includes(value.toLowerCase())) given.switches.push(value.toLowerCase());
    else if (isContext(value)) at = contextRead(args, at, given);
    else if (value.startsWith("-")) return null;
    else given.patterns.push(value);
  }
  if (given.patterns.length !== 1 || given.patterns[0] === undefined) return null;
  if (given.context !== undefined && !/^\d+(?:,\d+)?$/.test(given.context)) return null;
  if (!namesGiven) return names;
  // With names given, -Context passes on the names around each match too, which isn't worked out here.
  if (given.context !== undefined) return null;
  const flags = new Set(["E"]);
  flags.add(given.switches.includes("-simplematch") ? "F" : "N");
  if (!given.switches.includes("-casesensitive")) flags.add("i");
  if (given.switches.includes("-notmatch")) flags.add("v");
  return namesMatching(names, given.patterns, flags, budget);
}

function isContext(value) {
  return powershellParameter(value, SELECT_STRING_PARAMETERS, COMMON_ALIASES)?.name === "context";
}

// Notes -Context's value on `given` and returns where its words end. `1,2` comes as two words, and the
// second is taken when a pattern is still to come or was already given, as `-Context 1 2` alone would
// make the 2 its pattern.
function contextRead(args, at, given) {
  const glued = powershellParameter(args[at], SELECT_STRING_PARAMETERS, COMMON_ALIASES).glued;
  if (glued !== undefined) {
    given.context = glued;
    return at;
  }
  let end = at + 1;
  given.context = args[end] ?? "";
  const second = args[end + 1];
  const later = args.slice(end + 2);
  const patternLater = later.some((value) => !value.startsWith("-") || /^-pattern$/i.test(value));
  const patternLeft = given.patterns.length > 0 || patternLater;
  if (/^\d+$/.test(second ?? "") && patternLeft) {
    end += 1;
    given.context += `,${second}`;
  }
  return end;
}

// ---------- One step ----------

// The commands that pass every line on in the same order.
const ORDER_KEEPING = /^(?:grep|egrep|fgrep|rg|awk|sed|head|tail|uniq|cut|tee|where-object|where|\?|select-string)$/;

// What one step between a listing and its reader leaves of it, as `{ names, order }`, or null when Guard
// can't tell. `source` is the listing's own command.
// A step's own work (a cut or a sort of every name) comes off the same time budget as its matching, so the
// patterns after it in a long line get less time (see namesMatching).
function listingFiltered(command, dialect, listing, budget, source) {
  const written = commandParts(command, dialect);
  if (!written) return null;
  const parts = blockStep(powershellName(written.name, dialect), written.args);
  const started = Date.now();
  const matchingLeft = budget.leftMs;
  const block = { words: command.blockWords, commands: command.blockCommands };
  const names = namesFiltered(parts, listing, budget, { source, block });
  const ownWork = Date.now() - started - (matchingLeft - budget.leftMs);
  budget.leftMs -= ownWork;
  if (budget.command) budget.command.leftMs -= ownWork;
  if (!names) return null;
  return { names, order: orderAfter(parts, listing.order), folders: listing.folders };
}

// PowerShell's own aliases for Select-Object, Sort-Object and Select-String.
const POWERSHELL_ALIASES = { select: "select-object", sort: "sort-object", sls: "select-string" };

function powershellName(name, dialect) {
  return dialect === "powershell" && POWERSHELL_ALIASES[name] ? POWERSHELL_ALIASES[name] : name;
}

function orderAfter({ name, args }, order) {
  if (name === "sort") {
    const sorted = sortOrder(args);
    return sorted === "unchanged" ? order : sortedOrder(sorted);
  }
  if (name === "sort-object") {
    const given = sortObjectGiven(args);
    return given ? sortedOrder(sortObjectOrder(given)) : null;
  }
  return ORDER_KEEPING.test(name) ? order : null;
}

function sortedOrder(order) {
  return order === "other" ? null : order;
}

// Where-Object's name and its aliases.
const WHERE_NAMES = /^(?:where-object|where|\?)$/;

// What one step leaves of the names, or null when Guard can't tell.
function namesFiltered({ name, args }, listing, budget, { source, block }) {
  const { names } = listing;
  if (/^(?:grep|egrep|fgrep|rg)$/.test(name)) return grepKept(name, args, names, budget);
  if (name === "awk") return awkKept(args, names, budget);
  if (name === "sed") return sedKept(args, names, budget);
  // A sort or a copy to a file passes every name on.
  if (name === "sort") return sortOrder(args) ? names : null;
  if (name === "sort-object") return sortObjectKept(args, names);
  if (name === "tee") return names;
  if (name === "head" || name === "tail") {
    const take = endCount(args, name);
    return take === null ? null : namesAtEnd(listing, take, name === "tail");
  }
  if (name === "uniq") return uniqKeeps(args) ? names : null;
  if (name === "cut") return cutNames(args, names);
  if (WHERE_NAMES.test(name)) return whereKept(args, names, budget, block);
  if (name === "select-object") return selectKept(args, listing);
  if (name === "select-string") return selectStringKept(args, names, budget, givesNames(source));
  return null;
}

// Whether a Get-ChildItem passes names (`-Name`) rather than files.
function givesNames(source) {
  if (!source) return false;
  return source.args.some((value) => childItemParameter(value)?.name === "name");
}

// ---------- Sources ----------

// The PowerShell commands that read the files piped into them, and those only PowerShell has.
const POWERSHELL_READERS = /^(?:gc|get-content|cat|type)$/;
const POWERSHELL_GET_CONTENT = /^(?:gc|get-content)$/;

// What a pipe's first command lists, as names, read the way `reader` takes them: Get-ChildItem's paths for a
// PowerShell reader, else the lines the command prints. A saved listing read back (`cat list.txt`,
// `Get-Content list.txt`) gives the names it holds. Null when Guard can't tell.
function namesListed(command, dialect, { cwd, saved, deadline, powershell, shellGlobs }) {
  const parts = commandParts(command, dialect);
  if (!parts) return null;
  const { name, args } = parts;
  if (/^(?:ls|dir|gci|get-childitem)$/.test(name)) {
    if (powershell) return childItemNames(args, cwd, deadline);
    return name === "ls" || name === "dir" ? lsNames(args, cwd, deadline) : null;
  }
  if (powershell) {
    const readBack = POWERSHELL_READERS.test(name) && args.length === 1 && !args[0].startsWith("-");
    return readBack ? savedNames(args[0], saved, cwd, "powershell") : null;
  }
  if (name === "find") return findNames(command, dialect, cwd, deadline);
  if (name === "tree") return treeNames(args, cwd, deadline);
  if (name === "cat" && args.length === 1 && !args[0].startsWith("-")) {
    return savedNames(args[0], saved, cwd, dialect);
  }
  return namesFedOn(command, dialect, cwd, shellGlobs);
}

// The names any other command hands on that Guard reads when it feeds xargs straight (see namesFed):
// `printf '%s\n' .*`, `echo`, `git ls-files`, a list file's lines. Each wildcard is written out as Bash
// does. Null when Guard doesn't read the command's names.
function namesFedOn(command, dialect, cwd, shellGlobs = {}) {
  const fed = namesFed(command, dialect, cwd, shellGlobs);
  if (!fed || !fed.names) return null;
  return fed.names.flatMap((name) => globbedNames(name, cwd));
}

// The names a Bash wildcard (`*`, `?`) in the last part of a path stands for, dot names only when the part
// starts with a dot. The word as it is when nothing matches, as Bash leaves it.
function globbedNames(word, cwd) {
  if (!/[*?]/.test(word)) return [word];
  const cut = Math.max(word.lastIndexOf("/"), word.lastIndexOf("\\"));
  const folder = cut < 0 ? "." : word.slice(0, cut + 1);
  const part = word.slice(cut + 1);
  if (/[*?]/.test(folder)) return [word];
  if (unseenLocation(word, cwd)) return unseenNames(word);
  const glob = nameGlob(part, false);
  const listed = folderNames(folder, cwd, part.startsWith(".")) || [];
  const matched = listed.filter((name) => glob.test(name));
  if (!matched.length) return [word];
  return matched.map((name) => (cut < 0 ? name : folder + name));
}

// The order a listing prints its names in: "sorted" for `ls`, "folders-first" for a Get-ChildItem that
// doesn't recurse on Windows, and null for one Guard doesn't know (`find`, a walk, `ls -t`). Get-ChildItem
// gives the folders first, then the files. Windows' own file system keeps each part sorted by name; on other
// systems each part comes in the order the disk gives, which Guard doesn't know.
function listedOrder(command, dialect, powershell) {
  const parts = commandParts(command, dialect);
  if (!parts || !/^(?:ls|dir|gci|get-childitem)$/.test(parts.name)) return null;
  if (powershell) {
    const given = childItemGiven(parts.args);
    const sorted = given && !given.recurse && process.platform === "win32";
    return sorted ? "folders-first" : null;
  }
  const options = parts.args.filter((value) => value.startsWith("-"));
  const short = options.filter((value) => !value.startsWith("--")).join("");
  const long = options.filter((value) => value.startsWith("--"));
  if (long.some((value) => value === "--recursive") || /[RtSrUXvcuf]/.test(short)) return null;
  return "sorted";
}

// The names a pipe hands to its last command: `stages` are the commands before it, first to last.
function namesThroughPipe(stages, dialect, context) {
  const line = context.filterTime;
  if (line && !LISTINGS_BY_LINE.has(line)) LISTINGS_BY_LINE.set(line, new Map());
  lineListings = line ? LISTINGS_BY_LINE.get(line) : null;
  // A saved listing read back is a pipe inside this one, with its own places.
  const outerPlaces = unseenPlaces;
  unseenPlaces = new Set();
  try {
    const names = namesThroughPipeNow(stages, dialect, context);
    if (!unseenPlaces.size) return names;
    if (outerPlaces) for (const place of unseenPlaces) outerPlaces.add(place);
    return [...(names || []), ...unseenPlaces];
  } finally {
    unseenPlaces = outerPlaces;
    lineListings = null;
  }
}

function namesThroughPipeNow(stages, dialect, context) {
  const names = namesListed(stages[0], dialect, context);
  if (!names) return null;
  const order = listedOrder(stages[0], dialect, context.powershell);
  const folders = new Set(
    order === "folders-first" ? names.filter((name) => isDirectoryTarget(name, context.cwd)) : [],
  );
  let listing = { names, order, folders };
  const source = context.powershell ? commandParts(stages[0], dialect) : null;
  const budget = filterBudget(context.filterTime);
  for (const stage of stages.slice(1)) {
    budget.timedOut = false;
    const filtered = listingFiltered(stage, dialect, listing, budget, source);
    // A pattern too slow to finish gives no names, as namesMatching says. So does a step in the reading with
    // variables emptied, which makes `{ $_.Name -match 'md' }` read `.Name`: the command as written is read
    // too, where a step Guard can't read keeps every name.
    if (!filtered && (budget.timedOut || context.shellGlobs?.emptied)) return null;
    // A step Guard can't read keeps every name, in an order it doesn't know.
    listing = filtered || { names: listing.names, order: null, folders: listing.folders };
  }
  return listing.names;
}

// ---------- Readers ----------

// Whether a PowerShell command reads each path piped into it: `gc`, `Get-Content -Raw`, or
// `ForEach-Object { Get-Content $_ }` and `% { gc $_.FullName }`. A bare `cat` or `type` counts only where
// PowerShell runs it, or after Get-ChildItem written in full, which Bash doesn't have.
function readsPipedPaths(command, dialect, sourceName, blockWords) {
  const parts = commandParts(command, dialect);
  if (!parts) return false;
  const { name, args } = parts;
  const powershellCat = dialect === "powershell" || /^(?:gci|get-childitem)$/.test(sourceName);
  if (POWERSHELL_GET_CONTENT.test(name) || (powershellCat && /^(?:cat|type)$/.test(name))) {
    return args.every((value) => value.startsWith("-") || /^\d+$/.test(value));
  }
  const loop = blockStep(name, args);
  if (!/^(?:foreach-object|%|foreach)$/.test(loop.name)) return false;
  const blockArgs = loop.args.filter((value) => !/^-process$/i.test(value));
  // PowerShell's own reading gives the block's words apart from the command (see pipeBefore).
  if (blockArgs.length === 1 && blockArgs[0] === "\u2026" && blockWords) {
    return blockReadsItem(["{", ...blockWords, "}"]);
  }
  return blockReadsItem(blockArgs);
}

// A command whose script block touches its name (`%{gc $_}`, `?{ $_.Name -match 'env' }`) comes from
// PowerShell's reading as one word ending in the block's mark. This gives its name and the mark apart.
function blockStep(name, args) {
  if (!name.endsWith("\u2026") || name.length < 2) return { name, args };
  return { name: name.slice(0, -1), args: ["\u2026", ...args] };
}

// The piped item, or its path. `.Path` and `.Line` are what Select-String passes on: the file it matched in,
// or the name it matched.
const PIPED_ITEM = /^\$(?:_|PSItem)(?:\.(?:FullName|PSPath|Name|Path|Line))?$/i;

// A script block `{ gc $_ }` whose reader is given the piped item.
function blockReadsItem(args) {
  const closed = args[0] === "{" && args[args.length - 1] === "}";
  const body = closed ? args.slice(1, -1) : [];
  if (body.length < 2 || !POWERSHELL_READERS.test(body[0].toLowerCase())) return false;
  return body.slice(1).some((value) => PIPED_ITEM.test(value));
}

// The names a PowerShell pipe reads, from a listing and its filters into a reader, or null.
function powershellPipeNames(stages, reader, dialect, context) {
  const source = commandParts(stages[0], dialect);
  if (!source || !readsPipedPaths(reader, dialect, source.name, context.blockWords)) return null;
  return namesThroughPipe(stages, dialect, { ...context, powershell: true });
}

// The loop variable of `while read f`, `while read -r f` or `while IFS= read -r f`, or null.
function whileReadVariable(command) {
  const values = command.words.map((word) => word.value);
  if (values[0] !== "while") return null;
  let at = 1;
  if (/^IFS=/.test(values[at] || "")) at += 1;
  if (values[at] !== "read") return null;
  const rest = values.slice(at + 1).filter((value) => value !== "-r");
  return rest.length === 1 && /^[A-Za-z_]\w*$/.test(rest[0]) ? rest[0] : null;
}

// The loop variable of `for f in $(ls -a)` or `for f in \`ls -a\``, and the span its listing was written in,
// as `{ variable, span }`, or null. The listing's own commands come just before the loop (see noteListing).
function forListingVariable(command) {
  const words = command.words;
  if (words.length !== 4 || words[0].value !== "for" || words[2].value !== "in") return null;
  if (!/^[A-Za-z_]\w*$/.test(words[1].value)) return null;
  const listed = words[3];
  if (!/^\$?\u2026$/.test(listed.value) || listed.start < 0) return null;
  return { variable: words[1].value, span: listed };
}

// A loop body's words with each `$f` or `${f}` given one name, as the word `given`.
function bodyWithName(words, variable, given) {
  const pattern = new RegExp(`^\\$(?:${variable}|\\{${variable}\\})$`);
  return words.map((word) => (pattern.test(word.value) ? { ...word, value: given.value, quoted: given.quoted } : word));
}

// The saved listing a pipe's last command makes, as `{ file, names }`, where `names()` lists them: it writes
// the names to a file (`> list.txt`), or passes them through `tee list.txt`. Null for none.
function listingSaved(stages, dialect, context) {
  const last = stages[stages.length - 1];
  const parts = commandParts(last, dialect);
  const teeFile = parts && parts.name === "tee" ? parts.args.find((value) => !value.startsWith("-")) : null;
  const file = teeFile || outputFile(last);
  if (!file || !isPlainFileOrMissing(file, context.cwd, dialect)) return null;
  // A copy: the pipe keeps growing after this command.
  const listed = teeFile ? stages.slice(0, -1) : stages.slice();
  // A file holds what the command prints: Get-ChildItem's paths count only where `ls` can't be read.
  function names() {
    if (!listed.length) return null;
    const printed = namesThroughPipe(listed, dialect, context);
    return printed || namesThroughPipe(listed, dialect, { ...context, powershell: true });
  }
  return { file: resolvedPath(file, context.cwd), names };
}

module.exports = {
  namesThroughPipe,
  isUnseenPlace,
  powershellPipeNames,
  savedNames,
  whileReadVariable,
  forListingVariable,
  bodyWithName,
  listingSaved,
  commandFilterBudget,
};
