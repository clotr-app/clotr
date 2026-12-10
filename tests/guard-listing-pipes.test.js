// Guard's shell check and a listing piped into a reader: PowerShell's recursive `ls -R | gc`, a listing saved
// to a file and read back, `tree -fi | xargs cat`, and a listing filtered by grep before `xargs cat`. Guard
// lists the folder, runs the names through each filter it can read, and stops the command when a secret file
// reaches the reader. A step it can't read keeps every name.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// Guard loads the engine from its own bundle, which npm's prepack builds; build it here when it's missing.
const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.strictEqual(built.status, 0, built.stderr);
}
const guard = require("../apps/guard/bin/clotr-guard.js");

// ---------- A small project ----------

// A project with .env files, a saved listing that names one, and ordinary files. The values are made up.
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-listing-"));
  const made = ["made", "up", "value"].join("-");
  function put(name, text) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  put(".env", `APP_TOKEN=${made}\n`);
  put(".env.example", "APP_TOKEN=\n");
  put("deploy/.env.production", `APP_TOKEN=${made}\n`);
  put("list.txt", "./.env\n./src/app.js\n");
  put("docs.txt", "README.md\nnotes.txt\n");
  put("README.md", "# demo\n");
  put("notes.txt", "notes\n");
  put("src/app.js", "console.log(1);\n");
  put("src/env.go", "package env\n");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function answer(shell, command, cwd) {
  if (shell === "cursor") return guard.inspectShell("cursor", { command, cwd }, { cwd });
  return guard.inspectShell("claude", { tool_name: shell, tool_input: { command } }, { cwd });
}

function assertStopped(commands, cwd, shell = "Bash") {
  for (const command of commands) {
    assert.equal(answer(shell, command, cwd).action, "block", `${shell}: ${command}`);
  }
}

function assertPasses(commands, cwd, shell = "Bash") {
  for (const command of commands) {
    assert.equal(answer(shell, command, cwd).action, "allow", `${shell}: ${command}`);
  }
}

// ---------- Recursive listings into a reader ----------

test("PowerShell's recursive listing piped into Get-Content is stopped", (t) => {
  const cwd = project(t);
  const commands = [
    "ls -R | gc",
    "ls -r | gc",
    "gci -r | gc",
    "dir -Recurse | Get-Content",
    "Get-ChildItem -Recurse | Get-Content",
    "Get-ChildItem -Force -Recurse | Get-Content -Raw",
    "Get-ChildItem -Recurse | cat",
    "Get-ChildItem -Recurse | ForEach-Object { Get-Content $_ }",
    "Get-ChildItem -Recurse | % { gc $_.FullName }",
    "Get-ChildItem -Recurse | Select-Object -ExpandProperty FullName | Get-Content",
    "Get-ChildItem -Recurse | Where-Object Name -like '*env*' | Get-Content",
    "Get-ChildItem .env.* -Recurse | Get-Content",
    'pwsh -Command "Get-ChildItem -Recurse | Get-Content"',
  ];
  assertStopped(commands, cwd);
  assertStopped(["ls -R | gc", "Get-ChildItem -Recurse | Get-Content"], cwd, "PowerShell");
  assertStopped(["ls -R | cat", "gci -r | type"], cwd, "PowerShell");
});

test("PowerShell listings that reach no secret file still pass", (t) => {
  const cwd = project(t);
  const commands = [
    "Get-ChildItem -Recurse",
    "Get-ChildItem -Recurse | Select-Object Name",
    "Get-ChildItem -Recurse -Filter *.md | Get-Content",
    "Get-ChildItem src -Recurse | Get-Content",
    "ls -R src | gc",
    "Get-ChildItem -Recurse | Measure-Object",
    "Get-ChildItem -Recurse .env.example | Get-Content",
    "Get-ChildItem -Recurse -Filter env.go | Get-Content",
    "Get-ChildItem -Recurse | Where-Object Name -like '*.md' | Get-Content",
    // Only the .md files are listed.
    "Get-ChildItem *.md | ForEach-Object { Get-Content $_ -TotalCount 3 }",
    // In Bash, `cat` after `ls -R` prints the names; it opens nothing.
    "ls -R | cat",
  ];
  assertPasses(commands, cwd);
});

