// Checks that ran past their time limit, or answered with the time-out answer where they could have checked:
// a search whose many filters name a secret file, a long blank run in a PowerShell splat, Node's permission
// model without child processes, an event nested 100,000 deep, a tool event left open on the prompt hook,
// commit-check on a huge staged file, Gemini's search past its Git time, and a Git the shell check started
// that still runs when the check is stopped. Made-up values only.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const GUARD_ENGINE = path.join(__dirname, "..", "apps", "guard", "dist", "clotr-engine.js");
if (!fs.existsSync(GUARD_ENGINE)) {
  const { build } = require("../tools/engine-bundle.js");
  fs.mkdirSync(path.dirname(GUARD_ENGINE), { recursive: true });
  fs.writeFileSync(GUARD_ENGINE, build().text);
}
const SCRIPT = path.join(__dirname, "..", "apps", "guard", "bin", "clotr-guard.js");
const { splatLiteral } = require("../apps/guard/lib/shell-reading/copy-commands.js");
const { lineAt, checkStaged } = require("../apps/guard/lib/commands/commit-check.js");

// ---------- Helpers ----------

function tempFolder(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function project(t) {
  const dir = tempFolder(t, "clotr-time-limits-");
  fs.writeFileSync(path.join(dir, ".env"), "PLACEHOLDER_API_KEY=made-up-value-1234\n");
  fs.writeFileSync(path.join(dir, "README.md"), "# Demo\n");
  fs.writeFileSync(path.join(dir, "notes.txt"), "nothing here\n");
  return dir;
}

function runHook(action, tool, eventText, { cwd, nodeFlags = [], env = process.env } = {}) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [...nodeFlags, SCRIPT, action, tool], {
    cwd,
    env,
    input: eventText,
    encoding: "utf8",
    maxBuffer: 1 << 24,
    timeout: 60000,
  });
  return { ...result, took: Date.now() - started };
}

// Claude's answer: a hook that lets the call through without a decision prints `{}`.
function claudeDecision(result) {
  return JSON.parse(result.stdout).hookSpecificOutput?.permissionDecision || "allow";
}

function shellEvent(cwd, command, toolName = "Bash") {
  return { session_id: "test", hook_event_name: "PreToolUse", cwd, tool_name: toolName, tool_input: { command } };
}

// ---------- Many search filters ----------

function grepEvent(cwd, glob) {
  const toolInput = { output_mode: "content", pattern: "KEY", glob };
  return JSON.stringify({
    session_id: "test",
    hook_event_name: "PreToolUse",
    cwd,
    tool_name: "Grep",
    tool_input: toolInput,
  });
}

function manyFilters(count) {
  return Array.from({ length: count }, (_, index) => `f${index}.txt`);
}

test("a search naming a secret file among more than 100,000 filters is denied", (t) => {
  const cwd = project(t);
  const forms = {
    "last in a list": [...manyFilters(100001), ".env"],
    "first in a list": [".env", ...manyFilters(100001)],
    "under a globstar": [...manyFilters(100001), "**/.env"],
    "in a long brace": `{${"abcdefghij.txt,".repeat(80000)}.env}`,
  };
  for (const [form, glob] of Object.entries(forms)) {
    const result = runHook("read", "claude", grepEvent(cwd, glob), { cwd });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(claudeDecision(result), "deny", form);
    assert.match(result.stdout, /could return the secret file/, form);
  }
});

test("many search filters that name no secret file still get the time-out answer", (t) => {
  const cwd = project(t);
  for (const last of ["README.md", ".env.example", "!.env"]) {
    const result = runHook("read", "claude", grepEvent(cwd, [...manyFilters(100001), last]), { cwd });
    assert.equal(claudeDecision(result), "ask", last);
    assert.match(result.stdout, /out of time/, last);
  }
});

// Many braces in one filter would multiply into more globs than can be read, so that filter is left as it is.
test("many search filters with a filter of many braces answer quickly", (t) => {
  const cwd = project(t);
  const result = runHook("read", "claude", grepEvent(cwd, [...manyFilters(100001), `${"{a,b}".repeat(40)}.env`]), {
    cwd,
  });
  assert.equal(claudeDecision(result), "ask", result.stdout);
  assert.ok(result.took < 2000, `answered in ${result.took} ms`);
});

// Each exclude holds four 16-way braces, 65,536 globs once expanded.
function braceExcludes(count, start) {
  const brace = `{${"abcdefghijklmnop".split("").join(",")}}`;
  return Array.from({ length: count }, (_, index) => `!${start}${brace.repeat(4)}${index}`);
}

