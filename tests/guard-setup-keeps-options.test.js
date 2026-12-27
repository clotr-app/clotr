"use strict";
/* global require, process, __dirname */
// Running setup again, as after an update, keeps the options the hooks were set up with, and says so.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { hookSetupOptions } = require("../apps/guard/lib/setup/setup-options.js");
const { updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");

const SCRIPT = path.join(__dirname, "..", "apps", "guard", "bin", "clotr-guard.js");
const WINDOWS = process.platform === "win32";
const TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf", "antigravity", ...(WINDOWS ? [] : ["cline"])];

function machine(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "guard-keeps-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const home = path.join(root, "home");
  const project = path.join(root, "app");
  fs.mkdirSync(home);
  fs.mkdirSync(project);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLOTR_GUARD_DATA_DIR: path.join(root, "state") };
  const guard = (...args) => {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: project, env, encoding: "utf8" });
    assert.equal(run.status, 0, `${args.join(" ")}\n${run.stderr}`);
    return run.stdout;
  };
  return { home, project, guard };
}

// Every file under a folder, as one text, without backups and the notes that hold a file's own times.
function everything(folder) {
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.clotr-guard\.(?:bak|made)$/.test(entry.name))
    .map((entry) => fs.readFileSync(path.join(entry.parentPath ?? entry.path, entry.name), "utf8"))
    .join("\n");
}

for (const tool of TOOLS) {
  test(`setup ${tool} again keeps --personal-details and a low severity, and says so`, (t) => {
    const { home, guard } = machine(t);
    guard("setup", tool, "--personal-details", "--min-severity", "low");
    const before = everything(home);
    const said = guard("setup", tool);
    assert.equal(everything(home), before);
    assert.match(said, /Kept --personal-details and --min-severity low from your earlier setup/);
    assert.match(said, /add --no-personal-details and --min-severity medium/);
    assert.doesNotMatch(guard("setup", tool, "--no-personal-details", "--min-severity", "medium"), /earlier setup/);
    assert.doesNotMatch(everything(home), /--personal-details|min-severity.{1,8}low/);
  });

  test(`setup ${tool} after a remove starts from the defaults`, (t) => {
    const { home, guard } = machine(t);
    guard("setup", tool);
    const plain = everything(home);
    guard("remove", tool);
    guard("setup", tool, "--personal-details", "--min-severity", "low");
    guard("remove", tool);
    assert.doesNotMatch(guard("setup", tool), /Kept/);
    assert.equal(everything(home), plain);
  });

  test(`setup ${tool} without --min-severity goes back from high to medium, and says so`, (t) => {
    const { home, guard } = machine(t);
    guard("setup", tool);
    const plain = everything(home);
    guard("setup", tool, "--min-severity", "high");
    assert.notEqual(everything(home), plain);
    const said = guard("setup", tool);
    assert.equal(everything(home), plain);
    assert.match(said, /Your earlier setup had --min-severity high/);
    assert.doesNotMatch(guard("setup", tool), /earlier setup/);
  });
}

test("a severity typed on a second setup wins over the one before", (t) => {
  const { home, guard } = machine(t);
  guard("setup", "claude");
  const plain = everything(home);
  guard("setup", "claude", "--min-severity", "low");
  assert.doesNotMatch(guard("setup", "claude", "--min-severity", "medium"), /earlier setup/);
  assert.equal(everything(home), plain);
});

test("setup claude again keeps --unattended, in the person's settings and in a project's", (t) => {
  for (const place of [[], ["--project"]]) {
    const { home, project, guard } = machine(t);
    const folder = place.length ? project : home;
    guard("setup", "claude", "--unattended", ...place);
    const before = everything(folder);
    const said = guard("setup", "claude", ...place);
    assert.equal(everything(folder), before);
    assert.match(said, /Kept --unattended from your earlier setup/);
    assert.doesNotMatch(said, /claude --bg/);
  }
});

test("--no-unattended goes back to asking, and is only for Claude Code", (t) => {
  const { home, guard } = machine(t);
  guard("setup", "claude", "--unattended");
  assert.doesNotMatch(guard("setup", "claude", "--no-unattended"), /Kept/);
  assert.doesNotMatch(everything(home), /--unattended/);
  assert.throws(() => guard("setup", "codex", "--no-unattended"), /only for Claude Code/);
});

test("setup doesn't open a project's settings through a link before it refuses the link", (t) => {
  for (const [tool, folder, file] of [
    ["claude", ".claude", "settings.json"],
    ...(WINDOWS ? [] : [["cline", ".clinerules", "hooks/UserPromptSubmit"]]),
  ]) {
    const { home, project } = machine(t);
    const other = path.join(home, "other");
    fs.mkdirSync(path.dirname(path.join(other, file)), { recursive: true });
    fs.writeFileSync(path.join(other, file), "{}\n");
    fs.symlinkSync(other, path.join(project, folder), "junction");
    const touched = [];
    const originals = {};
    for (const name of ["existsSync", "openSync", "lstatSync", "statSync", "readFileSync"]) {
      originals[name] = fs[name];
      fs[name] = (target, ...rest) => {
        if (String(target).startsWith(path.join(project, folder) + path.sep)) touched.push(`${name} ${target}`);
        return originals[name](target, ...rest);
      };
    }
    try {
      const place = { cwd: project, home, platform: process.platform };
      assert.throws(() => hookSetupOptions("setup", tool, ["--project"], place), /settings-symbolic-link/, tool);
    } finally {
      Object.assign(fs, originals);
    }
    assert.deepEqual(touched, [], tool);
  }
});

