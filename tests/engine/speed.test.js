// Speed limits on the clock: inputs that once took seconds in one step the scan's time limit can't stop.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const { COUNTED, meter, assertCounted } = require("../work-child.js");
const work = meter(); // in the counting child, before the engine, so the meter counts its steps
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const crypto = require("node:crypto");

// ---------- The first Hide it ----------
// The first Hide it on a long paste with a saved word inside thousands of longer words, through the engine bundle
// the apps load. Each longer word that starts with the saved word has its edge read, and that read used to clean
// the whole text first (about a second's worth on a slow machine), even where the letter after the word is a plain
// one cleaning keeps as it is. 1.6.1's host took about 30 ms here.
{
  const { build } = require("../../tools/engine-bundle.js");

  const SALT = "0123456789abcdef0123456789abcdef";
  // Made up: a saved word, and a longer word that starts with it.
  const WORD = ["Rose", "wood"].join("");
  const COPIES = 20000;

  // A fresh engine for each try, so each try's Hide it is a first one.
  function hostEngine(bundle) {
    const context = vm.createContext({});
    vm.runInContext(bundle, context, { filename: "clotr-engine.js" });
    const host = vm.runInContext("ClotrHost.call", context);
    return (method, ...args) => {
      const answer = JSON.parse(host(JSON.stringify({ method, args })));
      if (answer.error) throw new Error(`${method}: ${answer.error}`);
      return answer.result;
    };
  }

  // About 1 MB with an accent in it, so the text does need cleaning somewhere.
  function longPaste(copies = COPIES) {
    const filler = " lorem ipsum café dolor sit amet ";
    const pieces = [`Meet at ${WORD} now.`];
    for (let i = 0; i < copies; i++) pieces.push(`${WORD}land${filler}`);
    return pieces.join(" ");
  }

  // The limit is 150 ms. On a 4-core cloud container with Node 22, 1.6.1's host takes about 30 ms for the first Hide
  // it on this text, and the engine before this fix 330 to 400 ms. 150 ms leaves room for a slow or busy machine.
  const LIMIT_MS = 150;

  test("a first Hide it on a long paste with a saved word inside thousands of longer words stays fast", () => {
    const bundle = build().text;
    const text = longPaste();
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const call = hostEngine(bundle);
      call("init", { salt: SALT });
      const fp = call("fingerprintFor", "watch_list", WORD);
      call("init", { salt: SALT, vault: [{ kind: "word", type: "watch_list", fp, words: 1 }] });
      const ids = call("check", text, { app: "chatgpt" }).findings.map((f) => f.id);
      assert.equal(ids.length, 1, "the saved word is found");
      const started = performance.now();
      const out = call("redact", text, ids);
      best = Math.min(best, performance.now() - started);
      assert.ok(!out.includes(`${WORD} now`), "the word on its own is hidden");
      assert.equal(out.split(`${WORD}land`).length - 1, COPIES, "every longer word stays");
    }
    assert.ok(best < LIMIT_MS, `the first Hide it took ${Math.round(best)} ms (limit ${LIMIT_MS} ms)`);
  });

  // The meter can't see into the bundle's vm context, so this reads the engine's own files in the counting child, where
  // 4 times the copies may make at most WORK_GROWTH times the work. Cleaning the whole text for each longer word grows
  // with the square. Only the counting child declares it, so a plain run skips nothing; the test below runs it there.
  if (COUNTED) {
    test("a first Hide it on thousands of longer words makes linear work", () => {
      require("../load-engine.js")("rules", "detect");
      const C = globalThis.Clotr;
      C.setVault({
        salt: SALT,
        entries: [{ kind: "word", type: "watch_list", fp: C.fingerprint(SALT, "watch_list", WORD), words: 1 }],
      });
      const hide = (text) => C.redact(text, C.detect(text));
      work.assertWorkLinear(hide, (_unit, copies) => longPaste(copies), [WORD], 500, undefined, [__filename]);
    });
  }

  test("a first Hide it on thousands of longer words is counted too", { skip: COUNTED }, () => {
    assertCounted(__filename, ["a first Hide it on thousands of longer words makes linear work"]);
  });
}

