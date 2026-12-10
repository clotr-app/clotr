// A read that names its file under any field: `filePath`, `uri`, a nested object or an array, not only `path`
// and `file_path`. Each client's read is checked the same way. Sample values are made up.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const url = require("url");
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
const guard = require("../apps/guard/bin/clotr-guard.js");
const { namedReadPaths } = require("../apps/guard/lib/hooks/file-read-tools.js");
const SCRIPT = path.join(GUARD_DIR, "bin", "clotr-guard.js");

// ---------- A made-up project ----------

function tempProject(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-read-fields-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    ".env": "APP_NAME=made-up-value\n",
    "keys/id_rsa": "made-up key file\n",
    "home/.aws/credentials": "[default]\nregion = made-up\n",
    "README.md": "# Demo\n",
    "notes.txt": "A plain note.\n",
    "app.js": "console.log('hi');\n",
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

// ---------- Each client's read, checked in this process ----------

// The add-on reads the hooks see, one per client, as each sends it. Gives "block" or "allow".
const CLIENTS = {
  "gemini mcp_fs_read_file": (root, input) =>
    guard.inspectRead("gemini", { tool_name: "mcp_fs_read_file", tool_input: input }, { cwd: root }),
  "gemini docs__read_text_file": (root, input) =>
    guard.inspectRead("gemini", { tool_name: "docs__read_text_file", tool_input: input }, { cwd: root }),
  "claude mcp__fs__read_file": (root, input) =>
    guard.inspectTool("claude", { tool_name: "mcp__fs__read_file", tool_input: input, cwd: root }, { cwd: root }),
  "cursor read_file": (root, input) =>
    guard.inspectTool("cursor", { tool_name: "read_file", tool_input: input, cwd: root }, { cwd: root }),
  "cline read_file": (root, input) =>
    guard.inspectRead("cline", { preToolUse: { toolName: "read_file", parameters: input } }, { cwd: root }),
};

function answers(root, input) {
  return Object.entries(CLIENTS).map(([client, check]) => [client, check(root, input).action]);
}

// ---------- Secret files under any field ----------

test("a read that names a secret file under any field is stopped on every client", (t) => {
  const root = tempProject(t);
  const inputs = [
    { filePath: ".env" },
    { filePath: path.join(root, "keys/id_rsa") },
    { file: "keys/id_rsa" },
    { filename: ".env" },
    { target: path.join(root, ".env") },
    { source: "keys/id_rsa" },
    { uri: `file://${root}/.env` },
    { uri: `file://localhost${root}/keys/id_rsa` },
    { uri: "keys/id_rsa" },
    { paths: ["README.md", ".env"] },
    { args: { file: ".env" } },
    { files: [{ path: "keys/id_rsa" }] },
    { FilePath: ".env" },
    { PATH: path.join(root, "keys/id_rsa") },
    { resource: { uri: `file://${root}/.env` } },
    { encoding: "utf-8", filePath: "home/.aws/credentials" },
    { filePath: "id_rsa_link", note: "keys/id_rsa" },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "block", `${client} ${JSON.stringify(input)}`);
    }
  }
});

test("a file link spelled with escapes, a query or a fragment names the same secret file", (t) => {
  const root = tempProject(t);
  const inputs = [
    { uri: `file://${root}/%2Eenv` },
    { uri: `FILE://${root}/keys/id%5Frsa` },
    { uri: `file://${root}/.env?version=2` },
    { uri: `file://${root}/.env#top` },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "block", `${client} ${JSON.stringify(input)}`);
    }
  }
});

test("a read that names its secret file with a bare name and nothing else is stopped", (t) => {
  const root = tempProject(t);
  fs.copyFileSync(path.join(root, "keys/id_rsa"), path.join(root, "id_rsa"));
  for (const [client, action] of answers(root, { name: "id_rsa" })) assert.equal(action, "block", client);
});

// ---------- Everyday reads still run ----------

test("everyday reads under any field, and values that aren't paths, still run on every client", (t) => {
  const root = tempProject(t);
  const inputs = [
    { filePath: "README.md" },
    { uri: `file://${root}/app.js` },
    { paths: ["README.md", "notes.txt"] },
    { args: { file: "app.js" } },
    { files: [{ path: "notes.txt" }] },
    { notes: "hello" },
    { query: "x" },
    { limit: 20 },
    {},
    { message: "read the readme please" },
    { query: "where is .env loaded?" },
    { url: "https://example.com/.env" },
    { mimeType: "text/plain", path: "README.md" },
    { owner: "o", repo: "r", path: "README.md" },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "allow", `${client} ${JSON.stringify(input)}`);
    }
  }
});

