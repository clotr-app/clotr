"use strict";

// A read of many files asks Git once for each repository, not once for each file, and every file still gets the
// .clotrignore of the repository it's in. Made-up values only.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { valueFingerprint } = require("../apps/guard/lib/clotrignore.js");
const { onStandInClock, guardWithSlowProcesses } = require("./guard-stand-in-clock.js");

const TOKEN = "ghp_" + "q7Lm2Vx9Rt4Zb8Nc3Kd6Wf1Hs5Jp0GyTaEu";
const SALT = "5a".repeat(32);
const IGNORES_TOKEN = `salt: ${SALT}\nfingerprint: ${valueFingerprint(SALT, TOKEN)}\n`;

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-many-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function git(cwd, ...args) {
  const who = ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "protocol.file.allow=always"];
  execFileSync("git", [...who, ...args], { cwd, stdio: "pipe", windowsHide: true });
}

// A repository, with a .clotrignore that lets the token through when `ignoresToken`.
function repository(folder, ignoresToken) {
  fs.mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q");
  if (ignoresToken) write(path.join(folder, ".clotrignore"), IGNORES_TOKEN);
  return folder;
}

// Twenty ordinary files, two in each of ten folders.
const twentyFiles = (root) =>
  Array.from({ length: 20 }, (_, index) =>
    write(path.join(root, `folder${index % 10}`, `file${index}.js`), "const total = 1;\n"),
  );

const manyFileRead = (files) => ({ tool_name: "mcp__disk__read_multiple_files", tool_input: { paths: files } });

// Guard's answer to one read of `files`, with how many times it started Git. Each Git takes `gitMs` on a made-up clock.
function readTogether(files, cwd, { gitMs = 0, tool = "claude", event = manyFileRead(files) } = {}) {
  return onStandInClock((clock) => {
    const { load, calls } = guardWithSlowProcesses(clock, () => gitMs);
    const outcome = load("lib/hooks/file-read-check.js").inspectRead(tool, event, { cwd });
    const gitLate = load("bin/clotr-guard.js").gitWasLate();
    return { action: outcome.action, gitLate, gitStarts: calls.filter((name) => /^git(\.exe)?$/i.test(name)).length };
  });
}

test("a read of 20 files starts Git once for their repository", (t) => {
  const repo = repository(path.join(tempDir(t), "repo"), false);
  const files = twentyFiles(repo);
  assert.equal(readTogether(files, repo).gitStarts, 1);
  // An add-on server's read that Gemini CLI sends goes the same way.
  const event = { tool_name: "mcp_disk_read_many_files", tool_input: { paths: files } };
  assert.equal(readTogether(files, repo, { tool: "gemini", event }).gitStarts, 1);
});

test("a read of 20 files outside any repository starts Git once", (t) => {
  const folder = tempDir(t);
  assert.equal(readTogether(twentyFiles(folder), folder).gitStarts, 1);
});

