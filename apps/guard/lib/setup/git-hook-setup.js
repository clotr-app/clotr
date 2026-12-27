"use strict";
/* global require, module, process */

const fs = require("fs");
const path = require("path");
const { GIT_TIMEOUT_MS, GUARD_SCRIPT } = require("../limits-and-messages.js");
const { removeFile, atomicWriteFile, readConfigFile, assertNoSymlinkComponents } = require("../safe-file-writes.js");
const { gitOutside, runGit, gitRoot } = require("../git-repository.js");
const { spawnQuietGit } = require("../quiet-git.js");
const { shellQuote, nodeCommand } = require("./hook-command-writer.js");

// ---------- The Git hook ----------

// Setup's own lines in the hook. Guard 0.1.4 blamed PATH when its node was gone, though the hook
// names a full path.
const GUARD_MISSING =
  "Clotr Guard wasn't found, so this commit wasn't checked. Set up Clotr's Git check again to fix it.";
const NODE_MISSING =
  "Clotr Guard couldn't run because the node it was set up with is gone, so this commit wasn't checked. Set up Clotr's Git check again to fix it.";
const NODE_MISSING_0_1_4 = "Clotr Guard couldn't run because node isn't on PATH, so this commit wasn't checked.";
// The line that runs Guard: a quoted node, the quoted script, then commit-check and the option setup carried.
const QUOTED = String.raw`'((?:[^']|'\\'')*)'`;
const GUARD_LINE = new RegExp(
  String.raw`^  ${QUOTED} '((?:[^']|'\\'')*clotr-guard\.js)' commit-check( --personal-details)?$`,
  "m",
);

