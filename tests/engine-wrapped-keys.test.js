// A key wrapped over two lines is found and covered whole when the line above ends in another key or an ID, and
// after hundreds of log lines that each end in an ID. Every key here is made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("./load-engine.js")("rules", "detect");

const { detect, redact } = globalThis.Clotr;

// ---------- Made-up values ----------

const FIRST_AWS_KEY = "AKIA4HPQ7XZ2R6TWLJ3N";
const SECOND_AWS_KEY = "AKIAW7QK2MZR5TBNX3LD";
const GITHUB_TOKEN = "ghp_" + "Xq7Lm2Vt9Rb4Kc8Np3Hs6Jd1Fw5Gy0Ua7Ee2Io";

// The same log line each time, with a different 16-character hex ID on the end.
function logLines(count) {
  const lines = [];
  for (let i = 0; i < count; i++) {
    const id = (0x3a9f00000000000n + BigInt(i) * 7919n).toString(16).padStart(16, "0");
    lines.push(`2026-12-07T14:00:00.000Z INFO [api] GET /v1/x 200 request_id=${id}`);
  }
  return lines;
}

// ---------- Helpers ----------

// Any 6-character run of the key's random part still in the covered text.
function leftOf(key, covered) {
  const body = key.slice(4);
  for (let i = 0; i + 6 <= body.length; i++) {
    if (covered.includes(body.slice(i, i + 6))) return body.slice(i, i + 6);
  }
  return "";
}

function cover(text) {
  return redact(text, detect(text));
}

// What detect found, with the line breaks a wrapped value keeps taken out.
function foundValues(text) {
  return detect(text).flatMap((finding) => finding.matches.map((match) => match.replace(/\r?\n/g, "")));
}

// ---------- A wrapped key under another key ----------

for (const [name, eol] of [
  ["LF", "\n"],
  ["CRLF", "\r\n"],
]) {
  test(`a key wrapped after its 10th character, under a line ending in another key, is covered whole (${name})`, () => {
    const text = ["x " + FIRST_AWS_KEY, SECOND_AWS_KEY.slice(0, 10), SECOND_AWS_KEY.slice(10)].join(eol);
    assert.ok(foundValues(text).includes(SECOND_AWS_KEY), "the wrapped key is found joined up");
    const covered = cover(text);
    assert.equal(leftOf(FIRST_AWS_KEY, covered), "");
    assert.equal(leftOf(SECOND_AWS_KEY, covered), "");
  });

  test(`a key wrapped after its 10th character, under request_id lines, is covered whole (${name})`, () => {
    const ids = logLines(3).map((line) => line.slice(line.indexOf("request_id=")));
    const text = [...ids, SECOND_AWS_KEY.slice(0, 10), SECOND_AWS_KEY.slice(10)].join(eol);
    assert.ok(foundValues(text).includes(SECOND_AWS_KEY), "the wrapped key is found joined up");
    assert.equal(leftOf(SECOND_AWS_KEY, cover(text)), "");
  });
}

// ---------- A wrapped key after many log lines ----------

for (const count of [299, 300, 301, 302]) {
  for (const label of ["", "GITHUB_TOKEN="]) {
    test(`a token wrapped over two lines after ${count} log lines is covered whole (${label || "bare"})`, () => {
      const token = GITHUB_TOKEN;
      const lines = [...logLines(count), "here is the token:", label + token.slice(0, 20), token.slice(20), "thanks"];
      const covered = cover(lines.join("\n"));
      assert.equal(leftOf(token, covered), "");
    });
  }
}

// ---------- A wrapped key whose next line starts like another key ----------

// Made-up keys wrapped right before another prefix, so the next line starts "AKIA", "ASIA", "AIza" or "npm_".
// Each line is the key's own half, so both are covered.
const PREFIX_WRAPS = [
  ["ghp, then AKIA", "GITHUB_TOKEN=", "ghp_Xq7Lm2Vt9Rb4Kc8N", "AKIAp3Hs6Jd1Fw5Gy0Ua", ""],
  ["bare ghp, then AKIA", "token:\n", "ghp_Rb4Kc8Np3Hs6Jd1F", "AKIAw5Gy0Ua7Ee2Io9Lm", "\nthanks"],
  ["ghp, then AIza", "GITHUB_TOKEN=", "ghp_Vt9Rb4Kc8Np3Hs6J", "AIzad1Fw5Gy0Ua7Ee2Io", ""],
  ["AKIA, then ASIA", "aws key\n", "AKIAW7QK2MZR", "ASIA5TBN", "\nok"],
  ["sk_live, then AKIA", "STRIPE_SECRET_KEY=", "sk_live_Lm2Vt9Rb4K", "AKIAc8Np3Hs6", ""],
  ["ghp in JSON, then npm_", '{"token": "', "ghp_Hs6Jd1Fw5Gy0Ua7E", "npm_e2Io9Lm2Vt9Rb4Kc8", '"}'],
];

