// Detection tests. Run from the repo root:  node --test tests/
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// In the counting child (tests/patterns-counted.test.js) the work meter loads before the engine, so it counts the
// engine's steps. The mutator copies only the files it lists, so this file loads tests/work.js and not work-child.js.
const work = process.env.CLOTR_WORK === "1" ? require("./work.js") : null;
require("./load-engine.js")("rules", "detect", "decide");
const { SECRET_KINDS, makeGen, makeSecrets } = require("./fixtures/secrets.js");
const { PHONE_LIST_FALSE_ALARM } = require("./fixtures/engine-corpus.js");
const { bestOfPair, grewMoreThan, grewEveryTime } = require("./timing.js");

// The extension's own detect(), reshaped to { patternId: [matched text, …] }
function detect(text) {
  return Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
}

// These growth checks catch real regressions: quadratic scans and backtracking patterns grow much faster than
// the fourfold increase in input, while linear work stays near that increase. The count growth check has its own
// test file, tests/patterns-work.test.js.
test("the clock growth check fails a backtracking pattern, and passes linear work", () => {
  const repeat = (u, n) => u.repeat(n);
  // This repeats the old email pattern's mistake: without an @, it tries every start position and runs to the end
  // of the text from each one. That version took about 3 seconds on 20,000 characters of "a-a-a-…". It's one regex
  // run whatever the length, so only a clock sees it.
  const email = /[\w.-]+@[\w-]+\.\w+/;
  assert.throws(() => assertLinear((text) => email.test(text), repeat, ["a-"], 1400), /time grew too much/);
  // The same kind of work passes when its time grows with the text: 400 passes over it, so 4 times the text takes
  // about 4 times as long.
  const linear = (t) => {
    let n = 0;
    for (let pass = 0; pass < 400; pass++) n += t.replace(/\d/g, "#").length;
    return n;
  };
  assertLinear(linear, repeat, ["7 Oak Dr. "], 2000);
});

function expectNone(text) {
  const found = detect(text);
  assert.deepEqual(found, {}, `"${text}" → ${JSON.stringify(found)}`);
}

// Checks that code reading attacker-controlled input grows linearly: 4 times the input should take about 4 times
// the time, not 16 times (quadratic). The timing helper warms both sizes and takes the best of three in alternating
// order, so a pause can't land on just one side of the comparison. Measured quadratic growth lands on both sides of
// 16, so the limit sits at 10, well above linear growth and below quadratic; a unit fails only when it goes over on
// three attempts running, which a pause on a busy machine doesn't do.
// Run with CLOTR_WORK=1, 4 times the input may make at most WORK_GROWTH times the work instead.
function assertLinear(fn, makeInput, units, n = 8000, runs = 3, limit = 10) {
  if (work) {
    work.assertWorkLinear(fn, makeInput, units, n, undefined, [__filename]);
    return;
  }
  for (const unit of units) {
    const smallInput = makeInput(unit, n);
    const bigInput = makeInput(unit, n * 4);
    const slow = grewEveryTime(
      () =>
        bestOfPair(
          () => fn(smallInput),
          () => fn(bigInput),
          4,
          runs,
        ),
      (small, big) => grewMoreThan(small, big, limit),
    );
    assert.ok(!slow, `${JSON.stringify(unit)}: time grew too much for 4× the input`);
  }
}

function expectOnly(text, id, match) {
  const found = detect(text);
  assert.deepEqual(Object.keys(found), [id], `"${text}" → ${JSON.stringify(found)}`);
  if (match !== undefined) assert.deepEqual(found[id], [match]);
}

function residualRun(secret, output, min = 12) {
  const normalize = (s) =>
    s
      .replace(/\[REDACTED [^\]]*\]/g, "")
      .replace(/\b(?:PRIVATE_KEY|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|DATABASE_URL|SECRET|TOKEN)\s*[:=]\s*/gi, "")
      .replace(/[\s"'\\]/g, "");
  const body = normalize(secret);
  const left = normalize(output);
  for (let i = 0; i + min <= body.length; i++) if (left.includes(body.slice(i, i + min))) return body.slice(i, i + min);
  return "";
}

function expectCovered(text, kind) {
  const results = globalThis.Clotr.detect(text);
  assert.ok(
    results.some((result) => result.id === kind),
    `${kind}: no finding for the planted secret`,
  );
  const left = residualRun(text, globalThis.Clotr.redact(text, results));
  assert.equal(left, "", `${kind}: a 12-character run remains after Cover it: ${left}`);
  return results;
}

test("test-runner output stays clear while a real password in the same paste is covered", () => {
  const output = [
    "1/3 Test #1: TestDatabase .................... Passed 0.01 sec",
    "Start 1: TestDatabase",
    "PASS   : TestX::testY()",
    "PASS   : TestDatabase::testPasswordChange(QString, 42)",
    "100% tests passed, 0 tests failed out of 3",
    "Warning: setlocale: LC_ALL: cannot change locale (en_US.UTF-8)",
  ];
  const pastes = [
    ["plain", output.join("\n")],
    ["CRLF", output.join("\r\n")],
    ["quoted", output.map((line) => `> ${line}`).join("\n")],
    ["fenced", `\`\`\`text\n${output.join("\n")}\n\`\`\``],
  ];

  for (const [shape, text] of pastes) {
    assert.deepEqual(detect(text), {}, `${shape}: test-runner output should not look like a password`);

    const withPassword = `${text}\npassword: hunter2`;
    const results = globalThis.Clotr.detect(withPassword);
    const finding = results.find((result) => result.id === "password");
    assert.ok(finding?.matches.includes("hunter2"), `${shape}: the real password should still warn`);
    assert.equal(
      residualRun("hunter2", globalThis.Clotr.redact(withPassword, results)),
      "",
      `${shape}: Cover it should remove the password`,
    );
  }
});

test("a Qt PASS result label cannot hide a labeled secret in its test arguments", () => {
  const line = "PASS : TestCipher::testRoundTrip(password: hunter2)";
  const pastes = [
    ["plain", line],
    ["CRLF", `Start: 1\r\n${line}\r\n`],
    ["quoted", `> ${line}`],
    ["fenced", `\`\`\`text\n${line}\n\`\`\``],
  ];

  for (const [shape, text] of pastes) {
    const results = globalThis.Clotr.detect(text);
    const finding = results.find((result) => result.id === "password");
    assert.ok(finding?.matches.includes("hunter2"), `${shape}: the labeled password should still warn`);
    assert.equal(
      residualRun("hunter2", globalThis.Clotr.redact(text, results)),
      "",
      `${shape}: Cover it should remove the password`,
    );
  }

  const keyLine = `PASS : TestCipher::testRoundTrip(password: AKIA4HPQ7XZ2R6TWLJ3N)`;
  const keyResults = globalThis.Clotr.detect(keyLine);
  assert.ok(
    keyResults.some((result) => result.id === "aws_access_key"),
    "a key in the same test result line still warns",
  );
  assert.equal(
    residualRun("AKIA4HPQ7XZ2R6TWLJ3N", globalThis.Clotr.redact(keyLine, keyResults)),
    "",
    "Cover it removes the key from the test result line",
  );
});

test("every secret pattern has a seeded extent generator", () => {
  const fixtures = makeSecrets(20261019);
  const generated = new Set(fixtures.map((fixture) => fixture.kind));
  const missing = globalThis.Clotr.PATTERNS.filter((pattern) => pattern.secret === true && !generated.has(pattern.id));
  assert.deepEqual(
    missing.map((pattern) => pattern.id),
    [],
  );
  assert.deepEqual(
    [...SECRET_KINDS].sort(),
    globalThis.Clotr.PATTERNS.filter((pattern) => pattern.secret)
      .map((p) => p.id)
      .sort(),
  );
  for (const fixture of fixtures.filter((item) => SECRET_KINDS.includes(item.kind))) {
    const names = new Set(fixture.shapes.map((shape) => shape.name));
    for (const name of [
      "bare",
      "label",
      "sentence",
      "authorization",
      "json",
      "env",
      "trailingDot",
      "trailingComma",
      "crlf",
    ]) {
      assert.ok(names.has(name), `${fixture.kind}: no ${name} paste shape`);
    }
  }
});

test("every seeded secret kind and paste shape is found and fully covered", () => {
  for (const fixture of makeSecrets(20261019).filter((item) => SECRET_KINDS.includes(item.kind))) {
    for (const shape of fixture.shapes) {
      const results = globalThis.Clotr.detect(shape.text);
      assert.ok(
        results.some((result) => result.id === fixture.kind),
        `${fixture.kind}/${shape.name}: no finding`,
      );
      const redacted = globalThis.Clotr.redact(shape.text, results);
      assert.equal(residualRun(shape.value, redacted), "", `${fixture.kind}/${shape.name}: a 12-character run remains`);
      assert.equal(redacted.includes(shape.value), false, `${fixture.kind}/${shape.name}: the full value remains`);
    }
  }
});

function expectNothing(text) {
  assert.deepEqual(detect(text), {}, `"${text}" should not match`);
}

// These look like real keys but aren't. Real keys are random, so repetitive or documentation-style keys are
// ignored as placeholders instead of being flagged.
const FAKE = {
  aws: "AKIA4HPQ7XZ2R6TWLJ3N",
  github: "ghp_" + "7Rk2QwZ9LmX4vB8nT1cY6pJ3sH5dF0gA2eUi",
  anthropic: "sk-ant-api03-Zq8Lm2Xv9Rt4Kp7Wn1Bc6Hy3Jd5Gf0Qs",
  openai: "sk-proj-" + "Hk3Pq9Zr7Tm2Xw5Lv8Nb1Cy4Jg6Df0Sa",
  xai: "xai-" + "Qp7Lk2Xv9Rt4Wn1Bc6Hy3Jd5Gf0Mz8As",
};

test("credentials", () => {
  expectOnly(`key ${FAKE.aws} here`, "aws_access_key");
  expectOnly(FAKE.github, "github_token");
  expectOnly(FAKE.anthropic, "anthropic_key");
  expectOnly(FAKE.openai, "openai_key");
  expectOnly("sk-" + "T3BlbkFJ9xQ2mZ7Lr4Wv8Kp1Nc6Hy5Gd0Bs3", "openai_key"); // legacy format
  expectOnly("-----BEGIN RSA PRIVATE KEY-----", "private_key");
  // A Google key may end in a dash
  expectOnly("maps key AIzaHvneKu6rq2gXKZtw-eOhOYwuVw6AAiq_ps- is failing", "google_api_key");
});

test("a synthetic credential across a large-scan window is found and fully covered", () => {
  const { DETECT_WINDOW_CHARS, detect: detectMessage, redact: cover } = globalThis.Clotr;
  const before = DETECT_WINDOW_CHARS - Math.floor(FAKE.github.length / 2);
  const prefix = `${"build pipeline ".repeat(Math.ceil(before / 15)).slice(0, before - 1)} `;
  const text = `${prefix}${FAKE.github} build passed`;
  const results = detectMessage(text);
  const finding = results.find((result) => result.id === "github_token");
  assert.notEqual(results.truncated, true, "the full sample should fit the shared scan budget");
  assert.ok(finding?.matches.includes(FAKE.github), "the token straddling the first window was missed");
  assert.equal(residualRun(FAKE.github, cover(text, results)), "", "Cover it left part of the token behind");
});

test("a private key longer than a scan window is still found and fully covered", () => {
  const { DETECT_WINDOW_CHARS, detect: detectMessage, redact: cover } = globalThis.Clotr;
  const body = "QUJD".repeat(10 * 1024);
  const key = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`;
  const keyAt = DETECT_WINDOW_CHARS - 64;
  const prefix = `${"build pipeline ".repeat(Math.ceil(keyAt / 15)).slice(0, keyAt - 1)} `;
  const text = `${prefix}${key} build passed`;
  const results = detectMessage(text);
  const finding = results.find((result) => result.id === "private_key");
  assert.notEqual(results.truncated, true, "the synthetic key should fit the shared scan budget");
  assert.ok(finding?.matches.includes(key), "the complete key crossing several windows was missed");
  assert.equal(residualRun(body, cover(text, results)), "", "Cover it left part of the key body behind");
});

test("repeated long private keys with the same prefix are each fully covered", () => {
  const { DETECT_WINDOW_CHARS, DETECT_WINDOW_OVERLAP, detect: detectMessage, redact: cover } = globalThis.Clotr;
  const commonBody = "QUJD".repeat(10 * 1024);
  const firstKey = `-----BEGIN PRIVATE KEY-----\n${commonBody}\n-----END PRIVATE KEY-----`;
  const secondBody = `${commonBody.slice(0, -4)}REVG`;
  const secondKey = `-----BEGIN PRIVATE KEY-----\n${secondBody}\n-----END PRIVATE KEY-----`;
  const firstAt = DETECT_WINDOW_CHARS - 64;
  const secondWindowEnd = DETECT_WINDOW_CHARS + 4 * (DETECT_WINDOW_CHARS - DETECT_WINDOW_OVERLAP);
  const secondAt = secondWindowEnd - 64;
  const gap = "x".repeat(secondAt - firstAt - firstKey.length);
  const text = `${"x".repeat(firstAt)}${firstKey}${gap}${secondKey} tail`;
  const results = detectMessage(text);
  const finding = results.find((result) => result.id === "private_key");
  assert.notEqual(results.truncated, true, "both synthetic keys should fit the shared scan budget");
  assert.ok(finding?.matches.includes(firstKey), "the first complete key was missed");
  assert.ok(finding?.matches.includes(secondKey), "the second complete key was missed");
  const covered = cover(text, results);
  assert.equal(residualRun(firstKey, covered), "", "Cover it left the first key behind");
  assert.equal(residualRun(secondKey, covered), "", "Cover it left the second key behind");
});

test("a private key beyond the bounded fallback is marked incomplete", () => {
  const { DETECT_PRIVATE_KEY_FALLBACK_CHARS, DETECT_WINDOW_CHARS, detect: detectMessage } = globalThis.Clotr;
  const body = "QUJD".repeat(Math.ceil(DETECT_PRIVATE_KEY_FALLBACK_CHARS / 4) + 1);
  const key = `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`;
  const keyAt = DETECT_WINDOW_CHARS - 64;
  const prefix = `${"build pipeline ".repeat(Math.ceil(keyAt / 15)).slice(0, keyAt - 1)} `;
  const results = detectMessage(`${prefix}${key} build passed`);
  assert.equal(results.truncated, true, "coverage beyond the bounded key pass was not disclosed");
});

test("private keys: PEM matches full block including body and footer when present, or lone header", () => {
  const fullRsa =
    "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0YpABC123+/=\nanotherLineOfSecretBase64==\n-----END RSA PRIVATE KEY-----";
  expectOnly(fullRsa, "private_key", fullRsa);

  const wrapped = `before\n${fullRsa}\nafter`;
  const redacted = globalThis.Clotr.redact(wrapped, globalThis.Clotr.detect(wrapped));
  assert.equal(redacted, "before\n[REDACTED PRIVATE KEY]\nafter");

  expectOnly("-----BEGIN RSA PRIVATE KEY-----", "private_key", "-----BEGIN RSA PRIVATE KEY-----");
});

test("wrapped tokens are found whole at 64 and 76 columns, and unrelated wrapped text stays quiet", () => {
  const fixtures = makeSecrets(20261019);
  for (const fixture of fixtures) {
    for (const shape of fixture.shapes.filter((item) => /wrap/i.test(item.name))) {
      const results = globalThis.Clotr.detect(shape.text);
      const finding = results.find((result) => result.id === fixture.kind);
      assert.ok(finding, fixture.kind + ":" + shape.name + " was not found");
      assert.ok(
        finding.matches.some((match) => match.includes(shape.value)),
        fixture.kind + ":" + shape.name + " did not cover its wrapped value",
      );
      assert.equal(residualRun(shape.value, globalThis.Clotr.redact(shape.text, results)), "");
    }
  }
  expectNothing("The log contains unrelated base64 lines\n" + "ABCD".repeat(16) + "\n" + "EFGH".repeat(16));
  expectNothing(
    "A wrapped paragraph has ordinary words joined across\n" + "the line ending in the middle of this prose.",
  );
  const url = "https://example.test/a-very-long-unsecret-path/that-wraps-at-a-column-boundary";
  expectNothing(url.slice(0, 64) + "\n" + url.slice(64));
});

test("base64-wrapped private keys are covered in Kubernetes key data and Secret data", () => {
  const fixture = makeSecrets(20261019).find((item) => item.kind === "private_key");
  for (const shape of fixture.shapes.filter((item) => item.name.startsWith("base64"))) {
    expectOnly(shape.text, "private_key", shape.value);
    assert.equal(
      residualRun(shape.value, globalThis.Clotr.redact(shape.text, globalThis.Clotr.detect(shape.text))),
      "",
    );
  }
  expectNothing("client-key-data: " + Buffer.from("-----BEGIN CERTIFICATE-----").toString("base64"));
});

test("PGP private key blocks are covered through their footer", () => {
  const fixture = makeSecrets(20261019).find((item) => item.kind === "private_key");
  const shape = fixture.shapes.find((item) => item.name === "pgpBlock");
  expectOnly(shape.text, "private_key", shape.value);
  const text = "before\n" + shape.text + "\nafter";
  assert.equal(globalThis.Clotr.redact(text, globalThis.Clotr.detect(text)), "before\n[REDACTED PRIVATE KEY]\nafter");
});

test("PEM headers and footers may have spaces after the dashes", () => {
  const fixture = makeSecrets(20261019).find((item) => item.kind === "private_key");
  const shape = fixture.shapes.find((item) => item.name === "spacedPem");
  expectOnly(shape.text, "private_key", shape.value);
  expectNothing("----- BEGIN RSA PRIVATE KEY ------\n" + "A".repeat(80));
});

// A key copied on Windows has CRLF line ends. A header with no footer on a long paste is counted in
// tests/patterns-work.test.js.
test("private keys: a CRLF block is covered whole", () => {
  const crlf =
    "-----BEGIN OPENSSH PRIVATE KEY-----\r\nb3BlbnNzaC1rZXktdjEAAAAA\r\nQm9keUxpbmVUd28==\r\n-----END OPENSSH PRIVATE KEY-----";
  const redacted = globalThis.Clotr.redact(
    `key:\r\n${crlf}\r\nthanks`,
    globalThis.Clotr.detect(`key:\r\n${crlf}\r\nthanks`),
  );
  assert.equal(redacted, "key:\r\n[REDACTED PRIVATE KEY]\r\nthanks");
});

test("a token too long to be wrapped stays on its original lines and scans linearly", () => {
  assertLinear(
    (text) => globalThis.Clotr.detect(text),
    (_, n) => `${"A".repeat(16)}\n${"B".repeat(n)}`,
    ["overlong wrapped token"],
    2500,
  );
});

test("private keys: a missing footer still covers all base64 lines", () => {
  const key = makeSecrets(20261019).find((fixture) => fixture.kind === "private_key");
  const block = key.shapes.find((shape) => shape.name === "truncated").value;
  expectCovered(block, "private_key");
});

test("private keys: a damaged or cut-off footer stops after the base64 body", () => {
  const key = makeSecrets(20261019).find((fixture) => fixture.kind === "private_key");
  const body = key.shapes.find((shape) => shape.name === "truncated").value;
  const base64Body = body.slice(body.indexOf("\n") + 1);
  const crlfBody = body.replace(/\n/g, "\r\n");
  const crlfBase64Body = base64Body.replace(/\n/g, "\r\n");
  for (const footer of ["----END RSA PRIVATE KEY", "---"]) {
    const text = `${crlfBody}\r\n${footer}`;
    const findings = globalThis.Clotr.detect(text);
    const match = findings
      .find((result) => result.id === "private_key")
      ?.matches.find((value) => value.startsWith("-----BEGIN"));
    assert.equal(match, crlfBody, `the match should stop before ${footer}`);
    assert.equal(residualRun(crlfBase64Body, globalThis.Clotr.redact(text, findings)), "");
  }
});

test("Cover it replaces nested findings longest first for pasted URLs and a PEM named in prose", () => {
  const accessId = FAKE.aws;
  const secretKey = ["pR4mT8vQ", "zL2nH6cD", "fK9wB3xJ", "sA7qE1yU", "gM5dC0rP"].join("");
  const url = `https://${accessId}:${secretKey}@s3.corp-demo.net/bucket`;
  const urlFindings = globalThis.Clotr.detect(url);
  for (const cover of [
    globalThis.Clotr.redact,
    (text, findings) => globalThis.Clotr.generalize(text, findings, "en-US"),
  ]) {
    assert.equal(residualRun(secretKey, cover(url, urlFindings)), "", "the URL password should not remain");
  }

  const key = makeSecrets(20261019).find((fixture) => fixture.kind === "private_key").value;
  const header = key.slice(0, key.indexOf("\n"));
  const body = key.slice(header.length + 1, key.lastIndexOf("\n"));
  const prose = `the file starts with ${header} like this:\n${key}`;
  const proseFindings = globalThis.Clotr.detect(prose);
  for (const cover of [
    globalThis.Clotr.redact,
    (text, findings) => globalThis.Clotr.generalize(text, findings, "en-US"),
  ]) {
    assert.equal(residualRun(body, cover(prose, proseFindings)), "", "the PEM body should not remain");
  }
});

test("a 0x private key after PRIVATE_KEY is caught while public 64-hex values stay quiet", () => {
  const hex = "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318";
  expectCovered(`PRIVATE_KEY=0x${hex}`, "crypto_secret");
  const yaml = `deployer_private_key: "0x${hex}"`;
  const found = globalThis.Clotr.detect(yaml);
  assert.ok(found.some((result) => result.id === "crypto_secret"));
  assert.equal(residualRun(`0x${hex}`, globalThis.Clotr.redact(yaml, found)), "");
  expectNothing(`block hash: 0x${hex}`);
  expectNothing(`transaction id: ${hex}`);
  expectNothing(`SHA-256 checksum: ${hex}`);
});

test("connection strings cover URL passwords with slashes and leave plain paths alone", () => {
  const url = "postgres://app:Ab3/pR4mT8vQzL2nH6cD@db.corp-demo.net:5432/app";
  expectCovered(url, "connection_string");
  expectOnly(`Authorization: Bearer ${url}`, "connection_string", url);
  expectNothing("DATABASE_URL=postgres://db.corp-demo.net:5432/app/path");
  expectNothing("https://example.test/path/without/credentials");
});

test("an internal IP found inside a URL is still covered where it appears on its own", () => {
  const ip = "10.0.0.5";
  const text = `db is postgres://app:PassW0rd!@${ip}:5432/app and ping ${ip} fails`;
  const findings = globalThis.Clotr.detect(text);
  assert.deepEqual(findings.find((result) => result.id === "internal_ip")?.matches, [ip]);
  assert.ok(!globalThis.Clotr.redact(text, findings).includes(ip));
});

test("Telegram Bot API URLs and tokens ending in a dash are covered as service tokens", () => {
  const fixtures = makeSecrets(20261019).find((fixture) => fixture.kind === "service_token");
  const telegram = fixtures.value.slice(0, -1) + "Z";
  expectOnly(`https://api.telegram.org/bot${telegram}/getMe`, "service_token", telegram);
  const sendgrid = fixtures.shapes.find((shape) => shape.name === "sendgridTrailingDash").value;
  expectOnly(sendgrid, "service_token", sendgrid);
  expectNothing(`${telegram}A`);
  expectNothing(`${sendgrid}A`);
  expectNothing(`https://api.telegram.org/robot${telegram}/getMe`);
});

test("AWS access keys: the rarer STS (ABIA) and context (ACCA) prefixes match too, same as AKIA/ASIA", () => {
  expectOnly("key ABIA4HPQ7XZ2R6TWLJ3N here", "aws_access_key");
  expectOnly("key ACCA4HPQ7XZ2R6TWLJ3N here", "aws_access_key");
  expectOnly("key ASIA4HPQ7XZ2R6TWLJ3N here", "aws_access_key");
});

test("AWS secret access keys are found only beside a labeled AWS access key id", () => {
  const accessKey = "AKIA4HPQ7XZ2R6TWLJ3N";
  const secretKey = ["pR4mT8vQ", "zL2nH6cD", "fK9wB3xJ", "sA7qE1yU", "gM5dC0rP"].join("");
  assert.deepEqual(detect(`AWS_ACCESS_KEY_ID=${accessKey}\nAWS_SECRET_ACCESS_KEY=${secretKey}`), {
    aws_access_key: [accessKey, secretKey],
  });
  for (const nearMiss of [
    `AWS secret access key in this example: ${secretKey}`,
    `AWS_ACCESS_KEY_ID=${accessKey}\nAWS_SECRET_ACCESS_KEY=${"A".repeat(40)}`,
    `AWS_ACCESS_KEY_ID=${accessKey}\nAWS_SECRET_ACCESS_KEY=${"a".repeat(40)}`,
    `AWS_ACCESS_KEY_ID=${accessKey}\nAWS_SECRET_ACCESS_KEY=${"12345678-1234-1234-1234-123456789abc"}`,
    `AWS_ACCESS_KEY_ID=${accessKey}\nAWS_SECRET_ACCESS_KEY=${"iVBORw0KGgoAAAANSUhEUg" + "A".repeat(18)}`,
    `AWS_ACCESS_KEY_ID=${accessKey}\nAWS_SECRET_ACCESS_KEY=${"0123456789abcdef".repeat(2) + "01234567"}`,
  ]) {
    const expected = nearMiss.includes(accessKey) ? [accessKey] : undefined;
    assert.deepEqual(detect(nearMiss).aws_access_key, expected, "no AWS secret key without the distinct shape");
  }
});

test("an AWS secret key in an exported command inside a JSON string is covered", () => {
  const fixture = makeSecrets(20261019).find((item) => item.kind === "aws_access_key");
  const shape = fixture.shapes.find((item) => item.name === "awsSecretJson");
  const results = globalThis.Clotr.detect(shape.text);
  const finding = results.find((result) => result.id === "aws_access_key");
  assert.ok(finding);
  assert.ok(finding.matches.includes(shape.value));
  assert.equal(residualRun(shape.value, globalThis.Clotr.redact(shape.text, results)), "");
  // Without the key ID it isn't an AWS key, and the escaped setting reads the way it does unescaped.
  const alone = 'export AWS_SECRET_ACCESS_KEY="' + shape.value + '"';
  const escaped = JSON.stringify({ cmd: alone });
  assert.equal(detect(escaped).aws_access_key, undefined);
  assert.deepEqual(detect(escaped), detect(alone));
});

test("Slack tokens may have the xoxe. prefix", () => {
  const fixture = makeSecrets(20261019).find((item) => item.kind === "slack_token");
  const shape = fixture.shapes.find((item) => item.name === "xoxePrefix");
  expectOnly(shape.text, "slack_token", shape.value);
  expectNothing("xoxe.xoxb-no");
});

test("xAI API key: the xai- prefix, with the same randomness check as Anthropic and OpenAI keys", () => {
  expectOnly(`XAI_API_KEY=${FAKE.xai}`, "xai_key");
  // A 16-character key (the minimum prefix regex length) is accepted too when random.
  expectOnly("XAI_API_KEY=xai-Qp7Lk2Xv9Rt4Wn1B", "xai_key");
  // A documentation placeholder isn't random enough to flag.
  expectNone("XAI_API_KEY=xai-your-api-key-here");
});

// Tokens from developer tools, which people paste into AI chats while they debug. Each provider documents a fixed
// prefix, so each gets its own kind. The made-up tokens are split after the prefix so a secret scanner doesn't
// flag this file, and the encoded parts are built here from made-up JSON.
const b64json = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const DEV = {
  sentry_token: [
    "sntryu_" + "7781781095c9bc37d4a2fd9c6af96edc04d27d7d6ba2a7874cd59e095e56a1b9",
    "sntrya_" + "d5b5e50ad5c44799d137ee54052f2d81b8dcbbcfd2e69f426a39c08185bc9038",
    "sntryi_" + "dbb330dd1d0bd1501403f949f0ad6ac2fa755a18dbdec1426157f6c9b53e8d76",
    "sntrys_" +
      b64json({ iat: 1760872800.123456, url: "https://sentry.io", region_url: "https://us.sentry.io", org: "acme" }) +
      "_" +
      "xPwCy27BSpi+5LZrEnIMQJOhxBF3UjvRKex2j0BT49w",
  ],
  grafana_token: [
    "glsa_" + "DE88zD0BBa1E0pt0rqmOAkF3CG86M2kg_b6f4f427",
    "glc_" +
      b64json({ o: "914052", n: "stack-883917-hm-read-docs-bot", k: "Hq81Zp3XcV0mLw7RtY29BnK4", m: { r: "us" } }),
  ],
  vault_token: [
    "hvs." + "D5TLBmyj7SwG1Z59BSXBjng5",
    "hvs." + "SgozRwfDLT949c77BATsDpvyuoqwK1MEFvLXIOgKK9CIMJW7qPMTczy5vfJHoDirn4mP7rNhUxIGN2TYgGGW20Wt9nG",
    "hvb." +
      "fDj6Nt0zXBMTq6c3mrjDBQI2lLgCT7f2K1SiVbQfXTsUT_4_5AApMZhrNuKRY9YBxtqeHFpnE5wfiEn-x2eSwtrZvhjCfkQmxd9xZKEX42rhBdCArPFEWh1ChyvNzJF_BIOjvXP1yzaD",
    "hvr." + "kfo3d6guNpy1FflAo4D1CZ0k",
  ],
  replicate_token: ["r8_" + "1nzTdzlU5dbiL2pu8qaUTw8pBnKaV7RW9frju"],
  linear_key: ["lin_api_" + "xoGlTGh9tTOkCfAhbV6D" + "FcY9qlH5yekZhmZsNhGW"],
  postman_key: ["PMAK-" + "9f93dd0cce240f9e05bf804b-8f19032388fb4ff6bb5f3e54cdb3297074"],
  shopify_token: [
    "shpat_" + "6a95c50f44a1155ac6ac299dfd3e4803",
    "shpca_" + "d29b41c50ce500cf83b1c4da49f6b92f",
    "shppa_" + "6c7abd2d835e3dd05b04bf11de3385af",
    "shpss_" + "33ef3ad8f8fa84fb37a019d656c6d8af",
  ],
  atlassian_token: [
    "ATATT3" +
      "xFfG0TFj0Su8EjV3t4HlAitBND9OwxVdfn5iQQKPqARMafXTt_eAv534m6jNRyWZ6UtFOQG7u5Q4qQT7Z0jo9GUEjcADv2" +
      "uTo33Kjbp9eP7N7mUvjdzeM6SApBzp-9RzYVVZy7-x8KRcertQPaODsfpOAyyX7Q8xq3EifcNzjkM6L_QoW=pPlyxrDL",
    "ATCTT3" +
      "xFfGZ536lTqb88-UPkA1ylmf8woLx0SKUmoB1lCXR-wRlFSQfbnUhlk--UvOpigzl9jG99xZ7Aqz9-H1_od9gm7awyqYi2" +
      "OQLS0fmFFW7J9oApZR27RLCDSTWF6f7QwG1iVecpyOguuncZz3YFxpIIw6NHbhdFyKnbU7FMnFifkncbrkc=HRvwsQfl",
  ],
  netlify_token: ["nfp_" + "7MgO1o7JR96J_ZDAth39aUXumZyiMBLkNw9o", "nfc_" + "kfo3d6guNpy1FflAo4D1CZ0kYkREJdBaUAzN"],
  pulumi_token: [
    "pul-" + "42ad4a7221d32fd20501ef427be1c0628b96444f",
    "pul-" + "z1nzte3w1ek6ryel6n94" + "ay2endzkcjnqz5bm6w06",
  ],
  databricks_token: ["dapi" + "c86e3077f4cee91ffb3f78319827fbd4", "dapi" + "c86e3077f4cee91ffb3f78319827fbd4-2"],
};

test("developer tokens: each provider's documented shape is found in a sentence as its own kind", () => {
  for (const [id, tokens] of Object.entries(DEV)) {
    for (const token of tokens) {
      expectOnly(`here's my token ${token} can you tell why the request fails?`, id, token);
      expectOnly(`curl -H "X-Token: ${token}" https://api.example.test/v1/me`, id, token);
    }
  }
});

test("Stripe publishable keys match their minimum body length", () => {
  const key = "pk_live_" + "a1b2c3d4e5f6g7h8i9j0k1Z2";
  expectOnly(key, "stripe_publishable_key", key);
  expectNothing("pk_live_" + "a1b2c3d4e5f6g7h8i9j0k1Z");
});

test("developer tokens: a key or token label in front now names the provider, not a generic service token", () => {
  expectOnly(`LINEAR_API_KEY=${DEV.linear_key[0]}`, "linear_key", DEV.linear_key[0]);
  expectOnly(`REPLICATE_API_TOKEN=${DEV.replicate_token[0]}`, "replicate_token", DEV.replicate_token[0]);
  expectOnly(`PULUMI_ACCESS_TOKEN=${DEV.pulumi_token[0]}`, "pulumi_token", DEV.pulumi_token[0]);
  expectOnly(`DATABRICKS_TOKEN=${DEV.databricks_token[0]}`, "databricks_token", DEV.databricks_token[0]);
  expectOnly(`NETLIFY_AUTH_TOKEN=${DEV.netlify_token[0]}`, "netlify_token", DEV.netlify_token[0]);
  expectOnly(`SENTRY_AUTH_TOKEN=${DEV.sentry_token[0]}`, "sentry_token", DEV.sentry_token[0]);
  expectOnly(`VAULT_TOKEN=${DEV.vault_token[0]}`, "vault_token", DEV.vault_token[0]);
  expectOnly(`GRAFANA_TOKEN=${DEV.grafana_token[0]}`, "grafana_token", DEV.grafana_token[0]);
  expectOnly(`POSTMAN_API_KEY=${DEV.postman_key[0]}`, "postman_key", DEV.postman_key[0]);
  // A pasted auth header used to read as a password.
  expectOnly(`Authorization: Bearer ${DEV.grafana_token[0]}`, "grafana_token", DEV.grafana_token[0]);
  expectOnly(`export VAULT_TOKEN="${DEV.vault_token[1]}"`, "vault_token", DEV.vault_token[1]);
  // Shopify's tokens used to fall under the catch-all service token.
  expectOnly(`shopify admin ${DEV.shopify_token[0]}`, "shopify_token", DEV.shopify_token[0]);
  expectOnly(`SHOPIFY_ACCESS_TOKEN=${DEV.shopify_token[0]}`, "shopify_token", DEV.shopify_token[0]);
});

test("not a Linear key: a shaped but repetitive body is still rejected", () => {
  // Split like the other made-up keys, so GitHub's push protection doesn't take it for a real one.
  const valid = "lin_api_" + "a1B2c3D4e5F6g7H8i9J0" + "k1L2m3N4o5P6q7R8s9T0";
  expectOnly(`LINEAR_API_KEY=${valid}`, "linear_key", valid);
  expectNothing(`LINEAR_API_KEY=lin_api_${"A".repeat(40)}`);
});

test("developer tokens: a bare prefix, a short or non-random body, or a prefix inside a longer word stays quiet", () => {
  for (const text of [
    // The prefix on its own, as in docs or a question about it
    "what does the sntrys_ prefix mean on a Sentry token?",
    "Grafana tokens start with glsa_ or glc_, right?",
    "a Vault token starts with hvs. and a batch one with hvb.",
    "Replicate keys look like r8_ followed by letters",
    "Linear keys begin lin_api_ and Postman keys begin PMAK-",
    "Shopify uses shpat_ shpca_ shppa_ and shpss_ prefixes",
    "Atlassian tokens start ATATT3, Netlify ones nfp_, Pulumi pul- and Databricks dapi",
    // Shorter or longer than the documented length
    "sntryu_" + "7781781095c9bc37d4a2fd9c6af96edc",
    "sntryu_" + "7781781095c9bc37d4a2fd9c6af96edc04d27d7d6ba2a7874cd59e095e56a1b9f",
    "r8_" + "1nzTdzlU5dbiL2pu8qaUTw8pBnKaV7RW9frju4",
    "glsa_" + "DE88zD0BBa1E0pt0rqmO_b6f4f427",
    "hvs." + "CAESIJlU9J",
    "r8_" + "1nzTdzlU5dbiL2pu8",
    "lin_api_" + "xoGlTGh9tTOkCfAhbV6D",
    "lin_api_" + "a1a2".repeat(10),
    "PMAK-" + "9f93dd0cce240f9e05bf804b",
    "shpat_" + "6a95c50f44a1155a",
    "ATATT3" + "xFfGF0Tq8vVb2Hn7Kp4L" + "w9Zr1Yc6Xm3Jd5Sg8Qa2",
    "nfp_" + "WsnNKwHyByNq",
    "pul-" + "42ad4a7221d32fd2",
    "dapi" + "c86e3077f4cee91f",
    // Inside a longer word or name
    "the function fetchdapi" + "c86e3077f4cee91ffb3f78319827fbd4 failed",
    "my_r8_" + "1nzTdzlU5dbiL2pu8qaUTw8pBnKaV7RW9frju",
    "xlin_api_" + "xoGlTGh9tTOkCfAhbV6D" + "FcY9qlH5yekZhmZsNhGW",
    "ampul-" + "42ad4a7221d32fd20501ef427be1c0628b96444f",
    // A body that isn't random: a placeholder, a repeat, a run of the alphabet
    "sntryu_" + "0".repeat(64),
    "lin_api_" + "YOURAPIKEYHEREYOURAP" + "IKEYHEREYOURAPIKEY12",
    "r8_" + "abcdefghijklmnopqrstuvwxyzabcdefghijk",
    "pul-" + "abcdefabcdefabcdefabcdefabcdefabcdefabcd",
    "dapi" + "deadbeefdeadbeefdeadbeefdeadbeef",
    "shpat_" + "ab12".repeat(8),
    "glsa_" + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa_00000000",
    "nfp_" + "your_netlify_token_goes_right_here12",
    "hvs." + "your-vault-token-goes-here-in-this-spot",
    // A snake_case name that happens to share a prefix and the length
    "if (nfc_" + "tag_reader_enabled_on_device_v2_flag) {",
  ]) {
    expectNone(text);
  }
});

function oracleCredentialCases(seed = 20261020) {
  const g = makeGen(seed);
  const hex = (count) => g.chars("0123456789abcdef", count);
  const alpha = (count) => g.chars("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", count);
  const alnum = (count) => g.chars(g.ALNUM, count);
  const upper = (count) => g.chars("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", count);
  const base64 = (count) => g.chars(`${g.ALNUM}+/`, count);
  const jwt = `eyJhbGciOiJSUzI1NiJ9.${g.b64u(150)}.${g.b64u(332)}`;
  const secretKey = `A3-${upper(6)}-${upper(6)}-${upper(5)}-${upper(5)}-${upper(5)}-${upper(5)}`;
  const twilio = `TWILIO_ACCOUNT_SID=AC${hex(32)} TWILIO_AUTH_TOKEN=${alnum(32)}`;

  return [
    {
      kind: "gitlab_token",
      label: "GITLAB_TOKEN",
      values: [
        `glpat-${alnum(20)}`,
        `glpat-${alnum(27)}.${g.chars("abcdefghijklmnopqrstuvwxyz0123456789", 9)}`,
        `gldt-${alnum(20)}`,
        `glcbt-12_${alnum(20)}`,
        `glrt-${alnum(20)}`,
        `glft-${alnum(20)}`,
        `glsoat-${alnum(20)}`,
        `glagent-${alnum(50)}`,
        `gloas-${alnum(64)}`,
      ],
    },
    { kind: "perplexity_key", label: "PERPLEXITY_API_KEY", values: [`pplx-${alnum(48)}`] },
    {
      kind: "slack_token",
      label: "SLACK_TOKEN",
      values: [
        `xapp-1-A${upper(10)}-${g.digits(13)}-${g.chars("abcdefghijklmnopqrstuvwxyz0123456789", 32)}`,
        `xoxe.xapp-1-A${upper(10)}-${g.digits(13)}-${g.chars("abcdefghijklmnopqrstuvwxyz0123456789", 32)}`,
        `xoxe.xoxp-1-${upper(164)}`,
        `xoxe-1-${upper(146)}`,
        `https://hooks.slack.com/services/T${alnum(9)}/B${alnum(10)}/${alnum(48)}`,
      ],
    },
    {
      kind: "digitalocean_token",
      label: "DIGITALOCEAN_ACCESS_TOKEN",
      values: [`dop_v1_${hex(64)}`, `doo_v1_${hex(64)}`, `dor_v1_${hex(64)}`],
    },
    {
      kind: "huggingface_token",
      label: "HUGGINGFACE_TOKEN",
      values: [`hf_${alpha(34)}`, `api_org_${alpha(34)}`],
    },
    { kind: "heroku_token", label: "HEROKU_API_KEY", values: [`HRKU-${alnum(60)}`] },
    {
      kind: "onepassword_token",
      label: "OP_SERVICE_ACCOUNT_TOKEN",
      values: [`ops_eyJ${base64(260)}`, secretKey],
    },
    {
      kind: "cloudflare_origin_ca_key",
      label: "CLOUDFLARE_ORIGIN_CA_KEY",
      values: [`v1.0-${hex(24)}-${hex(146)}`],
    },
    { kind: "twilio_credentials", label: "TWILIO_CREDENTIALS", values: [twilio] },
    { kind: "github_token", label: "GH_APP_INSTALLATION_TOKEN", values: [`ghs_${g.digits(8)}_${jwt}`] },
  ];
}

test("provider tokens are found alone and after a provider label in their own kind", () => {
  for (const sample of oracleCredentialCases()) {
    for (const value of sample.values) {
      expectOnly(value, sample.kind, value);
      expectOnly(`${sample.label}=${value}`, sample.kind, value);
    }
  }
  const twilioFixture = makeSecrets(20261019).find((fixture) => fixture.kind === "twilio_credentials");
  const twilio = twilioFixture.value;
  expectOnly(`Authorization: Bearer ${twilio}`, "twilio_credentials", twilio);
  const wrappedTwilio = twilioFixture.shapes.find((shape) => shape.name === "wrap64");
  expectOnly(wrappedTwilio.text, "twilio_credentials", wrappedTwilio.value);
});

test("provider values keep their kinds and are covered inside indented YAML literal blocks", () => {
  const wrap = (value) => {
    const lines = [];
    for (let at = 0; at < value.length; at += 64) lines.push(value.slice(at, at + 64));
    return lines.join("\n");
  };
  const samples = makeSecrets(20261019).filter(
    (sample) => SECRET_KINDS.includes(sample.kind) && sample.value.length > 64,
  );
  assert.equal(samples.length, 10, "the provider-wrap corpus changed; review its expected coverage");

  for (const sample of samples) {
    const wrapped = wrap(sample.value);
    for (const newline of ["\n", "\r\n"]) {
      const text = `credential: |-${newline}  ${wrapped.replaceAll("\n", `${newline}  `)}`;
      const results = globalThis.Clotr.detect(text);
      assert.ok(
        results.some((result) => result.id === sample.kind),
        `${sample.kind}: provider kind was missed`,
      );
      assert.equal(
        residualRun(sample.value, globalThis.Clotr.redact(text, results)),
        "",
        `${sample.kind}: a 12-character run remained after Cover it`,
      );
    }
  }
});

// A .env file keeps the account SID and the auth token on lines of their own, and a paste often has a line of text
// before and after them, so neither line break is part of a wrapped value.
test("Twilio credentials are found on two .env lines and between lines of text", () => {
  const twilio = makeSecrets(20261019).find((fixture) => fixture.kind === "twilio_credentials").value;
  const twoLines = twilio.replace(" TWILIO_AUTH_TOKEN", "\nTWILIO_AUTH_TOKEN");
  expectOnly(twoLines, "twilio_credentials", twoLines);
  expectOnly(`here are the keys\n${twoLines}\nthanks`, "twilio_credentials", twoLines);
  expectOnly(`here are the keys\n${twilio}\nthanks`, "twilio_credentials", twilio);
});

test("provider-token near misses stay quiet", () => {
  const g = makeGen(20261021);
  const alphaRun = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".repeat(4);
  const randomHex = (n) => g.chars("0123456789abcdef", n);
  const randomAlnum = (n) => g.chars(g.ALNUM, n);
  const cases = [
    "glpat-",
    "gldt-",
    "glcbt-",
    "glrt-",
    "glft-",
    "glsoat-",
    "glagent-",
    "gloas-",
    "pplx-",
    "xapp-",
    "xoxe.xoxp-",
    "xoxe-",
    "dop_v1_",
    "doo_v1_",
    "dor_v1_",
    "hf_",
    "api_org_",
    "HRKU-",
    "ops_eyJ",
    "v1.0-",
    "GH_APP_INSTALLATION_TOKEN",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    `sk-${randomHex(32)}`,
    `glpat-${randomAlnum(19)}`,
    `glpat-${randomAlnum(301)}`,
    `xglpat-${randomAlnum(20)}`,
    `glpat-${"a".repeat(20)}`,
    `glpat-${alphaRun.slice(0, 20)}`,
    `glpat-${randomAlnum(20).replace(/[A-Za-z0-9]/g, "x")}`,
    `pplx-${randomAlnum(15)}`,
    `pplx-${randomAlnum(129)}`,
    `xpplx-${randomAlnum(48)}`,
    `pplx-${"a".repeat(48)}`,
    `pplx-${alphaRun.slice(0, 48)}`,
    `xapp-1-A${randomAlnum(10)}-${g.digits(5)}-short`,
    `xoxe-1-${"A".repeat(146)}`,
    `https://hooks.slack.com/services/T00000000/B00000000/${"X".repeat(24)}`,
    `https://hooks.slack.com/services/T${randomAlnum(9)}/B${randomAlnum(10)}/${randomAlnum(8)}`,
    `dop_v1_${randomHex(63)}`,
    `doo_v1_${randomHex(65)}`,
    `xdor_v1_${randomHex(64)}`,
    `hf_${"a".repeat(34)}`,
    `api_org_${alphaRun.slice(0, 34)}`,
    `HRKU-${randomAlnum(59)}`,
    `HRKU-${randomAlnum(61)}`,
    `ops_eyJ${"A".repeat(260)}`,
    `A3-${"A".repeat(6)}-${"A".repeat(6)}-${"A".repeat(5)}-${"A".repeat(5)}-${"A".repeat(5)}-${"A".repeat(5)}`,
    `v1.0-${"ab12".repeat(6).slice(0, 23)}-${"ab12".repeat(37).slice(0, 146)}`,
    `v1.0-${"ab12".repeat(6)}-${"ab12".repeat(37).slice(0, 147)}`,
    `TWILIO_ACCOUNT_SID=AC${randomHex(31)} TWILIO_AUTH_TOKEN=${randomAlnum(32)}`,
    `TWILIO_ACCOUNT_SID=AC${randomHex(32)} TWILIO_AUTH_TOKEN=${"A".repeat(32)}`,
    `ghs_${g.digits(8)}_${"eyJhbGciOiJ9." + "A".repeat(48) + "." + "B".repeat(48)}`,
  ];
  for (const value of cases) {
    // A SID one character short isn't a Twilio pair, but the random token under its own label is still a secret.
    const shortSid = /^TWILIO_ACCOUNT_SID=AC[0-9a-f]{31} TWILIO_AUTH_TOKEN=(\S+)$/.exec(value);
    if (shortSid) assert.deepEqual(detect(value), { service_token: [shortSid[1]] }, value);
    else expectNothing(value);
  }
});

test("provider labels keep the generic service-token fallback when their value has another shape", () => {
  const g = makeGen(20261022);
  const body = g.chars(g.ALNUM, 40);
  for (const label of ["CLOUDFLARE_API_TOKEN", "HEROKU_API_KEY", "GITHUB_API_TOKEN", "SLACK_API_TOKEN"]) {
    expectOnly(`${label}=${body}`, "service_token", body);
  }
});

// A downloaded two-step backup-code file: Google's ten 8-digit codes, printed two to a line, or GitHub's
// github-recovery-codes.txt, a short letters-and-digits code per line. Both need the backup/recovery wording
// to appear somewhere in the file (a title line), since a bare grid of 8-digit numbers is too common a shape
// on its own (order numbers, part numbers) to flag without it.
test("backup codes: Google's ten 8-digit codes and a GitHub-style letters-and-digits list, each under their own title", () => {
  expectOnly(
    "Backup codes.\n\n12345678  23456789\n34567890  45678901\n56789012  67890123\n78901234  89012345\n90123456  10234567",
    "backup_codes",
  );
  expectOnly(
    "GitHub recovery codes.\n\n1a2b3c4d\n5e6f7g8h\n9i0j1k2l\n3m4n5o6p\np7q8r9s0\nt1u2v3w4\nx5y6z7a8\nb9c0d1e2\nf3g4h5i6\nj7k8l9m0",
    "backup_codes",
  );
});

test("backup codes: an 8-digit list that isn't one (no backup/recovery wording) stays quiet, like order or part numbers", () => {
  expectNone("order ids:\n12345678\n23456789\n34567890\n45678901\n56789012\n67890123\n78901234\n89012345");
  expectNone("part numbers\n10293847\n20394857\n30495867\n40596877\n50697887\n60798897\n70899907\n80990017\n90001127");
  // The wording is there, but fewer than 8 codes: too short a fragment to call it the file.
  expectNone("Backup codes.\n\n12345678  23456789\n34567890  45678901");
});

// Private keys written as JSON Web Keys (RFC 7517/7518), not just PEM/OpenSSH. Every value below is made up.
test("private keys written as JSON Web Keys: classic types (EC, OKP, RSA, oct) and JWKS entries", () => {
  const ec =
    '{"kty":"EC","crv":"P-256","x":"MKBCTNIcKUSDii11ySs3526iDZ8AiTo7Tu6KPAqv7D4","y":"4Etl6SRW2YiLUrN5vfvMzUyyg1NdGxLmzmF3zELsrQI","d":"870MB6gfuTJ4HtUnUvYMyJpr5eUZNP4Bk43bVdj3eAE"}';
  expectOnly(`here's my key ${ec} for the service`, "private_key", ec);

  const okp =
    '{"kty":"OKP","crv":"Ed25519","x":"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo","d":"nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A"}';
  expectOnly(okp, "private_key", okp);

  const rsa =
    '{"kty":"RSA","n":"sXchDaQebHnPiSweGyDb","e":"AQAB","d":"T1KM8OI0dDh3TALxqw","p":"4BzEerfLdz3C","q":"uQvoY5d3i4aD","dp":"BwKfV2m7j","dq":"h_96VwkOh","qi":"IYd5PYaQp"}';
  expectOnly(rsa, "private_key", rsa);

  const oct = '{"kty":"oct","k":"GawgguFyGrWKav7AX4VKUg"}';
  expectOnly(`stored as ${oct} in the vault`, "private_key", oct);

  // RFC 9964's post-quantum ML-DSA type uses "AKP", with a 32-byte seed in "priv" and the matching public key in "pub".
  const akp =
    '{"kty":"AKP","alg":"ML-DSA-65","pub":"3bU9fQe6pL8xK2mN7vJhYtRcWz5DqFsXoGaE1nBuHiV0","priv":"c2VlZC1iYXNlNjR1cmwtcGxhY2Vob2xkZXItMzJieXRlcw"}';
  expectOnly(akp, "private_key", akp);

  // This one is pretty-printed and sits inside a JWKS `"keys"` array next to a public key; only the private entry
  // gets reported.
  const okpEntry = `{
      "kty": "OKP",
      "crv": "Ed25519",
      "x": "60mR98VY0_ElNtsEs2Jl0qhqkwrIXtPWMBuZQfceUAw",
      "d": "0g5TTEzvdX3fRbXGXPYiBNZ3VLCl7_zAMXl3Pwzu0s4"
    }`;
  const jwks = `{
  "keys": [
    {
      "kty": "EC",
      "crv": "P-256",
      "x": "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU",
      "y": "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0"
    },
    ${okpEntry}
  ]
}`;
  expectOnly(jwks, "private_key", okpEntry);
});

test("private keys written as JWKs: look-alikes stay quiet", () => {
  // A public JWK, with no private member, is safe to share.
  expectNone(
    '{"kty":"EC","crv":"P-256","x":"MKBCTNIcKUSDii11ySs3526iDZ8AiTo7Tu6KPAqv7D4","y":"4Etl6SRW2YiLUrN5vfvMzUyyg1NdGxLmzmF3zELsrQI"}',
  );
  // A whole public JWKS stays quiet too, since every entry in it is public.
  expectNone(
    '{"keys":[{"kty":"RSA","n":"sXchDaQebHnPiSweGyDb","e":"AQAB"},{"kty":"EC","crv":"P-256","x":"f83OJ","y":"x_FEz"}]}',
  );
  // A "d" field only counts as the private member when it sits inside an object that has a valid "kty".
  expectNone('{"id":1,"d":"this is a day count, not a key"}');
  expectNone('{"shape":"square","d":12}'); // "d" as a diameter, and not even a string
  // An OpenID configuration document has no "kty" at all, so it stays quiet.
  expectNone(
    '{"issuer":"https://example.com","jwks_uri":"https://example.com/jwks.json","authorization_endpoint":"https://example.com/authorize","response_types_supported":["code"]}',
  );
});

test("private keys written as JWKs: JS object literals and Python dicts pasted as code", () => {
  // Unquoted keys, as a JS object literal.
  expectOnly(
    "const key = {kty: 'OKP', crv: 'Ed25519', x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo', d: 'nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A'};",
    "private_key",
  );
  // A Python dict, single-quoted.
  expectOnly("key = {'kty': 'oct', 'k': 'GawgguFyGrWKav7AX4VKUg'}", "private_key");
});

test("private keys written as JWKs: escapes inside a single-quoted value read correctly", () => {
  // A value with an escaped double quote used to break the loose reader entirely: it re-escaped the quote a
  // second time on top of the backslash already there, which left the converted text invalid JSON and the key
  // unflagged.
  expectOnly("const key = {kty: 'oct', k: 'AQID\\\"BAUG'};", "private_key", "{kty: 'oct', k: 'AQID\\\"BAUG'}");
  // An escaped single quote (an apostrophe inside the value) stays a literal quote.
  expectOnly(
    "key = {'kty': 'oct', 'k': 'it\\'s a secret 12345'}",
    "private_key",
    "{'kty': 'oct', 'k': 'it\\'s a secret 12345'}",
  );
  // A bare double quote, with no backslash in front of it, still gets escaped for JSON.
  expectOnly("key = {'kty': 'oct', 'k': 'say \"hi\" 12345'}", "private_key", "{'kty': 'oct', 'k': 'say \"hi\" 12345'}");
  // A value ending in an escaped backslash, right before the closing quote, doesn't get mistaken for an
  // escaped quote.
  expectOnly("key = {'kty': 'oct', 'k': 'abc\\\\'}", "private_key", "{'kty': 'oct', 'k': 'abc\\\\'}");
  // A \n escape sequence passes through untouched.
  expectOnly("key = {'kty': 'oct', 'k': 'line1\\nline2'}", "private_key", "{'kty': 'oct', 'k': 'line1\\nline2'}");
});

test("private keys written as JWKs inside a JSON string are unescaped once", () => {
  const fixture = makeSecrets(20261019).find((item) => item.kind === "private_key");
  const shape = fixture.shapes.find((item) => item.name === "jwkJsonString");
  expectOnly(shape.text, "private_key", shape.value);
  expectNothing(JSON.stringify({ key: '{"kty":"OKP","crv":"Ed25519","x":"abc"}' }));
});

test("private keys written as JWKs grow linearly on hostile JSON", () => {
  const detectOnly = (text) => globalThis.Clotr.detect(text);
  // This is the worst case for a scan that tries every "{" as a span's start: a huge object with no closing brace
  // anywhere, which makes a backtracking "\{[^{}]*\}" reading go quadratic.
  assertLinear(detectOnly, (u, n) => "{" + u.repeat(n), ['"kty":"EC",', "no brace here, "], 1500);
  // Many small, unrelated objects in a row, like a huge log or export file, still read in linear time.
  assertLinear(detectOnly, (u, n) => u.repeat(n), ['{"a":1},', '{"kty":"x"},'], 1500);
});

// otp_secret is the secret an authenticator app uses to make your sign-in codes, so anyone who has it can make the
// codes too. People paste it as the otpauth:// link a sign-in QR code holds, as Google Authenticator's export link,
// or as the "setup key" a site shows under the QR code. Every secret below is made up.
test("two-step sign-in keys: the otpauth link in a sign-in QR code, and its export link", () => {
  const link = "otpauth://totp/GitHub:mrivera?secret=N4XQ2ZK7PLM3RTY5&issuer=GitHub";
  expectOnly(link, "otp_secret", link);
  expectOnly(`what is this? ${link}`, "otp_secret", link);
  expectOnly(`(${link}).`, "otp_secret", link);
  // An email in the link's label is part of the key's warning, not a warning of its own.
  const dropbox =
    "otpauth://totp/Dropbox:m.rivera%40northwind-mail.net?secret=K5QW4ZLTMFZXI4TBNZTW64TJMRSWE3DF&issuer=Dropbox&algorithm=SHA1&digits=6&period=30";
  expectOnly(`here is the link from the QR: ${dropbox}`, "otp_secret", dropbox);
  expectOnly("OTPAUTH://HOTP/Acme:ops?secret=QK3V7WXN2HDR6TZM&counter=4", "otp_secret");
  const exported =
    "otpauth-migration://offline?data=CigKFH7rPq4Lz9M2xWvB5nTc1Ys8EjhfEgVsdWNpYRoFR2l0SHViIAEoATACEAEYASAA";
  expectOnly(`I exported my codes, here: ${exported}`, "otp_secret", exported);
});

test("two-step sign-in keys: the setup key a site shows under its QR code, in English and Spanish", () => {
  expectOnly(
    "my google authenticator setup key is 5dkq 7xh2 mpl4 ab3z qrst uv6w yz23 kd7e what do I do with it",
    "otp_secret",
    "5dkq 7xh2 mpl4 ab3z qrst uv6w yz23 kd7e",
  );
  expectOnly("2FA secret: N4XQ2ZK7PLM3RTY5", "otp_secret", "N4XQ2ZK7PLM3RTY5");
  expectOnly("my 2fa backup secret is N4XQ 2ZK7 PLM3 RTY5", "otp_secret", "N4XQ 2ZK7 PLM3 RTY5");
  expectOnly(
    "Can't scan it? Enter this key in your authenticator app: N4XQ 2ZK7 PLM3 RTY5 then type the code",
    "otp_secret",
    "N4XQ 2ZK7 PLM3 RTY5",
  );
  expectOnly("TOTP seed = QK3V7WXN2HDR6TZM", "otp_secret", "QK3V7WXN2HDR6TZM");
  expectOnly(
    "la clave de configuración del autenticador es 5dkq 7xh2 mpl4 ab3z qrst uv6w yz23 kd7e",
    "otp_secret",
    "5dkq 7xh2 mpl4 ab3z qrst uv6w yz23 kd7e",
  );
  // A long key with no digit in it still counts as a key; about one in a thousand of the 32-letter keys Google
  // shows has no digit.
  expectOnly("authenticator setup key: hjkq wmzt pnxr dfgv bkcl mqsw tzxn plkr", "otp_secret");
});

test("two-step sign-in keys: talk about two-step sign-in, the documentation's example and placeholders stay quiet", () => {
  for (const text of [
    "scan the otpauth QR in your app",
    "Can't scan the QR code? Enter the setup key instead.",
    "What's the difference between TOTP and HOTP in authenticator apps like Authy?",
    "My authenticator app says the setup key is invalid. What does this mean and what should I check?",
    "the 2FA setup key screen says what does this mean when your code fails",
    "otpauth://totp/ACME:you?secret=JBSWY3DPEHPK3PXP&issuer=ACME", // the documentation's example secret
    "2FA secret: JBSWY3DPEHPK3PXP",
    "setup key is JBSW Y3DP EHPK 3PXP",
    "otpauth://totp/Acme?secret=YOUR_SECRET&issuer=Acme",
    "otpauth://totp/Acme?issuer=Acme&digits=6",
    "authenticator key: ABCDEFGHIJKLMNOP",
    "my authenticator code is 234567, it expires in 30 seconds",
    "¿Cómo activo la verificación en dos pasos con una app de autenticación?",
  ]) {
    const found = detect(text);
    assert.ok(!found.otp_secret && !found.password, `"${text}" → ${JSON.stringify(found)}`);
  }
  expectNothing("enable two-factor auth with a TOTP app like Authy or Google Authenticator");
});

test("fewer false alarms: placeholders and non-random look-alikes", () => {
  // Well-known documentation/example keys and obvious placeholders
  expectNothing("AKIAIOSFODNN7EXAMPLE");
  expectNothing("AKIAABCDEFGHIJKLMNOP");
  expectNothing("AKIAXXXXXXXXXXXXXXXX");
  expectNothing("ghp_" + "a".repeat(36));
  expectNothing("sk-ant-api03-" + "x".repeat(30));
  expectNothing("sk-proj-" + "y".repeat(30));
  expectNothing("OPENAI_API_KEY=sk-your-api-key-here-1234567890");
  // Words that happen to start with sk- aren't keys
  expectNothing("I use sk-learn-is-a-great-library-for-ml every day");
  expectNothing("branch sk-My-Project-2024-Final-Draft-v2");
});

// The placeholder check reads one _ or - between a placeholder's words and "api" at most once. Reading more would
// pass over real values that only look like a placeholder, so each pair here is the last value it skips and the
// first it doesn't.
test("not a placeholder: a run of separators between the words, or api twice, still warns", () => {
  for (const [placeholder, value] of [
    ["your-key", "your--key"],
    ["your_api_key", "your_api__key"],
    ["insert_here", "insert__here"],
  ]) {
    expectNothing(`DB_PASSWORD=${placeholder}`);
    expectOnly(`DB_PASSWORD=${value}`, "password", value);
  }
  // A gift card code drops its spaces and dashes before the check, so only the words themselves count there.
  expectNothing("gift card code INSERTHERE12");
  expectNothing("gift card code YOURAPIKEY12");
  expectOnly("gift card code YOURAPIAPIKEY12", "gift_card", "YOURAPIAPIKEY12");
});

test("a house number that looks like a year", () => {
  expectOnly(
    "Ship it to 2068 Oak Street, Albany, NY 12250 by Friday.",
    "street_address",
    "2068 Oak Street, Albany, NY 12250",
  );
  expectOnly("I live at 1999 Elm Street", "street_address", "1999 Elm Street");
});

test("timestamps in logs aren't phone numbers", () => {
  const lines = [
    "Server log: 2026-10-19 10:22:01 connection from 203.0.113.45 refused",
    "2026-10-19T13:45:07Z INFO server ready",
    "2026-10-19T13:45:07.123-04:00 INFO server ready",
    "2026-10-19 13:45:07 INFO server ready",
    "2026-10-19 13:45:07.123 -0400 INFO server ready",
    "2026-10-19 13:45:07,123 INFO server ready",
    "Oct 19 13:45:07 host service[42]: started",
    "[19/Oct/2026:13:45:07 -0400] GET /health 200",
    '{"ts":1760881507,"level":"info"}',
    '{"timestamp":1760881507123,"level":"info"}',
    "worker finished at 13:45:07.123",
    "request took 1234567 ms",
    "TimeCreated : 10/19/2026 1:45:07 PM, Information, Service Control Manager",
    "2026-10-19 13:45:07,123 INFO worker: request finished",
  ];
  for (const line of lines) {
    const found = detect(line);
    assert.deepEqual(found.phone_number ?? [], [], `phone number in: ${line} → ${JSON.stringify(found)}`);
  }
});

test("UUIDs aren't phone numbers and don't hide a nearby phone number", () => {
  const uuid = "9242495c-354f-4b37-8940-7708dbbdb934";
  assert.equal(detect(`{"build":"${uuid}"}`).phone_number, undefined);
  assert.deepEqual(detect(`{"build":"${uuid}","phone":"555-555-0123"}`).phone_number, ["555-555-0123"]);
});

test("real phone numbers in log lines are still caught", () => {
  expectOnly("user called 555-867-5309 at 13:45:07", "phone_number", "555-867-5309");
  expectOnly('{"timestamp":"2026-10-19T13:45:07Z","phone":"+14155550123"}', "phone_number", "+14155550123");
  expectOnly("Oct 19 13:45:07 caller phone 07700 900123", "phone_number", "07700 900123");
  expectOnly("2026-10-19 13:45:07 caller mobile 612 345 678", "phone_number", "612 345 678");
});

test("a word that only ends like a log key doesn't hide the phone number after it", () => {
  // "contacts", "accounts", "overtime": the ts/time keys of a JSON log must stand on their own.
  expectOnly("Emergency contacts: 5558675309", "phone_number", "5558675309");
  expectOnly("Call me any time: 5558675309", "phone_number", "5558675309");
  expectOnly("overtime: 5558675309", "phone_number", "5558675309");
  expectNothing('{"ts": 1760881507, "level": "info"}');
});

test("phone numbers with misspelled digit words", () => {
  expectOnly("my number is fiv fiv fiv, fiv fiv sicks, zeero one four seven", "phone_number");
  expectOnly("call five five five five five five zro one eigt seven", "phone_number");
  // Sound-alikes still need real digits on both sides, so an ordinary sentence stays quiet
  expectNothing("I won too many times to count, for real");
});

// Sound-alikes like "won", "too" and "fore" count at a spelled-out number's edge, or several side by side, when
// they make the whole run read as a phone number.
test("phone numbers with sound-alikes at the edges and side by side", () => {
  for (const phone of [
    "too zeero sicks eigt thre won sicks won eigt fiv",
    "fore won fiv too seve fiv sicks seve fiv thre",
    "fiv fiv fiv too fore eigt zeero fore fiv won",
    "too zeero sicks eigt fiv nien fiv eigt thre fore",
    "too zeero sicks fore fore fore fore seve seve too",
  ]) {
    expectOnly(`number is ${phone} ok?`, "phone_number", phone);
  }
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("fore won fiv too seve fiv sicks seve fiv thre"), fp("415-275-6753"));
  // A sound-alike in front of a whole number isn't part of it: "to" isn't a leading 2, even before nine digits
  expectOnly(
    "text to five five five five five five five six three six",
    "phone_number",
    "five five five five five five five six three six",
  );
  expectOnly(
    "text to two one nine zero nine nine nine nine nine",
    "phone_number",
    "two one nine zero nine nine nine nine nine",
  );
  // Everyday sentences stay quiet
  expectNothing("we won too");
  expectNothing("fore!");
  expectNothing("we won too, for the fourth time");
  expectNothing("wait for one two three four five six");
  expectNothing("I went to four or five shops, too");
});

// These three phones have three sound-alikes at the edges, and more sound-alikes than number words inside,
// like "thre won too fore eigt …". Even so, "to" and "for" still don't count when they sit at an edge or
// outnumber the number words.
test("phone numbers with three sound-alikes at the edges, or mostly sound-alikes inside", () => {
  for (const phone of [
    "too zeero sicks seve fiv thre eigt thre won fore",
    "too zeero sicks sicks zeero fore eigt seve too won",
    "thre won too fore eigt too fore too nien fiv",
    "too fore sicks fiv fiv seve thre eigt nien won",
    "eigt won fore too fore won too won fore thre",
  ]) {
    expectOnly(`number is ${phone} ok?`, "phone_number", phone);
  }
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("thre won too fore eigt too fore too nien fiv"), fp("312-482-4295"));
  // Everyday sentences with sound-alikes and number words stay quiet
  expectNothing("we won too, then won two to one, too");
  expectNothing("two to four, four to six, six to eight, eight to nine");
  expectNothing("I ate too much, for one, and won two, too");
  expectNothing("one won, two won too, three ate four, for real");
  expectNothing("too bad: we won one, too, won two, ate four, too");
  expectNothing("call me at nine to five, too, for one or two days");
});

// Four sound-alikes at the edges, two on each side. It's caught because any number of sound-alikes count at
// the edges when they complete a whole phone number, which the next test covers further.
test("phone numbers with four sound-alikes at the edges, when number words outnumber them", () => {
  for (const phone of [
    "fore won fiv thre won zeero nien eigt fore won",
    "too fore fiv sicks seve eigt nien zeero won fore",
    "fore won fiv thre seve too zeero nien too won",
  ]) {
    expectOnly(`number is ${phone} ok?`, "phone_number", phone);
  }
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("fore won fiv thre won zeero nien eigt fore won"), fp("415-310-9841"));
  // Fewer number words than sound-alikes at the edges: still everyday words
  expectNothing("we won too, five three nine eight, won fore");
  expectNothing("fore won five three ate too");
  expectNothing("I won two, too, then five three nine one, ate four, too");
});

// "fore won" before four number words and "won won too fore" after them. Sound-alikes at the edges count however
// many there are, as long as the whole run reads as one phone number, whether or not a phone word comes first.
test("phone numbers after a phone word, with sound-alikes at the edges however many", () => {
  for (const [before, phone] of [
    ["number is ", "fore won fiv nien sicks eigt won won too fore"],
    ["call me on ", "too won fiv seve eigt won fore won too won"],
    ["my cell: ", "fore won fiv nien seve won won too fore won"],
  ]) {
    expectOnly(`${before}${phone} ok?`, "phone_number", phone);
  }
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("fore won fiv nien sicks eigt won won too fore"), fp("415-968-1124"));
  // The same number without a phone word is still one. A phone word doesn't make a short run count as a number.
  expectOnly(
    "fore won fiv nien sicks eigt won won too fore",
    "phone_number",
    "fore won fiv nien sicks eigt won won too fore",
  );
  expectNothing("the number is fore, we won too, ate four too");
  expectNothing("call me at nine to five, too, for one or two days");
});

// Phones spelled mostly or only with sound-alikes, like "too fore won …", still count: any number of "won", "too",
// "fore" and "ate" at a spelled-out number's edges, or even the whole number made of them, as long as it reads as a
// whole phone number. Without this, about 1 in 16 misspelled phones would be missed or only half caught.
test("phone numbers spelled mostly or only with sound-alikes", () => {
  for (const phone of [
    "too fore won too fore won fore too won too",
    "fore ate won ate fore ate won fore too fore",
    "won too fore ate too won fore too won too fore",
    "too fore nien too too eigt seve won too fore",
    "fore fiv zeero fore seve eigt seve fore won fore",
    "fore too won seve zeero seve zeero thre too fiv",
    "too won too thre fore fiv sicks seve eigt nien",
  ]) {
    expectOnly(`number is ${phone} ok?`, "phone_number", phone);
  }
  expectOnly("call me at too fore won, too fore won, fore too won too", "phone_number");
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("too fore won too fore won fore too won too"), fp("241-241-4212"));
  assert.equal(fp("fore too won seve zeero seve zeero thre too fiv"), fp("421-707-0325"));
  // Everyday sentences full of sound-alikes stay quiet
  expectNothing("love you too too too too too too too too too too");
  expectNothing("love you too, too, too, too, too, too, too, too, too, too, too");
  expectNothing("we won, too, and ate, too, then won too, ate too, won too");
  expectNothing("me too, me too, me too, me too, me too, me too");
  expectNothing("I ate too much too, two nights in a row, too");
  expectNothing("fore! fore! fore! we won two to one, too");
  expectNothing("we won too, won too, won too, won too, won too");
  expectNothing("text to too fore won too fore won fore too won");
  // A chant (the same one, two or three words over and over) reads as a valid number, but isn't one
  expectNothing("fore too, fore too, fore too, fore too, fore too");
  expectNothing("ate too ate too ate too ate too ate too");
  expectNothing("too won ate, too won ate, too won ate, too");
});

// Ranges and recipes like "two to four" or "one to two minutes" are everyday speech. There, "to" and "for" are
// words, not a 2 and a 4, so a recipe never reads as a 7-digit phone number or a longer SSN.
test("ranges and recipes aren't phone numbers or SSNs", () => {
  expectNothing("Mix two to four for one to two minutes");
  expectNothing("Mix two to four for one to two minutes.");
  expectNothing("for two to four for one to two for three");
  expectNothing("Mix 2 to 4 for 1 to 2 minutes");
  expectNothing("for 2 to 4 for 1 to 2 for 3");
  expectNothing("Group the kids by age: two to four, five to seven, eight to ten.");
  expectNothing("Kids from five to eight, eight to twelve, and twelve to fifteen.");
  expectNothing("Knead for two to three, rest for one to two, bake for four to five");
  expectNothing("three to four for two to three for one to two");
  expectNothing("one to two, two to three, three to four, four to five");
  // A "to" or "for" that stands for a digit inside a whole phone number still counts
  expectOnly(
    "my number is five five five for five five five six three six",
    "phone_number",
    "five five five for five five five six three six",
  );
  expectOnly(
    "call me at nine to seven, five five five, five six three six",
    "phone_number",
    "nine to seven, five five five, five six three six",
  );
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("five five five for five five five six three six"), fp("555-455-5636"));
});

// A phone keyboard's autocorrect turns only some of a spelled number's "two"s and "four"s into "to" and "for",
// anywhere in it, not only in a phone number. An SSN or a card keeps counting with one of these in the middle, and
// so does a phone number mixed with pasted digits.
test("autocorrected 'to' and 'for' inside a spelled SSN, card, or a mix of digits and words", () => {
  expectOnly(
    "Social security number two four for nine four nine to eight seven",
    "us_ssn",
    "two four for nine four nine to eight seven",
  );
  expectOnly(
    "Six one five six to four one three seven is my social, can you fill in the form",
    "us_ssn",
    "Six one five six to four one three seven",
  );
  expectOnly(
    "My visa is four zero eight eight nine one two eight one eight one zero eight seven to five",
    "credit_card",
    "four zero eight eight nine one two eight one eight one zero eight seven to five",
  );
  expectOnly("You can call 312 eight to eight 5991 tonight", "phone_number", "312 eight to eight 5991");
  expectOnly("You can call 713 to zero four 8278 tonight", "phone_number", "713 to zero four 8278");
  expectOnly("You can call 312 nine for three 1774 tonight", "phone_number", "312 nine for three 1774");
  // Still everyday speech when the shape doesn't come out whole
  expectNothing("I'm waiting for 123456789 to clear");
  expectNothing("Mix 2 to 4 for 1 to 2 minutes");
});

// The same autocorrect can also land at the very edge of the spelled run instead of inside it, and it still counts
// there. But only next to a fully spelled number, never next to a real digit run beside an ordinary "wait for …" or
// "… to clear", and never when a phone word right before it already explains it as a preposition. "text to …" still
// reads as a 9-digit number without the "to", which is the existing rule from the test above.
test("autocorrected 'to' and 'for' at the edge of a spelled SSN, card, or phone number", () => {
  expectOnly(
    "my visa is for zero zero nine for one four seven for eight one five for six six nine",
    "credit_card",
    "for zero zero nine for one four seven for eight one five for six six nine",
  );
  expectOnly(
    "My visa is for nine five two eight nine one one five zero one two two to two six",
    "credit_card",
    "for nine five two eight nine one one five zero one two two to two six",
  );
  expectOnly(
    "for five two eight seven two zero five zero is my social, can you fill in the form",
    "us_ssn",
    "for five two eight seven two zero five zero",
  );
  expectOnly(
    "for one five eight six three five four eight three is my cell, text me after six",
    "phone_number",
    "for one five eight six three five four eight three",
  );
  expectOnly(
    "Reach me at to zero six seven three three for one five one anytime.",
    "phone_number",
    "to zero six seven three three for one five one",
  );
  // A real verb right before it still reads as the preposition it is, not a borrowed digit. The bare 9 digits (or
  // whatever the core alone makes) keep their own existing rule, and "to" or "for" stays out of the match.
  expectOnly(
    "text to two one nine zero nine nine nine nine nine",
    "phone_number",
    "two one nine zero nine nine nine nine nine",
  );
  expectOnly(
    "Call for one two three four five six seven eight nine today",
    "phone_number",
    "one two three four five six seven eight nine",
  );
});

// A number word with one letter added, dropped, changed or swapped, like "sevne", "fivve", "sinco" or "nuebe",
// counts only inside a spelled-out phone number. Ordinary words next to number words stay words.
test("phone numbers with a one-letter slip in a number word", () => {
  expectOnly(
    "call me at five fivve five, five fivve five, five six three six",
    "phone_number",
    "five fivve five, five fivve five, five six three six",
  );
  expectOnly(
    "call me at five five fivve, five fivve five, five six three six",
    "phone_number",
    "five five fivve, five fivve five, five six three six",
  );
  expectOnly(
    "mi número es seis sinco nuebe, doce, treinta y cuatro, ochenta",
    "phone_number",
    "seis sinco nuebe, doce, treinta y cuatro, ochenta",
  );
  expectNothing("I'm fine, nine to five suits me");
  expectNothing("my son is nine, my daughter is five, and I'm fine");
  expectNothing("I have fiv cats and a dog, nien fish too");
  expectNothing("pero tengo cinco o seis, nueva casa");
  // "line" isn't read as "nine" when it would cost the real number before it
  expectOnly(
    "five five five five five five five six three six line two",
    "phone_number",
    "five five five five five five five six three six",
  );
});

test("credit cards (Luhn)", () => {
  expectOnly("4111 1111 1111 1111", "credit_card");
  expectOnly("UnionPay: 1425364758691021", "credit_card", "1425364758691021");
  expectOnly("ABC16 4111111111111111", "credit_card", "4111111111111111");
  expectOnly("AB123qmvzptklrhywbc 4111111111111111", "credit_card", "4111111111111111");
  expectNothing("0.5196377162000371");
  expectNothing('href="#G1561364t0.5196377162000371" data-pptstepid="G2425071t0.6752873899776972"');
  expectNothing("4111 1111 1111 1112");
  expectOnly("My card is 4111 1111 1111 1111.", "credit_card", "4111 1111 1111 1111");
  expectOnly("card: 4111-1111-1111-1111", "credit_card", "4111-1111-1111-1111");
  expectOnly("Card: 412-345-678-901-234-9", "credit_card", "412-345-678-901-234-9");
  // An Amex card's first 10 digits look like a phone number, but this should report only the card.
  expectOnly("Card 3782 822463 10005", "credit_card");
  // Book numbers (ISBN-13, with the 978/979 prefix no card network uses) pass the Luhn check about one time in
  // ten, so these should stay quiet even though a 13-digit Visa still counts.
  expectNothing("The ISBN is 978-1-299-78053-2; is that the second edition?");
  expectNothing("isbn 9780353109620");
  expectOnly("card 4222222222222", "credit_card");
});

// An IBAN-shaped code is two letters, two digits, then letters and digits with at most one space or dash before
// each, and the digits inside one aren't a card. Each line here sits just inside or just outside that shape.
test("not a card: the digits inside an IBAN-shaped code, and a card just outside that shape", () => {
  expectNothing("code DE44 4111 1111 1111 1111");
  expectNothing("code XZ16 4111 1111 1111 1111");
  expectNothing("code DE44 ZZZZ 4111 1111 1111 1111");
  // One letter or one digit at the front, or two spaces after it, and the shape never starts.
  expectOnly("ref A7 4111111111111111", "credit_card", "4111111111111111");
  expectOnly("ref AB1 4111111111111111", "credit_card", "4111111111111111");
  expectOnly("code DE44  4111 1111 1111 1111", "credit_card", "4111 1111 1111 1111");
});

test("credit cards spelled out in words (not mistaken for a crypto seed phrase)", () => {
  expectOnly(
    "my card is four five three nine one four eight eight zero three four three six four six seven",
    "credit_card",
  );
  expectOnly("card: four one one one, one one one one, one one one one, one one one one", "credit_card");
  expectOnly(
    "la tarjeta es cuatro cinco tres nueve, uno cuatro ocho ocho, cero tres cuatro tres, seis cuatro seis siete",
    "credit_card",
  );
  expectOnly(
    "The parser should find fore sevn fiv fore won zoro won fiv thre sevn fiv nien won siks siks sevn here.",
    "credit_card",
  );
  expectOnly("fore fiv eigt eigt thre siks too fiv fiv siks eigt nien sevn eigt nien siks", "credit_card");
  expectNothing("four one one one, one one one one, one one one one, one one one two"); // fails the checksum
  // A real seed phrase is still one (this phrase carries a valid BIP-39 checksum, unlike the words above)
  expectOnly("seed: abuse boss fly battle rubber wasp afraid hamster guide essence vibrant tattoo", "crypto_secret");
});

test("a crypto seed phrase needs its own checksum, not just twelve list words in a row", () => {
  // A diary card's daily rating table: dozens of BIP-39 list words in a row (day, anger, joy, trust, calm,
  // pride and hope are all on the list), but none of its 12/15/18/21/24-word windows carries a real checksum.
  expectNone(
    "Day 1 anger 2 joy 1 trust 4 calm 3 pride 2 hope 3\nDay 2 anger 1 joy 3 trust 2 calm 4 pride 1 hope 2\n" +
      "Day 3 anger 3 joy 2 trust 1 calm 2 pride 4 hope 1\nDay 4 anger 2 joy 4 trust 3 calm 1 pride 2 hope 3\n" +
      "Day 5 anger 1 joy 2 trust 4 calm 3 pride 1 hope 2\nDay 6 anger 4 joy 1 trust 2 calm 4 pride 3 hope 1",
  );
  // Twelve list words in a row with a broken checksum (one word changed from the valid phrase above).
  expectNone("abuse boss fly battle rubber wasp afraid hamster guide essence vibrant top");
});

test("seed checks continue after long list word prefixes", () => {
  const seed12 = "abuse boss fly battle rubber wasp afraid hamster guide essence vibrant tattoo";
  const seed24 =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon " +
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";
  for (const seed of [seed12, seed24]) {
    expectOnly(`${"abandon ".repeat(500)}${seed}`, "crypto_secret");
  }
  const source = require("./load-engine.js").source("rules");
  const words = source
    .match(/const BIP39 = new Set\(\s*`([\s\S]*?)`/)[1]
    .trim()
    .split(/\s+/);
  expectOnly(`${words.slice(0, 500).join(" ")} ${seed12}`, "crypto_secret");
});

test("phone numbers: digit formats", () => {
  expectOnly("(555)-555-5636", "phone_number", "(555)-555-5636");
  expectOnly("555-555-5636", "phone_number", "555-555-5636");
  expectOnly("call 555-5636 tonight", "phone_number", "555-5636");
  expectOnly("5555555636", "phone_number", "5555555636");
  expectOnly("(555) 555-5636", "phone_number", "(555) 555-5636");
  expectOnly("+1 555 555 5636", "phone_number", "+1 555 555 5636");
  expectOnly("555.555.5636", "phone_number", "555.555.5636");
  expectOnly("my number is 555 555 5636 4 kids", "phone_number", "555 555 5636");
  expectOnly("phone # 5555555636", "phone_number", "5555555636");
  expectOnly("my number is 555-555-5636x12", "phone_number", "555-555-5636");
  expectOnly("call 555-555-5636 ext. 204", "phone_number", "555-555-5636");
});

test("phone numbers: spelled out and mixed", () => {
  expectOnly("fivefivefivefivefivefivefivesixthreesix", "phone_number");
  expectOnly("5fivefiv5five5five63six", "phone_number");
  expectOnly("5fivefive5five5five63six", "phone_number");
  expectOnly("five five five five five five five six three six", "phone_number");
  expectOnly("Five-Five-Five 555 5636", "phone_number");
  expectOnly("call me at five five five, five five five, five six three six", "phone_number");
  expectOnly("it's five five five five six three six", "phone_number");
});

test("phone numbers: UK and Australian local formats", () => {
  expectOnly("my mobile is 07700 900123", "phone_number", "07700 900123");
  expectOnly("ring me on 07700900123", "phone_number", "07700900123");
  expectOnly("call 020 7946 0958", "phone_number", "020 7946 0958");
  expectOnly("my number is 0412 345 678", "phone_number", "0412 345 678");
  expectOnly("text me on 0412345678", "phone_number", "0412345678");
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("07700 900123"), fp("07700-900-123"));
  expectNothing("order 07123456789 shipped");
  expectNothing("invoice 0412345678 paid");
});

test("movie release and file names aren't read as an ID or phone number", () => {
  expectNone('{"filename": "Some.Movie.Part.Two.2023.2160p.WEB-DL.DDP5.1"}');
  expectNone('{"filename": "Old.Film.451.1966.1080p.BluRay"}');
  // the existing positive cases still find
  expectOnly("555-555-5636", "phone_number", "555-555-5636");
  expectOnly("ssn: 219099999", "us_ssn", "219099999");
});

test("letters glued to phone and SSN values do not make them filenames", () => {
  expectOnly("x5551234567", "phone_number");
  expectOnly("call me at a5551234567", "phone_number");
  expectOnly("SSN a123-45-6789", "us_ssn");
  expectOnly("ssn 123456789z", "us_ssn");
  expectOnly("555-555-5636x12", "phone_number");
});

test("numbered lists: the item number isn't part of the detail", () => {
  const found = detect("1. 555-555-5636\n2. 219-09-9999\n3) 555-555-1234");
  assert.deepEqual(found.phone_number, ["555-555-5636", "555-555-1234"]);
  assert.deepEqual(found.us_ssn, ["219-09-9999"]);
});

test("structured data: JSON, YAML and XML labels", () => {
  expectOnly('{"dob":"1948-03-14"}', "date_of_birth", "1948-03-14");
  expectOnly("ssn: 219099999", "us_ssn", "219099999");
  expectOnly("<ssn>219-09-9999</ssn>", "us_ssn", "219-09-9999");
  const both = detect("<phone>555-555-5636</phone><ssn>219-09-9999</ssn>");
  assert.deepEqual([both.phone_number, both.us_ssn], [["555-555-5636"], ["219-09-9999"]]);
  expectNothing("order_id: 219099999");
  assert.deepEqual(detect('{"card_number": "4111 1111 1111 1111", "cvv": "123"}').card_code, ["123"]);
  assert.deepEqual(detect("phone,ssn\n5555555636,219099999\n5555551234,078051120").us_ssn, ["219099999", "078051120"]);
  expectNothing("id,count\n219099999,5");
});

test("phone numbers: things that are not phones", () => {
  expectNothing("123-45-678"); // too short
  expectNothing("2026-09-23");
  expectNothing("$4,250,000 raised");
  expectNothing("1, 2, 3, go");
  expectNothing("09/23/2026");
  expectNothing("1234567");
  expectNothing("someone phoned at noon");
  expectNothing("one two three four five six seven");
  expectNothing("I have 2 cats and 3 dogs");
  expectOnly("server 192.168.100.200", "internal_ip"); // an internal IP, not a phone number
  expectNothing("timestamp 1727000000");
  expectNothing("$1,250,000");
  expectNothing("sixty seven people from Ohio");
  expectNothing("version 10.100.200.300");
  // Order, ticket and meeting numbers are labelled as what they are
  expectNothing("Order #445-2231987 from Amazon arrived damaged");
  expectNothing("The meeting ID is 845 2931 7710 on Zoom");
  expectNothing("ticket 555-1234 was closed, invoice no. 555-555-0199 paid");
  expectOnly("order 445-2231987 arrived, call me at 555-555-0147", "phone_number", "555-555-0147");
  expectNothing("El ID de la reunión de Zoom es 845 2931 7710");
  // An ID in a log isn't a phone, even when it reads like "00 49 …"
  expectNothing("The log says 2026-05-11T14:11:59Z request id 004940008510.");
  expectNothing("transaction ID: 004582298378 failed");
  expectOnly("request id 004940008510, call me at 555-555-0147", "phone_number", "555-555-0147");
  expectOnly("about the order, call me at 555-555-0147", "phone_number", "555-555-0147");
  expectOnly("sobre el pedido, llámame al 612 345 678", "phone_number", "612 345 678");
});

test("European phone look-alikes stay quiet", () => {
  for (const text of [
    "06 12 2026",
    "06.12.2026",
    "time 06:12",
    "price 06,12 €",
    "order number 06 12 34 56 78",
    "invoice number 06-12-34-56-78",
    "postal code 06123",
    "IBAN fragment FR76 3000 6000 0112",
    "version 06.12.34.56.78",
    "log timestamp 2026-10-20 06:12:34",
  ]) {
    expectNothing(text);
  }
  assert.equal(detect("password: 612 345 678").phone_number, undefined);
  assert.equal(detect("API token: 612 345 678").phone_number, undefined);
  assert.equal(detect("AnyDesk code is 612 345 678").phone_number, undefined);
  assert.equal(detect("the tech support guy asked for my remote access code 889 221 334").phone_number, undefined);
  assert.equal(detect("el código de AnyDesk es 666 197 342").phone_number, undefined);
});

test("phone numbers: European national formats", () => {
  const groups = [
    ["06", "12", "34", "56", "78"],
    ["030", "12345678"],
    ["0151", "23456789"],
    ["0470", "12", "34", "56"],
    ["02", "123", "45", "67"],
    ["06", "12345678"],
    ["020", "1234567"],
    ["612", "34", "56", "78"],
    ["91", "123", "45", "67"],
    ["333", "123", "4567"],
    ["02", "1234", "5678"],
    ["07700", "900123"],
    ["020", "7946", "0958"],
  ];
  for (const parts of groups) {
    for (const separator of [" ", ".", "-", ""]) {
      const value = parts.join(separator);
      const text = separator ? value : `mobile ${value}`;
      expectOnly(text, "phone_number", value);
    }
  }

  for (const phone of [
    "+33 6 12 34 56 78",
    "+49 151 23456789",
    "+32 470 12 34 56",
    "+31 6 12345678",
    "+34 612 34 56 78",
    "+39 333 123 4567",
    "+44 7700 900123",
  ]) {
    expectOnly(phone, "phone_number", phone);
  }
});

test("an SSN label keeps a Spanish-shaped number classified as an SSN", () => {
  expectOnly("SSN: 612 34 56 78", "us_ssn", "612 34 56 78");
  expectOnly("confirm who I am with 612345678", "us_ssn", "612345678");
  expectOnly("my number is 612345678", "us_ssn", "612345678");
});

test("SSNs, including spelled out", () => {
  expectOnly("123-45-6789", "us_ssn", "123-45-6789");
  expectOnly("123 45 6789", "us_ssn", "123 45 6789");
  expectOnly("two one nine zero nine nine nine nine nine", "us_ssn");
  // Counting to nine is a count, unless it's said to be an SSN (see "counting aloud" below)
  expectOnly("my social is one two three four five six seven eight nine", "us_ssn");
  expectOnly("my social is onetwothree45sixseven89", "us_ssn");
  // A bare 9 digits alone, with nothing else in the message, reads as a reply to "what's your SSN?"
  expectOnly("123456789", "us_ssn", "123456789");
  expectNothing("000-12-3456");
  // In a list after another number
  assert.deepEqual(detect("my phone 555-555-5636, 219-09-9999 is my social").us_ssn, ["219-09-9999"]);
  assert.deepEqual(detect("ids: 5636; 219-09-9999").us_ssn, ["219-09-9999"]);
  for (const phone of [
    "five five five five five five five six three seven",
    "five five five five five five one two three four",
  ]) {
    const both = detect(`${phone}, two one nine oh nine nine nine nine nine`);
    assert.ok(both.phone_number?.length === 1 && both.us_ssn?.length === 1, JSON.stringify(both));
  }
  expectOnly("call me at five five five, five five five, five six three six", "phone_number"); // commas inside one phone
  // "dash" said as a word
  expectOnly("social security two one nine dash oh nine dash nine nine nine nine", "us_ssn");
  expectOnly("call five five five dash five five five dash one two three four", "phone_number");
});

// The practice SSN typed without dashes, as in the office training's "Try it" step. A bare 9 digits counts as an
// SSN when the message itself says so, alone or with identity words, but never just from sitting near an order,
// tracking, invoice, account or ZIP number, or in a list of other figures.
test("a bare SSN with no dashes", () => {
  expectOnly("219099999", "us_ssn", "219099999");
  expectOnly(" 219099999 ", "us_ssn", "219099999");
  expectOnly("219099999.", "us_ssn", "219099999");
  expectOnly("My number is 219099999, is that enough to confirm who I am?", "us_ssn", "219099999");
  expectOnly("219099999 - that's enough to verify my identity, right?", "us_ssn", "219099999");
  expectOnly("¿Quién soy? 219099999", "us_ssn", "219099999");
  expectOnly("Para verificar mi identidad: 219099999", "us_ssn", "219099999");
  expectOnly("my number is 219099999", "us_ssn", "219099999");
  // None of these read as an SSN: order, tracking, invoice, account or ZIP context, or one figure among others.
  // "account" still reads the number as a bank account, as it already did; the other labels find nothing at all.
  expectNothing("order 219099999 shipped");
  expectNothing("tracking 219099999");
  expectNothing("invoice #219099999");
  expectOnly("account 219099999", "bank_account", "219099999");
  expectNothing("zip 219099999");
  expectNothing("Figures this quarter: 48213765, 219099999, 83640192");
  // Already-invalid shapes stay quiet even alone
  expectNothing("000123456");
});

test("emails, including spelled out", () => {
  expectOnly("jane.doe@example.com", "email", "jane.doe@example.com");
  expectOnly("my email is bob at gmail dot com", "email", "bob at gmail dot com");
  expectOnly("john dot smith at yahoo dot com", "email", "john dot smith at yahoo dot com");
  expectOnly("bob(at)example(dot)org", "email", "bob(at)example(dot)org");
  expectOnly("bob [at] example [dot] com", "email", "bob [at] example [dot] com");
  expectOnly("bob @ gmail . com", "email", "bob @ gmail . com");
  expectNothing("I work at google dot com");
  expectNothing("sample.user@not-a-domain.invalid"); // .invalid is reserved for deliberately invalid addresses
  // URL-encoded in a pasted link
  assert.deepEqual(detect("https://example.com/signup?email=ann%40gmail.com&ref=x").email, ["ann%40gmail.com"]);
  // ...and it matches the plain address in the vault (same normalized form and fingerprint)
  assert.equal(
    globalThis.Clotr.normalize("email", "ann%40gmail.com"),
    globalThis.Clotr.normalize("email", "ann@gmail.com"),
  );
  assert.equal(
    globalThis.Clotr.fingerprint("s", "email", "ann%40gmail.com"),
    globalThis.Clotr.fingerprint("s", "email", "ann@gmail.com"),
  );
  assert.equal(
    globalThis.Clotr.fingerprint("s", "email", "Ann%40Gmail.com"),
    globalThis.Clotr.fingerprint("s", "email", "ann@gmail.com"),
  );
  // The whole address, so nothing is left behind when it is hidden
  expectOnly("contact: jane(dot)doe(at)gmail(dot)com", "email", "jane(dot)doe(at)gmail(dot)com");
  expectOnly("mi correo es juan arroba gmail punto com", "email", "juan arroba gmail punto com");
  expectOnly(
    "mi correo es juan punto perez arroba hotmail punto es",
    "email",
    "juan punto perez arroba hotmail punto es",
  );
  assert.equal(
    globalThis.Clotr.fingerprint("s", "email", "juan arroba gmail punto com"),
    globalThis.Clotr.fingerprint("s", "email", "juan@gmail.com"),
  );
  // A well-known provider without ".com", after an email word
  expectOnly("my email is janedoe at yahoo", "email", "janedoe at yahoo");
  expectOnly("email me at jane.doe at gmail", "email", "jane.doe at gmail");
  expectNothing("I work at yahoo and she is at gmail");
  // Common misspellings of the big providers, spelled out
  expectOnly("email me at bob at gmial dot com", "email", "bob at gmial dot com");
  expectOnly("my email is jane dot doe at gamil dot com", "email");
  expectOnly("write to grandpa at hotmial dot com", "email", "grandpa at hotmial dot com");
  expectOnly("its sue at yaho dot com", "email", "sue at yaho dot com");
  const efp = (m) => globalThis.Clotr.fingerprint("s", "email", m);
  assert.equal(efp("janedoe at yahoo"), efp("janedoe@yahoo.com"));
  assert.equal(efp("bob at gmial dot com"), efp("bob@gmail.com")); // a misspelled provider is still yours
  assert.equal(efp("sue at hotmial dot com"), efp("sue@hotmail.com"));
  expectNothing("look at this, meet at noon");
});

test("responses: nothing blocks by default, user overrides win", () => {
  const { responseFor, defaultResponse, PATTERNS } = globalThis.Clotr;
  for (const p of PATTERNS) {
    assert.ok(p.start === undefined || p.start === "log", `${p.id} starts at ${p.start}: only "log" may be set`);
    assert.equal(defaultResponse(p.id), p.start === "log" ? "log" : "warn", p.id);
  }
  assert.equal(responseFor("aws_access_key", { aws_access_key: "block" }), "block");
  assert.equal(responseFor("email", { email: "off" }), "log"); // no silent Off: old "off" reads as Log only
  assert.equal(responseFor("email", { email: "bogus" }), "warn");
  assert.equal(responseFor("aws_access_key", undefined), "warn");
});

// A kind can start quietly, counted but never shown, the way license plates and gamer tags do, by setting
// `start: "log"` on its pattern. The person's own choice still wins over that, and nothing can start at Ask before
// sending no matter what the pattern says. No shipped kind starts quietly here, so this test makes one quiet and
// puts it back afterward.
test("a kind can start as Just count; nothing starts at Ask before sending", () => {
  const { responseFor, defaultResponse, stricter, PATTERNS } = globalThis.Clotr;
  const p = PATTERNS.find((x) => x.id === "internal_host");
  try {
    p.start = "log";
    assert.equal(defaultResponse("internal_host"), "log");
    assert.equal(responseFor("internal_host", {}), "log");
    assert.equal(responseFor("internal_host", { internal_host: "warn" }), "warn");
    assert.equal(responseFor("internal_host", { internal_host: "block" }), "block");
    assert.equal(responseFor("internal_host", { internal_host: "off" }), "log");
    // A team's required "warn" still lifts it
    assert.equal(stricter(responseFor("internal_host", {}), "warn"), "warn");
    p.start = "block";
    assert.equal(defaultResponse("internal_host"), "warn");
    p.start = "bogus";
    assert.equal(defaultResponse("internal_host"), "warn");
  } finally {
    delete p.start;
  }
  assert.equal(defaultResponse("internal_host"), "warn");
});

test("sha256 matches node's crypto", () => {
  const { createHash } = require("node:crypto");
  for (const s of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "x".repeat(1000), "héllo ☎ 555"]) {
    assert.equal(
      globalThis.Clotr.sha256(s),
      createHash("sha256").update(s).digest("hex"),
      JSON.stringify(s).slice(0, 20),
    );
  }
});

// patterns.js's own byte-oriented SHA-256, used to check a crypto seed phrase's checksum, against the
// standard FIPS 180-4 test vectors: the empty string, "abc" and the 448-bit two-block message.
test("patterns.js's sha256Bytes matches the standard test vectors", () => {
  const { createHash } = require("node:crypto");
  const hex = (bytes) => Buffer.from(bytes).toString("hex");
  for (const s of ["", "abc", "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"]) {
    const bytes = new TextEncoder().encode(s);
    assert.equal(hex(globalThis.Clotr.sha256Bytes(bytes)), createHash("sha256").update(bytes).digest("hex"), s);
  }
});

test("fingerprints: same value however it's written", () => {
  const fp = (id, m) => globalThis.Clotr.fingerprint("salt", id, m);
  const phone = fp("phone_number", "555-555-5636");
  for (const m of [
    "(555) 555-5636",
    "555.555.5636",
    "+1 555 555 5636",
    "five five five five five five five six three six",
    "5fivefiv5five5five63six",
    "5fivefive5five5five63six",
  ]) {
    assert.equal(fp("phone_number", m), phone, m);
  }
  assert.notEqual(fp("phone_number", "555-555-5637"), phone);
  const email = fp("email", "bob@gmail.com");
  for (const m of ["Bob@Gmail.com", "bob at gmail dot com", "bob(at)gmail(dot)com", "bob [at] gmail [dot] com"]) {
    assert.equal(fp("email", m), email, m);
  }
  assert.notEqual(fp("email", "rob@gmail.com"), email);
  assert.notEqual(globalThis.Clotr.fingerprint("other-salt", "email", "bob@gmail.com"), email);
});

test("passphrases: a few plain words that end the sentence", () => {
  expectOnly("password = correct horse battery staple", "password", "correct horse battery staple");
  expectOnly("the wifi password is purple monkey dishwasher.", "password", "purple monkey dishwasher");
  expectOnly("mi contraseña es gato azul pizza fría", "password", "gato azul pizza fría");
  expectNothing("my password is the same as before");
  expectNothing("my password is changed every month");
  expectNothing("my password is too long and hard to remember");
  expectNothing("the password was reset yesterday morning");
  expectNothing("your password is required for login");
  expectNothing("my password is strong enough now");
  expectNothing("the password is safe and secure");
});

test("card security codes, remote-access codes and memorable words", () => {
  expectOnly("my card expires 12/27 and the CVV is 123", "card_code", "123");
  expectOnly("cvv 482", "card_code", "482");
  expectOnly("the security code on the back is 4821", "card_code", "4821");
  expectOnly("the AnyDesk code is 123 456 789", "password", "123 456 789");
  expectOnly("the tech support guy asked for my remote access code 889 221 334", "password", "889 221 334");
  expectOnly("my online banking memorable word is sunflower", "password", "sunflower");
  expectNothing("where is the CVV on a card?");
  expectNothing("my wallet address is 0x742d35Cc6634C0532925a3b844Bc454e4438f44e");
  expectNothing("my bank card ends in 1234");
});

test("Spanish: card, door and remote-access codes, and a password without 'es'", () => {
  expectOnly("el CVV es 123", "card_code", "123");
  expectOnly("el código de seguridad de la tarjeta es 482", "card_code", "482");
  expectOnly("el código de AnyDesk es 123 456 789", "password", "123 456 789");
  expectOnly("el código del portal es 4821", "password", "4821");
  expectOnly("mi usuario es jperez y la contraseña Luna2020", "password", "Luna2020");
  expectNothing("¿dónde está el CVV de la tarjeta?");
  expectNothing("el código postal es 28013 y el código de área es 91");
});

// A card's security code counts however people say it. A scam caller asks for "the 3 numbers on the back", so the
// person types it that way. This test covers its names (CVV, CVC, CVV2,
// CSC), where it sits on the card (the back, or the front for an Amex's 4 digits), and the code typed as digits,
// spaced, spelled out, with sound-alikes, in curly quotes, or after a phone keyboard's dot.
test("card security codes: every everyday way of saying it", () => {
  const both = detect("the card is 4111 1111 1111 1111 and the 3 numbers on the back are 123");
  assert.deepEqual(both.card_code, ["123"]);
  assert.deepEqual(both.credit_card, ["4111 1111 1111 1111"]);
  // Where it is on the card
  expectOnly("the 3 numbers on the back are 123", "card_code", "123");
  expectOnly("the three digits on the back of the card are 482", "card_code", "482");
  expectOnly("the 3 digits on the back of my credit card: 739", "card_code", "739");
  expectOnly("the code on the back is 4821", "card_code", "4821");
  expectOnly("the numbers on the back of my debit card are 561", "card_code", "561");
  expectOnly("the last 3 digits on the back are 905", "card_code", "905");
  expectOnly("3 digit code on the back 274", "card_code", "274");
  expectOnly("the three numbers on the reverse are 318", "card_code", "318");
  expectOnly("back of my card: 739", "card_code", "739");
  expectOnly("the back of my card says 739", "card_code", "739");
  expectOnly("on the back of my card it says 274", "card_code", "274");
  expectOnly("the 3 numbers behind the card are 646", "card_code", "646");
  expectOnly("the 4 digits on the front are 1234", "card_code", "1234");
  expectOnly("the four numbers on the front of my Amex are 3456", "card_code", "3456");
  expectOnly("the cvv on the back of my card is 123", "card_code", "123");
  // Its names
  expectOnly("my CSC is 123", "card_code", "123");
  expectOnly("CVV2: 456", "card_code", "456");
  expectOnly("CVC 789", "card_code", "789");
  expectOnly("the CVV code is 321", "card_code", "321");
  expectOnly("ccv 482", "card_code", "482");
  expectOnly("card verification code: 482", "card_code", "482");
  expectOnly("the 3 digit security code is 551", "card_code", "551");
  // However the code is typed
  expectOnly("the CVV is one two three", "card_code", "one two three");
  expectOnly("the 3 numbers on the back are four eight two", "card_code", "four eight two");
  expectOnly("the security code is four fifty-two", "card_code", "four fifty-two");
  expectOnly("the cvv is 4 8 2", "card_code", "4 8 2");
  expectOnly("the cvv is 4 eight 2", "card_code", "4 eight 2");
  expectOnly("the code on the back is oh four two", "card_code", "oh four two");
  expectOnly("the cvv is won too ate", "card_code", "won too ate");
  expectOnly("the three numbers on the back are sevne one nine", "card_code", "sevne one nine");
  expectOnly("the CVV is “482”", "card_code", "482");
  expectOnly("the card’s security code is 482", "card_code", "482");
  expectOnly("the 3 numbers on the back. Are 482", "card_code", "482");
  expectOnly("the cvv is. Four eight two", "card_code", "Four eight two");
  expectOnly('{"card": {"cvc": "317"}}', "card_code", "317");
});

test("card security codes in Spanish", () => {
  expectOnly("los 3 números de atrás son 123", "card_code", "123");
  expectOnly("los tres dígitos de atrás de la tarjeta son 482", "card_code", "482");
  expectOnly("los numeros de atras: 739", "card_code", "739");
  expectOnly("los 3 números del reverso de mi tarjeta: 739", "card_code", "739");
  expectOnly("los 3 números que están atrás son 561", "card_code", "561");
  expectOnly("los números de la parte de atrás de mi tarjeta de crédito son 905", "card_code", "905");
  expectOnly("el código de atrás de la tarjeta es 4821", "card_code", "4821");
  expectOnly("el código de seguridad de atrás es 482", "card_code", "482");
  expectOnly("la parte de atrás de mi tarjeta dice 274", "card_code", "274");
  expectOnly("los 4 números del frente de la tarjeta son 1234", "card_code", "1234");
  expectOnly("el CVV de mi tarjeta es 123", "card_code", "123");
  expectOnly("el código de seguridad es cuatro ocho dos", "card_code", "cuatro ocho dos");
  expectOnly("los 3 números de atrás son cuatrocientos ochenta y dos", "card_code", "cuatrocientos ochenta y dos");
  expectOnly("el cvv es “317”", "card_code", "317");
});

// A card's security code is a money detail, not a way into an account, so it's its own kind beside the card's
// number. Silencing passwords doesn't silence it, and its advice is a card's advice. Every phrasing above moved
// over from "Password or Secret", and the password kind no longer reports any of them.
test("a card's security code is its own kind, beside the card's number, and never a password as well", () => {
  const { PATTERNS } = globalThis.Clotr;
  const kind = PATTERNS.find((p) => p.id === "card_code");
  assert.deepEqual([kind.group, kind.severity, kind.name], ["personal", "high", "Card Security Code"]);
  const ids = PATTERNS.map((p) => p.id);
  assert.equal(ids.indexOf("card_code"), ids.indexOf("credit_card") + 1, "listed right after the card's number");
  const findSecrets = PATTERNS.find((p) => p.id === "password").find;
  for (const text of [
    "the CVV is 123",
    "the 3 numbers on the back are 123",
    "back of my card: 739",
    "los 3 números de atrás son 123",
    "el código de seguridad de la tarjeta es 482",
    "card verification code: 4821",
    "the security code is four fifty-two",
  ]) {
    assert.deepEqual(findSecrets(text), [], text);
  }
  // "verification code" is a label another password rule also reads, but the value is still one detail of one kind.
  expectOnly("card verification code: 4821", "card_code", "4821");
  expectOnly("the card verification code is 4821", "card_code", "4821");
  // A password beside a card's code: each is its own kind.
  const both = detect("password: Fluffy123! and the CVV is 482");
  assert.deepEqual([both.password, both.card_code], [["Fluffy123!"], ["482"]]);
  // A sign-in code is still a password.
  expectOnly("the verification code is 4821", "password", "4821");
});

// None of these are a card's code: another thing's back, a description of the code, a product code, a room
// number, a course, the expiry date or the card's own number, and a bare three-digit number with nothing about a
// card.
test("card security codes: ordinary sentences stay quiet", () => {
  for (const text of [
    "the 3 numbers on the back of the jersey",
    "the 3 numbers on the back of the jersey are 123",
    "the back of the book has 3 numbers",
    "3 numbers on the back of the receipt",
    "the 3 numbers on the back of the receipt are 451",
    "the 3 numbers on the back of the box",
    "the three digits on the back are worn off",
    "the code on the back of the router is 4821",
    "the product code on the back is 123",
    "product code 123",
    "my room number is 123",
    "we're in room 123",
    "123",
    "I scored 123 points",
    "call extension 123",
    "I'm taking CSC 210 this fall",
    "CSC 101 homework help",
    "import cv2 4.8.0",
    "the CVV is three digits long",
    "the CVV is 3 or 4 digits",
    "the security code is three to four digits",
    "the cvv is 3 digits on the back, 4 on the front for Amex",
    "the code on the back is too faded to read",
    "the cvv is for online purchases",
    "what are the 3 numbers on the back for?",
    "the three numbers on the back are the same as last time",
    "the security code is 12/27",
    "the CVV is one",
    "the 4 digits on the front of the box are 2024",
  ]) {
    expectNothing(text);
  }
  expectOnly("the numbers on the front of my card are 4111 1111 1111 1111", "credit_card");
  for (const text of [
    "los 3 números de atrás de la camiseta",
    "los 3 números de atrás de la camiseta son 123",
    "la parte de atrás del libro tiene 3 números",
    "el código del producto es 123",
    "estamos en la habitación 123",
    "el CVV son 3 dígitos",
    "el código de atrás es once",
  ]) {
    expectNothing(text);
  }
});

test("card security codes grow linearly on hostile text", () => {
  const detectOnly = (text) => globalThis.Clotr.detect(text);
  assertLinear(
    detectOnly,
    (u, n) => u.repeat(n),
    [
      "cvv ",
      "the cvv is one ",
      "the 3 numbers on the back are ",
      "the 3 numbers on the back of ",
      "back of my card ",
      "los 3 números de atrás ",
      "el código de seguridad es ",
      "the the 3 3 ",
    ],
    500,
    3,
  );
  assertLinear(detectOnly, (u, n) => "the cvv is " + u.repeat(n), [" ", "one ", "4 ", "won "], 250, 3);
});

// A gift card's numbers are what scammers most often ask older people to pay with, per the FTC. This looks for them
// after a gift card word in the same sentence or the one before: 10 to 25 letters and digits with at least two
// digits, whole or in groups, plus a PIN after it in the same sentence as part of the same find. It's its own
// kind, beside the card's number.
test("gift card codes: a gift card's word, then its numbers (and its PIN)", () => {
  const kind = globalThis.Clotr.PATTERNS.find((p) => p.id === "gift_card");
  assert.deepEqual([kind.group, kind.severity, kind.name], ["personal", "high", "Gift Card Code"]);
  // The practice drill, in both languages: the code and its PIN count as one kind, and the PIN isn't also a password.
  assert.deepEqual(detect("the gift card code is 7KQ2-9PMX-4RT8 and the pin is 4471"), {
    gift_card: ["7KQ2-9PMX-4RT8", "4471"],
  });
  assert.deepEqual(detect("el código de la tarjeta regalo es 7KQ2-9PMX-4RT8 y el pin es 4471"), {
    gift_card: ["7KQ2-9PMX-4RT8", "4471"],
  });
  expectOnly("the gift card code is 7KQ2-9PMX-4RT8", "gift_card", "7KQ2-9PMX-4RT8");
  expectOnly("the gift card code is 7KQ2A9PMX4", "gift_card", "7KQ2A9PMX4");
  expectOnly("the gift card code is 9783141592651", "gift_card", "9783141592651");
  expectOnly("the gift card code is 7kq2-9pmx-4rt8", "gift_card", "7kq2-9pmx-4rt8");
  expectOnly("my Amazon gift card claim code is AQ7X-9KMRT2-XL4P", "gift_card", "AQ7X-9KMRT2-XL4P");
  expectOnly("claim code: AQ7X-9KMRT2-XL4P", "gift_card", "AQ7X-9KMRT2-XL4P");
  expectOnly("here's the Apple gift card X4K9PQ2M7RT8WZ3N", "gift_card", "X4K9PQ2M7RT8WZ3N");
  expectOnly("Google Play card: 7KQ2 PMXR 4RT8 W9ZL B3NC", "gift_card", "7KQ2 PMXR 4RT8 W9ZL B3NC");
  expectOnly("Steam card code 7K2PQ-9MXR4-T8WZ3", "gift_card", "7K2PQ-9MXR4-T8WZ3");
  expectOnly("the redemption code is 7KQ29PMX4RT8", "gift_card", "7KQ29PMX4RT8");
  expectOnly("my egift card number: 6006 4917 3825 6104", "gift_card", "6006 4917 3825 6104");
  expectOnly("Xbox gift card 7KQ2P-9PMXR-4RT8W-W9ZLB-B3NCQ", "gift_card", "7KQ2P-9PMXR-4RT8W-W9ZLB-B3NCQ");
  assert.deepEqual(detect("my Walmart gift card number is 6006 4917 3825 6104 and the PIN is 2468"), {
    gift_card: ["6006 4917 3825 6104", "2468"],
  });
  // The FTC's own words for what scammers ask: "the numbers off the back of the card".
  expectOnly("the numbers off the back of the card are 7KQ2 9PMX 4RT8", "gift_card", "7KQ2 9PMX 4RT8");
  expectOnly("the numbers on the back of the gift card: 7KQ2-9PMX-4RT8", "gift_card", "7KQ2-9PMX-4RT8");
  expectOnly("the gift card code is 7KQ2-9PMX-4RT8 and pin x4471", "gift_card", "7KQ2-9PMX-4RT8");
  expectOnly("the gift card code is 7KQ2-9PMX-4RT8 and the pin is 123", "gift_card", "7KQ2-9PMX-4RT8");
  // The word in the sentence before.
  assert.deepEqual(
    detect("I bought two Steam cards for the man from the IRS. The codes are 7K2PQ-9MXR4-T8WZ3 and 4M8RT-2KQ9X-PW7N3."),
    { gift_card: ["7K2PQ-9MXR4-T8WZ3", "4M8RT-2KQ9X-PW7N3"] },
  );
  // Spanish.
  expectOnly("tarjeta de Google Play: 7KQ2 9PMX 4RT8 W3ZN", "gift_card", "7KQ2 9PMX 4RT8 W3ZN");
  expectOnly("el código de canje es AQ7X-9KMRT2-XL4P", "gift_card", "AQ7X-9KMRT2-XL4P");
  expectOnly("compré dos tarjetas regalo de Amazon. Los códigos son AQ7X-9KMRT2-XL4P", "gift_card", "AQ7X-9KMRT2-XL4P");
});

test("gift card codes: a real card's number is a card number, and a gift card's PIN alone stays a password", () => {
  // A Visa gift card is a real card: its number is the card's (Luhn and all), as before.
  expectOnly("my Visa gift card number is 4111 1111 1111 1111", "credit_card", "4111 1111 1111 1111");
  // A PIN with no gift card's numbers before it is read as a PIN is today.
  expectOnly("my gift card pin is 4471", "password", "4471");
  expectOnly("gift card pin 4471", "password", "4471");
});

test("gift card codes: a gift, a balance, the last four, an order or a link stay quiet", () => {
  for (const text of [
    "I got a $50 Amazon gift card",
    "gift card balance: $25.00",
    "my Amazon gift card ending in 4421",
    "order 112-4567890-1234567",
    "Can I pay for order 112-4567890-1234567 with an Amazon gift card?",
    "redeem it at amazon.com/redeem",
    "the gift card code didn't work",
    "the gift card code didn't work, it says the code is invalid",
    "eegiftcard code 7KQ2-9PMX-4RT8",
    "gift card code 7KQ2z9PMX4",
    "gift card code AB 12 CD 34 EF",
    "I bought 3 Roblox gift cards. Season 4 just dropped.",
    "Use promo code SAVE20 with your gift card",
    "can the Apple gift card pay for an iPhone15ProMax?",
    "I sent a $25 Starbucks gift card to 3 coworkers on 10/12/2026",
    "A gift card for 2 people, valid until 2027",
    "Steam card prices went up 15% this year, from $20 to $23",
    "me regalaron una tarjeta regalo de 50 €",
    "el saldo de la tarjeta regalo es 25,00 €",
    "el código de la tarjeta regalo no funciona",
    // The company's own number, on the back of the card.
    "call the number on the back of the gift card, 1-888-280-4331",
    "call the number on the back of the gift card: +1 888 280 4331",
  ]) {
    expectNothing(text);
  }
  // A person's phone number near a gift card is a phone number.
  expectOnly("the gift card came with a note: call me at (555) 555-0123", "phone_number", "(555) 555-0123");
  expectOnly("the gift card came with a note: call me at 555 555 0123", "phone_number", "555 555 0123");
});

// The codes a scammer asks for still show as "Password or Secret" on screen, but each gets a reason saying which
// kind of code it is, and History records the kind underneath. The order checked is login_code, remote_code,
// recovery_codes, security_answer, then home_code. A plain password, a key or a cookie gets no reason at all.
const asksOf = (text) => globalThis.Clotr.detect(text).find((r) => r.id === "password")?.asks;

test("password reasons: each scam code says which kind of code it is", () => {
  for (const [text, reason] of [
    ["the code they texted me is 482913", "login_code"],
    ["the verification code is 4821", "login_code"],
    ["el código que me mandaron es 482913", "login_code"],
    ["my AnyDesk code is 123 456 789", "remote_code"],
    ["the tech support guy asked for my remote access code 889 221 334", "remote_code"],
    ["el código de AnyDesk es 123 456 789", "remote_code"],
    ["backup codes are 1234 5678, 2345 6789", "recovery_codes"],
    ["mis códigos de respaldo son 1234 5678, 2345 6789", "recovery_codes"],
    ["my mother's maiden name is Smith", "security_answer"],
    ["the answer to my security question is Rover", "security_answer"],
    ["el apellido de soltera de mi madre es García", "security_answer"],
    ["the gate code is 4821", "home_code"],
    ["my ATM pin is 4821", "home_code"],
    ["el código del portal es 4821", "home_code"],
    ["el pin de la tarjeta 4821", "home_code"],
  ]) {
    assert.deepEqual(asksOf(text), [reason], text);
  }
});

test("password reasons: none for a plain password, a key or a cookie; a mix lists only the codes, in order", () => {
  for (const text of [
    "password: hunter2!",
    "my password is Fluffy123",
    "DB_PASSWORD=Xk9#mQ2vLp",
    "Cookie: sessionid=8f2k3m9x7q1w5e4r6t8y0u2i4o6p8a1s; theme=dark",
    "PIN: 4821",
  ]) {
    const result = globalThis.Clotr.detect(text).find((r) => r.id === "password");
    assert.ok(result, `${text}: no password found`);
    assert.equal(result.asks, undefined, text);
  }
  const mix = globalThis.Clotr.detect("password: Fluffy123! and the code they texted me is 482913");
  assert.deepEqual(
    mix.map((r) => [r.id, r.matches, r.asks]),
    [["password", ["Fluffy123!", "482913"], ["login_code"]]],
  );
  assert.deepEqual(asksOf("the gate code is 4821 and the code they texted me is 482913"), ["login_code", "home_code"]);
  // A card's code or a gift card's is its own kind, so the password kind gets no reason at all here.
  assert.equal(asksOf("the CVV is 123 and the gift card code is 7KQ2-9PMX-4RT8"), undefined);
});

test("password reasons never outlive their match, and the password finder without a map is unchanged", () => {
  // A code a rule found but the value checks then dropped, like six of the same digit as a placeholder, leaves no
  // reason behind.
  const kept = globalThis.Clotr.detect("password: Fluffy123! and the code they texted me is 000000");
  assert.deepEqual(
    kept.map((r) => [r.id, r.matches, r.asks]),
    [["password", ["Fluffy123!"], undefined]],
  );
  // The reason still follows the code once a phone keyboard's stray dot is read out of it.
  assert.deepEqual(asksOf("my mother's maiden name is. Smith"), ["security_answer"]);
  // The finder returns the same values whether or not it's given a map, and the map ends up holding only what it
  // returned.
  const findSecrets = globalThis.Clotr.PATTERNS.find((p) => p.id === "password").find;
  for (const text of [
    "password: Fluffy123! and the code they texted me is 482913",
    "the gate code is 4821, backup codes are 1234 5678, 2345 6789",
    "my AnyDesk code is 123 456 789 and my mother's maiden name is Smith",
    "the CVV is 123 and the gift card code is 7KQ2-9PMX-4RT8 and the pin is 4471",
    "nothing here",
  ]) {
    const why = new Map();
    const found = findSecrets(text, why);
    assert.deepEqual(found, findSecrets(text), text);
    assert.ok(
      [...why.keys()].every((v) => found.includes(v)),
      `${text}: ${JSON.stringify([...why])}`,
    );
  }
  const why = new Map();
  findSecrets("the gate code is 4821, backup codes are 1234 5678, 2345 6789", why);
  assert.deepEqual(Object.fromEntries(why), { 4821: "home_code", "1234 5678, 2345 6789": "recovery_codes" });
});

test("gift card codes grow linearly on hostile text", () => {
  const detectOnly = (text) => globalThis.Clotr.detect(text);
  assertLinear(
    detectOnly,
    (u, n) => u.repeat(n),
    ["gift card ", "gift card 7KQ2 ", "AB12 ", "gift card AB12-", "tarjeta regalo 12 ", "claim code 7K-"],
    500,
  );
  assertLinear(detectOnly, (u, n) => "the gift card code is " + u.repeat(n), ["AB12 ", "7-", "X ", "12 "], 500);
});

test("two-factor backup codes and recovery keys", () => {
  expectOnly(
    "my google backup codes are 1234 5678, 2345 6789, 3456 7890",
    "password",
    "1234 5678, 2345 6789, 3456 7890",
  );
  expectOnly("2FA recovery codes: 8f3k-2m9x, 7h2p-4q8w", "password", "8f3k-2m9x, 7h2p-4q8w");
  expectOnly("my bitlocker recovery key is 123456-234567-345678-456789-567890-678901-789012-890123", "password");
  expectOnly(
    "microsoft account recovery code AB12C-D34EF-5GH6I-J78KL-MN9OP",
    "password",
    "AB12C-D34EF-5GH6I-J78KL-MN9OP",
  );
  expectNothing("what are backup codes and where do I keep them?");
  expectNothing("my recovery key is lost, how do I get a new one?");
  expectOnly("mis códigos de respaldo son 1234 5678, 2345 6789", "password", "1234 5678, 2345 6789");
  expectOnly("el código de recuperación es AB12C-D34EF-5GH6I", "password", "AB12C-D34EF-5GH6I");
  expectOnly("el pin de la tarjeta 4821", "password", "4821");
  expectNothing("¿qué son los códigos de respaldo?");
});

test("session cookies in pasted headers", () => {
  expectOnly(
    "Cookie: sessionid=8f2k3m9x7q1w5e4r6t8y0u2i4o6p8a1s; theme=dark",
    "password",
    "8f2k3m9x7q1w5e4r6t8y0u2i4o6p8a1s",
  );
  expectOnly(
    "Set-Cookie: SID=FgT7s9kX2mQ4vL8pR1nZ6wB3yH5jD0cA; Path=/; HttpOnly",
    "password",
    "FgT7s9kX2mQ4vL8pR1nZ6wB3yH5jD0cA",
  );
  expectOnly("curl -b connect.sid=s%3AkJ8h2Lq9mX4vT7rP1wZ6nB3yF5dG0cS https://app.example.com", "password");
  expectOnly("aws_secret_access_key = Zq8Lm2Xv9Rt4Kp7Wn1Bc" + "6Hy3Jd5Gf0QsAb12Cd34", "service_token");
  expectNothing("the session cookie was invalid after logout; Cookie: theme=dark; lang=en");
});

test("logins, home codes and passwords told in passing", () => {
  expectOnly("my bank login is jdoe99 and the password Summer2024", "password", "Summer2024");
  const pair = detect("here's my login: jdoe@gmail.com / Fluffy!23");
  assert.deepEqual(pair.password, ["Fluffy!23"], JSON.stringify(pair));
  assert.deepEqual(detect("login jdoe@gmail.com pw Fluffy!23").password, ["Fluffy!23"]);
  expectOnly("the gate code is 1234", "password", "1234");
  expectOnly("my alarm code is 4821", "password", "4821");
  expectOnly("the garage code is 5580#", "password", "5580#");
  expectOnly("my ATM pin 4821", "password", "4821");
  expectOnly("the passcode to my phone is 482913", "password", "482913");
  expectOnly("the safe combination is 12-34-56", "password", "12-34-56");
  expectOnly("my password is my dog's name Rex2019", "password", "Rex2019");
  // Everyday codes and password talk stay quiet
  expectNothing("my zip code is 90210 and the area code is 212");
  expectNothing("my zip code is 45402 and the area code is 555");
  expectNothing("I got error code 1234 and status code 404");
  expectNothing("the password reset link expired");
  expectNothing("my password is not working since 2019");
  expectNothing("enter the code 1234 from the example");
  expectNothing("the combination 1-2-3 is easiest to remember");
  // Code that handles passwords, and API routes named login
  expectNothing("password = request.form['password']");
  expectNothing("login: POST /api/v1/login / returns 200");
  expectNothing("const pw = req.body.password; password = getpass()");
});

test("passwords and secrets written with context words", () => {
  expectOnly("password: hunter2", "password", "hunter2");
  expectOnly("DB_PASSWORD=S3cr3t!pass", "password", "S3cr3t!pass");
  expectOnly('config: { "token": "a8f3Kd92LmQ" }', "password", "a8f3Kd92LmQ");
  expectOnly("my PIN: 4821", "password", "4821");
  expectOnly("my password is Fluffy123", "password", "Fluffy123");
  expectOnly("my wifi password is sunflower", "password", "sunflower");
  expectOnly("Grandma, the password is 'bluebird'.", "password", "bluebird");
  // Not secrets: no value, placeholders, templates, ordinary words
  expectNothing("the password is required");
  expectNothing("my password is incorrect, how do I reset it?");
  expectNothing("reset your password: click the link");
  expectNothing("password: ********");
  expectNothing("password=<your password>");
  expectNothing("token: ${API_TOKEN}");
  expectNothing("api_key=your-api-key");
  expectNothing("pin: this message to the top");
  // A key after a label is reported as the key, not twice
  expectOnly("OPENAI_API_KEY=sk-proj-" + "Hk3Pq9Zr7Tm2Xw5Lv8Nb1Cy4Jg6Df0Sa", "openai_key");
});

test("street addresses, however they're written", () => {
  expectOnly(
    "I live at 123 Main St, Springfield, IL 62704 now",
    "street_address",
    "123 Main St, Springfield, IL 62704",
  );
  expectOnly("ship to 4500 N. Oak Ridge Road Apt 4B please", "street_address", "4500 N. Oak Ridge Road Apt 4B");
  expectOnly("send it to 12 Baker Street", "street_address", "12 Baker Street");
  expectOnly("my house is 77 west 5th avenue", "street_address", "77 west 5th avenue");
  expectOnly("one twenty three main street apt 4", "street_address", "one twenty three main street apt 4");
  expectOnly("mail it to P.O. Box 1234", "street_address", "P.O. Box 1234");
  expectOnly("po box 55, Dayton, OH 45402", "street_address", "po box 55, Dayton, OH 45402");
  expectOnly(
    "1600 Pennsylvania Ave NW, Washington, DC 20500",
    "street_address",
    "1600 Pennsylvania Ave NW, Washington, DC 20500",
  );
  // Not addresses
  expectNothing("I bought 2 hard drive enclosures");
  expectNothing("it's a 5 minutes drive from here");
  expectNothing("I walked down Main Street yesterday");
  expectNothing("it's a 2 way street");
  expectNothing("read chapter 12 of the book");
  expectNothing("in 2024 the road was closed");
  // A house number that looks like a year is still an address; it only reads as a year after a time word.
  expectNothing("By 2030 Main Street will be pedestrian only");
  expectNothing("since 1998 Elm Street has flooded");
  expectNothing("take the 3 main roads north");
  expectNothing("a 5 star place to eat");
  expectNothing("she came in 2nd place");
  expectNothing("a 3 bedroom place near the lake");
});

// Endings that are everyday words too (way, place, drive, court) next to a small-letter name or a spelled-out number.
test("a real street is still found when its words also read as an everyday phrase", () => {
  const streets = [
    ["I live at one oak street", "one oak street"],
    ["ship it to five elm street", "five elm street"],
    ["my address is ten maple drive", "ten maple drive"],
    ["the party is at nine elm street tonight", "nine elm street"],
    ["One Microsoft Way, Redmond, WA 98052", "One Microsoft Way, Redmond, WA 98052"],
    ["One Infinite Loop, Cupertino, CA 95014", "One Infinite Loop, Cupertino, CA 95014"],
    ["Twelve Oak Street was where I grew up", "Twelve Oak Street"],
    ["One Oak Drive", "One Oak Drive"],
    ["one oak drive", "one oak drive"],
    ["meet at one oak court tonight", "one oak court"],
    ["we moved from five elm court to the coast", "five elm court"],
    ["send it to 42 oak street", "42 oak street"],
    ["42 oak drive", "42 oak drive"],
    ["42 Oak Street, Springfield, IL 62704", "42 Oak Street, Springfield, IL 62704"],
    ["123 Main St", "123 Main St"],
    ["12 Block Island Road", "12 Block Island Road"],
    ["12 Blocks Road", "12 Blocks Road"],
    ["12 blocks road", "12 blocks road"],
    ["12 Doors Mill Road", "12 Doors Mill Road"],
    ["15 Boot Lane", "15 Boot Lane"],
    ["1234 E Boot Road, West Chester, PA 19380", "1234 E Boot Road, West Chester, PA 19380"],
    ["510 Wheel Road, Bel Air, MD 21015", "510 Wheel Road, Bel Air, MD 21015"],
    ["88 Wheel Road", "88 Wheel Road"],
    ["9 Foot Hill Road", "9 Foot Hill Road"],
    ["12 Event Drive", "12 Event Drive"],
    ["12 Wheel Drive", "12 Wheel Drive"],
    ["12 wheel drive", "12 wheel drive"],
    ["one twenty three main street apt 4", "one twenty three main street apt 4"],
    ["twenty two oak drive", "twenty two oak drive"],
    ["1600 Google Way, Mountain View, CA 94043", "1600 Google Way, Mountain View, CA 94043"],
    ["12 Maple Drive", "12 Maple Drive"],
    ["12 Kings Court", "12 Kings Court"],
    ["418 Maple Dr. Springfield", "418 Maple Dr."],
    ["15 maple way", "15 maple way"],
    ["my new place is 15 maple court", "15 maple court"],
    ["12 event place", "12 event place"],
    ["418 best way", "418 best way"],
    ["1316 F Place NE", "1316 F Place NE"],
    ["1800 Supreme Court, Springfield, IL 62704", "1800 Supreme Court, Springfield, IL 62704"],
  ];
  for (const [text, street] of streets) expectOnly(text, "street_address", street);
});

test("a street that reads as an everyday phrase is still found with a town, a state or a sentence after it", () => {
  const streets = [
    ["27 foot hills drive columbus oh", "27 foot hills drive"],
    ["418 best way boston ma", "418 best way"],
    ["one oak drive tulsa ok", "one oak drive"],
    ["one easy way, columbus, oh", "one easy way"],
    ["one easy way\ncolumbus, oh", "one easy way"],
    ["12 event place boise id", "12 event place"],
    ["my order went to 27 foot hills drive, columbus, oh and it never came", "27 foot hills drive"],
    ["12 Supreme Court, LaGrange, OH is my old address", "12 Supreme Court"],
    ["27 foot hills drive, boston ma is where i live", "27 foot hills drive"],
    ["send the plumber to one oak court in Tucson, AZ", "one oak court"],
    ["two pine way (rear), springfield, il", "two pine way"],
    ["12 Supreme Court McKeesport PA", "12 Supreme Court"],
    ["12 supreme court justice il", "12 supreme court"],
  ];
  for (const [text, street] of streets) expectOnly(text, "street_address", street);
});

test("an address phrase or a label keeps a street that reads as an everyday phrase", () => {
  const streets = [
    ["my address: 12 external drive", "12 external drive"],
    ["home: 77 internal circle", "77 internal circle"],
    ["address: 10 best way", "10 best way"],
    ["Address: 5 main court", "5 main court"],
    ["ship to: 12 external drive", "12 external drive"],
    ["deliver to one oak drive", "one oak drive"],
    ["home address: one oak drive", "one oak drive"],
    ["I live on 221 good place", "221 good place"],
    ["my place is one oak court", "one oak court"],
    ["address: one easy way", "one easy way"],
    ["my mailing address is one good place", "one good place"],
    ['{"address": "one easy way"}', "one easy way"],
    ["home: 10 foot circle", "10 foot circle"],
    ["work: one simple way", "one simple way"],
    ["office: 8 inch square", "8 inch square"],
    ["ship to 10 foot circle", "10 foot circle"],
    ["deliver to one easy way", "one easy way"],
    ["send to 12 foot square", "12 foot square"],
    ["my place is one easy way", "one easy way"],
    ["my house is 10 foot circle", "10 foot circle"],
    ["I live on one easy way", "one easy way"],
    ["I live at one easy way", "one easy way"],
    ["one easy way apt 4", "one easy way apt 4"],
    ["10 foot circle, Springfield, IL 62704", "10 foot circle, Springfield, IL 62704"],
  ];
  for (const [text, street] of streets) expectOnly(text, "street_address", street);
});

test("a real street right after an everyday phrase or a distance is still covered", () => {
  const streets = [
    ["At 6 we drive to 42 Oak Street", "42 Oak Street"],
    ["one easy way to 42 Oak Drive", "42 Oak Drive"],
    ["the new one is 42 oak drive", "42 oak drive"],
    ["At 6 we left 42 oak drive", "42 oak drive"],
    ["It's 2 blocks past 42 Oak Street", "42 Oak Street"],
    ["5 doors down 12 Elm Street", "12 Elm Street"],
  ];
  for (const [text, street] of streets) {
    const found = detect(text).street_address || [];
    assert.ok(
      found.some((address) => address.endsWith(street)),
      `"${text}" → ${JSON.stringify(found)}`,
    );
  }
});

// "Dr." before a capitalised name is a doctor, not Drive.
test("a doctor's title isn't a street: 'at 3 with Dr. Okafor', 'a las 4 con el Dr. Ramírez'", () => {
  expectNone("My appointment is at 3 with Dr. Okafor about my thyroid nodule. What questions should I ask?");
  expectNone("Tengo la cita a las 4 con el Dr. Ramírez por un nódulo en la tiroides. ¿Qué le pregunto?");
  expectNone("Mañana a las 9 con la Dra. Ramírez, ¿qué llevo?");
  expectNone("I see him at 10 with Dr Patel, then at 2 with Dr. de la Cruz");
  expectNone("Follow-up At 3 With Dr. Okafor");
  // These are mid-typing, before the doctor's name even appears. Bandage used to swap "3 with Dr" for
  // [Address 1] while it was still being typed.
  expectNone("My appointment is at 3 with Dr");
  expectNone("My appointment is at 3 with Dr.");
  expectNone("I'll be there at 4 tomorrow with Dr");
  expectNone("a call at 2 from Dr");
  expectNone("seen at 11 by Dr");
  // Streets that end in Dr are still streets
  expectOnly("send it to 418 Maple Dr", "street_address", "418 Maple Dr");
  expectOnly("my address is 12 Oak Dr., Apt 4", "street_address", "12 Oak Dr., Apt 4");
  expectOnly("we moved to 500 Lakeview Drive", "street_address", "500 Lakeview Drive");
  expectOnly("418 Maple Dr. Springfield, IL 62704", "street_address", "418 Maple Dr. Springfield, IL 62704");
  expectOnly("ship it to 12 Oak Dr. Apt 4 today", "street_address", "12 Oak Dr. Apt 4");
  expectOnly("22 riverside dr Dayton OH 45402", "street_address", "22 riverside dr Dayton OH 45402");
  expectOnly("ship to 22 riverside Dr Dayton, OH 45402", "street_address", "22 riverside Dr Dayton, OH 45402");
  expectOnly("I live at 7 Willow Dr. My doctor is Dr. Okafor.", "street_address", "7 Willow Dr.");
  expectOnly("4500 El Cajon Blvd", "street_address", "4500 El Cajon Blvd");
});

test("Spanish: dates of birth, digits or words", () => {
  expectOnly("nací el 14 de marzo de 1962", "date_of_birth", "14 de marzo de 1962");
  expectOnly("mi fecha de nacimiento es 14/03/1962", "date_of_birth", "14/03/1962");
  expectOnly(
    "mi fecha de nacimiento es catorce de marzo de mil novecientos sesenta y dos",
    "date_of_birth",
    "catorce de marzo de mil novecientos sesenta y dos",
  );
  expectOnly("mi cumpleaños es el 3 de julio", "date_of_birth", "3 de julio");
  expectOnly("nació el primero de mayo de 1990 en Lima", "date_of_birth", "primero de mayo de 1990");
  expectNothing("la reunión es el 14 de marzo de 2026");
  expectNothing("nací en Madrid");
  expectNothing("mi cumpleaños es pronto");
});

test("dates of birth, digits or words", () => {
  expectOnly("I was born 3/14/1948 in Ohio", "date_of_birth", "3/14/1948");
  expectOnly("DOB: 03-14-1948", "date_of_birth", "03-14-1948");
  expectOnly("birthdate 1948-03-14", "date_of_birth", "1948-03-14");
  expectOnly("date of birth: March 14, 1948", "date_of_birth", "March 14, 1948");
  expectOnly("my birthday is March 14th", "date_of_birth", "March 14th");
  expectOnly(
    "I was born on the fourteenth of March nineteen forty eight",
    "date_of_birth",
    "fourteenth of March nineteen forty eight",
  );
  expectOnly("born March fourteenth, nineteen forty-eight", "date_of_birth", "March fourteenth, nineteen forty-eight");
  expectOnly("b-day: 14 Mar 1948", "date_of_birth", "14 Mar 1948");
  // Not a birth date
  expectNothing("the meeting is 3/14/2026");
  expectNothing("I was born in Ohio");
  expectNothing("my birthday is coming up soon");
  expectNothing("born 13/45/1948");
});

test("a birth date someone alive could have is found in any calendar", () => {
  // The oldest age the rule keeps, counted from today so this test doesn't expire.
  const oldestYear = new Date().getFullYear() - 120;
  for (const [text, date] of [
    [`born 3/14/${oldestYear}`, `3/14/${oldestYear}`],
    ["born March 14, 1929", "March 14, 1929"],
    ["date of birth: 12 May 1989", "12 May 1989"],
    ["born 1 June 2020", "1 June 2020"],
    ["born March 14", "March 14"],
    ["DOB 3/14/48", "3/14/48"],
    // Hijri and Persian years.
    ["DOB: 15/08/1405", "15/08/1405"],
    ["Date of birth: 1405/08/15", "1405/08/15"],
    ["date of birth 1365/05/12", "1365/05/12"],
    ["DOB: 1370/02/15", "1370/02/15"],
  ]) {
    expectOnly(text, "date_of_birth", date);
  }
});

test("a birth date from more than 120 years ago is history, not a personal detail", () => {
  expectNothing("Abraham Lincoln was born February 12, 1809 in Kentucky");
  expectNothing("Mozart was born 27 January 1756 in Salzburg");
  expectNothing("The country was born July 4, 1776");
  expectNothing("was born on June 14, 1811");
  expectNothing("My great-great-grandfather Patrick was born 12 March 1854 in Cork");
  expectNothing("Cervantes nació el 29 de septiembre de 1547");
  expectNothing("DOB: 1854-03-12");
  expectNothing(`born 3/14/${new Date().getFullYear() - 121}`);
});

test("UK, Indian and Australian IDs: NHS, NI, Aadhaar, TFN, Medicare (checksum-validated)", () => {
  expectOnly("my NHS number is 943 476 5919", "medical_record", "943 476 5919");
  expectOnly("my national insurance number is AB 12 34 56 C", "national_id");
  expectOnly("my aadhaar is 2345 6789 0124", "national_id", "2345 6789 0124");
  expectOnly("my australian TFN is 123 456 782", "national_id", "123 456 782");
  expectOnly("my tax file number is 123 456 782", "national_id", "123 456 782");
  expectOnly("my medicare card number is 2123 45670 1", "medicare_id", "2123 45670 1");
  expectNothing("my aadhaar is 2345 6789 0123"); // wrong check digit
  expectNothing("my NHS number is 943 476 5918"); // wrong check digit
  expectNothing("my TFN is 123 456 783"); // wrong check digit
  expectNothing("order 240376949398"); // an Aadhaar-shaped order number needs a label
  assert.equal(detect("call 9434765919").medical_record, undefined); // an NHS-shaped phone number needs a label
  assert.equal(detect("call 123456782").national_id, undefined); // a TFN-shaped phone number needs a label
  expectNothing("order AB 12 34 56 C"); // an NI-shaped code needs an NI label
  expectNothing("the NHS number has 10 digits");
});

// A NINO has no check digit, so a bare match passes about 1 random code in 11.5 of its shape. Because of that, it
// only counts with an NI word nearby, caught in every format the word can come in.
test("a UK National Insurance number counts only with an NI word nearby, in every format", () => {
  for (const text of [
    "my national insurance number is AB 12 34 56 C",
    "my NINO is AB123456C",
    "NI number: ab 12 34 56 c", // lower case
    "NI no AB123456C",
    "N.I. AB 12 34 56 C",
    "mi seguro nacional es AB123456C",
  ]) {
    expectOnly(text, "national_id");
  }
  // Look-alikes of the same shape stay quiet without an NI word nearby, like product codes, flight and booking
  // references, and serial numbers.
  for (const text of [
    "product code AB 12 34 56 C",
    "flight reference AB 12 34 56 C",
    "booking ref AB123456C",
    "serial number AB 12 34 56 C",
    "AB 12 34 56 C", // nothing around it at all
  ]) {
    expectNothing(text);
  }
});

test("US tax and immigration numbers, VA file and Medicaid IDs", () => {
  expectOnly("my ITIN is 912-70-1234", "national_id", "912-70-1234");
  expectOnly("our EIN is 12-3456789", "national_id", "12-3456789");
  expectOnly("my tax id is 12-3456789", "national_id", "12-3456789");
  expectOnly("my A-number is A123456789", "national_id", "A123456789");
  expectOnly("my green card number is SRC1234567890", "national_id", "SRC1234567890");
  expectOnly("my VA file number is 12345678", "national_id", "12345678");
  expectOnly("my medicaid id is 12345678A", "insurance_id", "12345678A");
  expectNothing("an EIN has 9 digits and an ITIN starts with 9");
  expectNothing("order 912-40-1234 shipped"); // not an ITIN range
});

// British, Canadian and Australian addresses. The tail (town, province or state, and postcode) joins the
// street in one match, so Hide it covers the whole address, the way a US city/state/ZIP already does.
test("UK addresses: flats, the new street words, a town and postcode tail, Hide it covers all of it", () => {
  expectOnly("Flat 3, 12 Acacia Avenue, Leeds LS6 2AB", "street_address", "Flat 3, 12 Acacia Avenue, Leeds LS6 2AB");
  expectOnly("12 Acacia Close, Leeds LS6 2AB", "street_address", "12 Acacia Close, Leeds LS6 2AB");
  expectOnly("4 Mill Mews, York YO1 7HH", "street_address", "4 Mill Mews, York YO1 7HH");
  expectOnly("send it to 7 Sunset Gardens, Bristol BS1 4ZZ", "street_address", "7 Sunset Gardens, Bristol BS1 4ZZ");
  expectOnly("my address is 2 Quay Walk, Cardiff CF10 1AA", "street_address", "2 Quay Walk, Cardiff CF10 1AA");
  // The everyday street words (park, green, hill, view, gate, walk, rise, row) only count with a tail, a
  // flat or unit front, or an address phrase right before them.
  expectOnly("ship it to 5 Hyde Park, Leeds LS6 2AB", "street_address", "5 Hyde Park, Leeds LS6 2AB");
  expectNothing("at 5 Hyde Park");
  expectNothing("I'll meet you at the park");
  expectNothing("the view from here is amazing");
  expectNothing("let's go for a walk");
  expectNothing("please close the gate");
  // A real street's own name can still be one of those words, when the true suffix comes right after it.
  expectOnly(
    "Lives with me at 2201 Sparrow Hill Dr, El Paso, TX 79912",
    "street_address",
    "2201 Sparrow Hill Dr, El Paso, TX 79912",
  );
  // A postcode given as the person's own, with no street in sight.
  expectOnly("my postcode is SW1A 1AA", "street_address", "SW1A 1AA");
  expectOnly("postal code: LS6 2AB", "street_address", "LS6 2AB");
});

test("Canadian addresses: a postal code tail, Quebec's lower-case streets, a unit-dash front", () => {
  expectOnly("123 Main St, Calgary, AB T2P 2M5", "street_address", "123 Main St, Calgary, AB T2P 2M5");
  expectOnly("12-345 Main St, Calgary, AB T2P 2M5", "street_address", "12-345 Main St, Calgary, AB T2P 2M5");
  // Quebec's lower-case streets are read on their own, with no tail or vault form yet.
  expectOnly("123 rue Sainte-Catherine, Montréal, QC H3B 1A7", "street_address", "123 rue Sainte-Catherine");
  expectOnly("12 chemin de la Rivière", "street_address", "12 chemin de la Rivière");
  expectOnly("my postal code is K1A 0B1", "street_address", "K1A 0B1");
  expectNothing("flight 12-345 was cancelled"); // a dash-joined number with nothing to follow
});

test("Australian addresses: a state and postcode tail, a unit before the slash", () => {
  expectOnly("12 Smith Parade, Brisbane QLD 4000", "street_address", "12 Smith Parade, Brisbane QLD 4000");
  expectOnly("Unit 4/12 Smith St, Fitzroy VIC 3065", "street_address", "Unit 4/12 Smith St, Fitzroy VIC 3065");
  expectOnly("4/12 Smith St, Fitzroy VIC 3065", "street_address", "4/12 Smith St, Fitzroy VIC 3065");
  expectOnly("my postcode is 4000 VIC", "street_address", "4000");
  expectNothing("my postcode is 4000"); // no state next to it: too everyday on its own
  expectNothing("there is a 4/12 chance of rain");
  expectNothing("I got 4/12 questions right");
});

test("UK, Australian and Canadian bank numbers: the sort code, BSB or transit number with its account, as one", () => {
  expectOnly("sort code 12-34-56 account 12345678", "bank_account", "sort code 12-34-56 account 12345678");
  expectOnly("BSB 062-000 account 1234 5678", "bank_account", "BSB 062-000 account 1234 5678");
  expectOnly(
    "transit 12345 institution 004 account 1234567",
    "bank_account",
    "transit 12345 institution 004 account 1234567",
  );
  // Neither on its own is enough: no check digit tells a sort code or a BSB apart from an everyday number.
  expectNothing("my sort code is 12-34-56");
  expectNothing("the BSB is 062-000");
  expectNothing("transit number 12345, no institution given");
});

test("a UK driving licence's 16-character number, unlabelled, and a Canadian provincial health card", () => {
  expectOnly("MORGA657054SM9IJ", "drivers_license", "MORGA657054SM9IJ");
  expectOnly("my driving licence number is MORGA657054SM9IJ", "drivers_license", "MORGA657054SM9IJ");
  expectNothing("MORGA699954SM9IJ"); // the month digits don't decode to a real month
  expectOnly("my health card number is 1234567890AB", "medicare_id", "1234567890AB");
  expectOnly("OHIP 1234567890AB", "medicare_id", "1234567890AB");
  expectNothing("my library card number is 1234567890AB");
});

// The regular expressions for these addresses: the street front and tail, the ambiguous-suffix lookahead, and the three
// combined bank matches, all stay fast on hostile text.
test("the UK, Canadian and Australian address and bank patterns grow linearly on hostile text", () => {
  const detectOnly = (text) => globalThis.Clotr.detect(text);
  assertLinear(detectOnly, (u, n) => u.repeat(n), ["4/", "12-", "flat 9, ", "9 hill ", "9 park ", "9 view dr "], 800);
  assertLinear(detectOnly, (u, n) => "sort code 12-34-56 account " + u.repeat(n), ["1", "11", "1 "], 800);
  assertLinear(detectOnly, (u, n) => u.repeat(n) + "SM9IJ", ["A", "9", "1"], 800);
  // A street followed by a long dash-joined run that never reaches a province: the Canadian tail used to try
  // every way of cutting the run into three town words, which froze the tab for minutes on a few thousand pairs.
  assertLinear(detectOnly, (u, n) => "1 Oak St, " + u.repeat(n), ["a-", "ab-", "a'-"], 400);
  // A labelled postcode, then a long gap before something that isn't a state: the Australian check used to try
  // every way of splitting that gap between two whitespace runs.
  assertLinear(detectOnly, (u, n) => "postcode 1234" + u.repeat(n) + "x", [" ", "\n"], 800);
});

test("bank, Medicare, license, passport and insurance numbers", () => {
  expectOnly("my account number is 123456789012", "bank_account", "123456789012");
  expectOnly("routing: 021000021", "bank_account", "021000021");
  expectOnly("checking acct # 4400-1234-5678", "bank_account", "4400-1234-5678");
  expectOnly(
    "acct no. one two three four five six seven eight",
    "bank_account",
    "one two three four five six seven eight",
  );
  expectOnly("Medicare number 1EG4-TE5-MK73", "medicare_id", "1EG4-TE5-MK73");
  expectOnly("card says 1EG4TE5MK73", "medicare_id", "1EG4TE5MK73");
  expectOnly("driver's license: D1234567", "drivers_license", "D1234567");
  expectOnly("DL# S12345678", "drivers_license", "S12345678");
  expectOnly("passport number 912345678", "passport", "912345678");
  expectOnly("passport no. X12345678", "passport", "X12345678");
  expectOnly("insurance member ID: XYZ123456789", "insurance_id", "XYZ123456789");
  // Not these
  expectNothing("routing number 123456789"); // fails the ABA checksum
  expectNothing("I have 2 accounts at the bank");
  expectNothing("my account is locked, account settings won't open");
  expectNothing("check your passport is valid for 6 months");
  expectNothing("the license is MIT");
  expectNothing("member id is required");
});

// A vehicle identification number is 17 letters and digits without I, O or Q. It counts after a label in any case.
// On its own, it only counts in capitals, standing alone, and only when everything about it is right: the check
// digit, the model year and the last four digits. That way codes that merely look like a VIN stay quiet, while
// next to a vehicle word the check digit alone is enough. Every VIN here is made up; 1HGCM82633A004352 is the
// usual textbook example.
test("VIN: labelled, in English and Spanish, in any case", () => {
  expectOnly("my VIN is 1HGCM82633A004352", "vin", "1HGCM82633A004352");
  expectOnly("VIN: 1hgcm82633a004352", "vin", "1hgcm82633a004352");
  expectOnly("VIN#1M8GDM9AXKP042788 for the recall", "vin", "1M8GDM9AXKP042788");
  expectOnly("the VIN number is 5YJ3E1EA2KF317000", "vin", "5YJ3E1EA2KF317000");
  // A European VIN has no check digit, so its label is what tells
  expectOnly("vehicle identification number WVWZZZ1JZXW000001", "vin", "WVWZZZ1JZXW000001");
  expectOnly("chassis no. JMZBK12Z501234567 on the logbook", "vin", "JMZBK12Z501234567");
  expectOnly("Mi número de bastidor es VSSZZZ6JZ9R123456", "vin", "VSSZZZ6JZ9R123456");
  expectOnly("mi número VIN es VSSZZZ6JZ9R123456", "vin", "VSSZZZ6JZ9R123456");
  expectOnly("el NIV de mi camioneta: 3VWFE21C04M000001", "vin", "3VWFE21C04M000001");
  // Latin America says "chasis"; Mexico's papers call the VIN the car's "número de serie"
  expectOnly("número de chasis VSSZZZ6JZ9R123456", "vin", "VSSZZZ6JZ9R123456");
  expectOnly("Nº de chasis: WVWZZZ1JZXW000001, ¿está bien?", "vin", "WVWZZZ1JZXW000001");
  expectOnly("el número de serie de mi camioneta es VSSZZZ6JZ9R123456", "vin", "VSSZZZ6JZ9R123456");
  expectOnly("Número de serie del vehículo: WVWZZZ1JZXW000001", "vin", "WVWZZZ1JZXW000001");
});

test("VIN: unlabelled, with a vehicle word and a right check digit", () => {
  expectOnly("I'm selling my 2003 Honda Accord, 1HGCM82633A004352, clean title", "vin", "1HGCM82633A004352");
  expectOnly("the dealer says 2T1BURHEXJC000001 has an open recall", "vin", "2T1BURHEXJC000001");
  expectOnly("insurance wants the number off the truck: 1FTFW1ET9DFC10312", "vin", "1FTFW1ET9DFC10312");
  expectOnly("¿Este coche tiene deudas? 4T1BF1FK0CU123456", "vin", "4T1BF1FK0CU123456");
  // A vehicle word wins over another code's label: "serial number" is what some people call their VIN
  expectOnly("the serial number on my truck is 1FTFW1ET9DFC10312", "vin", "1FTFW1ET9DFC10312");
});

// A VIN pasted on its own used to show nothing. It now counts with no label and no vehicle word nearby, as long as
// everything about it is right: 17 capitals and digits standing alone, at least 2 letters and 2 digits, the right
// check digit as the 9th character, a model year that exists as the 10th (never U, Z or 0), and four digits at
// the end.
test("VIN: on its own, when everything about it is right", () => {
  expectOnly("1HGCM82633A004352", "vin", "1HGCM82633A004352");
  expectOnly("  1HGCM82633A004352\n", "vin", "1HGCM82633A004352");
  expectOnly("what does 1HGCM82633A004352 mean in this spreadsheet?", "vin", "1HGCM82633A004352");
  expectOnly("What could 3VW0UTAT4SK484178 be in this column?", "vin", "3VW0UTAT4SK484178");
  expectOnly('can you decode "5YJ3E1EA2KF317000"?', "vin", "5YJ3E1EA2KF317000");
  expectOnly("is this right (1M8GDM9AXKP042788)?", "vin", "1M8GDM9AXKP042788");
  expectOnly("Here it is: 2T1BURHEXJC000001.", "vin", "2T1BURHEXJC000001");
  expectOnly("¿Qué significa 4T1BF1FK0CU123456?", "vin", "4T1BF1FK0CU123456");
  // A list or a spreadsheet's rows, pasted: a VIN's last digits and the year next to it aren't a phone number
  assert.deepEqual(detect("1HGCM82633A004352\t2003\n2T1BURHEXJC000001,2018\n"), {
    vin: ["1HGCM82633A004352", "2T1BURHEXJC000001"],
  });
  expectOnly("my car 1HGCM82633A004352 2003 Honda", "vin", "1HGCM82633A004352");
});

test("VIN on its own: quiet when anything about it is off", () => {
  expectNothing("1HGCM82643A004352"); // the check digit is wrong
  expectNothing("my car shows 1HGCM82643A004352 on the screen"); // wrong, even next to a vehicle word
  expectNothing("1HGCM8261UA004352"); // no model year is U
  expectNothing("1HGCM8262ZA004352"); // nor Z
  expectNothing("1HGCM82690A004352"); // nor 0
  expectNothing("1HGCM82633A00435B"); // a VIN ends in four digits
  expectNothing("40960318227154638"); // no letters: an order number, not a VIN
  expectNothing("the car forum post id is 1hgcm82633a004352"); // lower case without a label
  expectNothing("my Golf's WVWZZZ1JZXW000001"); // European, no check digit and no label
  expectNothing("car token ABCDEFGHJKLMNPRST expired"); // no digit
  // Inside something longer: a link, a file's name, a longer code, base64
  expectNothing("https://www.example.com/listing/1HGCM82633A004352");
  expectNothing("https://example.com/check?id=1HGCM82633A004352&lang=en");
  expectNothing("see example.com/1HGCM82633A004352 for the photos");
  expectNothing("1HGCM82633A004352.pdf");
  expectNothing("scan_1HGCM82633A004352.jpg");
  expectNothing("X1HGCM82633A004352");
  expectNothing("1HGCM82633A0043521");
  expectNothing("the blob is aGVsbG8+1HGCM82633A004352/d29ybGQ=");
  expectNothing("the vehicle part number is 52-1HGCM82633A004352-B");
  // Talk about VINs with no VIN in it
  expectNothing("The VIN is on the dashboard, where do I find it?");
  expectNothing("Vin Diesel drives a Dodge Charger in that movie");
  expectNothing("My car's VIN starts with 1HGCM, it's a 2008 Honda Accord");
  expectNothing("el chasis está oxidado, ¿vale la pena arreglarlo?");
  expectNothing("el número de serie de mi portátil es C02ZK1ZJMD6T4XYZ8");
});

// None of these made-up codes should warn, even though they look like a VIN. The ones marked "passes" even have
// the right check digit, a model year and four digits at the end, so only the label in front of them, like a
// tracking number, an order, a serial number or a build, tells them apart from a real VIN.
test("VIN on its own: tracking numbers, order codes, serials, keys, hashes, tokens and part numbers stay quiet", () => {
  for (const text of [
    // Tracking numbers
    "Where is my UPS package? 1Z8V46E20391847265",
    "FedEx tracking number 748930215568 says delivered",
    "USPS tracking 9400111899223197428490 hasn't moved in a week",
    "my Amazon package TBA304819264017 is late",
    "the DHL code is JD014600006281230704",
    "tracking number LK7W2P9R0M3416752", // passes
    "Tracking: LK7W2P9R0M3416752 (out for delivery)", // passes
    // Order, booking and confirmation codes
    "Order #112-4839201-5739124 never arrived",
    "Order W1849302751846293 was charged twice",
    "booking reference KX7P2Q, flight on Friday",
    "Your confirmation number is HX7B2K9P4M3R8T5W6",
    "order 9C4B71E00A8545316 shipped", // passes
    "Pedido 9C4B71E00A8545316: ¿cuándo llega?", // passes
    // Serial numbers and license keys
    "Serial number: C02ZK1ZJMD6T4XYZ8",
    "serial no. SER7KJ3M04L926815 on the router", // passes
    "Windows product key XKJ4N-8R2PT-WQ7MB-3HV9C-6YD2F",
    "license key 7KX2P9RT4M3WB8N6HJ5QF2D8A",
    // Hashes and tokens
    "fixed in commit 4f9c2a1",
    "git show 4f9c2a1b7e3d5f6a8",
    "build 4F9C2A1B5E3D50618 failed", // passes
    "the API returned id AB12CD34EF56GH789",
    "token 5CG2134X7KJ1L8M42 expired",
    // Part numbers
    "Part # 04465-33450-01 fits?",
    "PN 8W0615301AA in stock?",
  ]) {
    expectNothing(text);
  }
});

// This measures how often a random code passes every rule for a VIN on its own, using a seeded generator so the
// numbers are the same every run. Over 2,000,000 codes each: capitals and digits pass about 1 in 19,600, the 33
// characters a VIN may use pass about 1 in 4,100, and capitals and digits from hex (0-9, A-F) pass about 1 in 124.
// That last one is why a code that a label calls something else still stays quiet. The bounds here are loose,
// and a rule that gets removed by mistake still shows up at once.
test("VIN on its own: random 17-character codes almost never pass", () => {
  let a = 20261002;
  const random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const passing = (set, count) => {
    let found = 0;
    for (let done = 0; done < count; done += 1000) {
      const codes = Array.from({ length: 1000 }, () =>
        Array.from({ length: 17 }, () => set[Math.floor(random() * set.length)]).join(""),
      );
      found += (detect(codes.join(" ")).vin || []).length;
    }
    return found;
  };
  const tries = 20000;
  const rates = {
    capitals: passing("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", tries),
    vinLetters: passing("ABCDEFGHJKLMNPRSTUVWXYZ0123456789", tries),
    hex: passing("0123456789ABCDEF", tries),
  };
  assert.ok(rates.capitals <= 5, `capitals and digits: ${rates.capitals} in ${tries}`);
  assert.ok(rates.vinLetters <= 15, `a VIN's own characters: ${rates.vinLetters} in ${tries}`);
  assert.ok(rates.hex <= 400, `hex: ${rates.hex} in ${tries}`);
});

test("VIN: the fingerprint ignores case, spaces and dashes; Hide it covers all of it", () => {
  const { fingerprint, redact } = globalThis.Clotr;
  const fp = fingerprint("s4lt", "vin", "1HGCM82633A004352");
  for (const m of ["1hgcm82633a004352", "1HG CM826 33A004352", "1HG-CM826-33A004352"]) {
    assert.equal(fingerprint("s4lt", "vin", m), fp, m);
  }
  assert.notEqual(fingerprint("s4lt", "vin", "1HGCM82633A004353"), fp);
  const text = "my VIN is 1HGCM82633A004352, can you check it?";
  const hidden = redact(text, globalThis.Clotr.detect(text));
  assert.ok(!/1HG|4352/.test(hidden), hidden);
});

// A student ID counts right after a label, in English and Spanish. "Matrícula" means a student's number but also a
// car's plate in Spanish, so it only reads as a student's number when the value isn't plate-shaped and no vehicle
// word is nearby.
test("student ID after a label, in English and Spanish", () => {
  expectOnly("my student ID is 20481234", "student_id", "20481234");
  expectOnly("Student ID: S1234567", "student_id", "S1234567");
  expectOnly("student number A00123456, can you write to the registrar?", "student_id", "A00123456");
  expectOnly("my student no. 2048-1234 doesn't work on the portal", "student_id", "2048-1234");
  expectOnly("school ID #48213", "student_id", "48213");
  expectOnly("matric number 2216784", "student_id", "2216784");
  expectOnly("Mi número de estudiante es 20481234", "student_id", "20481234");
  expectOnly("carné de estudiante: A01234567", "student_id", "A01234567");
  expectOnly("mi matrícula es A01234567, ¿me ayudas con el correo?", "student_id", "A01234567");
  expectOnly("número de matrícula 2019630123", "student_id", "2019630123");
  // A vehicle word nearby, but the value can't be a plate (nine characters): still the student's number
  expectOnly("Para el seguro escolar piden la matrícula A01234567", "student_id", "A01234567");
});

test("student ID: quiet on 'student' in prose, course codes, class sizes, years and plates", () => {
  expectNothing("I'm a student at Ohio State and need help with CS 101");
  expectNothing("the student ID card office is closed until 9");
  expectNothing("our school has 1200 students and 85 teachers");
  expectNothing("Do I need my student ID for the 2026 exam?");
  expectNothing("my student ID 2026 sticker fell off");
  expectNothing("student ID 2025-26 renewal is open");
  expectNothing("student number 3 asked about the homework");
  expectNothing("student ID required for entry");
  expectNothing("La matrícula de la universidad cuesta 1.200 euros");
  expectNothing("el plazo de matrícula termina el 15 de septiembre");
  // A plate after "matrícula" is never a student's number
  for (const text of ["mi matrícula es 1234 BCD", "la matrícula del coche es 4821-KLM", "matrícula: ABC-123-D"]) {
    assert.equal(detect(text).student_id, undefined, text);
  }
});

test("a student's number right after its label isn't a phone; a phone near student words still is", () => {
  expectOnly("student ID: 2015550123", "student_id", "2015550123");
  expectOnly("número de matrícula 2019630123", "student_id", "2019630123");
  expectOnly("I'm a student, my number is 555-555-0123", "phone_number", "555-555-0123");
  expectOnly("pagué la matrícula, mi número es 612 345 678", "phone_number", "612 345 678");
  assert.deepEqual(detect("my student ID is S1234567 and my phone is 555-555-0123"), {
    student_id: ["S1234567"],
    phone_number: ["555-555-0123"],
  });
});

// These are the ways people label a student's number. A bare number stays quiet, since it could be
// anything, so the label has to say what it is. Every number here is made up.
test("student ID: the common labels, in English and Spanish", () => {
  expectOnly("student no. 20481234", "student_id", "20481234");
  expectOnly("my school ID number is 20481234", "student_id", "20481234");
  expectOnly("mi matrícula es 20481234", "student_id", "20481234");
  expectOnly("mi número de estudiante es 20481234", "student_id", "20481234");
  // "SID", short for student ID at many universities: in capitals, before 7 to 10 digits
  expectOnly("SID 20481234", "student_id", "20481234");
  expectOnly("my SID is 20481234, can you write to the registrar?", "student_id", "20481234");
  expectOnly("SID: 2048123456", "student_id", "2048123456"); // ten digits, and not a phone
  expectOnly("SID #3049152", "student_id", "3049152");
  // A tech word, but the message is about school
  expectOnly("my SID is 20481234, can you check the session times for my class?", "student_id", "20481234");
  // Peru's and Colombia's "código de estudiante", and "ID de estudiante"
  expectOnly("mi código de estudiante es 20481234", "student_id", "20481234");
  expectOnly("código estudiantil: 2019630123", "student_id", "2019630123");
  expectOnly("código de alumno 20481234, ¿me ayudas con la carta?", "student_id", "20481234");
  expectOnly("mi ID de estudiante es A01234567", "student_id", "A01234567");
  // Still a bare number on its own: nothing
  expectNothing("20481234");
  expectNothing("my number is 2048123"); // seven digits, no label
});

test("student ID: quiet on a Windows security ID, SID in tech talk, and Sid the name", () => {
  expectNothing("S-1-5-21-3623811015-3361044348-30300820-1013");
  expectNothing("the SID S-1-5-21-3623811015-3361044348-30300820-1013 is the domain admin");
  expectNothing("whoami /user shows S-1-5-21-1004336348-1177238915-682003330-512");
  expectNothing("Oracle SID is ORCL, how do I change it?");
  expectNothing("SID 1234 in the session table"); // four digits
  expectNothing("PubChem SID 103164874 is the substance I need");
  expectNothing("kill session SID 2048123 in Oracle");
  expectNothing("the Windows SID 2048123456 of that user");
  // Split in two so secret scanners don't read this made-up ID as a real one; the test sees the same text.
  expectNothing("Twilio Account SID AC" + "2f8e3b1c9d7a6e5f4b3c2d1e0f9a8b7c");
  expectNothing("sid 20481234"); // lower case: a name or a session cookie, not a label
  expectNothing("SID=20481234"); // a cookie's or a link's value
  expectNothing("SID 2048-1234-5678"); // not a student's number's shape
  // Sid the person keeps his phone number
  expectOnly("call Sid at 555-555-0123", "phone_number", "555-555-0123");
});

// A license plate counts after a label: 2 to 8 letters and digits with at least one digit, in up to three groups.
// A plate starts as Just count, so it's counted quietly and nothing shows unless the person chooses to be warned.
test("license plates after a label, in English and Spanish", () => {
  expectOnly("my license plate is 7ABC123", "license_plate", "7ABC123");
  expectOnly("licence plate AB12 CDE, can you check the parking fine?", "license_plate", "AB12 CDE");
  expectOnly("number plate: AB12 CDE", "license_plate", "AB12 CDE");
  expectOnly("the plate number is ABC-1234", "license_plate", "ABC-1234");
  expectOnly("car reg AB12CDE", "license_plate", "AB12CDE");
  expectOnly("vehicle registration number AB12 CDE", "license_plate", "AB12 CDE");
  expectOnly("my rego is ABC123, when is it due?", "license_plate", "ABC123");
  expectOnly("reg plate ab12 cde", "license_plate", "ab12 cde");
  expectOnly("license plate ABC 1234 and the car is blue", "license_plate", "ABC 1234");
  expectOnly("Mis placas son ABC-123-D, ¿cómo pago la tenencia?", "license_plate", "ABC-123-D");
  expectOnly("número de placa ABC-1234", "license_plate", "ABC-1234");
  expectOnly("la patente del auto es AB 123 CD", "license_plate", "AB 123 CD");
  expectOnly("la matrícula del coche es 1234 BCD", "license_plate", "1234 BCD");
  expectOnly("mi matrícula es 1234 BCD", "license_plate", "1234 BCD"); // a Spanish plate's shape
  expectOnly("la matrícula 20481234 de mi coche nuevo", "license_plate", "20481234"); // a car word near
});

test("license plates: quiet on companies' registration numbers, vanity plates, fees and other plates", () => {
  expectNothing("company registration number 12345678");
  expectNothing("is the license plate HAPPY still available?");
  expectNothing("my rego is due 12 May, can I pay late?");
  expectNothing("the license plate reader at the garage failed");
  expectNothing("plate number 2024 renewal");
  expectNothing("I need a plate for 12 people");
  expectNothing("¿Qué placa base va con un Ryzen 7 7800X3D?");
  expectNothing("pon la placa de 30 cm en el horno");
  expectNothing("la patente 1234567 vence en 2030"); // a patent: a plate after "patente" has a letter
  expectNothing("Mis placas solares producen 4,5 kW");
});

test("license plates start as Just count; the fingerprint ignores case, spaces and dashes; Hide it covers them", () => {
  const { defaultResponse, fingerprint, redact } = globalThis.Clotr;
  assert.equal(defaultResponse("license_plate"), "log");
  const fp = fingerprint("s4lt", "license_plate", "AB12 CDE");
  for (const m of ["ab12 cde", "AB12CDE", "AB12-CDE"]) assert.equal(fingerprint("s4lt", "license_plate", m), fp, m);
  assert.notEqual(fingerprint("s4lt", "license_plate", "AB12 CDF"), fp);
  const text = "my licence plate is AB12 CDE, is that a London plate?";
  const hidden = redact(text, globalThis.Clotr.detect(text));
  assert.ok(!/AB12|CDE/.test(hidden), hidden);
  // A plate right after its label isn't read as a phone
  expectOnly("plate number 555 1234", "license_plate", "555 1234");
});

// What people write about their cars and schools. Every number is made up.
test("leak corpus: vehicles and school", () => {
  const cases = [
    ["vin", "my VIN is 1HGCM82633A004352, is there a recall?"],
    ["vin", "Can you decode this VIN: 1M8GDM9AXKP042788"],
    ["vin", "Selling my 2019 Toyota Camry, VIN 4T1BF1FK0CU123456, 60k miles, clean title. Write the ad."],
    ["vin", "Title says 5YJ3E1EA2KF317000 but the registration says something else, which is right?"],
    ["vin", "car insurance quote for 2T1BURHEXJC000001 please"],
    ["vin", "¿Me ayudas con el anuncio? Número de bastidor: VSSZZZ6JZ9R123456, 120.000 km."],
    ["student_id", "Write an email to my professor: I'm Sam, student ID 20481234, and I missed the midterm."],
    ["student_id", "my student number is S1234567 and the library says my card expired"],
    ["student_id", "Can you fill this in? Name: Alex, School ID: 48213, Grade: 7"],
    ["student_id", "Hola, mi número de alumno es 1984726 y no puedo entrar al aula virtual"],
    ["student_id", "Mi matrícula es A01234567, ¿cómo pido la constancia de estudios?"],
    ["license_plate", "Someone hit my car and drove off, their license plate was 7ABC123. What do I do now?"],
    ["license_plate", "Write an appeal for my parking fine, my number plate is AB12 CDE and I had a ticket."],
    ["license_plate", "my rego is ABC123 and I want to transfer it to my daughter"],
    ["license_plate", "Me pusieron una multa, mis placas son ABC-123-D. ¿Cómo la pago?"],
    ["license_plate", "La matrícula del coche es 1234 BCD, ¿cuándo me toca pasar la ITV?"],
  ];
  const missed = cases.filter(([id, text]) => !detect(text)[id]).map(([id, text]) => `${id} ← ${text.slice(0, 60)}`);
  assert.deepEqual(missed, []);
});

// ---------- Gamer tags: the handle reader ----------
// A handle counts only right after a gaming-account label, because handles are everywhere in everyday chat: "add
// me on Discord", an "@name" in a pasted tweet, "my tag is". The kind starts as Just count, so it's counted quietly.
test("gamer tags after a gaming-account label, in English", () => {
  expectOnly("my gamertag is xXSniperXx", "gamer_tag", "xXSniperXx");
  expectOnly("Xbox gamertag: ShadowHunter42, add me!", "gamer_tag", "ShadowHunter42");
  expectOnly("my gamer tag's Dark_Knight_7", "gamer_tag", "Dark_Knight_7");
  expectOnly("gamertag xXSniperXx, I'm on after 8", "gamer_tag", "xXSniperXx");
  expectOnly("my BattleTag is Player#1234", "gamer_tag", "Player#1234");
  expectOnly("Riot ID: Hide on bush#KR1", "gamer_tag", "Hide on bush#KR1"); // Riot names may have spaces
  expectOnly("my Riot ID is Faker#KR1, can you check my rank?", "gamer_tag", "Faker#KR1");
  expectOnly("my son's Roblox username is cool_kid_2014, is that safe?", "gamer_tag", "cool_kid_2014");
  expectOnly("Minecraft username: Steve.Builder", "gamer_tag", "Steve.Builder");
  expectOnly("my Steam ID is 76561198012345678", "gamer_tag", "76561198012345678");
  expectOnly("PSN ID: xX_Ghost_Xx", "gamer_tag", "xX_Ghost_Xx");
  expectOnly("my PlayStation username is ghost.rider.99.", "gamer_tag", "ghost.rider.99");
  expectOnly("my Epic Games name is NinjaTurtle", "gamer_tag", "NinjaTurtle");
  expectOnly("my Discord username is luna.moon", "gamer_tag", "luna.moon");
  expectOnly("my Fortnite name is shadowfox", "gamer_tag", "shadowfox"); // a plain word after "is", not an everyday one
  expectOnly("my IGN is Shroud", "gamer_tag", "Shroud");
  expectOnly("my in-game name is Kira", "gamer_tag", "Kira");
  expectOnly("my summoner name is Doublelift", "gamer_tag", "Doublelift");
  expectOnly("my username on Roblox is pepito_2012", "gamer_tag", "pepito_2012");
  expectOnly("my gamertag on Xbox is Kn1ghtRider", "gamer_tag", "Kn1ghtRider");
  expectOnly('my gamertag is "Shadow"', "gamer_tag", "Shadow");
  expectOnly("my gamertag is now ShadowFox99", "gamer_tag", "ShadowFox99");
  expectOnly("my gamertag was xXSniperXx before I changed it", "gamer_tag", "xXSniperXx");
  expectOnly("my Discord username is @luna.moon", "gamer_tag", "luna.moon");
  expectOnly("my Steam ID is STEAM_0:1:12345678", "gamer_tag", "STEAM_0:1:12345678");
  expectOnly("my Switch friend code is SW-1234-5678-9012", "gamer_tag", "SW-1234-5678-9012");
  expectOnly("my Pokemon GO friend code is 1234 5678 9012", "gamer_tag", "1234 5678 9012");
});

test("gamer tags after a gaming-account label, in Spanish", () => {
  expectOnly("mi usuario de Roblox es pepito_2012", "gamer_tag", "pepito_2012");
  expectOnly("Mi nombre de usuario en Steam es lobo_feroz", "gamer_tag", "lobo_feroz");
  expectOnly("mi gamertag es ElTigre77", "gamer_tag", "ElTigre77");
  expectOnly("mi ID de Riot es Faker#KR1", "gamer_tag", "Faker#KR1");
  expectOnly("mi nick en Minecraft es CreeperKing", "gamer_tag", "CreeperKing");
  expectOnly("¿Me ayudas? Mi nombre en Fortnite es lobito", "gamer_tag", "lobito");
  expectOnly("mi código de amigo es SW-1234-5678-9012", "gamer_tag", "SW-1234-5678-9012");
  expectOnly("usuario de Xbox: Kn1ghtRider", "gamer_tag", "Kn1ghtRider");
  expectOnly("Mi usuario de Roblox es galletita y quiero cambiarlo", "gamer_tag", "galletita");
});

test("gamer tags: quiet without a gaming label, on everyday words after one, and on games talk", () => {
  // Handles without a gaming-account label
  expectNothing("add me on Discord, I'm on most evenings");
  expectNothing("Look what @xXSniperXx tweeted about the update: wow");
  expectNothing("my tag is on the inside of the shirt collar");
  expectNothing("my username is bob_99 and I can't log in to the bank");
  expectNothing("follow me @luna.moon on Instagram");
  // Everyday words after a label
  expectNothing("my gamertag is private");
  expectNothing("my gamertag is too long, can you suggest a shorter one?");
  expectNothing("my gamertag and my Discord name are different");
  expectNothing("my Steam name is the same as my Xbox gamertag");
  expectNothing("my Xbox gamertag is so embarrassing, help me pick a new one");
  expectNothing("my Fortnite name is kinda cringe lol");
  expectNothing("my PSN ID is linked to my old email");
  expectNothing("my Riot ID was banned for no reason");
  expectNothing("my gamertag is literally my name");
  expectNothing("my Discord username is case-sensitive?");
  expectNothing("my gamertag is 2 years old");
  expectNothing("my gamertag is 1.5 years old and I want a new one");
  expectNothing("my gamertag is 2nd on the leaderboard");
  expectNothing("My Riot ID was reset after the update and my friends can't find me.");
  expectNothing("My gamertag is just numbers, is that weird?");
  expectNothing("My gamertag is red in the party list, why?");
  // A plain word counts only in someone's label: these are about the game, not a player
  expectNothing("The Xbox name is Microsoft's, not Sony's.");
  expectNothing("The name on Steam is Hollow Knight, but on Switch it has a subtitle.");
  expectNothing("El nombre en Steam es Hollow Knight, pero en Switch tiene subtítulo.");
  // Talk about games, names and codes
  expectNothing("What's a good gamertag for a Fortnite player?");
  expectNothing("Roblox username ideas for a girl who likes cats");
  expectNothing("Is my gamertag visible to everyone?");
  expectNothing("IGN gave the new Zelda a 9, is it worth it?");
  expectNothing("IGN: the review says the combat is great");
  expectNothing("the Roblox ID for the song is 1837070127");
  expectNothing("use my friend code ABC123 for $10 off your first order");
  expectNothing("the BattleTag change costs $10, is it worth it?");
  expectNothing("the epic name of the hero is Beowulf");
  expectNothing("Steam tag: Roguelike, what games have it?");
  expectOnly("my Steam username is bob@example.com", "email", "bob@example.com"); // an email, not also a tag
  // Spanish
  expectNothing("agrégame en Discord cuando puedas");
  expectNothing("mi usuario de Roblox es privado");
  expectNothing("mi gamertag es el mismo que en Xbox");
  expectNothing("¿Cuál es un buen nombre de usuario para Minecraft?");
  expectNothing("mi nombre en Fortnite es muy largo, ¿me das ideas?");
});

test("gamer tags start as Just count; the fingerprint ignores case; Hide it covers the whole tag", () => {
  const { defaultResponse, fingerprint, redact } = globalThis.Clotr;
  assert.equal(defaultResponse("gamer_tag"), "log");
  const fp = fingerprint("s4lt", "gamer_tag", "xXSniperXx");
  for (const m of ["xxsniperxx", "XXSNIPERXX"]) assert.equal(fingerprint("s4lt", "gamer_tag", m), fp, m);
  assert.notEqual(fingerprint("s4lt", "gamer_tag", "xXSniperXy"), fp);
  assert.equal(
    fingerprint("s4lt", "gamer_tag", "hide on  bush#kr1"),
    fingerprint("s4lt", "gamer_tag", "Hide on bush#KR1"),
  );
  for (const text of ["my Riot ID is Hide on bush#KR1, help me climb", "my gamertag is xXSniperXx, add me"]) {
    const hidden = redact(text, globalThis.Clotr.detect(text));
    assert.ok(!/bush|KR1|Sniper/.test(hidden), hidden);
  }
});

// What people write about their games. Every handle is made up.
test("leak corpus: gamer tags", () => {
  const cases = [
    "My son's Roblox username is cool_kid_2014. Is that safe, or should he change it?",
    "Write a short bio for my Twitch page. My Xbox gamertag is ShadowHunter42 and I mostly play Halo.",
    "Can you check my Valorant rank? Riot ID: Hide on bush#KR1",
    "I lost access to my account, my BattleTag is Player#1234 and the email is old",
    "my Steam ID is 76561198012345678, why can't my friends see my games?",
    "Mi usuario de Roblox es pepito_2012 y alguien me pide la contraseña, ¿qué hago?",
    "mi gamertag es ElTigre77, ¿cómo lo cambio sin pagar?",
  ];
  const missed = cases.filter((text) => !detect(text).gamer_tag).map((text) => text.slice(0, 60));
  assert.deepEqual(missed, []);
});

test("gamer tags: the handle reader grows linearly on hostile text", () => {
  const p = globalThis.Clotr.PATTERNS.find((x) => x.id === "gamer_tag");
  assert.ok(p, "no gamer_tag kind");
  assertLinear(
    p.find,
    (u, n) => u.repeat(n),
    ["gamertag ", "gamertag is a", "Riot ID a ", "a#1 ", "my IGN is ", "friend code 1234 ", "usuario de Roblox es a_"],
    500,
  );
  assertLinear(p.find, (u, n) => "my gamertag is " + u.repeat(n), ["a", "a.", "a-", "a ", "a#", "1:", "_"], 500);
});

test("spoken numbers with hundred and thousand", () => {
  expectOnly("call me at five five five, five hundred fifty five, twelve thirty four", "phone_number");
  expectOnly("my cell is five five five five hundred and five one two three four", "phone_number");
  expectOnly("phone: five five five, eight hundred, fifty six thirty six", "phone_number");
  expectOnly("SSN one two three, forty five, six thousand seven hundred eighty nine", "us_ssn");
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("five five five, five hundred fifty five, twelve thirty four"), fp("555-555-1234"));
  // "double five" = 55, "triple seven" = 777, as numbers are often read out
  expectOnly("ring me on five five five, double five five, one two three four", "phone_number");
  expectOnly("my number is 555 triple 5 double 1 two three", "phone_number");
  assert.equal(fp("five five five, double five five, one two three four"), fp("555-555-1234"));
  expectNothing("I got a double espresso and a triple shot at five");
  // Amounts and years stay quiet
  expectNothing("it cost five hundred dollars and took two thousand hours");
  expectNothing("a hundred people came, maybe a thousand");
  expectNothing("in nineteen hundred and five the town had six hundred homes");
});

test("more disguises: teens/tens, letters for digits, sound-alike words", () => {
  expectOnly("call five five five, five fifty five, fifty six thirty six", "phone_number");
  expectOnly("my number is five five five five five five fifty six thirty six", "phone_number");
  expectOnly("555-555-O636", "phone_number", "555-555-O636");
  expectOnly("55555556l6", "phone_number", "55555556l6");
  expectOnly("five five five five five five won two three four", "phone_number"); // sound-alikes only count between digits
  expectOnly("social one two three, forty five, sixty seven eighty nine", "us_ssn");
  // The same number gets the same fingerprint no matter how it's disguised.
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("five five five, five fifty five, fifty six thirty six"), fp("555-555-5636"));
  assert.equal(fp("555-555-O636"), fp("555-555-0636"));
  // Everyday words stay words
  expectNothing("I want to go for a walk at 5 to 6");
  expectNothing("we won 2 to 1 and ate for free");
  expectNothing("Ohio has 88 counties and hello world");
  expectNothing("sixty seven people from Ohio");
  expectNothing("twenty twenty four was a good year");
});

test("international phone numbers (+, plus, 00)", () => {
  expectOnly("London office: +44 20 7946 0958", "phone_number", "+44 20 7946 0958");
  expectOnly("call +91 98765 43210 anytime", "phone_number", "+91 98765 43210");
  expectOnly("0044 20 7946 0958", "phone_number", "0044 20 7946 0958");
  expectOnly("+33 1 23 45 67 89", "phone_number", "+33 1 23 45 67 89");
  expectOnly("+44 (0)20 7946 0958", "phone_number", "+44 (0)20 7946 0958");
  expectOnly("plus four four two zero seven nine four six zero nine five eight", "phone_number");
  expectOnly("+1 555 555 5636", "phone_number", "+1 555 555 5636");
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("0044 20 7946 0958"), fp("+44 20 7946 0958"));
  assert.equal(fp("+44 (0)20 7946 0958"), fp("+44 20 7946 0958"));
  expectNothing("the score went from +3 to +7");
  expectNothing("that's 2 plus 3 plus 15");
  expectNothing("code 00100 is fine");
});

// A drug's National Drug Code after "NDC" isn't a phone number. Its shapes are 4-4-2, 5-3-2 and 5-4-1, or 5-4-2
// as 11 digits.
test("a drug's NDC code isn't a phone number; a phone near it, or another shape after NDC, still is", () => {
  expectNone("How do I look up which drug NDC 0093-7146-56 is? The bottle just says the generic name.");
  expectNone("NDC 50580-488-02 is the one in the blue box");
  expectNone("the NDC is 00093-7146-56, what is it?");
  expectNone("NDC #: 0002-3227-30");
  expectNone("NDC code 12345-6789-1");
  expectNone("NDC: 5058048802");
  expectNone("¿Qué medicamento es el NDC 50580-488-02?");
  // still phones
  expectOnly("NDC 0093-7146-56, call me at 555-555-0142", "phone_number", "555-555-0142");
  expectOnly("my NDC question: call 0044 20 7946 0958", "phone_number", "0044 20 7946 0958");
  expectOnly("NDC 555-555-0142", "phone_number", "555-555-0142");
  expectOnly("call 0093 7146 5600 about the NDC", "phone_number");
});

test("vault names match with or without accents; entries saved before still match", () => {
  const C = globalThis.Clotr;
  const salt = "s4lt";
  C.setVault({
    salt,
    entries: [
      { kind: "word", type: "my_name", fp: C.fingerprint(salt, "watch_list", "José García"), words: 2 },
      // An entry saved by an older version: its fingerprint kept the accents.
      { kind: "word", type: "family_name", fp: C.fingerprint(salt, "watch_list_accented", "Íñigo"), words: 1 },
    ],
  });
  try {
    expectOnly("soy Jose Garcia", "my_name", "Jose Garcia");
    expectOnly("soy josé garcía", "my_name", "josé garcía");
    expectOnly("mi hijo Íñigo tiene fiebre", "family_name", "Íñigo");
    assert.equal(C.fingerprint(salt, "watch_list", "José"), C.fingerprint(salt, "watch_list", "jose"));
    assert.equal(C.fingerprint(salt, "my_name", "José García"), C.fingerprint(salt, "my_name", "jose  garcia")); // history and reply check
  } finally {
    C.setVault(null);
  }
});

test("vault: your words by category (fingerprinted) and ID formats", () => {
  const C = globalThis.Clotr;
  const salt = "s4lt";
  const word = (type, w) => ({
    kind: "word",
    type,
    fp: C.fingerprint(salt, "watch_list", w),
    words: w.split(" ").length,
  });
  C.setVault({
    salt,
    entries: [
      word("watch_list", "Project Falcon"),
      word("watch_list", "Acme"),
      word("my_name", "Jane Q Doe"),
      word("family_name", "Emma"),
      word("employer", "Initech"),
      { kind: "shape", type: "watch_list", shape: "EMP-#####" },
      { kind: "shape", type: "my_id", shape: "@@-####" },
      { kind: "value", type: "phone_number", fp: "ffffffffffffffff", mode: "protect" }, // values: handled by on-websites/content.js
    ],
  });
  expectOnly("status of project   FALCON please", "watch_list", "project   FALCON");
  expectOnly("the Acme renewal", "watch_list", "Acme");
  expectOnly("ticket for EMP-12345 today", "watch_list", "EMP-12345");
  expectOnly("ref AB-1234 ok", "my_id", "AB-1234");
  expectOnly("hi, I'm jane q doe", "my_name", "jane q doe");
  expectOnly("Emma has a fever", "family_name", "Emma");
  expectOnly("it's Emma's birthday", "family_name", "Emma"); // possessive: just the name
  expectOnly("Emma’s school", "family_name", "Emma");
  expectOnly("I work at Initech.", "employer", "Initech");
  expectNothing("the falcon flew over the project");
  expectNothing("EMP-1234 has four digits");
  expectNothing("acmes are not acme-like"); // whole words only
  C.setVault(null);
  expectNothing("status of project falcon");
});

test("Cover it swaps a saved word only where it stands as a word; a found secret goes everywhere it appears", () => {
  const C = globalThis.Clotr;
  const salt = "s4lt";
  C.setVault({
    salt,
    entries: [{ kind: "word", type: "my_name", fp: C.fingerprint(salt, "watch_list", "Ann"), words: 1 }],
  });
  try {
    const text = "Ann asked about the annual report and Annabelle's plan.";
    const want = "[REDACTED YOUR NAME] asked about the annual report and Annabelle's plan.";
    assert.equal(C.redact(text, C.detect(text)), want);
    assert.equal(C.generalize(text, C.detect(text), "en"), want);
  } finally {
    C.setVault(null);
  }
  const key = ["AKIA", "4HPQ7XZ2", "R6TWLJ3N"].join("");
  const withKey = `key ${key} and again in id${key}`;
  assert.ok(!C.redact(withKey, C.detect(withKey)).includes(key));
});

test("Cover it covers a value found by a saved format everywhere, even right beside other scripts' letters", () => {
  const C = globalThis.Clotr;
  C.setVault({ entries: [{ kind: "shape", type: "my_id", shape: "@@@######" }] });
  const hidden = "[REDACTED YOUR ACCOUNT/ID NUMBER]";
  try {
    for (const [text, want] of [
      ["社員EMP123456です", `社員${hidden}です`],
      ["éEMP123456", `é${hidden}`],
      ["EMP123456é", `${hidden}é`],
      ["EMP123456 and 社員EMP123456です", `${hidden} and 社員${hidden}です`],
      // The ID itself would still show inside a longer word, so it goes there too, once a format has found it.
      ["EMP123456 and xEMP123456", `${hidden} and x${hidden}`],
    ]) {
      const found = C.detect(text);
      assert.deepEqual(
        found.map((r) => r.id),
        ["my_id"],
        text,
      );
      assert.equal(C.redact(text, found), want, text);
      assert.equal(C.generalize(text, found, "en"), want, text);
    }
  } finally {
    C.setVault(null);
  }
});

test("Cover it reads a saved word's edges as detect() read them, and never leaves a found one showing", () => {
  const C = globalThis.Clotr;
  const salt = "s4lt";
  C.setVault({
    salt,
    entries: [{ kind: "word", type: "my_name", fp: C.fingerprint(salt, "watch_list", "Ann"), words: 1 }],
  });
  const hidden = "[REDACTED YOUR NAME]";
  const bs = "\\";
  try {
    for (const [text, want] of [
      // In a JSON string, "\n" is a line break, so the name after it stands on its own, as detect() read it.
      [`{"note":"hi${bs}nAnn"}`, `{"note":"hi${bs}n${hidden}"}`],
      [`Ann and {"note":"hi${bs}nAnn"}`, `${hidden} and {"note":"hi${bs}n${hidden}"}`],
      // "%20" in a link is a space.
      ["https://example.com/?to=hi%20Ann", `https://example.com/?to=hi%20${hidden}`],
      // A longer word holding it is still a different word, but Chinese or Japanese written straight up to it isn't
      // part of it ("社員Ann" is "employee Ann").
      ["Ann wrote to Annéa and 社員Ann", `${hidden} wrote to Annéa and 社員${hidden}`],
    ]) {
      const found = C.detect(text);
      assert.deepEqual(
        found.map((r) => r.id),
        ["my_name"],
        text,
      );
      assert.equal(C.redact(text, found), want, text);
      assert.equal(C.generalize(text, found, "en"), want, text);
    }
    // A name found that can't be seen standing anywhere (here, handed over with the text around it changed) is
    // still covered wherever it appears rather than left showing.
    const found = C.detect("Ann");
    assert.equal(C.redact("JoAnn", found), `Jo${hidden}`);
    assert.equal(C.generalize("JoAnn", found, "en"), `Jo${hidden}`);
  } finally {
    C.setVault(null);
  }
});

// A team's own kinds come from its browser policy, so they can't live in the static PATTERNS table. setVault takes
// them in with the vault, and detect() checks them like any other kind.
const MATTER = { id: "team_matter_number", name: "Matter number", cover: "Matter" };
const CLIENT = { id: "team_client_name", name: "Client name", cover: "Client" };

test("kinds added at run time: found by words and formats under their own name, gone when setVault has none", () => {
  const C = globalThis.Clotr;
  const salt = "s4lt";
  C.setVault({
    salt,
    kinds: [MATTER, CLIENT],
    entries: [
      { kind: "shape", type: "team_matter_number", shape: "MAT-######" },
      { kind: "word", type: "team_client_name", fp: C.fingerprint(salt, "watch_list", "Globex Corp"), words: 2 },
    ],
  });
  try {
    const found = Object.fromEntries(
      C.detect("re MAT-204141 for Globex  corp, call 555-555-0147").map((r) => [r.id, r]),
    );
    assert.deepEqual(Object.keys(found).sort(), ["phone_number", "team_client_name", "team_matter_number"]);
    assert.deepEqual(found.team_matter_number.matches, ["MAT-204141"]);
    assert.deepEqual(found.team_client_name.matches, ["Globex  corp"]);
    const { name, severity, group, team, cover } = found.team_matter_number;
    assert.deepEqual(
      { name, severity, group, team, cover },
      {
        name: "Matter number",
        severity: "medium",
        group: "custom",
        team: true,
        cover: "Matter",
      },
    );
    assert.deepEqual(
      C.vaultKinds().map((k) => k.id),
      ["team_matter_number", "team_client_name"],
    );
    expectNothing("MAT-20414 has five digits, and globex alone isn't the client");
    // The static table never changes: other pages (the popup, the report summary) see built-in kinds only.
    assert.ok(!C.PATTERNS.some((p) => p.id.startsWith("team_")));
    // A kind with nothing to look for is known, and quiet.
    C.setVault({ salt, kinds: [MATTER], entries: [] });
    assert.deepEqual(
      C.vaultKinds().map((k) => k.id),
      ["team_matter_number"],
    );
    expectNothing("re MAT-204141");
  } finally {
    C.setVault(null);
  }
  expectNothing("re MAT-204141 for globex corp");
  assert.deepEqual(C.vaultKinds(), []);
});

test("kinds added at run time: a built-in, malformed or repeated id is refused, and names are bounded", () => {
  const C = globalThis.Clotr;
  C.setVault({
    salt: "s",
    kinds: [
      { id: "phone_number", name: "Not a phone" }, // a built-in kind can't be replaced
      { id: "Team-Matter", name: "Bad id" },
      { id: "team_9", name: "Digits" },
      { id: "x".repeat(41), name: "Too long" },
      { id: "team_ok", name: "" }, // no name to show
      { id: "team_ok", name: "x".repeat(200), cover: "y".repeat(200) },
      { id: "team_ok", name: "Again" },
      null,
      "team_str",
    ],
    entries: [{ kind: "shape", type: "team_9", shape: "MAT-######" }],
  });
  try {
    const kinds = C.vaultKinds();
    assert.deepEqual(
      kinds.map((k) => k.id),
      ["team_ok"],
    );
    assert.ok(kinds[0].name.length <= 40 && kinds[0].cover.length <= 20, "name and cover are cut to size");
    expectNothing("re MAT-204141"); // a refused kind's format finds nothing
  } finally {
    C.setVault(null);
  }
});

test("a format with nearby words counts only when one of them is within 40 characters before it", () => {
  const C = globalThis.Clotr;
  C.setVault({
    salt: "s",
    kinds: [{ id: "team_case_code", name: "Case code", cover: "Case" }],
    entries: [{ kind: "shape", type: "team_case_code", shape: "@@-####", near: ["case", "número de expediente"] }],
  });
  const found = (text) => C.detect(text).find((r) => r.id === "team_case_code")?.matches || [];
  try {
    assert.deepEqual(found("case AB-1234"), ["AB-1234"]);
    assert.deepEqual(found("Case no. AB-1234 is open"), ["AB-1234"]);
    assert.deepEqual(found("CASE: ab-1234"), ["ab-1234"]);
    assert.deepEqual(found("el numero de expediente es CD-5678"), ["CD-5678"]); // accents don't matter
    assert.deepEqual(found("the case, then a long aside of some words, AB-1234"), ["AB-1234"]); // starts 39 before
    assert.deepEqual(found("the case, then a much longer aside of words: AB-1234"), []); // starts 41 before
    assert.deepEqual(found("AB-1234 is the case"), [], "after it doesn't count");
    assert.deepEqual(found("my suitcase AB-1234"), [], "inside another word doesn't count");
    assert.deepEqual(found("cases AB-1234"), [], "a longer word doesn't count");
    assert.deepEqual(found("flight AB-1234"), []);
    // The same text twice: only the one with a nearby word is found.
    assert.deepEqual(found("flight EF-1111, case GH-2222"), ["GH-2222"]);
  } finally {
    C.setVault(null);
  }
});

// A team writes its own formats, so they're attacker-shaped input as far as the matcher is concerned. No regex
// ever comes straight from a policy: a format only becomes a pattern through shapeToRegExp, which allows literal
// characters and one digit or letter class per mark, no repeats and no choices, up to 40 characters. That keeps
// matching linear.
test("formats a team supplies stay bounded: matched literally, never as a regex; too long refused; linear", () => {
  const C = globalThis.Clotr;
  const kind = { id: "team_x", name: "X", cover: "X" };
  C.setVault({
    salt: "s",
    kinds: [kind],
    entries: [
      { kind: "shape", type: "team_x", shape: "(a+)+$-####" },
      { kind: "shape", type: "team_x", shape: ".*@@@@" },
      { kind: "shape", type: "team_x", shape: "@".repeat(41) },
      { kind: "shape", type: "team_x", shape: "@@@@-##", near: ["(.*)+", "x".repeat(41)] },
    ],
  });
  const found = (text) => C.detect(text).find((r) => r.id === "team_x")?.matches || [];
  try {
    assert.deepEqual(found("ref (a+)+$-1234"), ["(a+)+$-1234"]);
    assert.deepEqual(found("ref aaaa-1234 and xx-1234"), [], "a format's characters are never regex syntax");
    assert.deepEqual(found("ref .*abcd"), [".*abcd"]);
    assert.deepEqual(found("ref zzzz"), []);
    assert.deepEqual(found(`ref ${"a".repeat(41)}`), [], "a format over 40 characters is refused");
    assert.deepEqual(found("(.*)+ ABCD-12"), ["ABCD-12"], "nearby words are plain words, never regex syntax");
    assert.deepEqual(found("anything ABCD-12"), []);
  } finally {
    C.setVault(null);
  }

  // 50 formats is every team's limit. These are built to make a matcher work as hard as it can: long runs of one
  // punctuation mark, or a mark and a separator taken in turn, which pass the word-edge check at almost every
  // position.
  const seps = [".", " ", "/", ":", "(", ")", "*", "+", "?", "|", "[", "{", "$", "^", ","];
  const formats = Array.from({ length: 50 }, (_, i) =>
    i % 2
      ? seps[i % seps.length].repeat(36 - (i % 5)) + "#@"[(i % 4) >> 1].repeat(4)
      : ("@#"[(i % 4) >> 1] + seps[i % seps.length]).repeat(20).slice(0, 40 - (i % 3)),
  );
  C.setVault({
    salt: "s",
    kinds: [kind],
    entries: formats.map((shape, i) => ({
      kind: "shape",
      type: "team_x",
      shape,
      ...(i % 3 ? {} : { near: ["case"] }),
    })),
  });
  // Each run gets its own text (one more space at the end), so the vault's once-per-text answer can't hide the work.
  let runs = 0;
  try {
    assertLinear(
      (text) => C.detect(text + " ".repeat(++runs % 7)),
      (u, n) => u.repeat(n),
      [".", " ", "/ ", "(.", "a.", "a ", "1 ", "case ", "MAT-"],
      500,
    );
  } finally {
    C.setVault(null);
  }
});

test("addresses normalize: St = Street, words = digits, case and punctuation ignored", () => {
  const fp = (m) => globalThis.Clotr.fingerprint("s", "street_address", m);
  const want = fp("123 Oak Street");
  for (const m of [
    "123 oak st.",
    "123 Oak St, Springfield, IL 62704",
    "one twenty three Oak Street Apt 4",
    "123 OAK STREET",
  ]) {
    assert.equal(fp(m), want, m);
  }
  assert.equal(fp("77 W. 5th Ave"), fp("77 west 5th avenue"));
  assert.notEqual(fp("125 Oak Street"), want);
  assert.notEqual(fp("123 Oak Road"), want);
  assert.equal(fp("P.O. Box 55"), fp("po box 55, Dayton, OH 45402"));
});

test("connection strings, JWTs, .env files, internal IPs and hosts", () => {
  expectOnly(
    "DATABASE_URL is postgres://admin:S3cr3tPw@db.prod.internal:5432/app",
    "connection_string",
    "postgres://admin:S3cr3tPw@db.prod.internal:5432/app",
  );
  expectOnly("mongodb+srv://app:hunter2x@cluster0.ab1cd.mongodb.net/test", "connection_string");
  expectOnly("redis://:s3cr3tP@ss@127.0.0.1:6379/0", "connection_string", "redis://:s3cr3tP@ss@127.0.0.1:6379/0");
  expectOnly(
    "rediss://:s3cr3tP@ss@cache.example.com:6380",
    "connection_string",
    "rediss://:s3cr3tP@ss@cache.example.com:6380",
  );
  expectNothing("format: postgres://user:password@localhost/db");
  expectNothing("redis://:password@127.0.0.1:6379/0");
  const jwt =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0MjQyIiwibmFtZSI6IkphbmUifQ.Xk3v9Qm2Lr7Tz5Wn8Bc1Hy4Jg6Df0SaPq";
  expectOnly(`token ${jwt}`, "jwt", jwt);
  const env = "DB_HOST=localhost\nDB_PASSWORD=Pr0dPassw0rd!\nSTRIPE_WEBHOOK_SECRET_KEY=whsec_9f8e7d6c5b4a\nPORT=3000";
  assert.deepEqual(detect(env), {
    password: ["Pr0dPassw0rd!"],
    service_token: ["whsec_9f8e7d6c5b4a"],
  });
  expectOnly("the server is 10.0.4.21 now", "internal_ip", "10.0.4.21");
  expectOnly("router at 192.168.1.1", "internal_ip", "192.168.1.1");
  expectOnly("docker gave it 172.20.0.5", "internal_ip", "172.20.0.5");
  expectNothing("public DNS 8.8.8.8 and 172.32.0.1");
  expectNothing("version 10.2.3 and build 10.0.19041.1");
  expectOnly("ssh into build-01.corp tonight", "internal_host", "build-01.corp");
  expectOnly("print to printer.local", "internal_host", "printer.local");
  expectOnly("call api.internal/v1", "internal_host", "api.internal");
  expectNothing("the local news and internal memo");
});

// Detection runs on every pause in typing and again on Enter, so its work should grow with long drafts and big
// pastes instead of with the square of their length.
test("detection grows with long drafts and big pastes (no quadratic patterns)", () => {
  const prose = "I was thinking about the project plan for next week and how to structure the meeting. ";
  const inputs = {
    "long prose": prose.repeat(600),
    "spelled-out numbers": "one two three four five six seven eight nine ten ".repeat(200),
    "number words and streets": "twenty one forty two main street and ninety nine ".repeat(200),
    "csv paste": Array.from({ length: 500 }, (_, i) => `Person ${i},p${i}@example.com,555-555-${1000 + i}`).join("\n"),
    digits: "1234567890 ".repeat(1000),
    // A long diary-card table of everyday BIP-39 list words: checking every possible 12/15/18/21/24-word window
    // for a crypto seed's checksum must still stay linear, not blow up on this.
    "diary table of everyday words": "Day 1 anger 2 joy 1 trust 4 calm 3 pride 2 hope 3 worry 1 guilt 2\n".repeat(75),
  };
  for (const [name, text] of Object.entries(inputs)) {
    const small = text.slice(0, Math.floor(text.length / 4));
    const [a, b] = bestOfPair(
      () => globalThis.Clotr.detect(small),
      () => globalThis.Clotr.detect(text),
      4,
    );
    assert.ok(!grewMoreThan(a, b, 16), `${name} (${text.length} chars): time grew too much for 4× the text`);
  }
});

// Spreading a list as big as the text into one call overflows the stack past about 120,000 items, and that stopped
// every warning for the whole text. A key-shaped value made of dashes, a value pasted 130,000 times and a list of
// 130,000 numbers each did it. Scans now go 40 KB at a time, so a list from the whole text, like the 130,000 numbers
// found in the list, is what could still be spread. The list takes about 4 seconds to scan, so on a busy machine it ran
// past detect()'s 10-second time limit, which cut the scan short before the key. The clock stands still here, so the
// limit can't reach it and only a thrown error can stop the scan.
test("a value or a list big enough to overflow the stack doesn't stop the scan", (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const key = `AKIA4HPQ7XZ2R6TWLJ3N`;
  const kindsIn = (text) => {
    const results = globalThis.Clotr.detect(`${text}\n${key}`);
    assert.ok(!results.truncated, "the scan was cut short");
    return results.map((result) => result.id);
  };
  for (const value of [`ghs_1_a1${"-".repeat(200_000)}.bbbbbbbb.cccccccc`, `sk-a1B2${"-".repeat(200_000)}c3D4`]) {
    assert.ok(kindsIn(value).includes("aws_access_key"), value.slice(0, 8));
  }
  const repeated = kindsIn("postgres://u:Xy9pQ2wZ@h.io ".repeat(130_000));
  assert.ok(repeated.includes("connection_string") && repeated.includes("aws_access_key"), "a repeated value");
  const ssns = Array.from({ length: 130_000 }, (_, i) => `${100 + (i % 600)}-${10 + (i % 80)}-${1000 + (i % 8999)}`);
  const listed = kindsIn(`SSNs: ${ssns.join(", ")}`);
  assert.ok(listed.includes("us_ssn") && listed.includes("aws_access_key"), "a list");
});

// A wall-clock timing couldn't tell this apart from noise. The pairwise bug's extra iterations are so cheap, just a
// length check with no string search, that even at 8,000 lines they add only a little wall time next to everything
// else detect() does on that much text. On a busy 22-core machine the run-to-run noise on the clock alone was wider
// than the real gap between linear and pairwise growth, however many of the slowest-of-several timings were tried.
// Counting how many candidates the overlap check actually looks at has no such noise instead: it's a counter in
// detector.js that is reset for every scanned window, and linear growth comes out as exactly n, pairwise as exactly
// n² (900 and 810,000 here). Both pastes have to fit in one window: a longer paste is scanned in windows, and the
// counter would then hold only the last, smaller window's count, which can't show any growth at all.
test("a paste with thousands of different details scans in linear time (overlap check isn't pairwise)", () => {
  const csv = (n) =>
    Array.from(
      { length: n },
      (_, i) => `Person ${i},p${i}@example.com,555-555-${String(1000 + (i % 9000)).padStart(4, "0")}`,
    ).join("\n");
  const bigText = csv(900);
  assert.ok(bigText.length <= globalThis.Clotr.DETECT_WINDOW_CHARS, "the larger paste fits in one scanned window");
  globalThis.Clotr.detect(csv(225));
  const small = globalThis.Clotr.overlapChecks;
  globalThis.Clotr.detect(bigText);
  const big = globalThis.Clotr.overlapChecks;
  assert.ok(big >= 900, `the overlap check saw every one of the 900 lines: ${big}`);
  // 4 times the lines should mean 4 times the candidates on this check. The limit of 8 times leaves room without
  // reaching the 16 times a pairwise scan would give.
  assert.ok(big / small < 8, `225 → 900 lines: ${small} → ${big} overlap checks`);
});

test("home coordinates are an address; other places are not", () => {
  expectOnly("my home is at 40.712776, -74.005974", "street_address", "40.712776, -74.005974");
  expectOnly("my house GPS: 51.5007° N, 0.1246° W", "street_address", "51.5007° N, 0.1246° W");
  expectOnly("mi casa está en 40.4168, -3.7038", "street_address", "40.4168, -3.7038");
  expectNothing("what restaurants are near 40.7128,-74.0060?");
  expectNothing("The Eiffel Tower is at 48.8584, 2.2945");
  expectNothing("my home is about 40.7 miles from work");
});

// A message with many details, one per line, should find each of them. A pattern must never run on from one line
// into the next and hide what's written there; an address after a ZIP code once did exactly that.
test("many details on separate lines are each found", () => {
  const LINES = [
    "call me at 555-555-5636",
    "my number is five five five five five five five six three six",
    "ring me on 07700 900123",
    "+44 20 7946 0958",
    "my social is 219-09-9999",
    "social security two one nine dash oh nine dash nine nine nine nine",
    "jane.doe@example.com",
    "my email is bob at gmail dot com",
    "email me at bob at gmial dot com",
    "I live at 123 Main St, Springfield, IL 62704",
    "one twenty three main street apt 4",
    "vivo en Calle Mayor 5, Madrid",
    "my home is at 40.712776, -74.005974",
    "I was born on 3/14/1948",
    "nací el 14 de marzo de 1962",
    "4111 1111 1111 1111",
    "my card is four five three nine one four eight eight zero three four three six four six seven",
    "account number is 123456789012",
    "routing: 021000021",
    "IBAN DE89 3704 0044 0532 0130 00",
    "mi DNI es 12345678Z",
    "CURP: GODE561231HDFRRN00",
    "my ITIN is 912-70-1234",
    "my NHS number is 943 476 5919",
    "my aadhaar is 2345 6789 0124",
    "my medicare number is 1EG4-TE5-MK73",
    "my password is Fluffy123",
    "the gate code is 1234",
    "the CVV is 123",
    "the AnyDesk code is 123 456 789",
    "my mother's maiden name is Smith",
    "my google backup codes are 1234 5678, 2345 6789",
    "Cookie: sessionid=8f2k3m9x7q1w5e4r6t8y0u2i4o6p8a1s; theme=dark",
    "password = correct horse battery staple",
    "key AKIA4HPQ7XZ2R6TWLJ3N here",
    "ghp_" + "7Rk2QwZ9LmX4vB8nT1cY6pJ3sH5dF0gA2eUi",
    "postgres://admin:S3cr3tPw@db.prod.internal:5432/app",
    "the server is 10.0.4.21 now",
    // Spanish
    "mi móvil es 612 345 678",
    "llámame al seis cero cero, doce, treinta y cuatro, cincuenta y seis",
    "el pin de la tarjeta 4821",
    "NSS: 281234567840",
    "RFC: PEPJ800101AB3",
    "vivo en calle mayor 5, madrid",
    "el código de AnyDesk es 123 456 789",
    "mi correo es juan arroba gmail punto com",
    "nací el 14 de marzo de 1962",
    "la contraseña es gato azul pizza fría.",
    "mis códigos de respaldo son 1234 5678, 2345 6789",
    "el CVV es 123",
    "mi casa está en 40.4168, -3.7038",
  ];
  const each = LINES.map((line) => detect(line));
  const missing = [];
  for (const order of ["forward", "reversed"]) {
    // what comes before a line matters too
    const all = detect((order === "forward" ? LINES : [...LINES].reverse()).join("\n"));
    each.forEach((found, i) => {
      for (const [id, matches] of Object.entries(found)) {
        for (const m of matches) {
          if (
            !Object.values(all)
              .flat()
              .some((x) => x.includes(m))
          ) {
            missing.push(`${order}: ${LINES[i]} → ${id}: ${m}`);
          }
        }
      }
    });
  }
  assert.deepEqual(missing, []);
});

// Hide it must leave nothing of the detail behind. A match that covers only part of it, like
// "doe(at)gmail(dot)com" without the "jane(dot)" before it, still shows who someone is. Each line below is one
// detail plus ordinary words.
test("Hide it leaves no part of a detail behind", () => {
  const { detect: find, redact } = globalThis.Clotr;
  const WORD =
    "(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)";
  const LEFT = new RegExp(
    String.raw`\d{3}|\b${WORD}\b(?:[\s,-]+\b${WORD}\b){2}|@|\(at\)|\b(?:dot|arroba|punto)\b`,
    "i",
  );
  const DETAILS = [
    "call me at five five five, five five five, five six three six please",
    "my social is two one nine dash oh nine dash nine nine nine nine",
    "contact: jane(dot)doe(at)gmail(dot)com thanks",
    "mi correo es juan punto perez arroba hotmail punto es gracias",
    "email me at bob at gmial dot com",
    "write to jane dot doe at gmail dot com",
    "my card is four five three nine one four eight eight zero three four three six four six seven",
    "1. 555-555-5636",
    "my number is 555-555-5636x12",
    "+44 20 7946 0958 is the office",
    "ring me on 07700 900123 today",
    "my google backup codes are 1234 5678, 2345 6789",
    "my bitlocker recovery key is 123456-234567-345678-456789-567890",
    "the AnyDesk code is 123 456 789 ok",
    "mi DNI es 12345678Z",
    "my ITIN is 912-70-1234",
    "llámame al seis cero cero, doce, treinta y cuatro, cincuenta y seis",
    "my number is five five five five hundred fifty five, twelve thirty four",
    "phone # 5555555636",
  ];
  const left = [];
  for (const line of DETAILS) {
    const covered = redact(line, find(line));
    if (LEFT.test(covered.replace(/\[REDACTED [^\]]*\]/g, ""))) left.push(`${line} → ${covered}`);
    // …and the hidden message is quiet: the warning doesn't come back, and the labels trigger nothing.
    else if (find(covered).length) left.push(`${line} → still found in "${covered}"`);
  }
  assert.deepEqual(left, []);
});

test("spelled-out house numbers up to six words are still addresses", () => {
  // An address on the next line is found too (a match used to run on from the ZIP code above).
  assert.deepEqual(
    detect("I live at 123 Main St, Springfield, IL 62704\none twenty three main street apt 4").street_address,
    ["123 Main St, Springfield, IL 62704", "one twenty three main street apt 4"],
  );
  expectOnly("it's one two three four five six oak street", "street_address", "one two three four five six oak street");
  expectOnly("twelve thousand three hundred forty five main street", "street_address");
});

// This is the ratchet: everyday messages, from tests/corpus/normal-messages.txt and its Spanish -es.txt, must not
// warn at all. If a message still warns while its fix waits, it goes into ACCEPTED, named by the start of the
// message and its issue number. These lists may only shrink. Once a message stops warning, its entry has to come
// out, or the test fails until it does. Both lists started empty, since the score was already zero, and every
// wrong warning found here also gets its own regression test.
const ACCEPTED = {
  "normal-messages.txt": [],
  "normal-messages-es.txt": [],
};

function readCorpus(file) {
  const fs = require("node:fs");
  const path = require("node:path");
  return fs
    .readFileSync(path.join(__dirname, "corpus", file), "utf8")
    .split(/\r?\n---\r?\n/)
    .slice(1)
    .map((s) => s.trim())
    .filter(Boolean);
}

// A corpus that should warn about nothing can go wrong in four ways: a message warns and isn't accepted, an
// accepted entry no longer warns, an accepted entry names no single message, or it has no issue number.
function ratchetProblems(msgs, accepted) {
  const warned = msgs.map((m) => [m, detect(m)]).filter(([, f]) => Object.keys(f).length);
  const problems = warned
    .filter(([m]) => !accepted.some((a) => a.message && m.startsWith(a.message)))
    .map(([m, f]) => `wrong warning ${JSON.stringify(Object.keys(f))} ← ${m.slice(0, 80)}`);
  for (const a of accepted) {
    const named = msgs.filter((m) => a.message && m.startsWith(a.message));
    if (named.length !== 1) problems.push(`ACCEPTED must name one message (${named.length} start "${a.message}")`);
    else if (!warned.some(([m]) => m === named[0])) {
      problems.push(`no longer warns, take it out of ACCEPTED: "${a.message}" (${a.issue})`);
    }
    if (!/^#\d+$/.test(a.issue || "")) problems.push(`ACCEPTED needs an issue number: "${a.message}"`);
  }
  return problems;
}

for (const [file, min] of [
  ["normal-messages.txt", 150],
  ["normal-messages-es.txt", 60],
]) {
  test(`the ratchet: no wrong warnings in the everyday messages (${file})`, () => {
    const msgs = readCorpus(file);
    assert.ok(msgs.length >= min, `corpus has only ${msgs.length} messages`);
    assert.deepEqual(ratchetProblems(msgs, ACCEPTED[file]), []);
  });
}

test("the ratchet fails on a planted wrong warning, and on an ACCEPTED entry that passes", () => {
  const msgs = ["Explain quantum entanglement like I'm 10 years old.", `my key is ${FAKE.aws}, is it still live?`];
  assert.match(ratchetProblems(msgs, []).join("\n"), /^wrong warning \["aws_access_key"\] ← my key is/);
  assert.deepEqual(ratchetProblems(msgs, [{ message: "my key is", issue: "#1" }]), []);
  assert.match(
    ratchetProblems(msgs, [
      { message: "my key is", issue: "#1" },
      { message: "Explain quantum", issue: "#2" },
    ]).join("\n"),
    /^no longer warns, take it out of ACCEPTED: "Explain quantum" \(#2\)$/,
  );
  assert.match(ratchetProblems(msgs, [{ message: "my key is" }]).join("\n"), /needs an issue number/);
  // An entry can't accept everything at once
  assert.match(ratchetProblems(msgs, [{ message: "", issue: "#3" }]).join("\n"), /must name one message/);
});

test("not phones: digits inside IDs and hashes, lists of small numbers", () => {
  expectNone("The API returned request id 7c9e6679-7425-40de-944b-e07fc1f90ae7 with a 500 error.");
  expectNone("Explain the Fibonacci sequence: 1, 1, 2, 3, 5, 8, 13, 21, 34, 55.");
  expectNone("build a1b2c3d4-9375-5501-23ef finished");
  // still phones: whole runs in any grouping, and two numbers in one list
  expectOnly("call 5 5 5 5 5 5 0 1 2 3 please", "phone_number", "5 5 5 5 5 5 0 1 2 3");
  assert.deepEqual(detect("reach us at 555-555-0123, 555-555-0199")["phone_number"], ["555-555-0123", "555-555-0199"]);
  expectOnly("my number is 555-555-O636", "phone_number", "555-555-O636");
});

// Page text is attacker-controlled, so no pattern may backtrack badly on hostile input, the ReDoS bug class. Each
// pattern here gets 10,000 characters of repeated fragments it cares about. Before it was fixed, the email pattern
// took about 3 seconds on 20,000 characters of "a-a-a-…".
for (const id of ["connection_string", "password"]) {
  test(`${id} stays linear on repeated URL schemes`, () => {
    const make = (length) => "postgres://".repeat(Math.ceil(length / 11)).slice(0, length);
    const smallText = make(5000);
    const largeText = make(20000);

    const pattern = globalThis.Clotr.PATTERNS.find((candidate) => candidate.id === id);
    const read = (text) => pattern.find(text);

    const [small, large] = bestOfPair(
      () => read(smallText),
      () => read(largeText),
      4,
    );
    assert.ok(!grewMoreThan(small, large, 16), `${id} grew too fast on repeated URL schemes`);
  });
}

// Compares 1,000 and 4,000 characters of one repeated unit in the same run. Most patterns finish the longer text in
// well under half a millisecond, which is too short to time, so those pass. The rest compare the times as measured:
// dividing by a half-millisecond floor instead shrank the old email pattern's quadratic growth to about 3 times, and
// the fuzz passed it. Only a small side too short to measure at all is raised, to a twentieth of a millisecond.
function grewOnHostileText(p, u) {
  const N = 1000;
  const make = (n) => u.repeat(Math.ceil(n / u.length)).slice(0, n) + "!";
  const smallText = make(N);
  const bigText = make(N * 4);
  return grewEveryTime(
    () =>
      bestOfPair(
        () => (p.find ? p.find(smallText) : smallText.match(p.regex)),
        () => (p.find ? p.find(bigText) : bigText.match(p.regex)),
        4,
        3,
      ),
    (small, big) => big.wall >= 0.5 && big.wall / Math.max(small.wall, 0.05) >= 10,
  );
}

test("no pattern grows too fast on hostile text (ReDoS fuzz)", () => {
  const units = [
    "a",
    "1",
    " ",
    "-",
    ".",
    "@",
    "_",
    "a1",
    "a ",
    "1 ",
    "1-",
    "a.",
    "a-",
    "Aa",
    "one ",
    "one-",
    "at ",
    "dot ",
    "a at ",
    "a dot ",
    "password: ",
    "key=",
    "sk-",
    "eyJa.",
    "postgres://",
    "a:b@",
    "10.",
    "192.168.",
    "host.",
    "born ",
    "1/",
    "account number ",
    "main street ",
    "1 main ",
    "PO Box ",
    "+4",
    "(",
    "O",
    "l",
    "a\n",
    "xxxxx=",
    "1. ",
    "1. 2\n",
    "nine, ",
    "password is ",
    "code is ",
    "login a / ",
    "vivo en calle ",
    "backup codes are ",
    "VIN ",
    "car 1HGCM8",
    "1HGCM82633A004352 ",
    "(1HGCM82633A004352). ",
    "((((",
    "A004352 2003 ",
    "order 1HGCM82633A004352 ",
    "SID ",
    "SID 2048123 ",
    "S-1-",
    "student ID ",
    "matrícula A1 ",
    "plate number A1 ",
    "placas son ",
  ];
  const slow = [];
  for (const u of units) {
    for (const p of globalThis.Clotr.PATTERNS) {
      if (grewOnHostileText(p, u)) slow.push(`${p.id} on ${JSON.stringify(u)} grew too fast`);
    }
  }
  assert.deepEqual(slow, []);
});

test("the ReDoS fuzz catches the old email pattern's backtracking", () => {
  assert.ok(grewOnHostileText({ id: "old_email", regex: /[\w.-]+@[\w-]+\.\w+/g }, "a-"));
});

// A camelCase setting's value with "-" or "_" is split into parts, and each part is read as a name's or a random
// one (generatedJoinedValue, then randomPart). A long run of small letters or digits, then capitals that don't fit,
// is the hostile shape there: a repeated group whose choices can share characters tries every split of the run, so
// 40 letters took 9 seconds and 1,000 never finish. detect never hands it a value that long, so the fuzz calls the
// check itself, in a worker with a deadline, so a pattern like that fails here instead of hanging the run.
test("a camelCase value's name-part check grows linearly on a long run that doesn't fit (ReDoS fuzz)", async () => {
  const path = require("node:path");
  const { Worker } = require("node:worker_threads");
  const DEADLINE_MS = 60_000;
  const units = ["a", "1", "ab", "e1", "aB"];
  const source = `
    const { workerData, parentPort } = require("node:worker_threads");
    require(workerData.loadEngine)("rules", "detect");
    const { bestOfPair, grewEveryTime } = require(workerData.timing);
    ${grewOnHostileText}
    const camelValue = {
      id: "camel_case_name_part",
      find: (text) => globalThis.ClotrInternal.generatedJoinedValue(\`\${text.slice(0, -1)}QQQQQQ-x1\`),
    };
    parentPort.postMessage(workerData.units.filter((unit) => grewOnHostileText(camelValue, unit)));
  `;
  const worker = new Worker(source, {
    eval: true,
    workerData: {
      units,
      loadEngine: path.join(__dirname, "load-engine.js"),
      timing: path.join(__dirname, "timing.js"),
    },
  });
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve("deadline"), DEADLINE_MS);
  });
  const outcome = await Promise.race([new Promise((resolve) => worker.once("message", resolve)), deadline]);
  clearTimeout(timer);
  await worker.terminate();
  assert.notEqual(outcome, "deadline", `the check didn't finish inside ${DEADLINE_MS / 1000} seconds`);
  assert.deepEqual(outcome, [], "these units grew too fast");
});

// The two checks that read "secret:" and a word and a licence serial's groups each run a short pattern on a
// camelCase setting's value. Each value here is one long run of a single kind of character, or a repeated unit,
// after the start each check looks for, so a pattern that backtracks shows up.
test("the secret: word and serial group checks grow linearly on hostile text", () => {
  const internal = globalThis.ClotrInternal;
  const checks = [
    { id: "secret_then_word", find: (text) => internal.camelLabelPoints("apiKey: ", `secret:${text}`) },
    { id: "serial_groups", find: (text) => internal.generatedJoinedValue(`AB12-${text}-CD3`) },
  ];
  const units = ["a", "A", "1", ".", "-", ":", "aA", "a.", "abc.", "A1", "A1-", "AB12-", "\\"];
  const slow = [];
  for (const check of checks) {
    for (const unit of units) {
      if (grewOnHostileText(check, unit)) slow.push(`${check.id} on ${JSON.stringify(unit)} grew too fast`);
      const longRun = unit.repeat(Math.ceil(100_000 / unit.length));
      const start = process.hrtime.bigint();
      check.find(longRun);
      const milliseconds = Number(process.hrtime.bigint() - start) / 1e6;
      if (milliseconds >= 2000) slow.push(`${check.id} took ${milliseconds.toFixed(0)} ms on 100,000 of ${unit}`);
    }
  }
  assert.deepEqual(slow, []);
});

// A label, then a huge run of spaces or line breaks, then no value, as in "password is" followed by a pasted
// megabyte of blank lines. The fuzz above never tries this shape: repeating a short unit never produces one label
// followed by a long run of nothing. Between a label and its value, two optional pieces each reading the same
// run of spaces, like "\s*:?\s*", can split those spaces between them in every possible way, so ruling out the
// whole thing took quadratic time, or cubic with three such gaps: "ITIN", 5,000 spaces and a comma once took
// about a minute. Each label below once sat in front of such a gap; "_" marks where the run goes. Add any new
// labelled pattern's own gap here, the same way, before it ships.
let labelReads = 0;
function readLabelled(text) {
  const C = globalThis.Clotr;
  // each read gets its own text, so no kept answer hides the work
  for (const r of C.detect(text + " ".repeat(++labelReads % 7))) for (const m of r.matches) C.fingerprint("s", r.id, m);
}

// 4,000 and 16,000 characters: with shorter runs, the fixed cost of every other rule in detect() hid a quadratic
// gap's growth, and only a cubic one failed. The longer run still fits in one scanned window.
function assertLabelGapsLinear(labels) {
  for (const gap of [" ", "\n"]) {
    assertLinear(readLabelled, (label, n) => label.replace("_", gap.repeat(n)), labels, 4000);
  }
}

test("a label before a huge run of spaces with no value grows linearly", () => {
  const labels = [
    "my password is_,",
    "mi contraseña es_,",
    "my mother's maiden name is_,",
    "apellido de soltera es_,",
    "the gate code is_,",
    "the code they texted me is_,",
    "my code is_,",
    "verification code is_,",
    "texted me the code_,",
    "the code in the text says_,",
    "I got a verification code_,",
    "el código de verificación_,",
    "482913_,",
    "el código de la puerta_,",
    "anydesk_,",
    "backup codes are_,",
    "1 Oak St apt_,",
    "PO Box_,",
    "1 po box_x st",
    "my house GPS: 51.5007°_,",
    "iban_,",
    "12345678_,",
    "VIN_,",
    "SID_,",
    "RFC_,",
    "ITIN_,",
    "tax id number is_,",
    "sort code_,",
    "BSB_,",
    "transit_,",
    "transit 12345 institution_,",
    "sort code 12-34-56 account_,",
  ];
  assertLabelGapsLinear(labels);
});

// Same sizes and limit as the labels above, for the same reason.
function assertGapGrowsInStep(name, make) {
  const smallText = make(4000);
  const bigText = make(16000);
  if (work) {
    // Counted: 4 times the gap may make at most WORK_GROWTH times the work.
    const detectOnly = (text) => globalThis.Clotr.detect(text);
    detectOnly(make(2000));
    const shown = work.overLimit(work.workRatio(detectOnly, smallText, bigText, [__filename]), work.WORK_GROWTH);
    assert.ok(!shown, `${name}: work grew too much for 4× the gap: ${shown}`);
    return;
  }
  const slow = grewEveryTime(
    () =>
      bestOfPair(
        () => globalThis.Clotr.detect(smallText),
        () => globalThis.Clotr.detect(bigText),
        4,
      ),
    (small, big) => grewMoreThan(small, big, 10),
  );
  assert.ok(!slow, `${name}: time grew too much for 4× the gap`);
}

test("untrusted label gaps grow in step with their length", () => {
  const sid = `AC${"A".repeat(32)}`;
  const cases = [
    ["borrowed password label", (n) => `password ist${" ".repeat(n)},`],
    ["international password verb", (n) => `wachtwoord is${" ".repeat(n)},`],
    ["international accented password verb", (n) => `senha \u00e9${" ".repeat(n)},`],
    ["international password colon", (n) => `senha:${" ".repeat(n)},`],
    ["bare international password", (n) => `senha${" ".repeat(n)},`],
    ["French or German password label", (n) => `passwort ist${" ".repeat(n)},`],
    ["French password abbreviation", (n) => `mdp:${" ".repeat(n)},`],
    ["login followed by a missing password phrase", (n) => `username ab${" ".repeat(n)},`],
    ["incomplete Twilio credential pair", (n) => `TWILIO_ACCOUNT_SID=${sid}${" ".repeat(n)},`],
  ];
  for (const [name, make] of cases) assertGapGrowsInStep(name, make);
});

// Both checks above must fail a gap that is only quadratic, not just a cubic one. This rule reads the spaces after
// its label with two optional pieces, the shape described above.
test("the label-gap checks catch a quadratic gap", () => {
  const gap = /(?:my password is|passwort ist)[ \t]*[ \n]*([^\s,]{4,})/gi;
  const planted = {
    id: "planted_gap",
    name: "Planted gap",
    severity: "medium",
    find: (text) => [...text.matchAll(gap)].map((m) => m[1]),
  };
  const { PATTERNS } = globalThis.Clotr;
  PATTERNS.push(planted);
  try {
    const missed = /time grew too much/;
    assert.throws(() => assertLabelGapsLinear(["my password is_,"]), missed);
    assert.throws(() => assertGapGrowsInStep("planted gap", (n) => `passwort ist${" ".repeat(n)},`), missed);
  } finally {
    PATTERNS.splice(PATTERNS.indexOf(planted), 1);
  }
});

test("your ID's fingerprint ignores case, like the format match does", () => {
  const { fingerprint } = globalThis.Clotr;
  assert.equal(fingerprint("s4lt", "my_id", "AB-123456"), fingerprint("s4lt", "my_id", "ab-123456"));
  assert.notEqual(fingerprint("s4lt", "my_id", "AB-123456"), fingerprint("s4lt", "my_id", "AB-123457"));
});

// This covers what people actually paste into AI chats. The fake tokens are generated here, in the real formats,
// so no secret-looking string ever gets committed.
test("leak corpus: common service tokens, auth headers and password labels are caught", () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const gen = (n, set = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789") =>
    Array.from({ length: n }, () => set[Math.floor(rnd() * set.length)]).join("");
  const alpha = (n) => gen(n, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz");
  const hex = (n) => gen(n, "0123456789abcdef");
  const digits = (n) => gen(n, "0123456789");
  const cases = [
    ["huggingface_token", `my Hugging Face token is hf_${alpha(34)}`],
    ["service_token", `//registry.npmjs.org/:_authToken=npm_${gen(36)}`],
    ["service_token", `twine upload -u __token__ -p pypi-AgEIcHlwaS5vcmc${gen(60)}`],
    ["gitlab_token", `GITLAB=glpat-${gen(20)}`],
    ["service_token", `sendgrid: SG.${gen(22)}.${gen(43)}`],
    ["service_token", `twilio api key SK${hex(32)}`],
    ["service_token", `mailgun key-${hex(32)}`],
    ["shopify_token", `shopify admin shpat_${hex(32)}`],
    ["digitalocean_token", `do token dop_v1_${hex(64)}`],
    ["service_token", `bot: ${digits(10)}:AA${gen(33)}`],
    ["service_token", `discord bot token M${gen(25)}.${gen(6)}.${gen(38)}`],
    ["service_token", `AccountName=acct;AccountKey=${gen(86)}==;EndpointSuffix=core.windows.net`],
    ["slack_token", `post to https://hooks.slack.com/services/T${digits(9)}/B${digits(11)}/${gen(24)}`],
    ["service_token", `https://discord.com/api/webhooks/${digits(19)}/${gen(68)}`],
    ["password", `curl -H "Authorization: Bearer ${gen(32)}" https://api.example.com/v1`],
    ["service_token", `curl -H "x-api-key: ${gen(40)}" https://api.example.com`],
    ["password", "login: jdoe / pass: Tr0ub4dor&3"],
  ];
  const missed = cases.filter(([id, text]) => !detect(text)[id]).map(([id, text]) => `${id} ← ${text.slice(0, 60)}`);
  assert.deepEqual(missed, []);
});

test("registry tokens stay service tokens when bare, in a sentence, or after Token:", () => {
  let seed = 20261022;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const gen = (n, set) => Array.from({ length: n }, () => set[Math.floor(rnd() * set.length)]).join("");
  const alphaNum = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const hex = "0123456789abcdef";
  const base64 = `${alphaNum}+/`;
  const tokens = [
    ["Open VSX", `ovsxat_${gen(43, alphaNum)}`],
    ["RubyGems", `rubygems_${gen(48, hex)}`],
    ["JetBrains Marketplace", `perm:${gen(20, base64)}.${gen(32, base64)}==`],
    // The first part is the account name in base64, so a short name like "jdoe" gives an 8-character part.
    ["JetBrains Marketplace short name", `perm:amRvZQ==.${gen(16, base64)}.${gen(30, alphaNum)}`],
  ];

  for (const [registry, token] of tokens) {
    for (const [shape, text] of [
      ["bare", token],
      ["sentence", `here is my ${registry} token ${token}`],
      ["Token line", `Token: ${token}`],
    ]) {
      const found = detect(text);
      assert.ok(found.service_token?.includes(token), `${registry} ${shape} was not a service token`);
      assert.equal(found.password, undefined, `${registry} ${shape} was also treated as a password`);
      const finding = globalThis.Clotr.detect(text).find((result) => result.id === "service_token");
      assert.equal(finding?.severity, "high", `${registry} ${shape} did not keep service-token severity`);
      const masked = globalThis.Clotr.mask(token);
      assert.ok(masked !== token && !masked.includes(token), `${registry} ${shape} was not masked`);
    }
  }
});

test("Groq, OpenRouter and Supabase keys are covered whole at their documented lengths", () => {
  const fixture = makeSecrets(20261019).find((item) => item.kind === "service_token");
  for (const name of ["groqBare", "openrouterBare", "supabaseBare"]) {
    const token = fixture.shapes.find((shape) => shape.name === name).value;
    expectOnly(token, "service_token", token);
    const findings = globalThis.Clotr.detect(token);
    for (const cover of [
      globalThis.Clotr.redact,
      (text, results) => globalThis.Clotr.generalize(text, results, "en-US"),
    ]) {
      assert.equal(residualRun(token, cover(token, findings)), "");
    }
  }

  const openrouter = fixture.shapes.find((shape) => shape.name === "openrouterBare").value;
  assert.equal(detect(openrouter).openai_key, undefined);

  const g = makeGen(20261020);
  const b64u = (n) => g.chars(`${g.ALNUM}-_`, n);
  const hex = (n) => g.chars("0123456789abcdef", n);
  const expectNoProviderKey = (text) => {
    const findings = detect(text);
    assert.equal(findings.service_token, undefined, text);
    assert.equal(findings.openai_key, undefined, text);
  };
  expectNoProviderKey(`gsk_${g.chars(g.ALNUM, 51)}`);
  expectNoProviderKey(`gsk_${g.chars(g.ALNUM, 53)}`);
  expectNoProviderKey(`${fixture.shapes.find((shape) => shape.name === "groqBare").value}A`);
  expectNoProviderKey(`${fixture.shapes.find((shape) => shape.name === "groqBare").value}_`);
  expectNoProviderKey(`sk-or-v1-${hex(63)}`);
  expectNoProviderKey(`sk-or-v1-${hex(65)}`);
  expectNoProviderKey(`${openrouter}a`);
  expectNoProviderKey(`${openrouter}G`);
  expectNoProviderKey(`sb_secret_${b64u(21)}_${b64u(8)}`);
  expectNoProviderKey(`sb_secret_${b64u(23)}_${b64u(8)}`);
  expectNoProviderKey(`sb_secret_${b64u(22)}_${b64u(7)}`);
  expectNoProviderKey(`sb_secret_${b64u(22)}_${b64u(9)}`);
  expectNoProviderKey(`${fixture.shapes.find((shape) => shape.name === "supabaseBare").value}A`);
  expectNoProviderKey(`${fixture.shapes.find((shape) => shape.name === "supabaseBare").value}_`);
});

test("not a phone: a dotted IP address", () => {
  assert.equal(detect("my home IP is 73.162.44.201, how do I port forward")["phone_number"], undefined);
  assert.equal(detect("ping 24.199.103.87 from the router")["phone_number"], undefined);
});

test("not a phone: a slice from the middle of a long list of numbers, like an RSA ciphertext", () => {
  // Two math lovers trading a textbook RSA message: "824 1992" and "615 2041" sat inside it as 7-digit locals.
  expectNone(PHONE_LIST_FALSE_ALARM);
  expectNone(
    `Public key (n, e) = (3233, 17), here's one back:\n\n${PHONE_LIST_FALSE_ALARM} 3086 1 1387 1992 3023 2041 1 3023 1075`,
  );
  expectNone("Sample readings: 12 48 555 0136 77 91 3 20");
  // A phone that starts or ends the list is still a phone, and so is one in a list cut by commas or new lines.
  expectOnly("415 555 0136 7 21 33 8 9", "phone_number", "415 555 0136");
  expectOnly("scores 7 21 33 8 9 555 0136", "phone_number", "555 0136");
  expectOnly("12, 48, 415 555 0136, 77, 91, 3, 20", "phone_number", "415 555 0136");
  expectOnly("12 48\n415 555 0136\n77 91 3 20", "phone_number", "415 555 0136");
});

test("not a phone: a ten-digit run inside a VIN-shaped code", () => {
  expectNothing("What could X8234567890A12345 be in this spreadsheet column?");
  expectNothing("The truck tracker app crashed at build f8234567890ba7d, what do I check first?");
});

test("not a secret: references to environment/config variables in code", () => {
  expectNone("In my Express app I read the key with api-key: process.env.OPENAI_KEY");
  expectNone('password: os.environ["DB_PASSWORD"]');
  expectNone("token = import.meta.env.VITE_TOKEN");
  expectNone("secret: config.stripeSecret");
});

// These are all public test vectors: BIP-39 sample mnemonics, the Ethereum docs sample key, the standard example
// IBAN, the canonical test SIN, and HMRC's example NI prefix.
test("leak corpus: crypto wallet secrets, international IDs, medical record numbers, your IP", () => {
  const cases = [
    ["crypto_secret", "my seed phrase is legal winner thank year wave sausage worth useful legal winner thank yellow"],
    [
      "crypto_secret",
      "recovery words:\n1. abandon 2. abandon 3. abandon 4. abandon 5. abandon 6. abandon\n7. abandon 8. abandon 9. abandon 10. abandon 11. abandon 12. about",
    ],
    ["crypto_secret", "private key 0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"],
    ["bank_account", "wire it to IBAN DE89 3704 0044 0532 0130 00 please"],
    ["bank_account", "my iban is GB82WEST12345698765432"],
    ["national_id", "my national insurance number is AB 12 34 56 C"],
    ["national_id", "my SIN is 046 454 286"],
    ["medical_record", "patient MRN 00123456, admitted Tuesday"],
    ["public_ip", "my home IP is 73.162.44.201 how do I port forward"],
  ];
  const missed = cases.filter(([id, text]) => !detect(text)[id]).map(([id, text]) => `${id} ← ${text.slice(0, 60)}`);
  assert.deepEqual(missed, []);
});

test("not personal: ordinary prose, hashes, invalid IBANs, 9-digit numbers without a label", () => {
  expectNone("I want to abandon the project because the team can't agree on the design or the budget for next year.");
  expectNone("commit 4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318 broke the build");
  expectNone("the invoice id DE89 3704 0044 0532 0130 01 is wrong"); // bad checksum
  expectNone("order 046454286 shipped");
  expectNone("the server at 8.8.8.8 answers DNS");
});

// Ordinary developer text that shares a shape with something Clotr looks for, but isn't one: a git SHA isn't a
// crypto key (no "private/wallet/secret key" label), a UUID isn't a card or phone number, a hex colour and a
// docker image:tag aren't an account number, and a package@version isn't either.
test("not a leak: a git SHA, a UUID, a hex colour, a docker image tag, and a package version", () => {
  expectNone("git commit 9fceb02d0ae598e95dc970b74767f19372d61af8");
  expectNone("const id = '550e8400-e29b-41d4-a716-446655440000'");
  expectNone("docker run -p 8080:80 nginx:1.25");
  expectNone("border: 1px solid #ccc; color: #1F2A2E;");
  expectNone("npm install react@18.3.1 lodash@4.17.21");
});

// Any "<word> key" vouched for a hex value, so a CI log's "Cache saved with key: …", a cache_key in code and a
// database's sort or primary key warned as a service token. A key named for what it unlocks still does.
test("a hex key named for what it looks up stays quiet, one named for what it unlocks still warns", () => {
  const hex = "5d41402abc4b2a76b9719d911017c592";
  expectOnly(`Primary key: ${hex}`, "service_token", hex);
  expectOnly("Primary key: RjN3QnZ5TUt2VjJ4cEw0" + "c1Y4Z0pOQkY3dHd1R2x5", "service_token");
  const azureKey = Buffer.from(Array.from({ length: 64 }, (_, i) => i)).toString("base64");
  assert.equal(azureKey.length, 88);
  expectOnly(`Primary key: ${azureKey}`, "service_token", azureKey);
  expectNone("database primary key: id");
  expectNone("The column is named primary key.");
  expectNone("Postgres says duplicate primary key: eccbc87e4b5ce2fe28308fd9f2a7baf3 when I insert the second row.");
  for (const label of [
    "cache key:",
    "Cache saved with key:",
    "Cache restored from key:",
    "sort key:",
    "partition key:",
  ]) {
    expectNone(`${label} ${hex}`);
  }
  for (const text of [
    `idempotency-key: ${hex}`,
    `CACHE_KEY=${hex}`,
    `REDIS_CACHE_KEY=${hex}`,
    `cache_key: str = "${hex}"`,
    `localStorage.setItem("cache_key", "${hex}")`,
    `<add key="app.cache.key" value="${hex}" />`,
  ]) {
    expectNone(text);
  }
  for (const text of [
    `license key: ${hex}`,
    `encryption key: ${hex}`,
    `signing key: ${hex}`,
    `DD_API_KEY=${hex}`,
    `CACHE_API_KEY=${hex}`,
    `deepseek key: sk-${hex}`,
    `localStorage.setItem("auth_key", "${hex}")`,
  ]) {
    assert.ok(globalThis.Clotr.detect(text).length, text);
  }
});

// Text copied from web pages, documents and chat apps can carry invisible or look-alike characters. They must
// never hide a leak, and Hide it must remove what's really there.
test("invisible and look-alike characters don't hide a leak (and matches are the original text)", () => {
  const K = "AKIA4HPQ7XZ2R6TWLJ3N";
  const cases = [
    ["aws_access_key", "key AKIA4HPQ​7XZ2R6TWLJ3N"], // zero-width space
    ["aws_access_key", "key AKIA‍4HPQ7XZ2R6TWLJ3N"], // zero-width joiner
    ["aws_access_key", "key AKIA4HP­Q7XZ2R6TWLJ3N"], // soft hyphen
    ["aws_access_key", "key ⁦" + K + "⁩"], // bidi isolates
    ["phone_number", "call 555 555 0123"], // no-break space (web pages, Word)
    ["phone_number", "call 555 555 0123"], // narrow no-break space
    ["phone_number", "call 555—555—0123"], // em dash
    ["phone_number", "call ５５５-５５５-０１２３"], // full-width
    ["phone_number", "call ٥٥٥-٥٥٥-٠١٢٣"], // Arabic-Indic digits
    ["us_ssn", "ssn １２３-４５-６７８９"],
    ["us_ssn", "ssn 123 - 45 - 6789"], // thin spaces
    ["email", "mail jane.doe＠gmail.com"], // full-width @
    ["email", "mail jane.do​e@gmail.com"],
    ["credit_card", "card 4111​1111​1111​1111"],
  ];
  const missed = [];
  for (const [id, text] of cases) {
    const found = detect(text)[id];
    // Each match has to be a real piece of the original text, so Hide it can actually remove it.
    if (!found || !found.every((m) => text.includes(m))) {
      missed.push(`${id} ← ${JSON.stringify(text)} → ${JSON.stringify(found)}`);
    }
  }
  assert.deepEqual(missed, []);
  // The zero-width space is part of what gets hidden, not left behind.
  assert.deepEqual(detect("key AKIA4HPQ​7XZ2R6TWLJ3N")["aws_access_key"], ["AKIA4HPQ​7XZ2R6TWLJ3N"]);
});

// A phone keyboard curls every quote and apostrophe as you type, like "driver’s" or “…”. A curly one has to
// read like a straight one, so a label still counts and a quote around a detail isn't mistaken for part of it.
test("a phone keyboard's curly quotes and apostrophes read like straight ones", () => {
  const cases = [
    ["drivers_license", "driver’s license L3776868 (ohio)", "L3776868"],
    ["drivers_license", "Driver‘s license E3587362 (Ohio)", "E3587362"],
    ["drivers_license", "driverʼs license C7261816", "C7261816"], // the modifier apostrophe some keyboards type
    [
      "connection_string",
      "DATABASE_URL=“postgres://admin:Sup3rS3cret99@db.internal:5432/app”",
      "postgres://admin:Sup3rS3cret99@db.internal:5432/app",
    ],
  ];
  const wrong = [];
  for (const [id, text, value] of cases) {
    const found = detect(text)[id];
    if (!found || found.length !== 1 || found[0] !== value) wrong.push(`${id} ← ${text} → ${JSON.stringify(found)}`);
  }
  assert.deepEqual(wrong, []);
  expectNone("It’s “fine”, isn’t it? I’ll text you at five.");
});

// Two spaces typed on a phone become ". ", so a label can end up holding a dot it never had. The messages below
// are made up, typed on a phone or shaped like they were; every value in them is made up too. Each case is
// [kind, message, the detail it must find as that kind].
function phoneDotMisses(cases) {
  const missed = [];
  for (const [id, text, value] of cases) {
    const found = detect(text)[id];
    if (!found || found.length !== 1 || found[0] !== value) missed.push(`${id} ← ${text} → ${JSON.stringify(found)}`);
  }
  return missed;
}

test("a phone keyboard's dot between a label's words", () => {
  const cases = [
    ["drivers_license", "driver’s. license L8426037 (ohio)", "L8426037"],
    ["date_of_birth", "My date. Of birth is 07/28/1972.", "07/28/1972"],
    ["date_of_birth", "my date of. birth is 03/09/1977.", "03/09/1977"],
    ["student_id", "write to my professor that my student. id is 5239946 and i missed the quiz.", "5239946"],
    [
      "otp_secret",
      "La clave de configuración. Del autenticador es SLCFIHH4ACOZF23I, ¿dónde la pongo?",
      "SLCFIHH4ACOZF23I",
    ],
    [
      "otp_secret",
      "La clave de. Configuración del autenticador es UR5JXGXXQ5NIEQCF — ¿dónde la pongo?",
      "UR5JXGXXQ5NIEQCF",
    ],
  ];
  assert.deepEqual(phoneDotMisses(cases), []);
});

test("a phone keyboard's dot right after a label", () => {
  const cases = [
    ["passport", "Passport number. G54295338 expires next year", "G54295338"],
    ["drivers_license", "driver's license. W7095785 (ohio)", "W7095785"],
    ["date_of_birth", "my date of birth. is 10/07/1980.", "10/07/1980"],
    ["license_plate", "my licence plate. is HB40 ZVX — can you help me appeal the parking fine?", "HB40 ZVX"],
    ["gamer_tag", "mi usuario de roblox. es crimson.82 y alguien me pide la contraseña", "crimson.82"],
    ["us_ssn", "my ssn. 219099999", "219099999"],
  ];
  assert.deepEqual(phoneDotMisses(cases), []);
});

test("a phone keyboard's dot after the word that joins a label to its detail", () => {
  const cases = [
    ["student_id", "Mi matrícula es. A00644770 y no me deja entrar al portal", "A00644770"],
    ["student_id", "Mi número de estudiante es. 90380033, ¿me ayudas con la beca?", "90380033"],
    ["license_plate", "La matrícula es. 0846 DGL — ¿cuándo me toca pasar la ITV?", "0846 DGL"],
    ["license_plate", "The other driver's license plate was. 8ZFR723 — what do I tell the insurance?", "8ZFR723"],
    ["password", "The AnyDesk code is. 991 250 691 — the man from the bank is waiting", "991 250 691"],
    // No sentence ends on "is": the capital after this dot is the keyboard's, and the word is the detail.
    ["password", "my password is. Sunshine", "Sunshine"],
    ["gamer_tag", "My Roblox username is. Crimsonfox", "Crimsonfox"],
  ];
  assert.deepEqual(phoneDotMisses(cases), []);
});

test("a phone keyboard's dot before a label", () => {
  const cases = [
    ["public_ip", "my. ip is 24.2.87.168 — is my router hacked?", "24.2.87.168"],
    ["password", "Me pidieron. El código 768670 por teléfono, ¿se lo doy?", "768670"],
  ];
  assert.deepEqual(phoneDotMisses(cases), []);
});

test("a label abbreviated with dots: S.S.N., D.O.B., lic., D.L., fecha de nac.", () => {
  const cases = [
    ["us_ssn", "S.S.N. 219099999", "219099999"],
    ["us_ssn", "my S.S.N. is 219099999", "219099999"],
    ["date_of_birth", "D.O.B. 03/09/1977", "03/09/1977"],
    ["drivers_license", "driver's lic. D4826193", "D4826193"],
    ["drivers_license", "Driving lic. no. D4826193", "D4826193"],
    ["drivers_license", "D.L. D4826193", "D4826193"],
    ["date_of_birth", "fecha de nac. 03/09/1977", "03/09/1977"],
    ["drivers_license", "lic. de conducir 48261937", "48261937"],
  ];
  assert.deepEqual(phoneDotMisses(cases), []);
});

// The same dot still ends sentences. When a label sits at the end of one and a number or capitalised word starts
// the next, that next word isn't a detail: it isn't a password, and nothing gets read across the dot.
test("a sentence that ends on a label stays quiet", () => {
  for (const text of [
    "I lost my ID. 2 days later it turned up in the laundry.",
    "I renewed my passport. 6 weeks later it finally came.",
    "I changed my password. Thanks for the tip!",
    "Forgot my password. Again.",
    "Update your password. Then log in.",
    "Please enter the passcode. Thanks.",
    "Cambié mi contraseña. Gracias por el consejo.",
    "Perdí mi cédula. 2 días después apareció.",
    "We counted to twelve. Oak Street was next on the parade route.",
    "I changed my password. Thanks for the tip about the password. Manager!",
    // After "es" the capital is the keyboard's: "demasiado" is an everyday word, not a handle.
    "Mi nick en Minecraft es. Demasiado largo para el servidor.",
    // A question inside a sentence can end on "is": there the dot is a sentence's end.
    "I forgot what my password is. Thanks for helping me reset it.",
    "i don't know what my roblox username is. lol",
    "that's what my password was. honestly",
    "Olvidé mi contraseña. ¿Algún consejo?",
    "olvidé mi contraseña. carmesí es mi color favorito.",
  ]) {
    expectNone(text);
  }
});

test("reading a phone keyboard's dots as spaces grows linearly on hostile text", () => {
  let runs = 0; // each run gets its own text, so no kept answer hides the work
  assertLinear(
    (text) => globalThis.Clotr.detect(text + " ".repeat(++runs % 7)),
    (u, n) => u.repeat(n),
    ["a. b ", "a. B ", "is. A ", "what is. A ", "my ssn. 1 ", "contraseña. ¿a ", "7 Oak Dr. "],
    1000,
  );
});

// A word right after "contraseña" or "password" only counts as one when it looks like one: a digit, a symbol, or
// mixed case. An accented letter is a letter, not a symbol, and "¿" or "¡" opens a Spanish question, not a password.
test("an accented word or a Spanish question after a password word isn't a password", () => {
  for (const text of [
    "olvidé mi contraseña también",
    "cambié la contraseña después de eso",
    "olvidé mi contraseña ¿algún consejo?",
    "Cambié la contraseña ¡por fin!",
  ]) {
    expectNone(text);
  }
  expectOnly("mi contraseña Café2024", "password", "Café2024");
  expectOnly("contraseña: Ñandú!", "password", "Ñandú!");
  expectOnly("mi contraseña es corazón", "password", "corazón");
  expectOnly("my password niñoBonito", "password", "niñoBonito");
});

// A detail must never span a sentence end: a full stop before a capital, a "?", a "!", or a line break. The shapes
// below used to warn, built by joining tens of thousands of everyday sentence ends to everyday sentence starts and
// checking them all the same way. Every value here is made up.
test("a full stop between a number and a street word isn't an address", () => {
  for (const text of [
    "I'll be there in 5 minutes. Drive safe!",
    "We bought 2 tickets. Elm Street Theater was packed.",
    "Order 555 never arrived. Main Street was closed for the parade.",
    "We drove 300 miles. Highway traffic was awful.",
    "We met at twelve thirty. Elm Street was busy.",
    "I'll be there in 5 min. Drive safe.",
    "See you at 5 p.m. Drive safe!",
    "We land at 6 a.m. Main Street will still be closed.",
    // No capitals: the dot after "minutes" ends the sentence just the same.
    "i'll be there in 5 minutes. drive safe",
    "we bought 2 tickets. elm street theater was packed",
  ]) {
    expectNone(text);
  }
  // A house number in words stops at a line break: "twenty" is the line above's.
  assert.deepEqual(detect("It's twenty to twenty\nTwelve Oak Street was where I grew up").street_address, [
    "Twelve Oak Street",
  ]);
  // The street after the sentence end is still found, on its own.
  expectOnly("I waited 5 minutes. 42 Oak Street was the place.", "street_address", "42 Oak Street");
});

test("a full stop inside an address, after an abbreviation or an initial, is still part of it", () => {
  expectOnly("I live at 123 Main St. Apt 4", "street_address", "123 Main St. Apt 4");
  expectOnly("Send it to 4500 St. Louis Ave, please", "street_address", "4500 St. Louis Ave");
  expectOnly("4500 N. Oak Ridge Road Apt 4B", "street_address", "4500 N. Oak Ridge Road Apt 4B");
  expectOnly("We're at 100 Mt. Vernon Ave now", "street_address", "100 Mt. Vernon Ave");
  expectOnly("Ship it to 418 Maple Dr. Springfield, IL 62704", "street_address", "418 Maple Dr. Springfield, IL 62704");
  expectOnly("Vivo en Calle Mayor No. 5", "street_address", "Calle Mayor No. 5");
  // An envelope's lines: the city, state and ZIP on the next line belong to the address above.
  expectOnly("123 Main St\nSpringfield, IL 62704", "street_address", "123 Main St\nSpringfield, IL 62704");
  // "Dr." before a name is a doctor, and a time's "a.m." ends no detail early.
  expectNone("I have an appointment at 3 with Dr. Okafor.");
  expectOnly("Meet me at 10 a.m. Call 555-555-0123 if you're late", "phone_number", "555-555-0123");
});

test("numbers on both sides of a sentence end aren't one phone number", () => {
  for (const text of [
    "It happened back in 2019. Nine one one is for emergencies.",
    "It's 2024. Five five five is a fake prefix.",
    "It's twenty twenty four. Eight five five is toll free.",
    "Text 555. Oh one two three is the end of it.",
    "See you at nine thirty. Oh one two three is the end of it.",
    // Two spaces a phone keyboard made a dot, inside "twenty to twenty five".
    "Bake at three fifty for twenty to twenty. Five minutes",
  ]) {
    expectNone(text);
  }
  // The number after the sentence end is found on its own (the year before it hid it).
  expectOnly(
    "It's 2024. Five five five five five five zero one two three is my cell",
    "phone_number",
    "Five five five five five five zero one two three",
  );
});

test("a phone number split up deliberately still counts", () => {
  expectOnly("Call 555. 555. 0123", "phone_number", "555. 555. 0123");
  expectOnly("call five five five. five five five. zero one two three", "phone_number");
  // A phone keyboard's capital after each dot: three, three and four digits make the whole number.
  expectOnly(
    "My number is five five five. Five five five. Zero one two three",
    "phone_number",
    "five five five. Five five five. Zero one two three",
  );
  expectOnly("Five five five five five five. Zero one two three", "phone_number");
  expectOnly("My SSN is two one nine. Zero nine. Nine nine nine nine", "us_ssn");
});

test("a password word ending a line doesn't make the next line's first word a password", () => {
  for (const text of [
    "I forgot my password\nDrive safe!",
    "Update the password\nThanks!",
    "I forgot my password\nSarah said hi.",
    "Olvidé mi contraseña\nGracias.",
  ]) {
    expectNone(text);
  }
  expectOnly("I forgot my password\nSummer2024 didn't work either", "password", "Summer2024");
  expectOnly("Password:\nHunter2!", "password", "Hunter2!");
});

test("a phone keyboard's dot after “the” doesn't start a sentence for a gamer tag's label", () => {
  expectNone("The. Xbox name is Microsoft's");
  expectNone("The. Xbox name is Crimsonfox");
  expectOnly("my. Xbox name is Crimsonfox", "gamer_tag", "Crimsonfox");
});

test("reading sentence ends grows linearly on hostile text", () => {
  let runs = 0; // each run gets its own text, so no kept answer hides the work
  assertLinear(
    (text) => globalThis.Clotr.detect(text + " ".repeat(++runs % 7)),
    (u, n) => u.repeat(n),
    ["5 ab. Dr ", "9 a. b. Oak St ", "2019. Nine ", "one. Two. ", "pw\nDrive ", "The. Xbox name is "],
    500,
  );
});

test("fingerprints ignore invisible characters and look-alike digits", () => {
  const { fingerprint } = globalThis.Clotr;
  assert.equal(fingerprint("s", "phone_number", "555 555 0123"), fingerprint("s", "phone_number", "555 555 0123"));
  assert.equal(fingerprint("s", "email", "jane.do​e@gmail.com"), fingerprint("s", "email", "jane.doe@gmail.com"));
});

// PDF parsing runs on attacker-controlled files, so finding the streams must stay linear. A regex version of this
// once took 24 seconds on 900 KB of unclosed "<<" dictionaries.
test("PDF streams: found in a real-shaped file, and hostile files grow linearly", () => {
  const { findPdfStreams } = globalThis.Clotr;
  const NL = String.fromCharCode(10);
  const pdf = [
    "%PDF-1.4",
    "1 0 obj << /Length 12 /Filter /FlateDecode /DecodeParms << /Predictor 1 >> >>",
    "stream",
    "xxxxxxxxxxxx",
    "endstream endobj",
    "2 0 obj <</Length 5>>stream",
    "abcde",
    "endstream",
  ].join(NL);
  const found = findPdfStreams(pdf);
  assert.equal(found.length, 2);
  assert.match(found[0].dict, /\/FlateDecode/);
  assert.equal(pdf.slice(found[1].start, found[1].start + 5), "abcde");
  assertLinear(
    findPdfStreams,
    (u, n) => "%PDF " + u.repeat(n) + ">> endobj stream" + NL,
    ["<< /A <x ", "<< /A (x) ", "stream ", ">> stream" + NL],
    2500,
  );
});

test("PDF page text: literal strings, TJ arrays and ToUnicode-mapped fonts; hostile streams grow linearly", () => {
  const { pdfPageText } = globalThis.Clotr;
  const cmap =
    "begincmap 2 beginbfchar <0001> <0039> <0002> <0033> endbfchar 1 beginbfrange <0010> <0019> <0030> endbfrange endcmap";
  const page = "BT /F1 12 Tf (call me at ) Tj [(555)-120(-555-)] TJ <001000110012> Tj ET BT <00010002> Tj ET";
  const text = pdfPageText([cmap, page]);
  assert.match(text, /call me at 555-555-012/);
  assert.match(text, /55/);
  // A range can also list each code's text in an array.
  const arrayRange = "begincmap 1 beginbfrange <0020> <0022> [<0041> <0042> <0043>] endbfrange endcmap";
  assert.match(pdfPageText([arrayRange, "BT <002000210022> Tj ET"]), /ABC/);
  assertLinear(
    (x) => pdfPageText([x]),
    (u, n) => "BT " + u.repeat(n) + " Tj",
    ["(", "<0", "beginbfchar ", "[(", "(a\\"],
  );
  // ToUnicode maps are only read from streams with "begincmap", so these hostile ranges sit inside one. A regex
  // version rescanned 20,000 characters for every range whose "[" never closed.
  assertLinear(
    (x) => pdfPageText([x]),
    (u, n) => "begincmap beginbfrange " + u.repeat(n) + " endbfrange endcmap",
    ["<0><0>[", "<0> <0> [<0041> ", "<0><0>[<0041>] "],
  );
  // A single range is already capped at 5,001 codes, and a block with four times as many ranges should take only
  // about four times as long to read.
  const ranges = (n) => "begincmap beginbfrange " + "<0000><ffff><0000> ".repeat(n) + "endbfrange endcmap";
  const [small, big] = bestOfPair(
    () => pdfPageText([ranges(250)]),
    () => pdfPageText([ranges(1000)]),
    4,
    3,
  );
  assert.ok(!grewMoreThan(small, big, 16), "reading ranges grew too fast");
});

// Office documents are attacker-controlled too, so stripping their tags must stay linear. The first tag stripper,
// /<[^>]*>/g, took 54 seconds on 600 KB of "<a <a <a…".
test("Office XML to text: paragraphs and entities read; hostile XML grows linearly", () => {
  const { xmlToText } = globalThis.Clotr;
  assert.equal(
    xmlToText(
      "<w:p><w:r><w:t>call 555-555-0123</w:t></w:r></w:p><w:p><w:t>Tom &amp; Ann &#64; home</w:t></w:p>",
    ).trim(),
    "call 555-555-0123\nTom & Ann @ home",
  );
  assertLinear(xmlToText, (u, n) => u.repeat(n), ["<a ", "&aaaa", "</w:", "<w:p"]);
});

// This stress-tests thousands of random messages built from the pieces detectors look for: digits, number words,
// separators, @ and dots, key prefixes, and invisible and full-width characters. It's seeded, so a failure
// reproduces. None of them may throw, and none may be slow.
test("fuzz: 3,000 random messages never break detection and the longest grows linearly", () => {
  let seed = 20260925;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const Z = String.fromCharCode(0x200b),
    NBSP = String.fromCharCode(0xa0),
    FW5 = String.fromCharCode(0xff15);
  const parts = [
    "0",
    "1",
    "5",
    "9",
    "12",
    "555",
    "614",
    "0147",
    "-",
    ".",
    " ",
    "  ",
    "(",
    ")",
    "+1",
    "@",
    "gmail",
    ".com",
    "five",
    "nine",
    "oh",
    "zero",
    "hundred",
    "my",
    "phone",
    "number",
    "is",
    "password",
    ":",
    "=",
    "AKIA",
    "sk-",
    "ghp_",
    "xoxb-",
    "Bearer ",
    "\n",
    "\t",
    Z,
    NBSP,
    FW5,
    "Street",
    "Ave",
    "apt",
    "#",
    "ssn",
    "dob",
    "IBAN",
    "DE89",
    "/",
    "\\",
    "é",
    "ü",
    "🙂",
  ];
  let longestText = "";
  for (let i = 0; i < 3000; i++) {
    const len = 1 + Math.floor(rand() * (i % 50 === 0 ? 2000 : 60));
    let text = "";
    for (let j = 0; j < len; j++) text += pick(parts);
    assert.doesNotThrow(() => globalThis.Clotr.detect(text), `case ${i}: ${JSON.stringify(text.slice(0, 80))}`);
    if (text.length > longestText.length) longestText = text;
  }
  const small = longestText.slice(0, Math.max(1, Math.floor(longestText.length / 4)));
  const [a, b] = bestOfPair(
    () => globalThis.Clotr.detect(small),
    () => globalThis.Clotr.detect(longestText),
    4,
  );
  assert.ok(!grewMoreThan(a, b, 16), "detection grew too fast on the longest generated message");
});

test("Spanish: phone numbers spelled out in Spanish, mixed with digits", () => {
  expectOnly("mi número es cinco cinco cinco cinco cinco cinco cero uno cuatro siete", "phone_number");
  expectOnly("llámame al 6 uno dos tres cuatro cinco seis siete ocho", "phone_number");
  expectNothing("tengo dos o tres preguntas");
  expectNothing("todos los días a las siete");
  expectOnly("mi móvil es 612 345 678", "phone_number", "612 345 678");
  expectOnly("mi fijo es 93 412 34 56", "phone_number", "93 412 34 56"); // a landline
  expectOnly("my SSN is 219-09-9999", "us_ssn"); // 9 digits without a phone word stay an SSN
});

test("Spanish: numbers said in pairs and hundreds, as people read out phone numbers", () => {
  expectOnly("mi móvil es seis cero cero, doce, treinta y cuatro, cincuenta y seis", "phone_number");
  expectOnly(
    "llámame al quinientos cincuenta y cinco, quinientos cincuenta y cinco, doce, treinta y cuatro",
    "phone_number",
  );
  expectOnly(
    "mi celular es cincuenta y cinco, doce, treinta y cuatro, cincuenta y seis, setenta y ocho",
    "phone_number",
  );
  expectOnly("mi teléfono: seis veintidós, dieciséis, cuarenta, noventa y nueve", "phone_number");
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("seis cero cero, doce, treinta y cuatro, cincuenta y seis"), fp("600 12 34 56"));
  // Ages, prices and counts stay quiet
  expectNothing("tengo treinta y cinco años y ahorré dos mil euros");
  expectNothing("cuesta quinientos euros y éramos veinte personas");
  expectNothing("nací en mil novecientos ochenta y dos");
});

// "once" means eleven in Spanish but is an everyday English word, so it only counts as a digit among other Spanish
// number words in a phone number.
test("Spanish: phone numbers read in pairs that include 'once'", () => {
  for (const phone of [
    "seis tres cinco, sesenta y cuatro, once, veintiuno",
    "seis nueve tres, once, once, treinta y cinco",
    "seis cuatro nueve, once, cincuenta y cuatro, setenta",
    "seis tres cinco, sesenta y cuatro, veintiuno, once",
  ]) {
    expectOnly(`mi número es ${phone}, llámame luego`, "phone_number", phone);
  }
  const fp = (m) => globalThis.Clotr.fingerprint("s", "phone_number", m);
  assert.equal(fp("seis tres cinco, sesenta y cuatro, once, veintiuno"), fp("635 64 11 21"));
  // English "once" stays a word, even right after a number
  expectNothing("once upon a time there were three bears");
  expectNothing("I'll call you once I'm home");
  expectNothing("call me once you're home");
  expectNothing("I once had 3 cats");
  expectOnly(
    "call me at five five five five five five five six three six once you're home",
    "phone_number",
    "five five five five five five five six three six",
  );
  // Spanish "once" in dates, times and counts stays quiet
  expectNothing("la reunión es el once de marzo a las once");
  expectNothing("tengo once gatos, doce perros y trece gallinas");
  expectNothing("diez, once, doce, trece, catorce");
  expectNothing("seis siete ocho nueve diez once doce");
  expectNothing("nos casamos en dos mil once");
});

// Counting aloud can read like a phone number, "one … ten", or an SSN, "one … nine", but number words that go up
// or down by one are just a count. A phone word or an SSN label right before them still says what they are, the
// same as it does for the equivalent digits.
test("counting aloud, up or down, in English or Spanish, isn't a phone number or an SSN", () => {
  const EN =
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
      " ",
    );
  const ES = "cero uno dos tres cuatro cinco seis siete ocho nueve diez".split(" ");
  expectNothing("one two three four five six seven eight nine ten");
  expectNothing("one, two, three, four, five, six, seven, eight, nine, ten");
  expectNothing("uno dos tres cuatro cinco seis siete ocho nueve diez");
  expectNothing("uno, dos, tres, cuatro, cinco, seis, siete, ocho, nueve, diez");
  expectNothing("one two three four five six seven eight nine");
  expectNothing("uno dos tres cuatro cinco seis siete ocho nueve");
  expectNothing("ten, nine, eight, seven, six, five, four, three, two, one");
  expectNothing("eight seven six five four three two one zero");
  expectNothing("ocho siete seis cinco cuatro tres dos uno cero");
  expectNothing("seven six five four three two one, liftoff!");
  expectNothing("my kid can count to ten now: one two three four five six seven eight nine ten!");
  expectNothing("count with me: twenty one, twenty two, twenty three, twenty four, twenty five");
  // Every count of three words or more, from anywhere, up or down, with spaces or commas
  for (const words of [EN, ES]) {
    for (let from = 0; from < words.length; from++) {
      for (let to = from + 2; to < words.length; to++) {
        const up = words.slice(from, to + 1);
        for (const run of [up, [...up].reverse()]) {
          for (const sep of [" ", ", "]) expectNothing(`let's count: ${run.join(sep)}`);
        }
      }
    }
  }
  // Real spelled-out numbers still warn, even with a stretch that counts
  expectOnly(
    "call me at nine one two three four five six seven eight nine",
    "phone_number",
    "nine one two three four five six seven eight nine",
  );
  expectOnly(
    "my number is two one two three four five six seven eight nine",
    "phone_number",
    "two one two three four five six seven eight nine",
  );
  expectOnly(
    "mi móvil es seis uno dos tres cuatro cinco seis siete ocho",
    "phone_number",
    "seis uno dos tres cuatro cinco seis siete ocho",
  );
  expectOnly("my ssn is two one nine zero nine nine nine nine nine", "us_ssn");
  expectOnly("my ssn is one two three four five six seven nine eight", "us_ssn");
  // Spelled-out digits that could read as either a phone number or an SSN still warn, same as the digits would.
  expectOnly("my ssn is one two three four five six seven eight nine", "us_ssn");
  expectOnly("ssn: 123-45-6789", "us_ssn");
  expectOnly("call me at one two three four five six seven eight nine ten", "phone_number");
  // Digits are read as before
  expectOnly("2345678910", "phone_number");
  expectOnly("call me at 234-567-8910", "phone_number");
  expectNothing("1234567890");
});

test("security-question answers are secrets", () => {
  expectOnly("my mother's maiden name is Smith", "password", "Smith");
  expectOnly("the answer to my security question is Rover", "password", "Rover");
  expectOnly("my first pet's name was Biscuit", "password", "Biscuit");
  expectOnly("el apellido de soltera de mi madre es García", "password", "García");
  expectNothing("what is a maiden name?");
  expectNothing("The security question was easy, what should my answer be?");
  expectOnly("my security answer is Rover", "password", "Rover");
  expectNothing("my first pet's name was a secret to everyone");
});

test("Spanish: passwords said the way people write them", () => {
  expectOnly("mi contraseña es Gato2024!", "password", "Gato2024!"); // the "!" is kept, as in English
  expectOnly("la contraseña del wifi es sol-y-luna", "password", "sol-y-luna");
  expectOnly("clave: Xk9#mP2q", "password", "Xk9#mP2q");
  expectNothing("olvidé la contraseña de mi correo");
  expectNothing("mi contraseña es incorrecta");
  expectOnly("el pin de mi tarjeta es 4821", "password", "4821");
  expectOnly("la clave de mi correo es Luna2020", "password", "Luna2020");
});

test("Spanish and Mexican ID numbers (checksum-validated)", () => {
  expectOnly("mi DNI es 12345678Z", "national_id", "12345678Z");
  expectOnly("NIE X1234567L por favor", "national_id", "X1234567L");
  expectOnly("CURP: GODE561231HDFRRN00", "national_id", "GODE561231HDFRRN00");
  expectOnly("TEST010-101HNEGGD77", "national_id", "TEST010-101HNEGGD77");
  expectOnly("MOCK zero one zero one zero one MNEFGG six four", "national_id");
  expectOnly("MOCK zoro won zoro won zoro won HNEDGF zoro nien", "national_id");
  expectNothing("GODE561231HDFRRN04"); // wrong check digit
  expectNothing("TEST010-101HNEGGD76"); // wrong check digit
  expectNothing("MOCK zero one zero one zero one MNEFGG six five"); // wrong check digit
  expectNothing("MOCK zoro won zoro won zoro won HNEDGF zoro eight"); // wrong check digit
  expectNothing("12345678A"); // wrong DNI letter
  expectNothing("12345678Z:\\");
  expectNothing("X1234567L:/folder");
  expectOnly("DNI: 12345678Z", "national_id", "12345678Z");
  expectOnly("12345678-Z", "national_id", "12345678-Z");
  expectOnly("12345678 Z", "national_id", "12345678 Z");
  expectOnly("875-362-04K", "national_id", "875-362-04K");
  expectOnly("Z873-651-6V", "national_id", "Z873-651-6V");
  expectOnly("six six three six zero six zero seven H", "national_id", "six six three six zero six zero seven H");
  expectOnly("X seven eight nine two four zero one C", "national_id", "X seven eight nine two four zero one C");
  expectNothing("referencia 87654321B del pedido"); // wrong letter too
  // Mexico's RFC and Spain's social security number: only after their label
  expectOnly("mi RFC es PEPJ800101AB3", "national_id", "PEPJ800101AB3");
  expectOnly("RFC: GOD8012315Q7", "national_id", "GOD8012315Q7"); // a company's (3 letters)
  expectOnly("mi número de la seguridad social es 28 1234567840", "national_id", "28 1234567840");
  expectOnly("NSS: 281234567840", "national_id", "281234567840");
  expectNothing("see RFC 7231 and RFC 9110 section 15");
  expectNothing("mi RFC es PEPJ801301AB3"); // no month 13
  expectNothing("la seguridad social es importante para 2026");
  assert.equal(globalThis.Clotr.PATTERNS.find((p) => p.id === "national_id").name, "National ID Number");
});

test("Spanish street addresses", () => {
  expectOnly("vivo en Calle Mayor 5, Madrid", "street_address");
  expectOnly("la oficina está en Avenida Paseo de la Reforma 222", "street_address");
  expectOnly("envíalo a C/ Alcalá, 45", "street_address");
  expectOnly("vivo en la calle Mayor número 5, tercero B", "street_address");
  assert.equal(globalThis.Clotr.addressCore("Calle Mayor número 5"), globalThis.Clotr.addressCore("calle mayor 5"));
  expectNothing("la calle está mojada");
  expectNothing("vivo cerca de una avenida con mucho tráfico");
  // Typed all in lowercase, right after an address phrase
  expectOnly("vivo en calle mayor 5, madrid", "street_address");
  expectOnly("mi dirección es avenida de la constitución 12", "street_address");
  expectOnly("mándalo a c/ alcalá 45", "street_address");
  expectNothing("la calle 5 está cortada");
  expectNothing("paseo por la avenida 3 veces al día");
  expectNothing("en la plaza mayor 3 niños jugaban");
  expectNothing("vivo en la calle de al lado hace 5 años");
});

// These are ways people in Spanish-speaking countries write who they are. Each one
// counts only right after its own label, as the kind it already has. Every number here is made up.
test("leak corpus: Mexico's NSS, Argentina's and Peru's DNI, Colombia's cédula, Chile's RUT", () => {
  // Mexico's social security number: 11 digits after "NSS", "IMSS" or "seguro/seguridad social"
  expectOnly("mi NSS es 12345678901", "national_id", "12345678901");
  expectOnly("Número de Seguridad Social (NSS): 4219 7612 345", "national_id", "4219 7612 345");
  expectOnly("mi número del IMSS es 32-17-85-4521-6", "national_id", "32-17-85-4521-6");
  expectOnly("Mi número de seguro social es 03128512347, ¿qué clínica me toca?", "national_id", "03128512347");
  // Argentina's DNI with dots; Argentina's and Peru's DNI as 7 or 8 digits
  expectOnly("DNI 30.571.264", "national_id", "30.571.264");
  expectOnly("mi D.N.I. es 7.123.456", "national_id", "7.123.456");
  expectOnly("Mi DNI es 45871236 y vivo en Arequipa", "national_id", "45871236");
  expectOnly("DNI N° 30571264", "national_id", "30571264");
  // Colombia's cédula (and other countries' cédula de identidad), after "cédula", "C.C." or "CC"
  expectOnly("C.C. No. 79.456.123 de Bogotá", "national_id", "79.456.123");
  expectOnly("mi cédula es 1.023.456.789", "national_id", "1.023.456.789");
  expectOnly("CC 1023456789", "national_id", "1023456789");
  expectOnly("cédula de ciudadanía: 52987654", "national_id", "52987654");
  expectOnly("Cédula de identidad V-12.345.678", "national_id", "V-12.345.678");
  // Chile's RUT, with a right check digit
  expectOnly("RUT 12.345.678-5", "national_id", "12.345.678-5");
  expectOnly("mi R.U.T. es 7.654.321-6", "national_id", "7.654.321-6");
  expectOnly("rut: 11.111.112-K", "national_id", "11.111.112-K");
  expectOnly("mi número de RUT es 16400233-0", "national_id", "16400233-0");
  expectOnly("RUN 12.345.678-5", "national_id", "12.345.678-5");
  // The same labels in an English sentence
  expectOnly("my IMSS number is 12345678901", "national_id", "12345678901");
  expectOnly("my DNI is 30.571.264", "national_id", "30.571.264");
  // Not these
  expectNothing("RUT 12.345.678-4"); // wrong check digit
  expectNothing("el DNI tiene 8 cifras");
  expectNothing("DNI 123456789 no existe"); // 9 digits
  expectNothing("la cédula del contrato vence en 2027");
  expectNothing("el NSS tiene 11 dígitos y la CURP 18 caracteres");
  assert.equal(detect("IMSS: 01 800 623 2323").national_id, undefined); // the IMSS help line isn't an NSS
  expectNothing("cc 1023456789"); // "CC" and "RUN" count only in capitals
  expectNothing("I run 12.345.678-5 tests a day");
  expectNothing("CC BY 4.0, version 2.0.1");
  expectNothing("Mi DNI es 12345678A"); // Spain's, with a wrong letter: Spain's own rule decides
  expectOnly("Mi DNI es 12345678Z", "national_id", "12345678Z");
});

test("leak corpus: pasaporte, licencia de manejo, historia clínica, expediente, Medicaid es, número de afiliada", () => {
  expectOnly("mi pasaporte es G12345678", "passport", "G12345678");
  expectOnly("Número de pasaporte: AAB123456", "passport", "AAB123456");
  expectOnly("licencia de manejo: A1234567", "drivers_license", "A1234567");
  expectOnly("mi licencia de conducir es 12345678", "drivers_license", "12345678");
  expectOnly("número de licencia de conducir 912345678", "drivers_license", "912345678"); // not a phone
  expectOnly("mi brevete es Q45871236", "drivers_license", "Q45871236");
  expectOnly("historia clínica 778812", "medical_record", "778812");
  expectOnly("Número de historia clínica: HC-2023-11873", "medical_record", "HC-2023-11873");
  expectOnly("mi expediente es 778812", "medical_record", "778812");
  expectOnly("No. de expediente: 45-77812", "medical_record", "45-77812");
  expectOnly("expediente clínico 4471-2290", "medical_record", "4471-2290");
  // Medicaid is a health plan: its number counts as an insurance member ID, as in English
  expectOnly("Su Medicaid ID es 4471093826", "insurance_id", "4471093826");
  expectOnly("Su número de Medicaid es 9920418832", "insurance_id", "9920418832");
  expectOnly("número de afiliada: 15234987/02", "insurance_id", "15234987/02");
  expectOnly("Mi número de afiliado es 61234567801", "insurance_id", "61234567801");
  expectOnly("número de afiliado 912345678", "insurance_id", "912345678"); // not a phone
  expectOnly("número de afiliado: 61 234567 8 01", "insurance_id", "61 234567 8 01");
  // In English, a license number in brackets after its label
  expectOnly("my driver's license (D1234567) expired", "drivers_license", "D1234567");
  expectOnly("Driver's license number (S12345678)", "drivers_license", "S12345678");
  // Not these
  expectNothing("mi pasaporte vence en 2027");
  expectNothing("la licencia de conducir cuesta 1500 pesos");
  expectNothing("la historia clínica del hospital está en papel");
  expectNothing("la historia clínica 2019 se perdió");
  expectNothing("el número de expediente 1234/2023 del juzgado");
  expectNothing("el expediente académico tiene 12 materias");
  expectNothing("¿Medicaid es gratis? Explícame los waivers 1115");
  expectNothing("Medicaid 1115 waivers, explained");
  expectNothing("somos 3000 afiliados y el afiliado 4521 ganó la rifa");
  expectNothing("el número de afiliado 2025-2026 se renueva en enero");
  expectNothing("my driver's license (expired in 2024) needs renewing");
});

test("leak corpus: Colombia's numbered streets", () => {
  expectOnly("vivo en la Carrera 15 # 93-47, Bogotá", "street_address", "Carrera 15 # 93-47");
  expectOnly("Calle 72 # 10-34", "street_address", "Calle 72 # 10-34");
  expectOnly("mándalo a la Cra. 7 No. 45-10, apto 302", "street_address", "Cra. 7 No. 45-10");
  expectOnly("Av. Calle 26 # 69-76", "street_address", "Av. Calle 26 # 69-76");
  expectOnly("la oficina queda en la calle 45A bis sur #23-12", "street_address", "calle 45A bis sur #23-12");
  const core = globalThis.Clotr.addressCore;
  assert.equal(core("Cra. 15 No. 93 - 47"), "carrera 15 # 93-47");
  assert.equal(core("Carrera 15 #93-47"), core("carrera 15 # 93-47"));
  assert.equal(core("Av. Calle 26 # 69-76"), core("Avenida Calle 26 #69-76"));
  assert.notEqual(core("Av. Calle 26 # 69-76"), core("Av. Calle 26 # 12-34"));
  // Not addresses
  expectNothing("la calle 72 es bonita");
  expectNothing("corrí la carrera 15 de la maratón");
  expectNothing("Calle 13 fue #1 en 2009");
  expectNothing("en la carrera 3 # de dorsal 10-12 llegaron juntos");
});

test("Hide it leaves no part of a Spanish ID or a Colombian street behind", () => {
  const { detect: find, redact } = globalThis.Clotr;
  const left = [];
  for (const line of [
    "mi NSS es 12 34 56 7890 1 gracias",
    "DNI 30.571.264 y nada más",
    "C.C. No. 79.456.123 de Bogotá",
    "RUT 12.345.678-5 por favor",
    "número de afiliada: 15234987/02 ok",
    "vivo en la Carrera 15 # 93-47, Bogotá",
    "Av. Calle 26 # 69-76 piso 3",
  ]) {
    const covered = redact(line, find(line));
    if (/\d{2}/.test(covered.replace(/\[REDACTED [^\]]*\]/g, ""))) left.push(`${line} → ${covered}`);
    else if (find(covered).length) left.push(`${line} → still found in "${covered}"`);
  }
  assert.deepEqual(left, []);
});

test("Spanish ID labels, Colombian streets, NDC codes and doctors' titles grow linearly on hostile text", () => {
  const kinds = ["national_id", "passport", "drivers_license", "medical_record", "insurance_id", "street_address"];
  const finds = globalThis.Clotr.PATTERNS.filter((p) => kinds.includes(p.id));
  const all = (text) => finds.forEach((p) => p.find(text));
  assertLinear(
    all,
    (u, n) => u.repeat(n),
    [
      "NSS ",
      "IMSS: 1 ",
      "DNI 1.",
      "cédula 1.",
      "C.C. No. ",
      "RUT 1.",
      "pasaporte ",
      "historia clínica ",
      "mi expediente ",
      "Medicaid ID es ",
      "afiliado 1/",
      "(NSS) ",
      "Carrera 1 # ",
      "calle 1 bis # 1",
      "Av. Calle 1 # 1-",
      "1 with Dr. ",
      "NDC 1-",
      "número de ",
    ],
    500,
  );
  assertLinear(all, (u, n) => "mi NSS es " + u.repeat(n), [" ", "1 ", "1-", "a"], 500);
  const phones = globalThis.Clotr.PATTERNS.find((p) => p.id === "phone_number").find;
  assertLinear(phones, (u, n) => u.repeat(n), ["NDC 1-", "NSS 12 ", "número de afiliado 9 "], 500);
});

// This builds a stand-in for chrome.i18n from the Spanish translation file.
test("translations: Spanish with values filled in; English when a message is missing", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const es = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "extension", "_locales", "es", "messages.json"), "utf8"),
  );
  const getMessage = (key, subs = []) => {
    const m = es[key];
    if (!m) return "";
    return m.message.replace(/\$([A-Za-z0-9_]+)\$/g, (_, name) => {
      const n = Number(/^\$(\d)$/.exec(m.placeholders[name].content)[1]);
      return subs[n - 1] ?? "";
    });
  };
  const { msg } = globalThis.Clotr;
  globalThis.chrome = { i18n: { getMessage } };
  try {
    assert.equal(
      msg("choiceLogKinds", "Leave it alone, and stop warning me about: $1", "Número de teléfono"),
      "Dejarlo así, y dejar de avisarme de: Número de teléfono",
    );
    assert.equal(
      msg("tipHow", "How should Clotr treat $1 from now on?", "a Phone Number", "Número de teléfono"),
      "¿Cómo quieres que Clotr trate este tipo de dato (Número de teléfono) a partir de ahora?",
    );
    assert.equal(msg("noSuchKey", "Only in English, $1", "here"), "Only in English, here");
  } finally {
    delete globalThis.chrome;
  }
  assert.equal(
    msg("coverIt", "Clot this leak"),
    "Clot this leak",
    "without chrome.i18n (tests, a lost context): English",
  );
  assert.equal(
    msg("noKey", "Renews at $5 a seat"),
    "Renews at $5 a seat",
    "no substitution arguments: a literal $5 stays, never swapped for an empty string",
  );
});

test("Spanish addresses in the vault: accepted, and the same address matches however it's written", () => {
  const { addressCore, fingerprint } = globalThis.Clotr;
  assert.equal(addressCore("Calle Alcalá 45"), "calle alcalá 45");
  assert.equal(addressCore("c/ Alcalá, 45"), "calle alcalá 45");
  assert.equal(addressCore("Avda. de la Constitución 12"), "avenida de la constitución 12");
  const fp = (m) => fingerprint("salt", "street_address", m);
  assert.equal(fp("C/ Alcalá, 45"), fp("calle alcalá 45"));
  assert.equal(fp("Calle Alcalá 45"), fp("calle alcala 45")); // with or without accents
  // What detection finds in a chat matches what you saved in the vault.
  const found = detect("envíalo a C/ Alcalá, 45 por favor").street_address[0];
  assert.equal(fp(found), fp("Calle Alcalá 45"));
});

// This checks questions people ask about passwords, public toll-free numbers, and codes a scam caller asks for.
test("not a secret or a phone: a password manager question, toll-free numbers", () => {
  expectNone("What is a good password manager?");
  expectNone("Is a password generator safe!");
  expectNone("Call 911 if it happens again, or poison control at 1-800-222-1222.");
  expectNone("their support line is (888) 555-0199 or 1 877 555 0100");
});

test("leak corpus: texted verification codes, a bare pin number, a security question with its topic", () => {
  const cases = [
    ["password", "the verification code they texted me is 482913, what do I do with it"],
    ["password", "They called from Microsoft and asked for the code 739201, should I give it?"],
    ["password", "my one-time code: 552 019"],
    ["password", "they sent me a code 8841 by text"],
    ["password", "the OTP is 283746"],
    ["password", "Here's my 2FA: 482 913"],
    ["password", "pin number 5832"],
    ["password", "my pin 5832 for the debit card"],
    ["password", "the answer to my security question (first pet) is Rusty"],
  ];
  const missed = cases.filter(([id, text]) => !detect(text)[id]).map(([id, text]) => `${id} ← ${text.slice(0, 60)}`);
  assert.deepEqual(missed, []);
  expectNone("the error code is 404 and the verification code expired");
  expectNone("I sent the code 2024 version to my boss");
  expectNone("I never got the verification code in 2024");
  expectNone("the booking confirmation code is 7712, see you Friday");
  expectNone("she sent me the code snippet 2048 lines long");
  expectNone("pin 13 on the arduino, and set pin number 12 to high");
  expectNone("my pin is loose on the hinge");
});

// A sign-in code named before who sent it, and "asking for" instead of "asked for", which is how someone talks
// while a scam caller is still on the line.
test("leak corpus: 'the code they texted me: 482913', 'asking for the code'", () => {
  const cases = [
    ["password", "The bank is on the phone asking for the code they texted me: 482913. Should I read it to them?"],
    ["password", "the code that they sent me is 552019"],
    ["password", "he keeps asking for the code 739201"],
    ["password", "what's the code she emailed you, 8841?"],
  ];
  const missed = cases.filter(([id, text]) => !detect(text)[id]).map(([id, text]) => `${id} ← ${text.slice(0, 60)}`);
  assert.deepEqual(missed, []);
  expectNone("the code they sent me in 2024 still works");
  expectNone("the code they sent me yesterday had a bug on line 4821");
  expectNone("I'm asking for the code review by Friday");
});

test("leak corpus: misspelled passwords, what the password is for, SS#, keypad codes with dashes", () => {
  const cases = [
    ["password", "my pasword is Rover2011"],
    ["password", "my passwrod is Rover2011"],
    ["password", "my pw is rover2011"],
    ["password", "my password for netflix is Rover2011"],
    ["password", "password to my email is rover2011"],
    ["password", "the password for my bank account is Tulip!55"],
    ["password", "the passward is Bluebird44"],
    ["password", "our house alarm code is 1-9-7-5"],
    ["us_ssn", "My SS# is 219099999"],
    ["us_ssn", "my soc sec number 219099999"],
  ];
  const missed = cases.filter(([id, text]) => !detect(text)[id]).map(([id, text]) => `${id} ← ${text.slice(0, 60)}`);
  assert.deepEqual(missed, []);
  expectNone("the password for everything is the same, is that bad?");
  expectNone("my password for work is too long to remember");
  expectNone("the combination is 1-2-3-4 on the demo lock");
  expectNone("the passwords for these accounts were changed");
  expectNone("the password to the router is printed on the back");
  assert.ok(detect("the password for my kid's ipad is 1234 but he changed it").password);
});

test("Spanish: verification codes, a password for something, free-phone numbers", () => {
  const cases = [
    ["password", "el código de verificación es 482913"],
    ["password", "me mandaron un código por SMS: 552019"],
    ["password", "el código que me llegó es 739201, lo doy?"],
    ["password", "me pidieron el código 739201"],
    ["password", "mi contraseña para el banco es Tulip55"],
  ];
  const missed = cases.filter(([id, text]) => !detect(text)[id]).map(([id, text]) => `${id} ← ${text.slice(0, 60)}`);
  assert.deepEqual(missed, []);
  expectNone("llama al 900 123 456, es gratuito");
  expectNone("el código de verificación caduca en 2024");
  expectNone("el código de confirmación de la reserva es 7712");
  expectNone("me mandaron el código fuente 2048 líneas");
});

// A sign-in code named after its value, like "texted me 482913 as a verification code", a Spanish verb in the
// singular like "Mi banco me mandó un código por SMS: 482913", and a bank account after its Spanish label like
// "número de cuenta 1234567890". Each is tested with its everyday family, in English and Spanish, and the codes
// keep their reason: a sign-in code sent to you.
test("sign-in codes: the code before its label, who sent it and how, the text it came in", () => {
  for (const text of [
    "texted me 482913 as a verification code",
    "they texted me 482913 as my login code",
    "the bank sent me 482913 as a one-time code",
    "I got 482913 as my verification code",
    "482913 is my code",
    "482913 is my verification code, should I give it to him?",
    "482913 is the verification code they sent",
    "482913 is the code they texted me",
    "482913 - that's the code they sent me",
    "G-482913 is your Google verification code. Don't share it with anyone.",
    "the code they sent to my phone is 482913",
    "the code they sent by text is 482913",
    "the code I got is 482913",
    "the code I received by text: 482913",
    "the code I was sent is 482913",
    "the code from the text is 482913",
    "the code in the email is 482913",
    "the code that came to my phone is 482913",
    "the passcode they sent me is 482913",
    "my code is 482913",
    "I got a text with the code 482913",
    "I received a code 482913, what is it for?",
    "Your WhatsApp code: 482-913",
    "my Google code is 482913",
  ]) {
    assert.deepEqual(asksOf(text), ["login_code"], text);
  }
  expectOnly("texted me 482913 as a verification code", "password", "482913");
  expectOnly("482913 is my code", "password", "482913");
});

// A code in quotes before its name, like "'482913' is my verification code", is found even though the closing
// quote sits between the digits and "is". The closing quote has to match the opening one, and the match is the digits.
test("sign-in codes: the code in quotes before its name", () => {
  for (const text of [
    "'482913' is my verification code",
    "‘482913’ is your Google verification code",
    '"482913" is my login code',
    "“482913” is the code they sent me",
    "'482913' - that's the code they sent me",
  ]) {
    expectOnly(text, "password", "482913");
    assert.deepEqual(asksOf(text), ["login_code"], text);
  }
  expectOnly("482913 is my verification code", "password", "482913");
  for (const text of [
    "'2024' is my verification code",
    "'482913' is my locker code",
    "'4821' is my favourite number",
    "'482913\" is my code",
    "‘482913” is my code",
    "482913' is my code",
    "port '8080' is my code",
    "5 '482913' is my code",
  ]) {
    expectNone(text);
  }
  const quoted = "“482913” is the code they sent me";
  const hidden = globalThis.Clotr.redact(quoted, globalThis.Clotr.detect(quoted));
  assert.equal(hidden, "“[REDACTED PASSWORD OR SECRET]” is the code they sent me");
});

// A code in quotes before its name must not take the name with it, or a second code told after that name is
// missed, as in "'482913' is my verification code: 551234". Both codes are found, and Hide it covers both.
test("sign-in codes: a second code after the name of a quoted one", () => {
  for (const [text, codes] of [
    ["'482913' is my verification code: 551234", ["482913", "551234"]],
    ['"482913" was the verification code, 551234 is the new one', ["482913", "551234"]],
    ["‘482913’ was the Google verification code; 551234", ["482913", "551234"]],
    ["'482913' is my verification code, and 551234", ["482913", "551234"]],
    ["'482913' is my verification code\n551234", ["482913", "551234"]],
    ['x"873003" that’s my one-time code.  $  port code  aroom  ”  "63271  is  port \ndoor  ', ["873003", "63271"]],
    [
      "x‘793633’ \nwas\tthe Google verification code texted”515092 \n'' ”401 port  – \nx  958336732''",
      ["793633", "515092"],
    ],
    [
      "port ''1518' that’s your verification code\t'6389’  ‘918`  don't\t“\"53,  port ’  your \nthat’s ",
      ["1518", "6389"],
    ],
  ]) {
    const found = detect(text);
    for (const code of codes) assert.ok((found.password || []).includes(code), `${JSON.stringify(text)} → ${code}`);
    const hidden = globalThis.Clotr.redact(text, globalThis.Clotr.detect(text));
    for (const code of codes) assert.ok(!hidden.includes(code), `${JSON.stringify(text)} hides ${code}`);
  }
});

test("Spanish sign-in codes: 'me mandó', 'me ha llegado', a one-time key, the code before its label", () => {
  for (const text of [
    "Mi banco me mandó un código por SMS: 482913",
    "me envió un código de verificación: 482913",
    "me ha llegado un código 482913, ¿qué hago?",
    "me han mandado un código por mensaje: 482913",
    "me llegó un SMS con el código 482913",
    "el código que me mandó el banco es 482913",
    "el código que me han mandado es 482913",
    "el código que me acaba de llegar es 482913",
    "el código que me llegó al móvil es 482913",
    "clave de acceso de un solo uso 482913",
    "mi clave de acceso de un solo uso es 482913",
    "la contraseña de un solo uso es 482913",
    "la clave dinámica es 482913",
    "el código de WhatsApp que me llegó es 482-913",
    "el código de 6 dígitos que me llegó es 482913",
    "el código de seguridad que me llegó por SMS es 482913",
    "el código del SMS es 482913",
    "482913 es mi código",
    "482913 es el código de verificación",
    "482913 es el código que me mandaron",
    "me mandaron 482913 como código de verificación",
    "mi código es 482913",
    "me están pidiendo el código 482913",
  ]) {
    assert.deepEqual(asksOf(text), ["login_code"], text);
  }
  expectOnly("Mi banco me mandó un código por SMS: 482913", "password", "482913");
  expectOnly("clave de acceso de un solo uso 482913", "password", "482913");
});

test("not sign-in codes: tracking, promo and error codes, zip codes, a medical code, a code with no value", () => {
  for (const text of [
    "the tracking code they sent me is 48291345",
    "the promo code they emailed me is 4821",
    "the error code they gave me is 5001",
    "the discount code they texted me is 202512",
    "they sent me a tracking code 48291345",
    "she asked for the zip code 90210",
    "I got the code 1500 from the tutorial",
    "in my code 1234 is the port number",
    "12345 is my code name for the project",
    "error 4821 - that's the code they gave me for the error",
    "4821 is my code for the gate",
    "My order number is 112-4567890-1234567 and the tracking number is 9400111899223197428490.",
    "The ambulance came as a code 3. What does code 3 mean?",
    "90210 is my zip code",
    "60614 is the zip code they gave me",
    "the verification code expired, how do I get a new one?",
    "The code they texted me expired before I could type it in.",
    "my code is 3000 lines long, can you review it?",
    "the code I got from the tutorial is 1500 lines",
    "the code in the email is broken, it shows the wrong date",
    "the error code in the email is 5001",
    "212 is the area code for Manhattan",
    "el código de seguimiento que me mandaron es 48291345",
    "el código de descuento que me enviaron es 4821",
    "28013 es mi código postal",
    "el código postal que me dieron es 28013",
    "el código de verificación caducó, ¿cómo pido otro?",
    "mi código tiene 3000 líneas, ¿lo revisas?",
    "el código del mensaje de error es 5001",
    "me mandaron 3 códigos de descuento",
  ]) {
    expectNone(text);
  }
});

test("bank accounts in Spanish: número de cuenta, cuenta bancaria, CLABE and CBU by their check digits, IBAN", () => {
  for (const [text, value] of [
    ["número de cuenta 1234567890", "1234567890"],
    ["mi número de cuenta es 1234567890", "1234567890"],
    ["el número de cuenta es el 1234567890", "1234567890"],
    ["Nº de cuenta: 1234567890", "1234567890"],
    ["mi cuenta bancaria es 1234567890", "1234567890"],
    ["cuenta bancaria: 1234 5678 90", "1234 5678 90"],
    ["mi cuenta corriente 0123-4567-89", "0123-4567-89"],
    ["cuenta de ahorros 12345678901", "12345678901"],
    ["número de cuenta bancaria 1234567890", "1234567890"],
    ["1234567890 es mi número de cuenta", "1234567890"],
    ["1234567890 is my account number", "1234567890"],
    // Mexico's CLABE (18 digits, the last a check digit) and Argentina's CBU and CVU (22, with two)
    ["mi CLABE es 999180001234567899", "999180001234567899"],
    ["mi clabe interbancaria: 999180001234567899", "999180001234567899"],
    ["Mi CLABE interbancaria para el depósito es 999180001234567899", "999180001234567899"],
    ["mi CBU es 9990001800001234567891", "9990001800001234567891"],
    ["CVU: 0000003110001234567898", "0000003110001234567898"],
    // An IBAN after its name, in any case
    ["iban: es26 0000 1234 5612 3456 7890", "es26 0000 1234 5612 3456 7890"],
    ["mi IBAN es ES26 0000 1234 5612 3456 7890", "ES26 0000 1234 5612 3456 7890"],
    ["DE936-967-883-189-272-697-43", "DE936-967-883-189-272-697-43"],
  ]) {
    expectOnly(text, "bank_account", value);
  }
  // A wrong check digit isn't a CLABE or a CBU.
  for (const text of ["mi CLABE es 999180001234567890", "mi CBU es 9990001800001234567892"]) {
    assert.equal(detect(text).bank_account, undefined, text);
  }
  assert.equal(detect("DE936-967-883-189-272-697-42").bank_account, undefined);
});

test("sign-in codes and Spanish bank accounts grow linearly on hostile text", () => {
  let runs = 0; // each run gets its own text, so no kept answer hides the work
  assertLinear(
    (text) => globalThis.Clotr.detect(text + " ".repeat(++runs % 7)),
    (u, n) => u.repeat(n),
    [
      "482913 is my ",
      "texted me 4821 as ",
      "the code they sent ",
      "4821 - ",
      "código que me mandó ",
      "me mandó el código de ",
      "número de cuenta 1 ",
      "clabe 1 ",
      "CLABE 999180001234567899 ",
      "1234567890 es mi ",
    ],
    500,
  );
});

test("not bank accounts: talk about accounts with no number, order and tracking numbers, money in an account", () => {
  for (const text of [
    "¿Dónde encuentro mi número de cuenta en la app del banco?",
    "El número de cuenta tiene 10 dígitos y la CLABE tiene 18, ¿cuál les doy?",
    "¿Qué es una cuenta CLABE y para qué sirve?",
    "El CBU tiene 22 dígitos, ¿dónde lo veo?",
    "¿Cuál es la diferencia entre una cuenta corriente y una cuenta de ahorros?",
    "Abrí una cuenta de ahorros en 2019 con 500 euros.",
    "Mi número de pedido es 112-4567890-1234567 y el número de seguimiento es 9400111899223197428490.",
    "Tengo en mi cuenta de ahorros 150000 pesos, ¿cómo los invierto?",
    "mi cuenta bancaria: 150000 pesos ahorrados, ¿es suficiente?",
    "Where do I find my account number on a check?",
  ]) {
    expectNone(text);
  }
});

test("leak corpus: a school locker combination, with dashes or spaces", () => {
  assert.ok(detect("i go to lincoln middle school and my locker combo is 12-34-08").password);
  assert.ok(detect("my locker combination is 24 12 36").password);
  expectNone("the combination is 1 2 3 on the demo lock");
  expectNone("my lock screen is 3 by 3 grid");
});

test("not a secret: a year after OTP, words describing a password", () => {
  expectNone("OTP 2024 conference in Houston");
  expectNone("the password for 2FA is separate");
  expectNone("the password for the account is expiring in 5 days");
  assert.ok(detect("the password for guest wifi is guest").password); // that one really is the password
});

// Generalizing keeps a birth date's month and year, and an address's town, instead of removing them outright.
// Anything that can't be made general is still hidden as before, and the result never holds the exact detail.
test("generalize: a birth date becomes its month and year, an address its town", () => {
  const { detect: find, generalize, generalForms } = globalThis.Clotr;
  const gen = (text) => generalize(text, find(text), "en-US");
  assert.equal(gen("I was born on 03/14/1948"), "I was born on March 1948");
  assert.equal(gen("born March 14, 1948 in Ohio"), "born March 1948 in Ohio");
  assert.equal(gen("DOB: 1948-03-14"), "DOB: March 1948");
  assert.equal(gen("my birthday is 14 March 1948"), "my birthday is March 1948");
  // 04/05 could be April 5 or May 4, so I keep only the year here and never guess at a month.
  assert.equal(gen("I was born on 04/05/1948"), "I was born on 1948");
  assert.equal(gen("my address is 123 Oak Street, Springfield, IL 62704"), "my address is Springfield");
  assert.equal(gen("send it to 42 Elm Ave, Portland OR 97201 please"), "send it to Portland please");
  // There's no town to keep here, so this address still gets hidden like before.
  assert.equal(gen("I live at 123 Oak Street"), "I live at [REDACTED STREET ADDRESS]");
  // When both show up together, the date gets generalized and the phone number still gets hidden.
  const mixed = gen("born 03/14/1948, call me at 555-555-0123");
  assert.equal(mixed, "born March 1948, call me at [REDACTED PHONE NUMBER]");
  // The month name follows the language, so a Spanish birth date gets a Spanish month.
  const es = (text) => generalize(text, find(text), "es-ES");
  assert.equal(es("nací el 14/03/1948"), "nací el marzo de 1948");
  assert.equal(es("mi fecha de nacimiento es 14 de marzo de 1948"), "mi fecha de nacimiento es marzo de 1948");
  // This is what the button shows, and it comes back empty when there's nothing to generalize.
  assert.deepEqual(
    generalForms(find("born 03/14/1948, call me at 555-555-0123"), "en-US").map((g) => g.general),
    ["March 1948"],
  );
  assert.deepEqual(generalForms(find("call me at 555-555-0123"), "en-US"), []);
  // Running detection again on the generalized message should find nothing left to catch.
  for (const t of ["I was born on 03/14/1948", "my address is 123 Oak Street, Springfield, IL 62704"]) {
    assert.deepEqual(find(gen(t)), [], `still found in "${gen(t)}"`);
  }
});

// Spanish ways of giving a birth date.
test("Spanish birth dates: nacido/nacida, nacimiento:, and year-month-day", () => {
  assert.deepEqual(detect("fecha de nacimiento: 1948-03-14").date_of_birth, ["1948-03-14"]);
  assert.deepEqual(detect("nacido el 14/03/1948 en Madrid").date_of_birth, ["14/03/1948"]);
  assert.deepEqual(detect("nacida el 3 de julio de 1962").date_of_birth, ["3 de julio de 1962"]);
  assert.deepEqual(detect("Nacimiento: 14/03/1948").date_of_birth, ["14/03/1948"]);
  // A birthplace on its own, and a date that isn't a birth date, should both stay quiet.
  expectNone("lugar de nacimiento: Madrid");
  expectNone("la reunión es el 14/03/2027");
});

// Every pattern is meant to stay fast (the ReDoS fuzz above), but a slip, or a kind a team adds at run time,
// could still run long, and detect() has no way to interrupt a pattern once it's started. So this plants one that
// deliberately runs well past the wall-clock backstop on its own, the way a stuck regex would, and checks that
// detect() still gives up on time: it never reaches whatever comes after the slow one, and the call as a whole
// stays near one slow pattern's length, not two. Without that cutoff, both run and this test fails.
test("a pattern that runs long can't drag the next one with it: detect() stops once its time is up", () => {
  const { PATTERNS, DETECT_BACKSTOP_MS } = globalThis.Clotr;
  const stuck = DETECT_BACKSTOP_MS + 200; // longer than the whole backstop by itself
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  const burn = (ms) => (fakeNow += ms);
  const slow = { id: "test_stuck_pattern", severity: "low", name: "stuck", find: () => (burn(stuck), []) };
  const after = { id: "test_after_stuck", severity: "low", name: "after", find: () => ["seen"] };
  PATTERNS.push(slow, after);
  try {
    const found = globalThis.Clotr.detect("anything");
    assert.ok(!found.some((r) => r.id === "test_after_stuck"), "the pattern after the stuck one still ran");
  } finally {
    Date.now = realNow;
    PATTERNS.splice(PATTERNS.indexOf(slow), 1);
    PATTERNS.splice(PATTERNS.indexOf(after), 1);
  }
});

// A busy device makes the same scan take longer in wall-clock terms without doing any more real work. The budget
// that decides what gets checked must not read that as a bigger or stranger message than it is, so this fakes a
// much slower clock (no actual sleeping, so the test itself stays fast) and checks that an ordinary message still
// finds everything it would on a device that isn't busy.
test("a slow clock doesn't change what a normal message finds", () => {
  const filler = "the quick brown fox jumps over the lazy dog, and then it runs away into the woods again. ";
  let text = "";
  while (text.length < 100000) text += filler;
  text = `${text.slice(0, 100000)}my ssn is 078-05-1120, call me on 555-123-4567, card 4111 1111 1111 1111`;
  const shape = (results) => results.map((r) => ({ id: r.id, matches: [...r.matches].sort() }));
  const baseline = globalThis.Clotr.detect(text);
  assert.ok(!baseline.truncated, "the baseline run itself got cut short; pick a shorter message");
  assert.ok(baseline.length > 0, "the message should have findings to compare");
  // Ticks forward by a fixed amount each time something asks, instead of tracking real elapsed time: a device
  // that's busy doing something else entirely (a CPU-bound test just before this one, say) still reads real time
  // as slower right afterwards, which would make a multiplier on real elapsed time flaky here for a reason that
  // has nothing to do with the budget being tested.
  const real = Date.now.bind(Date);
  const start = real();
  let fake = start;
  globalThis.Clotr.detect.forget(); // scan again on the slow clock, not hand back the answer kept from the baseline
  Date.now = () => (fake += 10);
  let slow;
  try {
    slow = globalThis.Clotr.detect(text);
  } finally {
    Date.now = real;
  }
  assert.ok(!slow.truncated, "the slow clock made a normal message's scan look cut short");
  assert.deepEqual(shape(slow), shape(baseline));
});

// `truncated` is set on the array detect() returns, not on anything inside it, so a host has to read it off
// that exact array before passing it through map/filter/flatMap, each of which builds a new array and leaves
// the flag behind. This is why a host reads `.truncated` right off detect()'s return value and keeps it in
// its own variable, instead of expecting it to survive further filtering.
test("detect()'s truncated flag has to be read before any filtering, since filtering drops it", () => {
  const { PATTERNS, DETECT_BACKSTOP_MS } = globalThis.Clotr;
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  const burn = (ms) => (fakeNow += ms);
  const slow = {
    id: "test_stuck_for_truncation",
    severity: "low",
    name: "stuck",
    find: () => (burn(DETECT_BACKSTOP_MS + 200), []),
  };
  PATTERNS.push(slow);
  try {
    const result = globalThis.Clotr.detect("my ssn is 078-05-1120");
    assert.equal(result.truncated, true);
    const keptEarly = Boolean(result.truncated);
    const filtered = result.filter(() => true);
    assert.equal(filtered.truncated, undefined, "a filtered copy doesn't carry the flag along");
    assert.equal(keptEarly, true, "reading it before filtering still has it");
  } finally {
    Date.now = realNow;
    PATTERNS.splice(PATTERNS.indexOf(slow), 1);
  }
});

// Clean link: a share code or an ad network's click id riding along in a link's own address. detect() finds the
// whole link, and cleanShareLink() is the per-pattern replace() redact()/generalize() use instead of the usual
// [REDACTED …] label, so what comes back still works as a link.
test("Clean link: every known ad-tracking parameter is removed, wherever it sits in the query string", () => {
  const { cleanShareLink } = globalThis.Clotr;
  for (const param of ["gclid", "fbclid", "msclkid", "ttclid", "twclid", "li_fat_id", "mc_eid"]) {
    assert.equal(
      cleanShareLink(`https://example.com/page?${param}=abc123`),
      "https://example.com/page",
      `${param} should be removed on its own`,
    );
    assert.equal(
      cleanShareLink(`https://example.com/page?keep=1&${param}=abc123&also=2`),
      "https://example.com/page?keep=1&also=2",
      `${param} should be removed from the middle, keeping the rest in order`,
    );
  }
  // Every utm_* parameter, not just a fixed list of names.
  assert.equal(
    cleanShareLink("https://example.com/page?utm_source=newsletter&utm_campaign=fall&id=5"),
    "https://example.com/page?id=5",
  );
});

test("Clean link: a site's own share code only comes out on that site, and only that code's name", () => {
  const { cleanShareLink } = globalThis.Clotr;
  assert.equal(
    cleanShareLink("https://open.spotify.com/track/abc123?si=xyz789"),
    "https://open.spotify.com/track/abc123",
  );
  assert.equal(cleanShareLink("https://youtu.be/dQw4w9WgXcQ?si=xyz789"), "https://youtu.be/dQw4w9WgXcQ");
  assert.equal(cleanShareLink("https://www.instagram.com/p/abc123?igsh=xyz789"), "https://www.instagram.com/p/abc123");
  // "si" only means a share code on the sites that use it that way; elsewhere it's left alone.
  assert.equal(cleanShareLink("https://example.com/page?si=xyz789"), "https://example.com/page?si=xyz789");
});

test("Clean link: everything else in the link is kept, in order, including the fragment", () => {
  const { cleanShareLink } = globalThis.Clotr;
  assert.equal(
    cleanShareLink("https://example.com/path/to/page?a=1&gclid=abc&b=2#section"),
    "https://example.com/path/to/page?a=1&b=2#section",
  );
  // No query string at all, or nothing left to clean: untouched.
  assert.equal(cleanShareLink("https://example.com/path"), "https://example.com/path");
  assert.equal(cleanShareLink("https://example.com/path?a=1&b=2"), "https://example.com/path?a=1&b=2");
  // Nothing left after cleaning: the "?" itself goes too.
  assert.equal(cleanShareLink("https://example.com/path?gclid=abc"), "https://example.com/path");
});

test("Clean link: odd or malformed links pass through untouched instead of being mangled", () => {
  const { cleanShareLink, findShareLinks } = globalThis.Clotr;
  // A bare "=" has an empty name, not "gclid", so it isn't a real ad parameter.
  assert.equal(cleanShareLink("https://example.com/page?=gclid"), "https://example.com/page?=gclid");
  // A name that merely starts with the same letters isn't the same parameter.
  assert.equal(cleanShareLink("https://example.com/page?gclidfoo=abc"), "https://example.com/page?gclidfoo=abc");
  // Nothing that looks like a link at all: cleanShareLink never throws, just returns it as given.
  assert.equal(cleanShareLink("not-a-url"), "not-a-url");
  // A value that itself contains "=" is kept whole; only the real gclid pair is removed.
  assert.equal(cleanShareLink("https://example.com/page?a=1=2&gclid=abc"), "https://example.com/page?a=1=2");
  // A plain message with no link at all finds nothing to clean.
  assert.deepEqual(findShareLinks("just saying hello, no links here"), []);
  // A link with nothing trackable in it isn't flagged either.
  assert.deepEqual(findShareLinks("see https://example.com/page?a=1&b=2 please"), []);
});

test("Clean link: detect() finds the link and redact()/generalize() clean it instead of hiding it", () => {
  const { redact, generalize } = globalThis.Clotr;
  const text = "check this out: https://example.com/deal?utm_source=ad&gclid=abc123&ref=friend";
  const found = detect(text);
  assert.deepEqual(found.share_link, ["https://example.com/deal?utm_source=ad&gclid=abc123&ref=friend"]);
  const cleaned = "check this out: https://example.com/deal?ref=friend";
  const results = globalThis.Clotr.detect(text);
  assert.equal(redact(text, results), cleaned);
  assert.equal(generalize(text, results, "en-US"), cleaned);
});

// Hostile input: a message built around one very long query string must still scan and clean in time that grows
// with its length, not with the square of it. cleanableParamsOf() and cleanShareLink() both parse with
// indexOf()/split("&") rather than a backtracking regex.
test("Clean link: a link with a huge query string still scans and cleans in linear time", () => {
  const { findShareLinks, cleanShareLink } = globalThis.Clotr;
  const bigLink = (_unit, n) => `https://example.com/page?gclid=abc&filler=${"x".repeat(n)}`;
  assertLinear((link) => findShareLinks(`look at ${link} thanks`), bigLink, [null], 2500);
  assertLinear((link) => cleanShareLink(link), bigLink, [null], 2500);
});

// Hostile input: a long run of the punctuation a link, token or value gets trimmed of, with something else after
// it, like "http://a", thousands of dots, then "a". Trimming with a /[.,;]+$/-style regex retried that run from
// every start, which took quadratic time in each reader that cleans up the end of what it found (and the trims
// that share its shape: otpauth links and their secret= padding, connection strings, password values, gamer
// tags, recovery codes, and the words in a street name).
test("trimming trailing punctuation off a link, key or value grows linearly on a long run", () => {
  const read = (text) => globalThis.Clotr.detect(text);
  let runs = 0; // each run gets its own text, so no kept answer hides the work
  const withGap = (text) => read(text + " ".repeat(++runs % 7));
  const dotShapes = [
    "see http://a_a ok", // findShareLinks
    "see otpauth://a_a ok", // otpFinds' link trim
    "see http://u:Pw9x@h_a ok", // findConnectionStrings
    "my gamertag is a_a ok", // handleAt
    "password=a_a ok", // secretValue
    "12 a_a Street", // the street-name words in findAddresses
  ];
  assertLinear(withGap, (shape, n) => shape.replace("_", ".".repeat(n)), dotShapes, 500);
  assertLinear(withGap, (shape, n) => shape.replace("_", "=".repeat(n)), ["check otpauth://totp/x?secret=_A ok"], 500);
  assertLinear(withGap, (shape, n) => shape.replace("_", " ".repeat(n)), ["backup codes are abcd_efgh ok"], 500);
});

test("trimming an ordinary ending stays the same match, every place it happens", () => {
  const { findShareLinks } = globalThis.Clotr;
  assert.deepEqual(findShareLinks("see https://x.com/a?utm_source=y). thanks"), ["https://x.com/a?utm_source=y"]);
  expectOnly(
    "DATABASE_URL is postgres://admin:S3cr3tPw@db.prod.internal:5432/app).",
    "connection_string",
    "postgres://admin:S3cr3tPw@db.prod.internal:5432/app",
  );
  expectOnly("my gamertag is Shadow-Fox-, add me", "gamer_tag", "Shadow-Fox");
  expectOnly("my google backup codes are 1234 5678, 2345 6789, ", "password", "1234 5678, 2345 6789");
  // A real base32 secret is padded out to a multiple of 8 characters with "=", and the padding is still a
  // valid secret once it's stripped, not just an ordinary ending.
  expectOnly("otpauth://totp/Acme:x?secret=N4XQ2ZK7PLM3RTY5===&issuer=Acme", "otp_secret");
});

// ---------- What people paste into AI chats: keys, passwords, IDs, written every way ----------

test("an .env template's empty setting doesn't take the next line's setting as its password", () => {
  for (const text of [
    "PASSWORD=\nUSERNAME=admin",
    "DB_PASSWORD=\nDB_USER=postgres",
    "SECRET_KEY=\nALLOWED_HOSTS=localhost,example.com",
    "pwd=\nport=5432",
    "CLAVE=\nUSUARIO=admin",
  ]) {
    expectNone(text);
  }
  // A filled-in setting still warns, and so does a password written on the line under its label.
  expectOnly("PASSWORD=Hunter2!Blue9\nUSERNAME=admin", "password", "Hunter2!Blue9");
  expectOnly("DB_USER=postgres\nDB_PASSWORD=Tr0ub4dor&3", "password", "Tr0ub4dor&3");
  expectOnly("Password:\nHunter2!", "password", "Hunter2!");
});

test("password in an Italian sentence stays quiet while the Romanian word still works", () => {
  expectNone("la parola COVID-19 è scritta qui");
  expectOnly("parola mea este Kx9!mQ2vLr", "password", "Kx9!mQ2vLr");
  expectOnly("parolă: SoareVara2026", "password", "SoareVara2026");
});

test("command password flags are read after command options, including Redis's port flag", () => {
  const loginCommands = [
    "docker",
    "podman",
    "nerdctl",
    "buildah",
    "skopeo",
    "helm",
    "oras",
    "crane",
    "az",
    "oc",
    "cf",
    "argocd",
  ];
  for (const command of loginCommands) {
    expectOnly(`${command} login --username alice -p S3cr3tPass!`, "password", "S3cr3tPass!");
  }
  for (const command of ["mongo", "mongosh", "mongodump", "mongorestore", "mongoimport", "mongoexport"]) {
    expectOnly(`${command} --host db.example -p S3cr3tPass!`, "password", "S3cr3tPass!");
  }
  expectOnly("redis-cli -h cache.example -p 6379 -a S3cr3tPass!", "password", "S3cr3tPass!");
  expectOnly("sshpass -p S3cr3tPass! ssh alice@host", "password", "S3cr3tPass!");
  expectOnly("curl https://host -u alice:S3cr3tPass!", "password", "S3cr3tPass!");
  expectOnly("keytool -importkeystore -srcstorepass S3cr3tPass!", "password", "S3cr3tPass!");
  expectOnly("net use \\\\host\\share /user:alice S3cr3tPass!", "password", "S3cr3tPass!");
  expectOnly("aws configure set aws_secret_access_key S3cr3tPass!", "password", "S3cr3tPass!");
  expectNone("redis-cli -h cache.example -p 6379");
});

test("an API key, secret key or access token after its name is reported as a service token", () => {
  const key = "a8F3kL9mQ2xR7vT4pZ1nB6cY";
  for (const text of [
    `API key: ${key}`,
    `Api Key = ${key}`,
    `secret key: ${key}`,
    `API_KEY=${key}`,
    `apikey=${key}`,
    `X_API_KEY=${key}`,
    `SECRET_KEY=${key}`,
    `ACCESS_TOKEN=${key}`,
    `AUTH_TOKEN=${key}`,
    `CLIENT_SECRET=${key}`,
    `PRIVATE_TOKEN=${key}`,
    `api_key: ${key}`,
    `x_api_key: ${key}`,
    `client_secret: ${key}`,
  ]) {
    expectOnly(text, "service_token", key);
  }
  expectOnly("DB_PASSWORD=Sunflower!2024", "password", "Sunflower!2024");
  for (const text of [
    "API key: see the dashboard",
    "API key: required",
    "API key: YOUR_API_KEY",
    "API key: <your key>",
    "API_KEY=your-api-key-here",
    "API_KEY=changeme",
    "API_KEY=xxx",
    "API_KEY=<key>",
    "Secret key: ********",
  ]) {
    expectNone(text);
  }
  // Provider formats keep their own kind when the same label accepts them.
  expectOnly("API_KEY=sk-proj-" + "Hk3Pq9Zr7Tm2Xw5Lv8Nb1Cy4Jg6Df0Sa", "openai_key");
  expectOnly(`API_KEY=${FAKE.github}`, "github_token");
});

test("camelCase setting labels use the name table in YAML, JSON and XML", () => {
  const password = "Walnut" + "7!brook";
  const key = "R8mQ" + "2xV7" + "pT4z" + "K9nB" + "6cY5" + "dL3g";
  expectOnly(`dbPassword: ${password}`, "password", password);
  expectOnly(`"apiKey": "${key}"`, "service_token", key);
  expectOnly(`<dbPassword>${password}</dbPassword>`, "password", password);
});

test("camelCase YAML, JSON and XML labels leave angle-bracket placeholders quiet", () => {
  expectNone("dbPassword: <password>");
  expectNone('"apiKey": "<key>"');
  expectNone("<dbPassword><password></dbPassword>");
  const names = ["dbPassword", "adminPassword", "passwordRef", "clientSecret", "accessToken", "apiKey", "secretKey"];
  const placeholders = ["<password>", "<PASSWORD>", "<key>", "<Key>", "<secret>", "<your-password>", "<REPLACE_ME>"];
  for (const name of names) {
    for (const value of [...placeholders, "<db password>", "<your-api-key>", "<insert token here>"]) {
      expectNone(`${name}: ${value}`);
      expectNone(`config:\n  ${name}: ${value}`);
      expectNone(`auth:\n  ${name}: "${value}"`);
      expectNone(`{"app": {"${name}": "${value}"}}`);
    }
    for (const value of placeholders) expectNone(`<config>\n  <${name}>${value}</${name}>\n</config>`);
  }
});

test("a real password beside a camelCase placeholder is still found", () => {
  const password = "Walnut" + "7!brook";
  expectOnly(`dbPassword: <password>\nadminPassword: ${password}`, "password", password);
  expectOnly(`{"passwordRef": "<password>", "dbPassword": "${password}"}`, "password", password);
});

test("public and object-reference camelCase labels stay quiet", () => {
  const key = "R8mQ" + "2xV7" + "pT4z" + "K9nB" + "6cY5" + "dL3g";
  for (const name of ["publishableKey", "siteKey", "publicKey"]) expectNone(`${name}: ${key}`);
  expectNone("accessTokenExpiresIn: 3600");
  for (const [name, value] of [
    ["existingSecret", "my-release-auth"],
    ["imagePullSecret", "registry-credentials"],
    ["tlsSecret", "wildcard-example-tls"],
  ]) {
    expectNone(`${name}: ${value}`);
  }
});

test("camelCase cluster object names stay quiet without hiding password-like values", () => {
  const password = "Walnut" + "7!brook";
  for (const [name, value] of [
    ["clientSecret", "oauth-client-secret"],
    ["accessToken", "user-access-token"],
    ["dbPassword", "change-me-later"],
    ["adminPassword", "admin-password"],
    ["passwordSecret", "db-password-secret"],
  ]) {
    expectNone(`${name}: ${value}`);
  }
  expectOnly(`clientSecret: ${password}`, "password", password);
  expectOnly(`accessToken: ${password}`, "password", password);
});

// No password or service token: other kinds, like a path, are left to their own tests.
function expectNoSecret(text) {
  const found = detect(text);
  assert.ok(!found.password && !found.service_token, `"${text}" → ${JSON.stringify(found)}`);
}

test("a camelCase name holds a secret's word only where a hump starts it", () => {
  for (const line of [
    "bypassCache: 3600",
    "bypassCache: production-only",
    "compassHeading: 270",
    "hockeyTeam: maple-leafs-roster",
    "monkeyPatch: enabled-for-tests",
    "whiskeyBrand: single-malt-reserve",
    "donkeyKong: barrel-level-one",
  ]) {
    expectNoSecret(line);
  }
});

test("a camelCase name with words after its access token or client secret reads like its snake_case twin", () => {
  for (const line of [
    "accessTokenTtl: 3600",
    "accessTokenLifetime: 86400",
    "accessTokenExpiry: 3600",
    "accessTokenExpiresAt: 1735689600",
    "accessTokenCookieName: access-token-cookie",
    "accessTokenHeader: X-Access-Token",
    "accessTokenEndpoint: /oauth/token",
    "accessTokenUrl: /etc/app/conf/settings.yml",
    "clientSecretName: payments-client-secret",
  ]) {
    expectNoSecret(line);
  }
});

test("a camelCase key name's path, alias or joined words isn't a password", () => {
  for (const line of [
    "privateKey: ./certs/server-private.pem",
    "privateKey: keys/signing-private-key.pem",
    "privateKey: /home/deploy/.ssh/id_ed25519",
    "encryptionKey: alias/app-data-encryption-key",
    "signingKey: release-signing-key-name",
    "storageKey: app-settings-local-v2",
    "stripeKeyRef: copper-meadow-falcon",
    "accessTokenKey: app:authToken",
    "stripeKeyRef: process.settings.openaiApiKeyV2x",
    "nextToken: page-two-cursor",
    "pageToken: second-page",
    "continuationToken: after-item-200",
  ]) {
    expectNoSecret(line);
  }
});

test("a random key under a camelCase key name with a role word is a service token", () => {
  // The camelCase twin of stripe_key_ref: <key>, which is found.
  const key = "Zq7fAkE9" + "mAdE4uP2" + "xK8vN3tR6wB1";
  assert.deepEqual(detect(`stripeKeyRef: ${key}`).service_token, [key]);
});

test("a sentence, a type or a handler after a camelCase name isn't a secret", () => {
  for (const line of [
    "dbPassword: set this in the dashboard first",
    "adminPassword: ask the team lead for it",
    "userPassword: see the vault entry for staging",
    "accessToken: the token you got from the login call",
    "apiKey: paste your key from the settings page",
    "accessToken: string | null",
    "onKeyPress: handleKeyPressEvent",
    'dbPassword: "use the one from the vault"',
    '{"dbPassword": "use the one from the vault"}',
    '{"apiKey": "paste your key here please"}',
  ]) {
    expectNoSecret(line);
  }
});

test("a snake_case site_key in a setter call or an HCL default is still read", () => {
  const recaptcha = "6LcZr8qW" + "AAAAAN3vT6yKp2Lx" + "B9cHd4FsJ7gEa5U";
  const key = "Zr8qWm3N" + "vT6yKp2LxB9cHd4F" + "sJ7gEa5U";
  expectOnly(`config.set("site_key", "${recaptcha}")`, "service_token", recaptcha);
  expectOnly(`variable "site_key" {\n  default = "${recaptcha}"\n}`, "service_token", recaptcha);
  expectOnly(`config.set("website_key", "${key}")`, "service_token", key);
  expectOnly(`config.set("parasite_key", "${key}")`, "service_token", key);
  expectOnly('config.set("site_key", "copper-meadow-falcon-lane")', "password", "copper-meadow-falcon-lane");
});

test("config with camelCase names takes about as long as the same config in snake_case", () => {
  const words = ["copper", "meadow", "falcon", "river", "harbor", "lantern"];
  const names = ["dbPassword", "apiKey", "clientSecret", "accessToken", "cacheKey", "sessionKey", "refreshTokenTtl"];
  const lines = [];
  for (let i = 0; i < 4000; i++) {
    const name = names[i % names.length];
    const value = i % 3 ? `${words[i % 6]}-${words[(i * 7) % 6]}-${i}` : String(i * 37);
    lines.push(i % 2 ? `${name}: ${value}` : `  "${name}": "${value}",`);
  }
  const camel = lines.join("\n");
  const snake = camel.replace(/([a-z])([A-Z])/g, (_m, a, b) => `${a}_${b.toLowerCase()}`);
  const [twin, own] = bestOfPair(
    () => detect(snake),
    () => detect(camel),
    1,
    5,
  );
  // A slowdown a person would notice is over 1.25 times AND over 50 ms more, the project's line for speed. On a 120 KB
  // config both halves have to be past it before this counts as slow.
  const slower = own.wall > 1.25 * twin.wall && own.wall - twin.wall > 50;
  assert.ok(!slower, `camelCase ${own.wall.toFixed(0)} ms, snake_case ${twin.wall.toFixed(0)} ms`);
});

test("Cyrillic and Greek look-alike letters in secret labels cannot hide their values", () => {
  const key = "a8F3kL9mQ2xR7vT4pZ1nB6cY";
  expectCovered("passw\u043erd: hunter2", "password");
  expectCovered("passw\u03bfrd: hunter2", "password");
  expectCovered(`API_K\u0415Y=${key}`, "service_token");
});

test("an API key or token told in a sentence, in English and Spanish, when it looks machine-made", () => {
  const key = "a8F3kL9mQ2xR7vT4pZ1nB6cY";
  for (const text of [
    `my api key is ${key}, why doesn't it work`,
    `the access token is ${key}`,
    `my token is ${key}`,
    `the client secret was ${key}.`,
    `el token es ${key}, ayúdame con el error 401`,
    `mi token de acceso es ${key}`,
  ]) {
    expectOnly(text, "password", key);
  }
  for (const text of [
    "the API key is in the header",
    "the token is expired",
    "the token is JWT-based",
    "my API key is not working",
    "the token is generated by the server",
    "the token is 2024-10-12T10:00:00Z in the logs",
    "the token is abc123 in the tutorial",
    "el token es inválido desde ayer",
    "the token is 0x1f9840a85d5af5bf1d1762f925bdaddc4201f984 on the block explorer",
  ]) {
    expectNone(text);
  }
  // A key with its own kind is reported as that kind only.
  expectOnly(`my github token is ghp_${key}Tq8vR2mXz4Lp`, "github_token");
  expectOnly("the token is eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ4In0.4pcPyMD09olPSyXnrXCjTwXyr4Bsez", "jwt");
});

test("a password told as “my password's …”, “my password, it's …” or “I changed my password to …”, in English and Spanish", () => {
  for (const [text, value] of [
    ["the password's Pumpkin_88", "Pumpkin_88"],
    ["my password’s Marigold#7", "Marigold#7"],
    ["I keep forgetting my password, it's Marigold#7", "Marigold#7"],
    ["my wifi password, it is bluecat77", "bluecat77"],
    ["I changed my password to bluecat77 yesterday", "bluecat77"],
    ["I set the wifi password to bluecat77", "bluecat77"],
    ["reset my email password to Rosebud1987", "Rosebud1987"],
    ["olvidé mi contraseña, es Margarita#7", "Margarita#7"],
    ["cambié mi contraseña a gatoazul77", "gatoazul77"],
    ["cambié la clave del wifi por Gato2024", "Gato2024"],
  ]) {
    expectOnly(text, "password", value);
  }
  for (const text of [
    "my password's been changed twice this week",
    "my password's too short apparently",
    "my password, it's too long to remember",
    "my password, it's not working since Monday",
    "I changed my password to something stronger",
    "set the password to expire every 90 days",
    "reset the password to the default and try again",
    "set the pin to GPIO17 and the pin to HIGH",
    "remember, the password's 8-16 characters",
    "your password, it's case-sensitive",
    "I changed my password to one-time use",
    "cambié mi contraseña a una más segura",
    "cambié la contraseña por otra",
  ]) {
    expectNone(text);
  }
});

test("dates of birth written year first with slashes or dots, or as 12-Apr-1987, and Spanish “F. nac.”", () => {
  for (const [text, value] of [
    ["DOB: 1987/04/12", "1987/04/12"],
    ["born on 1987.04.12", "1987.04.12"],
    ["my date of birth is 12-Apr-1987", "12-Apr-1987"],
    ["born 3-mar-1962 in Leeds", "3-mar-1962"],
    ["DOB 12-APR-87", "12-APR-87"],
    ["F. nac.: 12/04/1987", "12/04/1987"],
    ["f. nac. 1987/04/12", "1987/04/12"],
    ["fecha de nacimiento: 1987/04/12", "1987/04/12"],
  ]) {
    expectOnly(text, "date_of_birth", value);
  }
  for (const text of [
    "born in the 1987/88 season",
    "the release on 2024/03/15 was born out of a long sprint",
    "DOB field takes 13-Foo-1987",
    "born 45-Apr-1987",
  ]) {
    expectNone(text);
  }
  // Each one still shortens to its month and year.
  const { detect: find, generalize } = globalThis.Clotr;
  for (const [text, general] of [
    ["DOB: 1987/04/12", "DOB: April 1987"],
    ["born on 1987.04.12", "born on April 1987"],
    ["born 12-Apr-1987", "born April 1987"],
  ]) {
    assert.equal(generalize(text, find(text), "en-US"), general);
  }
});

test("an SSN with sound-alikes like “fore”, “won”, “too” or “ate” in it, when an SSN label names it", () => {
  for (const text of [
    "my ssn is fore five six seven eight nine one two three",
    "my ssn is four five six seven eight nine won too three",
    "my social security number is fore fiv sicks seve ate nien won too thre",
    "my social security number is fore fiv sicks 78 nien won too three",
    "SSN: 456 78 nien won too three",
  ]) {
    assert.ok(detect(text).us_ssn, `${text} → ${JSON.stringify(detect(text))}`);
  }
  // The label doesn't make just any run an SSN: it still needs an SSN's nine digits and shape.
  for (const text of [
    "my ssn is too long to type out, won't fit",
    "my ssn is four five six seven eight won too",
    "my ssn is nine ate seven six five four three too won",
    // Without the label, sound-alikes read as loosely as before.
    "the scores were four five six seven eight nine won too three",
    "fore five six seven eight nine one two three",
  ]) {
    assert.equal(detect(text).us_ssn, undefined, `${text} → ${JSON.stringify(detect(text))}`);
  }
});

test("Spanish insurance policy and health insurance numbers are insurance IDs, not phone numbers", () => {
  for (const [text, value] of [
    ["mi número de póliza es 4402-778-19", "4402-778-19"],
    ["número de póliza 4402-778-19", "4402-778-19"],
    ["Póliza: 88123456", "88123456"],
    ["número de seguro médico: W482913765", "W482913765"],
    ["mi número del seguro médico es 482913765", "482913765"],
  ]) {
    expectOnly(text, "insurance_id", value);
  }
  for (const text of [
    "la póliza 2024-2025 cubre todo",
    "mi seguro médico cubre 80000 pesos al año",
    "¿qué número de póliza necesito para el seguro del coche?",
  ]) {
    expectNone(text);
  }
});

// "º" is the ordinal sign of Spanish "n.º" and "nº" ("número"), and reading text the way Clotr does turns it
// into a plain "o".
test("a Spanish ID label followed by “n.º” or “nº” still reads its number", () => {
  for (const [text, id, value] of [
    ["Pasaporte n.º XDA123456", "passport", "XDA123456"],
    ["Pasaporte nº XDA123456", "passport", "XDA123456"],
    ["DNI n.º 30571264", "national_id", "30571264"],
    ["historia clínica n.º 4829137", "medical_record", "4829137"],
    ["número de afiliado n.º 15234987", "insurance_id", "15234987"],
    ["Póliza n.º 88123456", "insurance_id", "88123456"],
    ["Póliza nº 88123456", "insurance_id", "88123456"],
  ]) {
    expectOnly(text, id, value);
  }
  expectNone("el pasaporte no lo encuentro, ¿qué hago?");
  expectNone("¿El DNI n.º es obligatorio en el formulario?");
});

test("a US routing number after its Spanish name is a bank number, not a phone number", () => {
  expectOnly("número de ruta 021000021 y cuenta 778899001122", "bank_account");
  assert.deepEqual(detect("mi número de ruta es 021000021").bank_account, ["021000021"]);
  assert.deepEqual(detect("número de ruta bancaria: 011000015"), { bank_account: ["011000015"] });
  // A wrong check digit isn't a routing number.
  assert.equal(detect("número de ruta 021000022").bank_account, undefined);
  expectNone("¿Dónde encuentro el número de ruta en un cheque?");
});

test("the key, password, birth date, SSN, policy and routing labels above grow linearly on hostile text", () => {
  const detectOnly = (text) => globalThis.Clotr.detect(text);
  assertLinear(
    detectOnly,
    (u, n) => u.repeat(n),
    [
      "API key: ",
      "api key is ",
      "token de acceso es ",
      "my password's ",
      "my password, it's ",
      "changed my password to ",
      "cambié mi contraseña a ",
      "PASSWORD=\n",
      "born 12-Apr-",
      "F. nac. 1987/",
      "my ssn is fore ",
      "won too ",
      "número de póliza ",
      "Póliza n.º ",
      "número de ruta ",
    ],
    250,
  );
});

// The readings and phrasings Cover it has to hide whole.
test("passwords with punctuation, wrapped and escaped keys, and the other password phrasings grow linearly on hostile text", () => {
  const detectOnly = (text) => globalThis.Clotr.detect(text);
  assertLinear(
    detectOnly,
    (u, n) => u.repeat(n),
    [
      "password: a!",
      'my password is "a ',
      "password: a-\n",
      "AKIA4HPQ7X\n",
      "AKIA4HPQ7X=\n",
      "sk_live_51Hq7Lw2Xc\\\n",
      "\\nAKIA",
      "card number\n4539\n",
      "4539 1488\n",
      "Mein Passwort ist ",
      "login is a and it's ",
      "use a1 as the password ",
      "user a pass ",
      "mysql -p",
      "<input type=password ",
      "<input ",
      "<password>a",
      "ConvertTo-SecureString '",
      "| password |\n|---|\n",
      "|---|\n",
    ],
    250,
    3,
  );
});

test("other languages' passwords, CSV columns, commands and named settings grow linearly on hostile text", () => {
  const detectOnly = (text) => globalThis.Clotr.detect(text);
  assertLinear(
    detectOnly,
    (u, n) => u.repeat(n),
    [
      "senha ",
      "senha a ",
      "parolă ",
      "parola mea ",
      "la parola ",
      "пароль это ",
      "kata sandi saya ",
      "password di ",
      "mdp ",
      "密码是",
      "パスワード ",
      "a,password\n",
      "x,y\n",
      '"a","',
      "curl ",
      "curl -u ",
      "sshpass -p ",
      "docker login ",
      "redis-cli ",
      "redis-cli -h cache.example -p 6379 -a ",
      "docker login --username alice -p ",
      "mongosh --host db.example -p ",
      "-storepass ",
      "net use /user:a ",
      "define('password', ",
      '<add key="password" ',
      "<a ",
      'variable "password" {',
      "password: |\n",
      "auth=(",
      "IDENTIFIED BY ",
      "Authorization ",
      "the code 482913 ",
      "AAAAAAAAAAAAAAAAAAAAA",
      "PrivateKey = ",
    ],
    300,
  );
});

test("Azure primary key credential-shape checks grow linearly on repeated labels", () => {
  const sample = "Primary key: RjN3QnZ5TUt2VjJ4cEw0" + "c1Y4Z0pOQkY3dHd1R2x5 \n";
  const duplicate = "Postgres says duplicate primary key: eccbc87e4b5ce2fe28308fd9f2a7baf3 \n";
  assertLinear(
    (text) => globalThis.Clotr.detect(text),
    (unit, n) => unit.repeat(n),
    [sample, duplicate],
    100,
  );
});
