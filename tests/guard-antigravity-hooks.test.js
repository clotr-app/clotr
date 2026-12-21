"use strict";
// Guard's hooks for Antigravity. Antigravity runs a hook before a tool call and reads `{"decision": ...}` on stdout:
// `deny` stops the call, `force_ask` asks the person every time, `{}` lets it through. Guard checks read_file, an MCP
// server's file read (eager as mcp_<server>_<tool>, or by name through call_mcp_tool) and run_command, and sets them
// up in ~/.gemini/config/hooks.json under the name clotr-guard. Made-up homes, files and values only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Guard loads the engine from its own bundle; build it here when it's missing.
const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.equal(built.status, 0, built.stderr);
}
const { main, toolSettingsPath } = require("../apps/guard/bin/clotr-guard.js");
const { addOnFileRead, namedReadPaths } = require("../apps/guard/lib/hooks/file-read-tools.js");
const { readEventOf, shellEventOf } = require("../apps/guard/lib/hooks/antigravity-event.js");
const { readHookOutput, boundaryOutput } = require("../apps/guard/lib/hooks/hook-output.js");
const { hookCommand, windowsShortName } = require("../apps/guard/lib/setup/hook-command-writer.js");
const { hasManagedHook } = require("../apps/guard/lib/setup/hook-command-reader.js");
const { guardStatus } = require("../apps/guard/lib/commands/status-command.js");
const { HOOK_TIMEOUT_SECONDS } = require("../apps/guard/lib/limits-and-messages.js");

const SCRIPT = path.join(GUARD_DIR, "bin", "clotr-guard.js");
const WINDOWS = process.platform === "win32";
// A made-up key, built from pieces so no whole value sits in this file.
const MADE_UP_KEY = ["AKIA", "4HPQ", "7XZ2", "R6TW", "LJ3N"].join("");
const MADE_UP_VALUE = ["made", "up", "value", "for", "guard"].join("-");

// ---------- Helpers ----------

function tempFolder(t, label) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `clotr-antigravity-${label}-`));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// A made-up home and a project with a .env, a plain note and a note holding a made-up key.
function madeUp(t) {
  const root = tempFolder(t, "hook");
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  const elsewhere = path.join(root, "elsewhere");
  for (const folder of [home, project, elsewhere]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(project, ".env"), `APP_TOKEN=${MADE_UP_VALUE}\n`);
  fs.writeFileSync(path.join(project, "notes.txt"), "A plain note about the build.\n");
  fs.writeFileSync(path.join(project, "keyed.txt"), `deploy notes\nkey ${MADE_UP_KEY}\n`);
  return { root, home, project, elsewhere };
}

// What Antigravity sends a PreToolUse hook for a tool call.
function toolEvent(name, args, extra = {}) {
  return {
    toolCall: { id: "toolu_01", name, args },
    stepIdx: 7,
    hookEventName: "PreToolUse",
    conversationId: "made-up-conversation",
    ...extra,
  };
}

// Runs Guard's own command line as a hook, with Antigravity's event on stdin.
function hook(args, input, { home, cwd, script = SCRIPT, env = {} }) {
  const out = spawnSync(process.execPath, [script, ...args], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    cwd,
    encoding: "utf8",
    timeout: 60000,
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      CLOTR_GUARD_DATA_DIR: path.join(home, ".state"),
      ...env,
    },
  });
  const stdout = (out.stdout || "").trim();
  return { code: out.status, stdout, stderr: (out.stderr || "").trim(), answer: stdout ? JSON.parse(stdout) : null };
}

function readHook(site, args, extra = {}, options = {}) {
  const event = toolEvent("read_file", args, { cwd: site.project, workspacePaths: [site.project], ...extra });
  return hook(["read", "antigravity"], event, { home: site.home, cwd: site.project, ...options });
}

function shellHook(site, commandLine, extra = {}, options = {}) {
  const args = commandLine === undefined ? { WaitMsBeforeAsync: 5000 } : { CommandLine: commandLine };
  const event = toolEvent("run_command", args, { cwd: site.project, workspacePaths: [site.project], ...extra });
  return hook(["shell", "antigravity"], event, { home: site.home, cwd: site.project, ...options });
}

function assertDeny(out, label) {
  assert.equal(out.code, 0, `${label}: ${out.stderr}`);
  assert.equal(out.answer?.decision, "deny", `${label}: ${out.stdout}`);
  assert.equal(typeof out.answer.reason, "string", label);
  assert.doesNotMatch(out.stdout, new RegExp(MADE_UP_VALUE), label);
}

function assertAllow(out, label) {
  assert.equal(out.code, 0, `${label}: ${out.stderr}`);
  assert.equal(out.stdout, "{}", `${label}: ${out.stdout}`);
}

// ---------- Every way to read a file ----------

