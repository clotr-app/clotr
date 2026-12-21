"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { build } = require("../apps/vscode/build.js");

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-vscode-guard-"));
const home = path.join(outDir, "home");
test.after(() => {
  const { rmSync } = fs;
  if (rmSync) rmSync(outDir, { recursive: true, force: true });
  else fs.rmdirSync(outDir, { recursive: true });
});
fs.mkdirSync(home);
build({ outDir });

function guard(...args) {
  const result = spawnSync(process.execPath, ["guard/bin/clotr-guard.js", ...args], {
    cwd: outDir,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test("VS Code leaves the MCP server out of Guard", () => {
  assert.equal(fs.existsSync(path.join(outDir, "guard", "bin", "clotr-mcp.js")), false);
  assert.equal(fs.existsSync(path.join(outDir, "guard", "lib", "mcp-server")), false);
});

for (const args of [["mcp"], ["mcp", "--print-config", "claude"], ["setup", "claude", "--mcp", "--dry-run"]]) {
  test(`VS Code's Guard explains how to get the server for ${args.join(" ")}`, () => {
    const { status, stdout, stderr } = guard(...args);
    assert.ok(status > 0);
    assert.equal(stderr, "This copy of Guard doesn't include the MCP server. Run npm install -g clotr-guard.\n");
    assert.equal(stdout, "");
  });
}

test("VS Code's Guard lists hook setup without offering MCP in help", () => {
  const { status, stdout, stderr } = guard("--help");
  assert.equal(status, 0, stderr);
  assert.match(stdout, /clotr-guard setup <tool> \[--project\]/);
  assert.doesNotMatch(stdout, /mcp|--print-config/i);
  assert.equal(stderr, "");
});
