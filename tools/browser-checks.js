#!/usr/bin/env node
// Picks the browser checks a pull request runs, from the files it changes. The suite loads the extension and nothing
// else, so a change to Guard, the MCP server, an editor plugin or the docs can't make it pass or fail.
//
//   none   nothing the browser loads has changed
//   quick  only the engine's own files changed: the four sections in QUICK (tests/e2e/shards.js) and Firefox. The
//          others wait for the push to main, even ones that read the engine, like the clean link checks
//   full   anything else in the extension, its browser checks, the dependencies or the build. That's every check on the
//          packaged build, which leaves out the pages of features that are switched off
//
// When it can't tell, it says full: a git error, no base, no files, or a commit that isn't a merge.
//
//   node tools/browser-checks.js --merge       in CI: what a merge commit (HEAD) brings to its first parent
//   node tools/browser-checks.js <base>        what this branch changed since it left <base>, uncommitted edits too
//   node tools/browser-checks.js <base> --run  the same, then run those checks here
//
// It prints "level=none|quick|full", and appends it to $GITHUB_OUTPUT when that's set (GitHub Actions).
"use strict";

const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const LEVELS = ["none", "quick", "full"];

// The first rule that matches a file decides it, and a file no rule matches needs no browser.
const RULES = [
  [/^extension\/(.*\/)?README\.md$/, "none"], // never packed
  [/^extension\/engine\//, "quick"], // plain functions with their own tests in Node
  [/^extension\//, "full"],
  [/^tests\/e2e\//, "full"],
  [/^tests\/fixtures\/exports\//, "full"], // Look back's checks read these
  [/^(package(-lock)?\.json|npm-shrinkwrap\.json|\.npmrc)$/, "full"], // the browser driver and axe-core
  [/^tests\/(load-engine|extension-file|extension-source)\.js$/, "full"], // the checks load these
  [/^tools\/(package|engine-files|make-picture-fixtures|coverage|browser-checks)\.js$/, "full"],
  [/^\.github\/workflows\/test\.yml$/, "full"],
];

function levelOf(file) {
  const rule = RULES.find(([pattern]) => pattern.test(file.replace(/\\/g, "/")));
  return rule ? rule[1] : "none";
}

function levelFor(files) {
  if (!Array.isArray(files) || !files.length) return "full";
  return LEVELS[Math.max(...files.map((file) => LEVELS.indexOf(levelOf(file))))];
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

// --no-renames lists a moved file under both names, so moving one out of extension/ still counts.
function changedFiles(range, cwd = ROOT) {
  return git(["diff", "--name-only", "--no-renames", "-z", ...range, "--"], cwd)
    .split("\0")
    .filter(Boolean);
}

function mergeFiles(cwd = ROOT) {
  git(["rev-parse", "--verify", "-q", "HEAD^2"], cwd); // throws unless HEAD is a merge
  return changedFiles(["HEAD^1", "HEAD"], cwd);
}

function branchFiles(base, cwd = ROOT) {
  const fork = git(["merge-base", base, "HEAD"], cwd).trim();
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"], cwd).split("\0").filter(Boolean);
  return [...changedFiles([fork], cwd), ...untracked];
}

// What each level runs. Both use the packaged build, since that's what the stores get.
const COMMANDS = {
  none: [],
  quick: [
    ["run", "test:e2e:packaged", "--", "--shard", "quick"],
    ["run", "test:firefox", "--", "--if-installed"],
  ],
  full: [
    ["run", "test:e2e:packaged"],
    ["run", "test:firefox", "--", "--if-installed"],
  ],
};

function run(level) {
  const failed = COMMANDS[level].filter(
    (args) => spawnSync("npm", args, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32" }).status !== 0,
  );
  return failed.length ? 1 : 0;
}

function main(args) {
  let level = "full";
  try {
    const base = args.find((arg) => !arg.startsWith("--"));
    if (!base && !args.includes("--merge")) throw new Error("name a branch to compare with, like origin/main");
    const files = args.includes("--merge") ? mergeFiles() : branchFiles(base);
    level = levelFor(files);
    console.log(`${files.length} changed file${files.length === 1 ? "" : "s"}`);
  } catch (err) {
    console.log(`can't tell what changed (${err.message.split("\n")[0]}), so every browser check runs`);
  }
  console.log(`level=${level}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `level=${level}\n`);
  if (args.includes("--run")) process.exitCode = run(level);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { LEVELS, RULES, levelOf, levelFor, changedFiles, mergeFiles, branchFiles };
