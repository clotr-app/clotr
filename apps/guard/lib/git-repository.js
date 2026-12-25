"use strict";
/* global require, module, process */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { parseClotrIgnore, readClotrIgnore } = require("./clotrignore.js");
const { MAX_GIT_DIFF_BUFFER, GIT_TIMEOUT_MS } = require("./limits-and-messages.js");
const { pathInside } = require("./safe-file-writes.js");
const { remoteLocation, statsAt, realPathAt, systemRealPath, resolvedPath } = require("./path-forms/windows-paths.js");
const { execQuietGit } = require("./quiet-git.js");

// Set once a Git call in this process ran out of time, so the hook can say so.
let gitAnsweredLate = false;
// How many Git calls in this process ran out of time, so a check can tell whether one of its own did.
let gitLateTimes = 0;

// `lookups`, when given, is an object whose `count` goes up by one for each disk lookup made: one or more for each PATH
// folder until the executable is found, so a long PATH costs more.
function executableOnPath(name, cwd, env = process.env, platform = process.platform, lookups = undefined) {
  const suffixes = platform === "win32" ? [".exe"] : [""];
  const look = () => {
    if (lookups) lookups.count += 1;
  };
  for (const item of (env.PATH || "").split(path.delimiter)) {
    const directory = item.trim().replace(/^"(.*)"$/, "$1");
    if (!directory || !path.isAbsolute(directory)) continue;
    let realDirectory;
    try {
      look();
      realDirectory = fs.realpathSync(directory);
    } catch {
      continue;
    }
    if (pathInside(cwd, realDirectory)) continue;
    for (const suffix of suffixes) {
      try {
        look();
        const executable = fs.realpathSync(path.join(realDirectory, `${name}${suffix}`));
        look();
        if (!fs.statSync(executable).isFile() || pathInside(cwd, executable)) continue;
        if (platform !== "win32") {
          look();
          fs.accessSync(executable, fs.constants.X_OK);
        }
        return executable;
      } catch {
        // Skip missing, inaccessible, or non-executable candidates.
      }
    }
  }
  const error = new Error(`${name} wasn't found on an absolute PATH entry`);
  error.code = "ENOENT";
  error.path = `${name}${platform === "win32" ? ".exe" : ""}`;
  throw error;
}

// ---------- Programs a check starts ----------

// Yarn's temporary bin folder: xfs- and eight or more hex digits.
const YARN_TEMP_BIN = /^xfs-[0-9a-f]{8,}$/;

// Whether a folder is a package's node_modules/.bin, or Yarn's temporary bin folder.
function isPackageBinFolder(directory) {
  const parts = path
    .resolve(directory)
    .split(/[\\/]+/)
    .filter(Boolean);
  const last = parts.length - 1;
  if (YARN_TEMP_BIN.test(parts[last] || "")) return true;
  return parts[last] === ".bin" && parts[last - 1]?.toLowerCase() === "node_modules";
}

// ---------- Which folders are the project ----------

// The folders a program must stay out of, for a check of `folders`: the folder searched or Git runs in,
// the tool call's folder and the hook's own. Each counts with its Git top level, so a bin folder at the
// project's top is passed over when a subfolder is searched. The top level is found by its `.git`, so no
// program runs to find it.
// The home folder, and a folder holding it, count only as themselves. The person's own rg and Git live
// under it (~/.cargo/bin, scoop shims, WinGet Links, a per-user Git), but a git lying in it is passed over.
function foldersToAvoid(folders, lookups) {
  const home = realPathOr(os.homedir());
  const whole = [];
  const itself = [];
  for (const folder of folders) {
    for (const each of [folder, gitTopLevel(folder, lookups)]) {
      if (!each) continue;
      if (pathInside(each, home)) itself.push(each);
      else whole.push(each);
    }
  }
  return { whole, itself };
}

