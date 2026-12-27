"use strict";
// Some files are only named like secrets: the example of a local env file, a source file called secrets.ts. Guard lets
// those be read when nothing on the command line could have put anything in them. Sample values are made up.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { isSecretFile } = require("../apps/guard/lib/secret-files.js");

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

const REAL_ENV = "SAMPLE_TOKEN=made-up-value\n";
const SOURCE = "export const name = process.env.SECRET_NAME;\n";
const PASSWORD_SOURCE = 'export const db = { password: "Xk29vQpL7mRt" };\n';

// A project with real secret files beside files that are only named like them.
const MIXED_PROJECT = {
  ".env": REAL_ENV,
  ".env.local": REAL_ENV,
  "secrets.json": REAL_ENV,
  "config/secrets.json": REAL_ENV,
  ".env.example": "SAMPLE_TOKEN=\n",
  ".env.local.example": "SAMPLE_TOKEN=\n",
  ".env.prod.example": "SAMPLE_TOKEN=\n",
  "secrets.ts": SOURCE,
  "secrets.md": "# Secrets\n",
  "src/secrets.ts": SOURCE,
  "src/.env.local.example": "SAMPLE_TOKEN=\n",
  "docs/setup.md": "# Setup\n",
};
const ENV_EXAMPLE_PROJECT = { ".env.local.example": "PORT=\n", "src/server.js": "listen(process.env.PORT);\n" };
const SOURCE_PROJECT = { "src/secrets.ts": SOURCE, "docs/app.secrets.md": "# Secrets\n", "notes.txt": "notes\n" };

// A temp folder holding `files`, each path with its text.
function folderOf(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-lookalikes-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
}

function shell(root, command, { tool = "Bash", ...options } = {}) {
  const outcome =
    tool === "Cursor"
      ? guard.inspectShell("cursor", { command, cwd: root }, { cwd: root, ...options })
      : guard.inspectShell(
          "claude",
          { tool_name: tool, tool_input: { command, cwd: root } },
          { cwd: root, ...options },
        );
  assert.ok(!outcome.internalError, `${tool}: ${command}`);
  return outcome.action;
}

function assertStops(root, command, tools = ["Bash", "PowerShell", "Cursor"]) {
  for (const tool of tools) assert.strictEqual(shell(root, command, { tool }), "block", `${tool}: ${command}`);
}

// Guard reads a command two ways, and either can stop it, so a command that runs is quiet in both.
function assertRuns(root, command, tools = ["Bash", "PowerShell", "Cursor"]) {
  for (const tool of tools) {
    for (const shellReading of [undefined, "first", "new"]) {
      const reading = shellReading || "both readings";
      assert.strictEqual(shell(root, command, { tool, shellReading }), "allow", `${tool}, ${reading}: ${command}`);
    }
  }
}

function claudeReads(root, file) {
  const input = { file_path: path.join(root, file) };
  return guard.inspectRead("claude", { tool_name: "Read", tool_input: input }, { cwd: root }).action;
}

function claudeGreps(root, input) {
  const search = { pattern: "PORT", output_mode: "content", ...input };
  return guard.inspectRead("claude", { tool_name: "Grep", tool_input: search }, { cwd: root }).action;
}

// ---------- Must still stop ----------

const REAL_SECRET_FILES = [
  ".env",
  ".env.local",
  ".env.example.local",
  ".env.production",
  ".env.template.local",
  ".env.bak",
  ".env.example.bak",
  ".env.example.production",
  ".env.secrets.ts",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "secrets.toml",
  "secrets.env",
  "secrets.enc.yaml",
  "secrets.tfvars",
  "secrets.txt",
  "secrets.py",
  "secrets.php",
  "secrets.rb",
  "secrets.tf",
  "secrets.local",
  "secrets.ts.json",
  "secrets.ts.bak",
  "config/app.secrets.yaml",
  "config/app.secrets.ts.json",
  ".secrets",
  "credentials",
];

test("real secret files still stop", (t) => {
  for (const name of REAL_SECRET_FILES) {
    const root = folderOf(t, { [name]: REAL_ENV });
    assertStops(root, `cat ${name}`);
    assert.strictEqual(claudeReads(root, name), "block", name);
  }
});

test("a lookalike's own name still counts as secret, so every copy to one gets the old answer", () => {
  for (const name of ["secrets.ts", "app.secrets.md", ".env.local.example"]) assert.ok(isSecretFile(name), name);
});

