// Guard's shell check and the command xargs runs. Its own words are read as a command, whatever is piped into
// xargs, so `... | xargs cat .env` is stopped while xargs commands that only search, edit or list still run.
// xargs' own options and their values are skipped, and options Guard can't read count every word as a read.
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
const guard = require("../apps/guard/bin/clotr-guard.js");

// ---------- Fixture ----------

// A small project with a .env and an id_rsa beside ordinary files. The values are made up.
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-xargs-"));
  const made = ["made", "up", "value"].join("-");
  const put = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  };
  put(".env", `APP_TOKEN=${made}\n`);
  put(".env.local", `APP_TOKEN=${made}\n`);
  put("id_rsa", `key ${made}\n`);
  put("notes.txt", "notes\n");
  put("list.txt", "notes.txt\n");
  put("docs/guide.md", "- [ ] a\n");
  put("src/app.js", "console.log(1);\n");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function answer(shell, command, cwd) {
  if (shell === "cursor") return guard.inspectShell("cursor", { command, cwd }, { cwd });
  return guard.inspectShell("claude", { tool_name: shell, tool_input: { command } }, { cwd });
}

function stopped(commands, cwd) {
  for (const command of commands) {
    for (const shell of ["Bash", "cursor"]) {
      assert.equal(answer(shell, command, cwd).action, "block", `${shell}: ${command}`);
    }
  }
}

function passes(commands, cwd) {
  for (const command of commands) {
    for (const shell of ["Bash", "cursor"]) {
      assert.equal(answer(shell, command, cwd).action, "allow", `${shell}: ${command}`);
    }
  }
}

// Every command piped from each of these feeds.
function fedFrom(feeds, tails) {
  return feeds.flatMap((feed) => tails.map((tail) => `${feed} | ${tail}`));
}

// ---------- Feeds ----------

// Searches with a quoted `|` in the pattern, plain searches, find and ls.
const QUOTED_BAR_FEEDS = ["grep -rn 'a|b' docs", "grep -rl 'TODO|FIXME' src", "rg -l 'a|b' docs"];
const PLAIN_FEEDS = ["grep -rl TODO docs", "rg -l TODO docs", "find docs -name '*.md'", "ls docs"];
const OTHER_FEEDS = ["git ls-files", "cat list.txt", "find src -print0"];

// ---------- Commands that read a secret file ----------

test("xargs' own command that reads a secret file is stopped after a quoted | search", (t) => {
  const cwd = project(t);
  const tails = [
    "xargs cat .env",
    "xargs -r cat .env",
    "xargs -0 cat .env",
    "xargs -n1 cat .env",
    "xargs -I{} cat .env",
    "xargs head .env",
    "xargs grep KEY .env",
    "xargs cat id_rsa",
    "xargs cat .env.local",
  ];
  stopped(fedFrom(QUOTED_BAR_FEEDS, tails), cwd);
});

test("xargs' own command that reads a secret file is stopped whatever feeds it", (t) => {
  const cwd = project(t);
  const tails = [
    "xargs cat .env",
    "xargs -a .env cat",
    "xargs --arg-file=.env cat",
    "xargs -I{} cat {} .env",
    "xargs sh -c 'cat .env'",
    "xargs bash -c 'cat .env'",
    "xargs env cat .env",
    "xargs nice cat .env",
    "xargs -a list.txt cat .env",
  ];
  stopped(fedFrom([...QUOTED_BAR_FEEDS, ...PLAIN_FEEDS, ...OTHER_FEEDS], tails), cwd);
});

test("xargs' options and their values are skipped to find its command", (t) => {
  const cwd = project(t);
  const tails = [
    "xargs -I {} cat {} .env",
    "xargs -rI {} cat .env",
    "xargs -n 1 cat .env",
    "xargs -L 1 cat .env",
    "xargs -L1 cat .env",
    "xargs -P 4 cat .env",
    "xargs -s 4096 cat .env",
    "xargs -d '\\n' cat .env",
    "xargs -E END cat .env",
    "xargs -0rt cat .env",
    "xargs -p cat .env",
    "xargs -x -n 2 cat .env",
    "xargs -i cat .env",
    "xargs -l cat .env",
    "xargs -J % cp % .env out",
    "xargs --max-args=1 cat .env",
    "xargs --max-args 1 cat .env",
    "xargs --max-procs=4 cat .env",
    "xargs --delimiter=, cat .env",
    "xargs --replace={} cat {} .env",
    "xargs --null --no-run-if-empty cat .env",
    "xargs --max-a=2 cat .env",
    "xargs --verbose -- cat .env",
    "xargs 2>/dev/null cat .env",
    "xargs -0a .env cat",
    "xargs -ra .env cat",
    "xargs --arg=.env cat",
    "xargs --arg-f .env cat",
    "xargs -a.env cat",
  ];
  stopped(fedFrom(["find docs -name '*.md'"], tails), cwd);
});

