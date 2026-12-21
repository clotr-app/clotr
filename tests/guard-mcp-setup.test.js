"use strict";
// `clotr-guard setup <tool> --mcp` adds the Clotr MCP server to a tool's own settings and `remove <tool> --mcp`
// takes it out again, leaving every file as it was. A `clotr` server the person wrote stays theirs.
// Made-up homes and values only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { main } = require("../apps/guard/bin/clotr-guard.js");
const { configFor } = require("../apps/guard/bin/clotr-mcp.js");
const { mcpSettingsPath } = require("../apps/guard/lib/setup/mcp-settings-paths.js");
const { toolSettingsPath } = require("../apps/guard/lib/setup/assistant-settings-paths.js");

const GUARD_BIN = path.join(__dirname, "..", "apps", "guard", "bin");
const NODE = path.resolve(process.execPath);
const OWN_MCP_SCRIPT = path.join(GUARD_BIN, "clotr-mcp.js");
const MCP_TOOLS = ["claude", "cursor", "gemini", "codex", "windsurf", "cline", "antigravity"];
const PERSONS_NPX = { command: "npx", args: ["-y", "clotr-guard", "mcp"] };

// ---------- Helpers ----------

// Every file under a folder with its bytes. Folders don't count, since remove leaves the ones setup made.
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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-guard-mcp-"));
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
async function cli(args, { home, platform = "linux" }) {
  const out = [];
  const err = [];
  const log = console.log;
  const error = console.error;
  console.log = (...words) => out.push(words.join(" "));
  console.error = (...words) => err.push(words.join(" "));
  try {
    const code = await main(args, { home, cwd: home, platform, scriptPath: GUARD_BIN });
    return { code, stdout: out.join("\n"), stderr: err.join("\n") };
  } finally {
    console.log = log;
    console.error = error;
  }
}

// A settings file each tool might already have, with the person's own server and settings in it.
function personsFiles(home) {
  const other = { command: "made-up-server", args: ["--flag"] };
  const claudeJson = { numStartups: 3, mcpServers: { other }, projects: { "/made/up": { allowedTools: [] } } };
  return {
    // Claude Code writes its file with two spaces and no final newline.
    [mcpSettingsPath("claude", { home })]: JSON.stringify(claudeJson, null, 2),
    [mcpSettingsPath("cursor", { home })]: JSON.stringify({ mcpServers: { other } }, null, 4) + "\n",
    [mcpSettingsPath("gemini", { home })]: '{"theme":"Made Up","mcpServers":{"other":{"command":"x"}}}',
    [mcpSettingsPath("codex", { home })]: 'model = "made-up"\n\n[mcp_servers.other]\ncommand = "x"\n',
    [mcpSettingsPath("windsurf", { home })]: JSON.stringify({ mcpServers: {} }, null, 2) + "\n",
    [mcpSettingsPath("cline", { home })]: JSON.stringify({ mcpServers: { other: { ...other, disabled: false } } }),
    [mcpSettingsPath("antigravity", { home })]: JSON.stringify({ mcpServers: { other } }, null, 2) + "\n",
  };
}

// ---------- Setup then remove gives the first bytes back ----------

test("gemini: removing hooks first keeps the MCP entry until remove --mcp takes the file", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("gemini", { home });
    const setup = await cli(["setup", "gemini", "--mcp"], { home });
    assert.equal(setup.code, 0, setup.stderr);
    const hooks = await cli(["remove", "gemini"], { home });
    assert.equal(hooks.code, 0, hooks.stderr);
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(settings.hooks, undefined);
    assert.ok(settings.mcpServers.clotr);
    const mcp = await cli(["remove", "gemini", "--mcp"], { home });
    assert.equal(mcp.code, 0, mcp.stderr);
    assert.deepEqual(filesUnder(home), {});
  });
});