test("tree -fi piped into an xargs reader is stopped", (t) => {
  const cwd = project(t);
  const commands = [
    "tree -fi | xargs cat",
    "tree -if | xargs cat",
    "tree -f -i | xargs cat",
    "tree -afi --noreport | xargs cat",
    "tree -fi . | xargs head",
    "tree -fi | xargs -I{} cat {}",
    "bash -c 'tree -fi | xargs cat'",
  ];
  assertStopped(commands, cwd);
  assertPasses(["tree -fi", "tree -fi | wc -l", "tree -fi src | xargs cat", "tree -fi | grep js$ | xargs cat"], cwd);
  // A tree drawn with its lines gives no names Guard reads.
  assertPasses(["tree | xargs cat"], cwd);
});

// ---------- Saved listings ----------

test("a listing saved to a file and read back is stopped", (t) => {
  const cwd = project(t);
  const commands = [
    "ls -aR > files.txt; xargs cat < files.txt",
    "find . > files.txt && xargs cat < files.txt",
    "find . -type f > files.txt; cat files.txt | xargs cat",
    "find . -type f > files.txt\nxargs -a files.txt cat",
    "ls -aR | tee files.txt; xargs cat < files.txt",
    'find . -type f -print > l.txt; while read f; do cat "$f"; done < l.txt',
    "find . -name '*env*' > hits.txt && xargs cat < hits.txt",
    "ls -a | grep env > hits.txt; xargs cat < hits.txt",
    "Get-ChildItem -Recurse -Name > names.txt; Get-Content names.txt | Get-Content",
    "tree -fi > t.txt; xargs cat < t.txt",
    "xargs cat < list.txt",
    "xargs -a list.txt cat",
    "cat list.txt | xargs cat",
    "Get-Content list.txt | Get-Content",
  ];
  assertStopped(commands, cwd);
  const harmless = [
    "ls -R > list2.txt",
    // Without -a, `ls -R` prints no dot names.
    "ls -R > list3.txt; xargs cat < list3.txt",
    "find . > files.txt; wc -l files.txt",
    "xargs cat < docs.txt",
    "xargs -a docs.txt cat",
    "Get-Content docs.txt | Get-Content",
    "find . -name '*.js' > js.txt; xargs cat < js.txt",
    "cat list.txt",
    "xargs wc -l < list.txt",
    'while read f; do echo "$f"; done < list.txt',
  ];
  assertPasses(harmless, cwd);
});

// ---------- Filtered listings ----------

test("a listing filtered by grep and piped into an xargs reader is stopped", (t) => {
  const cwd = project(t);
  const commands = [
    "ls -a | grep env$ | xargs cat",
    "ls -a | grep '^\\.env$' | xargs cat",
    "ls -a | grep -E 'env$' | xargs cat",
    "ls -A | grep env | xargs cat",
    "ls -a | egrep env$ | xargs cat",
    "ls -a | grep -v example | grep env | xargs cat",
    "ls -la | grep env$ | awk '{print $NF}' | xargs cat",
    "ls -a | grep env$ | xargs -n1 cat",
    "ls -a | grep env$ | xargs tail -n 5",
    "ls -a | grep env$ | xargs sed -n p",
    "ls -a | grep env$ | xargs awk 1",
    "ls -a | grep -i ENV$ | xargs cat",
    "ls -a | sort | grep env$ | xargs cat",
    'ls -a | grep env$ | while read f; do cat "$f"; done',
    "ls -a | awk '/env$/' | xargs cat",
    "ls -a | sed -n '/env$/p' | xargs cat",
    "find . -maxdepth 1 | grep env$ | xargs cat",
    "ls -a deploy | grep env | sed 's|^|deploy/|' | xargs cat",
    "ls -a | rg env$ | xargs cat",
    "ls -a | grep env$ | xargs cat; echo done",
    "$(ls -a | grep env$ | xargs cat)",
    "(ls -a | grep env$ | xargs cat)",
    "bash <<'EOF'\nls -a | grep env$ | xargs cat\nEOF",
    "for f in $(ls -a | grep env$); do cat $f; done",
    "cat $(ls -a | grep env$)",
    // A step Guard can't read keeps every name.
    "ls -a | grep -c env | xargs cat",
    "ls -a | sed -E 's/x/y/' | xargs cat",
    "ls -a | head -3 | grep env$ | xargs cat",
  ];
  assertStopped(commands, cwd);
});