test("a search past the filter cap with many brace excludes answers inside the hook's time", (t) => {
  const cwd = project(t);
  for (const secret of [".env", "**/.env"]) {
    const glob = [...manyFilters(100001), secret, ...braceExcludes(70, "x")];
    const result = runHook("read", "claude", grepEvent(cwd, glob), { cwd });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.took < 10000, `${secret} answered in ${result.took} ms`);
    assert.equal(claudeDecision(result), "deny", secret);
  }
});

// Excludes that start like the secret file's name can't be told apart in time, so the search gets the
// time-out answer, as one under the cap does.
test("brace excludes past the filter cap that may leave out the secret file get the time-out answer", (t) => {
  const cwd = project(t);
  const forms = {
    "starting like the name": braceExcludes(70, ".e"),
    "with a slash": braceExcludes(70, "x/y"),
    "with one that leaves it out": ["!.env", ...braceExcludes(70, "x")],
  };
  for (const [form, excludes] of Object.entries(forms)) {
    const glob = [...manyFilters(100001), ".env", ...excludes];
    const result = runHook("read", "claude", grepEvent(cwd, glob), { cwd });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.took < 10000, `${form} answered in ${result.took} ms`);
    assert.equal(claudeDecision(result), "ask", form);
    assert.match(result.stdout, /out of time/, form);
  }
});

// ---------- A long blank run in a splat ----------

test("a PowerShell splat followed by a long blank run is read in one pass", () => {
  const started = Date.now();
  assert.equal(splatLiteral(`$a=@{}; Copy-Item ${" ".repeat(200000)}!`), null);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  assert.deepEqual(splatLiteral("$p = @{Path='notes.txt'}; Copy-Item @p -Destination b"), {
    name: "p",
    keys: ["path"],
  });
  assert.deepEqual(splatLiteral("$a=@{}; Copy-Item  x"), { name: "a", keys: [] });
  assert.deepEqual(splatLiteral("$a=@{}\nCopy-Item \t x y"), { name: "a", keys: [] });
  assert.equal(splatLiteral("$a=@{}; Copy-Itemx"), null);
});

test("the shell hook checks a splat with a long blank run instead of timing out", (t) => {
  const cwd = project(t);
  const plain = runHook(
    "shell",
    "claude",
    JSON.stringify(shellEvent(cwd, `$a=@{}; Copy-Item ${" ".repeat(200000)}!`)),
    {
      cwd,
    },
  );
  assert.equal(claudeDecision(plain), "allow", plain.stdout);
  const secret = runHook(
    "shell",
    "claude",
    JSON.stringify(shellEvent(cwd, `$a=@{}; Copy-Item .env${" ".repeat(200000)}!`)),
    {
      cwd,
    },
  );
  assert.equal(claudeDecision(secret), "deny", secret.stdout);
});

// ---------- Node's permission model and deep events ----------

test("with Node's permission model and no child processes, the shell hook still checks", (t) => {
  const cwd = project(t);
  const nodeFlags = ["--permission", "--allow-fs-read=*", "--allow-fs-write=*"];
  const listed = runHook("shell", "claude", JSON.stringify(shellEvent(cwd, "ls")), { cwd, nodeFlags });
  assert.equal(claudeDecision(listed), "allow", listed.stdout);
  const secret = runHook("shell", "claude", JSON.stringify(shellEvent(cwd, "cat .env")), { cwd, nodeFlags });
  assert.equal(claudeDecision(secret), "deny", secret.stdout);
  assert.doesNotMatch(secret.stdout, /error/);
});

test("an event nested 100,000 deep is checked by the shell hook", (t) => {
  const cwd = project(t);
  const depth = 100000;
  for (const [command, want] of [
    ["ls", "allow"],
    ["cat .env", "deny"],
  ]) {
    const text = JSON.stringify(shellEvent(cwd, command));
    const nested = `${text.slice(0, -1)},"extra":${'{"a":'.repeat(depth)}0${"}".repeat(depth)}}`;
    const result = runHook("shell", "claude", nested, { cwd });
    assert.equal(claudeDecision(result), want, `${command}: ${result.stdout}`);
  }
});

// ---------- Input left open on the prompt hook ----------

// Sends part of an event and leaves the input open, as an assistant that doesn't end it would.
function promptHookOnOpenInput(cwd, partial) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, "hook", "claude"], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stdin.on("error", () => {});
    child.stdin.write(partial);
    const ender = setTimeout(() => child.stdin.end(), 14000);
    child.on("close", () => {
      clearTimeout(ender);
      resolve(stdout);
    });
  });
}