for (const tool of MCP_TOOLS) {
  test(`${tool}: setup --mcp then remove --mcp on the person's own files gives the first bytes back`, async () => {
    await withHome(async (home) => {
      const file = mcpSettingsPath(tool, { home });
      writeFile(file, personsFiles(home)[file]);
      const before = filesUnder(home);
      const setup = await cli(["setup", tool, "--mcp"], { home });
      assert.equal(setup.code, 0, setup.stderr);
      assert.match(setup.stdout, new RegExp(`Set up ${tool} MCP server at .*\\.$`, "m"));
      assert.notDeepEqual(filesUnder(home), before);
      const again = await cli(["setup", tool, "--mcp"], { home });
      assert.match(again.stdout, /MCP server at .*\(no change\)\.$/m);
      const removed = await cli(["remove", tool, "--mcp"], { home });
      assert.equal(removed.code, 0, removed.stderr);
      assert.deepEqual(filesUnder(home), before);
    });
  });

  test(`${tool}: setup --mcp then remove --mcp on a home with no files leaves no files`, async () => {
    await withHome(async (home) => {
      assert.equal((await cli(["setup", tool, "--mcp"], { home })).code, 0);
      const written = fs.readFileSync(mcpSettingsPath(tool, { home }), "utf8");
      assert.ok(written.includes(JSON.stringify(OWN_MCP_SCRIPT).slice(1, -1)), written);
      assert.equal((await cli(["remove", tool, "--mcp"], { home })).code, 0);
      assert.deepEqual(filesUnder(home), {});
    });
  });

  test(`${tool}: a clotr server the person wrote survives setup and remove`, async () => {
    await withHome(async (home) => {
      const file = mcpSettingsPath(tool, { home });
      const persons =
        tool === "codex"
          ? '[mcp_servers.clotr]\ncommand = "npx"\nargs = ["-y", "clotr-guard", "mcp"]\n'
          : JSON.stringify({ mcpServers: { clotr: PERSONS_NPX } }, null, 2);
      writeFile(file, persons);
      const setup = await cli(["setup", tool, "--mcp"], { home });
      assert.equal(setup.code, 0, setup.stderr);
      assert.match(setup.stdout, /left the clotr MCP server in .* as it was, since Clotr didn't write it/);
      // Gemini CLI's hooks go in the same file, so there only the entry itself is checked.
      if (tool === "gemini") assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.clotr, PERSONS_NPX);
      else assert.equal(fs.readFileSync(file, "utf8"), persons);
      const json = JSON.parse((await cli(["remove", tool, "--mcp", "--json"], { home })).stdout);
      assert.equal(json.mcp.personsEntry, true);
      assert.equal(json.mcp.changed, false);
      assert.equal(fs.readFileSync(file, "utf8"), persons);
    });
  });
}

test("Gemini CLI gets its hooks and MCP server in one write with one backup", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("gemini", { home });
    const original = JSON.stringify({ theme: "Made Up" }, null, 2) + "\n";
    writeFile(file, original);
    await cli(["setup", "gemini", "--mcp"], { home });
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.ok(settings.hooks.BeforeAgent);
    assert.deepEqual(settings.mcpServers.clotr, { command: NODE, args: [OWN_MCP_SCRIPT] });
    assert.deepEqual(Object.keys(filesUnder(home)).sort(), [
      path.join(".gemini", "settings.json"),
      path.join(".gemini", "settings.json.clotr-guard.bak"),
    ]);
    assert.equal(fs.readFileSync(`${file}.clotr-guard.bak`, "utf8"), original);
    await cli(["remove", "gemini", "--mcp"], { home });
    assert.deepEqual(filesUnder(home), {
      [path.join(".gemini", "settings.json")]: Buffer.from(original).toString("base64"),
    });
  });
});

// ---------- Codex's block ----------

test("Codex: setup appends exactly the block --print-config codex prints, and remove takes out only that", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    const printed = configFor("codex", GUARD_BIN);
    for (const original of [
      'model = "made-up"\n',
      'model = "made-up"',
      'model = "a"\r\n\r\n[profiles.x]\r\nmodel = "b"\r\n',
    ]) {
      writeFile(file, original);
      await cli(["setup", "codex", "--mcp"], { home });
      const written = fs.readFileSync(file, "utf8");
      assert.equal(written, `${original}\n${printed}`);
      await cli(["remove", "codex", "--mcp"], { home });
      assert.equal(fs.readFileSync(file, "utf8"), original);
    }
  });
});

test("Codex: lines the person added after Guard's block stay on remove", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    writeFile(file, 'model = "made-up"\n');
    await cli(["setup", "codex", "--mcp"], { home });
    fs.appendFileSync(file, '\n[mcp_servers.other]\ncommand = "x"\n');
    await cli(["remove", "codex", "--mcp"], { home });
    assert.equal(fs.readFileSync(file, "utf8"), 'model = "made-up"\n\n[mcp_servers.other]\ncommand = "x"\n');
  });
});

