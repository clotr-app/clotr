"use strict";
/* global require, module, process, console, Buffer */

const path = require("path");
const { check } = require("../text-checks/engine-loader.js");
const { readClotrIgnore } = require("../clotrignore.js");
const {
  SEVERITIES,
  MAX_READ_BYTES,
  MAX_CHECK_BYTES,
  GIT_TIMEOUT_MS,
  GUARD_ROOT,
  HOOK_CHECK_MAX_MS,
  COMMIT_FILE_WORKER_MIN_CHARS,
} = require("../limits-and-messages.js");
const { decodeText, utf16Lines } = require("../text-checks/text-decode.js");
const { readCheckBytes } = require("./check-command.js");
const { gitOutside, runGit, gitRoot } = require("../git-repository.js");
const { spawnQuietGit } = require("../quiet-git.js");
const { isSecretPath } = require("../secret-paths/secret-path-check.js");
const { isInternalAddress, isPersonalDetail, checkBy, CheckUnfinished } = require("../text-checks/check-text.js");
const {
  countsInBinary,
  isFontOrProgram,
  cardsWithCardWord,
  piecesWorthChecking,
  lineIndexAt,
} = require("../text-checks/binary-finds.js");

// What a staged file Git calls binary gets when it can't be read in full.
const STAGED_FILE_UNREADABLE =
  "[Git couldn't hand over the staged file, so it wasn't checked and this commit was stopped]";
const STAGED_FILE_PARTIAL = "[only the first 16 MiB of this file that isn't text was checked]";

function checkStaged({ cwd = process.cwd(), includePersonalDetails = false } = {}) {
  const root = gitRoot(cwd);
  const ignore = readClotrIgnore(root);
  const names = runGit(["diff", "--cached", "--name-only", "--diff-filter=ACMRT", "-z"], root, { encoding: "buffer" })
    .toString("utf8")
    .split("\0")
    .filter(Boolean);
  const issues = [];
  const notes = [];
  const later = [];
  const found = { ignore, includePersonalDetails, issues, notes };
  for (const file of names) {
    if (isSecretPath(file, "", root)) {
      // A staged secret file is on its way into history whatever the ignore rules say: a git-ignored one only gets
      // here through a forced add or an old tracked copy. Its contents are not scanned; the name alone stops the
      // commit.
      const git = gitOutside([root, cwd, process.cwd()]);
      const ignored = spawnQuietGit(git, ["check-ignore", "--no-index", "-q", "--", file], {
        cwd: root,
        timeout: GIT_TIMEOUT_MS,
        killSignal: "SIGKILL",
      });
      if (ignored.error?.code === "ETIMEDOUT") throw ignored.error;
      const masked =
        ignored.status === 0 ? "[secret file is staged although git-ignored]" : "[secret file is not git-ignored]";
      issues.push({ file, line: 0, kind: "secret_file", masked });
      continue;
    }
    let diff;
    let partial = false;
    try {
      diff = runGit(
        ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--unified=0", "--", file],
        root,
      );
    } catch (error) {
      // A late Git stops the whole check (see runCommitCheck).
      if (error.code === "ETIMEDOUT") throw error;
      if (error.code === "ENOBUFS" && error.stdout != null) {
        diff = Buffer.isBuffer(error.stdout) ? error.stdout.toString("utf8") : String(error.stdout);
        partial = true;
      } else {
        issues.push({
          file,
          line: 0,
          kind: "staged_diff_unreadable",
          masked: "[the staged diff couldn't be read; this commit was stopped]",
        });
        continue;
      }
    }
    // Git calls a UTF-16 text file binary, so a file it won't show as text is read from the index instead.
    const binary = /^(?:Binary files |GIT binary patch)/m.test(diff);
    if (binary && partial) {
      issues.push({
        file,
        line: 0,
        kind: "staged_diff_partial",
        masked:
          "[the staged diff is over 16 MiB, so it wasn't checked and this commit was stopped; split the change or keep large generated files out of the repository]",
      });
      continue;
    }
    let added = [];
    let notText = false;
    let anyCard = false;
    if (binary) {
      const staged = newLinesOfStagedText(root, file);
      if (staged.unreadable) {
        issues.push({ file, line: 0, kind: "staged_file_unreadable", masked: STAGED_FILE_UNREADABLE });
        continue;
      }
      if (staged.unread) notes.push({ file, line: 0, kind: "staged_file_partial", masked: STAGED_FILE_PARTIAL });
      ({ added, partial, anyCard } = staged);
      // A file that isn't text has its lines numbered 0, and only its pieces worth checking are checked.
      notText = !staged.isText;
      if (notText) added = piecesWorthChecking(added.map((entry) => entry.text)).map((text) => ({ line: 0, text }));
    }
    let lineNumber = 0;
    // The `+++ b/file` header comes before a file's first hunk; inside a hunk, an added line that reads `++ x` shows as
    // `+++ x` and is content like any other. A type change has two file sections, each with its own header.
    let inHunk = false;
    for (const line of binary ? [] : diff.split(/\r?\n/)) {
      if (line.startsWith("diff --git ")) {
        inHunk = false;
        continue;
      }
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) {
        lineNumber = Number(hunk[1]);
        inHunk = true;
        continue;
      }
      if (!inHunk || !line.startsWith("+")) continue;
      added.push({ line: lineNumber, text: line.slice(1) });
      lineNumber += 1;
    }
    if (partial) {
      const checked = [];
      let bytes = 0;
      for (const entry of added) {
        const remaining = MAX_READ_BYTES - bytes;
        if (remaining <= 0) break;
        const textBytes = Buffer.byteLength(entry.text, "utf8");
        if (textBytes <= remaining) {
          checked.push(entry);
          bytes += textBytes + 1;
        } else {
          checked.push({ ...entry, text: Buffer.from(entry.text, "utf8").subarray(0, remaining).toString("utf8") });
          break;
        }
      }
      issues.push({
        file,
        line: 0,
        kind: "staged_diff_partial",
        masked:
          "[checked the first 256 KiB; the rest wasn't checked, so this commit was stopped; split the change or keep large generated files out of the repository]",
      });
      added = checked;
    }
    if (!added.length) continue;
    // A file that isn't text is checked after the text files. Its reading is often a few short words, and an
    // engine whose first run is that short does its warm-up on the next run instead, about 100 ms more.
    if (binary) later.push({ file, added, partial, notText, anyCard });
    else checkAdded({ file, added, partial }, found);
  }
  for (const staged of later) checkAdded(staged, found);
  return { root, issues, notes, ignoreWarning: ignore.reason === "raw-value" };
}

