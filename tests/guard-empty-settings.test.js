"use strict";
// A settings file with nothing in it, or only blank space, has no settings yet: setup, remove and status all read it
// as {}. An editor leaves one on its first start, like Antigravity's mcp_config.json at 0 bytes. Setup writes
// Guard's entries into it, remove gives the empty file back byte for byte, and status calls it not set up, not an
// error. The one file that stays refused when empty is Claude Code's ~/.claude.json, which Guard changes without
// keeping a copy. A file with real text, comments, a JSON array or a symbolic link in it is refused as before.
// Everything runs through the command line in a made-up home.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { main } = require("../apps/guard/bin/clotr-guard.js");
const { toolSettingsPath } = require("../apps/guard/lib/setup/assistant-settings-paths.js");
const { keepsNoCopy, MCP_TOOL_NAMES } = require("../apps/guard/lib/setup/mcp-settings-paths.js");
const { parseSettings, readSettingsFile } = require("../apps/guard/lib/setup/settings-file-reader.js");

const GUARD_BIN = path.join(__dirname, "..", "apps", "guard", "bin");

// ---------- Helpers ----------

// Every file under a folder with its bytes, so a test can compare a whole home before and after.
function filesUnder(root) {
  const found = {};
  function walk(folder) {
    for (const name of fs.readdirSync(folder)) {
      const full = path.join(folder, name);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) walk(full);
      else if (stat.isSymbolicLink()) found[path.relative(root, full)] = `link to ${fs.readlinkSync(full)}`;
      else found[path.relative(root, full)] = fs.readFileSync(full).toString("base64");
    }
  }
  walk(root);
  return found;
}