const REAL_SECRETS_ON_THE_LINE = [
  "cat .env.example .env",
  "cat src/secrets.ts .env",
  "cat src/secrets.ts; cat .env",
  "cat src/secrets.ts && cat config/secrets.json",
  "cat src/secrets.ts | grep -f .env",
  "grep -rn TOKEN . src/secrets.ts",
  "cd config && cat secrets.json",
  "cat ~/.aws/credentials",
  "cat src/secrets.ts ~/.aws/credentials",
];

const COPIES_READ_BACK = [
  "cat .env>src/secrets.ts; cat src/secrets.ts",
  "cat .env>secrets.ts; cat secrets.ts",
  "cat .env> secrets.ts; cat secrets.ts",
  "cat .env > secrets.ts && cat secrets.ts",
  "cat .env*>secrets.ts; cat secrets.ts",
  "cat .env | tee secrets.ts; cat secrets.ts",
  "cat config/secrets.json>>secrets.md; cat secrets.md",
  "cat .env> .env.prod.example; cat .env.prod.example",
  "grep TOKEN .env> secrets.md; cat secrets.md",
  "git show HEAD:.env>secrets.ts; cat secrets.ts",
  "git show HEAD:.env> secrets.ts; cat secrets.ts",
  'cat "$HOME"/.aws/credentials>secrets.md; cat secrets.md',
  'cat "$PWD"/.env>secrets.ts; cat secrets.ts',
  'git show "$(git rev-parse HEAD):.env">secrets.ts; cat secrets.ts',
  'F=.env; cat "$F">secrets.ts; cat secrets.ts',
  "for f in .env*; do cat $f >> secrets.md; done; cat secrets.md",
  "ssh box cat .env > secrets.ts; cat secrets.ts",
  "scp host:.env.local .env.local.example && cat .env.local.example",
  "cp .env secrets.ts; cat secrets.ts",
  "cp .env secrets.ts && head -5 secrets.ts",
  "ln -s .env secrets.ts; cat secrets.ts",
  "cp .env.local .env.local.example",
];

const LINES_WITH_MORE_THAN_READS = [
  'xargs cat <<< "secrets.json secrets.ts"',
  'xargs cat <<< "secrets.json notes.md"',
  'xargs cat <<< ".env.local .env.local.example"',
  'xargs cat <<< ".env src/secrets.ts"',
  `echo "config/secrets.json,src/secrets.ts" | tr , '\\n' | xargs cat`,
  'FILES=".env src/secrets.ts"; cat $FILES',
  'FILES="$HOME/.aws/credentials src/secrets.ts"; cat $FILES',
  'FILES=".env:src/secrets.ts"; echo $FILES | tr ":" "\\n" | xargs cat',
  "cat secrets.ts > copy.txt",
  "cat secrets.ts 2>/dev/null",
  "cat < secrets.ts",
  "cat $(echo secrets.ts)",
  "cat {secrets.ts,.env}",
  "cat secrets.ts &",
  "cat secrets.ts\ncat .env",
  'bash -c "cat secrets.ts"',
  "sort secrets.ts",
  "node secrets.ts; cat secrets.ts",
  'grep --file=.env "x" secrets.ts',
  'sed -n "w secrets.md" notes.txt; cat secrets.md',
  "sed -i s/a/b/ secrets.ts",
  "less -o secrets.md notes.txt; cat secrets.md",
  "find . -name secrets.ts -exec cat {} +",
  "type secrets.json,secrets.ts",
];

for (const command of [...REAL_SECRETS_ON_THE_LINE, ...COPIES_READ_BACK, ...LINES_WITH_MORE_THAN_READS]) {
  test(`${command} still stops`, (t) => {
    const root = folderOf(t, MIXED_PROJECT);
    assert.strictEqual(shell(root, command), "block", command);
  });
}

test("PowerShell and Cursor still stop a copy to a lookalike", (t) => {
  const root = folderOf(t, MIXED_PROJECT);
  assertStops(root, "Get-Content .env>secrets.ts; Get-Content secrets.ts", ["PowerShell", "Cursor"]);
  assertStops(root, "Get-Content .env | Set-Content secrets.ts; Get-Content secrets.ts", ["PowerShell", "Cursor"]);
  assertStops(root, "type config\\secrets.json>src\\secrets.ts", ["PowerShell", "Cursor"]);
  assertStops(root, 'cmd /c "type .env> secrets.ts & type secrets.ts"', ["PowerShell", "Cursor"]);
  assertStops(root, "Copy-Item .env.local .env.local.example", ["PowerShell", "Cursor"]);
  assertStops(root, "dir . | Select-String TOKEN; Get-Content secrets.ts", ["PowerShell", "Cursor"]);
});

