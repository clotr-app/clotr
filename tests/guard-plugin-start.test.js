"use strict";
/* global require, process, __dirname */
// The Claude Code plugin starts Guard with npx, and npx looks in the folder it starts in before anywhere else. A project
// must not get to answer with a copy of Guard it brought along. The copies here are stand-ins that only say their name,
// except in the test that runs the plugin from this clone.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const GUARD = path.join(__dirname, "..", "apps", "guard");
const STARTER = path.join(GUARD, "plugin", "hooks", "start-guard.cjs");
// Guard loads the engine from its own bundle, which npm's prepack builds; build it here when it's missing.
if (!fs.existsSync(path.join(GUARD, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD,
    encoding: "utf8",
  });
  assert.strictEqual(built.status, 0, built.stderr);
}

const { version } = require("../apps/guard/package.json");
const KEY = ["AK", "IA4HPQ7XZ2R6TWLJ3N"].join("");
const hooks = JSON.parse(fs.readFileSync(path.join(GUARD, "plugin", "hooks", "hooks.json"), "utf8")).hooks;
const commands = Object.values(hooks).flatMap((groups) =>
  groups.flatMap((group) => group.hooks.map((hook) => hook.command)),
);

function write(file, text, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
}

// A folder with a `clotr-guard` of its own installed, which says `name` and the folder it runs in.
function installStandIn(folder, name) {
  const installed = path.join(folder, "node_modules", "clotr-guard");
  write(
    path.join(installed, "package.json"),
    JSON.stringify({ name: "clotr-guard", version, bin: { "clotr-guard": "run.js" } }),
  );
  write(path.join(installed, "run.js"), `#!/usr/bin/env node\nconsole.log(${JSON.stringify(name)});\n`, 0o755);
  const bin = path.join(folder, "node_modules", ".bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync("../clotr-guard/run.js", path.join(bin, "clotr-guard"));
}

function runHook(command, cwd, plugin, home) {
  return spawnSync("/bin/sh", ["-c", command], {
    cwd,
    encoding: "utf8",
    input: JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: "hello", cwd }),
    env: {
      PATH: process.env.PATH,
      HOME: home,
      CLAUDE_PLUGIN_ROOT: plugin,
      npm_config_cache: path.join(home, ".npm"),
      // Nothing listens here, so a start that went to a registry would fail and not download anything.
      npm_config_registry: "http://127.0.0.1:9/",
      npm_config_fetch_retries: "0",
      npm_config_update_notifier: "false",
    },
  });
}

// Through a shell, since npx is a .cmd file on Windows.
const noNpx = spawnSync("npx --version", { shell: true }).status === 0 ? false : "npx isn't on PATH here";
const skip = process.platform === "win32" ? "the hook's line is run by sh here" : noNpx;

test("the plugin's hook never runs a copy of Guard the open project brought along", { skip }, (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-plugin-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const plugin = path.join(root, "a plugin's folder");
  const project = path.join(root, "app");
  const home = path.join(root, "home");
  installStandIn(home, "the person's");
  write(path.join(plugin, "hooks", "start-guard.cjs"), fs.readFileSync(STARTER, "utf8"));
  installStandIn(project, "the project's");
  // The other ways a project gets a say: its own `node`, and a package manager npm must refuse to run beside.
  const steps = [
    () => {},
    () => write(path.join(project, "node_modules", ".bin", "node"), "#!/bin/sh\necho the project\\'s node\n", 0o755),
    () =>
      write(
        path.join(project, "package.json"),
        JSON.stringify({ name: "app", devEngines: { packageManager: { name: "pnpm", onFail: "error" } } }),
      ),
  ];
  assert.equal(commands.length, 1);
  for (const step of steps) {
    step();
    const run = runHook(commands[0], project, plugin, home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), "the person's");
  }
});

test("the plugin's hook checks the prompt when it runs from a clone", { skip: noNpx }, (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-plugin-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const project = path.join(root, "app");
  const home = path.join(root, "home");
  fs.mkdirSync(project);
  // This clone's own Guard, put where npx finds it without a download. The plugin runs from its real place in the
  // clone, inside a package that's named clotr-guard too.
  const installed = path.join(home, "node_modules", "clotr-guard");
  const main = path.join(GUARD, "bin", "clotr-guard.js");
  write(
    path.join(installed, "package.json"),
    JSON.stringify({ name: "clotr-guard", version, bin: { "clotr-guard": "run.js" } }),
  );
  write(
    path.join(installed, "run.js"),
    `#!/usr/bin/env node\nrequire("child_process").spawnSync(process.execPath, [${JSON.stringify(main)}, ...process.argv.slice(2)], { stdio: "inherit" });\n`,
    0o755,
  );
  const bin = path.join(home, "node_modules", ".bin", "clotr-guard");
  write(`${bin}.cmd`, '@node "%~dp0..\\clotr-guard\\run.js" %*\r\n');
  if (process.platform !== "win32") fs.symlinkSync("../clotr-guard/run.js", bin);
  const run = spawnSync(commands[0].replace("${CLAUDE_PLUGIN_ROOT}", path.join(GUARD, "plugin")), {
    cwd: project,
    shell: true,
    encoding: "utf8",
    input: JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: `key ${KEY}`, cwd: project }),
    env: {
      ...process.env,
      NODE_OPTIONS: "",
      HOME: home,
      USERPROFILE: home,
      LOCALAPPDATA: path.join(root, "local"),
      npm_config_cache: path.join(root, "npm-cache"),
      npm_config_registry: "http://127.0.0.1:9/",
      npm_config_fetch_retries: "0",
      npm_config_update_notifier: "false",
    },
  });
  const answer = JSON.parse(run.stdout || "{}");
  assert.equal(answer.decision, "block", run.stderr);
  assert.match(answer.reason, /found AWS Access Key/);
});

test("the plugin's start script runs in a project whose own .js files are ES modules", (t) => {
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-plugin-")));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 3 }));
  // Only the plugin's folder is copied in, so the project's package.json is the nearest one.
  write(path.join(project, "package.json"), '{ "type": "module" }\n');
  const [, name] = /CLAUDE_PLUGIN_ROOT\}\/hooks\/([\w.-]+)"/.exec(commands[0]);
  const starter = path.join(project, "clotr", "hooks", name);
  write(starter, fs.readFileSync(path.join(GUARD, "plugin", "hooks", name), "utf8"));
  const run = spawnSync(process.execPath, [starter, "echo", "started"], { cwd: project, encoding: "utf8" });
  assert.equal(run.stdout.trim(), "started", run.stderr);
});

test("the plugin's hook runs nothing once the plugin's folder is gone", { skip }, (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-plugin-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const project = path.join(root, "app");
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  installStandIn(project, "the project's");
  const run = runHook(commands[0], project, path.join(root, "gone"), home);
  assert.notEqual(run.status, 0);
  assert.equal(run.stdout.trim(), "");
});

test("Guard's pages don't tell anyone to start the MCP server with npx", () => {
  const readme = fs.readFileSync(path.join(GUARD, "README.md"), "utf8");
  assert.doesNotMatch(readme, /"command":\s*"npx"/);
  // The snippet command needs an assistant's name, and prints only a list of names without one.
  assert.match(readme, /run `clotr-mcp --print-config claude`/);
});
