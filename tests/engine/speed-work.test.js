// Growth tests on a count of work (tests/work.js) instead of the clock. The meter keeps V8's block counting on,
// so no clock test goes in this file.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const { assertWorkLinear, onWorkClock, work } = require("../work.js");
const test = require("node:test");
const assert = require("node:assert/strict");

// ---------- Service tokens ----------
// The service-token growth tests from tests/engine/api-tokens.test.js on a count of work (tests/work.js). The clock checks
// stay there too, since the provider rules are one regex and a count can't see backtracking inside one regex run.
{
  const { MARKERS, contextUnits } = require("../service-token-units.js");

  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;
  const serviceTokens = Clotr.PATTERNS.find((p) => p.id === "service_token").find;
  // About n characters of the unit repeated.
  const fill = (unit, n) => unit.repeat(Math.ceil(n / unit.length));

  // The same letters and digits on every run, so a slow case stays slow.
  let seed = 20261101;
  const random = (set, n) => {
    let s = "";
    for (let i = 0; i < n; i++) s += set[(seed = (seed * 1103515245 + 12345) % 2147483648) % set.length];
    return s;
  };

  test("a provider rule's marker repeated over and over makes linear work", () => {
    assertWorkLinear(serviceTokens, fill, MARKERS, 6000);
  });

  test("the context-checked provider rules make linear work", () => {
    assertWorkLinear(serviceTokens, fill, contextUnits(random), 6000);
  });

  test("a long run of a provider's marker does not hide a later token, and Cover it finishes", () => {
    const token = `ghp_${random("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 36)}`;
    const text = `${"pypi-AgENdGVzdC5weXBpLm9yZw".repeat(15171)}\nmy token is ${token}`;
    const heapBefore = process.memoryUsage().heapUsed;
    // On the stand-in clock, so only too much reading can cut the scan short, never a busy machine.
    const found = onWorkClock(() => Clotr.detect(text));
    assert.ok(!found.truncated, "the scan ran out of time");
    assert.ok(
      found.some((r) => r.id === "github_token" && r.matches.includes(token)),
      "the token after the run was missed",
    );
    const out = Clotr.redact(text, found);
    assert.ok(!out.includes(token.slice(4)), "Cover it left the token");
    assert.ok(process.memoryUsage().heapUsed - heapBefore < 512 * 2 ** 20, "Cover it held on to too much memory");
  });
}

