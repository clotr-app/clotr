"use strict";

// The camelCase step reads a value that names a thing as a name: a key file's relative path, a cluster
// object's generated name, and the names a big config is full of. On these fixed sets it adds nothing,
// and it reads few enough lines that a big config isn't cut short. Every value is made up.

const test = require("node:test");
const assert = require("node:assert/strict");

const { detect } = require("../load-engine.js")("rules", "detect");
const { readCamelNamesAsSnake } = globalThis.ClotrInternal;
const {
  KEY_FILE_ROWS,
  PATH_LINES,
  GENERATED_NAME_LINES,
  EVERYDAY_FILES,
  EVERYDAY_STILL_FOUND,
  NAME_VALUED_CONFIGS,
} = require("../fixtures/camel-name-values.js");

function foundValues(text) {
  detect.forget();
  return new Set(detect(text).flatMap((result) => result.matches));
}

function foundWithStepOff(text) {
  readCamelNamesAsSnake.off = true;
  try {
    return foundValues(text);
  } finally {
    readCamelNamesAsSnake.off = false;
    detect.forget();
  }
}

// The values the step adds to what detect() finds on its own.
function addedByStep(text) {
  const before = foundWithStepOff(text);
  return [...foundValues(text)].filter((value) => !before.has(value));
}

function linesWithAdds(lines) {
  return lines.filter((line) => addedByStep(line).length);
}

// ---------- Key files and generated names ----------

test("a key file's path under a camelCase key setting gets nothing added", () => {
  assert.equal(KEY_FILE_ROWS.length, 20);
  assert.deepEqual(linesWithAdds(KEY_FILE_ROWS), []);
});

test("a path under a camelCase or PascalCase secret setting gets nothing added, in every form", () => {
  assert.equal(PATH_LINES.length, 1360);
  assert.deepEqual(linesWithAdds(PATH_LINES), []);
});

test("a generated Secret or Pod name with a hash suffix gets nothing added, in every form", () => {
  assert.equal(GENERATED_NAME_LINES.length, 765);
  assert.deepEqual(linesWithAdds(GENERATED_NAME_LINES), []);
});

// ---------- Everyday files ----------

test("everyday config files get only a commit id and an SRI digest added", () => {
  const added = new Set();
  for (const body of Object.values(EVERYDAY_FILES)) {
    const texts = [body, ...body.split("\n").filter((line) => line.trim())];
    for (const text of texts) {
      for (const value of addedByStep(text)) added.add(value);
    }
  }
  assert.deepEqual([...added].sort(), [...EVERYDAY_STILL_FOUND].sort());
});

// ---------- Big configs whose values are names ----------

test("a big config whose values are names isn't cut short by the step", () => {
  for (const [label, text] of Object.entries(NAME_VALUED_CONFIGS)) {
    const linesRead = [];
    const results = readCamelNamesAsSnake(text, [], (line) => {
      linesRead.push(line);
      return [];
    });
    assert.equal(Boolean(results.truncated), false, label);
    assert.deepEqual(linesRead, [], label);
  }
});

test("a big config whose values are names gets nothing added", () => {
  for (const [label, text] of Object.entries(NAME_VALUED_CONFIGS)) {
    detect.forget();
    assert.equal(Boolean(detect(text).truncated), false, label);
    assert.deepEqual(addedByStep(text), [], label);
  }
});

// ---------- Still found ----------

// Random keys made of short capitalised chunks, built in parts, under key names that read words as names.
const RANDOM_KEYS = ["Wq7Rz2Kd9L" + "m4Tx8Bv3Np", "Hn4Vx8Qr2Lk7Zw3P" + "m9Tb6Yc1Df5Gs0Aj8Ru2Ke7Xo"];

test("a random key of short capitalised chunks under a camelCase key setting is still found", () => {
  for (const key of RANDOM_KEYS) {
    for (const text of [`{'masterKey': '${key}'}`, `signingKey = "${key}"`, `  SessionKey = "${key}"`]) {
      assert.ok(foundValues(text).has(key), text);
    }
  }
});
