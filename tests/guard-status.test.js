"use strict";
// `clotr-guard status --json` tells Clotr for Windows, or a person in a terminal, what Guard has set up in each
// tool. Each test builds a made-up home in one state, checks the answer, and checks that no file changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { updateSettings } = require("../apps/guard/lib/setup/assistant-settings.js");
const { guardStatus, STATUS_TOOLS } = require("../apps/guard/lib/commands/status-command.js");

const GUARD_ROOT = path.join(__dirname, "..", "apps", "guard");
const GUARD_CLI = path.join(GUARD_ROOT, "bin", "clotr-guard.js");
const NODE = path.resolve(process.execPath);
const OWN_HOOK_SCRIPT = path.join(GUARD_ROOT, "bin", "clotr-guard.js");
const OWN_MCP_SCRIPT = path.join(GUARD_ROOT, "bin", "clotr-mcp.js");

// ---------- Helpers ----------

// Every file under a folder with its bytes, to show status changed nothing.
function snapshot(root) {
  const found = {};
  function walk(folder) {
    for (const name of fs.readdirSync(folder)) {
      const full = path.join(folder, name);
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) walk(full);
      else found[path.relative(root, full)] = { bytes: fs.readFileSync(full).toString("base64"), mtime: stat.mtimeMs };
    }
  }
  walk(root);
  return found;
}

