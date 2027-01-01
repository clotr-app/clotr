// CI splits the browser suite across parallel shards (tests/e2e/shards.js, .github/workflows/test.yml). A section
// left out of every shard would quietly stop running in CI; one claimed by two would quietly run twice. Both are
// caught here, by check ID rather than by file name, so the failure names the exact checks a shard edit stranded.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { sections, FLAG_GATED } = require("./e2e/sections.js");
const { SHARDS, sectionsForShard } = require("./e2e/shards.js");
const { runSections, typedValuesIn } = require("./e2e/typed-values.js");

const CHECKS_DIR = path.join(__dirname, "e2e", "checks");
const MANIFEST_FEATURES = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "extension", "manifest.json"), "utf8"),
).clotr_features;

function checkIdsOf(section) {
  const txt = fs.readFileSync(path.join(CHECKS_DIR, `${section}.js`), "utf8");
  return [...txt.matchAll(/\bcheck\(\s*["'`]([^"'`]+)["'`]/g)].map((m) =>
    m[1].includes("${") ? m[1].split("${")[0] : m[1],
  );
}

test("e2e shards: every shard names a section this build actually runs", () => {
  const defaultSections = new Set(sections(CHECKS_DIR, MANIFEST_FEATURES));
  for (const [shard, names] of Object.entries(SHARDS)) {
    for (const name of names) {
      assert.ok(defaultSections.has(name), `shard ${shard} names ${name}, not a default-build section`);
      assert.ok(!FLAG_GATED.includes(name), `shard ${shard} names ${name}, which never runs a check in CI`);
    }
  }
});

test("e2e shards: every check in a default-build section is covered by exactly one shard", () => {
  const defaultSections = sections(CHECKS_DIR, MANIFEST_FEATURES).filter((s) => !FLAG_GATED.includes(s));
  const shardOf = new Map(); // section name -> the shard keys that claim it
  for (const [shard, names] of Object.entries(SHARDS)) {
    for (const name of names) shardOf.set(name, [...(shardOf.get(name) || []), shard]);
  }

  for (const section of defaultSections) {
    const claimedBy = shardOf.get(section) || [];
    const ids = checkIdsOf(section);
    assert.equal(
      claimedBy.length,
      1,
      `${section}.js (checks: ${ids.join(", ") || "none"}) is in ${claimedBy.length} shards` +
        (claimedBy.length ? ` (${claimedBy.join(", ")})` : ""),
    );
  }
});

// Each shard has its own browser profile, so each one has to look for typed text in the storage itself.
test("e2e shards: every shard, the quick one too, checks the storage after each of its sections", async () => {
  for (const shard of [...Object.keys(SHARDS), "quick"]) {
    const names = sectionsForShard(shard);
    for (const leaky of names) {
      let stored = "{}";
      const { problems } = await runSections(names, {
        // The next section clears the storage, the way most checks do.
        runSection: async (name) => (stored = name === leaky ? '{"note":"made-up typed text"}' : "{}"),
        readStorage: async () => stored,
        typed: new Set(["made-up typed text"]),
      });
      assert.deepEqual(problems, [`found in storage after ${leaky}: made-up typed text`], `shard ${shard}`);
    }
  }
});

test("e2e shards: a storage read that fails is a problem, not a pass", async () => {
  const { problems } = await runSections(["01-protection"], {
    runSection: async () => {},
    readStorage: async () => {
      throw new Error("no answer");
    },
    typed: new Set(),
  });
  assert.deepEqual(problems, ["couldn't read the storage after 01-protection: no answer"]);
});

test("e2e shards: a key is found in the storage without the message around it", () => {
  const key = "AKIA4HPQ7XZ2R6TWLJ3N";
  assert.deepEqual(typedValuesIn(`{"x":"${key}"}`, new Set([`my key is ${key}`])), [key]);
  assert.deepEqual(typedValuesIn('{"x":"482"}', new Set(["482"])), []);
});

test("e2e shards: run.js reports the storage check itself, whichever sections it was given", () => {
  const run = fs.readFileSync(path.join(__dirname, "e2e", "run.js"), "utf8");
  assert.match(run, /await runSections\(RUN_SECTIONS,/);
  assert.match(run, /check\("Z1",[^]*?stored\.problems/);
  for (const section of sections(CHECKS_DIR, MANIFEST_FEATURES)) {
    assert.ok(!checkIdsOf(section).includes("Z1"), `${section}.js has Z1, so only its shard would run it`);
  }
});

test("e2e shards: the storage size reported is the most it held, not every look added up", async () => {
  const looks = ["1234567890", "12", "12345"];
  const { size } = await runSections(["a", "b", "c"], {
    runSection: async () => {},
    readStorage: async () => looks.shift(),
    typed: new Set(),
  });
  assert.equal(size, 10);
});
