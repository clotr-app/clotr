// Guard never starts a program from the project by its bare name. Windows looks for a bare name in the folder a
// program runs in before PATH, so a project that ships its own taskkill.exe, rg.exe or git.exe would have it run.
// Off Windows, a PATH entry of "." or the project folder does the same, so these tests plant a stand-in there.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.strictEqual(built.status, 0, built.stderr);
}
const guard = require("../apps/guard/bin/clotr-guard.js");
const { taskkillPath } = require("../apps/guard/lib/process-tree.js");
const { programOutside } = require("../apps/guard/lib/git-repository.js");

const ON_WINDOWS = process.platform === "win32";
const SHELL_STAND_INS = ON_WINDOWS && "the stand-ins are shell scripts; the Windows tests below plant .exe files";

// ---------- Folders and stand-ins ----------

// A Git project with a made-up .env and a file that names the search word.
function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-bare-names-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.strictEqual(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
  fs.writeFileSync(path.join(root, ".env"), "TOKEN=made-up-value\n");
  fs.writeFileSync(path.join(root, "app.js"), "// TOKEN\n");
  return root;
}

// A shell script named `name` in `folder` that leaves a marker file in `markers` when it runs.
function plantStandIn(folder, name, markers) {
  fs.mkdirSync(folder, { recursive: true });
  const marker = path.join(markers, `${name}-ran`);
  fs.writeFileSync(path.join(folder, name), `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`, { mode: 0o755 });
}

function markerFolder(t) {
  const markers = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-bare-markers-"));
  t.after(() => fs.rmSync(markers, { recursive: true, force: true }));
  return markers;
}

function ran(markers) {
  return fs.readdirSync(markers);
}

// Sets PATH for one test, with `first` ahead of the usual entries.
function withPath(t, first) {
  const original = process.env.PATH;
  process.env.PATH = [...first, original].join(path.delimiter);
  t.after(() => {
    process.env.PATH = original;
  });
}

const grep = (root, searched = root) =>
  guard.inspectRead(
    "claude",
    { tool_name: "Grep", tool_input: { pattern: "TOKEN", path: searched, output_mode: "content" } },
    { cwd: root, searchWalkMaxMs: 10000 },
  );

const geminiSearch = (root) =>
  guard.inspectRead(
    "gemini",
    { tool_name: "search_file_content", tool_input: { pattern: "TOKEN", dir_path: root } },
    { cwd: root, searchWalkMaxMs: 10000 },
  );

const shellRg = (root) =>
  guard.inspectShell("claude", { tool_name: "Bash", tool_input: { command: "rg --hidden TOKEN", cwd: root } }, {});

// ---------- rg and Git ----------

test("a search check never runs an rg or git the project ships in a PATH folder", { skip: SHELL_STAND_INS }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  for (const name of ["rg", "git"]) {
    plantStandIn(path.join(root, "bin"), name, markers);
    plantStandIn(path.join(root, "node_modules", ".bin"), name, markers);
  }
  withPath(t, [path.join(root, "node_modules", ".bin"), path.join(root, "bin")]);
  grep(root);
  geminiSearch(root);
  shellRg(root);
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});

test("a search check never runs an rg or git from the current folder", { skip: SHELL_STAND_INS }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  for (const name of ["rg", "git"]) plantStandIn(root, name, markers);
  withPath(t, ["."]);
  grep(root);
  geminiSearch(root);
  shellRg(root);
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});

test("a node_modules/.bin folder outside the project is passed over too", { skip: SHELL_STAND_INS }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  const elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-bare-bin-")));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  const bin = path.join(elsewhere, "node_modules", ".bin");
  for (const name of ["rg", "git"]) plantStandIn(bin, name, markers);
  withPath(t, [bin]);
  grep(root);
  geminiSearch(root);
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});

test(
  "a PATH folder under the tool call's own folder is passed over when a subfolder is searched",
  {
    skip: SHELL_STAND_INS,
  },
  (t) => {
    const root = project(t);
    const markers = markerFolder(t);
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "src", ".env"), "TOKEN=made-up-value\n");
    for (const name of ["rg", "git"]) plantStandIn(path.join(root, "tools"), name, markers);
    withPath(t, [path.join(root, "tools")]);
    grep(root, path.join(root, "src"));
    assert.deepEqual(ran(markers), [], "no stand-in ran");
  },
);

test("a PATH folder that links into the project is compared by its real path", { skip: SHELL_STAND_INS }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  for (const name of ["rg", "git"]) plantStandIn(path.join(root, "bin"), name, markers);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-bare-link-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const link = path.join(outside, "bin");
  fs.symlinkSync(path.join(root, "bin"), link);
  withPath(t, [link]);
  grep(root);
  geminiSearch(root);
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});

test("with the project's rg and git passed over, the real ones still answer", { skip: SHELL_STAND_INS }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  for (const name of ["rg", "git"]) plantStandIn(path.join(root, "bin"), name, markers);
  withPath(t, [path.join(root, "bin")]);
  assert.equal(grep(root).action, "block", "Grep over a reachable .env");
  assert.equal(geminiSearch(root).action, "block", "Gemini's search over a reachable .env");
  fs.writeFileSync(path.join(root, ".gitignore"), ".env\n");
  assert.equal(geminiSearch(root).action, "allow", "Gemini's search leaves a git-ignored .env out");
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});