// ---------- The one place that finds a read's files ----------

test("namedReadPaths finds the file under any key, nested or listed, and leaves other values out", () => {
  const found = (args) => namedReadPaths(args).map((item) => item.path);
  assert.deepEqual(found({ filePath: ".env", limit: 5 }), [".env"]);
  assert.deepEqual(found({ a: { b: [{ c: "x/y.txt" }] } }), ["x/y.txt"]);
  assert.deepEqual(found({ uri: "file:///srv/app/.env" }), ["/srv/app/.env"]);
  assert.deepEqual(found({ uri: "file://localhost/srv/a%20b/.env" }), ["/srv/a b/.env"]);
  assert.deepEqual(found({ uri: "file:///C:/proj/.env" }), ["C:/proj/.env"]);
  assert.deepEqual(found({ uri: "file://server/share/.env" }), ["//server/share/.env"]);
  assert.deepEqual(found({ url: "https://example.com/.env", note: "line one\nline two" }), []);
  assert.deepEqual(found({ path: "README.md", encoding: "utf8" }), ["README.md"]);
  assert.deepEqual(found({ query: "x" }), ["x"]);
  assert.equal(namedReadPaths(JSON.parse(`${"[".repeat(1100)}".env"${"]".repeat(1100)}`)), null);
});

// ---------- Through each client's hook ----------

// Runs a hook the way the assistant runs it, and gives "stop" or "allow".
function hookAnswer(root, args, event) {
  const home = path.join(root, "home");
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: root,
    input: JSON.stringify({ cwd: root, ...event }),
    encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home, CLOTR_GUARD_DATA_DIR: path.join(root, ".state") },
  });
  if (run.status === 2) return "stop";
  const answer = JSON.parse(run.stdout || "{}");
  const decision =
    answer.hookSpecificOutput?.permissionDecision || answer.decision || answer.permission || answer.cancel;
  return ["deny", "ask", "block", true].includes(decision) ? "stop" : "allow";
}

test("each client's hook stops a secret file named under another field and lets an everyday read run", (t) => {
  const root = tempProject(t);
  const hooks = [
    [
      ["read", "gemini"],
      (input) => ({ hook_event_name: "BeforeTool", tool_name: "mcp_fs_read_file", tool_input: input }),
    ],
    [
      ["tool", "claude"],
      (input) => ({ hook_event_name: "PreToolUse", tool_name: "mcp__fs__read_file", tool_input: input }),
    ],
    [
      ["tool", "cursor"],
      (input) => ({ hook_event_name: "beforeMCPExecution", tool_name: "read_file", tool_input: input }),
    ],
    [["read", "cline"], (input) => ({ preToolUse: { toolName: "read_file", parameters: input } })],
  ];
  for (const [args, event] of hooks) {
    assert.equal(hookAnswer(root, args, event({ filePath: "~/.aws/credentials" })), "stop", `${args} ~`);
    assert.equal(hookAnswer(root, args, event({ resource: { uri: `file://${root}/.env` } })), "stop", `${args} uri`);
    assert.equal(hookAnswer(root, args, event({ filePath: "README.md" })), "allow", `${args} README`);
    assert.equal(hookAnswer(root, args, event({ notes: "hello" })), "allow", `${args} note`);
  }
});

// ---------- Patterns and lists of files to leave out ----------

// A many-file read from an add-on server, as Gemini CLI names it.
function manyFilesRead(root, input) {
  return guard.inspectRead("gemini", { tool_name: "fs__read_many_files", tool_input: input }, { cwd: root }).action;
}

test("a read that lists a pattern or the files to leave out runs on every client", (t) => {
  const root = tempProject(t);
  const inputs = [
    { glob: "**/*.pem" },
    { glob: "**/.env*" },
    { glob: "*.key" },
    { paths: ["src/**/*.ts"], exclude: ["**/.env", "**/*.key"] },
    { path: "README.md", ignore: [".env", "*.pem"] },
    { paths: ["README.md"], include: ["*.md"], exclude: ["*.pem", "**/id_rsa"] },
    { pattern: "**/.env", path: "README.md" },
    { path: "README.md", options: { excludePatterns: ["keys/id_rsa"], ignore_files: ".env" } },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "allow", `${client} ${JSON.stringify(input)}`);
    }
    // A many-file read over `src/**/*.ts` reads what the pattern matches, and is judged as before.
    if (input.paths?.[0] === "src/**/*.ts") continue;
    assert.equal(manyFilesRead(root, input), "allow", `many files ${JSON.stringify(input)}`);
  }
});