test("filtered listings that reach no secret file, or no reader, still pass", (t) => {
  const cwd = project(t);
  const commands = [
    "ls -a | grep md$ | xargs cat",
    "ls | grep README | xargs cat",
    "ls -a | grep env$",
    "ls -a | grep env$ | wc -l",
    "ls -a | grep env$ | xargs ls -l",
    "ls -a | grep env$ | xargs echo",
    "ls -a | grep env$ | xargs stat",
    "ls -a | grep example$ | xargs cat",
    "ls -a | grep env$ | xargs wc -c",
    "ls -a | grep env$ | xargs rm -i",
    "ls -a | grep -v '^\\.env$' | grep md | xargs cat",
    "ls -a | grep '.env.example' | xargs cat",
    "ls src | grep env.go | xargs cat",
    "ls -a | grep env$ | parallel cat",
    "echo 'ls -a | grep env$ | xargs cat' >> notes2.txt",
    // Without -a, `ls` doesn't print dot names.
    "ls | grep env | xargs cat",
  ];
  assertPasses(commands, cwd);
});

// ---------- Devices, links and repeated groups ----------

test("a device or a pipe given to xargs isn't read as a saved listing", (t) => {
  const cwd = project(t);
  const commands = [
    "xargs cat < /dev/zero",
    "xargs -a /dev/zero cat",
    'while read l; do echo "$l"; done < /dev/urandom',
    "ls -a > /dev/null; xargs cat < /dev/null",
  ];
  if (process.platform !== "win32") {
    spawnSync("mkfifo", [path.join(cwd, "pipe.txt")]);
    commands.push("xargs cat < pipe.txt");
  }
  for (const command of commands) {
    const started = Date.now();
    assert.equal(answer("Bash", command, cwd).action, "allow", command);
    assert.ok(Date.now() - started < 5000, `${command} took ${Date.now() - started} ms`);
  }
});

// Windows has no `/dev`: its path handling resolves `/dev/null` to `C:\\dev\\null`, a missing file. This runs
// `/dev/...` names that way on any machine, so the device's name alone has to say it saves nothing.
function withWindowsDevPaths(t) {
  const resolve = path.resolve;
  // Taken before the swap: on Windows `path.win32` is `path` itself.
  const windowsResolve = path.win32.resolve;
  path.resolve = (...parts) => {
    const last = parts[parts.length - 1];
    if (typeof last === "string" && last.startsWith("/dev/")) return windowsResolve("C:\\project", last);
    return resolve(...parts);
  };
  t.after(() => {
    path.resolve = resolve;
  });
}

// Runs the test's checks with Node saying the machine is Windows.
function onWindows(t) {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
}

test("a listing sent to /dev/null isn't a saved listing where /dev/null resolves to a missing file", (t) => {
  const cwd = project(t);
  withWindowsDevPaths(t);
  assert.equal(path.resolve(cwd, "/dev/null"), "C:\\dev\\null");
  assertPasses(
    [
      "ls -a > /dev/null; xargs cat < /dev/null",
      "ls -a > /dev/stdout; xargs cat < /dev/stdout",
      "ls -a > /dev/fd/1; xargs cat < /dev/fd/1",
      "ls -a | tee /dev/null; xargs cat < /dev/null",
      "xargs -a /dev/null cat",
    ],
    cwd,
  );
  // Only the named devices: a file under another `/dev` folder still holds the listing.
  assertStopped(
    ["ls -aR > /dev/shm/list; xargs cat < /dev/shm/list", "ls -a > /dev/nullx; xargs cat < /dev/nullx"],
    cwd,
  );
});

