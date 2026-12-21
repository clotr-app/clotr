// Guard's shell check and PowerShell's other ways to read a file: .NET's File and StreamReader calls,
// Import-Csv and Import-PowerShellDataFile, and a reader given its path in brackets or through a variable.
// Each is stopped on a secret file the way `gc .env` is, in Claude's PowerShell tool, through `pwsh -c`
// from its Bash tool and in Cursor. The same forms on ordinary files, and calls that don't read, still pass.
"use strict";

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

// A project with secret files Guard knows and ordinary ones. Made-up values.
function project(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-net-readers-")));
  const made = ["made", "up", "value"].join("-");
  const files = {
    ".env": `APP_TOKEN=${made}\n`,
    ".env.example": "APP_TOKEN=\n",
    ".npmrc": `//registry.example.invalid/:_authToken=${made}\n`,
    id_rsa: "made up key\n",
    "README.md": "# demo\n",
    "data.csv": "a,b\n1,2\n",
    "notes.txt": "notes\n",
    "settings.psd1": "@{}\n",
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The answer in Claude's PowerShell tool, through `pwsh -c` in its Bash tool, and in Cursor.
function answers(command, cwd) {
  const asBash = `pwsh -c '${command.replace(/'/g, "'\\''")}'`;
  return {
    PowerShell: guard.inspectShell("claude", { tool_name: "PowerShell", tool_input: { command } }, { cwd }).action,
    Bash: guard.inspectShell("claude", { tool_name: "Bash", tool_input: { command: asBash } }, { cwd }).action,
    Cursor: guard.inspectShell("cursor", { command, cwd }, { cwd }).action,
  };
}

function assertEach(commands, cwd, action) {
  for (const command of commands) {
    const got = answers(command, cwd);
    assert.deepEqual(got, { PowerShell: action, Bash: action, Cursor: action }, command);
  }
}

test("PowerShell keeps backslashes in working folder paths, including paths saved in variables", (t) => {
  const cwd = project(t);
  assertEach(
    ["gc $PWD\\.env", 'Get-Content "$PWD\\.env"', '$f = "$PWD\\.env"; gc ($f)', 'gc "$PWD\\node_modules\\.env"'],
    cwd,
    "block",
  );
  if (process.platform !== "win32") {
    fs.symlinkSync(".env", path.join(cwd, "next.txt"));
    assertEach(["gc $PWD\\next.txt"], cwd, "block");
  }
  assertEach(
    [
      "gc $PWD\\notes.txt",
      '$f = "$PWD\\node_modules\\x"; gc ($f)',
      'Get-Content "$pwd\\reports\\today.txt"',
      "gc $PWD\\tests\\results.txt",
      '$f="$PWD\\notes.txt"; Get-Content $f',
    ],
    cwd,
    "allow",
  );
  assertEach(['gc "$PWD\\notes.txt"; Write-Output "password=otes.txt"'], cwd, "block");
});

// ---------- .NET's file reads ----------

test("a secret file read through .NET's File calls is stopped", (t) => {
  const cwd = project(t);
  const methods = ["ReadAllText", "ReadAllLines", "ReadAllBytes", "ReadLines", "OpenText", "OpenRead"];
  const commands = methods.flatMap((method) => [`[IO.File]::${method}('.env')`, `[System.IO.File]::${method}(".env")`]);
  commands.push(
    "[io.file]::readalltext('.env')",
    "[IO.File]::ReadAllTextAsync('.env').Result",
    "[IO.File]::ReadAllLinesAsync('.env').Result",
    "[IO.File]::Open('.env', 'Open', 'Read')",
    "$t = [IO.File]::ReadAllText('.env')",
    "Write-Output ([IO.File]::ReadAllText('.env'))",
    "[IO.File]::ReadAllText('.env').Length",
  );
  assertEach(commands, cwd, "block");
});

test("a secret file read through a StreamReader or FileStream is stopped", (t) => {
  const cwd = project(t);
  assertEach(
    [
      "[IO.StreamReader]::new('.env').ReadToEnd()",
      "[System.IO.StreamReader]::new('.env')",
      "New-Object IO.StreamReader '.env'",
      "(New-Object IO.StreamReader('.env')).ReadToEnd()",
      "New-Object -TypeName System.IO.StreamReader -ArgumentList '.env'",
      "[IO.FileStream]::new('.env', 'Open')",
    ],
    cwd,
    "block",
  );
});

// ---------- PowerShell's imports ----------

test("a secret file read by Import-Csv or Import-PowerShellDataFile is stopped", (t) => {
  const cwd = project(t);
  assertEach(
    [
      "Import-Csv .env",
      "Import-Csv -Path .env",
      "Import-Csv -LiteralPath '.env'",
      "ipcsv .env",
      "Import-Csv .env -Delimiter ';'",
      "Import-PowerShellDataFile .env",
      "Import-PowerShellDataFile -Path id_rsa",
    ],
    cwd,
    "block",
  );
});

// ---------- Paths in brackets and variables ----------

test("a reader given its path in brackets or through a variable is stopped", (t) => {
  const cwd = project(t);
  assertEach(
    [
      "$f='.env'; gc ($f)",
      "$f = '.env'; Get-Content -Path ($f)",
      "$f = '.env'; [IO.File]::ReadAllText($f)",
      "$f = '.env'; Import-Csv ($f)",
      '$f = "$PWD\\.env"; gc $f',
      "$f = $PWD\\.env; gc ($f)",
      '$f = "$PWD\\.env"; [IO.File]::ReadAllText($f)',
      "[IO.File]::ReadAllText([IO.Path]::Combine($PWD,'.env'))",
      "Import-Csv ([IO.Path]::Combine($PWD,'.env'))",
    ],
    cwd,
    "block",
  );
});

// ---------- Paths and other secret files ----------

test("each .NET and import form stops on a full or relative path and on the other secret files", (t) => {
  const cwd = project(t);
  const commands = [];
  for (const name of [".env", ".npmrc", "id_rsa"]) {
    for (const where of [name, `.\\${name}`, `$PWD\\${name}`, `C:\\proj\\${name}`]) {
      commands.push(
        `[IO.File]::ReadAllText('${where}')`,
        `[System.IO.File]::ReadAllLines("${where}")`,
        `[IO.StreamReader]::new('${where}')`,
        `Import-Csv ${where}`,
        `Import-PowerShellDataFile "${where}"`,
        `$f = '${where}'; gc ($f)`,
      );
    }
  }
  assertEach(commands, cwd, "block");
});

// ---------- What still passes ----------

test("the same forms on ordinary files, and .NET calls that don't read a file, pass", (t) => {
  const cwd = project(t);
  assertEach(
    [
      "[IO.File]::ReadAllText('README.md')",
      '[System.IO.File]::ReadAllLines("$PWD\\README.md")',
      "[IO.File]::ReadAllText('.env.example')",
      "Import-Csv data.csv",
      "Import-Csv .\\data.csv | Format-Table",
      "Import-PowerShellDataFile settings.psd1",
      "[IO.StreamReader]::new('notes.txt').ReadToEnd()",
      "[IO.File]::Exists('.env')",
      "Test-Path .env",
      "[IO.File]::WriteAllText('notes.txt', 'x')",
      "[IO.File]::WriteAllText('.env', 'APP=1')",
      "[IO.FileStream]::new('.env', 'CreateNew')",
      "New-Object IO.StreamWriter '.env'",
      "New-Object System.Collections.ArrayList",
      "[IO.Path]::Combine($PWD,'.env')",
      "$f = '.env'; Test-Path ($f)",
      "$f = 'README.md'; gc ($f)",
      '$f = "$PWD\\README.md"; gc $f',
    ],
    cwd,
    "allow",
  );
});
