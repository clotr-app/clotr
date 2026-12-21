"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const childProcess = require("node:child_process");

// Count Git's commands inside the hook. Fixture setup uses execFileSync.
const calls = [];
const spawnSync = childProcess.spawnSync;
childProcess.spawnSync = (program, args, options) => {
  if (/^git(?:\.exe)?$/i.test(path.basename(program))) calls.push(args.slice());
  return spawnSync(program, args, options);
};
const { inspectShell } = require("../apps/guard/bin/clotr-guard.js");
childProcess.spawnSync = spawnSync;

function project(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-commit-query-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => childProcess.execFileSync("git", args, { cwd });
  git("init", "-q");
  fs.writeFileSync(path.join(cwd, "README.md"), "# Demo\n");
  git("add", "README.md");
  git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "fixture");
  fs.writeFileSync(path.join(cwd, ".env"), "APP_TOKEN=made-up\n");
  return { cwd, git };
}

const commands = [
  ["git commit --no-verify -m wip -- README.md", "allow"],
  ["git reset .env && git commit --no-verify -m wip", "allow"],
  ["git add -A && git commit --no-verify -m wip", "block"],
  ["git commit -anm wip", "block"],
];

function check(command, cwd) {
  return inspectShell("claude", { tool_name: "Bash", tool_input: { command, cwd } }).action;
}

for (const [command, expected] of commands) {
  test(`one Git query for ${command}`, (t) => {
    const { cwd, git } = project(t);
    git("add", "-f", ".env");
    calls.length = 0;
    assert.equal(check(command, cwd), expected);
    const verbs = calls.map((args) => args.find((word) => ["diff", "status", "ls-files", "ls-tree"].includes(word)));
    t.diagnostic(`Git queries: ${verbs.join(", ")}`);
    assert.equal(calls.length, 1);
    const paths = calls[0].slice(calls[0].indexOf("--") + 1);
    assert.ok(paths.includes("README.md") || paths.some((arg) => arg.startsWith(":(glob,icase,top)")));
  });
}

test("Git's worktree query never runs a clean filter", (t) => {
  const { cwd, git } = project(t);
  git("add", "-f", ".env");
  git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "secret fixture");
  const index = path.join(cwd, ".git", "index");
  const before = fs.readFileSync(index);
  const marker = path.join(cwd, "filter-ran");
  fs.writeFileSync(path.join(cwd, ".gitattributes"), ".env filter=probe\n");
  fs.writeFileSync(path.join(cwd, ".git", "info", "attributes"), ".env filter=probe\n");
  git("config", "filter.probe.clean", `echo ran > "${marker}"; cat`);
  fs.appendFileSync(path.join(cwd, ".env"), "MORE=made-up\n");
  assert.equal(check("git commit -anm wip", cwd), "allow");
  assert.equal(fs.existsSync(marker), false);
  assert.deepEqual(fs.readFileSync(index), before);
});

test("the worktree query respects Git's local excludes", (t) => {
  const { cwd } = project(t);
  fs.writeFileSync(path.join(cwd, ".git", "info", "exclude"), ".env\n");
  assert.equal(check("git add -A && git commit -nm wip", cwd), "allow");
  assert.equal(check("git add -f .env && git commit -nm wip", cwd), "block");
});

test("a missing named path leaves a path-only commit quiet", (t) => {
  const { cwd, git } = project(t);
  git("add", "-f", ".env");
  assert.equal(check("git commit -nm wip -- .env missing", cwd), "allow");
});

test("a stash hides a newly staged file from a later add", (t) => {
  const { cwd } = project(t);
  assert.equal(check("git add .env && git stash && git add -A && git commit -nm wip", cwd), "allow");
});