function withHome(run) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-guard-status-"));
  try {
    run(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

// Status for a home, checked to leave every file as it was.
function statusOf(home, options = {}) {
  const before = snapshot(home);
  const status = guardStatus({ home, platform: "linux", version: "0.0.0-test", ...options });
  assert.deepEqual(snapshot(home), before, "status changed a file");
  return status;
}

function toolOf(status, tool) {
  return status.tools.find((entry) => entry.tool === tool);
}

function ownHook(extra = {}) {
  return {
    script: OWN_HOOK_SCRIPT,
    scriptExists: true,
    node: NODE,
    nodeExists: true,
    minimum: "medium",
    includePersonalDetails: false,
    current: true,
    ...extra,
  };
}

function ownMcpEntry(extra = {}) {
  return {
    ours: true,
    command: NODE,
    args: [OWN_MCP_SCRIPT],
    script: OWN_MCP_SCRIPT,
    commandExists: true,
    scriptExists: true,
    current: true,
    ...extra,
  };
}

// ---------- Each state ----------

test("an empty home: every tool is not set up, with no files", () => {
  withHome((home) => {
    const status = statusOf(home);
    assert.equal(status.format, 1);
    assert.deepEqual(status.guard, {
      version: "0.0.0-test",
      node: NODE,
      script: OWN_HOOK_SCRIPT,
      mcpScript: OWN_MCP_SCRIPT,
    });
    assert.deepEqual(
      status.tools.map((entry) => entry.tool),
      ["claude", "cursor", "gemini", "codex", "windsurf", "cline", "antigravity"],
    );
    assert.deepEqual(STATUS_TOOLS, ["claude", "cursor", "gemini", "codex", "windsurf", "cline", "antigravity"]);
    assert.deepEqual(toolOf(status, "cursor"), {
      tool: "cursor",
      state: "not-set-up",
      hooks: { file: path.join(home, ".cursor", "hooks.json"), fileExists: false, error: null, entries: [] },
      mcp: { file: path.join(home, ".cursor", "mcp.json"), fileExists: false, entry: null, error: null },
    });
    assert.deepEqual(toolOf(status, "antigravity"), {
      tool: "antigravity",
      state: "not-set-up",
      hooks: { file: path.join(home, ".gemini", "config", "hooks.json"), fileExists: false, error: null, entries: [] },
      mcp: {
        file: path.join(home, ".gemini", "config", "mcp_config.json"),
        fileExists: false,
        entry: null,
        error: null,
      },
    });
    for (const entry of status.tools) assert.equal(entry.state, "not-set-up", entry.tool);
  });
});

test("hooks without the MCP entry: partly set up", () => {
  withHome((home) => {
    updateSettings("cursor", { home });
    const cursor = toolOf(statusOf(home), "cursor");
    assert.equal(cursor.state, "partly-set-up");
    assert.deepEqual(cursor.hooks.entries, [ownHook()]);
    assert.equal(cursor.mcp.entry, null);
  });
});

test("Antigravity's hooks.json: Guard's entry is read, and a switched-off one isn't set up", () => {
  withHome((home) => {
    updateSettings("antigravity", { home });
    const file = path.join(home, ".gemini", "config", "hooks.json");
    let antigravity = toolOf(statusOf(home), "antigravity");
    assert.equal(antigravity.state, "partly-set-up");
    assert.deepEqual(antigravity.hooks.entries, [ownHook()]);
    // Antigravity's Hooks page switches an entry off with `enabled: false`.
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    settings["clotr-guard"].enabled = false;
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
    antigravity = toolOf(statusOf(home), "antigravity");
    assert.equal(antigravity.state, "not-set-up");
    assert.deepEqual(antigravity.hooks.entries, []);
  });
});

test("Antigravity's hooks.json with a foreign handler in Guard's entry is an error, not a guess", () => {
  withHome((home) => {
    const file = path.join(home, ".gemini", "config", "hooks.json");
    writeJson(file, {
      "clotr-guard": { PreToolUse: [{ matcher: "x", hooks: [{ type: "command", command: "echo" }] }] },
    });
    const antigravity = toolOf(statusOf(home), "antigravity");
    assert.equal(antigravity.state, "error");
    assert.equal(antigravity.hooks.error, "settings-hooks-shape");
  });
});

test("hooks and Guard's MCP entry: set up", () => {
  withHome((home) => {
    updateSettings("cursor", { home });
    writeJson(path.join(home, ".cursor", "mcp.json"), {
      mcpServers: { clotr: { command: NODE, args: [OWN_MCP_SCRIPT] } },
    });
    const cursor = toolOf(statusOf(home), "cursor");
    assert.equal(cursor.state, "set-up");
    assert.deepEqual(cursor.mcp.entry, ownMcpEntry());
  });
});

test("an entry naming a node that's gone: needs a refresh", () => {
  withHome((home) => {
    updateSettings("cursor", { home });
    const oldNode = path.join(home, "old-node", "bin", "node");
    const npmGuard = path.join(home, "npm", "lib", "node_modules", "clotr-guard", "bin", "clotr-mcp.js");
    writeJson(path.join(home, ".cursor", "mcp.json"), {
      mcpServers: { clotr: { command: oldNode, args: [npmGuard] } },
    });
    const cursor = toolOf(statusOf(home), "cursor");
    assert.equal(cursor.state, "needs-refresh");
    assert.deepEqual(
      cursor.mcp.entry,
      ownMcpEntry({
        command: oldNode,
        args: [npmGuard],
        script: npmGuard,
        commandExists: false,
        scriptExists: false,
        current: false,
      }),
    );
  });
});

test("hooks from another Guard: needs a refresh, with that script named", () => {
  withHome((home) => {
    updateSettings("claude", { home });
    const file = path.join(home, ".claude", "settings.json");
    const other = path.join(home, "npm", "lib", "node_modules", "clotr-guard", "bin", "clotr-guard.js");
    // The file holds the path as JSON writes it, so Windows backslashes are doubled there.
    const asJson = (text) => JSON.stringify(text).slice(1, -1);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").split(asJson(OWN_HOOK_SCRIPT)).join(asJson(other)));
    writeJson(path.join(home, ".claude.json"), { mcpServers: { clotr: { command: NODE, args: [OWN_MCP_SCRIPT] } } });
    const claude = toolOf(statusOf(home), "claude");
    assert.equal(claude.state, "needs-refresh");
    assert.deepEqual(claude.hooks.entries, [ownHook({ script: other, scriptExists: false, current: false })]);
  });
});

test("the person's own clotr entry: reported as theirs, and the row follows the hooks", () => {
  withHome((home) => {
    const npx = { command: "npx", args: ["-y", "clotr-guard", "mcp"] };
    writeJson(path.join(home, ".cursor", "mcp.json"), { mcpServers: { clotr: npx } });
    let cursor = toolOf(statusOf(home), "cursor");
    assert.equal(cursor.state, "not-set-up");
    assert.deepEqual(cursor.mcp.entry, { ours: false, command: "npx", args: ["-y", "clotr-guard", "mcp"] });
    updateSettings("cursor", { home });
    cursor = toolOf(statusOf(home), "cursor");
    assert.equal(cursor.state, "set-up");
    assert.equal(cursor.mcp.entry.ours, false);
  });
});

test("Codex: Guard's block in config.toml, and a table the person wrote", () => {
  withHome((home) => {
    const file = path.join(home, ".codex", "config.toml");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const block = `[mcp_servers.clotr]\ncommand = ${JSON.stringify(NODE)}\nargs = [${JSON.stringify(OWN_MCP_SCRIPT)}]\n`;
    fs.writeFileSync(file, `model = "made-up"\n\n${block}`);
    assert.deepEqual(toolOf(statusOf(home), "codex").mcp.entry, ownMcpEntry());
    fs.writeFileSync(
      file,
      `model = "made-up"\n\n[mcp_servers.clotr]\ncommand = "npx"\nargs = ["-y", "clotr-guard", "mcp"]\n`,
    );
    assert.deepEqual(toolOf(statusOf(home), "codex").mcp.entry, { ours: false });
  });
});

test("a settings file with comments: error, with Guard's reason", () => {
  withHome((home) => {
    const file = path.join(home, ".gemini", "settings.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{\n  // made-up comment\n  "theme": "dark",\n}\n');
    const gemini = toolOf(statusOf(home), "gemini");
    assert.equal(gemini.state, "error");
    assert.equal(gemini.hooks.error, "settings-jsonc");
    assert.equal(gemini.mcp.error, "settings-not-json");
  });
});

test("a symlinked MCP file: error, and status doesn't follow it", { skip: process.platform === "win32" }, () => {
  withHome((home) => {
    const outside = path.join(home, "elsewhere.json");
    fs.writeFileSync(outside, JSON.stringify({ mcpServers: { clotr: { command: NODE, args: [OWN_MCP_SCRIPT] } } }));
    fs.mkdirSync(path.join(home, ".cursor"));
    fs.symlinkSync(outside, path.join(home, ".cursor", "mcp.json"));
    const cursor = toolOf(statusOf(home), "cursor");
    assert.equal(cursor.state, "error");
    assert.equal(cursor.mcp.error, "settings-symbolic-link");
    assert.equal(cursor.mcp.entry, null);
  });
});

test("Cline on Windows has no hooks, only the MCP entry", () => {
  withHome((home) => {
    const status = statusOf(home, { platform: "win32" });
    assert.equal(toolOf(status, "cline").hooks, null);
    writeJson(path.join(home, ".cline", "data", "settings", "cline_mcp_settings.json"), {
      mcpServers: { clotr: { command: NODE, args: [OWN_MCP_SCRIPT], disabled: false } },
    });
    const cline = toolOf(statusOf(home, { platform: "win32" }), "cline");
    assert.equal(cline.state, "set-up");
  });
});

// ---------- The command line ----------

test("clotr-guard status --json prints the same answer and changes nothing", () => {
  withHome((home) => {
    updateSettings("gemini", { home });
    const before = snapshot(home);
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    const run = spawnSync(process.execPath, [GUARD_CLI, "status", "--json"], { cwd: home, env, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const printed = JSON.parse(run.stdout);
    assert.deepEqual(printed.tools, guardStatus({ home }).tools);
    assert.equal(toolOf(printed, "gemini").state, "partly-set-up");
    assert.deepEqual(snapshot(home), before);
    const words = spawnSync(process.execPath, [GUARD_CLI, "status"], { cwd: home, env, encoding: "utf8" });
    assert.equal(words.status, 0);
    assert.match(words.stdout, /^gemini: partly set up, hooks on$/m);
  });
});

test("status takes no other option", () => {
  const run = spawnSync(process.execPath, [GUARD_CLI, "status", "--fix"], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Unknown option --fix/);
});
