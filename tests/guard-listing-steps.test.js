// Guard's shell check and a listing that reaches a reader through a step between them: `head`, `uniq`,
// `cut`, `sort -f`, grep and sed options, PowerShell's Where-Object, Sort-Object and Select-String, a
// `for f in $(ls -a)` loop, and the grep patterns and Get-ChildItem forms that read like a listing. Each test
// is one known-issues line. The last tests keep the near forms that reach no secret file passing.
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

// ---------- A small project ----------

// A project with a key, a credentials file, an npm config and .env files beside ordinary files. The values
// are made up.
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-steps-"));
  const made = ["made", "up", "value"].join("-");
  function put(name, text) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  put(".env", `APP_TOKEN=${made}\n`);
  put(".env.example", "APP_TOKEN=\n");
  put(".npmrc", `//registry.example.com/:_authToken=${made}\n`);
  put("id_rsa", `-----BEGIN MADEUP KEY-----\n${made}\n-----END MADEUP KEY-----\n`);
  put("credentials", `[default]\naws_access_key_id = ${made}\n`);
  put("README.md", "# demo\n");
  put("notes.txt", "notes\n");
  put("src/app.js", "console.log(1);\n");
  put("sub/.env", `SUB_TOKEN=${made}\n`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function answer(shell, command, cwd) {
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

// ---------- The known-issues lines ----------

test("a listing reaches its reader through head, uniq, cut, sort -f, Where-Object or a for loop", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -a | head | xargs cat",
      "ls -a | head -n 50 | xargs cat",
      "ls -A | head -100 | xargs cat",
      "ls -a | uniq | xargs cat",
      "ls -a | uniq -u | xargs cat",
      "ls -a | cut -c1- | xargs cat",
      "ls -a | cut -d ' ' -f1 | xargs cat",
      "ls -a | sort -f | xargs cat",
      "ls -a | sort --ignore-case | xargs cat",
      "ls -a | sort -f | uniq | xargs less",
      'ls -a | head | while read f; do cat "$f"; done',
      'for f in $(ls -a); do cat "$f"; done',
      "for f in `ls -a`; do cat $f; done",
      'for f in $(ls -a | grep env); do cat "$f"; done',
      "for f in $(find . -name '.*'); do cat \"$f\"; done",
      "ls -a |\n  head |\n  xargs cat",
      "(ls -a | head) | xargs cat",
      "{ ls -a | uniq; } | xargs cat",
    ],
    cwd,
  );
  assertStopped(
    [
      "gci -Force -Name | Select-String env | % { gc $_.Line }",
      "Get-ChildItem -Force | Select-String -Pattern env -List | ForEach-Object { Get-Content $_.Path }",
      "gci -Force | Where-Object Name -match 'env' | gc",
      "gci -Force | ? Name -match env | Get-Content",
      "Get-ChildItem -Force | Where-Object -Property Name -Match 'npmrc' | Get-Content",
      "Get-ChildItem -Force | Select-Object -First 20 | Get-Content",
    ],
    cwd,
    "PowerShell",
  );
});

test("a grep pattern of stacked runs naming a key file, or with a back-reference, is read", (t) => {
  const cwd = project(t);
  const stack = ".*".repeat(12);
  assertStopped(
    [
      `ls -a | grep '${stack}id_rsa' | xargs cat`,
      `ls -a | grep -E '${stack}credentials' | xargs cat`,
      `ls -a | grep '${stack}npmrc' | xargs cat`,
      "ls -a | grep -E '^(.)\\1*env$' | xargs cat",
      "ls -a | grep -E '^(id)_rsa\\1?$' | xargs cat",
      "ls -a | grep '^\\(\\.\\)npmrc\\1*$' | xargs cat",
    ],
    cwd,
  );
});

test("a recursive PowerShell listing into ForEach-Object whose brace touches the reader is stopped", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "gci -r | %{gc $_}",
      "gci -r | %{gc $_.FullName}",
      "Get-ChildItem -Recurse | ForEach-Object {Get-Content $_.FullName}",
      "gci -Recurse -Force | foreach{cat $_.FullName}",
      "ls -r | %{type $_}",
      "dir -Recurse | ForEach-Object -Process {gc $_.FullName}",
      "& { gci -r | %{gc $_} }",
    ],
    cwd,
    "PowerShell",
  );
  assertStopped(['pwsh -Command "gci -r | %{gc $_}"'], cwd);
});