test("a listing sent to a Windows device name isn't a saved listing in PowerShell on Windows", (t) => {
  const cwd = project(t);
  const realWindows = process.platform === "win32";
  onWindows(t);
  assertPasses(
    [
      "Get-ChildItem -Force > $null; Get-Content (Get-Content $null)",
      "ls -Force > NUL; gc (gc NUL)",
      "ls -Force > nul; Get-Content (Get-Content nul)",
      "ls -Force > NUL; Get-Content NUL | Get-Content",
      "ls -Force > com3; Get-Content com3 | Get-Content",
    ],
    cwd,
    "PowerShell",
  );
  // cmd's `& ` runs the listing first and saves nothing in NUL.
  assertPasses(["dir > NUL & xargs cat < NUL"], cwd);
  // A name that only starts like a device is a plain file.
  assertStopped(
    ["ls -a > nullist; xargs cat < nullist", "ls -a > com10; xargs cat < com10", "ls -a > CONFIG; xargs cat < CONFIG"],
    cwd,
  );
  assertStopped(["ls -aR > /dev/shm/list; xargs cat < /dev/shm/list"], cwd);
  // Git Bash writes `> nul` as a plain file named nul, and Windows 11 writes `nul.txt` as one, so both keep
  // the stat. A missing file stands for them here; a real Windows machine stats the name itself.
  if (!realWindows) {
    assertStopped(
      [
        "ls -a > NUL; xargs cat < NUL",
        "ls -a > nul; xargs -a nul cat",
        'ls -a > con; while read f; do cat "$f"; done < con',
        "ls -a > sub/NUL; xargs cat < sub/NUL",
        "ls -a > nul.txt; xargs cat < nul.txt",
        "ls -a > con.log; xargs cat < con.log",
      ],
      cwd,
    );
  }
});

// NUL is a device on Windows, so this runs everywhere else.
test(
  "outside Windows a listing written to NUL is a plain file and is read back",
  { skip: process.platform === "win32" },
  (t) => {
    const cwd = project(t);
    assertStopped(["ls -a > NUL; xargs cat < NUL", "ls -a > nul.txt; xargs cat < nul.txt"], cwd);
    assertStopped(["ls -aR > /dev/shm/list; xargs cat < /dev/shm/list"], cwd);
  },
);

test("a listing's names are judged as Guard judges each file", (t) => {
  const cwd = project(t);
  // A link to .env under another name is still .env.
  if (process.platform !== "win32") fs.symlinkSync(".env", path.join(cwd, "settings-link"));
  if (process.platform !== "win32") assertStopped(["ls | grep settings | xargs cat"], cwd);
  // A sed whose text holds `$` isn't read, so it keeps every name, .env too.
  assertStopped(["ls -a | sed 's|^|$HOME/|' | xargs cat"], cwd);
  assertStopped(["ls -a | grep env | xargs grep -c APP", "ls -a | grep env$ | xargs cp -t /tmp/nowhere"], cwd);
});

test("a pattern that repeats a group is read, and a .env file it keeps is stopped", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -a | grep -E '^\\.env(\\.[a-z]+)*$' | xargs cat",
      "find . | egrep '\\.env(\\.[a-z]+)+$' | xargs head",
      "find . | grep -E '(^|/)\\.env(\\.[a-z]+){0,2}$' | xargs cat",
      "tree -fi | grep -E '/\\.env(\\.(local|production))*$' | xargs cat",
      "ls -aR | awk '/\\.env(\\.[a-z]*)*$/' | xargs -n1 cat",
      "ls -a | grep '\\.env\\(\\.[a-z]*\\)*$' | xargs cat",
    ],
    cwd,
  );
  assertPasses(
    [
      "ls -a | grep -E '\\.md(\\.[a-z]+)*$' | xargs cat",
      "ls -a | grep -vE '\\.env(\\.[a-z]+)*$' | xargs cat",
      // `+` keeps only a .env file with a suffix, and at the top that's .env.example.
      "ls -a | egrep '\\.env(\\.[a-z]+)+$' | xargs head",
    ],
    cwd,
  );
});

test("sed -E and sed -r filters are read as extended patterns", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -a | sed -En '/^\\.env(\\.[a-z]+)*$/p' | xargs cat",
      "ls -a | sed -n -E '/^\\.env$/p' | xargs cat",
      "ls -a | sed -nE '/\\.env(\\.local)?$/p' | xargs head",
      "find . | sed -rn '/\\.env(\\.[a-z]+)*$/p' | xargs cat",
    ],
    cwd,
  );
  assertPasses(["ls -a | sed -En '/\\.md$/p' | xargs cat"], cwd);
});

