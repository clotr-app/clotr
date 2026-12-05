// How the engine is built and released on its own, and the diff against its last release.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// ---------- The bundle from the engine's files alone ----------
// The engine releases on its own, before the extension, so its bundle has to build from the engine's files alone.
// tools/engine-bundle.js reads the extension's list (extension/extension-files.js) only for Clotr for Windows'
// scan parts, which the plain bundle never carries.
{
  const { execFileSync } = require("node:child_process");

  const ROOT = path.join(__dirname, "..", "..");
  const { parts, build } = require("../../tools/engine-bundle.js");

  // What the plain bundle reads: the two tools, the engine's number and list, and the bundle's own parts.
  const ENGINE_FILES = [
    "tools/engine-bundle.js",
    "tools/engine-files.js",
    "apps/engine/package.json",
    "extension/engine/files.js",
    ...parts(),
  ];

  function copyInto(dir, files) {
    for (const file of files) {
      fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
    }
  }

  test("the bundle builds from the engine's files alone, with no extension/extension-files.js", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-bundle-alone-"));
    try {
      copyInto(dir, ENGINE_FILES);
      assert.equal(fs.existsSync(path.join(dir, "extension", "extension-files.js")), false);

      const out = path.join(dir, "out", "clotr-engine.js");
      execFileSync(process.execPath, [path.join(dir, "tools", "engine-bundle.js"), "--out", out], { stdio: "pipe" });
      assert.ok(fs.readFileSync(out, "utf8") === build().text, "the bundle built alone isn't the one built here");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

// ---------- The release workflow ----------
{
  const ROOT = path.join(__dirname, "..", "..");

  test("the engine's npm publish runs only by hand, from an engine tag, and publishes with provenance", () => {
    const overlay = path.join(ROOT, "public", ".github", "workflows");
    const wfDir = fs.existsSync(overlay) ? overlay : path.join(ROOT, ".github", "workflows");
    const wf = fs.readFileSync(path.join(wfDir, "publish-engine.yml"), "utf8");
    const triggers = /^on:\n((?:[ ]+.*\n)+)/m.exec(wf)?.[1];
    assert.equal(triggers, "  workflow_dispatch:\n");
    assert.match(wf, /^permissions:\s*\n\s+contents: read/m);
    for (const [, use] of wf.matchAll(/uses:\s*([^\s#]+)/g)) assert.match(use, /@[0-9a-f]{40}$/);
    assert.match(wf, /persist-credentials: false/);
    const idTokens = [...wf.matchAll(/^(\s*)id-token: write/gm)];
    assert.equal(idTokens.length, 1);
    assert.ok(idTokens[0][1].length >= 6, "only the publish job gets an ID token");
    assert.match(wf, /refs\/tags\/engine-v\*\)/);
    assert.doesNotMatch(wf, /refs\/tags\/v\*/);
    assert.match(wf, /^\s+environment:\n\s+name: npm\n/m);
    // The engine's package stays private in the source. This run tests it that way, takes the flag off, then publishes
    // its own copy without running those scripts again.
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, "apps", "engine", "package.json"), "utf8")).private, true);
    const order = [
      "run: npm test",
      "run: npm pack --dry-run",
      "run: npm pkg delete private",
      "npm publish --provenance --access public --ignore-scripts",
    ].map((step) => wf.indexOf(step));
    assert.ok(
      order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])),
      `steps out of order: ${order}`,
    );
  });
}