test("a tool event left open on the prompt hook is named as tool arguments, a prompt as this prompt", async (t) => {
  const cwd = project(t);
  const [toolEvent, prompt] = await Promise.all([
    promptHookOnOpenInput(
      cwd,
      '{"session_id":"test","hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"ls"',
    ),
    promptHookOnOpenInput(cwd, '{"session_id":"test","hook_event_name":"UserPromptSubmit","prompt":"hello'),
  ]);
  assert.match(toolEvent, /"decision":"block"/);
  assert.match(toolEvent, /ran out of time before checking all of these tool arguments/);
  assert.doesNotMatch(toolEvent, /this prompt/);
  assert.match(prompt, /"decision":"block"/);
  assert.match(prompt, /ran out of time before checking all of this prompt/);
});

// ---------- commit-check ----------

test("lineAt finds each finding's line by halving", () => {
  const added = [{ line: 3 }, { line: 4 }, { line: 9 }, { line: 10 }];
  const starts = [0, 5, 12, 20];
  const want = [
    [-1, 0],
    [0, 3],
    [4, 3],
    [5, 4],
    [11, 4],
    [12, 9],
    [19, 9],
    [20, 10],
    [999, 10],
  ];
  for (const [position, line] of want) assert.equal(lineAt(added, starts, position), line, `position ${position}`);
});

function git(cwd, ...args) {
  spawnSync("git", args, { cwd, stdio: "ignore", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
}

// The engine's own limit on a huge file can run past 10 s; commit-check stops it there. 600,000 keys, one a line,
// are nearly twice the work of 150,000 keys written `k1 = AKIA...`, which a fast computer checks in about 9 s. The
// engine's character budget caps the work near this size, so more keys would add nothing. One key a line also keeps
// the staged diff under Git's 16 MiB buffer, so the whole file goes to the engine.
const MANY_KEYS = 600000;

function manyDifferentKeys(count) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const lines = [];
  for (let index = 0; index < count; index += 1) {
    let key = "";
    let seed = index * 7919 + 12345;
    for (let place = 0; place < 16; place += 1) {
      key += alphabet[(seed + place * 13) % 32];
      seed = Math.floor(seed / 3) + place;
    }
    lines.push(`AKIA${key}`);
  }
  return `${lines.join("\n")}\n`;
}

// The 10 s commit-check promises for a file too big to check. It is written here, not read from Guard, so a
// deadline moved far past the work fails this test.
const COMMIT_DEADLINE_MS = 10000;

// How long this computer takes to start Node and read the staged file the way commit-check does, before its
// deadline starts. The deadline counts only the scan, so the test's cap adds this on top of it.
function stagedReadTime(repo) {
  const readStaged = [
    'const { execFileSync } = require("node:child_process");',
    "const options = { maxBuffer: 64 * 1024 * 1024 };",
    'execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMRT", "-z"], options);',
    'const args = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--unified=0"];',
    'execFileSync("git", ["diff", "--cached", ...args, "--", "keys.txt"], options);',
  ].join("\n");
  const started = Date.now();
  const result = spawnSync(process.execPath, ["-e", readStaged], { cwd: repo, stdio: "ignore", timeout: 60000 });
  const took = Date.now() - started;
  assert.equal(result.status, 0, "the staged file couldn't be read");
  return took;
}

test("commit-check on 600,000 different keys stops the commit at its deadline", (t) => {
  const repo = tempFolder(t, "clotr-commit-many-keys-");
  git(repo, "init", "-q");
  fs.writeFileSync(path.join(repo, "keys.txt"), manyDifferentKeys(MANY_KEYS));
  git(repo, "add", "keys.txt");
  const readTime = stagedReadTime(repo);
  // The deadline, plus Node's start and the staged read on this computer, plus a second for loading Guard and
  // splitting the lines. A scan that ran on past the deadline would take seconds more than this.
  const cap = COMMIT_DEADLINE_MS + readTime + 1000;
  const started = Date.now();
  // A check that finishes before its deadline prints a line per finding, so the buffer holds all of them.
  const result = spawnSync(process.execPath, [SCRIPT, "commit-check"], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60000,
  });
  const took = Date.now() - started;
  t.diagnostic(`start and staged read ${readTime} ms, commit-check ${took} ms, cap ${cap} ms`);
  assert.equal(result.error, undefined, `commit-check's output couldn't be read: ${result.error?.code}`);
  assert.equal(result.status, 1, result.stderr.slice(0, 300));
  assert.match(result.stderr, /staged_check_unfinished/);
  assert.ok(took < cap, `took ${took} ms, over the deadline plus ${readTime} ms to start and read plus 1 s`);
});