test("Codex: a clotr server written as a key under [mcp_servers] is the person's too", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    const persons = '[mcp_servers]\nclotr = { command = "npx", args = ["-y", "clotr-guard", "mcp"] }\n';
    writeFile(file, persons);
    const setup = await cli(["setup", "codex", "--mcp"], { home });
    assert.match(setup.stdout, /didn't write it/);
    assert.equal(fs.readFileSync(file, "utf8"), persons);
  });
});

// ---------- An older entry of Guard's ----------

test("setup brings Guard's entry from an older node up to date, keeping keys the tool added", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("cline", { home });
    const oldScript = path.join(home, "npm", "lib", "node_modules", "clotr-guard", "bin", "clotr-mcp.js");
    const old = { command: path.join(home, "old", "bin", "node"), args: [oldScript], disabled: false };
    writeFile(file, JSON.stringify({ mcpServers: { clotr: old } }));
    await cli(["setup", "cline", "--mcp"], { home });
    const entry = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.clotr;
    assert.deepEqual(entry, { command: NODE, args: [OWN_MCP_SCRIPT], disabled: false });
    // The person had this file before setup, so remove keeps it, without Guard's entry.
    await cli(["remove", "cline", "--mcp"], { home });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {});
  });
});

// ---------- Refusals ----------

test("a symlinked MCP settings file is refused and left as it is", { skip: process.platform === "win32" }, async () => {
  for (const tool of ["claude", "cursor", "codex", "antigravity"]) {
    await withHome(async (home) => {
      const outside = path.join(home, "elsewhere");
      const text = tool === "codex" ? 'model = "made-up"\n' : "{}\n";
      writeFile(outside, text);
      const file = mcpSettingsPath(tool, { home });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.symlinkSync(outside, file);
      const before = filesUnder(home);
      for (const action of ["setup", "remove"]) {
        const run = await cli([action, tool, "--mcp"], { home });
        assert.equal(run.code, 1, `${tool} ${action}`);
        assert.match(run.stderr, /couldn't update that settings file/);
      }
      assert.equal(fs.readFileSync(outside, "utf8"), text);
      assert.deepEqual(filesUnder(home), before);
    });
  }
});

test("Claude Code's file is refused when writing it back would change other lines", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("claude", { home });
    const handWritten = '{\n  "numStartups": 3, "theme": "dark"\n}\n';
    writeFile(file, handWritten);
    const run = await cli(["setup", "claude", "--mcp", "--json"], { home });
    assert.equal(run.code, 1);
    assert.equal(JSON.parse(run.stdout).error, "settings-not-round-trip");
    assert.equal(fs.readFileSync(file, "utf8"), handWritten);
    assert.equal(fs.existsSync(`${file}.clotr-guard.bak`), false);
  });
});

test("Claude Code's file gets no backup copy", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("claude", { home });
    writeFile(file, JSON.stringify({ userID: "made-up" }, null, 2));
    await cli(["setup", "claude", "--mcp"], { home });
    assert.equal(fs.existsSync(`${file}.clotr-guard.bak`), false);
  });
});

test("--mcp is for the person's own settings, not a project", async () => {
  await withHome(async (home) => {
    const run = await cli(["setup", "cursor", "--mcp", "--project"], { home });
    assert.equal(run.code, 2);
    assert.match(run.stderr, /--mcp is for your own settings only/);
    assert.deepEqual(filesUnder(home), {});
  });
});

// ---------- Cline on Windows ----------

for (const tool of ["cline"]) {
  test(`${tool} on Windows takes --mcp and does the MCP part only`, async () => {
    await withHome(async (home) => {
      const setup = await cli(["setup", tool, "--mcp"], { home, platform: "win32" });
      assert.equal(setup.code, 0, setup.stderr);
      assert.doesNotMatch(setup.stdout, / hook at /);
      const file = path.relative(home, mcpSettingsPath(tool, { home }));
      // Setup made the file, so it leaves its note beside it.
      assert.deepEqual(Object.keys(filesUnder(home)), [file, `${file}.clotr-guard.made`]);
      const json = JSON.parse((await cli(["remove", tool, "--mcp", "--json"], { home, platform: "win32" })).stdout);
      assert.equal(json.hooks, null);
      assert.equal(json.mcp.changed, true);
      assert.deepEqual(filesUnder(home), {});
    });
  });
}

