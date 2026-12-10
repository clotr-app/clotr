// `clotr-guard check` on UTF-16 text without a byte order mark, and on files that look like it. The sample key is put
// together at run time, so this file holds no whole made-up credential.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// Guard loads the engine from its own bundle, which npm's prepack builds; build it here when it's missing.
const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.strictEqual(built.status, 0, built.stderr);
}

const SCRIPT = path.join(GUARD_DIR, "bin", "clotr-guard.js");
const SAMPLE_KEY = ["AKIA", "4HPQ7XZ2", "R6TWLJ3N"].join("");
const KEY_LINE = `aws_access_key_id = ${SAMPLE_KEY}\r\n`;
const FINDING = "aws_access_key: AK…3N";
const GITHUB_TOKEN = ["ghp", "_", "A1b2C3d4E5f6G7h8", "I9j0K1l2M3n4O5p6Q7r8"].join("");

// ---------- Helpers ----------

function utf16be(text) {
  return Buffer.from(text, "utf16le").swap16();
}

function checkInput(bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-check-utf16-"));
  try {
    return spawnSync(process.execPath, [SCRIPT, "check"], { cwd: dir, input: bytes, encoding: "utf8" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function checkFile(t, name, bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-check-utf16-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, name), bytes);
  return spawnSync(process.execPath, [SCRIPT, "check", name], { cwd: dir, encoding: "utf8" });
}

// ---------- Stdin without a byte order mark ----------

test("check finds a key in little-endian UTF-16 on stdin with no byte order mark", () => {
  const result = checkInput(Buffer.from(`PORT=8080\r\n${KEY_LINE}`, "utf16le"));
  assert.strictEqual(result.status, 1, result.stderr);
  assert.strictEqual(result.stdout, `${FINDING}\n`);
});

test("check finds a key in big-endian UTF-16 on stdin with no byte order mark", () => {
  const result = checkInput(utf16be(KEY_LINE));
  assert.strictEqual(result.status, 1, result.stderr);
  assert.strictEqual(result.stdout, `${FINDING}\n`);
});

test("check finds a key in UTF-16 Hindi text on stdin with no byte order mark", () => {
  const result = checkInput(Buffer.from(`अगली मीटिंग 14/11/2025 को है।\r\n${KEY_LINE}`, "utf16le"));
  assert.strictEqual(result.status, 1, result.stderr);
  assert.strictEqual(result.stdout, `${FINDING}\n`);
});

test("check passes clean UTF-16 and placeholders on stdin with no byte order mark", () => {
  for (const text of ["PORT=8080\r\n", "DB_PASSWORD=changeme\r\n", "AWS_SECRET_ACCESS_KEY=notarealsecret\r\n"]) {
    const little = checkInput(Buffer.from(text, "utf16le"));
    assert.strictEqual(little.status, 0, `${text}: ${little.stdout}`);
    const big = checkInput(utf16be(text));
    assert.strictEqual(big.status, 0, `${text}: ${big.stdout}`);
  }
});

// ---------- UTF-8 glued to UTF-16 on stdin ----------

// A Windows tool's UTF-16 output, as one log of lines.
function utf16Log(lines) {
  const text = Array.from({ length: lines }, (_, i) => `Get-Service line ${i} Running\r\n`).join("");
  return Buffer.from(text, "utf16le");
}

test("check finds a UTF-8 key glued after UTF-16 text on stdin with no line break", () => {
  const key = Buffer.from(`aws_access_key_id = ${SAMPLE_KEY}`, "utf8");
  // A letter right after the key would run into it, so the UTF-16 after it starts with a space.
  const space = Buffer.from(" ", "utf16le");
  const zero = Buffer.from([0]);
  const shapes = {
    "then a zero byte": Buffer.concat([utf16Log(30), key, Buffer.from([0])]),
    "then more UTF-16": Buffer.concat([utf16Log(30), key, space, utf16Log(30)]),
    "in big-endian UTF-16": Buffer.concat([utf16Log(30).swap16(), key, space.swap16(), utf16Log(30).swap16()]),
    "at the end": Buffer.concat([utf16Log(30), key]),
    "after Cyrillic": Buffer.concat([Buffer.from("Служба работает.\r\n".repeat(20), "utf16le"), key, zero]),
    "after Chinese": Buffer.concat([Buffer.from("服务正在运行。\r\n".repeat(20), "utf16le"), key, zero]),
    "after a tab": Buffer.concat([utf16Log(30), Buffer.from("\t"), key, zero]),
  };
  for (const [shape, bytes] of Object.entries(shapes)) {
    const result = checkInput(bytes);
    assert.strictEqual(result.status, 1, `${shape}: ${result.stderr}`);
    assert.strictEqual(result.stdout, `${FINDING}\n`, shape);
  }
});

test("check finds a key in a zero-separated list of one-letter items on stdin", () => {
  for (const letters of [10, 40]) {
    const items = [...Array.from({ length: letters }, (_, i) => String.fromCharCode(97 + (i % 26))), SAMPLE_KEY];
    const result = checkInput(Buffer.from(`${items.join("\0")}\0`, "utf8"));
    assert.strictEqual(result.status, 1, `${letters} letters: ${result.stderr}`);
    assert.strictEqual(result.stdout, `${FINDING}\n`, `${letters} letters`);
  }
});

test("check finds a card number and a password glued after UTF-16 text on stdin", () => {
  const shapes = {
    credit_card: Buffer.concat([utf16Log(30), Buffer.from("card 4111 1111 1111 1111\0")]),
    password: Buffer.concat([utf16Log(30), Buffer.from("db_password=Tr0ub4dor-horse "), utf16Log(3)]),
  };
  for (const [kind, bytes] of Object.entries(shapes)) {
    const result = checkInput(bytes);
    assert.strictEqual(result.status, 1, `${kind}: ${result.stderr}`);
    assert.match(result.stdout, new RegExp(`^${kind}: `), kind);
  }
});

test("check finds a password under a label in another language glued into UTF-16 on stdin", () => {
  const value = ["Tr0ub4", "dor&3x", "Qz9"].join("");
  for (const label of ["contraseña=", "пароль: ", "κωδικός: "]) {
    const glued = Buffer.from(`${label}${value}`, "utf8");
    const shapes = {
      "between UTF-16 words": Buffer.concat([Buffer.from("Hi there", "utf16le"), glued, Buffer.from([0])]),
      "in a zero-separated list": Buffer.concat([Buffer.from("a\0b\0"), glued, Buffer.from("\0c\0")]),
    };
    for (const [shape, bytes] of Object.entries(shapes)) {
      const result = checkInput(bytes);
      assert.strictEqual(result.status, 1, `${label} ${shape}: ${result.stderr}`);
      assert.match(result.stdout, /^password: /, `${label} ${shape}`);
    }
  }
});

test("check prints a key once when both readings of piped UTF-16 find it", () => {
  const shapes = {
    "the same key in each": Buffer.concat([Buffer.from(KEY_LINE, "utf16le"), Buffer.from(KEY_LINE, "utf8")]),
    // The UTF-8 reading runs the token into the first UTF-16 letter, so its masked end differs.
    "a UTF-8 token before UTF-16": Buffer.concat([Buffer.from(`token=${GITHUB_TOKEN}`, "utf8"), utf16Log(30)]),
  };
  for (const [shape, bytes] of Object.entries(shapes)) {
    const result = checkInput(bytes);
    const kinds = result.stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(":")[0]);
    assert.strictEqual(result.status, 1, `${shape}: ${result.stderr}`);
    assert.strictEqual(kinds.length, new Set(kinds).size, `${shape}: ${result.stdout}`);
  }
});

test("check passes clean UTF-16 on stdin with UTF-8 words glued in", () => {
  const bytes = Buffer.concat([utf16Log(30), Buffer.from("all services running\0", "utf8"), utf16Log(3)]);
  const result = checkInput(bytes);
  assert.strictEqual(result.status, 0, result.stdout);
});

// ---------- Files without a byte order mark ----------

test("check calls clean big-endian and Chinese UTF-16 files with no byte order mark clean", (t) => {
  const texts = [
    utf16be("Crème brûlée, Grüße aus München, façade\r\n"),
    utf16be("éüç×éüç×ÉÜÇ×\r\nàèìòù\r\n"),
    Buffer.from("下周的会议定在2025年11月14日下午3点。\r\n", "utf16le"),
    utf16be("下周的会议定在2025年11月14日下午3点。\r\n"),
  ];
  for (const bytes of texts) {
    const result = checkFile(t, "notes.txt", bytes);
    assert.strictEqual(result.status, 0, result.stderr);
  }
});

test("check finds a key line next to big-endian UTF-16 accented text in either byte order", (t) => {
  const accents = utf16be("éüç×éüç×ÉÜÇ×àèìòù\r\n".repeat(4));
  const shapes = [
    Buffer.concat([accents, Buffer.from(KEY_LINE, "utf16le")]),
    Buffer.concat([Buffer.from(KEY_LINE, "utf16le"), accents]),
    Buffer.concat([accents, utf16be(KEY_LINE)]),
  ];
  for (const bytes of shapes) {
    const result = checkFile(t, "accents.txt", bytes);
    assert.strictEqual(result.status, 1, result.stderr);
    assert.strictEqual(result.stdout, `${FINDING}\n`);
  }
});

test("check doesn't call little-endian 16-bit pixels that fit in a byte clean", (t) => {
  const pixels = Buffer.alloc(32768);
  for (let index = 0; index < pixels.length / 2; index += 1) pixels.writeUInt16LE(32 + ((index * 7) % 224), index * 2);
  const result = checkFile(t, "gray16.raw", pixels);
  assert.strictEqual(result.status, 2, result.stdout);
});

test("check calls a short UTF-16 file with no line break clean", (t) => {
  const result = checkFile(t, "port.txt", Buffer.from("PORT=8080", "utf16le"));
  assert.strictEqual(result.status, 0, result.stderr);
});

// ---------- SQLite databases ----------

test("check finds a key in a SQLite database's rows, in each text encoding", (t) => {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch {
    t.skip("this Node has no node:sqlite");
    return;
  }
  for (const encoding of ["UTF-8", "UTF-16le", "UTF-16be"]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-check-sqlite-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const database = new DatabaseSync(path.join(dir, "app.sqlite"));
    database.exec(`PRAGMA encoding = "${encoding}"`);
    database.exec("CREATE TABLE settings (name TEXT, value TEXT)");
    database.prepare("INSERT INTO settings VALUES (?, ?)").run("aws_access_key_id", SAMPLE_KEY);
    database.close();
    const result = spawnSync(process.execPath, [SCRIPT, "check", "app.sqlite"], { cwd: dir, encoding: "utf8" });
    assert.strictEqual(result.status, 1, `${encoding}: ${result.stderr}`);
    assert.strictEqual(result.stdout, `${FINDING}\n`);
  }
});

// A damaged SQLite file whose rows all point at one long record of empty columns.
function damagedSqlite() {
  const pageSize = 65536;
  const bytes = Buffer.alloc(16 * pageSize);
  bytes.write("SQLite format 3\0", 0, "latin1");
  bytes.writeUInt16BE(1, 16);
  bytes.writeUInt32BE(1, 56);
  for (let start = 0; start < bytes.length; start += pageSize) {
    const headerAt = start === 0 ? 100 : start;
    bytes[headerAt] = 0x0d;
    bytes.writeUInt16BE(20000, headerAt + 3);
    for (let cell = 0; cell < 20000; cell += 1) bytes.writeUInt16BE(40200, headerAt + 8 + cell * 2);
    // Payload size 1, row id 1, then a record header of 25,000 bytes, each a column of type 0, which takes no bytes.
    bytes.set([1, 1, 0x81, 0xc3, 0x28], start + 40200);
  }
  return bytes;
}

test("check gives up on a SQLite file with no key, and on a damaged one, in good time", (t) => {
  const started = Date.now();
  const result = checkFile(t, "damaged.sqlite", damagedSqlite());
  assert.deepStrictEqual([result.status, result.stdout], [2, ""], result.stderr);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  const empty = Buffer.alloc(4096);
  empty.write("SQLite format 3\0", 0, "latin1");
  empty.writeUInt16BE(4096, 16);
  const clean = checkFile(t, "empty.sqlite", empty);
  assert.deepStrictEqual([clean.status, clean.stdout], [2, ""], clean.stderr);
});

test("check gives up in good time on long UTF-16 runs in both byte orders that end in no line break", (t) => {
  const run = (pair, count) => Buffer.from(pair.repeat(count), "latin1");
  const bytes = Buffer.concat([run("\x01\x02", 200000), run("A\0", 150000), run("\0A", 150000)]);
  const started = Date.now();
  const result = checkFile(t, "mixed.bin", bytes);
  assert.deepStrictEqual([result.status, result.stdout], [2, ""], result.stderr);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test("check gives up in good time on many short UTF-16 lines among bytes that aren't text", (t) => {
  const lines = Buffer.from("abcdefghijklmnopq\n".repeat(15000), "utf16le");
  const other = Buffer.from("\0A".repeat(30000) + "\x01\x02".repeat(200000), "latin1");
  const started = Date.now();
  const result = checkFile(t, "lines.bin", Buffer.concat([lines, other]));
  assert.deepStrictEqual([result.status, result.stdout], [2, ""], result.stderr);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

// ---------- Clean text and 16-bit data ----------

test("check calls clean UTF-8 files and minified UTF-16 JSON of 2 KiB or more clean", (t) => {
  const json = JSON.stringify(Array.from({ length: 120 }, (_, index) => ({ id: index, name: `item${index}` })));
  const texts = [Buffer.from("hello world line here\n".repeat(150)), Buffer.from(json, "utf16le")];
  for (const bytes of texts) {
    const result = checkFile(t, "data.txt", bytes);
    assert.deepStrictEqual([result.status, result.stdout], [0, ""], result.stderr);
  }
});

test("check gives up on 16-bit data and stray zero bytes that read as UTF-16 with no line break", (t) => {
  const bigPixels = Buffer.alloc(8192);
  for (let index = 0; index < bigPixels.length / 2; index += 1) {
    bigPixels.writeUInt16BE(32 + ((index * 7) % 95), index * 2);
  }
  const shapes = [
    bigPixels,
    Buffer.from("\x01\x02".repeat(200000) + "A\0".repeat(20000), "latin1"),
    Buffer.from("some text\0 here\nmore text\0\n", "latin1"),
  ];
  for (const bytes of shapes) {
    const result = checkFile(t, "data.bin", bytes);
    assert.deepStrictEqual([result.status, result.stdout], [2, ""], result.stderr);
  }
});

test("check finds a key in a SQLite database that is mostly text", (t) => {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch {
    t.skip("this Node has no node:sqlite");
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-check-sqlite-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const database = new DatabaseSync(path.join(dir, "app.sqlite"));
  database.exec("CREATE TABLE settings (name TEXT, value TEXT)");
  const insert = database.prepare("INSERT INTO settings VALUES (?, ?)");
  for (let row = 0; row < 3000; row += 1) insert.run(`note${row}`, "v".repeat(40));
  insert.run("aws_access_key_id", SAMPLE_KEY);
  database.close();
  const result = spawnSync(process.execPath, [SCRIPT, "check", "app.sqlite"], { cwd: dir, encoding: "utf8" });
  assert.strictEqual(result.status, 1, result.stderr);
  assert.strictEqual(result.stdout, `${FINDING}\n`);
});

// A damaged SQLite file whose rows all point at one row holding 4,000 bytes of text.
function repeatedRowSqlite() {
  const pageSize = 65536;
  const textSize = 4000;
  const bytes = Buffer.alloc(16 * pageSize, 0x20);
  bytes.write("SQLite format 3\0", 0, "latin1");
  bytes.writeUInt16BE(1, 16);
  bytes.writeUInt32BE(1, 56);
  // Payload size, row id, a two-byte record header size, then the text column's type as a two-byte number.
  const type = 13 + 2 * textSize;
  const cell = Buffer.from([0x7f, 0x01, 3, 0x80 | (type >> 7), type & 0x7f]);
  for (let start = 0; start < bytes.length; start += pageSize) {
    const headerAt = start === 0 ? 100 : 0;
    const cellAt = pageSize - textSize - cell.length - 1;
    const cells = Math.floor((cellAt - headerAt - 8) / 2);
    bytes[start + headerAt] = 0x0d;
    bytes.writeUInt16BE(cells, start + headerAt + 3);
    for (let index = 0; index < cells; index += 1) bytes.writeUInt16BE(cellAt, start + headerAt + 8 + index * 2);
    cell.copy(bytes, start + cellAt);
    bytes.fill(0x61, start + cellAt + cell.length, start + cellAt + cell.length + textSize);
  }
  return bytes;
}

test("check gives up in good time on a SQLite file whose rows all point at one long text", (t) => {
  const started = Date.now();
  const result = checkFile(t, "repeated.sqlite", repeatedRowSqlite());
  assert.deepStrictEqual([result.status, result.stdout], [2, ""], result.stderr);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test("check gives up on big-endian 16-bit pixels with a line feed value among them", (t) => {
  for (const [low, span] of [
    [32, 224],
    [40, 81],
    [160, 96],
  ]) {
    const pixels = Buffer.alloc(10000);
    for (let index = 0; index < pixels.length / 2; index += 1) {
      pixels.writeUInt16BE(index % 50 ? low + ((index * 37) % span) : 10, index * 2);
    }
    const result = checkFile(t, "gray16.raw", pixels);
    assert.deepStrictEqual([result.status, result.stdout], [2, ""], `${low}: ${result.stderr}`);
  }
});