test("a copy of a lookalike with anything else on the line still stops", (t) => {
  const root = folderOf(t, MIXED_PROJECT);
  for (const command of [
    "cp .env.local.example .env; cat .env",
    "cp .env.local.example .env.local && cat .env.local",
    "cp .env.local.example .env.local secrets",
    "cp .env.local .env.local.example copies",
    "cp src/secrets.ts out.ts; cat .env",
  ]) {
    assert.strictEqual(shell(root, command), "block", command);
  }
});

const READS_OF_A_CREDENTIALS_FOLDER = [
  'grep -rn "class" src/credentials',
  "grep -r key config/credentials",
  "cp -r src/credentials dist/",
  "tar -czf - credentials",
  "docker cp credentials c:/x",
  "ls credentials | xargs cat",
  "less credentials",
];

for (const command of READS_OF_A_CREDENTIALS_FOLDER) {
  test(`${command} still stops with a real .env in the folder`, (t) => {
    const files = { "src/credentials/.env": REAL_ENV, "config/credentials/.env": REAL_ENV };
    assertStops(folderOf(t, { ...files, "credentials/.env": REAL_ENV }), command, ["Bash"]);
  });
}

test("a lookalike in a folder called credentials still stops", (t) => {
  const root = folderOf(t, { "src/credentials/secrets.ts": SOURCE });
  assertStops(root, "cat src/credentials/secrets.ts");
  assertStops(root, "cd src/credentials && cat secrets.ts");
  assert.strictEqual(claudeReads(root, "src/credentials/secrets.ts"), "block");
  assert.strictEqual(claudeGreps(root, { path: path.join(root, "src/credentials") }), "block");
});

test("a folder search still stops at a real secret file beside a lookalike", (t) => {
  const root = folderOf(t, MIXED_PROJECT);
  assertStops(root, "grep -rn TOKEN .", ["Bash"]);
  assertStops(root, "rg --hidden TOKEN", ["Bash"]);
  assertStops(folderOf(t, ENV_EXAMPLE_PROJECT), "grep -rn PORT . > hits.txt", ["Bash"]);
  assert.strictEqual(claudeGreps(root, { path: root }), "block");
});

// A file beside the lookalike can hold a secret under a name Guard doesn't know, such as `prod.env`, and the search
// would print it.
test("a search of a whole folder that holds a lookalike still stops", (t) => {
  const root = folderOf(t, { ...ENV_EXAMPLE_PROJECT, "src/secrets.ts": SOURCE, "src/config/prod.env": REAL_ENV });
  for (const command of [
    "grep -rn TOKEN src",
    "grep -rn TOKEN .",
    "rg TOKEN src",
    "cd src && grep -rn TOKEN .",
    "grep -rn TOKEN src src/secrets.ts",
  ]) {
    assertStops(root, command, ["Bash", "PowerShell"]);
  }
  assert.strictEqual(claudeGreps(root, { path: path.join(root, "src") }), "block");
  assert.strictEqual(claudeGreps(root, {}), "block");
});

test("a line that names a lookalike and searches another folder still stops", (t) => {
  const root = folderOf(t, {
    ...ENV_EXAMPLE_PROJECT,
    "src/secrets.ts": SOURCE,
    "src/config/prod.env": REAL_ENV,
    "config/prod.env": REAL_ENV,
  });
  for (const command of [
    "grep -rn TOKEN .env.local.example config",
    "grep -rn TOKEN config src/secrets.ts",
    "grep -rne TOKEN src/secrets.ts config",
    "rg -n TOKEN .env.local.example config",
    "rg -n TOKEN .env.local.example .",
    "cat .env.local.example && grep -rn TOKEN config",
    "cat .env.local.example; rg -n TOKEN config",
    "cat src/secrets.ts && rg TOKEN",
    "rg TOKEN; cat src/secrets.ts",
    "cat src/secrets.ts | head -5 && grep -rn TOKEN config",
    "cd src && cat secrets.ts && grep -rn TOKEN config",
    "cd src && cat secrets.ts && rg TOKEN",
  ]) {
    assertStops(root, command);
  }
  if (process.platform === "win32") {
    assertStops(root, "type src\\secrets.ts; findstr /s /n TOKEN config\\*", ["PowerShell"]);
    assertStops(root, "type src\\secrets.ts; findstr /s /n TOKEN prod.env", ["PowerShell"]);
  }
});

