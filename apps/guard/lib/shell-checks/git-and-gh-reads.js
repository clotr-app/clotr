"use strict";
/* global require, module */

const path = require("path");
const { isSecretFile } = require("../secret-files.js");
const { runReadOnlyGit } = require("./read-only-git.js");
const { secretOperandOpened } = require("./opened-file-check.js");
const { unseenLocation, resolvedPath, statsAt } = require("../path-forms/windows-paths.js");

// ---------- Git and gh commands that print a file ----------

// Git's own options that take the next word as their value.
const GIT_VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env|--super-prefix)$/;
// The longest Git can wait here, so the hook still answers well inside its time.
const GIT_LIST_MOST_MS = 1500;
// A quick first look at a listed path's last part. Every name isSecretFile takes as secret matches it (a test
// checks), so only the paths it lets through need the full check: a big repository lists many thousands.
const MAYBE_SECRET_NAME =
  /(?:^|\/)[._][^/]*$|(?:credential|secret|config|settings|hosts|auth|creds|token|history|propert|terraform|winscp|rclone)[^/]*$|(?:^|\/)id_[^/]*$|\.(?:pem|key|p12|pfx|ppk|ovpn|tfvars|tfstate|backup|keystore|jks|db)$/i;

// The secret files among the paths Git listed, `\0` apart.
function secretAmongListed(listed) {
  return listed.split("\0").filter((file) => file && MAYBE_SECRET_NAME.test(file) && isSecretFile(file));
}

// The first secret file a `git` or `gh` command shows, or null: a committed file named after a colon
// (`git show HEAD:.env`), a file `git archive` packs, a message file (`git commit -F .env`,
// `gh pr create --body-file .env`), or one `git grep` searches.
function secretInGitOrGh(name, words, cwd, shellGlobs) {
  const values = words.map((word) => word.value);
  if (name === "gh") return secretInGhFiles(values, cwd, shellGlobs);
  if (name !== "git") return null;
  let at = 0;
  let folder = cwd;
  while (at < values.length && values[at].startsWith("-")) {
    if (values[at] === "-C" && values[at + 1] !== undefined) folder = resolvedPath(values[at + 1], folder);
    at += GIT_VALUED.test(values[at]) ? 2 : 1;
  }
  const command = values[at];
  const args = values.slice(at + 1);
  // `cat-file -e`, `-s` and `-t` say only whether it's there, its size or its type.
  const printsNothing = command === "cat-file" && args.some((value) => /^-[est]$/.test(value));
  if (command === "show" || (command === "cat-file" && !printsNothing)) return committedSecret(args);
  if (command === "archive") return archivedSecret(args, folder, shellGlobs);
  if (/^(?:commit|tag|notes|merge)$/.test(command)) return messageFileSecret(args, folder, shellGlobs);
  if (command === "grep") {
    // Where the command line changes folder, Git is asked only once the folder is followed.
    if (!shellGlobs.staysInFolder && !shellGlobs.followed) return null;
    return gitGrepSecret(args, folder, shellGlobs.checkFolder ?? cwd, shellGlobs);
  }
  return null;
}

// ---------- Committed files ----------

// A `<rev>:<path>` word naming a secret file, as `git show` and `git cat-file` print it. Judged by its name,
// since Git prints what was committed, whatever is on disk now. A `:<n>:<path>` names a staged file.
function committedSecret(args) {
  for (const value of args) {
    if (value.startsWith("-")) continue;
    const object = /^[^:\s]*:(?:[0-3]:)?(.+)$/.exec(value);
    if (!object) continue;
    const file = path.posix.normalize(object[1].replace(/\\/g, "/"));
    if (isSecretFile(file)) return value;
  }
  return null;
}

// ---------- Archives ----------

// archive's options that take the next word as their value.
const ARCHIVE_VALUED = /^(?:-o|--output|--format|--prefix|--remote|--exec|--add-file|--mtime)$/;

// A path `git archive` packs past its tree, or a file its `--add-file` adds, that is a secret file.
function archivedSecret(args, folder, shellGlobs) {
  const operands = [];
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    const added = /^--add-file=(.+)$/.exec(value);
    if (added && secretOperandOpened(added[1], folder, shellGlobs)) return added[1];
    if (value === "--add-file" && args[at + 1] && secretOperandOpened(args[at + 1], folder, shellGlobs)) {
      return args[at + 1];
    }
    if (ARCHIVE_VALUED.test(value)) at += 1;
    else if (value !== "--" && !value.startsWith("-")) operands.push(value);
  }
  return operands.slice(1).find((file) => isSecretFile(path.posix.normalize(file))) ?? null;
}