// ---------- engine-diff ----------
{
  const { execFileSync, spawnSync } = require("child_process");

  const ROOT = path.join(__dirname, "..", "..");
  const TOOL = path.join(ROOT, "tools", "engine-diff.js");
  // Values go into the generated files as JSON, with the characters that could end a script or a line escaped too.
  const CODE_ESCAPES = {
    "<": "\\u003C",
    ">": "\\u003E",
    "/": "\\u002F",
    "\u2028": "\\u2028",
    "\u2029": "\\u2029",
  };
  const literal = (value) => JSON.stringify(value).replace(/[<>/\u2028\u2029]/g, (c) => CODE_ESCAPES[c]);
  const engineDiff = fs.existsSync(TOOL) ? require(TOOL) : null;
  const { labelProbeRows, parseArgs } = engineDiff || {};

  function toolTest(name, fn) {
    if (engineDiff) test(name, fn);
  }

  function fixture(t, text, match, replacement = match, { baseKind = "phone_number", newKind = baseKind } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-engine-diff-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const write = (file, contents) => {
      const target = path.join(dir, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents);
    };
    const git = (...args) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    write(
      "extension/patterns.js",
      `globalThis.Clotr = { PATTERNS: [{ id: ${literal(baseKind)}, name: ${literal(baseKind)} }] };\n`,
    );
    const detector = (value, kind) => `globalThis.Clotr.detect = (text) => text.includes(${literal(match)}) ? [{
    id: ${literal(kind)}, name: ${literal(kind)}, severity: "medium", matches: [${literal(value)}]
  }] : [];\n`;
    write("extension/detector.js", detector(match, baseKind));
    write(
      "extension/decide.js",
      `globalThis.Clotr.mask = (value) => value.length <= 8 ? "•".repeat(value.length) : value.slice(0, 4) + "…" + value.slice(-2);\n`,
    );
    write("tests/corpus/normal-messages.txt", `# Made-up message\n---\n${text}\n`);
    write("tools/engine-diff-allow.json", "[]\n");
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("add", "extension");
    git("commit", "-q", "-m", "Create the base engine");
    write("extension/detector.js", detector(replacement, newKind));
    return { dir, write };
  }

  function run(dir) {
    return spawnSync(process.execPath, [TOOL, "--base", "HEAD"], { cwd: dir, encoding: "utf8" });
  }

  toolTest("a silenced finding exits 1 and names its corpus row", (t) => {
    const sample = "555-555-0194";
    const { dir, write } = fixture(t, `Emergency contacts: ${sample}`, sample);
    write("extension/detector.js", "globalThis.Clotr.detect = () => [];\n");

    const result = run(dir);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /normal-messages\.txt #1 phone_number/);
    assert.match(result.stdout, /555-…94/);
  });

  toolTest("an allowance requires and prints its reason", (t) => {
    const sample = "555-555-0194";
    const { dir, write } = fixture(t, `Emergency contacts: ${sample}`, sample);
    write("extension/detector.js", "globalThis.Clotr.detect = () => [];\n");
    write(
      "tools/engine-diff-allow.json",
      `${JSON.stringify([{ corpus: "normal-messages.txt", row: 1, kind: "phone_number", reason: "a false alarm removed deliberately" }], null, 2)}\n`,
    );

    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /allowed: a false alarm removed deliberately/);
  });

  toolTest("a changed span is reported without failing", (t) => {
    const sample = "555-555-0194";
    const { dir } = fixture(t, `Phone: ${sample}`, sample, "555-555-019");

    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /span changes:/);
    assert.match(result.stdout, /555-…94 → 555-…19/);
  });

  toolTest("a kind change at the same span is reported as renamed", (t) => {
    const sample = "same-span-value";
    const { dir } = fixture(t, `key: ${sample}`, sample, sample, {
      baseKind: "password",
      newKind: "developer_token",
    });

    const result = run(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /renamed:/);
    assert.match(result.stdout, /password \u2192 developer_token \(same\u2026ue\)/);
    assert.ok(result.stdout.includes("silenced:\n  (none)"));
    assert.match(result.stdout, /summary: 0 silenced \(0 unallowed, 0 allowed\), 1 renamed, 0 new, 0 span changes/);
  });

  toolTest("the default label probe samples 40 seeded words and full mode keeps the whole list", () => {
    const text = Array.from({ length: 200 }, (_, index) => `candidate${index}ts`).join(" ");
    const rows = [{ text }];
    const engine = { clotr: { PATTERNS: [], BANDAGE_WORDS: {} }, rules: "" };
    const sample = labelProbeRows(engine, engine, rows);
    const repeated = labelProbeRows(engine, engine, rows);
    const full = labelProbeRows(engine, engine, rows, { full: true });
    const labels = (probeRows) => new Set(probeRows.map((row) => row.text.slice(0, row.text.indexOf(":"))));
    const sampleLabels = labels(sample);
    const fullLabels = labels(full);

    assert.equal(parseArgs([]).full, false);
    assert.equal(parseArgs(["--full"]).full, true);
    assert.deepEqual(sample, repeated);
    assert.equal(sampleLabels.size, 40);
    assert.ok(fullLabels.size > sampleLabels.size);
    assert.ok([...sampleLabels].every((word) => fullLabels.has(word)));
  });

  toolTest("a finding row prints a masked made-up key", (t) => {
    const sample = "AKIAIOSFODNN7EXAMPLE";
    const { dir, write } = fixture(t, `key: ${sample}`, sample);
    write("extension/detector.js", "globalThis.Clotr.detect = () => [];\n");

    const result = run(dir);
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stdout, new RegExp(sample));
    assert.match(result.stdout, /AKIA…LE/);
  });
}