test("Claude's Read of a lookalike with a password in it still stops or asks", (t) => {
  const root = folderOf(t, { "src/secrets.ts": PASSWORD_SOURCE, ".env.local.example": "DB_PASSWORD=Xk29vQpL7mRt\n" });
  assert.notStrictEqual(claudeReads(root, "src/secrets.ts"), "allow");
  assert.notStrictEqual(claudeReads(root, ".env.local.example"), "allow");
});

test("a lookalike that's a link, a folder, a missing file or one Guard can't read as text still stops", (t) => {
  const root = folderOf(t, { ".env": REAL_ENV, "secrets.go/notes.txt": "notes\n", "secrets.rs": "\0\u0001\0\0" });
  fs.linkSync(path.join(root, ".env"), path.join(root, "secrets.ts"));
  const names = ["secrets.ts", "secrets.go", "secrets.md"];
  try {
    fs.symlinkSync(path.join(root, ".env"), path.join(root, "secrets.js"));
    names.push("secrets.js");
  } catch {
    // Windows needs a setting turned on to make this kind of link.
  }
  for (const name of names) {
    assertStops(root, `cat ${name}`);
    assert.strictEqual(claudeReads(root, name), "block", name);
  }
  for (const name of names.filter((file) => file !== "secrets.go")) {
    assert.strictEqual(claudeGreps(root, { path: path.join(root, name) }), "block", name);
  }
  assert.strictEqual(claudeReads(root, "secrets.rs"), "block");
});

test("a lookalike on another computer still stops", (t) => {
  const root = folderOf(t, SOURCE_PROJECT);
  assertStops(root, "cat //host.example/share/secrets.ts");
  const read = { tool_name: "Read", tool_input: { file_path: "//host.example/share/secrets.ts" } };
  assert.strictEqual(guard.inspectRead("claude", read, { cwd: root }).action, "block");
});

// ---------- Must run ----------

test("reading or copying the example of a local env file runs", (t) => {
  const root = folderOf(t, { ...ENV_EXAMPLE_PROJECT, ".env.production.sample": "PORT=\n" });
  assertRuns(root, "cat .env.local.example");
  assertRuns(root, "cat .env.production.sample");
  assertRuns(root, "Get-Content .env.local.example", ["PowerShell", "Cursor"]);
  assertRuns(root, "cp .env.local.example .env.local");
  assertRuns(root, "Copy-Item .env.local.example .env.local", ["PowerShell", "Cursor"]);
  assert.strictEqual(claudeReads(root, ".env.local.example"), "allow");
});

test("reading a source or docs file named after secrets runs", (t) => {
  const root = folderOf(t, SOURCE_PROJECT);
  for (const command of [
    "cat src/secrets.ts",
    "cat ./src/secrets.ts docs/app.secrets.md notes.txt",
    'cat "src/secrets.ts"',
    "head -n 20 src/secrets.ts",
    "sed -n 1,40p src/secrets.ts",
    "wc -l src/secrets.ts",
    'grep -n "class" src/secrets.ts',
    "grep -rn class src/secrets.ts",
    "rg -n class src/secrets.ts",
    "cat src/secrets.ts | head -20",
    "cat src/secrets.ts && cat notes.txt",
    "cat notes.txt; cat src/secrets.ts",
    "pwd; ls src; cat src/secrets.ts",
    "cd src && cat secrets.ts",
    "cd src; cat secrets.ts | grep name",
    "grep -rn class src/secrets.ts notes.txt",
    "cd src && grep -rn class secrets.ts",
    "cat src/secrets.ts && rg -n notes notes.txt",
    "ls -R src && cat src/secrets.ts",
  ]) {
    assertRuns(root, command);
  }
  assertRuns(root, "Get-Content src/secrets.ts -TotalCount 20", ["PowerShell"]);
  assertRuns(root, "Select-String -Path src/secrets.ts -Pattern name", ["PowerShell", "Cursor"]);
  // Off Windows a backslash is part of a file's name, so these two only name the file there.
  if (process.platform === "win32") {
    assertRuns(root, "Get-Content src\\secrets.ts -TotalCount 20", ["PowerShell"]);
    assertRuns(root, "findstr /n name src\\secrets.ts", ["PowerShell"]);
  }
  assert.strictEqual(claudeReads(root, "src/secrets.ts"), "allow");
  assert.strictEqual(claudeGreps(root, { path: path.join(root, "src/secrets.ts") }), "allow");
});