for (const [name, before, firstHalf, secondHalf, after] of PREFIX_WRAPS) {
  test(`a key wrapped where its next line starts like another key is covered whole (${name})`, () => {
    const text = before + firstHalf + "\n" + secondHalf + after;
    const covered = cover(text);
    for (const half of [firstHalf, secondHalf]) {
      assert.equal(leftOf("____" + half, covered), "", `nothing of "${half.slice(0, 4)}…" is left`);
    }
  });
}

// ---------- A long key whose first line is already a whole key ----------

// Made-up letters and digits, the same each run.
function madeUp(length, seed) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let state = seed;
  let out = "";
  for (let i = 0; i < length; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    out += letters[(state >>> 12) % letters.length];
  }
  return out;
}

// Keys with no fixed length, cut where their first line already reads as a whole key.
// The next line starts like another key, but it goes on in the same letters, so it's the same key's rest.
const OPEN_ENDED_WRAPS = [
  ["sk_live, then AKIA", "STRIPE_SECRET_KEY=", "sk_live_" + madeUp(28, 1), "AKIA" + madeUp(31, 2)],
  ["sk-proj, then npm_", "OPENAI_API_KEY=", "sk-proj-" + madeUp(72, 3), "npm_" + madeUp(80, 4)],
  ["sk-ant-api03, then hf_", "ANTHROPIC_API_KEY=", "sk-ant-api03-" + madeUp(67, 5), "hf_" + madeUp(25, 6)],
  ["github_pat, then AIza", "GH_TOKEN=", "github_pat_" + madeUp(22, 7), "AIza" + madeUp(55, 8)],
  ["xoxb, then sk-", "SLACK_BOT_TOKEN=", "xoxb-736492018475-5820461937264-" + madeUp(8, 9), "sk-" + madeUp(13, 10)],
];

for (const [name, label, firstLine, secondLine] of OPEN_ENDED_WRAPS) {
  test(`a long key whose next line starts like another key is covered whole (${name})`, () => {
    const covered = cover(label + firstLine + "\n" + secondLine + "\nthanks");
    for (const line of [firstLine, secondLine]) {
      assert.equal(leftOf("____" + line, covered), "", `nothing of "${line.slice(0, 4)}…" is left`);
    }
  });
}

// ---------- A key over three lines whose third line starts like another key ----------

for (const [name, eol] of [
  ["LF", "\n"],
  ["CRLF", "\r\n"],
]) {
  test(`an sk-proj key over three lines, the third starting AKIA, is covered whole (${name})`, () => {
    const lines = ["sk-proj-" + madeUp(46, 11), madeUp(54, 12), "AKIA" + madeUp(52, 13)];
    const covered = cover("OPENAI_API_KEY=" + lines.join(eol) + eol);
    for (const line of lines) assert.equal(leftOf("____" + line, covered), "");
  });
}

test("a ghp token over three lines, the third starting AIza, is covered whole", () => {
  const lines = ["ghp_" + madeUp(10, 14), madeUp(14, 15), "AIza" + madeUp(8, 16)];
  const covered = cover("token\n" + lines.join("\n"));
  for (const line of lines) assert.equal(leftOf("____" + line, covered), "");
});

// ---------- Ordinary lines aren't joined into a key ----------

test("two 10-letter words on two lines stay ordinary text", () => {
  const text = "Remember the meeting\nhappening tomorrow\nabout the onboarding\ndocuments please";
  assert.deepEqual(foundValues(text), []);
});

test("hex IDs on the lines of a log aren't joined into a key", () => {
  const text = [...logLines(5), "trace a1b2c3d4e5", "f6a7b8c9d0 done"].join("\n");
  assert.deepEqual(
    detect(text).filter((finding) => finding.group === "credentials"),
    [],
  );
});
