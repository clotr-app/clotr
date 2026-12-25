// Guard's Git check on staged files that aren't text. Everyday binaries (a translation catalog, a font,
// a compressed stream, a native library, a key store) commit and are read quickly, while a made-up key
// in a binary still stops the commit. Every file here is a stand-in built in the test, and every key is
// made up.
"use strict";
/* global require, process */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const { checkStaged } = require("../apps/guard/lib/commands/commit-check.js");

// ---------- Throwaway repositories ----------

// Git's own variables are dropped, so a test run from inside a hook still makes its own repository.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

function git(cwd, args) {
  return execFileSync("git", args, { cwd, env: ENV, encoding: "utf8", stdio: "pipe" });
}

function withRepo(run) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-binary-finds-")));
  try {
    git(root, ["init", "-q"]);
    git(root, ["config", "user.name", "Guard Test"]);
    git(root, ["config", "user.email", "guard-test@example.invalid"]);
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function stage(repo, name, bytes) {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), bytes);
  git(repo, ["add", "--", name]);
}

function stagedIssues(repo, options = {}) {
  return checkStaged({ cwd: repo, ...options }).issues.map((issue) => `${issue.file} ${issue.kind}`);
}

// ---------- Stand-in binaries ----------

// Bytes of every value from a fixed seed, like compressed data.
function randomBytes(length, seed) {
  let state = seed;
  const bytes = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes[index] = state & 0xff;
  }
  return bytes;
}

// Strings with a NUL after each, the way a catalog or a library keeps them.
function nulJoined(...parts) {
  return Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(`${part}\0`, "latin1"))));
}

// A translation catalog: a message that ends on "password" and the next one, which starts with a code.
const CATALOG = nulJoined(
  Buffer.from("de120495000000000300000000000000", "hex"),
  "open_key() was given an empty password",
  "E901: Plain file has a locked undo file: %s",
  "E902: Line %ld is not in the buffer",
);

// A font: glyph data whose printable bytes run long and mixed.
const FONT = nulJoined(
  Buffer.from("0001000000100100", "hex"),
  "40112&'95",
  "02=MRKLT!PW",
  "}}}}}}}_}uuuuuuuuuuwwwwwwwww^}}}}}}}}}}uuuuuuuuuuuww_wwwwwwww^",
);

// A native library's symbol names, one of them with a "pin" in it.
const LIBRARY = nulJoined(
  Buffer.from("7f454c4602010100", "hex"),
  "fmt_glue<core::pin::Pin<alloc::boxed::Box<std::fs::File, std::alloc::Global>>>",
  "attribute 'case_4417_handling' of 'LineReader' undefined",
);

// A key store's table names, with "password" as one column and a certificate's name after it.
const KEY_STORE = nulJoined("SQLite format 3", "metaData", "password", "sig_key_7ab31f09_be5521470");

test("everyday binaries with random-looking printable runs commit", () => {
  withRepo((repo) => {
    stage(repo, "locale/ca/messages.mo", CATALOG);
    stage(repo, "fonts/Serif-Italic.ttf", FONT);
    stage(repo, "lib/libnative.so", LIBRARY);
    stage(repo, "profile/key4.db", KEY_STORE);
    // Seed 3 holds a run the engine took as a password when read with its neighbours.
    stage(repo, "assets/archive.zip", Buffer.concat([Buffer.from("504b0304", "hex"), randomBytes(1 << 20, 3)]));
    assert.deepEqual(stagedIssues(repo), []);
    assert.deepEqual(stagedIssues(repo, { includePersonalDetails: true }), []);
  });
});

// ---------- Made-up keys in a binary ----------

const KEYS = {
  aws: "key=AKIA4HPQ7XZ2R6TWLJ3N",
  github: "token=ghp_7Rk2QwZ9LmX4vB8nT1cY6pJ3sH5dF0gA2eUi",
  stripe: "token=sk_" + "live_51FakeFakeFake0000aaaaBBBBccccDDDD",
  awsSecret: "aws_secret_access_key=FAKEfakeFAKEfake0000FAKEfake1111FAKEfake",
  pem: `token=${["-----BEGIN", "RSA", "PRIVATE KEY-----"].join(" ")}`,
  postgres: "token=postgres://admin:Tr0ubFakeFake9x@db.internal.example:5432/app",
};

// Each key on its own after a NUL, between random bytes, and in a key store's rows.
const SHAPES = {
  afterNul: (line) => Buffer.concat([Buffer.alloc(1), Buffer.from(`${line}\n`)]),
  amongBytes: (line) => Buffer.concat([randomBytes(4096, 5), Buffer.from(` ${line} `), randomBytes(4096, 7)]),
  keyStore: (line) => nulJoined("SQLite format 3", randomBytes(2048, 11), line),
};