// One engine run over a staged file's added lines, as they sit in the file, each finding mapped back
// to its line by offset. A run per line cost about six milliseconds each, minutes on a large file.
// Its issues and notes go into `found`'s lists.
function checkAdded(staged, { ignore, includePersonalDetails, issues, notes }) {
  const { file, added, partial, notText = false, anyCard = false } = staged;
  const starts = [];
  let offset = 0;
  for (const entry of added) {
    starts.push(offset);
    offset += entry.text.length + 1;
  }
  const text = added.map((entry) => entry.text).join("\n");
  const result = checkAddedText(text, {
    ignoreSalt: ignore.valid ? ignore.salt : null,
    ignoreFingerprints: ignore.valid ? [...ignore.fingerprints] : [],
  });
  // The engine's time limit cut the scan short: the rest of the file's added lines weren't checked, so the commit
  // stops, as it does for a diff too large to check. A file already stopped for its size says so once.
  if (result.truncated && !partial) {
    issues.push({
      file,
      line: 0,
      kind: "staged_check_unfinished",
      masked:
        "[Clotr ran out of time before checking all of this file's added lines, so this commit was stopped; split the change or keep large generated files out of the repository]",
    });
  }
  // A file that isn't text can be read twice, as check reads it and by its printable runs, so the same find
  // on its line 0 is reported once.
  const reported = new Set();
  const namedCards = notText ? cardsWithCardWord(text, result.findings) : new Set();
  for (const finding of result.findings) {
    if (SEVERITIES.indexOf(finding.severity) < SEVERITIES.indexOf("medium")) continue;
    if (!includePersonalDetails && isPersonalDetail(finding.kind)) continue;
    const isNamedCard = namedCards.has(text.slice(finding.start, finding.end));
    if (notText && !isNamedCard && !countsInPiece(finding, added, starts, anyCard)) continue;
    const issue = { file, line: lineAt(added, starts, finding.start), kind: finding.kind, masked: finding.masked };
    const key = `${issue.line}\0${issue.kind}\0${issue.masked}`;
    if (issue.line === 0 && reported.has(key)) continue;
    reported.add(key);
    (isInternalAddress(finding.kind) ? notes : issues).push(issue);
  }
}

