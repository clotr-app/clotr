// Guard's Git check: the pre-commit hook after a Node move or upgrade, staged files that aren't text, and the
// options `setup git` takes. Every key and number here is made up.
"use strict";
/* global require, process, __dirname */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

// Guard loads the engine from its own bundle, which npm's prepack builds; build it here when it's missing.
const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.equal(built.status, 0, built.stderr);
}

const CLI = path.join(__dirname, "../apps/guard/bin/clotr-guard.js");
const { setupGit, gitHookBody } = require("../apps/guard/lib/setup/git-hook-setup.js");
const { checkStaged } = require("../apps/guard/lib/commands/commit-check.js");
const { managedHooks } = require("../apps/guard/lib/setup/installed-hooks.js");
const { shellQuote } = require("../apps/guard/lib/setup/hook-command-writer.js");

const KEY = "AKIA4HPQ7XZ2R6TWLJ3N";
const SSN = "123-45-6789";
const POSIX = process.platform === "win32" ? "needs /bin/sh" : false;

// ---------- Throwaway repositories ----------

// Git's own variables are dropped, so a test run from inside a hook still makes its own repository.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

function git(cwd, args, env = ENV) {
  return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
}

function tempRoot() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-commit-checks-")));
}

// A repository with one commit, inside `root`.
function newRepo(root) {
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo);
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.name", "Guard Test"]);
  git(repo, ["config", "user.email", "guard-test@example.invalid"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  fs.writeFileSync(path.join(repo, "README.md"), "# demo\n");
  git(repo, ["add", "README.md"]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "first"]);
  return repo;
}

function stage(repo, name, bytes) {
  fs.writeFileSync(path.join(repo, name), bytes);
  git(repo, ["add", "--", name]);
}

// `git commit` as a person runs it, so the hook runs.
function commit(repo, env = ENV) {
  return spawnSync("git", ["commit", "-q", "-m", "change"], { cwd: repo, env, encoding: "utf8" });
}

// Guard run by the node at `node`.
function guard(node, args, cwd, env = ENV) {
  return spawnSync(node, [CLI, ...args], { cwd, env, encoding: "utf8" });
}

// A node at a versioned folder, the way nvm, Homebrew and installers lay one out. A hard link, so the running
// node reports this path as its own.
function nodeAt(root, relative) {
  const node = path.join(root, relative);
  fs.mkdirSync(path.dirname(node), { recursive: true });
  try {
    fs.linkSync(process.execPath, node);
  } catch {
    fs.copyFileSync(process.execPath, node);
    fs.chmodSync(node, 0o755);
  }
  return node;
}

// A folder of a fake node and clotr-guard that let any commit through, to put first on PATH: a hook that
// looked either up there would print the marker.
function fakeToolsFolder(root) {
  const folder = path.join(root, "fake-tools");
  fs.mkdirSync(folder);
  for (const name of ["node", "clotr-guard"]) {
    fs.writeFileSync(path.join(folder, name), "#!/bin/sh\necho FAKE-TOOL-RAN >&2\nexit 0\n", { mode: 0o755 });
  }
  return { ...ENV, PATH: `${folder}${path.delimiter}${ENV.PATH}` };
}

function hookText(repo) {
  return fs.readFileSync(path.join(repo, ".git", "hooks", "pre-commit"), "utf8");
}

// The hook Guard 0.1.4 wrote, byte for byte, so a newer Guard still knows it as its own.
function hookFrom014(backup, node, cli) {
  const missing = "Clotr Guard wasn't found, so this commit wasn't checked. Set up Clotr's Git check again to fix it.";
  const noNode = "Clotr Guard couldn't run because node isn't on PATH, so this commit wasn't checked.";
  return `#!/bin/sh\nif [ -f ${shellQuote(cli)} ]; then\n  ${shellQuote(node)} ${shellQuote(cli)} commit-check\n  status=$?\n  if [ "$status" -eq 127 ]; then\n    echo ${shellQuote(noNode)} >&2\n  elif [ "$status" -ne 0 ]; then\n    exit "$status"\n  fi\nelse\n  echo ${shellQuote(missing)} >&2\nfi\nif [ -x ${shellQuote(backup)} ]; then exec ${shellQuote(backup)} "$@"; fi\nexit 0\n`;
}

