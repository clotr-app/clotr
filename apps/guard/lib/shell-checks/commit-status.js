"use strict";
/* global require, module, process */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { createHash } = require("crypto");
const { SHELL_RIPGREP_MAX_BUFFER } = require("../limits-and-messages.js");
const { runGitBefore } = require("./git-and-gh-reads.js");
const { isDirectoryTarget, readSmallFile, realPathAt, unseenLocation } = require("../path-forms/windows-paths.js");

// Git's pathspecs narrow the listing. The file-name rules still decide each result.
const SECRET_SPECS = [
  "**/[._]*",
  "**/id_*",
  "**/[acghmorstw][aceioprsu]*",
  "**/*.secrets.*",
  "**/*.[jkopt][1efkpv]*",
  "**/*[:\\\\]*",
].map((pattern) => `:(glob,icase,top)${pattern}`);

// The most of a `.git` or `commondir` file read here. Each holds one path.
const GIT_POINTER_MOST = 64 * 1024;

// The folder a `.git` file points to, as it's written there, or null when `root` has no such file.
function gitPointer(root) {
  return /^gitdir: ([\s\S]*)$/.exec(readSmallFile(".git", root, GIT_POINTER_MOST)?.trimEnd() ?? "")?.[1] ?? null;
}

// The top of the repository `folder` is in, or null for none, or for one that keeps its files on another
// computer.
function gitFolder(folder) {
  let root = realPathAt(folder);
  while (root !== null) {
    if (isDirectoryTarget(".git", root)) return root;
    const pointer = gitPointer(root);
    if (pointer !== null) return unseenLocation(pointer, root) ? null : root;
    const parent = path.dirname(root);
    if (root === parent) return null;
    root = parent;
  }
  return null;
}

function gitDirectories(root) {
  const dotGit = path.join(root, ".git");
  if (isDirectoryTarget(dotGit, root)) return { gitDir: dotGit, common: dotGit };
  const gitDir = path.resolve(root, gitPointer(root));
  const shared = readSmallFile("commondir", gitDir, GIT_POINTER_MOST)?.trimEnd();
  if (shared && unseenLocation(shared, gitDir)) throw new Error("Git's own folder is on another computer");
  return { gitDir, common: shared ? path.resolve(gitDir, shared) : gitDir };
}

function shareIfPresent(from, to) {
  const stat = fs.statSync(from, { throwIfNoEntry: false });
  if (!stat?.isFile()) return;
  if (process.platform !== "win32") fs.symlinkSync(from, to);
  else if (stat.size <= SHELL_RIPGREP_MAX_BUFFER) fs.copyFileSync(from, to);
  else throw new Error("Git metadata is too large");
}

function emptyTree(common) {
  const config = fs.readFileSync(path.join(common, "config"), "utf8");
  const hash = /^\s*objectformat\s*=\s*sha256\s*$/im.test(config) ? "sha256" : "sha1";
  return createHash(hash).update("tree 0\0").digest("hex");
}

// Status can start a clean filter. Hide all attribute sources, including info/attributes in the common
// directory. Keep the real HEAD, index and ignore rules. The temporary directory holds no worktree files.
function withoutAttributes(root, run) {
  const { gitDir, common } = gitDirectories(root);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-git-status-"));
  try {
    const refs = path.join(common, "refs");
    fs.symlinkSync(refs, path.join(temporary, "refs"), "junction");
    const tables = path.join(common, "reftable");
    if (fs.existsSync(tables)) fs.symlinkSync(tables, path.join(temporary, "reftable"), "junction");
    for (const file of ["packed-refs", "shallow"]) shareIfPresent(path.join(common, file), path.join(temporary, file));
    fs.mkdirSync(path.join(temporary, "info"));
    shareIfPresent(path.join(common, "info", "exclude"), path.join(temporary, "info", "exclude"));
    const config = JSON.stringify(path.join(common, "config").split(path.sep).join("/"));
    fs.writeFileSync(path.join(temporary, "config"), `[include]\n\tpath = ${config}\n`);
    const nullFile = process.platform === "win32" ? "NUL" : "/dev/null";
    const args = [
      `--git-dir=${gitDir}`,
      `--work-tree=${root}`,
      `--attr-source=${emptyTree(common)}`,
      "-c",
      `core.attributesFile=${nullFile}`,
      "-c",
      "core.autocrlf=false",
    ];
    const environment = {
      GIT_COMMON_DIR: temporary,
      GIT_OBJECT_DIRECTORY: path.join(common, "objects"),
      GIT_ATTR_NOSYSTEM: "1",
    };
    return run(args, environment, { gitDir, common });
  } finally {
    removeTemporaryFolder(temporary);
  }
}