test("a grep filter with a GNU word anchor or a POSIX class is read", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -a | grep '\\<env' | xargs cat",
      "ls -a | grep '[[:punct:]]env' | xargs cat",
      "ls -a | grep '^[[:punct:]]env$' | xargs cat",
      "ls -a | grep -E '^[[:alpha:]]+$' | xargs cat",
      "ls -a | grep '[[:punct:]]npmrc' | xargs cat",
      "ls -a | grep 'id_rsa\\>' | xargs cat",
    ],
    cwd,
  );
});

test("grep -H or -a, sed --quiet or -n -e, awk's $0 ~, Sort-Object and a Where-Object block are read", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -a | grep -H env | xargs cat",
      "ls -a | grep -a env | xargs cat",
      "ls -a | sed --quiet '/env/p' | xargs cat",
      "ls -a | sed -n -e '/env/p' | xargs cat",
      "ls -a | awk '$0 ~ /env/' | xargs cat",
    ],
    cwd,
  );
  assertStopped(
    [
      "gci -Force | Sort-Object Name | gc",
      "gci -Force | Sort-Object -Property Name | Get-Content",
      "gci -Force | Sort-Object Name -Unique | gc",
      "gci -Force | Where-Object { $_.Name -match 'env' } | gc",
      "gci -Force | ?{ $_.Name -like '*npmrc*' } | Get-Content",
      "gci -Force -File | Where-Object {$_.Name -match 'id_rsa'} | % {gc $_}",
    ],
    cwd,
    "PowerShell",
  );
});

test("Get-ChildItem's -Depth, -LiteralPath and -Hidden piped into gc are read", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "gci -Depth 1 | gc",
      "Get-ChildItem -Depth 2 | Get-Content",
      "gci -r -LiteralPath . | gc",
      "Get-ChildItem -Recurse -LiteralPath . | Get-Content",
      "gci -r -Hidden | gc",
      "Get-ChildItem -Recurse -Hidden | Get-Content",
      "gci -r -Attributes Hidden | gc",
    ],
    cwd,
    "PowerShell",
  );
  assertStopped(['powershell -c "gci -Depth 1 | gc"'], cwd);
});

// ---------- Near forms ----------

test("steps that reach no secret file, or no reader, still pass", (t) => {
  const cwd = project(t);
  assertPasses(
    [
      "ls -a | head",
      "ls | head | xargs echo",
      "ls -a | head | xargs wc -l",
      "ls src | head | xargs -I{} cat src/{}",
      // `ls -a` prints `.` and `..` first, so the first two lines open nothing.
      "ls -a | head -2 | xargs cat",
      // The first 4 bytes of `ls -a` are `.` and `..`, which open nothing.
      "ls -a | head -c 4 | xargs cat",
      "ls -a | cut -c3- | xargs cat",
      "ls -a | grep '[[:upper:]]' | xargs cat",
      "ls -a | grep '\\<README' | xargs cat",
      "ls -a | grep '[:alpha:]' | xargs cat",
      `ls -a | grep '${".*".repeat(12)}md' | xargs cat`,
      "ls -a | sed -n -e '/md$/p' | xargs cat",
      "ls -a | awk '$0 ~ /README/' | xargs cat",
      'for f in $(ls -a); do echo "$f"; done',
      "for f in $(ls src); do cat src/$f; done",
      "(ls src | head) | xargs -I{} cat src/{}",
    ],
    cwd,
  );
  assertPasses(
    [
      "gci -Force | Sort-Object Name",
      "gci -Force | Where-Object Name -match 'md' | gc",
      "gci -Force | Where-Object { $_.Name -match 'md' } | gc",
      "gci -Force -Name | Select-String md | % { gc $_.Line }",
      "gci -Depth 1 -Name",
      "gci -r -Hidden",
      "gci src -Depth 1 | gc",
      "gci src -r | %{gc $_}",
    ],
    cwd,
    "PowerShell",
  );
});

test("PowerShell's -match and Select-String read a pattern as .NET does, without GNU anchors", (t) => {
  const cwd = project(t);
  // In .NET `\<` is a plain `<`, so these match no file.
  assertPasses(
    [
      "gci -Force | ? Name -match '\\<env' | gc",
      "gci -Force | ? Name -match '[[:alpha:]]' | gc",
      "gci -Force -Name | Select-String '\\<env' | % { gc $_ }",
    ],
    cwd,
    "PowerShell",
  );
  assertStopped(
    [
      "gci -Force | ? Name -match '^\\.env$' | gc",
      "gci -r -Force | Select-String KEY | Select-Object -ExpandProperty Path | gc",
    ],
    cwd,
    "PowerShell",
  );
});