// ---------- The hook after a Node move ----------

test("after a Node upgrade the hook says it wasn't checked, and setup again repairs it", { skip: POSIX }, () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const oldNode = nodeAt(root, "nvm/versions/node/v20.11.1/bin/node");
    const newNode = nodeAt(root, "nvm/versions/node/v22.12.0/bin/node");
    assert.equal(guard(oldNode, ["setup", "git"], repo).status, 0);
    assert.ok(hookText(repo).includes(shellQuote(oldNode)));
    fs.rmSync(path.join(root, "nvm/versions/node/v20.11.1"), { recursive: true });
    stage(repo, "config.js", `const key = "${KEY}";\n`);

    const fakeTools = fakeToolsFolder(root);
    const moved = commit(repo, fakeTools);
    assert.equal(moved.status, 0, "the hook lets the commit through with a line when its node is gone");
    assert.match(moved.stderr, /wasn't checked/);
    assert.doesNotMatch(moved.stderr, /isn't on PATH/);
    assert.doesNotMatch(moved.stderr, /FAKE-TOOL-RAN/);
    git(repo, ["reset", "-q", "--soft", "HEAD~1"]);

    const again = guard(newNode, ["setup", "git"], repo);
    assert.equal(again.status, 0, again.stderr);
    assert.doesNotMatch(again.stdout, /no change/);
    assert.ok(hookText(repo).includes(shellQuote(newNode)));
    assert.ok(!hookText(repo).includes(shellQuote(oldNode)));
    const stopped = commit(repo, fakeTools);
    assert.equal(stopped.status, 1, stopped.stderr);
    assert.match(stopped.stderr, /aws_access_key/);
    assert.doesNotMatch(stopped.stderr, /FAKE-TOOL-RAN/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("remove git after a Node upgrade takes the hook out and puts the person's own back", { skip: POSIX }, () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const ownHook = "#!/bin/sh\necho own hook\nexit 0\n";
    fs.writeFileSync(path.join(repo, ".git", "hooks", "pre-commit"), ownHook, { mode: 0o755 });
    const oldNode = nodeAt(root, "Cellar/node/20.11.1/bin/node");
    const newNode = nodeAt(root, "Cellar/node/22.12.0/bin/node");
    assert.equal(guard(oldNode, ["setup", "git"], repo).status, 0);
    fs.rmSync(path.join(root, "Cellar/node/20.11.1"), { recursive: true });
    const removed = guard(newNode, ["remove", "git"], repo);
    assert.equal(removed.status, 0, removed.stderr);
    assert.doesNotMatch(removed.stdout, /didn't write/);
    assert.equal(hookText(repo), ownHook);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a hook another node wrote is still Clotr's while both nodes are installed", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    const backup = `${hook}.clotr-guard.bak`;
    const otherNode = path.join(root, "other", "bin", "node");
    fs.writeFileSync(hook, gitHookBody(backup, undefined, { node: otherNode }), { mode: 0o755 });
    const result = setupGit({ cwd: repo });
    assert.equal(result.changed, true);
    assert.equal(fs.readFileSync(hook, "utf8"), gitHookBody(backup));
    fs.writeFileSync(hook, gitHookBody(backup, undefined, { node: otherNode }), { mode: 0o755 });
    assert.equal(setupGit({ cwd: repo, remove: true }).changed, true);
    assert.equal(fs.existsSync(hook), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a hook Guard 0.1.4 wrote is rewritten by setup and taken out by remove, whatever node it names", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    const backup = `${hook}.clotr-guard.bak`;
    const cli = path.resolve(CLI);
    for (const node of [process.execPath, path.join(root, "gone", "v18.20.4", "bin", "node")]) {
      fs.writeFileSync(hook, hookFrom014(backup, node, cli), { mode: 0o755 });
      assert.equal(setupGit({ cwd: repo }).changed, true);
      assert.equal(fs.readFileSync(hook, "utf8"), gitHookBody(backup));
      fs.writeFileSync(hook, hookFrom014(backup, node, cli), { mode: 0o755 });
      assert.equal(setupGit({ cwd: repo, remove: true }).changed, true);
      assert.equal(fs.existsSync(hook), false);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a Clotr hook the person edited is still left as it is", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    const edited = gitHookBody(`${hook}.clotr-guard.bak`).replace("exit 0\n", "echo mine\nexit 0\n");
    fs.writeFileSync(hook, edited, { mode: 0o755 });
    assert.equal(setupGit({ cwd: repo }).changed, false);
    assert.equal(setupGit({ cwd: repo, remove: true }).kept, true);
    assert.equal(fs.readFileSync(hook, "utf8"), edited);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the hook names node and Guard by full paths, never by a name looked up on PATH", () => {
  const body = gitHookBody("/repo/.git/hooks/pre-commit.clotr-guard.bak", undefined, { includePersonalDetails: true });
  const command = body.split("\n").find((line) => line.includes(" commit-check"));
  const words = command.trim().match(/'(?:[^']|'\\'')*'|\S+/g);
  assert.equal(words[0], shellQuote(path.resolve(process.execPath)));
  assert.equal(words[1], shellQuote(path.resolve(CLI)));
  assert.deepEqual(words.slice(2), ["commit-check", "--personal-details"]);
  assert.doesNotMatch(body, /isn't on PATH/);
});

// ---------- Staged files that aren't text ----------

function stagedIssues(repo) {
  return checkStaged({ cwd: repo }).issues.map((issue) => issue.kind);
}

test("a staged file that isn't text is read, and a key in it stops the commit as check reports it", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const bytes = Buffer.concat([Buffer.alloc(64), Buffer.from(`key=${KEY}\n`)]);
    stage(repo, "blob.bin", bytes);
    assert.deepEqual(stagedIssues(repo), ["aws_access_key"]);
    const byHand = spawnSync(process.execPath, [CLI, "commit-check"], { cwd: repo, env: ENV, encoding: "utf8" });
    assert.equal(byHand.status, 1, byHand.stderr);
    const checked = spawnSync(process.execPath, [CLI, "check", "blob.bin"], { cwd: repo, env: ENV, encoding: "utf8" });
    assert.equal(checked.status, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Bytes 0x80 to 0xff and NULs, which hold no printable run, from a fixed seed.
function noise(length, seed) {
  let state = seed;
  const bytes = Buffer.alloc(length);
  for (let index = 0; index < length; index += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const value = (state >>> 0) & 0xff;
    bytes[index] = value < 32 ? 0 : 0x80 | value;
  }
  return bytes;
}

test("a key among bytes no reading takes as text, or past the first megabyte, stops the commit", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    stage(repo, "noise.bin", Buffer.concat([noise(4096, 3), Buffer.from(KEY), noise(4096, 5)]));
    stage(repo, "big.bin", Buffer.concat([noise(3 * 1024 * 1024, 7), Buffer.from(KEY)]));
    assert.deepEqual(stagedIssues(repo), ["aws_access_key", "aws_access_key"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("everyday files that aren't text still commit, under a personal-details check too", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const png = Buffer.concat([
      Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
      Buffer.from("tEXtComment\0made with a drawing app"),
      noise(512, 9),
    ]);
    stage(repo, "logo.png", png);
    stage(
      repo,
      "strings.bin",
      Buffer.concat([Buffer.alloc(16), Buffer.from("getUserName\0AKIA\0v1.2.3"), noise(512, 11)]),
    );
    stage(repo, "clip.bin", noise(2 * 1024 * 1024, 13));
    stage(repo, "utf16.txt", Buffer.concat([Buffer.from("fffe", "hex"), Buffer.from("PORT=3000\r\n", "utf16le")]));
    assert.deepEqual(stagedIssues(repo), []);
    assert.deepEqual(checkStaged({ cwd: repo, includePersonalDetails: true }).issues, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("only a key a binary gains is checked; one already in the last commit isn't reported again", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const first = Buffer.concat([noise(1024, 17), Buffer.from(`one=${KEY}\n`), noise(1024, 19)]);
    stage(repo, "asset.bin", first);
    git(repo, ["commit", "-q", "--no-verify", "-m", "asset"]);
    stage(repo, "asset.bin", Buffer.concat([first, noise(512, 23)]));
    assert.deepEqual(stagedIssues(repo), []);
    stage(repo, "asset.bin", Buffer.concat([first, Buffer.from("two=AKIAW7QK2MZR5TBNX3LD\n"), noise(512, 29)]));
    assert.deepEqual(stagedIssues(repo), ["aws_access_key"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a UTF-16 key line before bytes that aren't text stops the commit", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const lines = Buffer.from(`PORT=3000\r\nHOST=localhost\r\nkey=${KEY}\r\n`, "utf16le");
    stage(repo, "settings.txt", Buffer.concat([lines, noise(64, 23)]));
    assert.deepEqual(stagedIssues(repo), ["aws_access_key"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- One long printable run ----------

// A tar of a one-line JSON dump: 512 NULs, then about 6.9 MB with no line break, longer than a
// regex match over the whole run can take without running out of stack.
const ROW = '{"id":1,"name":"item"},';
const ROWS = 300000;

function bundleTar(middle = "") {
  const half = ROW.repeat(ROWS / 2);
  return Buffer.concat([Buffer.alloc(512), Buffer.from(half + middle + half)]);
}

test("a binary with one printable run of several megabytes commits, and a key inside it still stops it", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    stage(repo, "bundle.tar", bundleTar());
    const clean = guard(process.execPath, ["commit-check"], repo);
    assert.equal(clean.status, 0, clean.stderr);
    stage(repo, "bundle.tar", bundleTar(`{"aws":"${KEY}"},`));
    const withKey = guard(process.execPath, ["commit-check"], repo);
    assert.equal(withKey.status, 1, withKey.stderr);
    assert.deepEqual(stagedIssues(repo), ["aws_access_key"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A git in front of the real one that fails `cat-file blob :<file>`, the staged copy, and runs the rest.
function gitFailingCatFile(root) {
  const folder = path.join(root, "failing-git");
  fs.mkdirSync(folder);
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const script = `#!/bin/sh\ncase "$*" in\n  *'cat-file blob :'*) echo "fatal: refused" >&2; exit 128;;\nesac\nexec '${realGit}' "$@"\n`;
  fs.writeFileSync(path.join(folder, "git"), script, { mode: 0o755 });
  return { ...ENV, PATH: `${folder}${path.delimiter}${ENV.PATH}` };
}

test("a staged file Git can't hand over stops the commit instead of passing unread", { skip: POSIX }, () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    stage(repo, "logo.bin", Buffer.concat([Buffer.alloc(8), Buffer.from("made with a drawing app")]));
    const run = spawnSync(process.execPath, [CLI, "commit-check"], {
      cwd: repo,
      env: gitFailingCatFile(root),
      encoding: "utf8",
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /staged_file_unreadable/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a binary replaced by a submodule at the same path commits", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    stage(repo, "vendor", Buffer.concat([noise(3000, 31), Buffer.alloc(1)]));
    git(repo, ["commit", "-q", "--no-verify", "-m", "vendor"]);
    const library = newRepo(fs.mkdtempSync(path.join(root, "library-")));
    git(repo, ["rm", "-q", "--cached", "vendor"]);
    fs.rmSync(path.join(repo, "vendor"));
    git(repo, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", library, "vendor"]);
    const run = spawnSync(process.execPath, [CLI, "commit-check"], { cwd: repo, env: ENV, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stderr, /staged_file_unreadable/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- The options setup git takes ----------

test("setup git --personal-details writes a hook that stops a made-up SSN", { skip: POSIX }, () => {
  const root = tempRoot();
  try {
    for (const args of [
      ["setup", "git", "--personal-details"],
      ["setup", "--personal-details", "git"],
    ]) {
      const repo = newRepo(fs.mkdtempSync(path.join(root, "r-")));
      const setup = guard(process.execPath, args, repo);
      assert.equal(setup.status, 0, setup.stderr);
      assert.match(hookText(repo), / commit-check --personal-details\n/);
      stage(repo, "people.txt", `SSN: ${SSN}\n`);
      const run = commit(repo);
      assert.equal(run.status, 1, run.stderr);
      assert.match(run.stderr, /ssn/i);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test(
  "a 0.1.4 hook the person gave --personal-details keeps it after setup git, and an SSN still stops",
  {
    skip: POSIX,
  },
  () => {
    const root = tempRoot();
    try {
      const repo = newRepo(root);
      const hook = path.join(repo, ".git", "hooks", "pre-commit");
      const backup = `${hook}.clotr-guard.bak`;
      // Guard 0.1.4's README told people to add the option to the hook's commit-check line by hand.
      const edited = hookFrom014(backup, process.execPath, path.resolve(CLI)).replace(
        " commit-check\n",
        " commit-check --personal-details\n",
      );
      fs.writeFileSync(hook, edited, { mode: 0o755 });
      const setup = guard(process.execPath, ["setup", "git"], repo);
      assert.equal(setup.status, 0, setup.stderr);
      assert.match(hookText(repo), / commit-check --personal-details\n/);
      stage(repo, "people.txt", `SSN: ${SSN}\n`);
      const run = commit(repo);
      assert.equal(run.status, 1, run.stderr);
      assert.match(run.stderr, /ssn/i);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);

test("setup git again follows the options it's given, and remove takes out either hook", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    const hook = path.join(repo, ".git", "hooks", "pre-commit");
    const backup = `${hook}.clotr-guard.bak`;
    const personal = gitHookBody(backup, undefined, { includePersonalDetails: true });
    assert.equal(setupGit({ cwd: repo }).changed, true);
    assert.equal(setupGit({ cwd: repo, includePersonalDetails: true }).changed, true);
    assert.equal(fs.readFileSync(hook, "utf8"), personal);
    assert.deepEqual(managedHooks("git", { cwd: repo }), [
      { script: path.resolve(CLI), minimum: "medium", includePersonalDetails: true },
    ]);
    assert.equal(setupGit({ cwd: repo, includePersonalDetails: true }).changed, false);
    assert.equal(setupGit({ cwd: repo }).changed, true);
    assert.equal(fs.readFileSync(hook, "utf8"), gitHookBody(backup));
    assert.equal(setupGit({ cwd: repo, includePersonalDetails: true, dryRun: true }).changed, true);
    assert.equal(fs.readFileSync(hook, "utf8"), gitHookBody(backup));
    setupGit({ cwd: repo, includePersonalDetails: true });
    assert.equal(setupGit({ cwd: repo, remove: true }).changed, true);
    assert.equal(fs.existsSync(hook), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("setup git refuses --min-severity with a line, and writes nothing", () => {
  const root = tempRoot();
  try {
    const repo = newRepo(root);
    for (const extra of [[], ["--personal-details"]]) {
      for (const level of ["low", "medium", "high"]) {
        const run = guard(process.execPath, ["setup", "git", ...extra, "--min-severity", level], repo);
        assert.equal(run.status, 1, `${extra} ${level}`);
        assert.match(run.stderr, /--min-severity/);
        assert.equal(fs.existsSync(path.join(repo, ".git", "hooks", "pre-commit")), false);
      }
    }
    assert.equal(guard(process.execPath, ["setup", "git", "--personal-details"], repo).status, 0);
    const removed = guard(process.execPath, ["remove", "git", "--personal-details"], repo);
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(fs.existsSync(path.join(repo, ".git", "hooks", "pre-commit")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
