// Which browser checks a change needs (tools/browser-checks.js). A wrong "none" would let a broken extension through
// with a green tick, so these hold the rules to what the browser suite really loads.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { RULES, levelOf, levelFor, mergeFiles, branchFiles } = require("../tools/browser-checks.js");
const { SHARDS, QUICK } = require("./e2e/shards.js");

const ROOT = path.join(__dirname, "..");

test("browser checks: Guard, MCP, the editor plugins and docs need none", () => {
  const files = [
    "README.md",
    "docs/architecture.md",
    "apps/guard/lib/secret-files.js",
    "apps/mcp/README.md",
    "apps/vscode/package.json",
    "apps/jetbrains/build.gradle.kts",
    "tests/guard.test.js",
    "extension/README.md",
    ".github/workflows/jetbrains.yml",
  ];
  for (const file of files) assert.equal(levelOf(file), "none", file);
  assert.equal(levelFor(files), "none");
});

test("browser checks: the engine alone needs the quick set, and one extension file makes it full", () => {
  const engine = ["extension/engine/rules/names.js", "apps/engine/CHANGELOG.md", "tests/engine/leaks.test.js"];
  assert.equal(levelFor(engine), "quick");
  assert.equal(levelFor([...engine, "extension/on-websites/content.js"]), "full");
});

test("browser checks: the extension, its checks, the dependencies and this workflow need every check", () => {
  for (const file of [
    "extension/manifest.json",
    "extension/_locales/es/messages.json",
    "extension\\popup\\popup.css",
    "tests/e2e/checks/18-bandage.js",
    "package-lock.json",
    "npm-shrinkwrap.json",
    ".npmrc",
    "tools/package.js",
    "tools/browser-checks.js",
    ".github/workflows/test.yml",
  ]) {
    assert.equal(levelFor([file]), "full", file);
  }
});

test("browser checks: no list of files means every check", () => {
  assert.equal(levelFor([]), "full");
  assert.equal(levelFor(null), "full");
});

// Everything the suite and the packager require, followed file by file.
function loadedFiles() {
  const checks = path.join(__dirname, "e2e", "checks");
  const queue = [
    path.join(__dirname, "e2e", "run.js"),
    path.join(__dirname, "e2e", "firefox.js"),
    path.join(ROOT, "tools", "package.js"),
    ...fs.readdirSync(checks).map((name) => path.join(checks, name)),
  ];
  const seen = new Set();
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!file.endsWith(".js")) continue;
    for (const [, name] of fs.readFileSync(file, "utf8").matchAll(/require\("(\.[^"]+)"\)/g)) {
      queue.push(require.resolve(path.resolve(path.dirname(file), name)));
    }
  }
  return [...seen].map((file) => path.relative(ROOT, file).replace(/\\/g, "/"));
}

test("browser checks: a change to any file the suite loads runs the suite", () => {
  const files = loadedFiles();
  assert.ok(files.length > 40, `only ${files.length} files found`);
  const missed = files.filter((file) => levelOf(file) === "none");
  assert.deepEqual(missed, [], "add these to RULES in tools/browser-checks.js");
});

test("browser checks: every folder and file the rules name is still there", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const files = tracked.split("\0");
  for (const [pattern] of RULES)
    assert.ok(
      files.some((file) => pattern.test(file)),
      `${pattern} matches no file`,
    );
});

test("browser checks: the quick set is part of the full one", () => {
  const full = Object.values(SHARDS).flat();
  for (const section of QUICK) assert.ok(full.includes(section), section);
});

test("browser checks: reads a merge, a branch and a file moved out of the extension", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-browser-checks-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
      {
        cwd: repo,
        stdio: "pipe",
      },
    );
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), text);
  };
  git("init", "-q", "-b", "main");
  write("extension/popup.js", "one\n");
  git("add", ".");
  git("commit", "-qm", "start");
  assert.throws(() => mergeFiles(repo), "a commit that isn't a merge has to run everything");

  git("checkout", "-qb", "work");
  fs.mkdirSync(path.join(repo, "docs"));
  git("mv", "extension/popup.js", "docs/popup.js");
  git("commit", "-qm", "move");
  write("notes.md", "not added yet\n");
  assert.deepEqual(branchFiles("main", repo).sort(), ["docs/popup.js", "extension/popup.js", "notes.md"]);

  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge", "work");
  assert.deepEqual(mergeFiles(repo).sort(), ["docs/popup.js", "extension/popup.js"]);
  assert.equal(levelFor(mergeFiles(repo)), "full");
});
