// A line joined with `\` in Claude's Bash tool. Bash drops the `\` and the line break,
// so the next line is the same command.
// Guard's first reading took the `\` for the drive's root and stopped a search after walking it.
// Sample values are made up.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// Guard loads the engine from its own bundle; build it here when it's missing.
const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.strictEqual(built.status, 0, built.stderr);
}
const { quotedSeparatorShell } = require("./guard-shell.js");

const LF = "\\\n";
const CRLF = "\\\r\n";

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-joined-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".env"), "SAMPLE=placeholder\n");
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "app.js"), "const SAMPLE = 1;\n");
  return root;
}

// ---------- Searches of src ----------

const SEARCHES = [
  "rg -n 'foo|bar' ",
  'rg -n "foo|bar" ',
  "rg -n foo ",
  "rg -n 'foo' ",
  "grep -E 'foo|bar' -rn ",
  'grep -rnE "foo|bar" ',
  "grep -rn 'foo|bar' ",
  "grep -rn foo ",
  "git grep -n 'foo|bar' ",
  "ag 'foo|bar' ",
];

const MORE_SEARCHES = [
  `rg -n ${LF}'foo|bar' ${LF}src`,
  `rg -n ${CRLF}  'foo|bar' ${CRLF}  src ${CRLF}  src`,
  `rg -n 'foo|bar' ${LF}src | head -5`,
  `rg -n 'foo' ${LF}src | grep -v 'a|b'`,
  `grep -rn 'foo|bar' ${LF}src ${LF}2>/dev/null`,
  // A joined line before the quoted `|`: grep -r reads hidden files, so only reading on to src lets it through.
  `grep -rn ${LF}  'a|b' src`,
];

test("a search of src with its folder on a joined line goes through", async (t) => {
  const shell = quotedSeparatorShell(project(t));
  const commands = SEARCHES.flatMap((search) => [`${search}${LF}src`, `${search}${CRLF}src`]);
  for (const command of [...commands, ...MORE_SEARCHES]) {
    await t.test(JSON.stringify(command), () => {
      const started = Date.now();
      assert.equal(shell(command, "Bash").action, "allow");
      assert.ok(Date.now() - started < 2000, "took over 2 s");
    });
  }
});

// ---------- Reads of .env ----------

const SECRET_READS = [
  `cat ${LF}.env`,
  `cat ${CRLF}.env`,
  `rg -n 'x' ${LF}.env`,
  `rg -n 'x|y' ${LF}.env`,
  `rg -n "x|y" ${CRLF}.env`,
  `grep -rn 'x|y' ${LF}.`,
  `rg -n 'x|y' ${LF}src ${LF}.env`,
  `rg -n 'x|y' ${LF}src .env`,
  `cat x${LF}.env`,
  `cat < ${LF}.env`,
  `head -5 ${LF}  ${LF}.env`,
  `rg -n 'x|y' ${LF}--hidden ${LF}.`,
];

test("a joined line that reads .env is still stopped", async (t) => {
  const shell = quotedSeparatorShell(project(t));
  for (const command of SECRET_READS) {
    await t.test(JSON.stringify(command), () => {
      assert.equal(shell(command, "Bash").action, "block");
    });
  }
});

// In PowerShell a `\` is no escape: `rg x \` searches the drive's root, so these are still stopped.
test("another shell still reads the `\\` as written", (t) => {
  const shell = quotedSeparatorShell(project(t));
  assert.equal(shell(`rg -n 'foo|bar' ${LF}src`, "PowerShell").action, "block");
  assert.equal(shell(`rg -n 'foo|bar' ${LF}src`, "Cursor").action, "block");
});