// ---------- Staged files Git calls binary ----------

// In a file no reading takes as text, each run of printable ASCII this long is checked as a line, the way
// `strings` reads a binary. A key is longer, and shorter runs in compressed data are mostly chance.
//
// A run longer than check's size limit, like a one-line JSON dump in a tar, is read in pieces of that size.
// A regex match over a run of several megabytes runs out of stack, so a match stops at the limit.
const PRINTABLE_RUN = new RegExp(String.raw`[\t\x20-\x7e]{8,${MAX_CHECK_BYTES}}`, "g");
// Each piece starts this far back into the one before, so a key block across a cut is still read whole.
const RUN_PIECE_OVERLAP = 8 * 1024;

// A staged file Git calls binary, UTF-16 text included, is read from the index, and the lines the last
// commit didn't have are checked. A file that isn't text has its lines numbered 0. Past Git's buffer, text
// is marked `partial` (the caller stops the commit) and other files `unread` (the caller adds a note).
// A staged copy Git won't hand over is marked `unreadable`, and the caller stops the commit. A submodule
// staged where a file was has no blob to hand over, and its commit id holds nothing to check.
function newLinesOfStagedText(root, file) {
  const staged = readBlob(root, `:${file}`);
  if (staged.failed && isStagedSubmodule(root, file)) return { added: [], partial: false };
  if (staged.failed) return { added: [], partial: false, unreadable: true };
  const reading = readingOf(staged);
  const result = {
    added: [],
    isText: reading.isText,
    partial: staged.partial && reading.isText,
    unread: staged.partial && !reading.isText,
    // Only a font or a program is full of digits that pass for a card. In any other file a card number counts with no
    // card word beside it.
    anyCard: !isFontOrProgram(staged.bytes),
  };
  if (!reading.lines.length) return result;
  // A file new in this commit isn't in the last one, so Git fails that read and every line counts as added.
  const head = readBlob(root, `HEAD:${file}`);
  const before = new Map();
  for (const line of head.failed ? [] : readingOf(head).lines) before.set(line, (before.get(line) || 0) + 1);
  reading.lines.forEach((line, index) => {
    if (before.get(line)) before.set(line, before.get(line) - 1);
    else result.added.push({ line: reading.isText ? index + 1 : 0, text: line });
  });
  return result;
}

// Whether the index holds a submodule at `file`, Git's mode 160000.
function isStagedSubmodule(root, file) {
  try {
    const entry = runGit(["ls-files", "--stage", "-z", "--", `:(literal)${file}`], root);
    return entry.startsWith("160000 ");
  } catch (error) {
    if (error.code === "ETIMEDOUT") throw error;
    return false;
  }
}

// A blob's bytes from Git, the part that fits Git's buffer with `partial`, or `failed`.
function readBlob(root, spec) {
  try {
    const bytes = runGit(["cat-file", "blob", spec], root, { encoding: "buffer", stdio: ["ignore", "pipe", "ignore"] });
    return { bytes, partial: false };
  } catch (error) {
    if (error.code === "ETIMEDOUT") throw error;
    if (error.code === "ENOBUFS" && Buffer.isBuffer(error.stdout)) return { bytes: error.stdout, partial: true };
    return { failed: true };
  }
}