test("a line of many steps on a folder past the walk's limit answers within 2 s", (t) => {
  const cwd = project(t);
  const folder = path.join(cwd, "many");
  fs.mkdirSync(folder);
  for (let at = 0; at < 12000; at += 1) fs.writeFileSync(path.join(folder, `file-${at}.txt`), "");
  fs.writeFileSync(path.join(folder, ".env"), "APP_TOKEN=made-up-value\n");
  const pipe = "ls -a many | cut -c1- | sort | uniq | xargs -I{} cat many/{}";
  const started = Date.now();
  assert.equal(answer("Bash", Array(20).fill(pipe).join("; "), cwd).action, "block");
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test("past the walk's limit a listing still hands a key file to the reader", (t) => {
  const cwd = project(t);
  const folder = path.join(cwd, "big");
  fs.mkdirSync(folder);
  for (let at = 0; at < 10050; at += 1) fs.writeFileSync(path.join(folder, `file-${at}.txt`), "");
  fs.copyFileSync(path.join(cwd, "id_rsa"), path.join(folder, "id_rsa"));
  assertStopped(
    ["ls -a big | sort | xargs -I{} cat big/{}", `ls -a big | grep '${".*".repeat(12)}id_rsa' | xargs -I{} cat big/{}`],
    cwd,
  );
  // The same big folder listed in many pipes of one line is read once.
  const segment = "gci big -Depth 2 | ? Name -match 'zz' | gc";
  const started = Date.now();
  assert.equal(answer("PowerShell", Array(100).fill(segment).join("; "), cwd).action, "allow");
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test("PowerShell's select and sort aliases are read like Select-Object and Sort-Object", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "gci -Force | select -First 20 | gc",
      "gci -r | sort Name | gc",
      "gci -r | Select-String . | select -ExpandProperty Path | gc",
    ],
    cwd,
    "PowerShell",
  );
  assertStopped(["ls --all | head -20 | xargs cat"], cwd);
});

// ---------- Other spellings of the steps above ----------

test("head -c, head -qn, sort --version-sort and sort -z are read", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -a | head -c 100 | xargs cat",
      "ls -a | head -c 9 | xargs cat",
      "ls -a | head --bytes=300 | xargs cat",
      "ls -a | head -qn 9 | xargs cat",
      "ls -A | head -qn24 | xargs -n1 cat",
      "ls -a | sort --version-sort | xargs cat",
      "ls -a | sort -z | xargs cat",
      "ls -a | sort -z | head -n 3 | xargs cat",
    ],
    cwd,
  );
});

test("head -c that cuts a name down to a key file's name is read", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-cut-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, "id_rsa.pub"), "ssh-ed25519 AAAAmadeup demo@example\n");
  fs.writeFileSync(path.join(cwd, "notes.txt"), "notes\n");
  // `notes.txt` and its line break are 10 bytes, so 16 leave `id_rsa` of `id_rsa.pub`.
  assertStopped(["ls | sort -r | head -c 16 | xargs cat"], cwd);
  assertPasses(["ls | sort -r | head -c 15 | xargs cat"], cwd);
});

test("Sort-Object -Top or -Bottom and a short -Descending are read", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "gci -Force | Sort-Object -Top 5 | gc",
      "gci -Force | Sort-Object Name -Bottom 5 | gc",
      "gci -Force | sort -des | gc",
      "gci -Force | Sort-Object -Desc Name | Get-Content",
    ],
    cwd,
    "PowerShell",
  );
});

