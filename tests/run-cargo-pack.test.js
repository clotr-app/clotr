// The Coding editors checks pack Guard with `npm pack --json`. npm runs Guard's prepack first and a prepack that
// prints puts its lines before the JSON, so the answer is read from the first line that is exactly "[".
// (tools/run-cargo.js runs its command as soon as it loads, so the parsing lives in its own file.)
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { parsePackJson } = require(path.join(__dirname, "..", "apps", "desktop", "tools", "pack-json.js"));

const json = JSON.stringify(
  [{ filename: "clotr-guard-0.1.5.tgz", version: "0.1.5", files: [{ path: "a.js" }] }],
  null,
  2,
);
const answer = { filename: "clotr-guard-0.1.5.tgz", version: "0.1.5" };

function check(info) {
  assert.equal(info.length, 1);
  assert.equal(info[0].filename, answer.filename);
  assert.equal(info[0].version, answer.version);
}

test("plain npm pack output parses", () => {
  check(parsePackJson(json + "\n"));
});

test("a prepack line before the JSON is skipped", () => {
  const stdout = "Clotr engine 1.6.5: apps/guard/dist/clotr-engine.js (1.2 MB)\n" + json + "\n";
  // The old way, JSON.parse on all of stdout, throws on this text.
  assert.throws(() => JSON.parse(stdout), SyntaxError);
  check(parsePackJson(stdout));
});

test("a [Clotr] log line before the JSON is not taken for the start", () => {
  const stdout = "[Clotr] building the engine bundle\r\n" + json.replace(/\n/g, "\r\n") + "\r\n";
  assert.throws(() => JSON.parse(stdout), SyntaxError);
  check(parsePackJson(stdout));
});

test("several log lines before the JSON", () => {
  const stdout = "> prepack\n[Clotr] one\nClotr engine 1.6.5: dist\n" + json + "\n";
  check(parsePackJson(stdout));
});

test("no JSON at all says so", () => {
  assert.throws(() => parsePackJson("[Clotr] only a log line\n"), /no JSON/);
  assert.throws(() => parsePackJson(""), /no JSON/);
});