function unquote(value) {
  return value.replace(/'\\''/g, "'");
}

// The Guard script a pre-commit hook written by setup runs, or null for any other hook.
function gitHookScript(hook) {
  const text = `${hook}`;
  const scriptName = "clotr-guard.js";
  let start = text.indexOf("'");
  if (start === -1) return null;
  // Anchor each check at the next quote. An escaped quote stays inside the same path.
  for (let end = text.indexOf("'", start + 1); end !== -1; end = text.indexOf("'", end + 1)) {
    if (text.startsWith("'\\''", end)) {
      end += 3;
      continue;
    }
    if (
      end - start > scriptName.length &&
      text.endsWith(scriptName, end) &&
      text.startsWith(" commit-check", end + 1)
    ) {
      return unquote(text.slice(start + 1, end));
    }
    start = end;
  }
  return null;
}

function isClotrGitHook(text) {
  return gitHookScript(text) !== null || text.includes("clotr-guard commit-check");
}

// The node, script and option of a hook that is setup's own text, byte for byte apart from those three,
// as this Guard or 0.1.4 writes it. Any node counts, so a hook whose node an upgrade removed is still
// Clotr's to repair or remove. Null for any other hook, including one the person edited.
// Guard 0.1.4 never wrote the option, but its README told people to add it by hand, so on a 0.1.4 hook
// it's the person's choice and `keepPersonalDetails` says setup keeps it.
function clotrGitHook(text, backup) {
  const match = GUARD_LINE.exec(text);
  if (!match) return null;
  const options = { node: unquote(match[1]), includePersonalDetails: Boolean(match[3]) };
  const cli = unquote(match[2]);
  for (const noNode of [NODE_MISSING, NODE_MISSING_0_1_4]) {
    if (text !== gitHookBody(backup, cli, { ...options, noNode })) continue;
    const keepPersonalDetails = noNode === NODE_MISSING_0_1_4 && options.includePersonalDetails;
    return { cli, ...options, keepPersonalDetails };
  }
  return null;
}

function gitHookBody(backup, cli = GUARD_SCRIPT, options = {}) {
  const { node = nodeCommand(), includePersonalDetails = false, noNode = NODE_MISSING } = options;
  const command = `${shellQuote(node)} ${shellQuote(cli)} commit-check${includePersonalDetails ? " --personal-details" : ""}`;
  // A Guard or node that is gone lets the commit through with a line, rather than refusing every commit
  // until someone finds the hook. The shell answers 127 when it can't start node. Only Clotr's check is
  // skipped, so the hook that was there before still runs.
  return `#!/bin/sh\nif [ -f ${shellQuote(cli)} ]; then\n  ${command}\n  status=$?\n  if [ "$status" -eq 127 ]; then\n    echo ${shellQuote(noNode)} >&2\n  elif [ "$status" -ne 0 ]; then\n    exit "$status"\n  fi\nelse\n  echo ${shellQuote(GUARD_MISSING)} >&2\nfi\nif [ -x ${shellQuote(backup)} ]; then exec ${shellQuote(backup)} "$@"; fi\nexit 0\n`;
}

function gitHookPaths(cwd = process.cwd()) {
  const root = gitRoot(cwd);
  const git = gitOutside([cwd, root, process.cwd()]);
  const configuredHooksPath = spawnQuietGit(git, ["config", "--path", "--get", "core.hooksPath"], {
    cwd: root,
    encoding: "utf8",
    timeout: GIT_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  const commonDirValue = runGit(["rev-parse", "--git-common-dir"], root).trim();
  const commonDir = path.isAbsolute(commonDirValue) ? commonDirValue : path.resolve(root, commonDirValue);
  const standardHooks = path.resolve(commonDir, "hooks");
  if (configuredHooksPath.status === 0) {
    const configured = path.isAbsolute(configuredHooksPath.stdout.trim())
      ? path.resolve(configuredHooksPath.stdout.trim())
      : path.resolve(root, configuredHooksPath.stdout.trim());
    if (configured !== standardHooks) throw new Error("custom-hooks-path");
  }
  const hook = path.join(standardHooks, "pre-commit");
  return { root, commonDir, hook, backup: `${hook}.clotr-guard.bak` };
}

// With `keepOptions`, as the command line asks, a hook set up with personal details keeps them, unless
// `noPersonalDetails` turns them off.
function setupGit({
  cwd = process.cwd(),
  remove = false,
  dryRun = false,
  includePersonalDetails = false,
  noPersonalDetails = false,
  keepOptions = false,
} = {}) {
  const { commonDir, hook, backup } = gitHookPaths(cwd);
  const commonStat = fs.lstatSync(commonDir);
  if (!commonStat.isDirectory() || commonStat.isSymbolicLink()) throw new Error("unsafe-git-hooks-path");
  assertNoSymlinkComponents(commonDir, hook);
  assertNoSymlinkComponents(commonDir, backup);
  const existingFile = readConfigIfThere(hook);
  const backupFile = readConfigIfThere(backup);
  const existing = existingFile?.content ?? null;
  if (remove) return removeGitHook({ hook, backup, existing, backupFile, dryRun });
  const ownHook = existing === null ? null : clotrGitHook(existing, backup);
  const exactClotrHook = ownHook !== null;
  const keptPersonalDetails =
    !includePersonalDetails &&
    !noPersonalDetails &&
    Boolean(ownHook?.keepPersonalDetails || (keepOptions && ownHook?.includePersonalDetails));
  const body = gitHookBody(backup, GUARD_SCRIPT, {
    includePersonalDetails: includePersonalDetails || keptPersonalDetails,
  });
  if (existing !== null && isClotrGitHook(existing)) {
    // Rewrite setup's own hook from an older install path, another node or other options. Other hooks,
    // including one that merely calls Guard or has been edited since setup, keep their text and their backup.
    if (!exactClotrHook || existing === body) return { hook, changed: false, remove: false, keptPersonalDetails };
    if (!dryRun) {
      atomicWriteFile(hook, body, { mode: 0o755 });
      fs.chmodSync(hook, 0o755);
    }
    return { hook, changed: true, remove: false, dryRun, keptPersonalDetails };
  }
  if (!exactClotrHook && backupFile) {
    // A same-named backup is user-owned unless the hook beside it is an exact Clotr hook. Never consume one
    // just because it happens to contain the same bytes as the current hook.
    throw new Error("hook-backup-exists");
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    assertNoSymlinkComponents(commonDir, hook);
    assertNoSymlinkComponents(commonDir, backup);
    if (existingFile && !backupFile) {
      atomicWriteFile(backup, existingFile.content, { mode: existingFile.stat.mode & 0o777 });
    }
    atomicWriteFile(hook, body, { mode: 0o755 });
    fs.chmodSync(hook, 0o755);
  }
  return { hook, changed: true, remove: false, dryRun };
}

// `remove git`. Only Clotr's own hook comes out. A hook the person wrote around the command, or one another
// tool put there after setup, stays, and so does the backup beside it.
function removeGitHook({ hook, backup, existing, backupFile, dryRun }) {
  if (existing !== null && clotrGitHook(existing, backup) === null) {
    return { hook, changed: false, remove: true, kept: true };
  }
  // A preview reports what remove would do and leaves the hook and its backup where they are.
  if (existing !== null && dryRun) return { hook, changed: true, remove: true, dryRun };
  if (existing !== null && backupFile) {
    removeFile(hook, true);
    fs.renameSync(backup, hook);
    return { hook, changed: true, remove: true };
  }
  if (existing !== null) {
    removeFile(hook);
    return { hook, changed: true, remove: true };
  }
  return { hook, changed: false, remove: true };
}

// ---------- Reading config files ----------

// A config file as readConfigFile reads it, or null when there's nothing at the path.
function readConfigIfThere(file) {
  try {
    return readConfigFile(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return null;
}

module.exports = {
  gitHookScript,
  clotrGitHook,
  isClotrGitHook,
  gitHookBody,
  gitHookPaths,
  setupGit,
  readConfigIfThere,
};