// Node 14.14 and later remove a folder and its files in one call. The VS Code extension can run this on Node 12,
// which can't, so there it removes each file and then the folder.
function removeTemporaryFolder(folder) {
  const { rmSync } = fs;
  try {
    if (rmSync) {
      rmSync(folder, { recursive: true, force: true });
      return;
    }
    for (const name of fs.readdirSync(folder)) {
      const entry = path.join(folder, name);
      if (fs.lstatSync(entry).isDirectory()) removeTemporaryFolder(entry);
      else fs.unlinkSync(entry);
    }
    fs.rmdirSync(folder);
  } catch {
    // A leftover temporary folder is harmless; never fail the check over it.
  }
}

function commitStatus(root, place, pathspecs, untracked) {
  const list = (prefix, environment, directories) => {
    const status = runGitBefore(
      place.budget.checkDeadline,
      [
        ...prefix,
        "status",
        "--porcelain=v2",
        "--branch",
        "--no-ahead-behind",
        "--no-renames",
        "--ignore-submodules=all",
        "-z",
        ...(untracked ? ["-uall", "--ignored=traditional"] : ["-uno"]),
        "--",
        ...pathspecs,
      ],
      place,
      environment,
    );
    if (status?.error || status?.status !== 0) return null;
    const files = new Map();
    let unborn = false;
    for (const entry of status.stdout.split("\0")) {
      if (entry === "# branch.oid (initial)") unborn = true;
      if (entry.startsWith("? ") || entry.startsWith("! ")) {
        const file = entry.slice(2);
        files.set(file, { ...files.get(file), tracked: false, ignored: entry[0] === "!", disk: "?" });
      }
      const ordinary = /^1 (\S)(\S) \S+ (\S+) (\S+) (\S+) (\S+) (\S+) ([\s\S]+)$/.exec(entry);
      if (ordinary) {
        const [, staged, disk, headMode, indexMode, , head, index, file] = ordinary;
        files.set(file, {
          tracked: indexMode !== "000000",
          head: headMode === "000000" ? null : head,
          index: indexMode === "000000" ? null : index,
          staged: indexMode !== "000000" && staged !== ".",
          disk,
        });
      }
      if (entry.startsWith("u ")) return null;
    }
    return { files, unborn, ...directories };
  };
  return withoutAttributes(root, list);
}

// A plain commit, or one preceded only by mixed resets, needs just the staged changes.
function stagedStatus(root, place, pathspecs) {
  const result = runGitBefore(
    place.budget.checkDeadline,
    [
      "diff",
      "--cached",
      "--raw",
      "--no-relative",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "-z",
      "--",
      ...pathspecs,
    ],
    place,
  );
  if (result?.error || result?.status !== 0) return null;
  const files = new Map();
  const records = result.stdout.split("\0");
  for (let i = 0; i + 1 < records.length; i += 2) {
    const match = /^:(\S+) (\S+) (\S+) (\S+) ([ACDMRTU])$/.exec(records[i]);
    if (!match || match[5] === "U") return null;
    const [, headMode, indexMode, head, index] = match;
    files.set(records[i + 1], {
      head: headMode !== "000000" && head,
      index: indexMode !== "000000" && index,
      staged: indexMode !== "000000",
      tracked: indexMode !== "000000",
    });
  }
  return { files, ...gitDirectories(root) };
}

module.exports = { gitFolder, commitStatus, stagedStatus, SECRET_SPECS };