// A clean commit of many files, each scanned in place, goes through however long all of them take.
test("commit-check lets a clean commit of many files through", (t) => {
  const repo = tempFolder(t, "clotr-commit-clean-");
  git(repo, "init", "-q");
  const handler = "export function handle(request) {\n  return request.body.items.map((item) => item.name);\n}\n";
  for (let file = 0; file < 6; file += 1) {
    fs.writeFileSync(path.join(repo, `part${file}.js`), handler.repeat(1200));
  }
  git(repo, "add", ".");
  assert.deepEqual(checkStaged({ cwd: repo }).issues, []);
});

// ---------- Gemini's search past its Git time ----------

// A Git that answers each call `waitMs` late, as a busy computer's might.
function slowGit(t, waitMs) {
  const folder = tempFolder(t, "clotr-slow-git-");
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const script = path.join(folder, "git");
  fs.writeFileSync(script, `#!/bin/sh\nsleep ${waitMs / 1000}\nexec "${realGit}" "$@"\n`);
  fs.chmodSync(script, 0o755);
  return folder;
}

// `count` git-ignored key files right in the folder, and a reachable one in a folder below, which the walk
// reads only after the files beside it, so it comes after Git has been asked about them all.
function ignoredSecrets(t, count, reachable) {
  const dir = tempFolder(t, "clotr-ignored-secrets-");
  for (let index = 0; index < count; index += 1) {
    fs.writeFileSync(path.join(dir, `key-${String(index).padStart(3, "0")}.pem`), "PLACEHOLDER key, made up\n");
  }
  fs.writeFileSync(path.join(dir, ".gitignore"), "*.pem\n");
  fs.writeFileSync(path.join(dir, "app.js"), "// PLACEHOLDER\n");
  if (reachable) {
    fs.mkdirSync(path.join(dir, "zz"));
    fs.writeFileSync(path.join(dir, "zz", "id_rsa"), "PLACEHOLDER private key, made up\n");
  }
  git(dir, "init", "-q");
  return dir;
}

test(
  "Gemini's search past its Git time asks Git about the rest at once and finds a reachable secret",
  {
    skip: process.platform === "win32" && "the stand-in Git is a shell script",
  },
  (t) => {
    const gitFolder = slowGit(t, 240);
    const env = { ...process.env, PATH: `${gitFolder}${path.delimiter}${process.env.PATH}` };
    for (const [reachable, want] of [
      // Stopped: named, or held for time on a loaded computer. Never let through, since the key is reachable.
      [true, /"decision":"deny"/],
      [false, /went through/],
    ]) {
      const dir = ignoredSecrets(t, 50, reachable);
      const event = JSON.stringify({
        tool_name: "search_file_content",
        tool_input: { pattern: "PLACEHOLDER", dir_path: dir },
        cwd: dir,
      });
      const result = runHook("read", "gemini", event, { cwd: dir, env });
      assert.match(result.stdout + result.stderr, want, `reachable ${reachable}: ${result.stdout}`);
      assert.ok(result.took < 9000, `took ${result.took} ms`);
    }
  },
);

// A Git a little slower than a probe's own 250 ms: the Git time left runs out partway through a call, and
// that call would be cut. The walk asks Git about the rest at once before starting a call it can't finish.
test(
  "Gemini's search asks Git about the rest at once before a call its Git time can't cover",
  {
    skip: process.platform === "win32" && "the stand-in Git is a shell script",
  },
  (t) => {
    const gitFolder = slowGit(t, 300);
    const env = { ...process.env, PATH: `${gitFolder}${path.delimiter}${process.env.PATH}` };
    for (const [reachable, want] of [
      [true, /"decision":"deny"/],
      [false, /went through/],
    ]) {
      const dir = ignoredSecrets(t, 50, reachable);
      const event = JSON.stringify({
        tool_name: "search_file_content",
        tool_input: { pattern: "PLACEHOLDER", dir_path: dir },
        cwd: dir,
      });
      const result = runHook("read", "gemini", event, { cwd: dir, env });
      t.diagnostic(`reachable ${reachable}: ${result.took} ms`);
      assert.match(result.stdout + result.stderr, want, `reachable ${reachable}: ${result.stdout}`);
      assert.ok(result.took < 9000, `took ${result.took} ms`);
    }
  },
);

