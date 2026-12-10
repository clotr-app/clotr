"use strict";
/* global require, module, process */

const { spawnSync, execFileSync } = require("child_process");

// ---------- Git runs that start nothing the repository set up ----------

// A repository's config can name commands Git starts by itself, and a project can commit a folder
// that holds a repository as plain files. Guard only reads, so every Git it starts turns them off:
// the file-system monitor, submodule walks and the pager. A `-c` here also wins over GIT_CONFIG_COUNT.
// The monitor gets an empty value, not `false`: Git 2.25-2.35 reads the value as a program's path,
// so `false` starts whatever `false` is first on PATH, and an empty value starts nothing on any Git.
const QUIET_GIT_ARGS = ["--no-pager", "-c", "core.fsmonitor=", "-c", "submodule.recurse=false", "-c", "core.pager=cat"];

// A partial clone fetches missing objects, and its remote can name a command (`ext::`, `uploadpack`).
// An allowed-protocol list naming no real protocol turns every transport off, whatever the config says.
// No index lock either, so Guard never writes to the repository, and no password prompt.
const QUIET_GIT_ENVIRONMENT = {
  GIT_ALLOW_PROTOCOL: "none",
  GIT_NO_LAZY_FETCH: "1",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_TERMINAL_PROMPT: "0",
};

// The environment a Git start gets: the process's own, the quiet settings, then `extra`.
function quietGitEnvironment(extra = {}) {
  return { ...process.env, ...QUIET_GIT_ENVIRONMENT, ...extra };
}

// spawnSync for the Git at the full path `git`, with the quiet arguments ahead of `args`.
function spawnQuietGit(git, args, options = {}) {
  return spawnSync(git, [...QUIET_GIT_ARGS, ...args], { ...options, env: quietGitEnvironment(options.env) });
}

// execFileSync the same way: gives the output, and throws when Git fails.
function execQuietGit(git, args, options = {}) {
  return execFileSync(git, [...QUIET_GIT_ARGS, ...args], { ...options, env: quietGitEnvironment(options.env) });
}

module.exports = { QUIET_GIT_ARGS, QUIET_GIT_ENVIRONMENT, spawnQuietGit, execQuietGit };