// ---------- The second Hide it ----------
// Hide it twice on one long paste, through the engine bundle the apps load. The host hands the engine a new copy
// of the text on every call, so a cache that checks "same text?" with === reads the whole copy each time it looks.
// With a saved word inside thousands of longer words, that was one read of 1 MB per copy, and the second Hide it
// took seconds where 1.6.1 took a blink.
{
  const { build } = require("../../tools/engine-bundle.js");
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");

  const SALT = "0123456789abcdef0123456789abcdef";
  // Made up: a saved word, and a longer word that starts with it.
  const WORD = ["Rose", "wood"].join("");
  const COPIES = 20000;

  // A bare engine with the bundle loaded, spoken to through ClotrHost.call as an app does (JSON in and out, so
  // each call gets its own copy of the text).
  function hostEngine() {
    const context = vm.createContext({});
    vm.runInContext(build().text, context, { filename: "clotr-engine.js" });
    const host = vm.runInContext("ClotrHost.call", context);
    return (method, ...args) => {
      const answer = JSON.parse(host(JSON.stringify({ method, args })));
      if (answer.error) throw new Error(`${method}: ${answer.error}`);
      return answer.result;
    };
  }

  // About 1 MB: the saved word once on its own, then 20,000 longer words that start with it, in text with an
  // accent so the engine also reads a cleaned copy of it.
  function longPaste(copies = COPIES) {
    const filler = " lorem ipsum café dolor sit amet ";
    const pieces = [`Meet at ${WORD} now.`];
    for (let i = 0; i < copies; i++) pieces.push(`${WORD}land${filler}`);
    return pieces.join(" ");
  }

  function timed(fn) {
    const started = performance.now();
    const out = fn();
    return { ms: performance.now() - started, out };
  }

  // The limit is 300 ms. On a 4-core cloud container with Node 22, 1.6.1's host takes about 30 ms for the second
  // Hide it on this text, and the fixed engine about 50 ms (it also reads each longer word's edges, which 1.6.1
  // didn't). 300 ms leaves room for a slow or busy machine, while the old cost was a second and up.
  const LIMIT_MS = 300;

  // An engine with the saved word in its vault.
  function savedWordEngine() {
    const call = hostEngine();
    // The salt goes in first, since the word's fingerprint needs it.
    call("init", { salt: SALT });
    const fp = call("fingerprintFor", "watch_list", WORD);
    call("init", { salt: SALT, vault: [{ kind: "word", type: "watch_list", fp, words: 1 }] });
    return call;
  }

  test("a second Hide it on a long paste with a saved word inside thousands of longer words stays fast", () => {
    const call = savedWordEngine();
    const text = longPaste();
    assert.ok(text.length > 900000 && text.length < 1100000, "about 1 MB");
    const ids = call("check", text, { app: "chatgpt" }).findings.map((f) => f.id);
    assert.equal(ids.length, 1, "the saved word is found");

    const first = timed(() => call("redact", text, ids));
    assert.ok(!first.out.includes(`${WORD} now`), "the word on its own is hidden");
    assert.equal(first.out.split(`${WORD}land`).length - 1, COPIES, "every longer word stays");

    // Best of three: each call hands in a new copy, as an app does.
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const again = timed(() => call("redact", text, ids));
      assert.equal(again.out, first.out, "the second Hide it hides the same");
      best = Math.min(best, again.ms);
    }
    assert.ok(best < LIMIT_MS, `the second Hide it took ${Math.round(best)} ms (limit ${LIMIT_MS} ms)`);
  });

  // A count can't see a whole-text === inside each copy's check, so this one is timed: 4 times the copies may take at
  // most 10 times as long, where a read of the whole text per copy takes 16. Each engine keeps to its own text, so
  // every timed call is a second Hide it.
  test("a second Hide it grows with the number of longer words, not its square", () => {
    const hideAgain = (copies) => {
      const call = savedWordEngine();
      const text = longPaste(copies);
      const ids = call("check", text, { app: "chatgpt" }).findings.map((f) => f.id);
      call("redact", text, ids);
      return () => call("redact", text, ids);
    };
    const slow = grewEveryTime(
      () => bestOfPair(hideAgain(COPIES / 4), hideAgain(COPIES), 4, 3),
      (s, b) => grewMoreThan(s, b, 10),
    );
    assert.equal(slow, null, `the second Hide it took ${slow?.map((m) => m.wall.toFixed(1)).join(" ms and ")} ms`);
  });
}

