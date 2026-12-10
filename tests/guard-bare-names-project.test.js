// Which folders count as the project when Guard looks for Git or rg. The project is what's searched (or what Git
// runs in) and its Git top level. The home folder counts only as itself, so the person's own tools under it
// (~/.cargo/bin, scoop shims, WinGet Links, a per-user Git) are still used.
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
const { gitRoot } = require("../apps/guard/lib/git-repository.js");
const { runReadOnlyGit } = require("../apps/guard/lib/shell-checks/read-only-git.js");
const { checkStaged } = require("../apps/guard/lib/commands/commit-check.js");
const { gitHookPaths } = require("../apps/guard/lib/setup/git-hook-setup.js");

const ON_WINDOWS = process.platform === "win32";
const SHELL_STAND_INS = ON_WINDOWS && "the stand-ins are shell scripts";

function onPath(name) {
  const found = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" });
  return found.status === 0 ? found.stdout.trim() : "";
}

const REAL_RG = ON_WINDOWS ? "" : onPath("rg");
const REAL_GIT = ON_WINDOWS ? "" : onPath("git");
const NEEDS_BOTH = SHELL_STAND_INS || ((!REAL_RG || !REAL_GIT) && "needs rg and git installed");

// ---------- Folders and stand-ins ----------

function tempFolder(t, prefix) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// A Git project with a made-up .env and a subfolder `sub` that has one too.
function project(t, root = tempFolder(t, "clotr-project-")) {
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  assert.strictEqual(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
  fs.writeFileSync(path.join(root, ".env"), "TOKEN=made-up-value\n");
  fs.writeFileSync(path.join(root, "app.js"), "// TOKEN\n");
  fs.writeFileSync(path.join(root, "sub", ".env"), "TOKEN=made-up-value\n");
  fs.writeFileSync(path.join(root, "sub", "a.js"), "// TOKEN\n");
  return root;
}

// A shell script named `name` in `folder` that leaves a marker file in `markers` when it runs.
function plantStandIn(folder, name, markers) {
  fs.mkdirSync(folder, { recursive: true });
  const marker = path.join(markers, `${name}-ran`);
  fs.writeFileSync(path.join(folder, name), `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`, { mode: 0o755 });
}

function plantBoth(folder, markers) {
  for (const name of ["rg", "git"]) plantStandIn(folder, name, markers);
}

function ran(markers) {
  return fs.readdirSync(markers);
}

// Sets PATH, the hook's own folder and HOME for one test, and puts them back after it.
function withPlace(t, { first = [], only, hookFolder, home } = {}) {
  const original = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  const originalFolder = process.cwd();
  process.env.PATH = only ? only.join(path.delimiter) : [...first, original.PATH].join(path.delimiter);
  if (home) {
    process.env.HOME = home;
    process.env.USERPROFILE = home;
  }
  if (hookFolder) process.chdir(hookFolder);
  t.after(() => {
    process.chdir(originalFolder);
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

const grep = (searched, toolFolder) =>
  guard.inspectRead(
    "claude",
    { tool_name: "Grep", tool_input: { pattern: "TOKEN", path: searched, output_mode: "content" } },
    { cwd: toolFolder, searchWalkMaxMs: 10000 },
  );

const geminiSearch = (searched, toolFolder) =>
  guard.inspectRead(
    "gemini",
    { tool_name: "search_file_content", tool_input: { pattern: "TOKEN", dir_path: searched } },
    { cwd: toolFolder, searchWalkMaxMs: 10000 },
  );

const shellRg = (toolFolder, command = "rg --hidden TOKEN") =>
  guard.inspectShell("claude", { tool_name: "Bash", tool_input: { command, cwd: toolFolder } }, {});

// ---------- The project is what's searched, with its Git top level ----------

test(
  "a search in a subfolder never runs an rg or git from a bin folder at the project's top",
  {
    skip: SHELL_STAND_INS,
  },
  (t) => {
    const root = project(t);
    const markers = tempFolder(t, "clotr-markers-");
    const sub = path.join(root, "sub");
    plantBoth(path.join(root, "bin"), markers);
    withPlace(t, { first: [path.join(root, "bin")], hookFolder: sub });
    grep(sub, sub);
    geminiSearch(sub, sub);
    shellRg(sub);
    assert.deepEqual(ran(markers), [], "no stand-in ran");
  },
);

test(
  "a search with the hook elsewhere never runs an rg or git from a project's .venv/bin",
  {
    skip: SHELL_STAND_INS,
  },
  (t) => {
    const root = project(t);
    const markers = tempFolder(t, "clotr-markers-");
    const elsewhere = tempFolder(t, "clotr-hook-");
    const sub = path.join(root, "sub");
    plantBoth(path.join(root, ".venv", "bin"), markers);
    withPlace(t, { first: [path.join(root, ".venv", "bin")], hookFolder: elsewhere });
    grep(sub, sub);
    geminiSearch(sub, sub);
    shellRg(sub);
    assert.deepEqual(ran(markers), [], "no stand-in ran");
  },
);

// ---------- Every place Guard starts Git ----------

test("finding the Git top level never runs a git from the hook's own folder", { skip: SHELL_STAND_INS }, (t) => {
  const root = project(t);
  const markers = tempFolder(t, "clotr-markers-");
  const hookFolder = tempFolder(t, "clotr-hook-");
  plantBoth(hookFolder, markers);
  withPlace(t, { first: [hookFolder], hookFolder });
  shellRg(root);
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});

test(
  "runGit, read-only Git, the commit check and hook setup never run a git from the project's top",
  {
    skip: SHELL_STAND_INS,
  },
  (t) => {
    const root = project(t);
    const markers = tempFolder(t, "clotr-markers-");
    const sub = path.join(root, "sub");
    plantStandIn(path.join(root, "bin"), "git", markers);
    withPlace(t, { first: [path.join(root, "bin")], hookFolder: sub });
    const calls = {
      runGit: () => gitRoot(sub),
      readOnlyGit: () => runReadOnlyGit(["status", "--porcelain"], sub, 5000),
      commitCheck: () => checkStaged({ cwd: sub }),
      hookSetup: () => gitHookPaths(sub),
    };
    for (const [name, call] of Object.entries(calls)) {
      try {
        call();
      } catch {
        // Only whether the stand-in ran matters here.
      }
      assert.deepEqual(ran(markers), [], `${name}: no stand-in ran`);
    }
    assert.equal(gitRoot(sub), root, "the real Git still answers");
  },
);

// ---------- The home folder ----------

// A home folder with the person's rg and Git in ~/.cargo/bin, and a project ~/code/app whose .env is git-ignored.
function homeWithTools(t) {
  const home = tempFolder(t, "clotr-home-");
  const bin = path.join(home, ".cargo", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync(REAL_RG, path.join(bin, "rg"));
  fs.symlinkSync(REAL_GIT, path.join(bin, "git"));
  const app = project(t, path.join(home, "code", "app"));
  fs.writeFileSync(path.join(app, ".gitignore"), ".env\nsub/.env\n");
  return { home, bin, app };
}

test("started in the home folder, rg and Git installed under it still answer a Grep", { skip: NEEDS_BOTH }, (t) => {
  const { home, bin, app } = homeWithTools(t);
  withPlace(t, { only: [bin, path.dirname(process.execPath)], hookFolder: home, home });
  assert.equal(grep(app, home).action, "allow", "Grep over a git-ignored .env, as with rg on PATH");
  assert.equal(geminiSearch(app, home).action, "allow", "Gemini's search over a git-ignored .env");
});

test(
  "started in the home folder, a project's .venv/bin and a git lying in home are still passed over",
  {
    skip: NEEDS_BOTH,
  },
  (t) => {
    const { home, bin, app } = homeWithTools(t);
    const markers = tempFolder(t, "clotr-markers-");
    plantBoth(path.join(app, ".venv", "bin"), markers);
    plantBoth(home, markers);
    withPlace(t, { only: [path.join(app, ".venv", "bin"), home, ".", "", bin], hookFolder: home, home });
    grep(app, home);
    geminiSearch(app, home);
    shellRg(app);
    gitRoot(app);
    assert.deepEqual(ran(markers), [], "no stand-in ran");
  },
);

test("a search of the home folder itself still passes over a git lying in it", { skip: NEEDS_BOTH }, (t) => {
  const { home, bin } = homeWithTools(t);
  const markers = tempFolder(t, "clotr-markers-");
  plantBoth(home, markers);
  withPlace(t, { only: [home, bin], hookFolder: home, home });
  grep(home, home);
  shellRg(home);
  assert.deepEqual(ran(markers), [], "no stand-in ran");
});