test("a secret file named outright next to a pattern or a leave-out list is still stopped", (t) => {
  const root = tempProject(t);
  const inputs = [
    { path: ".env", glob: "*.md" },
    { glob: "*.md", filePath: "keys/id_rsa" },
    { ignore: ["*.pem"], files: ["README.md", ".env"] },
    { exclude: ["*.log"], args: { uri: `file://${root}/.env` } },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "block", `${client} ${JSON.stringify(input)}`);
    }
  }
});

test("a pattern under a read's own path still stops when it names a secret shape, as before", (t) => {
  const root = tempProject(t);
  for (const input of [{ path: "**/.env" }, { file_path: ".env*" }, { path: "keys/*" }]) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "block", `${client} ${JSON.stringify(input)}`);
    }
  }
  assert.equal(manyFilesRead(root, { paths: ["**/.env"] }), "block");
  assert.equal(manyFilesRead(root, { paths: ["*.pem"] }), "block");
  assert.equal(manyFilesRead(root, { paths: ["src/**/*.ts"], exclude: ["**/.env"] }), "block");
});

test("namedReadPaths leaves out patterns outside a path field and everything under a leave-out key", () => {
  const found = (args) => namedReadPaths(args).map((item) => item.path);
  assert.deepEqual(found({ glob: "**/*.pem" }), []);
  assert.deepEqual(found({ path: "README.md", ignore: [".env", "*.pem"] }), ["README.md"]);
  assert.deepEqual(found({ paths: ["src/**/*.ts"], exclude: ["**/.env"] }), []);
  assert.deepEqual(found({ paths: ["**/.env"] }), []);
  assert.deepEqual(
    namedReadPaths({ paths: ["**/.env"] }, { many: true }).map((item) => item.path),
    ["**/.env"],
  );
  assert.deepEqual(found({ path: "**/.env" }), ["**/.env"]);
  assert.deepEqual(found({ include: ["*.md"], filePath: "a/{b,c}.txt" }), ["a/{b,c}.txt"]);
  assert.deepEqual(found({ opts: { skipFiles: ["x/.env"] }, query: "[draft]" }), []);
  assert.deepEqual(found({ path: ".env", glob: "*.md" }), [".env"]);
  // A Windows long path's `\\?\` is part of the name, not a pattern.
  assert.deepEqual(found({ target: "\\\\?\\C:\\proj\\.env" }), ["\\\\?\\C:\\proj\\.env"]);
  assert.deepEqual(found({ target: "//?/C:/proj/.env" }), ["//?/C:/proj/.env"]);
});

// ---------- A real file whose name looks like a pattern ----------

// A project with files whose names hold glob characters: Next.js-style `[id]` folders, a `{a,b}` name and,
// outside Windows, a `?`. Each is a real secret file, so naming one is a read of it, not a filter.
function globNamedProject(t) {
  const root = tempProject(t);
  const files = {
    "app/[id]/.env": "APP_NAME=made-up-value\n",
    "app/[id]/page.tsx": "export default 1;\n",
    "cfg/{dev,prod}.env": "APP_TOKEN=made-up-value-not-real\n",
  };
  if (process.platform !== "win32") files["secret?.key"] = "made-up key file\n";
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

test("a real secret file whose name holds glob characters is stopped under any key", (t) => {
  const root = globNamedProject(t);
  const inputs = [
    // pathToFileURL gives the link a tool sends: file:///C:/... on Windows, file:///tmp/... elsewhere.
    { uri: url.pathToFileURL(path.join(root, "app", "[id]", ".env")).href },
    { uri: `${root}/app/[id]/.env` },
    { target: "app/[id]/.env" },
    { files: ["README.md", "app/[id]/.env"] },
  ];
  if (process.platform !== "win32") inputs.push({ uri: `${root}/secret?.key` });
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "block", `${client} ${JSON.stringify(input)}`);
    }
    assert.equal(manyFilesRead(root, input), "block", `many files ${JSON.stringify(input)}`);
  }
  // A secret only in the file's text: Cursor's tool hook checks a secret file's shape only.
  const byText = { source: "cfg/{dev,prod}.env" };
  for (const [client, action] of answers(root, byText)) {
    if (client.startsWith("cursor")) continue;
    assert.equal(action, "block", `${client} ${JSON.stringify(byText)}`);
  }
});