test("setup stops when it can't read the hooks already there, and drops none of their options", (t) => {
  for (const tool of TOOLS) {
    const { home, project, guard } = machine(t);
    guard("setup", tool, "--personal-details", "--min-severity", "low");
    const before = everything(home);
    const place = { cwd: project, home, platform: process.platform, minimum: "medium" };
    // Another program holds the file for a moment, as an editor or a virus scanner does on Windows.
    const busy = t.mock.method(fs, "openSync", () => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    });
    try {
      assert.throws(() => hookSetupOptions("setup", tool, [], place), { code: "EBUSY" }, tool);
    } finally {
      busy.mock.restore();
    }
    const again = hookSetupOptions("setup", tool, [], place);
    assert.deepEqual(again.kept, ["--personal-details", "--min-severity low"], tool);
    assert.equal(everything(home), before);
  }
});

test("setup reads each file its hooks are in once, so the options it keeps and the file it changes match", (t) => {
  for (const tool of TOOLS) {
    const { home, project, guard } = machine(t);
    guard("setup", tool, "--personal-details", "--min-severity", "low");
    const before = everything(home);
    const place = { cwd: project, home, platform: process.platform, minimum: "medium" };
    const opened = [];
    let watching = true;
    const { openSync } = fs;
    const watched = t.mock.method(fs, "openSync", (file, ...rest) => {
      if (watching && !/\.clotr-guard\.(?:bak|made)$|\.tmp$/.test(String(file))) opened.push(String(file));
      return openSync(file, ...rest);
    });
    let options;
    try {
      options = hookSetupOptions("setup", tool, [], place);
      // The file is empty for a moment, as when another program is writing it.
      watching = false;
      const files = opened.map((file) => [file, fs.readFileSync(file)]);
      for (const [file] of files) fs.truncateSync(file);
      watching = true;
      updateSettings(tool, options);
      watching = false;
      for (const [file, content] of files) fs.writeFileSync(file, content);
    } finally {
      watched.mock.restore();
    }
    assert.ok(opened.length > 0, tool);
    assert.deepEqual(opened, [...new Set(opened)], tool);
    assert.deepEqual(options.kept, ["--personal-details", "--min-severity low"], tool);
    assert.equal(everything(home), before, tool);
  }
});

test("Cline's setup on Windows leaves the hooks folder alone, since it adds the MCP server only", (t) => {
  const { home, project, guard } = machine(t);
  const documents = path.join(home, "other place");
  fs.mkdirSync(documents);
  fs.symlinkSync(documents, path.join(home, "Documents"), "junction");
  const place = { cwd: project, home, platform: "win32", minimum: "medium" };
  assert.deepEqual(hookSetupOptions("setup", "cline", ["--mcp"], place).kept, []);
  if (WINDOWS) assert.match(guard("setup", "cline", "--mcp"), /Set up cline MCP server/);
});

test("a project's options stay its own", (t) => {
  const { home, guard } = machine(t);
  guard("setup", "claude", "--project", "--personal-details");
  assert.doesNotMatch(guard("setup", "claude"), /Kept/);
  assert.doesNotMatch(everything(home), /--personal-details/);
});

test("a dry run shows the options setup would keep, and --json names them", (t) => {
  const { guard } = machine(t);
  guard("setup", "claude", "--unattended");
  const said = guard("setup", "claude", "--dry-run");
  assert.match(said, /Setup would keep --unattended/);
  assert.deepEqual(JSON.parse(guard("setup", "claude", "--json")).hooks.keptOptions, ["--unattended"]);
  guard("remove", "claude");
  assert.equal("keptOptions" in JSON.parse(guard("setup", "claude", "--json")).hooks, false);
});

test("setup --mcp again keeps the hooks' options too", (t) => {
  for (const tool of ["claude", "gemini"]) {
    const { home, guard } = machine(t);
    guard("setup", tool, "--mcp", "--personal-details");
    const before = everything(home);
    assert.match(guard("setup", tool, "--mcp"), /Kept --personal-details/);
    assert.equal(everything(home), before);
  }
});

test("setup git again keeps --personal-details, and a remove clears it", (t) => {
  const { project, guard } = machine(t);
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: project }).status, 0);
  const hook = path.join(project, ".git", "hooks", "pre-commit");
  guard("setup", "git", "--personal-details");
  const before = fs.readFileSync(hook, "utf8");
  assert.match(guard("setup", "git"), /still checks personal details/);
  assert.equal(fs.readFileSync(hook, "utf8"), before);
  guard("setup", "git", "--no-personal-details");
  assert.doesNotMatch(fs.readFileSync(hook, "utf8"), /--personal-details/);
  guard("setup", "git", "--personal-details");
  guard("remove", "git");
  guard("setup", "git");
  assert.doesNotMatch(fs.readFileSync(hook, "utf8"), /--personal-details/);
});