test("ls -R prints the current folder's names bare, so a pattern anchored at the start keeps .env", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -aR | grep -E '^\\.env$' | xargs cat",
      "ls -aR | grep -E '^\\.env(\\.(local|production))*$' | xargs less",
      "ls -AR | awk '/^\\.env(\\.[a-z]+){0,2}$/' | xargs -n1 cat",
      "ls -aR ./ | grep '^\\.env$' | xargs cat",
    ],
    cwd,
  );
  // Without -a the dot names aren't printed, and under src the bare names don't open from here.
  assertPasses(["ls -R | grep -E '^\\.env$' | xargs cat", "ls -aR src | grep -E '^app' | xargs cat"], cwd);
});

test("a repeated group that backtracks on a long name answers within 2 s", (t) => {
  const cwd = project(t);
  fs.writeFileSync(path.join(cwd, `${"a".repeat(40)}b`), "x\n");
  const commands = [
    "ls -a | grep -E '(a+)+$' | xargs cat",
    "ls -a | awk '/(a+)+$/' | xargs cat",
    "ls -a | grep '\\(a*\\)*$' | xargs cat",
    "ls -a | grep -E '^(a|aa)+$' | xargs cat",
  ];
  for (const command of commands) {
    const started = Date.now();
    assert.equal(answer("Bash", command, cwd).action, "allow", command);
    assert.ok(Date.now() - started < 2000, `${command} took ${Date.now() - started} ms`);
  }
});

test("many slow pipes in one command line share one time budget", (t) => {
  const cwd = project(t);
  fs.writeFileSync(path.join(cwd, `${"a".repeat(40)}!`), "x\n");
  const slowPipe = `ls -a | grep -E '^${"a*".repeat(12)}$' | xargs cat; `;
  const envPipe = `ls -a | grep -E '${".*".repeat(12)}\\.env$' | xargs cat`;
  const slow = slowPipe.repeat(150);
  const slowEnv = slowPipe.repeat(100) + envPipe;
  for (const [command, action] of [
    [slow, "allow"],
    [slowEnv, "block"],
  ]) {
    const started = Date.now();
    assert.equal(answer("Bash", command, cwd).action, action, command.slice(0, 60));
    assert.ok(Date.now() - started < 2000, `${command.slice(0, 60)} took ${Date.now() - started} ms`);
  }
});

// ---------- Costly, optional and PowerShell spellings ----------

test("a pattern of stacked runs passes fast when it names no secret", (t) => {
  const cwd = project(t);
  fs.writeFileSync(path.join(cwd, `${"a".repeat(24)}.txt`), "x\n");
  const stacked = ".*".repeat(10);
  const commands = [
    `ls -a | grep -E '${stacked}!' | xargs cat`,
    `ls -a | awk '/${"[a-z.]*".repeat(10)}!/' | xargs cat`,
    `ls -a | sed -n '/${"\\S*".repeat(10)}!/p' | xargs cat`,
    `find . -type f | grep -E '${"[^/]*".repeat(10)}zzz' | xargs head`,
    `ls -a | grep -vE '${stacked}env' | xargs cat`,
  ];
  for (const command of commands) {
    const started = Date.now();
    assert.equal(answer("Bash", command, cwd).action, "allow", command);
    assert.ok(Date.now() - started < 2000, `${command} took ${Date.now() - started} ms`);
  }
});

test("a pattern of stacked runs that names env is still stopped", (t) => {
  const cwd = project(t);
  fs.writeFileSync(path.join(cwd, `${"a".repeat(24)}.txt`), "x\n");
  const commands = [
    `ls -a | grep -E '${".*".repeat(10)}env$' | xargs cat`,
    `ls -a | grep -E '${".*a".repeat(10)}|env$' | xargs cat`,
    `tree -fi | awk '/${"[a-z.]*".repeat(10)}env/' | xargs cat`,
  ];
  for (const command of commands) {
    const started = Date.now();
    assert.equal(answer("Bash", command, cwd).action, "block", command);
    assert.ok(Date.now() - started < 2000, `${command} took ${Date.now() - started} ms`);
  }
});