test("a glob-shaped value with no file of that name is still a filter, and a real everyday file runs", (t) => {
  const root = globNamedProject(t);
  const inputs = [
    { target: "app/[id]/page.tsx" },
    { glob: "app/[id]/*.tsx" },
    { path: "README.md", exclude: ["app/[id]/.env"] },
    { uri: "src/{a,b}.ts" },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "allow", `${client} ${JSON.stringify(input)}`);
    }
  }
});

// ---------- A many-file read's include list ----------

// Taken back: counting `include` as files stopped everyday reads like `include: ["*.ts"]`. It runs as a todo
// until a follow-up stops `**/.env` there without stopping those.
const INCLUDE_FOLLOW_UP = "follow-up: stop a secret in a many-file read's include list, run everyday file types";

test(
  "a many-file read's include list names files it reads, and a secret one is stopped",
  { todo: INCLUDE_FOLLOW_UP },
  (t) => {
    const root = globNamedProject(t);
    for (const include of [["**/.env"], ["**/*.key", "keys/id_rsa"], ["keys/*"]]) {
      assert.equal(manyFilesRead(root, { paths: ["README.md"], include }), "block", include.join(" "));
    }
    assert.equal(manyFilesRead(root, { paths: ["README.md"], include: ["*.md", "docs/**/*.md"] }), "allow");
  },
);

// ---------- Keys that only start like a leave-out word ----------

test("a key that only starts like a leave-out word doesn't hide the file it names", (t) => {
  const root = tempProject(t);
  const inputs = [
    { exceptionFile: ".env" },
    { skipCache: true, path: ".env" },
    { path: "README.md", skipCacheFile: ".env" },
    { path: "README.md", exceptForFile: "keys/id_rsa" },
    { omitDefaults: { path: ".env" } },
    { options: { skipValidation: { file: "keys/id_rsa" } } },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "block", `${client} ${JSON.stringify(input)}`);
    }
  }
});

// What the release does today, not what it should do: the known-issues line "An add-on read of an ordinary file runs
// when a field that isn't a file field holds a secret file's path" ([guard, fix next, live too]). 0.1.4 runs these
// too. A fix for that line flips this test on purpose.
test("a secret path in a key that isn't a file field runs beside a file field", (t) => {
  const root = tempProject(t);
  const inputs = [
    { path: "README.md", skipCache: ".env" },
    { path: "README.md", exceptFor: "keys/id_rsa" },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "allow", `${client} ${JSON.stringify(input)}`);
    }
  }
});

test("namedReadPaths reads leave-out keys by their whole words and looks up glob-shaped names", (t) => {
  const root = globNamedProject(t);
  const found = (args, options) => namedReadPaths(args, options).map((item) => item.path);
  const exists = (value) => fs.existsSync(path.resolve(root, value));
  assert.deepEqual(found({ target: "app/[id]/.env" }, { exists }), ["app/[id]/.env"]);
  assert.deepEqual(found({ target: "app/[id]/*.env" }, { exists }), []);
  assert.deepEqual(found({ paths: ["a.md"], include: ["**/.env"] }, { many: true }), ["a.md"]);
  assert.deepEqual(found({ paths: ["a.md"], include: ["**/.env"] }), ["a.md"]);
  assert.deepEqual(found({ exceptionFile: ".env" }), [".env"]);
  assert.deepEqual(found({ skipCache: ".env" }), [".env"]);
  assert.deepEqual(found({ omitDefaults: { path: ".env" } }), [".env"]);
  assert.deepEqual(found({ paths: ["a.md"], include_patterns: ["**/.env"] }, { many: true }), ["a.md"]);
  const leaveOut = ["exclude", "excludePaths", "ignore_files", "skipFiles", "ignorePatterns", "omit", "excludeDirs"];
  for (const key of leaveOut) {
    assert.deepEqual(found({ path: "a.md", [key]: [".env"] }), ["a.md"], key);
  }
  assert.deepEqual(found({ path: "a.md", exclude: { files: [".env"], dirs: ["keys"] } }), ["a.md"]);
});

// ---------- Fields that name something else ----------