// A blob's lines: its text when it decodes as text, else as `check` reads a file, within check's size
// limit. When check's reading may have missed something (check calls such a file unchecked when it finds
// nothing), its printable runs and UTF-16 lines are read too, like a SQLite file whose rows check can't
// parse or a UTF-16 key line before bytes that aren't text.
function readingOf({ bytes, partial }) {
  const text = decodeText(bytes, partial);
  if (text !== undefined) return { isText: true, lines: text.split(/\r?\n/) };
  const runs = () => printableRuns(bytes);
  if (partial || bytes.length > MAX_CHECK_BYTES) return { isText: false, lines: runs() };
  let read;
  try {
    read = readCheckBytes(bytes);
  } catch (error) {
    if (error.message !== "not-text") throw error;
    return { isText: false, lines: runs() };
  }
  const lines = read.text.split(/\r?\n/);
  if (!read.notText) return { isText: false, lines };
  const utf16 = utf16Lines(bytes).text;
  return { isText: false, lines: [...lines, ...runs(), ...(utf16 === undefined ? [] : utf16.split(/\r?\n/))] };
}

// The printable runs in `bytes`, a run past check's size limit in overlapping pieces.
function printableRuns(bytes) {
  const text = bytes.toString("latin1");
  const runs = text.match(PRINTABLE_RUN) || [];
  // One match for all runs is the fast way. Only a run cut at the limit needs reading again.
  if (!runs.some((run) => run.length === MAX_CHECK_BYTES)) return runs;
  return runsInOverlappingPieces(text);
}

function runsInOverlappingPieces(text) {
  const runs = [];
  const finder = new RegExp(PRINTABLE_RUN.source, PRINTABLE_RUN.flags);
  for (let match = finder.exec(text); match; match = finder.exec(text)) {
    runs.push(match[0]);
    // A match this long was cut at the limit, so the run goes on, and the next piece starts a little back.
    if (match[0].length === MAX_CHECK_BYTES) finder.lastIndex -= RUN_PIECE_OVERLAP;
  }
  return runs;
}

// The engine's result on a file's added text. A text of COMMIT_FILE_WORKER_MIN_CHARS or more is stopped
// HOOK_CHECK_MAX_MS after its scan starts, and then gives a cut-short result with no findings.
function checkAddedText(text, options) {
  if (text.length < COMMIT_FILE_WORKER_MIN_CHARS) return check(text, options);
  try {
    return checkBy(text, options, Date.now() + HOOK_CHECK_MAX_MS);
  } catch (error) {
    if (error instanceof CheckUnfinished) return { findings: [], truncated: true };
    throw error;
  }
}

// The added line a finding starts in, found by halving `starts`, so 150,000 findings don't each walk every
// line before theirs.
function lineAt(added, starts, position) {
  if (position < 0) return 0;
  return added[lineIndexAt(starts, position)].line;
}

// Whether a find in a file that isn't text counts, judged on the piece of the reading it's in.
function countsInPiece(finding, pieces, starts, anyCard) {
  if (finding.start < 0) return false;
  const index = lineIndexAt(starts, finding.start);
  const start = finding.start - starts[index];
  return countsInBinary(finding.kind, pieces[index].text, start, finding.end - starts[index], anyCard);
}

function commitCheck(options = {}) {
  const { issues, notes, ignoreWarning } = checkStaged(options);
  if (ignoreWarning) console.error("Use clotr-guard ignore-value.");
  for (const note of notes) console.error(`${formatCommitIssue(note)}, which won't stop this commit`);
  for (const issue of issues) console.error(formatCommitIssue(issue));
  return issues.length ? 1 : 0;
}

function formatCommitIssue(issue) {
  return `${JSON.stringify(issue.file)}:${issue.line} ${issue.kind} (${issue.masked})`;
}

function unavailableCommitCheck(error) {
  if (error.code === "ENOENT" && /^(?:git|git\.exe)$/i.test(error.path || "")) return "git wasn't found";
  if (error.code === "ENOENT" && error.path) {
    const guardRoot = GUARD_ROOT;
    const missing = path.resolve(error.path);
    if (missing === guardRoot || missing.startsWith(`${guardRoot}${path.sep}`)) return "Guard's own files are missing";
  }
  const stderr = Buffer.isBuffer(error.stderr) ? error.stderr.toString("utf8") : String(error.stderr || "");
  if (error.status === 128 && /not a git repository/i.test(stderr)) return "this isn't a Git repository";
  return null;
}

module.exports = {
  checkStaged,
  newLinesOfStagedText,
  lineAt,
  commitCheck,
  formatCommitIssue,
  unavailableCommitCheck,
};
