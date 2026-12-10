// Gemini CLI reads that used to miss Guard's read check: an add-on server's file read, which setup's matcher didn't
// send to the read hook, and a read_many_files include with a doubled slash. Sample values are made up.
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
const guard = require("../apps/guard/bin/clotr-guard.js");
const SCRIPT = path.join(GUARD_DIR, "bin", "clotr-guard.js");

// ---------- Helpers ----------

function tempProject(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-gemini-reads-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    ".env": "NAME=made-up-value\n",
    "config/.env": "NAME=made-up-value\n",
    "config/secrets.yaml": "name: made-up-value\n",
    "config/settings.json": '{"theme":"dark"}\n',
    ".aws/credentials": "[default]\nregion = made-up\n",
    "README.md": "# Demo\n",
    "notes.txt": "A plain note.\n",
    "src/index.js": "console.log('hi');\n",
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

function geminiReadMatcher() {
  const groups = guard.mergeHook({}, "gemini").hooks.BeforeTool;
  const read = groups.find((group) => group.matcher && /read_file/.test(group.matcher));
  return new RegExp(read.matcher);
}

// Runs Gemini's read hook the way setup writes it, and gives its answer: deny, note or allow.
function readHook(root, toolName, toolInput) {
  const event = { cwd: root, session_id: "s", hook_event_name: "BeforeTool", tool_name: toolName };
  const run = spawnSync(process.execPath, [SCRIPT, "read", "gemini"], {
    cwd: root,
    input: JSON.stringify({ ...event, tool_input: toolInput }),
    encoding: "utf8",
    env: { ...process.env, CLOTR_GUARD_DATA_DIR: path.join(root, ".state") },
  });
  assert.equal(run.status, 0, run.stderr);
  const answer = JSON.parse(run.stdout || "{}");
  if (answer.decision === "deny") return "deny";
  return answer.reason || answer.systemMessage ? "note" : "allow";
}

function readMany(root, toolInput) {
  return guard.inspectRead("gemini", { tool_name: "read_many_files", tool_input: toolInput }, { cwd: root }).action;
}

// ---------- Add-on server reads reach the read hook ----------

test("setup sends Gemini's add-on file reads to the read hook", () => {
  const matcher = geminiReadMatcher();
  const taken = [
    "read_file",
    "read_many_files",
    "search_file_content",
    "grep_search",
    "mcp_filesystem_read_file",
    "mcp_fs_read_text_file",
    "mcp_fs_read_media_file",
    "mcp_github_get_file_contents",
    "mcp_docs_view_file",
    "mcp_docs_open_file",
    "mcp_fs_read_multiple_files",
    "mcp_fs_read_many_files",
    "filesystem__read_file",
    "filesystem__read_multiple_files",
    "mcp_FileSystem_Read_File",
    "MCP_fs_READ_FILE",
    "mcp_my_files_server_read_file",
    "mcp_fs-local_read_file",
  ];
  for (const name of taken) assert.ok(matcher.test(name), `${name} reaches the read hook`);
  const left = [
    "run_shell_command",
    "list_directory",
    "glob",
    "web_fetch",
    "save_memory",
    "write_file",
    "mcp_github_create_issue",
    "mcp_shell_run_command",
    "mcp_filesystem_write_file",
    "mcp_filesystem_get_file_info",
    "mcp_fs_read_filex",
    "mcp_fs_readfile",
    "mcp__read_file",
    "MCP__read_file",
    "mcp_read_file",
    "fs_read_file",
    "my_read_file",
  ];
  for (const name of left) assert.ok(!matcher.test(name), `${name} stays out of the read hook`);
});

test("Gemini's add-on reads of a secret file are stopped through the hook", (t) => {
  const root = tempProject(t);
  assert.equal(readHook(root, "mcp_filesystem_read_file", { path: ".env" }), "deny");
  assert.equal(readHook(root, "filesystem__read_text_file", { path: ".aws/credentials" }), "deny");
  assert.equal(readHook(root, "mcp_fs_read_multiple_files", { paths: ["README.md", ".env"] }), "deny");
  assert.equal(readHook(root, "mcp_fs_read_file", { args: { path: ".env" } }), "deny");
  assert.equal(readHook(root, "mcp_fs_read_file", { path: "notes.txt" }), "allow");
});

test("Gemini's add-on reads with no path or ordinary files pass the hook without the couldn't-check stop", (t) => {
  const root = tempProject(t);
  assert.equal(readHook(root, "mcp_fs_read_multiple_files", { paths: ["README.md", "notes.txt"] }), "allow");
  assert.equal(readHook(root, "mcp_fs_read_file", {}), "allow");
  assert.equal(readHook(root, "mcp_github_get_file_contents", { owner: "o", repo: "r", path: "README.md" }), "allow");
});

// ---------- read_many_files with a doubled slash ----------

test("Gemini's read_many_files include with a doubled slash is matched to the secret file", (t) => {
  const root = tempProject(t);
  const stopped = [
    ["config//.env"],
    [".//.env"],
    ["config///.env"],
    ["./config//.env"],
    ["**//.env"],
    [`${root}//.env`],
    [".aws//credentials"],
    ["config//secrets.yaml"],
    ["src/index.js", "config//.env"],
    ["config//./.env"],
    ["src//../config/.env"],
    ["config/../config//.env"],
    ["**//./.env"],
  ];
  for (const include of stopped) assert.equal(readMany(root, { include }), "block", include.join(" "));
  assert.equal(readMany(root, { include: "config//.env" }), "block", "an include given as one string");
  assert.equal(readMany(root, { paths: ["."], include: ["config//.env"] }), "block", "with paths");
});

test("a doubled slash leaves ordinary includes and the call's own excludes as they were", (t) => {
  const root = tempProject(t);
  const passed = [["config//settings.json"], ["src//index.js"], ["config/.env"], [".env"], ["**/.env"]];
  for (const include of passed) assert.equal(readMany(root, { include }), "allow", include.join(" "));
  const ownExclude = { include: ["config//.env"], useDefaultExcludes: false, exclude: ["**/.env"] };
  assert.equal(readMany(root, ownExclude), "allow", "the call's own exclude still leaves the file out");
});