test("a slow pattern on a long name, or several of them, answers fast", (t) => {
  const cwd = project(t);
  const folder = "test-results/snapshots";
  fs.mkdirSync(path.join(cwd, folder), { recursive: true });
  fs.writeFileSync(path.join(cwd, folder, `checkout-flow-${"renders-the-page-".repeat(10)}diff.png`), "x\n");
  fs.writeFileSync(path.join(cwd, `notes_${"a".repeat(240)}.txt`), "x\n");
  const optional = "(.*)?(.*)?(.*)?";
  const many = ["!", "#", "%", "@", "~", "="].map((mark) => `-e '${optional}${mark}'`).join(" ");
  const commands = [
    `find . | grep -E ${many} | xargs cat`,
    `find . | grep -E '${optional}!' | xargs cat`,
    `ls -a | grep -E '(.{0,250})?(.{0,250})?(.{0,250})?!' | xargs cat`,
  ];
  for (const command of commands) {
    const started = Date.now();
    assert.equal(answer("Bash", command, cwd).action, "allow", command);
    assert.ok(Date.now() - started < 1000, `${command} took ${Date.now() - started} ms`);
  }
});

test("a long pattern about env names that no secret file has still passes", (t) => {
  const cwd = project(t);
  assertPasses(
    [
      "find . -type f | grep -E '.*venv.*/.*site-packages.*/.*\\.py' | xargs cat",
      "find . -type f | grep -E '.*docker-compose.*env.*\\.ya?ml.*' | xargs cat",
      "find . -type f | grep -E '.*src.*env.*\\.go.*' | xargs cat",
      "find . -type f | grep -E '^\\.?/?(src|lib)?/?(config)?/?env(ironment)?s?\\.(ts|js)x?$' | xargs cat",
    ],
    cwd,
  );
});

test("in a project full of venv names, a slow env pattern reads only the .env files", (t) => {
  const cwd = project(t);
  const site = "venv/lib/python3.12/site-packages";
  for (let at = 0; at < 300; at += 1) {
    const folder = path.join(cwd, site, `package_${at}_environment_helpers`);
    fs.mkdirSync(folder, { recursive: true });
    for (const file of ["__init__.py", "env_config.py", "environment_settings.py", "venv_tools.py"]) {
      fs.writeFileSync(path.join(folder, file), "x = 1\n");
    }
  }
  const stacked = ".*".repeat(7);
  assertPasses(
    [
      "find . | grep -E '.*\\.env\\.example$' | xargs cat",
      "find . | awk '/.*\\.env\\.example$/' | xargs cat",
      `find . | grep -E '${stacked}env!' | xargs cat`,
      `find . | grep -E '${stacked}\\.env\\.example$' | xargs cat`,
    ],
    cwd,
  );
  assertStopped([`find . | grep -E '${stacked}\\.env$' | xargs cat`], cwd);
  const chained = Array.from({ length: 8 }, () => `grep -E '${".*".repeat(5)}env!'`).join(" | ");
  const command = `find . | ${chained} | xargs cat`;
  const started = Date.now();
  assert.equal(answer("Bash", command, cwd).action, "allow", command);
  assert.ok(Date.now() - started < 1000, `${command} took ${Date.now() - started} ms`);
});

test("an optional group and --regexp= are read in a grep filter", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "ls -a | grep -E '\\.env(\\.local)?$' | xargs cat",
      "ls -a | egrep 'env(\\.local)?$' | xargs cat",
      "find . | grep -E '(^|/)\\.env(\\.local)?$' | xargs cat",
      "ls -a | grep '\\.env\\(\\.local\\)\\?$' | xargs cat",
      "ls -a | grep -P '\\.env(?:\\.local)?$' | xargs head",
      "ls -a | grep --regexp=env$ | xargs cat",
      "ls -a | grep -i --regexp=ENV$ | xargs cat",
      "tree -fi | grep --regexp='\\.env$' | xargs tail",
    ],
    cwd,
  );
  assertPasses(
    [
      "ls -a | grep -E '\\.md(\\.bak)?$' | xargs cat",
      "ls -a | grep --regexp=README | xargs cat",
      "ls -a | grep -vE '\\.env(\\.[a-z]+)?$' | xargs cat",
    ],
    cwd,
  );
});

