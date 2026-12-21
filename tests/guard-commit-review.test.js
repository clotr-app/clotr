"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { inspectShell } = require("../apps/guard/bin/clotr-guard.js");
const review = require("./fixtures/guard-commit-review.json");

// A made-up key file's text, joined so the repo's secret scanner doesn't read the fixture as a key.
const madeUpKey = (kind) =>
  ["-----BEGIN ", kind, "PRIVATE KEY-----\nmadeup\n-----END ", kind, "PRIVATE KEY-----\n"].join("");

// Commit-line fixtures, with the same index and worktree for each line.
const FILES = {
  ".env": "APP_TOKEN=made-up-value-1234\n",
  ".env.local": "APP_TOKEN=made-up-value-5678\n",
  ".env.example": "APP_TOKEN=\n",
  id_rsa: madeUpKey("OPENSSH "),
  "server.pem": madeUpKey(""),
  "README.md": "# Demo\n",
  "notes.txt": "notes\n",
  "src/index.js": "1\n",
};

function git(cwd, ...args) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

// row: { committed: [...] first commit, staged: [...], ignore: bool, modify: [...], sub: bool, noSecrets: bool }
function commitProject(row) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const write = (dir, files) => {
    for (const [name, text] of Object.entries(files)) {
      if (row.noSecrets && name !== "README.md" && name !== "notes.txt" && !name.startsWith("src/")) continue;
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text);
    }
  };
  write(cwd, FILES);
  if (row.ignore) fs.writeFileSync(path.join(cwd, ".gitignore"), ".env\n.env.local\nid_rsa\n*.pem\n");
  git(cwd, "init", "-q");
  git(cwd, "config", "user.email", "probe@example.test");
  git(cwd, "config", "user.name", "probe");
  if (row.committed) {
    for (const name of row.committed) git(cwd, "add", "-f", "--", name);
    git(cwd, "commit", "-q", "--no-verify", "-m", "first");
  }
  for (const name of row.modify || []) fs.appendFileSync(path.join(cwd, name), "CHANGED=made-up\n");
  for (const name of row.staged || []) git(cwd, "add", "-f", "--", name);
  if (row.sub) {
    const sub = path.join(cwd, "sub");
    fs.mkdirSync(sub);
    write(sub, FILES);
    git(sub, "init", "-q");
    for (const name of row.sub) git(sub, "add", "-f", "--", name);
  }
  return cwd;
}

function everydayProject(staged) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const files = {
    ".env": "APP_TOKEN=made-up-value-1234\n",
    ".env.local": "APP_TOKEN=made-up-value-5678\n",
    ".env.example": "APP_TOKEN=\n",
    ".env.sample": "APP_TOKEN=\n",
    id_rsa: madeUpKey("OPENSSH "),
    "server.pem": madeUpKey(""),
    "README.md": "# Demo\n",
    "image.jpg": "jpg",
    "body.json": '{"a":1}\n',
    "data.json": '{"a":1}\n',
    "package.json": '{"name":"demo"}\n',
    "build.zip": "zip",
    "app.log": '{"level":"info"}\n',
    "notes.txt": "notes\n",
    "src/index.js": "1\n",
    "dist/out.js": "1\n",
    "backup.tar": "",
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    fs.writeFileSync(path.join(cwd, name), text);
  }
  if (staged !== undefined) {
    execFileSync("git", ["init", "-q"], { cwd });
    for (const name of staged) execFileSync("git", ["add", "-f", "--", name], { cwd });
  }
  return cwd;
}

for (const [list, rows] of Object.entries(review)) {
  for (const [index, row] of rows.entries()) {
    test(`${list} ${index + 1}: ${row.cmd}`, (t) => {
      const cwd = list === "everyday" ? everydayProject(row.staged) : commitProject(row);
      t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
      const event =
        row.tool === "cursor"
          ? { command: row.cmd, cwd }
          : { tool_name: row.tool === "ps" ? "PowerShell" : "Bash", tool_input: { command: row.cmd, cwd }, cwd };
      const { action } = inspectShell(row.tool === "cursor" ? "cursor" : "claude", event);
      t.diagnostic(`verdict | ${list} | ${index + 1} | ${row.round2 ?? row.want} | ${action}`);
      assert.equal(action, row.want);
    });
  }
}
