// Which unit tests a pull request needs (tools/unit-tests.js). Skipping too much is the only mistake that matters
// here, so most of these check what still has to run.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { FOLDERS, UNRELATED, groupOf, needs, testFiles } = require("../tools/unit-tests.js");

const ROOT = path.join(__dirname, "..");
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0")
  .filter(Boolean);

const picks = (...files) => ["guard", "engine"].filter((group) => needs(group, files)).join(" ") || "neither";

test("unit tests: each change picks the groups it can affect", () => {
  const cases = {
    "extension/engine/rules/names.js": "guard engine",
    "extension/_locales/es/messages.json": "guard engine",
    "extension/backup.js": "guard engine",
    "apps/engine/host.js": "guard engine",
    "package-lock.json": "guard engine",
    "npm-shrinkwrap.json": "guard engine",
    ".npmrc": "guard engine",
    "tools/unit-tests.js": "guard engine",
    ".github/workflows/test.yml": "guard engine",
    "apps/guard/lib/secret-files.js": "guard",
    "apps/mcp/README.md": "guard",
    "CONTRIBUTING.md": "guard",
    "apps/jetbrains/README.md": "guard",
    "tests/fixtures/guard-commit-review.json": "guard",
    ".github/workflows/jetbrains.yml": "guard", // guard.test.js reads every workflow
    "tests/fake-page.js": "neither",
    "tests/mcp.test.js": "guard",
    "tests/engine/leaks.test.js": "engine",
    "apps/vscode/extension.js": "neither",
    "apps/jetbrains/build.gradle.kts": "neither",
    "extension\\on-websites\\content.js": "neither",
    "tests/rules.test.js": "neither",
    "docs/architecture.md": "neither",
    "README.md": "neither",
  };
  for (const [file, expected] of Object.entries(cases)) assert.equal(picks(file), expected, file);
  assert.equal(picks("README.md", "apps/guard/package.json"), "guard");
});

test("unit tests: a new folder, or no list of files, runs everything", () => {
  assert.equal(picks("apps/something-new/index.js"), "guard engine");
  assert.equal(picks(), "guard engine");
  assert.equal(needs("guard", null), true);
});

test("unit tests: every test file is in exactly one group, and in a folder the tool reads", () => {
  const all = tracked.filter((file) => /^tests\/.*\.test\.js$/.test(file));
  for (const file of all)
    assert.ok(FOLDERS.includes(path.posix.dirname(file)), `${file} is in no folder npm test runs`);
  const grouped = ["guard", "engine", "rest"].flatMap(testFiles);
  assert.equal(new Set(grouped).size, grouped.length);
  assert.deepEqual(
    all.filter((file) => !grouped.includes(file)),
    [],
  );
  assert.equal(groupOf("tests/something-new.test.js"), "rest");
  assert.equal(groupOf("tests/docs-links.test.js"), "rest", "it checks files the other groups skip");
});

// The engine's list and the Guard package both name files outside extension/engine/, and those must count.
test("unit tests: every file built into the engine or Guard runs both groups", () => {
  const { engineFiles } = require("../tools/engine-files.js");
  const built = [
    ...engineFiles().map((file) => `extension/${file}`),
    "tools/engine-bundle.js",
    "tools/engine-files.js",
  ];
  for (const file of built) assert.equal(picks(file), "guard engine", file);
  const guard = tracked.filter((file) => file.startsWith("apps/guard/"));
  assert.ok(guard.length > 50, `only ${guard.length} Guard files found`);
  assert.ok(needs("guard", guard.slice(0, 1)) && guard.every((file) => needs("guard", [file])));
});

test("unit tests: the skip rules still name files this repo has", () => {
  for (const pattern of UNRELATED.engine) {
    if (String(pattern).includes("changes")) continue; // changelog lines, there only between releases
    assert.ok(
      tracked.some((file) => pattern.test(file)),
      `${pattern} matches no file`,
    );
  }
});