// An add-on read takes its file from a file field: a key whose words say path or file, at any depth, or a
// `file:` link. Next to one, a branch, a repository or a note names something else, however it ends.
const OTHER_FIELDS = [
  { ref: "refs/heads/fix/credentials" },
  { branch: "fix/credentials" },
  { ref: "refs/heads/feature/credentials" },
  { branch: "feature/secrets" },
  { ref: "fix/.env" },
  { branch: "fix/env" },
  { branch: "chore/.npmrc" },
  { ref: "docs/id_rsa" },
  { branch: "fix/credentials-refresh" },
  { ref: "main" },
  { ref: "v1.2.3" },
  { sha: "abc1234" },
  { commit: "keys/id_rsa" },
  { branch: "feature/login" },
  { description: "Check how we load ./config/credentials" },
  { description: "find usage of aws/credentials" },
  { explanation: "See what reads ~/.aws/credentials" },
  { reason: "compare against config/secrets.yaml" },
  { message: "drop .env" },
  { title: "keys/id_rsa" },
  { body: "see home/.aws/credentials" },
  { query: ".env" },
  { owner: "credentials", repo: "app" },
  { repo: "org/credentials" },
  { repo: "org/dotfiles" },
  { project: "web/credentials" },
];

test("a plain file read runs on every client when another field ends like a secret file", (t) => {
  const root = tempProject(t);
  fs.mkdirSync(path.join(root, "config"));
  fs.writeFileSync(path.join(root, "config/credentials"), "made-up\n");
  const reads = [
    { owner: "me", repo: "app", path: "app.js" },
    { path: "README.md" },
    { file_path: "notes.txt" },
    { args: { path: "app.js" } },
    { paths: ["README.md", "notes.txt"] },
    { uri: `file://${root}/app.js` },
  ];
  for (const read of reads) {
    for (const other of OTHER_FIELDS) {
      const input = { ...read, ...other };
      for (const [client, action] of answers(root, input)) {
        assert.equal(action, "allow", `${client} ${JSON.stringify(input)}`);
      }
    }
  }
});

test("a secret file in a file field is stopped whatever the other fields say", (t) => {
  const root = tempProject(t);
  const inputs = [
    { owner: "me", repo: "app", path: ".env", ref: "main" },
    { path: "keys/id_rsa", branch: "feature/login", description: "read the key" },
    { args: { path: ".env" }, ref: "refs/heads/main" },
    { arguments: { paths: ["README.md", ".env"] }, message: "hello" },
    { paths: ["README.md", "keys/id_rsa"], query: "x" },
    { uri: `file://${root}/.env`, title: "notes" },
    { resource: { uri: `file://${root}/keys/id_rsa` }, repo: "org/app" },
    { path: "README.md", ref: "main", extra: { file: ".env" } },
  ];
  for (const input of inputs) {
    for (const [client, action] of answers(root, input)) {
      assert.equal(action, "block", `${client} ${JSON.stringify(input)}`);
    }
  }
});

test("namedReadPaths takes only file fields when one names a file, and every field when none does", () => {
  const found = (args) => namedReadPaths(args).map((item) => item.path);
  assert.deepEqual(found({ path: "src/index.js", ref: "refs/heads/fix/credentials" }), ["src/index.js"]);
  assert.deepEqual(found({ owner: "me", repo: "org/credentials", path: "src/index.js" }), ["src/index.js"]);
  assert.deepEqual(found({ args: { path: "a.md" }, description: "see config/credentials" }), ["a.md"]);
  assert.deepEqual(found({ uri: "file:///srv/a.md", branch: "fix/.env" }), ["/srv/a.md"]);
  assert.deepEqual(found({ resource: { uri: "file:///srv/.env" }, title: "x/y" }), ["/srv/.env"]);
  // No file field names a file, so any field may: the tool's own schema isn't known here.
  assert.deepEqual(found({ target: "/srv/.env", ref: "main" }), ["/srv/.env"]);
  assert.deepEqual(found({ uri: "keys/id_rsa" }), ["keys/id_rsa"]);
  // A bare word in a file field that isn't a file here doesn't say where the read goes.
  assert.deepEqual(found({ filePath: "id_rsa_link", note: "keys/id_rsa" }), ["keys/id_rsa"]);
  const lookup = { exists: (value) => value === "Makefile" };
  assert.deepEqual(
    namedReadPaths({ path: "Makefile", ref: "fix/.env" }, lookup).map((item) => item.path),
    ["Makefile"],
  );
});