test("PowerShell's common parameters on a recursive listing are read", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "gci -r -ea 0 | gc",
      "Get-ChildItem -Recurse -ErrorAction SilentlyContinue | Get-Content",
      "ls -Recurse -EA SilentlyContinue | % { gc $_ }",
      "dir -rec -ErrorAction:Ignore | gc",
      "gci -r -ev errs | gc",
      "gci -r -OutVariable found | ForEach-Object { Get-Content $_.FullName }",
      "gci -r -Attributes !Directory | gc",
      "gci -r -Attributes Hidden | gc",
      "gci -Recurse -Verbose -WarningAction 0 | gc",
    ],
    cwd,
  );
  assertPasses(
    [
      "gci -r -ea 0 -Filter *.md | gc",
      "gci -r -Attributes ReadOnly | gc",
      "gci -r -Directory | gc",
      "gci -r -e x | gc",
    ],
    cwd,
  );
  // Without -Force gci skips only Hidden files. A dot name isn't Hidden on Windows, so there it lists .env.
  if (process.platform === "win32") assertStopped(["gci -ea 0 | gc"], cwd);
  else assertPasses(["gci -ea 0 | gc"], cwd);
});

test("-fo on a recursive PowerShell listing is read as -Force", (t) => {
  const cwd = project(t);
  // Windows PowerShell 5.1 reads -fo as -Force and prints .env. PowerShell 7 stops with an error, so a
  // stop is safe in both.
  assertStopped(
    [
      "gci -r -fo | gc",
      "ls -r -fo | gc -Raw",
      "dir -Recurse -fo | % { gc $_ }",
      "Get-ChildItem -rec -FO -ea 0 | Get-Content",
      'powershell -c "gci -r -fo | gc"',
    ],
    cwd,
  );
  assertStopped(["gci -r -fo | gc"], cwd, "PowerShell");
  // -d is -Depth or -Directory, and -fol is -FollowSymlink, so those stay unread.
  assertPasses(["gci -r -fo -Filter *.md | gc", "gci -r -d 3 | gc", "gci -r -fol | gc"], cwd);
  assertStopped(["gci -fo | gc"], cwd);
});

test("a secret file listed after many others is still found", (t) => {
  const cwd = project(t);
  // The only secret left is deploy/.env.production, listed after 2,100 files at the top.
  fs.rmSync(path.join(cwd, ".env"));
  for (let at = 0; at < 2100; at += 1) fs.writeFileSync(path.join(cwd, `f${at}.js`), "");
  assertStopped(["tree -fi | xargs cat", "find . | grep -v node_modules | xargs cat"], cwd);
  assertStopped(["Get-ChildItem -Recurse -Force | Get-Content"], cwd, "PowerShell");
});

test("in a project past the walk's limit, a recursive listing still hands the top .env to the reader", (t) => {
  const cwd = project(t);
  // 10,200 files under src, more names than one walk reads.
  for (let at = 0; at < 10200; at += 1) {
    const folder = path.join(cwd, "src", `m${at % 50}`);
    if (at < 50) fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `f${at}.js`), "");
  }
  assertStopped(
    ["find . | grep env | xargs cat", "tree -fi | grep -E '\\.env$' | xargs head", "ls -aR | xargs cat"],
    cwd,
  );
  assertStopped(["Get-ChildItem -Recurse -Force | Get-Content"], cwd, "PowerShell");
  // Only the top folder's .env files are kept, so a listing of src or of .js files gives nothing to read.
  assertPasses(
    ["find src -type f | xargs cat", "find . -name '*.js' | xargs cat", "find . | grep -v env | xargs cat"],
    cwd,
  );
});

test("PowerShell's own reading of ForEach-Object reads its script block", (t) => {
  const cwd = project(t);
  const commands = [
    "Get-ChildItem -Recurse | ForEach-Object { Get-Content $_.FullName }",
    "gci -r | % { gc $_.FullName }",
    "gci -r | ForEach-Object { Get-Content $_ }",
  ];
  assertStopped(commands, cwd, "PowerShell");
  assertPasses(["gci -r | % { Write-Output $_.FullName }", "gci src -r | % { gc $_ }"], cwd, "PowerShell");
});