// ---------- Message files ----------

// The message file of `git commit`, `tag`, `notes add` or `merge`: `-F .env`, `--file=.env`, or `--file`
// shortened as Git allows (`--fil=.env`). Git puts its text where the assistant can read it back.
function messageFileSecret(args, folder, shellGlobs) {
  for (let at = 0; at < args.length; at += 1) {
    const file = optionValue(args, at, "-F", "--file", 5);
    if (file && file !== "-" && secretOperandOpened(file, folder, shellGlobs)) return file;
  }
  return null;
}

// gh's body and notes files: `--body-file`, `--notes-file`, `-F` (their short form), and `--input` for
// `gh api`.
function secretInGhFiles(values, cwd, shellGlobs) {
  for (let at = 0; at < values.length; at += 1) {
    // A text option's value is text, even one that reads like an option: `--body "-F.env"`.
    if (GH_TEXT_OPTIONS.test(values[at])) {
      at += 1;
      continue;
    }
    const file =
      optionValue(values, at, "-F", "--body-file", 8) ||
      optionValue(values, at, null, "--notes-file", 9) ||
      optionValue(values, at, null, "--input", 5);
    if (!file || file === "-") continue;
    // `gh api -F key=value` sets a field; only `key=@file` reads one.
    const field = /^[^=@]+=@(.+)$/.exec(file);
    const read = field ? field[1] : file;
    if (!field && file.includes("=")) continue;
    if (secretOperandOpened(read, cwd, shellGlobs)) return read;
  }
  return null;
}

// gh's options that take text, not a file.
const GH_TEXT_OPTIONS = /^(?:-b|--body|-t|--title|-n|--notes|-m|--message)$/;

// The value of the option at `at`, given as its short form, its long form or the long form shortened to at
// least `shortest` characters, with the value glued on or in the next word. Null when it isn't that option.
// `shortest` keeps a shortened form from being another option: gh's `--body` takes text, not a file.
function optionValue(args, at, short, long, shortest) {
  const value = args[at];
  if (short && value === short) return args[at + 1] ?? null;
  if (short && value.startsWith(short) && value.length > short.length) return value.slice(short.length);
  const [name, glued] = value.split(/=(.*)/s);
  if (name.length < shortest || !long.startsWith(name)) return null;
  return glued !== undefined ? glued : (args[at + 1] ?? null);
}

// ---------- git grep ----------

// grep's options that take the next word as their value. `-O` takes its pager only glued on.
const GREP_VALUED =
  /^(?:-e|-f|-A|-B|-C|-m|--max-depth|--max-count|--threads|--context|--after-context|--before-context)$/;

// grep's options left out when asking Git about a match: ones that change what is printed or what counts as
// found.
const GREP_LEFT_OUT_WORDS = [
  "-[lLcqoz]",
  "--files-with(?:out)?-match(?:es)?",
  "--name-only",
  "--count",
  "--quiet",
  "--only-matching",
  "--null",
];
const GREP_LEFT_OUT = new RegExp(`^(?:${GREP_LEFT_OUT_WORDS.join("|")})$`);
// grep's long options that start a program, which Git takes shortened too: a pager given the matching files,
// and the repository's text conversion command.
const GREP_PROGRAM_OPTIONS = ["open-files-in-pager", "textconv"];
// grep's short options whose value is the rest of the word: `-ieKEY` is -i and -e KEY.
const GREP_GLUED_VALUE = "efABCm";
// Up to this many secret files, Git is asked about them by name. Past it, naming each one costs more than
// running the search itself, so the search runs once and the names it finds are checked.
const SECRET_FILES_NAMED_MOST = 50;
// The most commits listed for a search of committed files.
const COMMITS_LISTED_MOST = 8;

// The first secret file `git grep` would find its pattern in. Git searches its tracked files, the untracked
// ones it doesn't ignore too with `--untracked`, every file under the folder with `--no-index`, and only the
// committed files when given commits. Git lists them, then is asked whether the pattern matches in the secret
// ones. When it can't list in time, the command is judged as before; when it lists a secret file but can't
// say about the match, that file counts.
function gitGrepSecret(args, folder, cwd, shellGlobs) {
  // The check reads a command line more than one way, and each reading asks again.
  const answers = savedMap(shellGlobs.budget, "gitGrepAnswers");
  const key = JSON.stringify([folder, args]);
  if (!answers.has(key)) answers.set(key, gitGrepAnswer(args, folder, cwd, shellGlobs));
  return answers.get(key);
}