test("Antigravity without --mcp sets up its hooks and no MCP server", async () => {
  await withHome(async (home) => {
    const run = await cli(["setup", "antigravity"], { home });
    assert.equal(run.code, 0, run.stderr);
    assert.match(run.stdout, /Set up antigravity hook at /);
    const hooks = path.relative(home, toolSettingsPath("antigravity", { home }));
    assert.deepEqual(Object.keys(filesUnder(home)), [hooks, `${hooks}.clotr-guard.made`]);
    assert.equal(fs.existsSync(mcpSettingsPath("antigravity", { home })), false);
  });
});

test("Cline on Windows without --mcp still says its hooks are for macOS and Linux", async () => {
  await withHome(async (home) => {
    const run = await cli(["setup", "cline"], { home, platform: "win32" });
    assert.equal(run.code, 2);
    assert.equal(run.stderr, "Cline hooks are supported on macOS and Linux only.");
  });
});

// ---------- --json and --dry-run ----------

test("a dry run with --json says what would change and writes nothing", async () => {
  await withHome(async (home) => {
    const run = await cli(["setup", "cursor", "--mcp", "--dry-run", "--json"], { home });
    assert.equal(run.code, 0, run.stderr);
    const answer = JSON.parse(run.stdout);
    assert.equal(answer.dryRun, true);
    assert.equal(answer.hooks.changed, true);
    assert.ok(answer.hooks.hooks.beforeSubmitPrompt);
    assert.deepEqual(answer.mcp, {
      file: mcpSettingsPath("cursor", { home }),
      changed: true,
      personsEntry: false,
      entry: { command: NODE, args: [OWN_MCP_SCRIPT] },
    });
    assert.deepEqual(filesUnder(home), {});
  });
});

test("--json works without --mcp, and errors come back as JSON", async () => {
  await withHome(async (home) => {
    const answer = JSON.parse((await cli(["setup", "codex", "--json"], { home })).stdout);
    assert.equal(answer.mcp, null);
    assert.equal(answer.hooks.changed, true);
    const file = path.join(home, ".gemini", "settings.json");
    writeFile(file, "{\n  // made-up\n}\n");
    const failed = await cli(["setup", "gemini", "--json"], { home });
    assert.equal(failed.code, 1);
    assert.equal(JSON.parse(failed.stdout).error, "settings-jsonc");
  });
});

// ---------- Without --mcp nothing changes ----------

test("setup and remove without --mcp print the same lines as before and leave MCP files alone", async () => {
  await withHome(async (home) => {
    const setup = await cli(["setup", "cursor"], { home });
    assert.equal(setup.stdout, `Set up cursor hook at ${path.join(home, ".cursor", "hooks.json")}.`);
    assert.equal(fs.existsSync(mcpSettingsPath("cursor", { home })), false);
    const removed = await cli(["remove", "cursor"], { home });
    assert.equal(removed.stdout, `Removed cursor hook at ${path.join(home, ".cursor", "hooks.json")}.`);
  });
});

// ---------- Known limits, kept visible ----------

test("known limit: Claude Code's file loses an empty mcpServers it had before setup", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("claude", { home });
    writeFile(file, JSON.stringify({ userID: "made-up", mcpServers: {} }, null, 2));
    await cli(["setup", "claude", "--mcp"], { home });
    await cli(["remove", "claude", "--mcp"], { home });
    assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify({ userID: "made-up" }, null, 2));
  });
});

test("an empty config.toml the person had stays after Codex's setup and remove", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    writeFile(file, "");
    await cli(["setup", "codex", "--mcp"], { home });
    await cli(["remove", "codex", "--mcp"], { home });
    assert.equal(fs.readFileSync(file, "utf8"), "");
  });
});

// ---------- Round G r2: files the person had come back, and a refused MCP file changes no hooks ----------

function bytesOrNone(file) {
  return fs.existsSync(file) ? fs.readFileSync(file).toString("base64") : null;
}