// A Git that answers call n after `waits[n - 1]` ms (the last wait repeats), and whose one call about many
// files at once (`check-ignore --stdin`) hangs, fails, is missing or is slow, as `batch` says.
function brokenBatchGit(t, waits, batch) {
  const folder = tempFolder(t, "clotr-broken-batch-git-");
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const counter = path.join(folder, "calls");
  fs.writeFileSync(counter, "0");
  const waitList = waits.map((ms) => (ms / 1000).toFixed(3)).join(" ");
  const batchLines = {
    normal: "",
    hang: "sleep 30; exit 0",
    fail: "cat >/dev/null; echo fatal >&2; exit 128",
    missing: "cat >/dev/null; exit 127",
    slow: "sleep 0.9",
  };
  const script = [
    "#!/bin/sh",
    `n=$(cat "${counter}"); n=$((n+1)); echo $n > "${counter}"`,
    `i=0; w=0; for x in ${waitList}; do i=$((i+1)); w=$x; [ $i -ge $n ] && break; done`,
    'case "$*" in init*) w=0;; esac',
    `case "$*" in *--stdin*) ${batchLines[batch] || ":"};; esac`,
    "sleep $w",
    `exec "${realGit}" "$@"`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(folder, "git"), script);
  fs.chmodSync(path.join(folder, "git"), 0o755);
  return folder;
}

function geminiSearchOn(t, gitFolder, reachable) {
  const env = { ...process.env, PATH: `${gitFolder}${path.delimiter}${process.env.PATH}` };
  const dir = ignoredSecrets(t, 50, reachable);
  const event = JSON.stringify({
    tool_name: "search_file_content",
    tool_input: { pattern: "PLACEHOLDER", dir_path: dir },
    cwd: dir,
  });
  return runHook("read", "gemini", event, { cwd: dir, env });
}

// Once the walk puts its last files off early, before a call its Git time can't cover, a reachable key among
// them can't be ruled out when Git can't answer about them. The search is held, as a cut call would hold it.
test(
  "Gemini's search that asked Git early is held when that call can't answer and a key is reachable",
  {
    skip: process.platform === "win32" && "the stand-in Git is a shell script",
  },
  (t) => {
    const slowing = [300, 300, 300, 300, 300, 300, 1500];
    const cases = [
      ["batch hangs", [300], "hang"],
      ["batch exits 128", [300], "fail"],
      ["Git missing, exit 127", [300], "missing"],
      ["batch slower than its time", [300], "slow"],
      ["Git slows after the early ask", slowing, "normal"],
    ];
    for (const [name, waits, batch] of cases) {
      const result = geminiSearchOn(t, brokenBatchGit(t, waits, batch), true);
      t.diagnostic(`${name}: ${result.took} ms`);
      assert.match(result.stdout + result.stderr, /"decision":"deny"/, `${name}: ${result.stdout}`);
      assert.ok(result.took < 9000, `${name} took ${result.took} ms`);
    }
  },
);

// With Git answering, the early ask still lets through a search that reaches no key.
test(
  "Gemini's search that asked Git early goes through on a working slow Git when no key is reachable",
  {
    skip: process.platform === "win32" && "the stand-in Git is a shell script",
  },
  (t) => {
    for (const waitMs of [255, 300, 450]) {
      const result = geminiSearchOn(t, brokenBatchGit(t, [waitMs], "normal"), false);
      t.diagnostic(`${waitMs} ms a call: ${result.took} ms`);
      assert.match(result.stdout + result.stderr, /went through/, `${waitMs} ms: ${result.stdout}`);
      assert.ok(result.took < 9000, `${waitMs} ms took ${result.took} ms`);
    }
  },
);

// ---------- A Git still running when the shell check is stopped ----------

// A Git that never answers, and writes its process id to `pids` so a test can see whether it still runs.
function silentGit(t) {
  const folder = tempFolder(t, "clotr-silent-git-");
  const script = path.join(folder, "git");
  fs.writeFileSync(script, `#!/bin/sh\necho $$ >> "${folder}/pids"\nsleep 60\n`);
  fs.chmodSync(script, 0o755);
  return folder;
}

// Whether a process still runs. A zombie has ended, though signal 0 still reaches it.
function stillRunning(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform !== "linux") return true;
  try {
    const state = fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1][0];
    return state !== "Z";
  } catch {
    return false;
  }
}