test("Claude's own search of a lookalike stops when a key is in it, as its read does", (t) => {
  const root = folderOf(t, {
    "src/secrets.ts": PASSWORD_SOURCE,
    "docs/app.secrets.md": `# Setup\n\n${REAL_ENV}`,
    "src/plain/secrets.ts": SOURCE,
  });
  for (const name of ["src/secrets.ts", "docs/app.secrets.md"]) {
    const file = path.join(root, name);
    assert.strictEqual(claudeReads(root, name), "block", name);
    for (const input of [{ path: file }, { path: name }, { path: file, glob: "*" }, { path: file, "-n": true }]) {
      assert.strictEqual(claudeGreps(root, input), "block", `${name} ${JSON.stringify(input)}`);
    }
    // A search that only lists file names shows no text.
    assert.strictEqual(claudeGreps(root, { path: file, output_mode: "files_with_matches" }), "allow", name);
  }
  assert.strictEqual(claudeGreps(root, { path: path.join(root, "src/plain/secrets.ts") }), "allow");
});

test("Claude's own search of a lookalike asks first when it holds a service account file", (t) => {
  const root = folderOf(t, { "secrets.ts": '{ "type": "service_account" }\n', "plain/secrets.ts": SOURCE });
  const answer = (name) => {
    const input = { pattern: "type", path: path.join(root, name), output_mode: "content" };
    const outcome = guard.inspectRead("claude", { tool_name: "Grep", tool_input: input, cwd: root }, { cwd: root });
    return JSON.parse(guard.readHookOutput("claude", outcome).stdout).hookSpecificOutput;
  };
  const asked = answer("secrets.ts");
  assert.strictEqual(asked.permissionDecision, "ask");
  assert.match(asked.permissionDecisionReason, /found a service account file in/);
  assert.strictEqual(answer("plain/secrets.ts"), undefined);
  // A read shows the whole file, so it's still stopped.
  assert.strictEqual(claudeReads(root, "secrets.ts"), "block");
});

test("Claude's own search of a lookalike checks its text when looking for a folder there fails", (t) => {
  const root = folderOf(t, { "keyed/secrets.ts": PASSWORD_SOURCE, "secrets.ts": SOURCE });
  t.mock.method(fs, "opendirSync", () => {
    throw Object.assign(new Error("disk error"), { code: "EIO" });
  });
  assert.strictEqual(claudeGreps(root, { path: path.join(root, "keyed/secrets.ts") }), "block");
  assert.strictEqual(claudeGreps(root, { path: path.join(root, "secrets.ts") }), "allow");
});

test("Claude's own search of a big lookalike goes on with a note, unless a key is in the part Guard checks", (t) => {
  const filler = "// filler\n".repeat(30_000);
  const root = folderOf(t, {
    "secrets.ts": filler,
    "keyed/secrets.ts": PASSWORD_SOURCE + filler,
    "late/secrets.ts": filler + PASSWORD_SOURCE,
  });
  const search = (name) => {
    const input = { pattern: "x", path: path.join(root, name), output_mode: "content" };
    return guard.inspectRead("claude", { tool_name: "Grep", tool_input: input, cwd: root }, { cwd: root });
  };
  for (const name of ["secrets.ts", "late/secrets.ts"]) {
    // A read shows the whole file, so it keeps the name rule.
    assert.strictEqual(claudeReads(root, name), "block", name);
    const outcome = search(name);
    assert.strictEqual(outcome.action, "allow", name);
    assert.match(JSON.stringify(guard.readHookOutput("claude", outcome)), /checked the first 256 KiB/, name);
  }
  assert.strictEqual(search("keyed/secrets.ts").action, "block");
});

test("every code and docs ending on the list can be read", (t) => {
  for (const ending of "js jsx mjs cjs ts tsx go java kt cs swift rs md mdx rst".split(" ")) {
    const root = folderOf(t, { [`secrets.${ending}`]: "sample\n", [`app.secrets.${ending}`]: "sample\n" });
    assertRuns(root, `cat secrets.${ending} app.secrets.${ending}`, ["Bash"]);
    assert.strictEqual(claudeReads(root, `app.secrets.${ending}`), "allow", ending);
  }
});