// ---------- Spaced emails, long dashes and seed lists ----------
{
  require("../load-engine.js")("rules", "detect");
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");

  const Clotr = globalThis.Clotr;

  function scan(text) {
    Clotr.detect.forget();
    return Clotr.detect(text);
  }

  // An email written out with words ("john at gmail dot com") is found across any run of spaces, and its fingerprint
  // folds the spaces away. Each space in a long run that isn't followed by "at", "@" or a dot was tried as the start
  // of one again, so 2 × 37,500 spaces took about a second to fingerprint and 2 × 150,000 about 45.
  test("an email spelled out across long runs of spaces fingerprints in linear time", () => {
    for (const gap of [" ", "\t"]) {
      const make = (n) => `john${gap.repeat(n)}at gmail${gap.repeat(n)}dot com`;
      const small = make(10000);
      const big = make(40000);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => Clotr.normalize("email", small),
            () => Clotr.normalize("email", big),
            1,
            3,
          ),
        (s, b) => grewMoreThan(s, b, 10),
      );
      assert.equal(slow, null, `${JSON.stringify(gap)}: time grew too much for 4× the input`);
    }
    assert.equal(
      Clotr.normalize("email", `john${" ".repeat(50)}at gmail${"\t".repeat(50)}dot com`),
      "email:john@gmail.com",
    );
    assert.equal(Clotr.normalize("email", "john (at) gmail [dot] com"), "email:john@gmail.com");
    assert.equal(Clotr.normalize("email", "john @ gmail . com"), "email:john@gmail.com");
    // A separator right after another one's spaces is still folded on its own, as before.
    assert.equal(Clotr.normalize("email", "ann @ (at) gmail . (dot) com"), Clotr.normalize("email", "ann@@gmail..com"));
  });

  // A Markdown table's second line is a row of dashes, and the password-table reader tested the line under every line
  // with a "|" in it with one pattern whose dashes could be split three ways. A long line of dashes that ended in
  // anything else ("------ end of report") took time growing with the cube of its length: 2,000 dashes took about 2
  // seconds, 3,000 about 8 and 4,000 about 19.
  test("a long line of dashes under a table's header is read in a moment", () => {
    const password = "Tr0ub4dor" + "&3x";
    const dashes = (n) => `| user | password |\n${"-".repeat(n)} end of report\n| bob | ${password} |`;
    // 4 times the dashes may take at most 10 times as long, where the cube takes 64 times.
    const slow = grewEveryTime(
      () =>
        bestOfPair(
          () => scan(dashes(750)),
          () => scan(dashes(3000)),
          4,
          3,
        ),
      (s, b) => grewMoreThan(s, b, 10),
    );
    assert.equal(slow, null, "time grew too much for 4× the dashes");
    // A fixed limit as well, as a backstop.
    const text = dashes(3000);
    const started = performance.now();
    scan(text);
    const spent = performance.now() - started;
    assert.ok(spent < 1000, `3,000 dashes took ${spent.toFixed(0)} ms`);
    // A real table under its dash line is still read.
    const table = `| user | password |\n|------|----------|\n| bob | ${password} |`;
    assert.ok(Clotr.redact(table, scan(table)).indexOf(password) < 0, "the table's password survived Cover it");
  });

  const WORDS = require("../load-engine.js")
    .source("rules")
    .match(/const BIP39 = new Set\(\s*`([\s\S]*?)`/)[1]
    .trim()
    .split(/\s+/);

  // A seed phrase made the standard way from random entropy, so its last word carries the real checksum.
  function makeSeed(bytes) {
    const hash = crypto.createHash("sha256").update(bytes).digest();
    const bits =
      [...bytes].map((b) => b.toString(2).padStart(8, "0")).join("") +
      hash[0]
        .toString(2)
        .padStart(8, "0")
        .slice(0, (bytes.length * 8) / 32);
    return bits.match(/.{11}/g).map((b) => WORDS[parseInt(b, 2)]);
  }

  // Under a seed label each window of a run of list words is checked against its checksum, and each check built a
  // bit string, several arrays and a fresh hash state, so a 38 KB labelled run took about 9 times as long as the same
  // words without a label.
  test("a labelled run of list words costs not much more than an unlabelled one", () => {
    const parts = [];
    for (let i = 0, length = 0; length < 38000; i++) {
      parts.push(WORDS[(i * 7919) % WORDS.length]);
      length += parts[i].length + 1;
    }
    const list = parts.join(" ");
    const labelled = `my seed phrase backup: ${list}`;
    const plain = `my shopping notes, a: ${list}`;
    assert.ok(labelled.length <= Clotr.DETECT_WINDOW_CHARS);
    const slow = grewEveryTime(
      () =>
        bestOfPair(
          () => scan(plain),
          () => scan(labelled),
          1,
          3,
        ),
      (p, l) => grewMoreThan(p, l, 4),
    );
    assert.ok(!slow, `a labelled run took ${slow?.map((m) => m.wall.toFixed(1)).join(" against ")} ms`);
  });

  // The faster checksum still agrees with a standard SHA-256: a valid phrase of every length is found, and the hash
  // matches Node's on inputs of many lengths.
  test("the seed checksum agrees with a standard SHA-256", () => {
    for (const n of [12, 15, 18, 21, 24]) {
      for (let k = 0; k < 40; k++) {
        const phrase = makeSeed(crypto.randomBytes((n * 32) / 24));
        assert.ok(
          scan(`my seed phrase: ${phrase.join(" ")}`).some((r) => r.id === "crypto_secret"),
          `a valid ${n}-word phrase wasn't found`,
        );
      }
    }
    for (let k = 0; k < 2048; k++) {
      const input = Buffer.from(String(k).repeat(k % 70));
      assert.equal(
        Buffer.from(Clotr.sha256Bytes(input)).toString("hex"),
        crypto.createHash("sha256").update(input).digest("hex"),
      );
    }
  });
}