test("read_file on a .env is denied, a plain note goes through, and a note with a key asks every time", (t) => {
  const site = madeUp(t);
  const env = readHook(site, { Path: path.join(site.project, ".env") });
  assertDeny(env, ".env");
  assert.match(env.answer.reason, /can expose a secret file/);
  assert.equal(env.stderr, "");
  assertAllow(readHook(site, { Path: path.join(site.project, "notes.txt"), StartLine: 1, EndLine: 20 }), "notes");
  const keyed = readHook(site, { Path: path.join(site.project, "keyed.txt") });
  assert.equal(keyed.code, 0, keyed.stderr);
  // force_ask prompts even where "Always Allow" is set; plain `ask` would let that setting pass the read.
  assert.equal(keyed.answer.decision, "force_ask", keyed.stdout);
  assert.match(keyed.answer.reason, /Allow the read only if you want the assistant to see it/);
  assert.doesNotMatch(keyed.stdout, new RegExp(MADE_UP_KEY));
});

test("a relative Path with an empty cwd is read in the first workspace", (t) => {
  const site = madeUp(t);
  const options = { cwd: site.elsewhere };
  const noCwd = { cwd: "", workspacePaths: [site.project] };
  assertDeny(readHook(site, { Path: ".env" }, noCwd, options), "relative .env");
  assertAllow(readHook(site, { Path: "notes.txt" }, noCwd, options), "relative note");
  const keyed = readHook(site, { Path: "keyed.txt" }, noCwd, options);
  assert.equal(keyed.answer?.decision, "force_ask", keyed.stdout);
  // With no workspace to look in, the same note isn't found, so it passes with the note that it wasn't checked.
  const lost = readHook(site, { Path: "keyed.txt" }, { cwd: "", workspacePaths: [] }, options);
  assert.equal(lost.code, 0, lost.stderr);
  assert.notEqual(lost.answer?.decision, "force_ask", lost.stdout);
});

test("a read_file of a .env that isn't there is denied by its name", (t) => {
  const site = madeUp(t);
  const missing = path.join(site.project, "deeper", ".env");
  assert.equal(fs.existsSync(missing), false);
  const out = readHook(site, { Path: missing });
  assertDeny(out, "missing .env");
  assert.match(out.answer.reason, /can expose a secret file/);
  // The same through a relative Path in the workspace, and through an MCP server's read.
  assertDeny(readHook(site, { Path: ".env.production" }, { cwd: "" }), "missing relative .env.production");
  const lazy = toolEvent("call_mcp_tool", { ServerName: "fs", ToolName: "read_file", Arguments: { path: missing } });
  assertDeny(hook(["read", "antigravity"], lazy, { home: site.home, cwd: site.project }), "missing .env, lazy MCP");
});

test("read_file's Path is read as a path by its words, with no case of its own", () => {
  assert.deepEqual(namedReadPaths({ Path: "/work/app/.env", StartLine: 1, EndLine: 5, ByteOffset: 0 }), [
    { path: "/work/app/.env", quiet: false },
  ]);
});

test("a file that isn't there goes through with the note that it wasn't checked", (t) => {
  const site = madeUp(t);
  const out = readHook(site, { Path: path.join(site.project, "not-there.txt") });
  assert.equal(out.code, 0, out.stderr);
  // A pass has no decision, and the note rides in reason, since Antigravity has no systemMessage.
  assert.deepEqual(out.answer, { reason: "Clotr couldn't check this read, so it went through." });
});

test("an MCP server's file read is checked through call_mcp_tool and as an eager mcp_ tool", (t) => {
  const site = madeUp(t);
  const env = path.join(site.project, ".env");
  const lazy = (ToolName, Arguments) => toolEvent("call_mcp_tool", { ServerName: "fs", ToolName, Arguments });
  const run = (event) =>
    hook(["read", "antigravity"], { ...event, cwd: site.project }, { home: site.home, cwd: site.project });
  assertDeny(run(lazy("read_file", { path: env })), "lazy read_file");
  assertDeny(run(lazy("read_text_file", { path: env })), "lazy read_text_file");
  assertDeny(run(lazy("read_file", JSON.stringify({ path: env }))), "lazy, arguments as JSON text");
  assertAllow(run(lazy("read_file", { path: path.join(site.project, "notes.txt") })), "lazy, plain note");
  // A tool that isn't a read isn't judged, and it isn't stopped as input Guard couldn't read.
  assertAllow(run(lazy("list_issues", { repo: "made-up/repo", state: "open" })), "lazy list_issues");
  assertAllow(run(lazy("list_issues", "not json")), "lazy list_issues with text for arguments");
  assertDeny(run(toolEvent("mcp_fs_read_text_file", { path: env })), "eager read_text_file");
  assertDeny(run(toolEvent("mcp_github_get_file_contents", { path: env })), "eager get_file_contents");
  assertAllow(run(toolEvent("mcp_fs_list_directory", { path: site.project })), "eager list_directory");
  // A read tool whose arguments can't be read is stopped, not passed.
  assertDeny(run(lazy("read_file", "not json")), "lazy read_file with text for arguments");
});