// ---------- Saved words ----------
// The saved words' growth tests from tests/engine/vault.test.js, on a count of work (tests/work.js) instead of the
// clock. The meter keeps V8's block counting on, which slows the engine more on bigger input, so the clock tests stay
// in their own file. The vault's regexes are bounded or read one phrase at a time, so a slowdown there is a pass or a
// loop too many, which the count sees on any machine.
{
  require("../load-engine.js")("rules", "detect", "decide");

  const C = globalThis.Clotr;
  const SALT = "s4lt";
  const saved = (type, phrase) => C.wordEntry(SALT, type, phrase);

  function withVault(entries, fn) {
    C.setVault({ salt: SALT, entries });
    try {
      fn();
    } finally {
      C.setVault(null);
    }
  }

  // patterns.js keeps the vault's finds for the last text it read, so setting the vault again drops them.
  function detectAfresh(entries, text) {
    C.setVault({ salt: SALT, entries });
    return C.detect(text);
  }

  const assertLinear = (fn, makeInput, units, n) => assertWorkLinear(fn, makeInput, units, n, undefined, [__filename]);

  test("vault words stay linear on long hostile text", () => {
    const bs = "\\";
    const entries = [
      saved("my_name", "Ann Lee Smith Jones"),
      saved("employer", "Acme Corp."),
      saved("my_name", "王小明"),
      saved("my_name", "@ann"),
    ];
    C.setVault({ salt: SALT, entries });
    try {
      // Each unit is repeated to about 2.5 KB and 10 KB, inside one of detect()'s windows.
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        [
          "a&",
          "Ann.",
          "a.!+",
          `${bs}nAnn `,
          "我叫王小明",
          "ก่",
          "e\u0301",
          "a\u0301\u0301\u0301",
          "a-",
          "a_b.",
          "%20a",
          `${bs}u0041`,
          "%C3%A9",
          "@a ",
          "Corp ",
          "a+",
          "Ann社",
        ],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("300 KB of Chinese or Japanese with saved words is scanned whole: a word and an email at the end are found", () => {
    const email = ["bob.jones", "example.com"].join("@");
    const entries = [saved("employer", "Acme"), saved("my_name", "王小明"), saved("employer", "株式会社日立製作所")];
    for (const unit of ["今日はとても良い天気ですね。", "我们今天去公园散步然后吃饭"]) {
      const text = `${unit.repeat(Math.ceil(100_000 / unit.length))}我叫王小明。${email}`;
      assert.ok(new TextEncoder().encode(text).length >= 300_000);
      withVault(entries, () => {
        C.detect.forget();
        // On the stand-in clock, so only too much reading can cut the scan short, never a busy machine.
        const found = onWorkClock(() => C.detect(text));
        assert.ok(!found.truncated, "scan cut short");
        assert.ok(found.some((r) => r.id === "email"));
        assert.ok(found.some((r) => r.id === "my_name" && r.matches.includes("王小明")));
      });
    }
    withVault(entries, () =>
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["今日はとても良い天気ですね。", "我们今天去公园散步然后吃饭", "a社", "王小明a"],
        25_000,
      ),
    );
  });

  test("reading entities and tags for vault words stays linear on long hostile text", () => {
    const entries = [saved("my_name", "Ann Lee Smith Jones"), saved("my_name", "王小明")];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["<a", "<a ", "<b>Ann", "&nbsp;", "&#1234567", "&#x41;", "&eacute;a", "&abcdefgh", "a<b&&c>", "<王>"],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("reading the pieces of joined words for vault words stays linear on long hostile text", () => {
    const entries = [saved("my_name", "Ann Lee Smith Jones"), saved("employer", "Initech")];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["aB", "a1", "a_", "a.b1C", "Ann", "1a-", "x'Y", "éB"],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("looking for saved ID formats in escaped text stays linear on long hostile text", () => {
    const entries = [
      { kind: "shape", type: "my_id", shape: "@@-####" },
      { kind: "shape", type: "my_id", shape: "### ### ###" },
      { kind: "shape", type: "my_id", shape: "@@ ####", near: ["case"] },
    ];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["%22AB-1234", "AB%201234 ", "1+", "%201", "case AB+12", "<b>1 ", "&nbsp;12"],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("reading a space or a middle dot inside a saved Chinese, Japanese or Korean name stays linear", () => {
    const entries = [saved("my_name", "山田 太郎"), saved("my_name", "ジョン・スミス"), saved("my_name", "Ann Lee")];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["山 ", "ジ・", "山・ ", "김 ", "a・", "・ ", "山田 太郎・"],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("reading apostrophes inside saved words stays linear on long hostile text", () => {
    const entries = [saved("my_name", "O'Brien Lee"), saved("employer", "Shell")];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["a'", "O'B", "a'll", "a`", "a´b ", "'"],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("reading marks between saved words stays linear on long hostile text", () => {
    const entries = [saved("my_name", "Ann Lee Smith Jones"), saved("my_name", "Bo Li")];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["a**", "a,", "Ann/", "*a* ", "a. ", "a|||||", "Bo,Li,", "a!?.,;"],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("reading text in the wrong encoding stays linear on long hostile text", () => {
    const entries = [saved("my_name", "José García Lee Ann"), saved("my_name", "Zoë")];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["Ã©", "Ã", "Ãa", "â€™", "ð", "Â©Â", "é’", "Ã©a "],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });

  test("reading Korean particles after a saved name stays linear on long hostile text", () => {
    const entries = [saved("my_name", "김민수"), saved("my_name", "이준")];
    C.setVault({ salt: SALT, entries });
    try {
      assertLinear(
        (text) => detectAfresh(entries, text),
        (u, n) => u.repeat(Math.ceil(n / u.length)),
        ["이나", "김 민수가", "이 ", "가", "이 준이나"],
        2500,
      );
    } finally {
      C.setVault(null);
    }
  });
}

// ---------- Short backup code lists at a seam ----------
// Each code in a list is its own match, so a paste packed with short labelled lists has thousands of matches a
// window. The seam check between windows must look them up by place, not compare every pair. Windows have a fixed
// size, so that cost grew with the paste but read far too much; a text like this one ran out of time.
{
  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;
  // The same digits on every run.
  let seed = 20261130;
  function digits(n) {
    let out = "";
    for (let i = 0; i < n; i++) out += String((seed = (seed * 1103515245 + 12345) % 2147483648) % 10);
    return out;
  }
  // About n characters of three-code lists, each under its own label.
  function packedLists(unit, n) {
    let out = "";
    while (out.length < n) out += `${unit}\n${digits(8)}\n${digits(8)}\n${digits(8)}\n\n`;
    return out;
  }
  // A made-up key id, built from pieces.
  const KEY = ["AKIA", "4HPQ7XZ2", "R6TWLJ3N"].join("");

  test("a key after 160 KB of short backup code lists is found, and Cover it hides it", () => {
    const text = `${packedLists("Backup codes:", 160 * 1024)}\naws_access_key_id = ${KEY}\n`;
    // On the stand-in clock, so only too much reading can cut the scan short, never a busy machine.
    const found = onWorkClock(() => Clotr.detect(text));
    assert.ok(!found.truncated, "the scan ran out of time");
    assert.ok(
      found.some((result) => result.id === "aws_access_key" && result.matches.includes(KEY)),
      "the key after the lists was missed",
    );
    assert.ok(!Clotr.redact(text, found).includes(KEY), "Cover it left the key");
  });
}

// ---------- Tokens of many lengths at a seam ----------
// The seam check reads a zone's pieces of one length only when the window has many matches of that length. A log of
// bearer tokens of many lengths has few of each, so reading pieces for every length cost far more than a search a
// token. Here the check reads no more for many lengths than for one.
{
  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;
  // The same letters on every run.
  let seed = 20261201;
  function letters(set, n) {
    let out = "";
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      out += set[(seed >>> 16) % set.length];
    }
    return out;
  }
  const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const HEADER = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
  // A made-up JWT whose note is noteLength long.
  function token(noteLength) {
    const claims = { sub: letters("0123456789", 10), note: letters(ALNUM, noteLength) };
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return [HEADER, payload, letters(`${ALNUM}-_`, 43)].join(".");
  }
  // About n characters of an API log, a request a line, each with a bearer token.
  function tokenLog(noteLengthOf, n) {
    let out = "";
    for (let line = 0; out.length < n; line++) {
      const minute = String(line % 60).padStart(2, "0");
      out += `2026-11-30T10:${minute}:00Z GET /api/items 200 ${line % 900}ms auth=Bearer ${token(noteLengthOf(line))}\n`;
    }
    return out;
  }

  test("a 100 KB log of bearer tokens of many lengths reads no more than one of a single length", () => {
    Clotr.detect(tokenLog(() => 40, 50 * 1024));
    const manyLengths = tokenLog((line) => 10 + ((line * 37) % 150), 100 * 1024);
    const oneLength = tokenLog(() => 85, 100 * 1024);
    let found = [];
    const many = work(() => (found = Clotr.detect(manyLengths)));
    const one = work(() => Clotr.detect(oneLength));
    assert.ok(new Set(found[0].matches.map((match) => match.length)).size > 100, "the log lost its many lengths");
    assert.ok(many.chars <= one.chars * 1.15, `many lengths read ${many.chars} characters, one length ${one.chars}`);
  });
}