// ---------- Link passwords shaped like code ----------
// A link password shaped like code: many names joined by dots, arrows, colons, brackets or braces, ending in a
// character a name can't hold. A pattern that could read each name two ways once took time that doubled with
// every name, so one 106-character line froze the chat tab for 13 seconds.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");

  // ---------- Long code-shaped passwords ----------

  const JOINS = [".A", "->B", ":A", "[B]", "{B}", ".DB"];
  const NAMES_THAT_FROZE = 26;
  // A line takes about a millisecond, so this leaves room for a slow machine and still catches the doubling.
  const ONE_LINE_MS = 500;

  function chainLine(join, names) {
    return `DATABASE_URL=postgres://app:$A${join.repeat(names)}!@localhost:5432/app`;
  }

  function timeOnce(fn) {
    globalThis.Clotr.detect.forget?.();
    const started = performance.now();
    fn();
    return performance.now() - started;
  }

  test("a link password of 26 joined names reads in well under a second", () => {
    for (const join of JOINS) {
      const line = chainLine(join, NAMES_THAT_FROZE);
      const ms = timeOnce(() => detect(line));
      assert.ok(ms < ONE_LINE_MS, `${line}: ${ms.toFixed(0)} ms`);
    }
  });

  test("a long code-shaped link password reads in linear time", () => {
    for (const join of JOINS) {
      const small = chainLine(join, 1000);
      const big = chainLine(join, 16000);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => detect(small),
            () => detect(big),
          ),
        (s, b) => grewMoreThan(s, b, 32),
      );
      const ratio = slow ? (slow[1].wall / slow[0].wall).toFixed(1) : "";
      assert.ok(!slow, `a password of ${JSON.stringify(join)} names: time grew ${ratio}× for 16× the names`);
    }
  });
}