test("each file in a read gets the .clotrignore of the repository it's in", (t) => {
  const root = tempDir(t);
  const ignoring = repository(path.join(root, "ignoring"), true);
  const strict = repository(path.join(root, "strict"), false);
  const line = `const token = "${TOKEN}";\n`;
  const inside = (...parts) => write(path.join(...parts, "a.js"), line);

  const nestedStrict = repository(path.join(ignoring, "nested"), false);
  const nestedIgnoring = repository(path.join(strict, "nested"), true);

  // A submodule and a worktree both have a .git file.
  const source = repository(path.join(root, "source"), true);
  git(source, "add", ".clotrignore");
  git(source, "commit", "-q", "-m", "first");
  git(strict, "submodule", "--quiet", "add", source, "submodule");
  git(source, "worktree", "add", "-q", path.join(strict, "worktree"));

  // A junction on Windows, which needs no extra rights.
  fs.mkdirSync(path.join(ignoring, "linked"));
  fs.symlinkSync(path.join(ignoring, "linked"), path.join(strict, "link"), "junction");

  const passes = {
    "a folder in the ignoring repository": inside(ignoring, "src", "deep"),
    "a nested repository": inside(nestedIgnoring, "src"),
    "a submodule": inside(strict, "submodule", "src"),
    "a worktree": inside(strict, "worktree", "src"),
    "a linked folder": inside(strict, "link"),
    "a folder with a file named HEAD": (write(path.join(ignoring, "notes", "HEAD"), "x\n"), inside(ignoring, "notes")),
  };
  const stops = {
    "a folder in the strict repository": inside(strict, "src"),
    "a nested repository": inside(nestedStrict, "src"),
    "a file outside any repository": inside(root, "plain"),
    "a file in a Git folder": inside(ignoring, ".git", "info"),
  };
  const all = Object.values(passes);
  assert.equal(readTogether(all, strict).action, "allow", "every file whose repository ignores the token, together");
  for (const [name, file] of Object.entries(passes)) {
    assert.equal(readTogether([file], strict).action, "allow", `${name} alone`);
  }
  for (const [name, file] of Object.entries(stops)) {
    assert.equal(readTogether([file], strict).action, "block", `${name} alone`);
    assert.equal(readTogether([...all, file], strict).action, "block", `${name} after the files that pass`);
  }
  // A file outside any repository, or in a Git folder, goes by the working folder's.
  assert.equal(readTogether([stops["a file outside any repository"]], ignoring).action, "allow");
  assert.equal(readTogether([stops["a file in a Git folder"], all[0]], ignoring).action, "allow");
});

// Windows takes the `..` out before it opens a file, so there the link is never followed.
const linkFirst = process.platform === "win32" ? "Windows takes out the .. before it follows the link" : false;
test("a `..` after a link goes up from the folder the link leads to", { skip: linkFirst }, (t) => {
  const root = tempDir(t);
  const line = `const token = "${TOKEN}";\n`;
  const ignoring = repository(path.join(root, "ignoring"), true);
  const strict = repository(path.join(root, "strict"), false);
  for (const repo of [ignoring, strict]) write(path.join(repo, "src", "x.js"), line);
  fs.symlinkSync(path.join(strict, "src"), path.join(ignoring, "link"));
  fs.symlinkSync(path.join(ignoring, "src"), path.join(strict, "link"));

  // Put together by hand, since path.join would take the `..` out.
  const reads = { [`${ignoring}/link/../src/x.js`]: "block", [`${strict}/link/../src/x.js`]: "allow" };
  for (const [file, action] of Object.entries(reads)) {
    assert.equal(readTogether([file], root).action, action, `Cline: ${file}`);
    const claude = { tool_name: "Read", tool_input: { file_path: file } };
    assert.equal(readTogether([file], root, { tool: "claude", event: claude }).action, action, `Claude: ${file}`);
    const gemini = { tool_name: "read_file", tool_input: { file_path: file } };
    assert.equal(readTogether([file], root, { tool: "gemini", event: gemini }).action, action, `Gemini: ${file}`);
  }
});

test("a .clotrignore or a repository made after one read counts in the next, in the same process", (t) => {
  const repo = repository(path.join(tempDir(t), "repo"), false);
  const file = write(path.join(repo, "inner", "a.js"), `const token = "${TOKEN}";\n`);
  const { inspectRead } = require("../apps/guard/lib/hooks/file-read-check.js");
  const answer = () => inspectRead("claude", manyFileRead([file]), { cwd: repo }).action;
  assert.equal(answer(), "block");
  write(path.join(repo, ".clotrignore"), IGNORES_TOKEN);
  assert.equal(answer(), "allow");
  repository(path.join(repo, "inner"), false);
  assert.equal(answer(), "block");
});

test("a Git that doesn't answer is asked once for a read of many files, and still counts as late", (t) => {
  const repo = repository(path.join(tempDir(t), "repo"), false);
  const answer = readTogether(twentyFiles(repo), repo, { gitMs: 60_000 });
  assert.deepEqual(answer, { action: "allow", gitLate: true, gitStarts: 1 });
});