async function setupThenRemove(tool, home) {
  const setup = await cli(["setup", tool, "--mcp"], { home });
  assert.equal(setup.code, 0, setup.stderr);
  const remove = await cli(["remove", tool, "--mcp"], { home });
  assert.equal(remove.code, 0, remove.stderr);
}

// ----- Gemini with an empty mcpServers ----------

const GEMINI_SEEDS = {
  "empty mcpServers": '{\n  "mcpServers": {}\n}\n',
  escapes: '{\n  "name": "caf\\u00e9 é",\n  "mcpServers": {}\n}\n',
  "big numbers": '{\n  "n": 12345678901234567890,\n  "f": 1.0,\n  "mcpServers": {}\n}\n',
};

for (const [name, contents] of Object.entries(GEMINI_SEEDS)) {
  test(`gemini: a settings.json with ${name} comes back byte for byte`, async () => {
    await withHome(async (home) => {
      const file = mcpSettingsPath("gemini", { home });
      writeFile(file, contents);
      await setupThenRemove("gemini", home);
      assert.equal(fs.readFileSync(file, "utf8"), contents);
      assert.equal(fs.existsSync(`${file}.clotr-guard.bak`), false);
    });
  });
}

// ----- Codex: a key added inside Guard's table ----------

const CODEX_TEXT = 'model = "made-up"\n\n[profiles.fast]\nmodel = "mini"\n';

for (const added of ["enabled = false", "startup_timeout_sec = 30"]) {
  test(`codex: '${added}' added under Guard's table keeps the table, and remove says so`, async () => {
    await withHome(async (home) => {
      const file = mcpSettingsPath("codex", { home });
      writeFile(file, CODEX_TEXT);
      await cli(["setup", "codex", "--mcp"], { home });
      fs.appendFileSync(file, `${added}\n`);
      const before = fs.readFileSync(file, "utf8");
      const remove = await cli(["remove", "codex", "--mcp", "--json"], { home });
      assert.equal(remove.code, 0, remove.stderr);
      assert.equal(JSON.parse(remove.stdout).mcp.personsEntry, true);
      // The added key stays in the clotr table and never moves into [profiles.fast].
      assert.equal(fs.readFileSync(file, "utf8"), before);
    });
  });
}

test("codex: a comment after Guard's table still lets remove take the table out", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    writeFile(file, CODEX_TEXT);
    await cli(["setup", "codex", "--mcp"], { home });
    fs.appendFileSync(file, "\n# made-up note\n");
    await cli(["remove", "codex", "--mcp"], { home });
    assert.equal(fs.readFileSync(file, "utf8"), `${CODEX_TEXT}\n# made-up note\n`);
  });
});

// ----- Codex: a byte order mark ----------

test("codex: a config.toml starting with a byte order mark keeps it", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    const contents = '﻿model = "made-up"\n';
    writeFile(file, contents);
    await cli(["setup", "codex", "--mcp"], { home });
    assert.equal(fs.readFileSync(file, "utf8").startsWith("﻿"), true);
    await cli(["remove", "codex", "--mcp"], { home });
    assert.equal(fs.readFileSync(file, "utf8"), contents);
  });
});

// ----- Claude Code's file and an empty config.toml stay ----------

const CLAUDE_SEEDS = {
  "{} with a newline": ["{}\n", "{}\n"],
  "{} without a newline": ["{}", "{}"],
  // Claude Code's file keeps no backup, so its empty mcpServers goes (a known limit), but the file stays.
  "an empty mcpServers": ['{\n  "mcpServers": {}\n}\n', "{}\n"],
};

for (const [name, [contents, after]] of Object.entries(CLAUDE_SEEDS)) {
  test(`claude: a .claude.json holding ${name} stays after remove`, async () => {
    await withHome(async (home) => {
      const file = mcpSettingsPath("claude", { home });
      writeFile(file, contents);
      await setupThenRemove("claude", home);
      assert.equal(fs.existsSync(file), true);
      assert.equal(fs.readFileSync(file, "utf8"), after);
    });
  });
}

test("claude: a .claude.json setup made goes on remove", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("claude", { home });
    await setupThenRemove("claude", home);
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(`${file}.clotr-guard.made`), false);
  });
});

test("codex: a 0-byte config.toml the person had stays", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    writeFile(file, "");
    await setupThenRemove("codex", home);
    assert.equal(fs.readFileSync(file, "utf8"), "");
  });
});