test("Where-Object -eq, -in and a script block calling a string method are read", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "gci -Force | Where-Object Name -eq '.env' | gc",
      "gci -Force | ? Name -in '.env','.npmrc' | gc",
      "gci -Force | ? Name -ne 'README.md' | gc",
      "gci -Force | ? { $_.Name -in 'id_rsa','notes.txt' } | gc",
      "gci -Force | ? { $_.Name.StartsWith('.env') } | gc",
      "gci -Force | Where-Object { $_.Name.Contains('rsa') } | Get-Content",
      "gci -Force | ? -FilterScript { $_.Name.EndsWith('rc') } | gc",
      "gci -Force | ? Name -in ('.env','.npmrc') | gc",
      "gci -Force | ? Name -contains .env | gc",
      "gci -Force | ? Name -notcontains README.md | gc",
      "gci -Force | ? { !$_.Name.EndsWith('.md') } | gc",
      "gci -Force | ? { -not $_.Name.EndsWith('.md') } | gc",
      "gci -Force | ? { $_.Name.StartsWith('.E', 'OrdinalIgnoreCase') } | gc",
      "gci -Force | ? { $_.Name.Equals('.ENV', 'InvariantCultureIgnoreCase') } | gc",
    ],
    cwd,
    "PowerShell",
  );
});

test("sls and Select-String -Context are read like Select-String", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "gci -r -Force | sls . | % { gc $_.Path }",
      "gci -r -Force | Select-String . -Context 1 | % { gc $_.Path }",
      "gci -r -Force | Select-String -Context 2 -Pattern . | % { gc $_.Path }",
      "gci -Force | sls -Context 1,2 env | % { gc $_.Path }",
      "gci -Force | sls -Context:1 KEY | % { gc $_.Path }",
      "gci -Force | sls -co 1 KEY | % { gc $_.Path }",
    ],
    cwd,
    "PowerShell",
  );
});

test("Get-ChildItem's -ah is read as -Hidden", (t) => {
  const cwd = project(t);
  assertStopped(["gci -r -ah | gc", "Get-ChildItem -Recurse -ah | Get-Content"], cwd, "PowerShell");
});

test("those spellings still pass when they reach no secret file", (t) => {
  const cwd = project(t);
  assertPasses(
    [
      "ls -a | head -c 4 | xargs cat",
      "ls src | head -c 50 | xargs -I{} cat src/{}",
      "ls -a | sort -z | xargs echo",
      "ls -a | sort --version-sort",
    ],
    cwd,
  );
  assertPasses(
    [
      "gci -Force | Where-Object Name -eq 'README.md' | gc",
      "gci -Force | ? Name -in 'README.md','notes.txt' | gc",
      "gci -Force | ? { $_.Name.EndsWith('.md') } | gc",
      "gci -Force | ? { $_.Name.StartsWith('READ') } | gc",
      // .NET's StartsWith is case sensitive, and no file here starts with `.ENV`.
      "gci -Force | ? { $_.Name.StartsWith('.ENV') } | gc",
      "gci -Force | ? { $_.Name.StartsWith('.E', 'Ordinal') } | gc",
      "gci src -Force | ? { -not $_.Name.EndsWith('.md') } | gc",
      "gci -Force | ? Name -contains README.md | gc",
      "gci -Force | ? Name -in ('README.md', 'notes.txt') | gc",
      "gci src -Force | Sort-Object -Top 1 | gc",
      "gci -Force | Sort-Object Name -Bottom 3 | gc",
      "gci -r -ah",
    ],
    cwd,
    "PowerShell",
  );
});

test("a step Guard can't read, or an order it can't know, keeps every name of a listing", (t) => {
  const cwd = project(t);
  // Each of these may hand .env or a key file to the reader, and Guard can't see that it doesn't.
  assertStopped(
    [
      // `ls -t`, `sort -n` and `find` give an order Guard doesn't know, so it can't tell what head keeps.
      "ls -t | head -1 | xargs cat",
      "ls -a | sort -n | head -1 | xargs cat",
      "find . -type f | head | xargs cat",
      // uniq -d, tail -c and a back-reference to a group the pattern doesn't have aren't read.
      "ls -a | uniq -d | xargs cat",
      "ls -a | tail -c 100 | xargs cat",
      "ls -a | grep -E '(md)\\2' | xargs cat",
    ],
    cwd,
  );
  assertStopped(
    [
      "gci | Sort-Object LastWriteTime | Select-Object -Last 1 | gc",
      "Get-ChildItem | Where-Object { $_.Length -gt 0 } | gc",
      "gci -Force | ? { $_.Name.StartsWith($prefix) } | gc",
      "gci -Force | ? { $_.Name -notin 'README.md' -and $_.Length -gt 1000000000 } | gc",
      "gci -Force | Sort-Object LastWriteTime -Top 1 | gc",
      "gci -Force -Name | sls md -Context 1 | % { gc $_.Line }",
    ],
    cwd,
    "PowerShell",
  );
});