// The nearest folder at or above `folder` holding a `.git` folder or file, or null.
function gitTopLevel(folder, lookups) {
  let current = resolvedPath(folder, process.cwd());
  for (;;) {
    if (lookups) lookups.count += 1;
    if (statsAt(".git", current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function isAvoided(target, avoid) {
  if (avoid.whole.some((folder) => pathInside(folder, target))) return true;
  return avoid.itself.some((folder) => path.relative(folder, target) === "");
}

// ---------- Finding a program outside the project ----------

// Found programs, by name, PATH and the folders they had to stay out of. A walk can ask Git once a file.
const programsFound = new Map();

// The real path of `name` on an absolute PATH folder outside the project (see foldersToAvoid) that isn't a
// node_modules/.bin folder, or null. A program started by bare name is looked for in the folder it runs in
// first on Windows, and a project can ship its own rg.exe or git.exe, so a check never starts one that way.
function programOutside(name, folders, env = process.env, platform = process.platform) {
  const realFolders = folders.filter(Boolean).map((folder) => realPathOr(folder));
  const key = [name, platform, env.PATH || "", os.homedir(), ...realFolders].join("\0");
  if (programsFound.has(key)) return programsFound.get(key);
  const found = findProgramOutside(name, realFolders, env, platform);
  programsFound.set(key, found);
  return found;
}

// programOutside without the cache, counting its disk lookups in `lookups` (see executableOnPath).
function findProgramOutside(name, realFolders, env, platform, lookups = undefined) {
  const avoid = foldersToAvoid(realFolders, lookups);
  for (const item of (env.PATH || "").split(path.delimiter)) {
    const directory = item.trim().replace(/^"(.*)"$/, "$1");
    if (!directory || !path.isAbsolute(directory) || isPackageBinFolder(directory)) continue;
    if (lookups) lookups.count += 1;
    const real = realPathOr(directory, null);
    if (!real || isPackageBinFolder(real) || isAvoided(real, avoid)) continue;
    const program = programIn(name, real, platform, lookups);
    // A link out of a person's folder into the project is passed over too.
    if (!program || isAvoided(program, avoid) || isAvoided(path.dirname(program), avoid)) continue;
    return program;
  }
  return null;
}

// The real path of `name` in `folder`, or null.
function programIn(name, folder, platform, lookups) {
  try {
    return executableOnPath(name, null, { PATH: folder }, platform, lookups);
  } catch {
    return null;
  }
}

// Git's real path outside the project of `folders`, as programOutside finds it. Throws ENOENT without one.
function gitOutside(folders, lookups = undefined) {
  const realFolders = folders.filter(Boolean).map((folder) => realPathOr(folder));
  const git = findProgramOutside("git", realFolders, process.env, process.platform, lookups);
  if (git) return git;
  const error = new Error("git wasn't found on an absolute PATH entry outside the project");
  error.code = "ENOENT";
  error.path = process.platform === "win32" ? "git.exe" : "git";
  throw error;
}

// A path with its links followed, or `fallback` (the path itself unless given) when it can't be.
function realPathOr(target, fallback = target) {
  return realPathAt(target) ?? fallback;
}

// Runs Git and gives its output. Git comes from outside the project of `cwd` and the hook's folder (see
// foldersToAvoid), with the quiet arguments (see quiet-git.js). A Git still running after GIT_TIMEOUT_MS is
// killed, and the call throws with the code ETIMEDOUT.
function runGit(args, cwd = process.cwd(), options = {}) {
  try {
    return execQuietGit(gitOutside([cwd, process.cwd()], options.lookups), args, {
      cwd,
      encoding: options.encoding || "utf8",
      maxBuffer: options.maxBuffer ?? MAX_GIT_DIFF_BUFFER,
      // A failed repository probe (such as MCP started outside a Git project) should stay quiet.
      stdio: options.stdio || "pipe",
      timeout: GIT_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
  } catch (error) {
    if (error.code === "ETIMEDOUT") {
      gitAnsweredLate = true;
      gitLateTimes += 1;
    }
    throw error;
  }
}

function gitWasLate() {
  return gitAnsweredLate;
}

function gitLateCount() {
  return gitLateTimes;
}

function gitRoot(cwd = process.cwd(), lookups = undefined) {
  return runGit(["rev-parse", "--show-toplevel"], cwd, { lookups }).trim();
}

function clotrIgnoreFor(...directories) {
  return clotrIgnoreOnce(directories, new Map());
}

// clotrIgnoreFor for a tool call that reads many files. `asked` keeps each repository's answer, a late Git's
// too, so Git is asked once for each. It's a new Map for every tool call: kept longer, as in the MCP server, it
// would miss an edit to .clotrignore or a new repository.
function clotrIgnoreOnce(directories, asked) {
  for (const directory of directories) {
    // Nothing is looked up in a folder on another computer (see isRemotePath).
    if (!directory || remoteLocation(directory)) continue;
    const start = repositoryStart(directory);
    if (!asked.has(start)) asked.set(start, repositoryIgnore(start));
    const found = asked.get(start);
    if (found) return found;
  }
  return { root: null, config: parseClotrIgnore("") };
}

// The folder to ask Git in for `directory`: the nearest one up from it that holds a `.git` folder or file, or a
// `HEAD`, as a Git folder itself does, or else the drive's top. Git finds the same repository from both. A folder
// whose links can't be followed, or lead to another computer, is asked in itself.
function repositoryStart(directory) {
  let current = systemRealPath(directory);
  if (!current || remoteLocation(current)) return directory;
  for (;;) {
    const parent = path.dirname(current);
    if (parent === current) return current;
    if ([".git", "HEAD"].some((name) => statsAt(name, current))) return current;
    current = parent;
  }
}

// The .clotrignore of the repository `directory` is in, or null outside one. `lookups` (see executableOnPath) counts
// the lookups made finding Git.
function repositoryIgnore(directory, lookups) {
  // Git isn't started in a folder on another computer (see isRemotePath).
  if (!directory || remoteLocation(directory)) return null;
  try {
    const root = gitRoot(directory, lookups);
    return { root, config: readClotrIgnore(root) };
  } catch {
    // A hook outside a repository has no repository ignore file.
    return null;
  }
}

module.exports = {
  executableOnPath,
  isPackageBinFolder,
  programOutside,
  gitOutside,
  gitLateCount,
  runGit,
  gitWasLate,
  gitRoot,
  clotrIgnoreFor,
  clotrIgnoreOnce,
  repositoryIgnore,
};