// A map kept on the check's budget under `name`, so it lasts the check, or a new one without a budget.
function savedMap(budget, name) {
  if (!budget) return new Map();
  if (!budget[name]) budget[name] = new Map();
  return budget[name];
}

// What gitGrepSecret answers, worked out once.
function gitGrepAnswer(args, folder, cwd, shellGlobs) {
  const grep = gitGrepWords(args, folder);
  if (unseenLocation(".", folder)) return folderWildcard(folder);
  // Git refuses a path outside its repository, so given one on another computer it searches nothing.
  if ([...grep.pathspecs, ...grep.commits].some((word) => unseenLocation(word, folder))) return null;
  const deadline = shellGlobs.budget?.checkDeadline ?? Date.now() + GIT_LIST_MOST_MS;
  const place = { folder, cwd, budget: shellGlobs.budget };
  const secrets =
    grep.commits.length && !grep.cached
      ? committedSecrets(grep, place, deadline)
      : listedSecrets(grep, place, deadline);
  if (!secrets || secrets.length === 0) return null;
  return secretWithMatch(grep, secrets, place, deadline);
}

// Every file in a folder Guard may not look at (see unseenLocation), as a reader's wildcard would name them.
function folderWildcard(folder) {
  return /[\\/]$/.test(folder) ? `${folder}*` : `${folder}/*`;
}

// The secret files among those Git lists from its index, or from the folder with `--untracked` or
// `--no-index`. Null when Git doesn't answer.
function listedSecrets(grep, place, deadline) {
  const listArgs = ["ls-files", "-z", "--cached"];
  if (grep.untracked || grep.noIndex) listArgs.push("--others");
  if (grep.untracked && !grep.noIndex) listArgs.push("--exclude-standard");
  listArgs.push("--", ...grep.pathspecs);
  // A command line with several searches lists the same files once.
  const cache = savedMap(place.budget, "gitListings");
  const key = JSON.stringify([place.folder, listArgs]);
  if (cache.has(key)) return cache.get(key);
  const listed = runGitBefore(deadline, listArgs, place);
  if (!listed || listed.error || listed.status !== 0) return null;
  const secrets = secretAmongListed(listed.stdout);
  cache.set(key, secrets);
  return secrets;
}

// The secret files in the commits `git grep` searches. Null when Git doesn't answer for one.
function committedSecrets(grep, place, deadline) {
  const secrets = [];
  for (const commit of grep.commits.slice(0, COMMITS_LISTED_MOST)) {
    const listArgs = ["ls-tree", "-r", "-z", "--name-only", commit, "--", ...grep.pathspecs];
    const listed = runGitBefore(deadline, listArgs, place);
    if (!listed || listed.error) return null;
    // A word Git doesn't take as a commit makes grep fail, so it searches nothing there.
    if (listed.status !== 0) continue;
    secrets.push(...secretAmongListed(listed.stdout));
  }
  return [...new Set(secrets)];
}

// The first of `secrets` Git finds the pattern in, or null when it finds it in none. A command that would
// start a program isn't run here, nor one whose pattern file is on another computer, so any secret file it
// searches counts.
function secretWithMatch(grep, secrets, place, deadline) {
  if (grep.startsProgram || grep.patternFiles.some((file) => unseenLocation(file, place.folder))) return secrets[0];
  const named = secrets.length <= SECRET_FILES_NAMED_MOST;
  const askArgs = ["grep", "-l", "-z", "--no-textconv", "--no-color", ...grep.searchWords, "--"];
  askArgs.push(...(named ? secrets : searchedForSecrets(grep, secrets)));
  // Each listed name is a plain file name, not a pattern.
  const environment = named ? { GIT_LITERAL_PATHSPECS: "1" } : {};
  const asked = runGitBefore(deadline, askArgs, place, environment);
  if (!asked || asked.error) return secrets[0];
  if (asked.status === 1) return null;
  if (asked.status !== 0) return secrets[0];
  const found = asked.stdout.split("\0").filter(Boolean);
  if (named) return found[0] || secrets[0];
  const foundSecrets = secretAmongListed(found.map((name) => withoutCommit(name, grep.commits)).join("\0"));
  return foundSecrets[0] || null;
}

// What Git searches when there are too many secret files to name: each secret file's last part anywhere,
// when the command names no paths and the parts are few, or else what the command itself searches.
function searchedForSecrets(grep, secrets) {
  if (grep.pathspecs.length) return grep.pathspecs;
  const lastParts = [...new Set(secrets.map((file) => file.split("/").pop()))];
  if (lastParts.length > SECRET_FILES_NAMED_MOST) return [];
  return lastParts.map((part) => `:(glob)**/${part.replace(/[*?[\]\\]/g, "\\$&")}`);
}

