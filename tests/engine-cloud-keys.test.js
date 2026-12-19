// PagerDuty routing keys, Azure Search keys and Azure primary keys are found and covered whole, though their
// names use lookup words (routing, search, primary). Everyday text with the same words stays as it was. Every
// value is made up by tests/fixtures/cloud-key-shapes.js.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("./load-engine.js")("rules", "detect");

const { cloudKeyShapes, EVERYDAY_TEXTS, valueMaker } = require("./fixtures/cloud-key-shapes.js");

const { detect, redact } = globalThis.Clotr;

// ---------- Helpers ----------

function foundValues(text) {
  return detect(text).flatMap((finding) => finding.matches);
}

// Any 8-character run of the secret still in the covered text, with labels, quotes and spaces taken out.
function leftOf(secret, covered) {
  const plain = (text) => text.replace(/\[REDACTED [^\]]*\]/g, "\u0000").replace(/\\[nrt]|[\s"'\\]/g, "");
  const body = plain(secret);
  const rest = plain(covered);
  for (let i = 0; i + 8 <= body.length; i++) {
    if (rest.includes(body.slice(i, i + 8))) return body.slice(i, i + 8);
  }
  return "";
}

function credentialFindings(text) {
  return detect(text).filter((finding) => finding.group === "credentials");
}

// ---------- Each shape is found and covered ----------

const SHAPES = cloudKeyShapes();
const SHAPE_NAMES = {
  routing: "a PagerDuty routing key",
  search: "an Azure Search key",
  cosmos: "a Cosmos DB primary key under its service's name",
  primaryKey: "an Azure primary key under primaryKey",
  portal: "a portal copy with the key after a tab or on the next line under Primary key",
};

for (const [shape, cases] of Object.entries(SHAPES)) {
  test(`${SHAPE_NAMES[shape]} is found and covered whole, each way it is written`, () => {
    assert.ok(cases.length >= 20, `${shape} has ${cases.length} texts`);
    const missed = cases.filter(({ text, value }) => !foundValues(text).includes(value)).map(({ text }) => text);
    assert.deepEqual(missed, []);
    for (const { text, value } of cases) {
      const covered = redact(text, detect(text));
      assert.equal(leftOf(value, covered), "", `${JSON.stringify(text)} -> ${JSON.stringify(covered)}`);
    }
  });
}

// ---------- Everyday text stays quiet ----------

test("everyday text about routing, search and primary keys holds no credential finding", () => {
  assert.ok(EVERYDAY_TEXTS.length >= 40);
  const flagged = EVERYDAY_TEXTS.filter((text) => credentialFindings(text).length > 0);
  assert.deepEqual(flagged, []);
});

test("a hash or a name under a lookup key's name stays quiet", () => {
  const make = valueMaker(1207);
  const hash = make.hex32();
  const texts = [
    `search_key=${hash}`,
    `"searchKey": "${hash}"`,
    `cache_key=${hash}`,
    `partition_key: ${hash}`,
    `routing_key: ${make.search52()}`,
    `ROUTING_KEY=${make.base64of44()}`,
    `search_key: ${make.base64of88()}`,
    "routing_key=orders.created.eu-west-1",
    "Duplicate primary key: " + make.base64of44(),
    `Primary key\t${hash}`,
  ];
  const flagged = texts.filter((text) => credentialFindings(text).length > 0);
  assert.deepEqual(flagged, []);
});

// ---------- Hex under a primary key's name ----------

// An Azure primary key copied from the portal or written in camelCase JSON is mixed-case base64, so a value made
// only of hex digits (MD5, SHA-1, SHA-256) stays quiet there. A snake_case name or a label on the same line keeps
// reading hex as before, since an older 32-hex service key is shown as "Primary key" too.
function hexOf(length, seed) {
  const make = valueMaker(seed);
  let hex = "";
  while (hex.length < length) hex += make.hex32();
  return hex.slice(0, length);
}

const HASHES = [32, 40, 64].flatMap((length) => [hexOf(length, length), hexOf(length, length + 1).toUpperCase()]);
const QUIET_SPELLINGS = [
  (value) => `primaryKey: ${value}`,
  (value) => `"primaryKey": "${value}"`,
  (value) => `primaryKey=${value}`,
  (value) => `Primary key\n${value}`,
  (value) => `Primary key\t${value}`,
  (value) => `Primary Key\r\n${value}`,
  (value) => `{"commit": "${hexOf(40, 7)}", "primaryKey": "${value}"}`,
];
const STILL_READ_SPELLINGS = [
  (value) => `primary_key: ${value}`,
  (value) => `"primary_key": "${value}"`,
  (value) => `PRIMARY_KEY=${value}`,
];

test("a hex hash under camelCase primaryKey or after a Primary key heading stays quiet", () => {
  const flagged = [];
  for (const hash of HASHES) {
    for (const spell of QUIET_SPELLINGS) {
      const text = spell(hash);
      if (credentialFindings(text).length > 0) flagged.push(text);
    }
  }
  assert.deepEqual(flagged, []);
});

test("hex under a snake_case primary key name is still read", () => {
  const missed = [];
  for (const hash of HASHES) {
    for (const spell of STILL_READ_SPELLINGS) {
      const text = spell(hash);
      if (!foundValues(text).includes(hash)) missed.push(text);
    }
  }
  assert.deepEqual(missed, []);
});

// ---------- A routing key that looks like a hash ----------

// A PagerDuty routing key is 32 characters and can be all hex, so it looks exactly like an MD5. No rule on the value's
// shape can tell the two apart, so a routing key's name is what makes it a credential, in every way it's written.
test("a PagerDuty routing key of 32 hex digits is found under each routing name", () => {
  const make = valueMaker(1216);
  const rows = [
    (value) => `routing_key: ${value}`,
    (value) => `routingKey: ${value}`,
    (value) => `PAGERDUTY_ROUTING_KEY=${value}`,
    (value) => `pagerdutyRoutingKey: ${value}`,
    (value) =>
      `curl -X POST https://events.pagerduty.com/v2/enqueue -d '{"routing_key":"${value}","event_action":"trigger"}'`,
  ];
  const missed = [];
  for (const spell of rows) {
    const value = make.hex32();
    const text = spell(value);
    if (!foundValues(text).includes(value)) missed.push(text);
  }
  assert.deepEqual(missed, []);
});

// ---------- A long run of tabs after the heading ----------

function millisecondsFor(text) {
  const start = process.hrtime.bigint();
  detect(text);
  return Number(process.hrtime.bigint() - start) / 1e6;
}

test("a Primary key line followed by 100,000 tabs answers in under 100 ms", () => {
  const texts = [
    "Primary key" + "\t".repeat(100000),
    "Primary key\t" + " ".repeat(100000),
    "Name\tPrimary key" + "\t".repeat(100000) + "x",
    ("Primary key" + "\t".repeat(2000) + "\n").repeat(50),
  ];
  for (const text of texts) {
    // Each text is timed once, since the engine keeps its last answer.
    const took = millisecondsFor(text);
    assert.ok(took < 100, `${JSON.stringify(text.slice(0, 20))}… took ${took.toFixed(0)} ms`);
  }
});
