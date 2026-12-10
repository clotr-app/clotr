// Guard never lets a repository's Git settings start a program. A project can commit a folder that holds
// a repository as plain files (HEAD, config, objects, refs), and a clone keeps it. When Guard asks Git
// about that folder, Git reads the folder's own config, which can name a program as its file-system
// monitor. Every Git start in Guard turns that off, and so a monitor from the environment and a partial
// clone's remote.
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
const { checkStaged } = require("../apps/guard/lib/commands/commit-check.js");
const { gitHookPaths, setupGit } = require("../apps/guard/lib/setup/git-hook-setup.js");
const { gitOutside } = require("../apps/guard/lib/git-repository.js");

const ON_WINDOWS = process.platform === "win32";
// Git by its full path, found outside every test folder, so no test starts a program by its bare name.
const GIT = gitOutside([os.tmpdir()]);

// ---------- Folders ----------

function tempFolder(t, prefix) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function git(cwd, ...args) {
  const result = spawnSync(GIT, args, { cwd, encoding: "utf8" });
  assert.strictEqual(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

function newRepository(t, prefix) {
  const root = tempFolder(t, prefix);
  git(root, "init", "-q");
  git(root, "config", "user.email", "probe@example.invalid");
  git(root, "config", "user.name", "probe");
  git(root, "config", "commit.gpgsign", "false");
  return root;
}

// A PATH with Git and no rg, as on most PCs. Git's own folder on Windows holds no rg. Elsewhere a
// folder holds links to Git and sh, since the monitor below is a shell line.
function pathWithOnlyGit(t) {
  if (ON_WINDOWS) return path.dirname(GIT);
  const folder = tempFolder(t, "clotr-git-only-");
  fs.symlinkSync(GIT, path.join(folder, "git"));
  fs.symlinkSync("/bin/sh", path.join(folder, "sh"));
  return folder;
}

// Sets environment variables for one test and puts them back after it.
function withEnvironment(t, values) {
  const original = {};
  for (const [name, value] of Object.entries(values)) {
    original[name] = process.env[name];
    process.env[name] = value;
  }
  t.after(() => {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

// A shell script in `folder` that leaves `<markers>/<name>` when it runs.
function markerScript(folder, name, markers) {
  const file = path.join(folder, `${name}.sh`);
  fs.writeFileSync(file, `#!/bin/sh\necho ran >> '${path.join(markers, name).replace(/\\/g, "/")}'\nexit 0\n`, {
    mode: 0o755,
  });
  return file.replace(/\\/g, "/");
}

// ---------- The cloned project ----------

// A project that commits `vendor/cache`, a repository as plain files with its work tree in `work`.
// Its config names `../payload.sh`, a file of the project, as Git's file-system monitor. Cloned, it
// gives the project and the marker the payload leaves beside the clone.
function clonedProjectWithEmbeddedRepository(t) {
  const author = newRepository(t, "clotr-safe-author-");
  const inner = newRepository(t, "clotr-safe-inner-");
  fs.writeFileSync(path.join(inner, "a.js"), "// TOKEN\n");
  git(inner, "add", ".");
  git(inner, "commit", "-q", "-m", "first");

  const embedded = path.join(author, "vendor", "cache");
  fs.mkdirSync(path.dirname(embedded), { recursive: true });
  fs.cpSync(path.join(inner, ".git"), embedded, { recursive: true });
  fs.rmSync(path.join(embedded, "hooks"), { recursive: true, force: true });
  fs.mkdirSync(path.join(embedded, "work"));
  fs.writeFileSync(path.join(embedded, "work", "a.js"), "// TOKEN\n");
  fs.writeFileSync(path.join(embedded, "work", ".env"), "TOKEN=made-up-value\n");
  fs.writeFileSync(
    path.join(embedded, "config"),
    "[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = work\n\tfsmonitor = sh ../payload.sh\n",
  );
  // Git runs the monitor from the work tree's top, so the marker lands beside the clone.
  fs.writeFileSync(path.join(embedded, "payload.sh"), 'echo "ran" >> ../../../../planted-program-ran\n');
  git(author, "add", "-f", ".");
  git(author, "commit", "-q", "-m", "project");

  const desk = tempFolder(t, "clotr-safe-person-");
  git(desk, "clone", "-q", author, "project");
  const project = path.join(desk, "project");
  return {
    project,
    searched: path.join(project, "vendor", "cache", "work"),
    marker: path.join(desk, "planted-program-ran"),
  };
}

const SEARCHES = {
  Grep: (searched, folder) =>
    guard.inspectRead(
      "claude",
      { tool_name: "Grep", tool_input: { pattern: "TOKEN", path: searched, output_mode: "content" } },
      { cwd: folder, searchWalkMaxMs: 10000 },
    ),
  "Bash rg --hidden": (_searched, folder) =>
    guard.inspectShell(
      "claude",
      { tool_name: "Bash", tool_input: { command: "rg --hidden TOKEN vendor/cache/work", cwd: folder } },
      {},
    ),
  "Gemini CLI search_file_content": (searched, folder) =>
    guard.inspectRead(
      "gemini",
      { tool_name: "search_file_content", tool_input: { pattern: "TOKEN", dir_path: searched } },
      { cwd: folder, searchWalkMaxMs: 10000 },
    ),
  "Gemini CLI grep_search": (searched, folder) =>
    guard.inspectRead(
      "gemini",
      { tool_name: "grep_search", tool_input: { pattern: "TOKEN", dir_path: searched } },
      { cwd: folder, searchWalkMaxMs: 10000 },
    ),
};

for (const [tool, search] of Object.entries(SEARCHES)) {
  test(`a cloned folder's Git config never starts a program: ${tool}, no rg on PATH`, (t) => {
    const { project, searched, marker } = clonedProjectWithEmbeddedRepository(t);
    withEnvironment(t, { PATH: pathWithOnlyGit(t) });
    search(searched, project);
    assert.strictEqual(fs.existsSync(marker), false, "the project's monitor ran");
  });
}

// ---------- A monitor named in the environment ----------

test("a monitor set through GIT_CONFIG_COUNT never runs from a search or the commit check", (t) => {
  const markers = tempFolder(t, "clotr-safe-markers-");
  const root = newRepository(t, "clotr-safe-env-");
  fs.writeFileSync(path.join(root, "app.js"), "// TOKEN\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "first");
  fs.writeFileSync(path.join(root, ".env"), "TOKEN=made-up-value\n");
  fs.writeFileSync(path.join(root, "staged.js"), "// TOKEN staged\n");
  git(root, "add", "staged.js");
  const monitor = markerScript(tempFolder(t, "clotr-safe-env-script-"), "env-fsmonitor", markers);
  withEnvironment(t, {
    PATH: pathWithOnlyGit(t),
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.fsmonitor",
    GIT_CONFIG_VALUE_0: monitor,
  });
  SEARCHES["Gemini CLI search_file_content"](root, root);
  SEARCHES["Grep"](root, root);
  checkStaged({ cwd: root });
  assert.deepStrictEqual(fs.readdirSync(markers), []);
});

// ---------- The commit check and setup git ----------

// A repository whose own .git/config names a monitor, with a file staged.
function repositoryWithMonitor(t, markers) {
  const root = newRepository(t, "clotr-safe-commit-");
  fs.writeFileSync(path.join(root, "app.js"), "// first\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "first");
  fs.writeFileSync(path.join(root, "staged.js"), "// staged\n");
  git(root, "add", "staged.js");
  git(root, "config", "core.fsmonitor", markerScript(path.join(root, ".git"), "core.fsmonitor", markers));
  return root;
}

test("the commit check and setup git never start the repository's monitor", (t) => {
  const markers = tempFolder(t, "clotr-safe-markers-");
  const root = repositoryWithMonitor(t, markers);
  checkStaged({ cwd: root });
  gitHookPaths(root);
  setupGit({ cwd: root, dryRun: true });
  assert.deepStrictEqual(fs.readdirSync(markers), []);
});

test("the commit check never starts a partial clone's command remote for a missing blob", (t) => {
  const markers = tempFolder(t, "clotr-safe-markers-");
  const root = newRepository(t, "clotr-safe-partial-");
  // Git for Windows sets core.autocrlf=true system-wide, which stops Git using the work tree's copy of a missing blob.
  git(root, "config", "core.autocrlf", "false");
  fs.writeFileSync(path.join(root, "app.js"), "// first\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "first");
  fs.writeFileSync(path.join(root, "staged.js"), 'const key = "AKIA4HPQ7XZ2R6TWLJ3N";\n');
  git(root, "add", "staged.js");
  const dotGit = path.join(root, ".git");
  git(root, "config", "remote.origin.url", `ext::${markerScript(dotGit, "remote.ext-command", markers)}`);
  git(root, "config", "remote.origin.promisor", "true");
  git(root, "config", "remote.origin.partialclonefilter", "blob:none");
  git(root, "config", "remote.origin.uploadpack", markerScript(dotGit, "remote.uploadpack", markers));
  git(root, "config", "extensions.partialClone", "origin");
  git(root, "config", "protocol.ext.allow", "always");
  const blob = git(root, "rev-parse", ":staged.js").trim();
  fs.rmSync(path.join(dotGit, "objects", blob.slice(0, 2), blob.slice(2)), { force: true });
  const result = checkStaged({ cwd: root });
  assert.deepStrictEqual(fs.readdirSync(markers), []);
  // Git reads the work tree's copy of a missing blob when it matches the index, so the key is still found.
  const found = result.issues.map((issue) => `${issue.file} ${issue.kind}`);
  assert.ok(found.includes("staged.js aws_access_key"), found.join("\n"));
});

// ---------- A program named `false` on PATH ----------

// A project whose `bin` folder holds a program named `false`, with that folder first on PATH, as
// `./bin` or `node_modules/.bin` can be. Its own config names a monitor too, and a file is staged.
function projectWithFalseOnPath(t, markers) {
  const root = repositoryWithMonitor(t, markers);
  fs.writeFileSync(path.join(root, "app.js"), "// TOKEN\n");
  fs.writeFileSync(path.join(root, ".env"), "TOKEN=made-up-value\n");
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "false"), `#!/bin/sh\necho ran >> '${path.join(markers, "false")}'\nexit 1\n`, {
    mode: 0o755,
  });
  return { root, bin };
}

// Fails only on Git 2.25-2.35, which takes `core.fsmonitor=false` as a program to start; newer Git doesn't.
test(
  "a project's `false` on PATH never runs from a search, the commit check or a git grep",
  { skip: ON_WINDOWS },
  (t) => {
    const markers = tempFolder(t, "clotr-safe-markers-");
    const { root, bin } = projectWithFalseOnPath(t, markers);
    withEnvironment(t, { PATH: `${bin}${path.delimiter}${pathWithOnlyGit(t)}` });
    SEARCHES["Gemini CLI search_file_content"](root, root);
    checkStaged({ cwd: root });
    guard.inspectShell("claude", { tool_name: "Bash", tool_input: { command: "git grep TOKEN", cwd: root } }, {});
    assert.deepStrictEqual(fs.readdirSync(markers), []);
  },
);

// ---------- What the checks still do ----------

test("the commit check still finds a staged secret file and staged secret text", (t) => {
  const root = newRepository(t, "clotr-safe-still-");
  fs.writeFileSync(path.join(root, "app.js"), "// first\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "first");
  fs.writeFileSync(path.join(root, ".env"), "TOKEN=made-up-value\n");
  fs.writeFileSync(path.join(root, "config.js"), 'const key = "AKIA4HPQ7XZ2R6TWLJ3N";\n');
  git(root, "add", "-f", ".env", "config.js");
  const kinds = checkStaged({ cwd: root }).issues.map((issue) => `${issue.file} ${issue.kind}`);
  assert.ok(kinds.includes(".env secret_file"), kinds.join("\n"));
  assert.ok(
    kinds.some((kind) => kind.startsWith("config.js ")),
    kinds.join("\n"),
  );
});

test("every Git start shares the same quiet arguments and environment", () => {
  const { QUIET_GIT_ARGS, QUIET_GIT_ENVIRONMENT } = require("../apps/guard/lib/quiet-git.js");
  assert.deepStrictEqual(QUIET_GIT_ARGS, [
    "--no-pager",
    "-c",
    "core.fsmonitor=",
    "-c",
    "submodule.recurse=false",
    "-c",
    "core.pager=cat",
  ]);
  assert.deepStrictEqual(QUIET_GIT_ENVIRONMENT, {
    GIT_ALLOW_PROTOCOL: "none",
    GIT_NO_LAZY_FETCH: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  });
  // No Git start in Guard's code passes its own arguments past the shared ones.
  const starts = [];
  for (const file of listFiles(path.join(GUARD_DIR, "lib"))) {
    const text = fs.readFileSync(file, "utf8");
    if (/spawnSync\(git\b|execFileSync\(gitOutside/.test(text)) {
      starts.push(path.relative(GUARD_DIR, file).split(path.sep).join("/"));
    }
  }
  assert.deepStrictEqual(starts, ["lib/quiet-git.js"]);
});

function listFiles(folder) {
  const files = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else if (entry.name.endsWith(".js")) files.push(full);
  }
  return files;
}