test("codex: a config.toml setup made goes on remove", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    await setupThenRemove("codex", home);
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(`${file}.clotr-guard.made`), false);
  });
});

test("codex: a stale note doesn't make remove delete the person's own empty config.toml", async () => {
  await withHome(async (home) => {
    const file = mcpSettingsPath("codex", { home });
    const note = `${file}.clotr-guard.made`;
    await cli(["setup", "codex", "--mcp"], { home });
    fs.rmSync(file);
    writeFile(file, "");
    // A Guard that knows no note sets up the person's file and leaves the old note where it was.
    fs.renameSync(note, `${note}.aside`);
    await cli(["setup", "codex", "--mcp"], { home });
    fs.renameSync(`${note}.aside`, note);
    await cli(["remove", "codex", "--mcp"], { home });
    assert.equal(fs.readFileSync(file, "utf8"), "");
    assert.equal(fs.existsSync(note), false);
  });
});

// ----- A refused MCP file leaves the hooks alone ----------

test("cursor: setup with an MCP file that isn't JSON writes no hooks", async () => {
  await withHome(async (home) => {
    writeFile(mcpSettingsPath("cursor", { home }), "made-up, not JSON\n");
    const setup = await cli(["setup", "cursor", "--mcp"], { home });
    assert.equal(setup.code, 1);
    assert.equal(fs.existsSync(toolSettingsPath("cursor", { home })), false);
  });
});

test("cursor: remove with an MCP file that isn't JSON leaves the hooks", async () => {
  await withHome(async (home) => {
    const mcpFile = mcpSettingsPath("cursor", { home });
    writeFile(mcpFile, "{}\n");
    await cli(["setup", "cursor", "--mcp"], { home });
    const hooksFile = toolSettingsPath("cursor", { home });
    const hooksBefore = bytesOrNone(hooksFile);
    fs.writeFileSync(mcpFile, "made-up, not JSON\n");
    const remove = await cli(["remove", "cursor", "--mcp"], { home });
    assert.equal(remove.code, 1);
    assert.equal(bytesOrNone(hooksFile), hooksBefore);
  });
});

test("a symlinked MCP file is refused before any hooks change", { skip: process.platform === "win32" }, async () => {
  for (const tool of ["claude", "cursor", "codex", "windsurf"]) {
    await withHome(async (home) => {
      const outside = path.join(home, "elsewhere");
      writeFile(outside, tool === "codex" ? 'model = "made-up"\n' : "{}\n");
      const mcpFile = mcpSettingsPath(tool, { home });
      fs.mkdirSync(path.dirname(mcpFile), { recursive: true });
      fs.symlinkSync(outside, mcpFile);
      const setup = await cli(["setup", tool, "--mcp"], { home });
      assert.equal(setup.code, 1, tool);
      assert.equal(fs.existsSync(toolSettingsPath(tool, { home })), false, tool);
    });
  }
});

// Makes renaming onto this one file fail, as a folder the person can't write to would.
async function withRenameRefused(file, run) {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === file) throw Object.assign(new Error("made-up refusal"), { code: "EACCES" });
    return rename(from, to);
  };
  try {
    return await run();
  } finally {
    fs.renameSync = rename;
  }
}

test("when the MCP write itself fails on setup, the answer names the hooks that did change", async () => {
  await withHome(async (home) => {
    const mcpFile = mcpSettingsPath("codex", { home });
    writeFile(mcpFile, 'model = "made-up"\n');
    const setup = await withRenameRefused(mcpFile, () => cli(["setup", "codex", "--mcp", "--json"], { home }));
    assert.equal(setup.code, 1);
    const answer = JSON.parse(setup.stdout);
    assert.equal(answer.hooks.changed, true);
    assert.equal(answer.hooks.file, toolSettingsPath("codex", { home }));
  });
});

test("when the MCP write itself fails on remove, the lines name the hooks that did change", async () => {
  await withHome(async (home) => {
    const mcpFile = mcpSettingsPath("codex", { home });
    writeFile(mcpFile, 'model = "made-up"\n');
    await cli(["setup", "codex", "--mcp"], { home });
    const remove = await withRenameRefused(mcpFile, () => cli(["remove", "codex", "--mcp"], { home }));
    assert.equal(remove.code, 1);
    assert.match(remove.stdout, /hooks\.json/);
  });
});
