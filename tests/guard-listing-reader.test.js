// Guard's shell check and a listing handed to a reader through a step it can't read, a plain Get-ChildItem,
// PowerShell's folders-first order, or a substitution like `cat $(ls -A)`. A step Guard can't read keeps
// every name, so the reader is stopped when the listing holds a secret file.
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

// ---------- Small projects ----------

const MADE_UP = ["made", "up", "value"].join("-");

// A folder holding `files` (name to text). The values are made up.
function folder(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-listing-reader-"));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// .env and .npmrc beside ordinary files and a src folder.
function withSecrets(t) {
  return folder(t, {
    ".env": `APP_TOKEN=${MADE_UP}\n`,
    ".npmrc": `//registry.example.test/:_authToken=${MADE_UP}\n`,
    "README.md": "# demo\n",
    "notes.txt": "notes\n",
    "src/app.js": "console.log(1);\n",
  });
}

// The same files without a secret one.
function withoutSecrets(t) {
  return folder(t, { "README.md": "# demo\n", "notes.txt": "notes\n", "src/app.js": "console.log(1);\n" });
}

function answer(shell, command, cwd) {
  if (shell === "cursor") return guard.inspectShell("cursor", { command, cwd }, { cwd });
  return guard.inspectShell("claude", { tool_name: shell, tool_input: { command } }, { cwd });
}

function assertStopped(commands, cwd, shell = "Bash") {
  for (const command of commands) {
    assert.equal(answer(shell, command, cwd).action, "block", `${shell}: ${command}`);
  }
}

function assertPasses(commands, cwd, shell = "Bash") {
  for (const command of commands) {
    assert.equal(answer(shell, command, cwd).action, "allow", `${shell}: ${command}`);
  }
}

// Runs the test's checks with Node saying the machine is Windows.
function onWindows(t) {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
}

// ---------- A step Guard can't read ----------

test("a step Guard can't read between a listing and its reader keeps every name", (t) => {
  const cwd = withSecrets(t);
  assertStopped(
    [
      "ls -a | grep -- env | xargs cat",
      "ls -A | tac | xargs cat",
      "ls -a | awk 'NR<50' | xargs cat",
      "ls -a | sed '/md/d' | xargs head",
      "ls -a | cat | xargs nl",
      "ls -a | tail -n +3 | xargs cat",
      "ls -a | grep -m1 env | xargs cat",
      "ls -a | xargs -n1 | xargs cat",
      "ls -a | tr '\\n' '\\0' | xargs -0 cat",
      "find . -type f | perl -ne print | xargs cat",
      'ls -a | jq -Rr . | while read f; do cat "$f"; done',
      "f() { cat; }; ls -A | f | xargs cat",
      "printf '%s\\n' .* | tr -d '\\r' | xargs cat",
      "printf '%s\\n' .* | grep env | xargs nl",
    ],
    cwd,
  );
  assertStopped(
    [
      "gci -Force | ? {$_.Extension -eq '.env'} | gc",
      "gci -Force | Where-Object Extension -eq .env | gc",
      "gci -Force | Get-Unique | gc",
      "Get-ChildItem -Force | Where-Object { $_.Length -lt 1MB } | % { gc $_ }",
      "gci -Force | % FullName | Get-Content",
      "function f { $input }; Get-ChildItem -Force | f | gc",
    ],
    cwd,
    "PowerShell",
  );
  assertStopped(["ls -A | tac | xargs nl", "gci -Force | Get-Unique | gc"], cwd, "cursor");
});

test("a step Guard reads still filters the names, and a folder with no secret file still passes", (t) => {
  const cwd = withSecrets(t);
  assertPasses(
    [
      "ls -a | grep -- md | xargs cat",
      "ls -a | grep md$ | sort | xargs cat",
      "ls | tac | xargs cat",
      "ls -a | tac | xargs wc -l",
      "ls -a | tac",
    ],
    cwd,
  );
  assertPasses(
    ["gci -Force | Where-Object Name -like '*.md' | Get-Unique | gc", "gci -Force | Get-Unique"],
    cwd,
    "PowerShell",
  );
  const clean = withoutSecrets(t);
  assertPasses(
    ["ls -a | tac | xargs cat", "ls -A | awk 'NR<50' | xargs cat", "printf '%s\\n' * | cat | xargs cat"],
    clean,
  );
  assertPasses(["gci -Force | Get-Unique | gc", "gci -Force | % FullName | Get-Content"], clean, "PowerShell");
});

test("ls -R prints each name bare, so a subfolder's .env opens nothing from the top", (t) => {
  const cwd = folder(t, { "README.md": "# demo\n", "config/.env": `APP_TOKEN=${MADE_UP}\n` });
  assertPasses(
    [
      'ls -R | sort -r | while read f; do cat "$f"; done',
      "ls -aR | uniq | xargs nl",
      "ls -aR | perl -ne print | xargs cat",
    ],
    cwd,
  );
  // find prints the path, which opens it.
  assertStopped(["find . | perl -ne print | xargs cat"], cwd);
  // `-maxdepth 1` doesn't go into config.
  assertPasses(["cat `find . -maxdepth 1 -type f | perl -ne print`"], cwd);
});

// ---------- A Get-ChildItem straight into a reader ----------

test("a Get-ChildItem that doesn't recurse, piped straight into a reader, is read", (t) => {
  const cwd = withSecrets(t);
  assertStopped(
    [
      "gci -Force | gc",
      "Get-ChildItem -Force | Get-Content",
      "Get-ChildItem -Force -Filter .env | Get-Content",
      "gci -Force -Filter .env* | % { gc $_ }",
      "dir -Force | % { type $_.FullName }",
      "gci -Force -Name | Get-Content",
    ],
    cwd,
    "PowerShell",
  );
  assertStopped(["gci -Force | gc"], cwd, "cursor");
  assertPasses(["gci *.md | gc", "gci -Force -Filter *.md | Get-Content", "gci src | gc"], cwd, "PowerShell");
  assertPasses(["gci -Force | gc"], withoutSecrets(t), "PowerShell");
});

// ---------- PowerShell's order ----------

// Get-ChildItem gives the folders first, then the files, so .env is among the last three here, and a folder is
// first. A listing sorted by name alone puts .env first and the folders last.
function foldersAndFiles(t) {
  return folder(t, {
    ".env": `APP_TOKEN=${MADE_UP}\n`,
    "README.md": "# demo\n",
    "notes.txt": "notes\n",
    "docs/guide.md": "# guide\n",
    "src/app.js": "console.log(1);\n",
    "zz/old.txt": "old\n",
  });
}

test("on Windows, Get-ChildItem's folders come first, so the last three names hold .env", (t) => {
  const cwd = foldersAndFiles(t);
  onWindows(t);
  assertStopped(
    [
      "gci -Force | Select-Object -Last 3 | gc",
      "Get-ChildItem | Select-Object -Last 3 | Get-Content",
      "Get-Content (gci | Select-Object -Last 3)",
    ],
    cwd,
    "PowerShell",
  );
});

test("on Windows, the first name Get-ChildItem gives is a folder, which a reader can't read", (t) => {
  const cwd = foldersAndFiles(t);
  onWindows(t);
  // The first name is the docs folder.
  assertPasses(
    ["gci -Force | Select-Object -First 1 | gc", "gci | Select-Object -First 3 | Get-Content"],
    cwd,
    "PowerShell",
  );
});

test("on Windows, a folder and a filter list that folder alone, so its first file is the one read", (t) => {
  const cwd = foldersAndFiles(t);
  fs.mkdirSync(path.join(cwd, "config"));
  fs.writeFileSync(path.join(cwd, "config", "credentials.json"), "{}");
  fs.writeFileSync(path.join(cwd, "appsettings.json"), "{}");
  onWindows(t);
  assertStopped(
    [
      "Get-ChildItem config *.json | Select-Object -First 1 | Get-Content",
      "gci config *.json | select -First 1 | gc",
      "gci config -Filter *.json | select -First 1 | gc",
    ],
    cwd,
    "PowerShell",
  );
  assertPasses(["gci *.json | select -First 1 | gc"], cwd, "PowerShell");
});

test("off Windows, Get-ChildItem's order isn't known, so any cut of it may hold .env", (t) => {
  if (process.platform === "win32") return;
  const cwd = foldersAndFiles(t);
  assertStopped(
    ["gci -Force | Select-Object -Last 3 | gc", "gci -Force | Select-Object -First 1 | gc"],
    cwd,
    "PowerShell",
  );
});

// ---------- A listing given as a reader's word ----------

test("a listing in $( ), backticks or PowerShell's brackets is read as the reader's names", (t) => {
  const cwd = withSecrets(t);
  assertStopped(
    [
      "cat $(ls -A)",
      "cat `ls -A`",
      "head -n 50 $(ls -a)",
      "cat $(find . -maxdepth 1 -type f)",
      "cat $(ls -a | awk '{print}')",
      "cat `ls -A | grep env`",
      "nl $(ls -a | head)",
    ],
    cwd,
  );
  assertStopped(
    ["Get-Content (gci -Force)", "gc $(gci -Force -File)", "Get-Content (gci -Force | Select-Object -First 10)"],
    cwd,
    "PowerShell",
  );
  assertStopped(["cat $(ls -A)"], cwd, "cursor");
  assertPasses(["cat $(ls *.md)", "cat $(ls -a | grep md$)", "cat `ls src`", "echo $(ls -A)", "wc -l $(ls)"], cwd);
  assertPasses(["Get-Content (gci *.md)", "gc (gci -Force -Filter *.md)"], cwd, "PowerShell");
  assertPasses(["cat $(ls -A)", "cat `ls -aR`"], withoutSecrets(t));
});
