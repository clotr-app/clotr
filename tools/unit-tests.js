#!/usr/bin/env node
// Picks the unit tests a pull request runs, from the files it changes. `npm test` still runs all of them.
//
//   guard   Guard's tests and the MCP server's, over half of the time
//   engine  what the engine finds and how fast, about a third of the time
//   rest    everything else, from the rule tests to the extension's and the editor plugins'. Always runs
//
// Guard and the engine's group are skipped only when every changed file is one that group is known never to read
// (UNRELATED). A file nobody thought of, like one in a new folder, runs both, and so does anything unclear.
//
// Reading isn't the only way to depend on a file. A test that only checks a file exists breaks when the file is renamed
// or deleted, so a check like that on a file from the lists below belongs in tests/docs-links.test.js, which always
// runs.
//
//   node tools/unit-tests.js --merge                  in CI: prints guard=true|false and engine=true|false for what
//                                                     a merge commit brings, and appends them to $GITHUB_OUTPUT
//   node tools/unit-tests.js --all                    the same, with both true
//   node tools/unit-tests.js --group guard [--shard 1/2]   runs one group, or one part of it
//   node tools/unit-tests.js <base>                   runs the ones picked for this branch, since it left <base>
"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { mergeFiles, branchFiles } = require("./browser-checks.js");

const ROOT = path.join(__dirname, "..");
const FOLDERS = ["tests", "tests/engine"];

// These three read files from every product, so they stay in the rest, and they take seconds.
const READ_EVERYTHING = /^tests\/engine\/(bundle|hosts|interface)\.test\.js$/;

function groupOf(test) {
  if (READ_EVERYTHING.test(test)) return "rest";
  if (/^tests\/(guard[^/]*|mcp)\.test\.js$/.test(test)) return "guard";
  if (/^tests\/(engine[-/]|patterns|false-alarms|fuzz|work-meter)[^/]*\.test\.js$/.test(test)) return "engine";
  return "rest";
}

// Files neither group reads or looks for. extension/engine/, the Spanish words and the few extension files the engine
// package carries aren't here, because Guard and the engine are built from them.
const UNRELATED_TO_BOTH = [
  /^docs\//,
  /^changes\//,
  /^(?!CONTRIBUTING\.md$)[A-Z_-]+\.md$/,
  /^\.github\/(ISSUE_TEMPLATE\/|[^/]+$)/,
  /^apps\/vscode\//,
  /^apps\/jetbrains\/(?!README\.md$)/,
  /^extension\/(background|clotr-pages|fonts|icons|on-websites|one-clotr|page-parts|popup|sites-and-policy)\//,
  /^extension\/(background|extension-files)\.js$/,
  /^extension\/[^/]+\.(json|md)$/,
  /^tests\/(e2e\/|(fake-email-box|fake-page|load-vscode-extension)\.js$)/,
];
const UNRELATED = {
  guard: UNRELATED_TO_BOTH,
  engine: [
    ...UNRELATED_TO_BOTH,
    /^CONTRIBUTING\.md$/,
    /^\.github\/workflows\/(?!test\.yml$)/,
    /^apps\/(guard|mcp)\//,
    /^apps\/jetbrains\/README\.md$/,
    /^tests\/(guard-[^/]*|clotrignore-vectors\.txt|fixtures\/guard-.*)$/,
  ],
};

function needs(group, files) {
  if (!Array.isArray(files) || !files.length) return true;
  return files.some((name) => {
    const file = name.replace(/\\/g, "/");
    if (/^tests\/(engine\/)?[^/]+\.test\.js$/.test(file)) return groupOf(file) === group;
    return !UNRELATED[group].some((pattern) => pattern.test(file));
  });
}

function testFiles(group) {
  const all = FOLDERS.flatMap((folder) =>
    fs
      .readdirSync(path.join(ROOT, folder))
      .filter((name) => name.endsWith(".test.js"))
      .map((name) => `${folder}/${name}`),
  );
  return all.filter((test) => groupOf(test) === group).sort();
}

function run(group, shard) {
  const files = testFiles(group);
  console.log(`${group}: ${files.length} test files${shard ? `, part ${shard}` : ""}`);
  // One file at a time, as npm test does, since some tests time themselves.
  const args = ["--test", "--test-reporter=dot", "--test-concurrency=1"];
  if (shard) args.push(`--test-shard=${shard}`);
  return spawnSync(process.execPath, [...args, ...files], { cwd: ROOT, stdio: "inherit" }).status === 0;
}

function pick(readFiles) {
  let files = null;
  try {
    files = readFiles();
  } catch (err) {
    console.log(`can't tell what changed (${err.message.split("\n")[0]}), so every unit test runs`);
  }
  return { guard: needs("guard", files), engine: needs("engine", files) };
}

function main(args) {
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  if (args.includes("--group")) {
    const group = value("--group");
    if (!["guard", "engine", "rest"].includes(group)) throw new Error(`no group named ${group}`);
    if (!run(group, value("--shard"))) process.exitCode = 1;
    return;
  }
  if (args.includes("--merge") || args.includes("--all")) {
    const picked = args.includes("--all") ? { guard: true, engine: true } : pick(mergeFiles);
    const lines = `guard=${picked.guard}\nengine=${picked.engine}\n`;
    process.stdout.write(lines);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines);
    return;
  }
  const picked = pick(() => branchFiles(args[0] || "origin/main"));
  const groups = ["rest", ...["guard", "engine"].filter((group) => picked[group])];
  const failed = groups.filter((group) => !run(group));
  if (failed.length) process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { FOLDERS, UNRELATED, groupOf, needs, testFiles };