test("xargs options Guard can't read count every word after xargs as a read", (t) => {
  const cwd = project(t);
  stopped(fedFrom(PLAIN_FEEDS, ["xargs --frobnicate cat .env", "xargs -Q cat .env", "xargs --null=x cat .env"]), cwd);
  passes(fedFrom(PLAIN_FEEDS, ["xargs --frobnicate cat notes.txt", "xargs -Q wc -l"]), cwd);
  // The names fed into xargs are still read past such options.
  stopped(["echo .env | xargs --frobnicate cat", "echo .env | xargs -Q cat", "ls -a | xargs -Z cat"], cwd);
});

// ---------- Commands that only search, edit or list ----------

test("xargs commands that only search, edit or list still run", (t) => {
  const cwd = project(t);
  const tails = [
    "xargs sed -i 's/\\.env/.env.example/'",
    "xargs rm",
    "xargs wc -l",
    "xargs prettier --check",
    "xargs -0 ls -la",
    "xargs cat",
    "xargs -I{} cat {}",
    "xargs rg -n TODO",
    "xargs grep -rn TODO",
    "xargs eslint --fix",
    "xargs -I{} mv {} out/",
    "xargs cat notes.txt",
  ];
  passes(fedFrom([...PLAIN_FEEDS, ...OTHER_FEEDS], tails), cwd);
});

test("a search xargs runs reads its pattern as a pattern, not a file", (t) => {
  const cwd = project(t);
  const tails = ["xargs grep -l '\\.env'", "xargs grep -n id_rsa", "xargs rg -l '\\.env'", "xargs egrep -c .env"];
  passes(fedFrom(["grep -rl TODO docs", "rg -l TODO docs", "find docs -name '*.md'", ...OTHER_FEEDS], tails), cwd);
  // A file after the pattern is still read.
  stopped(fedFrom(PLAIN_FEEDS, ["xargs grep -l KEY .env", "xargs rg KEY .env", "xargs grep -e KEY .env"]), cwd);
});

test("patterns and scripts in xargs' command, or in shell text it runs, aren't read as files", (t) => {
  const cwd = project(t);
  const tails = [
    "xargs grep -l -e '\\.env'",
    "xargs grep -le .env",
    "xargs grep -e foo -e .env",
    "xargs rg -l -e .env",
    "xargs awk '/\\.env/'",
    "xargs -I{} sh -c 'grep -l .env {}'",
    "xargs sh -c \"grep -l '\\.env' {}\"",
    "xargs sh -c 'grep -l .env \"$@\"' _",
    "xargs sed -i 's/.env.local/.env/'",
    "xargs sed -i 's/id_rsa/id_ed25519/'",
    "xargs sed -i.old 's/.env/x/'",
    "xargs sed -e 's/.env/x/' -e 's/id_rsa/y/'",
  ];
  passes(fedFrom(["grep -rl x docs", "rg -l TODO docs", "find docs -name '*.md'", ...OTHER_FEEDS], tails), cwd);
  // A pattern or script file is read, and so is a file after the pattern.
  const reads = [
    "xargs grep -f .env",
    "xargs awk -f .env",
    "xargs sed -f .env",
    "xargs grep -e x .env",
    "xargs sh -c 'grep x .env'",
    "xargs sed 's/a/b/' .env",
  ];
  stopped(fedFrom(["grep -rl x docs", "find docs -name '*.md'"], reads), cwd);
});

test("xargs adds no name with a replace string or to a shell, so a copy to .env reads only its source", (t) => {
  const cwd = project(t);
  passes(
    [
      "find . -name .env.example | xargs -I{} sh -c 'cp {} $(dirname {})/.env'",
      "find src -name .env.example | xargs -I{} cp {} src/.env",
      "grep -rl a docs | xargs -I{} cp .env.example .env",
      "grep -rl a docs | xargs -i cp .env.example .env",
      "grep -rl a docs | xargs --replace cp .env.example .env",
      "grep -rl a docs | xargs sh -c 'cp src/.env.example src/.env'",
    ],
    cwd,
  );
  stopped(["ls docs | xargs -I{} cp .env {}", "ls docs | xargs sh -c 'cp .env out/'"], cwd);
});
