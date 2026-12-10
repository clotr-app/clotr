// Long odd text that made one of the shell or tool checks' patterns retry from every place it could start,
// so a single check ran for seconds: past the hook's time limit, a read ran unchecked. Each crafted input
// below must now finish well inside a second, and the real globs it guards must still count as globs. The
// everyday shapes these patterns read are covered by the other guard tests. Made-up values only.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const GUARD_ENGINE = path.join(__dirname, "..", "apps", "guard", "dist", "clotr-engine.js");
if (!fs.existsSync(GUARD_ENGINE)) {
  const { build } = require("../tools/engine-bundle.js");
  fs.mkdirSync(path.dirname(GUARD_ENGINE), { recursive: true });
  fs.writeFileSync(GUARD_ENGINE, build().text);
}
const { inspectShell } = require("../apps/guard/lib/shell-checks/shell-check.js");
const { inspectTool, inspectRead } = require("../apps/guard/lib/hooks/file-read-check.js");
const { namedReadPaths } = require("../apps/guard/lib/hooks/file-read-tools.js");

// ---------- Helpers ----------

const LONG = 100 * 1024;
const MOST_MS = 1000;

function longRun(piece, length = LONG) {
  return piece.repeat(Math.ceil(length / piece.length));
}

function emptyFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-slow-patterns-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// How long one check takes, after a short run of the same shape so the first-run cost isn't counted.
function timed(check, makeInput) {
  check(makeInput(300));
  const started = process.hrtime.bigint();
  check(makeInput(LONG));
  return Number(process.hrtime.bigint() - started) / 1e6;
}

function shellCheck(cwd) {
  return (command) => inspectShell("claude", { tool_name: "Bash", tool_input: { command, cwd } }, { cwd });
}

// ---------- Tool calls ----------

test("a file read with a long run of `{{,` in another field finishes in time", (t) => {
  const cwd = emptyFolder(t);
  const read = (note) =>
    inspectTool(
      "claude",
      { tool_name: "mcp__fs__read_file", tool_input: { path: "notes/readme.txt", note }, cwd },
      { cwd },
    );
  // Ten kilobytes took over twenty seconds.
  const ms = timed(read, (length) => longRun("{{,", length / 10));
  assert.ok(ms < MOST_MS, `took ${ms.toFixed(0)} ms`);
});

// A `[` with no `]` after it once read to the end from every `[`: 300 KB took about 30 seconds.
const BRACKET_RUNS = {
  "a file read with a long run of `[` in another field finishes in time": "[",
  "a file read with a long run of `[a` in another field finishes in time": "[a",
};

for (const [name, piece] of Object.entries(BRACKET_RUNS)) {
  test(name, (t) => {
    const cwd = emptyFolder(t);
    const read = (note) =>
      inspectTool(
        "claude",
        { tool_name: "mcp__fs__read_file", tool_input: { path: "notes/readme.txt", note }, cwd },
        { cwd },
      );
    const ms = timed(read, (length) => longRun(piece, length));
    assert.ok(ms < MOST_MS, `took ${ms.toFixed(0)} ms`);
  });
}

test("brace globs still count as globs, and a plain name doesn't", () => {
  const found = (value) => namedReadPaths({ paths: [value] }).map((item) => item.path);
  assert.deepEqual(found("src/{a,b}/*.env"), []);
  assert.deepEqual(found("src/{a,b}/.env"), []);
  assert.deepEqual(found("{.env,.env.local}"), []);
  assert.deepEqual(found("{a,{b}"), []);
  assert.deepEqual(found("src/{a}/.env"), ["src/{a}/.env"]);
  assert.deepEqual(found("src/a,b}/.env"), ["src/a,b}/.env"]);
  assert.deepEqual(found("[a]/.env"), []);
  assert.deepEqual(found("notes[1].txt"), []);
  assert.deepEqual(found("src/[[ab]/.env"), []);
  assert.deepEqual(found("notes[1.txt"), ["notes[1.txt"]);
});

test("a search filter of many `*` then a slash finishes in time", (t) => {
  const cwd = emptyFolder(t);
  const search = (glob) =>
    inspectRead(
      "claude",
      { tool_name: "Grep", tool_input: { pattern: "x", output_mode: "content", glob }, cwd },
      { cwd },
    );
  // Past the filter count, each filter is read by its text alone.
  const ms = timed(search, (length) => [...Array(100001).fill("a"), `${longRun("*", length)}/`]);
  assert.ok(ms < MOST_MS * 2, `took ${ms.toFixed(0)} ms`);
});

// ---------- Shell commands ----------

const SHELL_SHAPES = {
  "a written file's name of many dots": (length) => `cat > ${longRun(".", length)}x <<'EOF'\nhello\nEOF`,
  "git add with many tabs and a lone carriage return": (length) =>
    `cat > notes.txt <<'EOF'\nhello\nEOF\ngit add${longRun("\t", length)}\rx`,
  "find's shell with a long run of c": (length) => `find . -exec sh -${longRun("c", length)}! {} ;`,
  "tar with a long run of t": (length) => `tar -t${longRun("t", length)}! -T list.txt`,
  "a program name with many dots": (length) => `perl${longRun(".", length)}x -e 1 .env`,
  "an awk program with many tabs": (length) => `ls | awk '{print${longRun("\t", length)}x' | xargs cat`,
};

for (const [shape, makeCommand] of Object.entries(SHELL_SHAPES)) {
  test(`${shape} finishes in time`, (t) => {
    const ms = timed(shellCheck(emptyFolder(t)), makeCommand);
    assert.ok(ms < MOST_MS, `took ${ms.toFixed(0)} ms`);
  });
}