async function withHome(run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-guard-empty-"));
  try {
    return await run(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// Runs the command line with its printing caught.
async function cli(args, home) {
  const out = [];
  const err = [];
  const log = console.log;
  const error = console.error;
  console.log = (...words) => out.push(words.join(" "));
  console.error = (...words) => err.push(words.join(" "));
  try {
    const code = await main(args, { home, cwd: home, platform: "linux", scriptPath: GUARD_BIN });
    return { code, stdout: out.join("\n"), stderr: err.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

// What `status --json` says about one tool, with the text it printed.
async function statusRow(home, tool) {
  const run = await cli(["status", "--json"], home);
  assert.equal(run.code, 0, run.stderr);
  return { row: JSON.parse(run.stdout).tools.find((entry) => entry.tool === tool), text: run.stdout };
}

function homePath(home, relative) {
  return path.join(home, ...relative.split("/"));
}

// ---------- Empty files: set up, take away, give back ----------

// Each file a tool's setup reads, with the command that sets it up. `mcp` marks the ones `--mcp` writes.
const BLANK_FILES = [
  { name: "Antigravity hooks.json", tool: "antigravity", file: ".gemini/config/hooks.json", mcp: false },
  { name: "Antigravity mcp_config.json", tool: "antigravity", file: ".gemini/config/mcp_config.json", mcp: true },
  { name: "Claude Code settings.json", tool: "claude", file: ".claude/settings.json", mcp: false },
  { name: "Cursor hooks.json", tool: "cursor", file: ".cursor/hooks.json", mcp: false },
  { name: "Cursor mcp.json", tool: "cursor", file: ".cursor/mcp.json", mcp: true },
  { name: "Gemini CLI settings.json", tool: "gemini", file: ".gemini/settings.json", mcp: true },
  { name: "Codex CLI hooks.json", tool: "codex", file: ".codex/hooks.json", mcp: false },
  { name: "Windsurf hooks.json", tool: "windsurf", file: ".codeium/windsurf/hooks.json", mcp: false },
  { name: "Windsurf mcp_config.json", tool: "windsurf", file: ".codeium/windsurf/mcp_config.json", mcp: true },
  { name: "Cline MCP settings", tool: "cline", file: ".cline/data/settings/cline_mcp_settings.json", mcp: true },
  { name: "Codex CLI config.toml", tool: "codex", file: ".codex/config.toml", mcp: true },
];

const BLANKS = [
  ["0 bytes", ""],
  ["blank space", "  \n\n  "],
];

for (const { name, tool, file, mcp } of BLANK_FILES) {
  for (const [kind, text] of BLANKS) {
    test(`${name} with ${kind}: setup works, status agrees, remove gives the same bytes back`, async () => {
      await withHome(async (home) => {
        const target = homePath(home, file);
        writeFile(target, text);
        const before = filesUnder(home);
        const args = mcp ? [tool, "--mcp"] : [tool];

        // Status first: not set up, and no error word for this file.
        const first = await statusRow(home, tool);
        assert.notEqual(first.row.state, "error", first.text);
        assert.equal(first.row.state, "not-set-up");
        assert.equal(first.row.hooks?.error ?? null, null);
        assert.equal(first.row.mcp?.error ?? null, null);
        assert.doesNotMatch(first.text, /settings-not-json|settings-empty/);
        const lines = await cli(["status"], home);
        assert.match(lines.stdout, new RegExp(`^${tool}: not set up$`, "m"));

        const setup = await cli(["setup", ...args], home);
        assert.equal(setup.code, 0, setup.stderr);
        assert.equal(setup.stderr, "");
        assert.notEqual(fs.readFileSync(target, "utf8"), text, "setup wrote Guard's entries into the file");
        const set = await statusRow(home, tool);
        assert.equal(set.row.hooks?.error ?? null, null);
        assert.equal(set.row.mcp?.error ?? null, null);
        if (set.row.hooks) assert.ok(set.row.hooks.entries.length > 0, "hooks on");
        if (mcp) assert.equal(set.row.mcp.entry.ours, true, "MCP on");

        const removed = await cli(["remove", ...args], home);
        assert.equal(removed.code, 0, removed.stderr);
        assert.equal(fs.readFileSync(target, "utf8"), text, "the file is as it was, byte for byte");
        assert.deepEqual(filesUnder(home), before, "no backup or note is left behind");
      });
    });
  }
}

test("Antigravity's first start: both files at 0 bytes, `setup antigravity --mcp` works and remove gives both back", async () => {
  await withHome(async (home) => {
    const hooks = homePath(home, ".gemini/config/hooks.json");
    const mcp = homePath(home, ".gemini/config/mcp_config.json");
    writeFile(hooks, "");
    writeFile(mcp, "");
    const before = filesUnder(home);

    const setup = await cli(["setup", "antigravity", "--mcp"], home);
    assert.equal(setup.code, 0, setup.stderr);
    assert.equal(setup.stderr, "");
    const hookSettings = JSON.parse(fs.readFileSync(hooks, "utf8"));
    assert.ok(hookSettings["clotr-guard"], "Guard's hook is in hooks.json");
    const mcpSettings = JSON.parse(fs.readFileSync(mcp, "utf8"));
    assert.ok(mcpSettings.mcpServers.clotr, "Guard's MCP server is in mcp_config.json");
    const set = await statusRow(home, "antigravity");
    assert.equal(set.row.state, "set-up");

    const again = await cli(["setup", "antigravity", "--mcp"], home);
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /MCP server at .*\(no change\)\.$/m);

    const removed = await cli(["remove", "antigravity", "--mcp"], home);
    assert.equal(removed.code, 0, removed.stderr);
    assert.equal(fs.statSync(hooks).size, 0);
    assert.equal(fs.statSync(mcp).size, 0);
    assert.deepEqual(filesUnder(home), before);
    const gone = await statusRow(home, "antigravity");
    assert.equal(gone.row.state, "not-set-up");
  });
});

test("an empty file the person added to after setup is not given back as empty", async () => {
  await withHome(async (home) => {
    const mcp = homePath(home, ".gemini/config/mcp_config.json");
    writeFile(mcp, "");
    assert.equal((await cli(["setup", "antigravity", "--mcp"], home)).code, 0);
    const settings = JSON.parse(fs.readFileSync(mcp, "utf8"));
    settings.mcpServers.other = { command: "made-up-server" };
    fs.writeFileSync(mcp, `${JSON.stringify(settings, null, 2)}\n`);
    assert.equal((await cli(["remove", "antigravity", "--mcp"], home)).code, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(mcp, "utf8")), {
      mcpServers: { other: { command: "made-up-server" } },
    });
  });
});

test("a project settings file at 0 bytes is set up and given back too", async () => {
  await withHome(async (home) => {
    const target = toolSettingsPath("claude", { project: true, cwd: home });
    writeFile(target, "");
    const before = filesUnder(home);
    const setup = await cli(["setup", "claude", "--project"], home);
    assert.equal(setup.code, 0, setup.stderr);
    assert.ok(fs.readFileSync(target, "utf8").includes("clotr-guard"));
    const removed = await cli(["remove", "claude", "--project"], home);
    assert.equal(removed.code, 0, removed.stderr);
    assert.equal(fs.readFileSync(target, "utf8"), "");
    assert.deepEqual(filesUnder(home), before);
  });
});

test("Windsurf's project file at 0 bytes is picked the way a file holding {} is", async () => {
  await withHome(async (home) => {
    const current = path.join(home, ".devin", "hooks.json");
    const legacy = path.join(home, ".windsurf", "hooks.json");
    writeFile(legacy, "{}\n");
    const picked = [];
    for (const text of ["{}\n", "", "  \n"]) {
      writeFile(current, text);
      picked.push(toolSettingsPath("windsurf", { project: true, cwd: home }));
    }
    assert.deepEqual(picked, [legacy, legacy, legacy]);
  });
});

// ---------- The one file that stays refused ----------

const CLAUDE_JSON_REFUSAL = (file) =>
  `Clotr Guard didn't change ${file}: it's empty. Put {} in it or delete it, then run setup again.`;

test("Claude Code's ~/.claude.json at 0 bytes is refused with settings-empty and left untouched", async () => {
  for (const [kind, text] of BLANKS) {
    await withHome(async (home) => {
      const file = homePath(home, ".claude.json");
      writeFile(file, text);
      const before = filesUnder(home);
      for (const action of ["setup", "remove"]) {
        const run = await cli([action, "claude", "--mcp"], home);
        assert.equal(run.code, 1, `${action} with ${kind}`);
        assert.equal(run.stderr, CLAUDE_JSON_REFUSAL(file));
        assert.deepEqual(filesUnder(home), before, `${action} with ${kind} changed a file`);
      }
      const json = await cli(["setup", "claude", "--mcp", "--json"], home);
      assert.equal(json.code, 1);
      assert.equal(JSON.parse(json.stdout).error, "settings-empty");
      const { row, text: said } = await statusRow(home, "claude");
      assert.equal(row.state, "error");
      assert.equal(row.mcp.error, "settings-empty");
      assert.equal(row.hooks.error, null);
      assert.doesNotMatch(said, /settings-not-json/);
      assert.deepEqual(filesUnder(home), before);
    });
  }
});

test("only Claude Code's file is one Guard keeps no copy of, and the reader takes that from keepsNoCopy", async () => {
  assert.deepEqual(
    MCP_TOOL_NAMES.filter((tool) => keepsNoCopy(tool)),
    ["claude"],
  );
  await withHome(async (home) => {
    const file = path.join(home, "settings.json");
    writeFile(file, "");
    const read = readSettingsFile(file);
    assert.deepEqual(read.settings, {});
    assert.equal(read.originalContent, "");
    assert.equal(read.finalNewline, true);
    assert.throws(() => readSettingsFile(file, undefined, { keepsNoCopy: true }), { code: "settings-empty", file });
    assert.deepEqual(readSettingsFile(path.join(home, "missing.json")).settings, {});
    assert.equal(readSettingsFile(path.join(home, "missing.json")).originalContent, null);
  });
});

test("the shared reader: blank is {}, and nothing else that isn't a plain JSON object is", () => {
  assert.deepEqual(parseSettings(""), {});
  assert.deepEqual(parseSettings(" \t\r\n"), {});
  assert.deepEqual(parseSettings('{"a": 1}'), { a: 1 });
  assert.throws(() => parseSettings("[]"), { message: "invalid-settings" });
  assert.throws(() => parseSettings("null"), { message: "invalid-settings" });
  assert.throws(() => parseSettings("this is not json"), SyntaxError);
  assert.throws(() => parseSettings('{"a": 1, // note\n}'), { code: "settings-jsonc" });
});

// ---------- Files with real text in them are refused as before ----------

const GENERIC = "Clotr couldn't update that settings file.";
const REFUSED = [
  {
    name: "real non-JSON text",
    text: "this is not json",
    say: () => GENERIC,
    hooks: "settings-not-json",
    mcp: "settings-not-json",
  },
  {
    name: "JSONC",
    text: '{\n  // made-up comment\n  "theme": "dark",\n}\n',
    say: (file) =>
      `Clotr Guard didn't change ${file}: it isn't plain JSON (a comment or a trailing comma), so edit it by hand or remove them first.`,
    hooks: "settings-jsonc",
    mcp: "settings-not-json",
  },
  { name: "a JSON array", text: "[]", say: () => GENERIC, hooks: "settings-not-object", mcp: "settings-not-object" },
];
const REFUSED_FILES = [
  { name: "Antigravity hooks.json", tool: "antigravity", file: ".gemini/config/hooks.json", mcp: false },
  { name: "Antigravity mcp_config.json", tool: "antigravity", file: ".gemini/config/mcp_config.json", mcp: true },
  { name: "Claude Code settings.json", tool: "claude", file: ".claude/settings.json", mcp: false },
  { name: "Cursor mcp.json", tool: "cursor", file: ".cursor/mcp.json", mcp: true },
];

for (const { name, tool, file, mcp } of REFUSED_FILES) {
  for (const refused of REFUSED) {
    test(`${name} holding ${refused.name} is refused, left as it is, and status says why`, async () => {
      await withHome(async (home) => {
        const target = homePath(home, file);
        writeFile(target, refused.text);
        const before = filesUnder(home);
        const args = mcp ? [tool, "--mcp"] : [tool];
        for (const action of ["setup", "remove"]) {
          const run = await cli([action, ...args], home);
          assert.equal(run.code, 1, `${action}: ${run.stdout}`);
          assert.equal(run.stderr, refused.say(target), action);
          assert.deepEqual(filesUnder(home), before, `${action} changed a file`);
        }
        const { row } = await statusRow(home, tool);
        assert.equal(row.state, "error");
        assert.equal(mcp ? row.mcp.error : row.hooks.error, mcp ? refused.mcp : refused.hooks);
      });
    });
  }
}

test(
  "a symbolic link as a settings file is refused, even one that points at an empty file",
  { skip: process.platform === "win32" },
  async () => {
    for (const { tool, file, mcp } of REFUSED_FILES) {
      await withHome(async (home) => {
        const outside = path.join(home, "elsewhere.json");
        writeFile(outside, "");
        const target = homePath(home, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.symlinkSync(outside, target);
        const before = filesUnder(home);
        const args = mcp ? [tool, "--mcp"] : [tool];
        for (const action of ["setup", "remove"]) {
          const run = await cli([action, ...args], home);
          assert.equal(run.code, 1, `${tool} ${action}`);
          assert.equal(run.stderr, GENERIC);
          assert.deepEqual(filesUnder(home), before);
        }
        const { row } = await statusRow(home, tool);
        assert.equal(row.state, "error");
        assert.equal(mcp ? row.mcp.error : row.hooks.error, "settings-symbolic-link");
        assert.equal(fs.readFileSync(outside, "utf8"), "");
      });
    }
  },
);