test("a lookalike in a folder with a space in its name runs", (t) => {
  const root = folderOf(t, { "My Projects/src/secrets.ts": SOURCE });
  assertRuns(root, 'cat "My Projects/src/secrets.ts"');
  assertRuns(root, 'cd "My Projects" && cat src/secrets.ts');
  assert.strictEqual(claudeReads(root, "My Projects/src/secrets.ts"), "allow");
});

// A password made of plain words isn't found in the text, so only its name can stop the read.
const WORDS_SOURCE = 'export const password = "winter is coming";\n';

test("the other assistants' reads of a lookalike, and an add-on's, are stopped by its name", (t) => {
  const root = folderOf(t, { "src/secrets.ts": WORDS_SOURCE });
  const file = path.join(root, "src/secrets.ts");
  const events = {
    claude: { tool_name: "mcp__fs__read_text_file", tool_input: { path: file } },
    cursor: { file_path: file, content: WORDS_SOURCE },
    windsurf: { tool_info: { file_path: file } },
    gemini: { tool_name: "read_file", tool_input: { file_path: file } },
    cline: { preToolUse: { toolName: "read_file", parameters: { path: file } } },
  };
  for (const [tool, event] of Object.entries(events)) {
    assert.strictEqual(guard.inspectRead(tool, event, { cwd: root }).action, "block", tool);
  }
  const addOnRead = { tool_name: "mcp_fs_read_text_file", tool_input: { path: file } };
  assert.strictEqual(guard.inspectRead("gemini", addOnRead, { cwd: root }).action, "block", "Gemini's add-on");
  assert.strictEqual(claudeReads(root, "src/secrets.ts"), "allow", "Claude's own Read");
});

test("another assistant's search that names a lookalike is stopped by its name", (t) => {
  const root = folderOf(t, { "src/secrets.ts": WORDS_SOURCE });
  const search = { pattern: "password", output_mode: "content", path: path.join(root, "src/secrets.ts") };
  const events = {
    claude: { tool_name: "mcp__fs__grep", tool_input: search },
    gemini: { tool_name: "search_file_content", tool_input: search },
  };
  for (const [tool, event] of Object.entries(events)) {
    assert.strictEqual(guard.inspectRead(tool, event, { cwd: root }).action, "block", tool);
  }
  assert.strictEqual(claudeGreps(root, search), "allow", "Claude's own Grep");
});

// Cursor's hook for an add-on's tools only glances at the file's shape, so nothing would look for a password in it.
test("a Cursor add-on's read of a lookalike is stopped by its name", (t) => {
  const root = folderOf(t, SOURCE_PROJECT);
  const read = (file) =>
    guard.inspectTool("cursor", { tool_name: "read_text_file", tool_input: { path: file } }, { cwd: root }).action;
  assert.strictEqual(read(path.join(root, "src/secrets.ts")), "block");
  assert.strictEqual(read(path.join(root, "notes.txt")), "allow");
});

test("a lookalike too long to read whole keeps the stop its name gives it", (t) => {
  const long = `${SOURCE.repeat(7000)}${PASSWORD_SOURCE}`;
  const root = folderOf(t, { "src/secrets.ts": long, "src/config.ts": long });
  assert.strictEqual(claudeReads(root, "src/secrets.ts"), "block");
  assert.strictEqual(claudeReads(root, "src/config.ts"), "allow");
});

// Starting Git is most of what a check costs, and the second look at a lookalike's line needs the same answer. Guard
// takes its process functions as it loads, so a fresh Node counts them.
test("a command that reads a lookalike asks Git for the repository once", (t) => {
  const root = folderOf(t, SOURCE_PROJECT);
  assert.strictEqual(spawnSync("git", ["init", "-q"], { cwd: root, windowsHide: true }).status, 0);
  const script = `
    const processes = require("child_process");
    let asked = 0;
    for (const name of ["spawnSync", "execFileSync"]) {
      const start = processes[name];
      processes[name] = (program, args, ...rest) => {
        if (args.includes("--show-toplevel")) asked += 1;
        return start(program, args, ...rest);
      };
    }
    const guard = require(${JSON.stringify(path.join(GUARD_DIR, "bin", "clotr-guard.js"))});
    const event = { tool_name: "Bash", tool_input: { command: "cat src/secrets.ts" } };
    const { action } = guard.inspectShell("claude", event, { cwd: process.cwd() });
    console.log(action, asked);
  `;
  const run = spawnSync(process.execPath, ["-e", script], { cwd: root, encoding: "utf8", windowsHide: true });
  assert.strictEqual(run.stdout.trim(), "allow 1", run.stderr);
});