test("a made-up key in a binary still stops the commit, whatever the binary's shape", () => {
  withRepo((repo) => {
    const expected = [];
    for (const [kind, line] of Object.entries(KEYS)) {
      for (const [shape, build] of Object.entries(SHAPES)) {
        stage(repo, `${kind}-${shape}.bin`, build(line));
        expected.push(`${kind}-${shape}.bin`);
      }
    }
    const stopped = new Set(stagedIssues(repo).map((issue) => issue.split(" ")[0]));
    assert.deepEqual(
      expected.filter((file) => !stopped.has(file)),
      [],
    );
  });
});

test("a made-up SSN in a binary stops a personal-details commit only", () => {
  withRepo((repo) => {
    stage(repo, "export.bin", SHAPES.afterNul("SSN: 123-45-6789"));
    assert.deepEqual(stagedIssues(repo), []);
    assert.deepEqual(stagedIssues(repo, { includePersonalDetails: true }), ["export.bin us_ssn"]);
  });
});

// ---------- Card numbers in a binary ----------

// The stand-in font with runs of digits, some of which pass the card check, as glyph data does.
const DIGIT_FONT = nulJoined(
  FONT,
  "40112&'4242424242424242",
  "'&7 67676767676767",
  "7'4111111111111111&'",
  "5555555555554444",
  "%&5105105105105100'",
);

test("a card number in a binary stops the commit when something shows it's a card", () => {
  withRepo((repo) => {
    const cards = {
      "shop.sqlite": nulJoined("SQLite format 3", "card_number", "4242424242424242"),
      "shop.db": nulJoined("SQLite format 3", randomBytes(2048, 11), "4242424242424242"),
      "spaces.bin": SHAPES.afterNul("4242 4242 4242 4242"),
      "dashes.bin": SHAPES.amongBytes("4242-4242-4242-4242"),
      "amex.bin": SHAPES.afterNul("3782 822463 10005"),
      "setting.bin": SHAPES.afterNul("card_number=4242424242424242"),
      "among.bin": SHAPES.amongBytes("card_number=4242424242424242"),
      "json.bin": SHAPES.afterNul('{"card":{"brand":"visa","number":"4242424242424242"}}'),
      "camel.bin": SHAPES.afterNul('"customerCardNumber": "4242424242424242"'),
      "upper.bin": SHAPES.afterNul("CREDITCARD 4242424242424242"),
      "brand.bin": SHAPES.afterNul("Visa 4242424242424242"),
      "short.bin": SHAPES.afterNul("cc_number=4242424242424242"),
      "font.ttf": Buffer.concat([DIGIT_FONT, Buffer.from("card_number=4242424242424242\0")]),
    };
    for (const [name, bytes] of Object.entries(cards)) stage(repo, name, bytes);
    const expected = Object.keys(cards).map((name) => `${name} credit_card`);
    assert.deepEqual([...new Set(stagedIssues(repo))].sort(), expected.sort());
  });
});

// A tar with one file in it, the way `tar -cf` writes one.
function tarOf(name, text) {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write("ustar\0", 257);
  return Buffer.concat([header, Buffer.from(text), Buffer.alloc(1024)]);
}

test("a card number in a tar stops the commit however far its card word is", () => {
  withRepo((repo) => {
    const card = "4242424242424242";
    stage(repo, "orders.tar", tarOf("orders.csv", `order,name,card\n1001,Sam,${card}\n`));
    stage(repo, "note.tar", tarOf("note.txt", `card for the trip we take next summer to the coast ${card}\n`));
    const expected = ["note.tar credit_card", "orders.tar credit_card"];
    assert.deepEqual([...new Set(stagedIssues(repo))].sort(), expected);
  });
});

// A ZIP with one file stored in it uncompressed, the way `zip -0` writes one.
function zipOf(name, text) {
  const header = Buffer.alloc(30);
  header.write("PK\x03\x04", 0, "latin1");
  header.writeUInt32LE(text.length, 18);
  header.writeUInt32LE(text.length, 22);
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, Buffer.from(name), Buffer.from(text), Buffer.alloc(64)]);
}

test("a card number in a ZIP stops the commit when its heading is on the row above", () => {
  withRepo((repo) => {
    stage(repo, "orders.zip", zipOf("orders.csv", "order,name,card\n1001,Sam,4242424242424242\n"));
    assert.deepEqual([...new Set(stagedIssues(repo))], ["orders.zip credit_card"]);
  });
});

test("runs of digits in a font, or after a word that only looks like card, commit", () => {
  withRepo((repo) => {
    stage(repo, "fonts/Serif-Italic.ttf", DIGIT_FONT);
    stage(repo, "lib/libwords.so", nulJoined(LIBRARY, "discard 4242424242424242", "cardinality=4242424242424242"));
    assert.deepEqual(stagedIssues(repo), []);
    assert.deepEqual(stagedIssues(repo, { includePersonalDetails: true }), []);
  });
});