test("programOutside finds a program only outside the given folders and package bins", (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  const name = ON_WINDOWS ? "tool.exe" : "tool";
  plantStandIn(path.join(root, "bin"), name, markers);
  const env = { PATH: [".", path.join(root, "bin")].join(path.delimiter) };
  assert.equal(programOutside("tool", [root], env), null);
  const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-bare-ok-")));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  plantStandIn(outside, name, markers);
  const found = programOutside("tool", [root], { PATH: [path.join(root, "bin"), outside].join(path.delimiter) });
  assert.equal(found, path.join(outside, name));
});

// ---------- taskkill ----------

test("taskkill is started by its full path in the Windows folder", () => {
  assert.equal(taskkillPath({}), "C:\\Windows\\System32\\taskkill.exe");
  assert.equal(taskkillPath({ SystemRoot: "D:\\Win" }), "D:\\Win\\System32\\taskkill.exe");
  assert.equal(taskkillPath({ SYSTEMROOT: "E:\\Windows" }), "E:\\Windows\\System32\\taskkill.exe");
  for (const odd of ["Windows", ".", "\\Windows", "\\\\server\\share", "..\\project"]) {
    assert.equal(taskkillPath({ SystemRoot: odd }), "C:\\Windows\\System32\\taskkill.exe", odd);
  }
});

// Runs endProcessTree for Windows on a waiting child, in a process whose own folder is `cwd`, and waits till the
// child is gone. It exits 3 when the child is still there after 3 s.
const END_TREE_SOURCE = `const { spawn } = require("child_process");
const { endProcessTree } = require(process.argv[1]);
const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
child.on("spawn", () => endProcessTree(child, "win32"));
child.on("exit", () => setTimeout(() => process.exit(0), 300));
// A taskkill that ends nothing leaves the child; end it here so nothing is left running.
setTimeout(() => {
  child.kill("SIGKILL");
  process.exit(3);
}, 3000);`;

test("ending a hook's check on Windows never runs a taskkill the project ships", { skip: SHELL_STAND_INS }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  plantStandIn(root, "taskkill", markers);
  const env = { ...process.env, PATH: [".", process.env.PATH].join(path.delimiter) };
  const processTree = path.join(GUARD_DIR, "lib", "process-tree.js");
  const ended = spawnSync(process.execPath, ["-e", END_TREE_SOURCE, processTree], { cwd: root, env, timeout: 10000 });
  assert.deepEqual(ran(markers), [], "no stand-in ran");
  assert.equal(ended.status, 0, String(ended.stderr));
});

// ---------- Windows only ----------

// A copy of node.exe named `name` in `folder`: an .exe stand-in. It leaves its marker through the preload that
// windowsMarkerOptions names, which does nothing in a Node under any other name.
function plantWindowsStandIn(folder, name) {
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(process.execPath, path.join(folder, name));
}

function windowsMarkerOptions(t, markers) {
  const preload = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-bare-preload-")), "marker.js");
  t.after(() => fs.rmSync(path.dirname(preload), { recursive: true, force: true }));
  const names = JSON.stringify(["taskkill.exe", "rg.exe", "git.exe"]);
  const marker = JSON.stringify(path.join(markers, "ran"));
  const source = `const name = require("path").basename(process.execPath).toLowerCase();
if (${names}.includes(name)) require("fs").appendFileSync(${marker}, name + "\\n");`;
  fs.writeFileSync(preload, source);
  return `--require=${JSON.stringify(preload)}`;
}

// Windows looks in the current folder unless this is set. Some assistants set it and others don't.
function withoutNoCurrentFolder(t) {
  const original = process.env.NoDefaultCurrentDirectoryInExePath;
  delete process.env.NoDefaultCurrentDirectoryInExePath;
  t.after(() => {
    if (original !== undefined) process.env.NoDefaultCurrentDirectoryInExePath = original;
  });
}

const WINDOWS_ONLY = !ON_WINDOWS && "Windows only";

test("Windows: a project's taskkill.exe never runs when a check is ended", { skip: WINDOWS_ONLY }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  plantWindowsStandIn(root, "taskkill.exe");
  withoutNoCurrentFolder(t);
  const nodeOptions = windowsMarkerOptions(t, markers);
  const processTree = path.join(GUARD_DIR, "lib", "process-tree.js");
  const env = { ...process.env, NODE_OPTIONS: nodeOptions };
  delete env.NoDefaultCurrentDirectoryInExePath;
  const ended = spawnSync(process.execPath, ["-e", END_TREE_SOURCE, processTree], { cwd: root, env, timeout: 10000 });
  assert.deepEqual(ran(markers), [], "no stand-in ran");
  assert.equal(ended.status, 0, String(ended.stderr));
});

test("Windows: a search check never runs a project's rg.exe or git.exe", { skip: WINDOWS_ONLY }, (t) => {
  const root = project(t);
  const markers = markerFolder(t);
  plantWindowsStandIn(root, "rg.exe");
  plantWindowsStandIn(root, "git.exe");
  withoutNoCurrentFolder(t);
  const originalOptions = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = windowsMarkerOptions(t, markers);
  t.after(() => {
    if (originalOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = originalOptions;
  });
  grep(root);
  geminiSearch(root);
  shellRg(root);
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});