// ---------- Padded backup labels ----------
// A backup label line, then a long run of spaces or tabs, then one more word, as in a fixed-width export. The label
// line's pattern had five runs of spaces that could each be empty, so a line that almost matched was tried every way
// of splitting its padding: 800 spaces took about 18 seconds.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");

  const LABELS = ["Backup codes", "Recovery codes", "Backup code:", "## Recovery keys", "**2FA codes**", "MFA keys"];
  const AFTER = ["Enabled", "x", "see below", "On", "10 left"];
  // A line takes about a millisecond. 50 ms leaves room for a slow machine and still catches the old growth.
  const ONE_LINE_MS = 50;

  function timeOnce(text) {
    detect.forget?.();
    const started = performance.now();
    const results = detect(text);
    return { ms: performance.now() - started, results };
  }

  test("a backup label padded with spaces or tabs before more text is read in a moment", () => {
    // The engine's first two checks take up to about 150 ms on any text, so warm up twice on a short line.
    for (let i = 0; i < 2; i++) timeOnce(`Backup codes${" ".repeat(10)}Enabled`);
    for (const gap of [" ", "\t"]) {
      for (const spaces of [100, 200, 300, 400, 500, 600, 800]) {
        for (const label of LABELS) {
          const text = `${label}${gap.repeat(spaces)}${AFTER[spaces % AFTER.length]}`;
          const { ms, results } = timeOnce(text);
          assert.ok(ms < ONE_LINE_MS, `${JSON.stringify(label)} and ${spaces} of ${JSON.stringify(gap)}: ${ms} ms`);
          assert.deepEqual(results, [], `${JSON.stringify(label)} and ${spaces} of ${JSON.stringify(gap)} warned`);
        }
      }
    }
  });

  // Each piece of the codes-under-a-label reader, fed a long hostile run: padding inside the label, a table header
  // and dash line padded out, and long code-shaped lines under a label.
  const HOSTILE = [
    (n) => `Backup codes${" ".repeat(n)}x`,
    (n) => `**Backup${" ".repeat(n)}codes${" ".repeat(n)}:${" ".repeat(n)}**${" ".repeat(n)}x`,
    (n) => `## my${" \t".repeat(n)}the${" ".repeat(n)}backup codes x`,
    (n) => `| Backup codes${" ".repeat(n)}x |${" ".repeat(n)}x`,
    (n) => `| Backup codes |\n|${" ---".repeat(n)} x\n| 5821-0937 |`,
    (n) => `Backup codes:\n- ${"ab1c-".repeat(n)}!\n- ${"a1".repeat(n)}`,
    (n) => `Backup codes:\n${"- 58210937\n".repeat(n)}`,
    (n) => `Backup codes:\n${`| ${"a1b2-".repeat(n)} |\n`.repeat(4)}`,
  ];

  test("the codes-under-a-label reader stays linear on long hostile lines", () => {
    for (const make of HOSTILE) {
      const small = make(2000);
      const big = make(8000);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => detect(small),
            () => detect(big),
          ),
        (s, b) => grewMoreThan(s, b, 10),
      );
      const ratio = slow ? (slow[1].wall / slow[0].wall).toFixed(1) : "";
      assert.ok(!slow, `${JSON.stringify(make(2))}: time grew ${ratio}× for 4× the input`);
    }
  });
}
