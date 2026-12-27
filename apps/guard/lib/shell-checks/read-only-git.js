"use strict";
/* global require, module, process */

const { gitOutside, gitLateCount } = require("../git-repository.js");
const { SHELL_RIPGREP_MAX_BUFFER } = require("../limits-and-messages.js");
const { spawnQuietGit } = require("../quiet-git.js");
const { unseenLocation } = require("../path-forms/windows-paths.js");

// ---------- Read-only Git runs for the shell checks ----------

// Runs Git in `folder` with `args` and gives spawnSync's result, or null when Git can't be found, or when
// `folder` or a path after `--` is on another computer.
// Git is found outside the project of `folder`, the folder the check runs in (`checkFolder`) and the hook's
// own (see foldersToAvoid), so a `git` file in the project never runs, even after `cd sub` or `git -C sub`.
// A Git that already ran out of time in this check, here or finding the repository, isn't run again: a
// repository whose config Git waits on would make each run wait its whole time.
function runReadOnlyGit(args, folder, timeout, { environment = {}, checkFolder = folder, budget } = {}) {
  if (budget && (budget.gitLate || gitLateCount() > (budget.gitLateBefore ?? 0))) return null;
  const paths = args.includes("--") ? args.slice(args.indexOf("--") + 1) : [];
  if ([".", ...paths].some((each) => unseenLocation(each, folder))) return null;
  let git;
  try {
    git = gitOutside([folder, checkFolder, process.cwd()]);
  } catch {
    return null;
  }
  // Git's own commands for the repository stay off (see quiet-git.js).
  const result = spawnQuietGit(git, args, {
    cwd: folder,
    encoding: "utf8",
    timeout,
    maxBuffer: SHELL_RIPGREP_MAX_BUFFER,
    windowsHide: true,
    env: environment,
  });
  if (budget && result.error?.code === "ETIMEDOUT") budget.gitLate = true;
  return result;
}

module.exports = { runReadOnlyGit };