test("an event with no tool call is stopped as input Guard couldn't read", (t) => {
  const site = madeUp(t);
  const out = hook(
    ["read", "antigravity"],
    { hookEventName: "PreToolUse", cwd: site.project },
    { home: site.home, cwd: site.project },
  );
  assertDeny(out, "no toolCall");
  assert.match(out.answer.reason, /Clotr couldn't check this read, so it was stopped/);
  const noArgs = hook(["read", "antigravity"], toolEvent("read_file", undefined), {
    home: site.home,
    cwd: site.project,
  });
  assertDeny(noArgs, "no args");
});

test("the adapter turns Antigravity's event into the shapes the checks read", () => {
  const read = readEventOf(toolEvent("read_file", { Path: "a.txt" }, { cwd: "/work", workspacePaths: ["/other"] }));
  assert.deepEqual(read, { tool_name: "read_file", tool_input: { Path: "a.txt" }, cwd: "/work" });
  // An empty cwd falls back to the first workspace, and none at all leaves it out.
  assert.equal(readEventOf(toolEvent("read_file", {}, { cwd: "", workspacePaths: [7, "/w1", "/w2"] })).cwd, "/w1");
  assert.equal(readEventOf(toolEvent("read_file", {}, { cwd: "" })).cwd, undefined);
  const lazy = toolEvent("call_mcp_tool", { ServerName: "fs", ToolName: "read_text_file", Arguments: { path: "a" } });
  assert.deepEqual(readEventOf(lazy), {
    tool_name: "mcp_fs_read_text_file",
    tool_input: { path: "a" },
    cwd: undefined,
  });
  assert.equal(readEventOf(toolEvent("call_mcp_tool", { ServerName: "fs", ToolName: "list_issues" })), null);
  assert.equal(readEventOf(toolEvent("call_mcp_tool", {})), null);
  assert.equal(readEventOf(toolEvent("write_file", { Path: "a" })), null);
  assert.equal(readEventOf(toolEvent("read_file", {})).tool_name, "read_file");
  assert.deepEqual(shellEventOf(toolEvent("run_command", { CommandLine: "npm test" }, { cwd: "/work" })), {
    command: "npm test",
    cwd: "/work",
  });
  assert.equal(shellEventOf({}).command, undefined);
  assert.equal(addOnFileRead("antigravity", "mcp_fs_read_file"), "read_file");
  assert.equal(addOnFileRead("antigravity", "mcp_fs_list_directory"), null);
  assert.equal(addOnFileRead("gemini", "mcp_fs_read_file"), "read_file");
});

// ---------- Terminal commands ----------

test("run_command that reads a .env is denied, and an ordinary command goes through", (t) => {
  const site = madeUp(t);
  for (const command of ["type .env", "cat .env", "Get-Content .env"]) {
    assertDeny(shellHook(site, command), command);
  }
  assertAllow(shellHook(site, "npm test"), "npm test");
  // With no cwd the command is read in the first workspace.
  assertDeny(shellHook(site, "cat .env", { cwd: "" }, { cwd: site.elsewhere }), "cat .env, empty cwd");
});

test("a run_command with no CommandLine is stopped as input Guard couldn't read", (t) => {
  const site = madeUp(t);
  const out = shellHook(site, undefined);
  assertDeny(out, "no CommandLine");
  assert.match(out.answer.reason, /Clotr couldn't check this shell, so it was stopped/);
});

test("a command with a key in it asks every time", (t) => {
  const site = madeUp(t);
  const out = shellHook(site, `curl -H "Authorization: ${MADE_UP_KEY}" https://example.invalid/`);
  assert.equal(out.code, 0, out.stderr);
  assert.equal(out.answer?.decision, "force_ask", out.stdout);
  assert.doesNotMatch(out.stdout, new RegExp(MADE_UP_KEY));
});

// ---------- Input it can't read, and checks that fail ----------

test("input that isn't JSON, or is too big, gets the usual stop in Antigravity's shape", (t) => {
  const site = madeUp(t);
  for (const action of ["read", "shell"]) {
    const out = hook([action, "antigravity"], "{", { home: site.home, cwd: site.project });
    assertDeny(out, `${action}: bad JSON`);
    assert.match(out.answer.reason, /couldn't check this/);
  }
  const big = JSON.stringify(toolEvent("run_command", { CommandLine: `echo ${"x".repeat(2 * 1024 * 1024)}` }));
  const tooBig = hook(["shell", "antigravity"], big, { home: site.home, cwd: site.project });
  assertDeny(tooBig, "2 MiB shell event");
  assert.match(tooBig.answer.reason, /1 MiB hook-input limit/);
});

// A copy of Guard with its engine gone, so each check fails when it runs.
function guardWithoutEngine(t) {
  const copy = path.join(tempFolder(t, "no-engine"), "guard");
  fs.cpSync(GUARD_DIR, copy, { recursive: true, filter: (from) => !from.includes("node_modules") });
  fs.rmSync(path.join(copy, "dist", "clotr-engine.js"));
  return path.join(copy, "bin", "clotr-guard.js");
}

test("a check that fails asks about a read and stops a command, both with exit 0", (t) => {
  const site = madeUp(t);
  const script = guardWithoutEngine(t);
  const read = readHook(site, { Path: path.join(site.project, "notes.txt") }, {}, { script });
  assert.equal(read.code, 0, read.stderr);
  assert.equal(read.answer?.decision, "force_ask", read.stdout);
  assert.match(read.answer.reason, /Clotr hit an error and couldn't check .*, so it's asking first/);
  // A .env never goes through: it's stopped by its name or asked about.
  const env = readHook(site, { Path: path.join(site.project, ".env") }, {}, { script });
  assert.ok(["deny", "force_ask"].includes(env.answer?.decision), env.stdout);
  const command = shellHook(site, "npm test", {}, { script });
  assertDeny(command, "shell with the engine gone");
  assert.match(command.answer.reason, /its check hit an internal error/);
});

test("a crash once the hook has started gives the same answers", (t) => {
  const site = madeUp(t);
  const preload = path.join(site.root, "throw-later.js");
  fs.writeFileSync(preload, "setTimeout(() => { throw new Error('made up'); }, 1);");
  const env = { NODE_OPTIONS: `--require ${preload.replace(/\\/g, "/")}` };
  const read = readHook(site, { Path: path.join(site.project, "notes.txt") }, {}, { env });
  assert.equal(read.code, 0, read.stderr);
  assert.equal(read.answer?.decision, "force_ask", read.stdout);
  const command = shellHook(site, "npm test", {}, { env });
  assertDeny(command, "shell after a crash");
});

test("Gemini CLI keeps every answer it gave, and Antigravity asks where Claude Code asks", () => {
  const failed = { action: "block", failed: true, location: "/made/up.txt" };
  const gemini = JSON.parse(readHookOutput("gemini", failed).stdout);
  assert.equal(gemini.decision, "deny");
  const antigravity = JSON.parse(readHookOutput("antigravity", failed).stdout);
  assert.equal(antigravity.decision, "force_ask");
  const findings = { action: "block", findings: [{ label: "AWS access key" }] };
  const tool = JSON.parse(boundaryOutput("antigravity", findings, "shell").stdout);
  assert.equal(tool.decision, "force_ask");
  assert.match(tool.reason, /in these shell arguments/);
  for (const answer of [gemini, antigravity, tool]) assert.notEqual(answer.decision, "ask");
  const pass = readHookOutput("antigravity", { action: "allow", partial: true });
  assert.deepEqual(JSON.parse(pass.stdout), {
    reason: "Clotr checked the first 256 KiB; the rest of the file wasn't checked.",
  });
});

// ---------- Setup and remove ----------

async function withHome(t, run) {
  const home = tempFolder(t, "home");
  return run(home);
}

async function cli(args, home) {
  const out = [];
  const err = [];
  const log = console.log;
  const error = console.error;
  console.log = (...words) => out.push(words.join(" "));
  console.error = (...words) => err.push(words.join(" "));
  try {
    const code = await main(args, { home, cwd: home, platform: process.platform, scriptPath: path.dirname(SCRIPT) });
    return { code, stdout: out.join("\n"), stderr: err.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

// Every file under a folder with its bytes. Folders don't count, since remove leaves the ones setup made.
function filesUnder(root) {
  const found = {};
  function walk(folder) {
    for (const name of fs.readdirSync(folder)) {
      const full = path.join(folder, name);
      if (fs.lstatSync(full).isDirectory()) walk(full);
      else found[path.relative(root, full)] = fs.readFileSync(full).toString("base64");
    }
  }
  walk(root);
  return found;
}

const hooksFile = (home) => path.join(home, ".gemini", "config", "hooks.json");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

test("setup writes Guard's two hooks under clotr-guard, and remove leaves no file and no note", async (t) => {
  await withHome(t, async (home) => {
    assert.equal(toolSettingsPath("antigravity", { home }), hooksFile(home));
    const setup = await cli(["setup", "antigravity"], home);
    assert.equal(setup.code, 0, setup.stderr);
    assert.match(setup.stdout, /Set up antigravity hook at .*hooks\.json\.$/m);
    assert.match(setup.stdout, /Restart Antigravity so it loads the hook\./);
    const settings = read(hooksFile(home));
    assert.deepEqual(Object.keys(settings), ["clotr-guard"]);
    assert.deepEqual(Object.keys(settings["clotr-guard"]), ["PreToolUse"]);
    const [readGroup, shellGroup] = settings["clotr-guard"].PreToolUse;
    assert.equal(settings["clotr-guard"].PreToolUse.length, 2);
    assert.equal(shellGroup.matcher, "^run_command$");
    const matcher = new RegExp(readGroup.matcher);
    for (const name of [
      "read_file",
      "call_mcp_tool",
      "mcp_fs_read_file",
      "mcp_fs_read_text_file",
      "mcp_Fs_Read_File",
    ]) {
      assert.ok(matcher.test(name), `${name} reaches the read hook`);
    }
    for (const name of [
      "run_command",
      "write_file",
      "mcp_fs_list_directory",
      "mcp_fs_read_filex",
      "view_file",
      "grep_search",
    ]) {
      assert.ok(!matcher.test(name), `${name} stays out`);
    }
    for (const [group, words] of [
      [readGroup, "read antigravity --min-severity medium"],
      [shellGroup, "shell antigravity --min-severity medium"],
    ]) {
      assert.equal(group.hooks.length, 1);
      const [handler] = group.hooks;
      assert.deepEqual(Object.keys(handler).sort(), ["command", "timeout", "type"]);
      assert.equal(handler.type, "command");
      // Antigravity's timeout is in seconds, where Gemini CLI's is in milliseconds.
      assert.equal(handler.timeout, HOOK_TIMEOUT_SECONDS);
      // Off Windows each word of the line is quoted, so the words are compared, not the line's end.
      const lineWords = handler.command.replace(/'/g, "").split(" ");
      assert.deepEqual(lineWords.slice(-words.split(" ").length), words.split(" "), handler.command);
      if (WINDOWS) assert.ok(handler.command.startsWith("set NODE_OPTIONS=& ") && !handler.command.includes('"'));
      else assert.ok(handler.command.startsWith("/bin/sh -c 'unset NODE_OPTIONS; "));
      assert.ok(hasManagedHook(handler, "antigravity", words.split(" ")[0], home), handler.command);
    }
    const removed = await cli(["remove", "antigravity"], home);
    assert.equal(removed.code, 0, removed.stderr);
    assert.deepEqual(filesUnder(home), {});
  });
});

test("--dry-run shows the hooks and writes nothing", async (t) => {
  await withHome(t, async (home) => {
    const run = await cli(["setup", "antigravity", "--dry-run"], home);
    assert.equal(run.code, 0, run.stderr);
    assert.doesNotMatch(run.stdout, /Restart Antigravity/);
    const preview = JSON.parse(run.stdout.slice(run.stdout.indexOf("{")));
    assert.equal(preview.file, hooksFile(home));
    assert.equal(preview.hooks.PreToolUse.length, 2);
    assert.deepEqual(filesUnder(home), {});
  });
});

test("a hooks.json with tabs, CRLF and no final newline comes back byte for byte", async (t) => {
  await withHome(t, async (home) => {
    const own = {
      "my-linter": { PostToolUse: [{ matcher: "run_command", hooks: [{ type: "command", command: "lint" }] }] },
    };
    const original = Buffer.from(JSON.stringify(own, null, "\t").replace(/\n/g, "\r\n"));
    fs.mkdirSync(path.dirname(hooksFile(home)), { recursive: true });
    fs.writeFileSync(hooksFile(home), original);
    const before = filesUnder(home);
    assert.equal((await cli(["setup", "antigravity"], home)).code, 0);
    const written = read(hooksFile(home));
    // Their own hook name stays where it was, and Guard's is added after it.
    assert.deepEqual(Object.keys(written), ["my-linter", "clotr-guard"]);
    assert.deepEqual(written["my-linter"], own["my-linter"]);
    assert.ok(fs.existsSync(`${hooksFile(home)}.clotr-guard.bak`));
    assert.equal((await cli(["remove", "antigravity"], home)).code, 0);
    assert.ok(fs.readFileSync(hooksFile(home)).equals(original), "the bytes are as they were");
    assert.deepEqual(filesUnder(home), before);
  });
});

test("setup twice changes nothing the second time", async (t) => {
  await withHome(t, async (home) => {
    await cli(["setup", "antigravity"], home);
    const first = fs.readFileSync(hooksFile(home));
    const again = await cli(["setup", "antigravity"], home);
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /\(no change\)\./);
    assert.ok(fs.readFileSync(hooksFile(home)).equals(first));
  });
});

test("a hook the person adds between setup and remove survives remove", async (t) => {
  await withHome(t, async (home) => {
    fs.mkdirSync(path.dirname(hooksFile(home)), { recursive: true });
    fs.writeFileSync(hooksFile(home), JSON.stringify({ first: { Stop: [] } }, null, 2));
    await cli(["setup", "antigravity"], home);
    const settings = read(hooksFile(home));
    settings.added = { PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "echo done" }] }] };
    fs.writeFileSync(hooksFile(home), JSON.stringify(settings, null, 2));
    assert.equal((await cli(["remove", "antigravity"], home)).code, 0);
    const left = read(hooksFile(home));
    assert.deepEqual(Object.keys(left), ["first", "added"]);
    assert.deepEqual(left.added, settings.added);
  });
});

test("enabled: false in clotr-guard is not set up, and setup turns it back on", async (t) => {
  await withHome(t, async (home) => {
    await cli(["setup", "antigravity"], home);
    const settings = read(hooksFile(home));
    settings["clotr-guard"].enabled = false;
    fs.writeFileSync(hooksFile(home), JSON.stringify(settings, null, 2));
    const hooksOf = () =>
      guardStatus({ home, cwd: home, platform: process.platform }).tools.find((x) => x.tool === "antigravity").hooks;
    assert.deepEqual(hooksOf().entries, []);
    const run = await cli(["setup", "antigravity"], home);
    assert.equal(run.code, 0, run.stderr);
    assert.equal(read(hooksFile(home))["clotr-guard"].enabled, undefined);
    assert.equal(hooksOf().entries.length, 1);
    assert.equal(hooksOf().entries[0].current, true);
  });
});

test("a foreign handler inside clotr-guard is refused and the file is left as it was", async (t) => {
  await withHome(t, async (home) => {
    const text = JSON.stringify({
      "clotr-guard": { PreToolUse: [{ matcher: "x", hooks: [{ type: "command", command: "echo hi" }] }] },
    });
    fs.mkdirSync(path.dirname(hooksFile(home)), { recursive: true });
    fs.writeFileSync(hooksFile(home), text);
    const before = filesUnder(home);
    for (const action of ["setup", "remove"]) {
      const run = await cli([action, "antigravity"], home);
      assert.equal(run.code, 1, action);
      assert.match(run.stderr, /its "hooks" entry isn't laid out the way Clotr Guard can read/);
      assert.deepEqual(filesUnder(home), before, action);
    }
    // Any other key beside the events is refused the same way.
    fs.writeFileSync(hooksFile(home), JSON.stringify({ "clotr-guard": { color: "blue" } }));
    assert.equal((await cli(["setup", "antigravity"], home)).code, 1);
  });
});

test("--project is refused for Antigravity, and the options that aren't its own still are", async (t) => {
  await withHome(t, async (home) => {
    for (const action of ["setup", "remove"]) {
      for (const extra of [[], ["--mcp"]]) {
        const run = await cli([action, "antigravity", "--project", ...extra], home);
        assert.equal(run.code, 2, `${action} ${extra}`);
        assert.equal(
          run.stderr,
          "Guard sets up Antigravity's hooks in your own settings only, so leave out --project.",
        );
      }
    }
    const unattended = await cli(["setup", "antigravity", "--unattended"], home);
    assert.equal(unattended.code, 2);
    assert.equal(unattended.stderr, "--unattended is only for Claude Code.");
    const jetbrains = await cli(["setup", "antigravity", "--windsurf-jetbrains"], home);
    assert.equal(jetbrains.code, 2);
    assert.equal(jetbrains.stderr, "--windsurf-jetbrains is only for Windsurf.");
    assert.deepEqual(filesUnder(home), {});
  });
});

test("setup --mcp does the hooks and the server, and remove --mcp takes both away", async (t) => {
  await withHome(t, async (home) => {
    const setup = await cli(["setup", "antigravity", "--mcp"], home);
    assert.equal(setup.code, 0, setup.stderr);
    assert.match(setup.stdout, /Set up antigravity hook at /);
    assert.match(setup.stdout, /Set up antigravity MCP server at /);
    assert.ok(fs.existsSync(hooksFile(home)));
    assert.ok(fs.existsSync(path.join(home, ".gemini", "config", "mcp_config.json")));
    assert.equal((await cli(["remove", "antigravity", "--mcp"], home)).code, 0);
    assert.deepEqual(filesUnder(home), {});
  });
});

test("help lists antigravity once, with the other tools, and --mcp takes the same ones", () => {
  const help = spawnSync(process.execPath, [SCRIPT, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, help.stderr);
  const tools = /^Tools: (.*)$/m.exec(help.stdout)[1];
  assert.match(tools, /cline, antigravity$/);
  const withMcp = /^With --mcp: (.*)$/m.exec(help.stdout);
  if (withMcp) assert.equal(withMcp[1], tools);
});

// ---------- The Windows line ----------

const NODE = "C:\\Program Files\\nodejs\\node.exe";
const GUARD = "C:\\Users\\Made Up\\AppData\\Roaming\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js";
const SHORT = {
  "C:\\Program Files": "C:\\PROGRA~1",
  "C:\\Users\\Made Up": "C:\\Users\\MADEUP~1",
};
const standIn = (prefix) => SHORT[prefix] ?? null;

function windowsLine(options = {}) {
  const entry = hookCommand("antigravity", "read", "medium", false, {
    platform: "win32",
    node: NODE,
    script: GUARD,
    shortName: standIn,
    ...options,
  });
  assert.deepEqual(Object.keys(entry), ["type", "command", "timeout"]);
  assert.equal(entry.type, "command");
  assert.equal(entry.timeout, HOOK_TIMEOUT_SECONDS);
  return entry;
}

// The line's paths are resolved by the system setup runs on, so a Windows path is written as given only on Windows.
test(
  "the Windows line has no quote mark, clears NODE_OPTIONS and names short paths where a folder has a space",
  { skip: !WINDOWS },
  () => {
    const { command } = windowsLine();
    assert.equal(
      command,
      "set NODE_OPTIONS=& C:\\PROGRA~1\\nodejs\\node.exe C:\\Users\\MADEUP~1\\AppData\\Roaming\\npm\\node_modules\\clotr-guard\\bin\\clotr-guard.js read antigravity --min-severity medium",
    );
    assert.ok(!command.includes('"'));
    // A path with no space is written as it is, and the shell hook and the options follow the same way.
    const plain = windowsLine({ node: "C:\\nodejs\\node.exe", script: "C:\\guard\\bin\\clotr-guard.js" });
    assert.equal(
      plain.command,
      "set NODE_OPTIONS=& C:\\nodejs\\node.exe C:\\guard\\bin\\clotr-guard.js read antigravity --min-severity medium",
    );
    const shell = hookCommand("antigravity", "shell", "high", true, {
      platform: "win32",
      node: "C:\\n\\node.exe",
      script: "C:\\g\\bin\\clotr-guard.js",
      shortName: standIn,
    });
    assert.equal(
      shell.command,
      "set NODE_OPTIONS=& C:\\n\\node.exe C:\\g\\bin\\clotr-guard.js shell antigravity --min-severity high --personal-details",
    );
    // A folder named with ( ) , ; or = gets a short name too, and so does the last one of several.
    const x86 = { ...SHORT, "C:\\Program Files (x86)": "C:\\PROGRA~2" };
    const parens = windowsLine({
      node: "C:\\Program Files (x86)\\n\\node.exe",
      shortName: (prefix) => x86[prefix] ?? null,
    });
    assert.ok(parens.command.startsWith("set NODE_OPTIONS=& C:\\PROGRA~2\\n\\node.exe "), parens.command);
  },
);

test("a Windows path Guard can't write without a quote stops setup with its own error", () => {
  const refused = (options) => {
    try {
      windowsLine(options);
    } catch (error) {
      return error;
    }
    return assert.fail("the line was written");
  };
  for (const mark of ['"', "%", "^", "&", "|", "<", ">", "!"]) {
    const error = refused({ script: `C:\\guard${mark}x\\bin\\clotr-guard.js` });
    assert.equal(error.code, "antigravity-windows-path", mark);
    assert.equal(error.reason, "mark", mark);
    assert.ok(error.path.includes(mark));
  }
  // A space with no short name (8.3 names are off on that drive) stops setup too, and a comma or a semicolon with
  // no short name does as well.
  for (const folder of ["C:\\No Short\\bin", "C:\\a,b\\bin", "C:\\a;b\\bin", "C:\\a=b\\bin"]) {
    const error = refused({ script: `${folder}\\clotr-guard.js` });
    assert.equal(error.code, "antigravity-windows-path", folder);
    assert.equal(error.reason, "space", folder);
  }
  // A short name that still has a space in it is no help.
  assert.equal(refused({ shortName: () => "C:\\Still Spaced" }).code, "antigravity-windows-path");
});

test("on macOS and Linux the line is the one Gemini CLI and Cursor get", () => {
  const entry = hookCommand("antigravity", "read", "medium", false, {
    platform: "linux",
    node: "/usr/bin/node",
    script: "/opt/g/bin/clotr-guard.js",
  });
  // The script is resolved on the machine that writes the line, so on Windows it gains a drive.
  const script = path.resolve("/opt/g/bin/clotr-guard.js");
  assert.equal(
    entry.command,
    `/bin/sh -c 'unset NODE_OPTIONS; exec "$@"' clotr-guard '/usr/bin/node' '${script}' 'read' 'antigravity' '--min-severity' 'medium'`,
  );
  assert.equal(entry.timeout, HOOK_TIMEOUT_SECONDS);
});

test("the reader takes Guard's Windows line back as Guard's", { skip: !WINDOWS }, (t) => {
  let line;
  try {
    // This PC's own node and Guard, with cmd.exe's own short names where a folder has a space.
    line = windowsLine({ node: process.execPath, script: SCRIPT, shortName: undefined });
  } catch (error) {
    if (error.code !== "antigravity-windows-path") throw error;
    t.skip("this drive keeps no 8.3 short names for Node's folder");
    return;
  }
  const { command, type, timeout } = line;
  assert.ok(hasManagedHook({ type, command, timeout }, "antigravity", "read", os.tmpdir()));
  assert.ok(!hasManagedHook({ type, command, timeout }, "antigravity", "shell", os.tmpdir()));
  // Only the words the writer would write: a quote, a second line or another timeout is somebody else's.
  assert.ok(
    !hasManagedHook(
      { type, command: command.replace("set NODE_OPTIONS=& ", "set NODE_OPTIONS=& & "), timeout },
      "antigravity",
      "read",
      os.tmpdir(),
    ),
  );
  assert.ok(!hasManagedHook({ type, command: `${command} && echo hi`, timeout }, "antigravity", "read", os.tmpdir()));
  assert.ok(!hasManagedHook({ type, command, timeout: timeout * 1000 }, "antigravity", "read", os.tmpdir()));
});

test("setup from a folder with a & in its name stops and says so, writing nothing", { skip: !WINDOWS }, (t) => {
  const root = tempFolder(t, "ampersand");
  const copy = path.join(root, "a&b", "guard");
  fs.cpSync(GUARD_DIR, copy, { recursive: true, filter: (from) => !from.includes("node_modules") });
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const out = spawnSync(process.execPath, [path.join(copy, "bin", "clotr-guard.js"), "setup", "antigravity"], {
    encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(
    out.stderr,
    /^Clotr Guard didn't set up Antigravity's hook: Antigravity on Windows can't run Guard from .*a&b/,
  );
  assert.match(out.stderr, /Install Node and Guard in folders without spaces, then run setup again\./);
  assert.deepEqual(filesUnder(home), {});
});

// ---------- The written line, run the way Antigravity runs it ----------

// Runs a hook line the way Antigravity runs one on Windows, through cmd.exe, once as it is and once wrapped in quotes
// the way a Go program passes a command, and gives each answer.
function throughCmd(line, event, options) {
  const wrapped = `"${line.replace(/"/g, '\\"')}"`;
  return [line, wrapped].map((text) => {
    const out = spawnSync(process.env.ComSpec || "cmd.exe", ["/c", text], {
      input: JSON.stringify(event),
      encoding: "utf8",
      windowsVerbatimArguments: true,
      timeout: 60000,
      ...options,
    });
    return { code: out.status, stdout: (out.stdout || "").trim(), stderr: (out.stderr || "").trim(), text };
  });
}

test("the written line runs through the real cmd.exe both ways and gives the deny answer", { skip: !WINDOWS }, (t) => {
  const site = madeUp(t);
  // Guard in a folder with a space in its name, so the line has to name it by its short name.
  const spaced = path.join(tempFolder(t, "spaced"), "Made Up");
  const copy = path.join(spaced, "node_modules", "clotr-guard");
  fs.mkdirSync(copy, { recursive: true });
  if (!windowsShortName(spaced)) {
    t.skip("this drive keeps no 8.3 short names");
    return;
  }
  fs.cpSync(GUARD_DIR, copy, { recursive: true, filter: (from) => !from.includes("node_modules") });
  const script = path.join(copy, "bin", "clotr-guard.js");
  const env = {
    ...process.env,
    HOME: site.home,
    USERPROFILE: site.home,
    CLOTR_GUARD_DATA_DIR: path.join(site.home, ".state"),
  };
  const lineFor = (mode) =>
    hookCommand("antigravity", mode, "medium", false, { platform: "win32", node: process.execPath, script }).command;
  const readLine = lineFor("read");
  assert.ok(!readLine.includes('"') && !readLine.includes("Made Up"), readLine);
  const env1 = toolEvent("read_file", { Path: path.join(site.project, ".env") }, { cwd: site.project });
  for (const run of throughCmd(readLine, env1, { cwd: site.project, env })) {
    assert.equal(run.code, 0, `${run.text}: ${run.stderr}`);
    assert.equal(JSON.parse(run.stdout).decision, "deny", `${run.text}: ${run.stdout}`);
  }
  const plain = toolEvent("read_file", { Path: path.join(site.project, "notes.txt") }, { cwd: site.project });
  for (const run of throughCmd(readLine, plain, { cwd: site.project, env })) assert.equal(run.stdout, "{}", run.text);
  const shell = toolEvent("run_command", { CommandLine: "type .env" }, { cwd: site.project });
  for (const run of throughCmd(lineFor("shell"), shell, { cwd: site.project, env })) {
    assert.equal(run.code, 0, `${run.text}: ${run.stderr}`);
    assert.equal(JSON.parse(run.stdout).decision, "deny", `${run.text}: ${run.stdout}`);
  }
});

test("on macOS and Linux the written line runs through sh and gives the deny answer", { skip: WINDOWS }, (t) => {
  const site = madeUp(t);
  const line = hookCommand("antigravity", "read", "medium", false, { platform: process.platform }).command;
  const event = toolEvent("read_file", { Path: path.join(site.project, ".env") }, { cwd: site.project });
  const out = spawnSync("/bin/sh", ["-c", line], {
    input: JSON.stringify(event),
    encoding: "utf8",
    cwd: site.project,
    env: {
      ...process.env,
      HOME: site.home,
      USERPROFILE: site.home,
      CLOTR_GUARD_DATA_DIR: path.join(site.home, ".state"),
    },
  });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).decision, "deny");
});