// A name `git grep` printed, without the `commit:` it starts with when it searched commits.
function withoutCommit(name, commits) {
  const commit = commits.find((word) => name.startsWith(`${word}:`));
  return commit ? name.slice(commit.length + 1) : name;
}

// Runs Git for the check, by `deadline`. Null when no time is left.
function runGitBefore(deadline, args, place, environment = {}) {
  const timeout = timeLeft(deadline);
  if (timeout <= 0) return null;
  return runReadOnlyGit(args, place.folder, timeout, { environment, checkFolder: place.cwd, budget: place.budget });
}

// The time Git may take before `deadline`, at most GIT_LIST_MOST_MS.
function timeLeft(deadline) {
  return Math.min(GIT_LIST_MOST_MS, deadline - Date.now());
}

// The file pathspecs `git grep` is given, whether it also searches untracked files or works outside Git, and
// the words that say what it searches for and in which commits.
function gitGrepWords(args, folder) {
  const pathspecs = [];
  const searchWords = [];
  let patternGiven = false;
  let untracked = false;
  let noIndex = false;
  let onlyPaths = false;
  let startsProgram = false;
  let cached = false;
  const commits = [];
  const patternFiles = [];
  for (let at = 0; at < args.length; at += 1) {
    const value = args[at];
    if (!onlyPaths && grepOptionStartsProgram(value)) startsProgram = true;
    if (onlyPaths) {
      pathspecs.push(value);
      continue;
    }
    if (value === "--") onlyPaths = true;
    else if (isLongOption(value, "untracked", 3)) untracked = true;
    else if (isLongOption(value, "no-index", 4)) noIndex = true;
    else if (isLongOption(value, "cached", 2)) cached = true;
    if (value === "--") continue;
    if (value === "-e" || value === "-f" || GREP_VALUED.test(value)) {
      if (value === "-e" || value === "-f") patternGiven = true;
      if (value === "-f") patternFiles.push(args[at + 1] ?? "");
      searchWords.push(value, args[at + 1] ?? "");
      at += 1;
      continue;
    }
    if (value.startsWith("-")) {
      if (!GREP_LEFT_OUT.test(value)) searchWords.push(value);
      patternFiles.push(gluedPatternFile(value));
      continue;
    }
    if (!patternGiven) {
      patternGiven = true;
      searchWords.push(value);
      continue;
    }
    // A word past the pattern is a path when it names files, and otherwise a commit, which Git searches as
    // committed.
    if (isFilePathspec(value, folder)) {
      pathspecs.push(value);
      continue;
    }
    searchWords.push(value);
    commits.push(value);
  }
  return { pathspecs, untracked, noIndex, cached, commits, searchWords, startsProgram, patternFiles };
}

// The pattern file glued to grep's `-f` (`-flist`, `-iflist`), or "" for any other option word.
function gluedPatternFile(value) {
  return /^-[^-efABCm]*f([\s\S]*)$/.exec(value)?.[1] ?? "";
}

// Whether `value` is the long option `name`, written in full or shortened to at least `shortest` letters.
function isLongOption(value, name, shortest) {
  if (!value.startsWith("--")) return false;
  const written = value.slice(2);
  return written.length >= shortest && name.startsWith(written);
}

// Whether a grep option word starts a program: `-O` in a bundle before any glued value (`-iOless`), or
// `--open-files-in-pager` or `--textconv` written in full or shortened (`--open`, `--textc`).
function grepOptionStartsProgram(value) {
  if (!value.startsWith("-") || value === "-" || value === "--") return false;
  if (value.startsWith("--")) {
    const name = value.slice(2).split("=")[0];
    // `--text` is its own option, and Git takes an exact name over a shortened one.
    if (name === "text") return false;
    return GREP_PROGRAM_OPTIONS.some((option) => option.startsWith(name));
  }
  for (const letter of value.slice(1)) {
    if (letter === "O") return true;
    if (GREP_GLUED_VALUE.includes(letter)) return false;
  }
  return false;
}

// A pathspec names files when it has a wildcard or is on disk.
function isFilePathspec(spec, folder) {
  return /[*?[]/.test(spec) || statsAt(spec, folder) !== null;
}

module.exports = {
  GIT_LIST_MOST_MS,
  MAYBE_SECRET_NAME,
  runGitBefore,
  secretAmongListed,
  secretInGitOrGh,
  folderWildcard,
};