test("a card number in a data file stops the commit with its field's name a byte or more away", () => {
  withRepo((repo) => {
    const card = "4242424242424242";
    const length = String.fromCharCode(card.length);
    // A pickled dictionary: each string has its type and its length before it.
    const pickle = `\x80\x04\x95\x2a\0\0\0\0\0\0\0}\x94\x8c\x0bcard_number\x94\x8c${length}${card}\x94s.`;
    // BSON: the field's type and name, then the text's length in four bytes.
    const bson = `\x2d\0\0\0\x02card_number\0\x11\0\0\0${card}\0\0`;
    stage(repo, "customers.pkl", Buffer.from(pickle, "latin1"));
    stage(repo, "customers.bson", Buffer.from(bson, "latin1"));
    stage(repo, "export.dat", nulJoined(randomBytes(2048, 11), card));
    const expected = ["customers.bson credit_card", "customers.pkl credit_card", "export.dat credit_card"];
    assert.deepEqual([...new Set(stagedIssues(repo))].sort(), expected);
  });
});

// The start of a Windows program: "MZ", then the place of its "PE" header.
function windowsProgram(...parts) {
  const header = Buffer.alloc(128);
  header.write("MZ", 0);
  header.writeUInt32LE(120, 60);
  header.write("PE", 120);
  return Buffer.concat([header, nulJoined(...parts)]);
}

test("runs of digits in every kind of font and program commit", () => {
  withRepo((repo) => {
    const starts = {
      "a.otf": "OTTO",
      "a.ttc": "ttcf",
      "a.woff": "wOFF",
      "a.woff2": "wOF2",
      "a.wasm": "\0asm",
      "a.dylib": "\xcf\xfa\xed\xfe",
    };
    for (const [name, start] of Object.entries(starts)) stage(repo, name, nulJoined(start, DIGIT_FONT.subarray(8)));
    stage(repo, "a.dll", windowsProgram(DIGIT_FONT.subarray(8)));
    assert.deepEqual(stagedIssues(repo), []);
    // Two letters alone don't make a Windows program.
    stage(repo, "notes.dat", nulJoined("MZ", randomBytes(2048, 11), "4242424242424242"));
    assert.deepEqual([...new Set(stagedIssues(repo))], ["notes.dat credit_card"]);
  });
});

// ---------- Names and messages in a library ----------

test("a password after its setting name in a binary stops the commit, whatever it starts with", () => {
  withRepo((repo) => {
    const lines = ["db_password=Xk29vQpL7mRt", "db_password=:Xk29vQpL7mRt", "db_password: 0xk29vQpL7mRt"];
    lines.forEach((line, index) => stage(repo, `password-${index}.bin`, SHAPES.afterNul(line)));
    assert.deepEqual(
      stagedIssues(repo),
      lines.map((_, index) => `password-${index}.bin password`),
    );
  });
});

test("a library's C++ names and printf messages commit", () => {
  withRepo((repo) => {
    const names = nulJoined(
      LIBRARY,
      "OAuthTokenRequestBase::ProcessTokenRequest",
      "TokenHelpers::GetAllLoggedInUserTokens",
      "SplDeletePrinterKey::<lambda_4f1c02d97be83a605d2e>",
    );
    const messages = nulJoined(LIBRARY, "Version Token: 0x%x", "failed to open key: 0x%08lX", "Token: 0x%8lx%8lx");
    stage(repo, "lib/libnames.so", names);
    stage(repo, "lib/libmessages.so", messages);
    assert.deepEqual(stagedIssues(repo), []);
  });
});

// ---------- Speed ----------

// A large native library's symbol table: many long names, none of them a key.
function symbolTable(bytes, seed) {
  const random = randomBytes(bytes / 32, seed);
  const names = [];
  let size = 0;
  for (let index = 0; size < bytes; index += 1) {
    const hash = random.subarray((index * 8) % (random.length - 8), ((index * 8) % (random.length - 8)) + 8);
    const name =
      `_ZN${index % 97}core${index % 13}ptr${index % 89}drop_in_place<alloc::vec::Vec<std::sync::Arc<` +
      `crate::module${index % 211}::Item${index % 53}>>>17h${hash.toString("hex")}E`;
    names.push(name);
    size += name.length + 1;
  }
  return Buffer.concat([Buffer.from("7f454c4602010100", "hex"), Buffer.from(`${names.join("\0")}\0`, "latin1")]);
}

test("a library of several megabytes is read in well under two seconds", () => {
  withRepo((repo) => {
    stage(repo, "lib/libbig.so", symbolTable(6 * 1024 * 1024, 13));
    const started = Date.now();
    assert.deepEqual(stagedIssues(repo), []);
    const took = Date.now() - started;
    assert.ok(took < 2000, `took ${took} ms`);
  });
});

test("a library past 16 MiB has its first 16 MiB read within the time limit", () => {
  withRepo((repo) => {
    stage(repo, "lib/libhuge.so", symbolTable(20 * 1024 * 1024, 17));
    const result = checkStaged({ cwd: repo });
    assert.deepEqual(
      result.issues.map((issue) => issue.kind),
      [],
    );
    assert.deepEqual(
      result.notes.map((note) => note.kind),
      ["staged_file_partial"],
    );
  });
});
