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