function waitFor(check, ms) {
  return new Promise((resolve) => {
    const started = Date.now();
    const poll = setInterval(() => {
      if (check() || Date.now() - started > ms) {
        clearInterval(poll);
        resolve(check());
      }
    }, 50);
  });
}

// Sends the event `delayMs` after the hook starts, so the check is still waiting on Git at the deadline.
function shellHookWithLateEvent(cwd, eventText, delayMs, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, "shell", "claude"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stdin.on("error", () => {});
    const sender = setTimeout(() => child.stdin.end(eventText), delayMs);
    child.on("close", () => {
      clearTimeout(sender);
      resolve(stdout);
    });
  });
}

test(
  "the shell hook ends a Git its check started when it stops the check at its deadline",
  { skip: process.platform === "win32" && "the stand-in Git is a shell script" },
  async (t) => {
    const cwd = project(t);
    spawnSync("git", ["init", "-q"], { cwd });
    const gitFolder = silentGit(t);
    const env = { ...process.env, PATH: `${gitFolder}${path.delimiter}${process.env.PATH}` };
    const command = `$a=@{}; Copy-Item ${" ".repeat(200000)}!`;
    // Each Git call waits 2 s, so a check starting 7 s in is still in its second call at 10 s.
    const stdout = await shellHookWithLateEvent(cwd, JSON.stringify(shellEvent(cwd, command)), 7000, env);
    assert.match(stdout, /"permissionDecision":"deny"/);
    const pids = fs.readFileSync(path.join(gitFolder, "pids"), "utf8").split("\n").filter(Boolean).map(Number);
    assert.ok(pids.length > 0, "the check started Git");
    const left = await waitFor(() => pids.filter(stillRunning).length === 0, 1000);
    for (const pid of pids.filter(stillRunning)) process.kill(pid, "SIGKILL");
    assert.ok(left, "no Git is left running once the hook has answered");
  },
);

test("endProcessTree ends a child and a process the child started", async () => {
  const { ownTreeOptions, endProcessTree } = require("../apps/guard/lib/process-tree.js");
  // The child starts a grandchild that runs for a minute, prints its id, and waits.
  const source = `const { spawn } = require("child_process");
const grandchild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
process.stdout.write(String(grandchild.pid));
setTimeout(() => {}, 60000);`;
  const child = spawn(process.execPath, ["-e", source], { stdio: ["ignore", "pipe", "ignore"], ...ownTreeOptions() });
  const grandchildPid = await new Promise((resolve) => child.stdout.once("data", (chunk) => resolve(Number(chunk))));
  endProcessTree(child);
  const ended = await waitFor(() => !stillRunning(grandchildPid) && !stillRunning(child.pid), 5000);
  if (!ended) {
    for (const pid of [grandchildPid, child.pid].filter(stillRunning)) process.kill(pid, "SIGKILL");
  }
  assert.ok(ended, "the child and the process it started have both ended");
});

test(
  "a Ctrl-C or a kill sent to the shell hook's group also ends its check and the Git that check started",
  { skip: process.platform === "win32" && "the stand-in Git is a shell script, and Windows has no process groups" },
  async (t) => {
    const cwd = project(t);
    spawnSync("git", ["init", "-q"], { cwd });
    const gitFolder = silentGit(t);
    const env = { ...process.env, PATH: `${gitFolder}${path.delimiter}${process.env.PATH}` };
    const pidsFile = path.join(gitFolder, "pids");
    for (const signal of ["SIGINT", "SIGTERM"]) {
      fs.rmSync(pidsFile, { force: true });
      // The hook leads a group of its own, as a terminal or an assistant would start it.
      const hook = spawn(process.execPath, [SCRIPT, "shell", "claude"], { cwd, env, detached: true, stdio: "pipe" });
      const closed = new Promise((resolve) => hook.on("close", resolve));
      hook.stdin.end(JSON.stringify(shellEvent(cwd, "cat README.md")));
      const started = await waitFor(() => fs.existsSync(pidsFile), 5000);
      assert.ok(started, "the check started Git");
      process.kill(-hook.pid, signal);
      await closed;
      const pids = fs.readFileSync(pidsFile, "utf8").split("\n").filter(Boolean).map(Number);
      const ended = await waitFor(() => pids.filter(stillRunning).length === 0, 1000);
      for (const pid of pids.filter(stillRunning)) process.kill(pid, "SIGKILL");
      assert.ok(ended, `no Git is left running after ${signal}`);
    }
  },
);
