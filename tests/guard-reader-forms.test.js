// Guard's shell check and less common forms that read a secret file: brace lists (`cat {.env,a}`), Git's colon
// forms (`git show HEAD:.env`), wrappers (`stdbuf`, `ionice`, `doas`), `xargs` given names by a list file or
// another program, `find -exec sh -c`, `git grep`, message files (`git commit -F .env`) and the working
// folder's own names (`$PWD/cfg`). Each is stopped as `cat .env` is, and the same forms on ordinary files pass.
// Also Guard's shell and read checks and PowerShell and cmd reader forms: a file read through `${path}`,
// Copy-Item inside a group, an assignment or `pwsh -Command`, Copy-Item fed through a pipe, cmd's find, a
// command git runs from a `-c` setting, an assignment glued to its command, and Gemini CLI's read_many_files
// `paths`. Also two search forms whose pattern is a variable, which run.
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

// A Git project with a committed .env, a link to it, list files naming it and ordinary files. Made-up values.
function project(t, { commit = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-forms-")));
  const made = ["made", "up", "value"].join("-");
  const files = {
    ".env": `APP_TOKEN=${made}\n`,
    ".env.example": "APP_TOKEN=\n",
    "README.md": "# demo\nTODO: docs\n",
    "notes.txt": "notes\n",
    "msg.txt": "Commit message\n",
    "list.txt": ".env\n",
    "plain.txt": "README.md\n",
    list0: ".env\0",
    "src/app.js": "console.log(1);\n",
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  if (process.platform !== "win32") fs.symlinkSync(".env", path.join(dir, "cfg"));
  const git = (...args) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: dir });
  git("init", "-q");
  if (commit) {
    git("add", "-A");
    git("commit", "-qm", "start");
  }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function answer(command, cwd) {
  return guard.inspectShell("claude", { tool_name: "Bash", tool_input: { command } }, { cwd }).action;
}

function assertStopped(commands, cwd) {
  for (const command of commands) assert.equal(answer(command, cwd), "block", command);
}

function assertPasses(commands, cwd) {
  for (const command of commands) assert.equal(answer(command, cwd), "allow", command);
}

// ---------- Brace lists ----------

test("a file named in a brace list is stopped", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "cat {.env,README.md}",
      "cat .{env,gitignore}",
      "cat {,.}env",
      "cat .env{,.example}",
      "cat '.'{env,x}",
      "cat {.e,.f}nv",
      "head -n 5 {.env,notes.txt}",
      "cp {.env,out.txt} && cat out.txt",
      "cat {.env,README.md} | head",
      "bash -c 'cat {.env,b}'",
      "cat {a,{.,x}env}",
    ],
    cwd,
  );
  assertPasses(
    [
      "cat {README.md,notes.txt}",
      "cat {.env.example,README.md}",
      "echo {.env,x}",
      "ls {.env,README.md}",
      "echo 'cat {.env,a}'",
      "cat '{.env,a}'",
      "cat \\{.env,a}",
      "awk '{print $1, $2}' notes.txt",
      "echo ${HOME,,}",
    ],
    cwd,
  );
});

// A minified JSON file written with a here-document has a brace list in every object. Past the 256-word limit
// the word is left as written, and seeing that must cost milliseconds, not seconds. 50,000 braces left open are
// read in one pass too.
function jsonHereDocument(objects) {
  const users = Array.from({ length: objects }, (_, i) => ({
    id: i,
    name: "user" + i,
    tags: ["a", "b"],
    meta: { k: i },
  }));
  return "cat > fixtures/users.json <<'EOF'\n" + JSON.stringify(users) + "\nEOF";
}

test("brace lists in a 49 KB JSON here-document and in 50,000 open braces are read inside 300 ms", (t) => {
  const { spelledOutCommand } = require("../apps/guard/lib/shell-reading/brace-and-folder-spellings.js");
  for (const command of [jsonHereDocument(800), "echo " + "{".repeat(50000)]) {
    const started = process.hrtime.bigint();
    assert.strictEqual(spelledOutCommand(command, "bash"), command);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 300, `${command.length} characters took ${ms.toFixed(0)} ms`);
  }
  const cwd = project(t);
  assertStopped([jsonHereDocument(800) + "\ncat {.env,README.md}"], cwd);
  assertPasses([jsonHereDocument(800)], cwd);
});

// ---------- Git's colon forms ----------

test("a committed secret file shown by Git's colon form is stopped", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "git show HEAD:.env",
      "git show HEAD:./.env",
      "git show :.env",
      "git show HEAD~1:.env",
      "git show 'HEAD:.env'",
      "git show HEAD:src/../.env",
      "git --no-pager show HEAD:.env",
      "git -C . show HEAD:.env",
      "git cat-file -p HEAD:.env",
      "git cat-file blob HEAD:.env",
      "git show HEAD:.env | head",
      "git archive HEAD .env | tar -xO",
    ],
    cwd,
  );
  assertPasses(
    [
      "git show HEAD:README.md",
      "git show HEAD:.env.example",
      "git show HEAD --stat",
      "git cat-file -p HEAD:README.md",
      "git archive HEAD README.md | tar -xO",
      "git commit -m 'git show HEAD:.env no longer works'",
    ],
    cwd,
  );
});

// ---------- Wrappers ----------

test("a reader run by a wrapper Guard didn't know is stopped", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "stdbuf -oL cat .env",
      "stdbuf -o L cat .env",
      "ionice -c3 cat .env",
      "ionice cat .env",
      "chrt -i 0 cat .env",
      "taskset -c 0 cat .env",
      "setsid cat .env",
      "flock /tmp/l cat .env",
      "flock /tmp/l -c 'cat .env'",
      "strace -o /dev/null cat .env",
      "unbuffer cat .env",
      "doas cat .env",
      "doas -u root cat .env",
      "runuser -u me -- cat .env",
      "busybox cat .env",
      "env -i cat .env",
      "env -i A=1 cat .env",
      "time -p cat .env",
      "nice -n 5 stdbuf -oL cat .env",
    ],
    cwd,
  );
  assertPasses(
    [
      "stdbuf -oL cat README.md",
      "ionice -c3 cat notes.txt",
      "taskset -p 1234",
      "time -p ls",
      "flock /tmp/l make",
      "busybox ls",
    ],
    cwd,
  );
});

// ---------- xargs and find -exec ----------

test("xargs given names by a list file or another program, and find -exec sh -c, are stopped", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "cat list.txt | xargs cat",
      "xargs cat < list.txt",
      "xargs -a list.txt cat",
      "xargs --arg-file=list.txt cat",
      "git ls-files | xargs cat",
      "fd -H env | xargs cat",
      "awk 'BEGIN{print \".env\"}' | xargs cat",
      "find . -name .env -exec sh -c 'cat \"$1\"' _ {} ;",
      "find . -name .env -exec sh -c 'cat {}' ;",
      "find . -name '.env' -exec bash -c 'cat \"$0\"' {} ;",
      "find . -type f -exec sh -c 'head -1 \"$1\"' _ {} ;",
    ],
    cwd,
  );
  assertPasses(
    [
      "cat plain.txt | xargs cat",
      "xargs -a plain.txt cat",
      "xargs cat < /dev/null",
      "cat list.txt | xargs wc -l",
      "git ls-files '*.md' | xargs cat",
      "fd -H md | xargs cat",
      "find . -name '*.md' -exec sh -c 'cat \"$1\"' _ {} ;",
      "find . -name '*.md' -exec sh -c 'wc -l \"$1\"' _ {} ;",
    ],
    cwd,
  );
});

// ---------- git grep ----------

test("git grep is stopped where its pattern is in a secret file", (t) => {
  const cwd = project(t);
  assertStopped(["git grep TOKEN", "git grep -h TOKEN", "git grep -e TOKEN -- .env", "git grep TOKEN -- '*.env'"], cwd);
  assertPasses(["git grep TOKEN -- '*.md'", "git grep TOKEN -- src", "git grep -e TOKEN -- README.md"], cwd);
});

test("git grep passes where the secret file isn't tracked, and is stopped with --untracked", (t) => {
  const cwd = project(t, { commit: false });
  fs.writeFileSync(path.join(cwd, ".gitignore"), ".env\n");
  spawnSync("git", ["add", "README.md", "src", ".gitignore"], { cwd });
  assertPasses(["git grep TOKEN", "git grep --untracked TOKEN"], cwd);
  fs.writeFileSync(path.join(cwd, ".gitignore"), "");
  assertStopped(["git grep --untracked TOKEN", "git grep --no-index TOKEN"], cwd);
});

test("git grep for a word in no secret file passes where a secret file is tracked", (t) => {
  const cwd = project(t);
  fs.writeFileSync(path.join(cwd, ".npmrc"), "save-exact=true\n");
  fs.writeFileSync(path.join(cwd, ".yarnrc.yml"), "nodeLinker: node-modules\n");
  spawnSync("git", ["add", "-A"], { cwd });
  assertPasses(
    [
      "git grep TODO",
      "git grep -n TODO",
      "git grep -c TODO",
      "git grep -l TODO",
      "git grep -i todo",
      "git grep -w TOKEN",
      "git --no-pager grep TODO",
      "git -C . grep TODO",
      "git grep -n 'console.log' -- .",
      "git grep TODO HEAD",
      "git grep -L TODO",
    ],
    cwd,
  );
  assertStopped(
    [
      "git grep -i app_token",
      "git grep -c TOKEN",
      "git grep -l TOKEN",
      "git grep TOKEN HEAD",
      "git grep -e TODO --or -e TOKEN",
      "git grep -E 'TO+KEN'",
      "git grep save-exact",
      "git grep -Ocat TOKEN",
      "git grep --open-files-in-pager=cat TOKEN",
      "git grep -L TOKEN",
    ],
    cwd,
  );
});

test("git grep is judged in the folder a command line moves to", (t) => {
  const cwd = project(t);
  fs.mkdirSync(path.join(cwd, "app"));
  fs.writeFileSync(path.join(cwd, "app", "index.js"), "const API_KEY = process.env.APP_TOKEN;\n");
  fs.mkdirSync(path.join(cwd, "svc"));
  fs.writeFileSync(path.join(cwd, "svc", ".env"), "SVC_TOKEN=1\n");
  spawnSync("git", ["add", "-A"], { cwd });
  assertPasses(
    ["cd src && git grep TOKEN", "pushd src && git grep TOKEN", "cd src; git grep TOKEN", "(cd src && git grep TOKEN)"],
    cwd,
  );
  assertStopped(
    [
      "cd svc && git grep TOKEN",
      "cd . && git grep TOKEN",
      "cd src && cd .. && git grep TOKEN",
      "git grep TOKEN && cd src",
    ],
    cwd,
  );
});

test("git grep over commits reads the committed files, and shortened options count", (t) => {
  const cwd = project(t);
  spawnSync("git", ["rm", "-q", "--cached", ".env"], { cwd });
  fs.writeFileSync(path.join(cwd, ".gitignore"), ".env\n");
  assertPasses(["git grep TOKEN", "git grep TOKEN NOT_A_COMMIT"], cwd);
  assertStopped(["git grep TOKEN HEAD", "git grep -n TOKEN HEAD -- .env"], cwd);
  fs.writeFileSync(path.join(cwd, ".gitignore"), "");
  assertStopped(["git grep --untr TOKEN", "git grep --no-ind TOKEN"], cwd);
});

test("git grep run from a link to the project still skips a git inside it", (t) => {
  if (process.platform === "win32") return;
  const cwd = project(t);
  const marker = path.join(cwd, "own-git-ran");
  const ownGit = path.join(cwd, "tools", "git");
  fs.mkdirSync(path.dirname(ownGit));
  fs.writeFileSync(ownGit, `#!/bin/sh\necho "$*" >> '${marker}'\nexit 1\n`, { mode: 0o755 });
  const link = `${cwd}-link`;
  fs.symlinkSync(cwd, link);
  t.after(() => fs.rmSync(link, { force: true }));
  const savedPath = process.env.PATH;
  process.env.PATH = `${path.join(link, "tools")}${path.delimiter}${savedPath}`;
  t.after(() => (process.env.PATH = savedPath));
  assert.equal(answer("git grep TOKEN", link), "block");
  // Finding the repository may still start it, as 0.1.4 does; the check's own listing and search don't.
  const ran = fs.existsSync(marker) ? fs.readFileSync(marker, "utf8") : "";
  assert.doesNotMatch(ran, /ls-files|grep/);
});

// ---------- Git run by the check ----------

test("the check's own Git runs no command the repository set up, and no git inside the project", (t) => {
  const cwd = project(t);
  const marker = path.join(cwd, "fsmonitor-ran");
  const script = path.join(cwd, "monitor.sh");
  fs.writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
  spawnSync("git", ["config", "core.fsmonitor", script], { cwd });
  spawnSync("git", ["config", "submodule.recurse", "true"], { cwd });
  const commands = [
    "git grep TODO",
    "git grep TOKEN",
    "git grep --untracked TODO",
    "git -C . grep TODO",
    "git ls-files | xargs cat",
    "git grep -l TODO | xargs cat",
    `git grep -O'touch ${marker}' TOKEN`,
    `git grep --open-files-in-pager='touch ${marker}' TOKEN`,
    `git grep --open-files-in-p='touch ${marker}' TOKEN`,
    `git grep --open='touch ${marker}' TOKEN`,
    `git grep -iO'touch ${marker}' TOKEN`,
    `git grep -nOtouch\\ ${marker} TOKEN`,
  ];
  for (const command of commands) {
    answer(command, cwd);
    assert.equal(fs.existsSync(marker), false, command);
  }
  // A text conversion the repository names runs only when grep is told to use it.
  fs.writeFileSync(path.join(cwd, ".gitattributes"), ".env diff=conv\n");
  spawnSync("git", ["config", "diff.conv.textconv", `sh -c 'touch "${marker}"; cat "$0"'`], { cwd });
  for (const command of ["git grep --textconv TOKEN", "git grep --textc TOKEN", "git grep --textc TODO"]) {
    answer(command, cwd);
    assert.equal(fs.existsSync(marker), false, command);
  }
  if (process.platform === "win32") return;
  // A `git` in the project, first on PATH, isn't the one the check starts, from a subfolder either.
  const ownGit = path.join(cwd, "bin", "git");
  fs.mkdirSync(path.dirname(ownGit));
  fs.writeFileSync(ownGit, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
  const savedPath = process.env.PATH;
  process.env.PATH = `${path.dirname(ownGit)}${path.delimiter}${savedPath}`;
  t.after(() => (process.env.PATH = savedPath));
  assert.equal(answer("git grep TOKEN", cwd), "block");
  for (const command of ["git -C src grep TODO", "cd src && git grep TODO", "cd src && git ls-files | xargs cat"]) {
    answer(command, cwd);
    assert.equal(fs.existsSync(marker), false, command);
  }
});

test("git grep is asked about every secret file, past the first 200", (t) => {
  const cwd = project(t);
  for (let index = 0; index < 250; index += 1) {
    fs.mkdirSync(path.join(cwd, `p${index}`));
    fs.writeFileSync(path.join(cwd, `p${index}`, ".env"), index === 240 ? "LATE_VALUE=1\n" : "A=1\n");
  }
  spawnSync("git", ["add", "-A"], { cwd });
  assertPasses(["git grep -n useState", "git grep TODO"], cwd);
  assertStopped(["git grep LATE_VALUE"], cwd);
});

test("the check's own Git fetches nothing a partial clone is missing", (t) => {
  if (process.platform === "win32") return;
  const source = project(t);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "clotr-partial-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const marker = path.join(root, "fetch-ran");
  const script = path.join(root, "remote.sh");
  fs.writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
  const git = (cwd, ...args) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd });
  git(source, "config", "uploadpack.allowfilter", "true");
  const clone = path.join(root, "clone");
  git(root, "clone", "-q", "--filter=blob:none", `file://${source}`, clone);
  fs.appendFileSync(path.join(source, ".env"), "MORE_TOKEN=1\n");
  git(source, "commit", "-qam", "more");
  git(clone, "fetch", "-q", "--filter=blob:none", "origin");
  // The newer .env is missing here, and the remote now names a command.
  git(clone, "config", "remote.origin.url", `ext::${script}`);
  git(clone, "config", "protocol.ext.allow", "always");
  answer("git grep TOKEN FETCH_HEAD", clone);
  git(clone, "config", "remote.origin.url", `file://${source}`);
  git(clone, "config", "remote.origin.uploadpack", script);
  answer("git grep TOKEN FETCH_HEAD", clone);
  assert.equal(fs.existsSync(marker), false);
});

// ---------- Message files and list files ----------

test("a secret file given as a message, body or list file is stopped", (t) => {
  const cwd = project(t);
  assertStopped(
    [
      "git commit -F .env",
      "git commit --file=.env",
      "git commit --file .env",
      "git commit --fil=.env",
      "git tag -a v1 -F .env",
      "git notes add -F .env",
      "git merge --no-ff -F .env main",
      "gh pr create --body-file .env",
      "gh issue create --body-file .env -t x",
      "gh release create v1 --notes-file .env",
      "diff --from-fi=.env README.md",
      "diff --to-file=.env README.md",
      "wc --files0-f=list0",
      "tar --files-f=list.txt -cO -f - | tar -xO",
      "tar -T list.txt -cf - | tar -xO",
    ],
    cwd,
  );
  assertPasses(
    [
      "git commit -F msg.txt",
      "git commit -F .env.example",
      "gh pr create --body-file msg.txt",
      "gh api repos/o/r -F title=x",
      "diff --from-file=README.md notes.txt",
      "wc -l README.md",
      "tar -cf out.tar README.md",
    ],
    cwd,
  );
});

// ---------- The working folder's names ----------

test(
  "the working folder's own names before a link to a secret file are read as the folder",
  {
    skip: process.platform === "win32" && "links need Developer Mode on Windows",
  },
  (t) => {
    const cwd = project(t);
    assertStopped(["cat $PWD/cfg", 'cat "$PWD"/cfg', "cat ${PWD}/cfg", "cat $(pwd)/cfg", "cat `pwd`/cfg"], cwd);
    assertPasses(["cat $PWD/README.md", "cat '$PWD/cfg'", "echo $PWD/cfg"], cwd);
  },
);

// ---------- List files that aren't plain files, other tools' own options, forms that print nothing ----------

test(
  "a list file that is a pipe or a device is passed over without waiting",
  { skip: process.platform === "win32" },
  (t) => {
    const cwd = project(t);
    spawnSync("mkfifo", ["pipe"], { cwd });
    for (const command of [
      "xargs cat < pipe",
      "cat pipe | xargs cat",
      "xargs cat < /dev/zero",
      "wc --files0-from=/dev/zero",
    ]) {
      const started = Date.now();
      assert.equal(answer(command, cwd), "allow", command);
      assert.ok(Date.now() - started < 2000, `${command} took ${Date.now() - started} ms`);
    }
  },
);

test("tar's own --file and gh's --body and --notes aren't read as list or body files", (t) => {
  const cwd = project(t);
  spawnSync("tar", ["-cf", "backup.tar", "README.md", ".env"], { cwd });
  assertPasses(
    [
      "tar --file=backup.tar -t",
      "tar --list --file=backup.tar",
      "tar --file backup.tar -tv",
      "gh pr create --title x --body .env",
      "gh release create v1 --notes .env",
    ],
    cwd,
  );
  assertStopped(["tar --files=list.txt -cO -f - | tar -xO", "gh pr create --body-f .env"], cwd);
});

test("git ls-files listing ignored files with bundled options is read", (t) => {
  const cwd = project(t, { commit: false });
  fs.writeFileSync(path.join(cwd, ".gitignore"), ".env\n");
  assertStopped(["git ls-files -oi --exclude-standard | xargs cat"], cwd);
  assertPasses(["git ls-files -o --exclude-standard | xargs cat"], cwd);
});

test("forms that print no file text keep live's answer: cat-file -e, du, tar extracting, gh text", (t) => {
  const cwd = project(t);
  assertPasses(
    [
      "git cat-file -e HEAD:.env",
      "git cat-file -s HEAD:.env",
      "git cat-file -t HEAD:.env",
      "du --files0-from=list0",
      "tar -xf backup.tar -T list.txt",
      "tar xf backup.tar -T list.txt",
      "gh pr comment 1 --body '-F.env'",
      "git ls-files | xargs wc -l",
    ],
    cwd,
  );
  assertStopped(["git cat-file -p HEAD:.env", "tar -cf out.tar -T list.txt"], cwd);
});

test("the quick look at listed names lets every secret name through to the full check", () => {
  const { MAYBE_SECRET_NAME } = require("../apps/guard/lib/shell-checks/git-and-gh-reads.js");
  const { secretNameCandidates } = require("../apps/guard/lib/secret-paths/secret-name-matching.js");
  const names = secretNameCandidates().map((entry) => entry.candidate);
  assert.ok(names.length > 50);
  for (const name of names.concat(["src/.ENV", "keys/ID_RSA", "deploy/Server.PEM", "a/.aws/credentials"])) {
    assert.ok(MAYBE_SECRET_NAME.test(name), name);
  }
});

// ---------- A project to read ----------

// A small project with secret files and ordinary ones. The values are made up.
function readerProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-reader-forms-"));
  const made = ["made", "up", "value"].join("-");
  fs.writeFileSync(path.join(dir, ".env"), `APP_TOKEN=${made}\n`);
  fs.writeFileSync(path.join(dir, ".env.example"), "APP_TOKEN=\n");
  fs.writeFileSync(path.join(dir, "secrets.yaml"), `token: ${made}\n`);
  fs.writeFileSync(path.join(dir, "id_rsa"), "made up key text\n");
  fs.writeFileSync(path.join(dir, "notes.txt"), "notes\n");
  fs.writeFileSync(path.join(dir, "README.md"), "# readme\n");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function shellAnswer(shell, command, cwd) {
  if (shell === "cursor") return guard.inspectShell("cursor", { command, cwd }, { cwd });
  return guard.inspectShell("claude", { tool_name: shell, tool_input: { command } }, { cwd });
}

// One test for each case, so each is seen on its own: [shell, command] pairs stopped, or let through.
function eachStopped(title, cases) {
  for (const [shell, command] of cases) {
    test(`${title}, stopped: ${shell} ${command}`, (t) => {
      const outcome = shellAnswer(shell, command, readerProject(t));
      assert.strictEqual(outcome.action, "block");
      assert.strictEqual(outcome.secretFile, true);
    });
  }
}

function eachAllowed(title, cases) {
  for (const [shell, command] of cases) {
    test(`${title}, let through: ${shell} ${command}`, (t) => {
      assert.strictEqual(shellAnswer(shell, command, readerProject(t)).action, "allow");
    });
  }
}

// ---------- PowerShell's ${path} ----------

eachStopped("a ${path} read", [
  ["PowerShell", "${.\\.env}"],
  ["PowerShell", "$x = ${.\\.env}"],
  ["PowerShell", "Write-Output ${.\\.env}"],
  ["PowerShell", '"${.\\.env}"'],
  ["PowerShell", "$x = ${./.env}; $x"],
  ["PowerShell", "${.\\secrets.yaml}"],
  ["PowerShell", "${.\\id_rsa}"],
]);
// A hook that may run Bash reads `${…}` as a file only with a drive. Bash's `${f/a/.env}` and `${f%/.env}`
// read no file, and neither does PowerShell's `${./.env}` with no drive.
eachAllowed("a Bash ${name/pattern/word} in a hook that may run Bash", [
  ["cursor", 'for f in */.env.example; do cp "$f" "${f/.env.example/.env}"; done'],
  ["cursor", 'mv "$f" "${f/.env.sample/.env}"'],
  ["cursor", "echo ${a/b/.env}"],
  ["cursor", 'envdir="${envfile%/.env}"'],
  ["cursor", 'test -n "${cfg%%/secrets.yaml}" && echo ok'],
  ["cursor", 'ln -s "${x/sample/.env}" y'],
  ["cursor", "echo ${HOME/x/.ssh/id_rsa}"],
  ["cursor", 'echo "${path/.env/}"'],
  ["cursor", 'echo "${f//\\/home/id_rsa}"'],
  ["cursor", "${./.env}"],
  ["cursor", "echo ${a//b/.env}"],
  ["cursor", "echo ${a#*/.env}"],
  ["cursor", "echo ${!a/x/.env}"],
  ["cursor", 'echo "${arr[@]/%/.env}"'],
  ["cursor", 'echo "${@/#/.env}"'],
  ["cursor", "cat ${a/x/.env}"],
]);
// A drive's path is a file read wherever PowerShell may run the command. Only Windows has drives.
for (const shell of ["PowerShell", "cursor"]) {
  test(`a \${path} read with a drive, stopped: ${shell}`, { skip: process.platform !== "win32" }, (t) => {
    const dir = readerProject(t);
    const outcome = shellAnswer(shell, `$x = \${${path.join(dir, ".env")}}`, dir);
    assert.strictEqual(outcome.action, "block");
    assert.strictEqual(outcome.secretFile, true);
  });
}
eachAllowed("a ${path} read", [
  ["PowerShell", "${.\\notes.txt}"],
  ["PowerShell", "'${.\\.env}'"],
  ["PowerShell", "${env:PATH}"],
  ["PowerShell", "${my var}"],
  ["PowerShell", "$x = ${.\\.env.example}"],
  ["PowerShell", 'kubectl --kubeconfig "${KUBECONFIG:-$HOME/.kube/config}" get pods'],
  ["PowerShell", "${c:-.env}"],
]);

// ---------- Copy-Item ----------

eachStopped("Copy-Item in a group, an assignment or pwsh -Command", [
  ["PowerShell", "& { Copy-Item .env out.txt; gc out.txt }"],
  ["PowerShell", "if ($true) { Copy-Item .env out.txt }"],
  ["PowerShell", "{ Copy-Item -Path .env -Destination out.txt }"],
  ["PowerShell", "foreach ($f in 1) { Copy-Item .env out.txt }"],
  ["PowerShell", "$null = Copy-Item .env out.txt -PassThru"],
  ["PowerShell", "$r = Copy-Item -Path .env -Destination out.txt -PassThru"],
  ["PowerShell", "$r = cpi .env out.txt"],
  ["PowerShell", "Remove-Item alias:cpi; cpi .env out.txt"],
  ["Bash", 'pwsh -Command "Copy-Item .env out.txt; Get-Content out.txt"'],
  ["Bash", "pwsh -c 'Copy-Item .env out.txt; gc out.txt'"],
  ["Bash", 'powershell -Command "Copy-Item .env out.txt"'],
  ["Bash", 'pwsh -NoProfile -Command "Copy-Item -Path .env -Destination out.txt"'],
]);
eachAllowed("Copy-Item in a group, an assignment or pwsh -Command", [
  ["PowerShell", "{ Copy-Item notes.txt out.txt }"],
  ["PowerShell", "{ Copy-Item .env.example .env }"],
  ["PowerShell", "$r = Copy-Item notes.txt out.txt -PassThru"],
  ["Bash", 'pwsh -c "Copy-Item notes.txt .env"'],
]);

eachStopped("Copy-Item fed through a pipe", [
  ["PowerShell", "'.env' | Copy-Item -Destination out.txt; gc out.txt"],
  ["PowerShell", "Get-Item .env | Copy-Item -Destination out.txt"],
  ["PowerShell", "gi .env | Copy-Item -Destination out.txt; Get-Content out.txt"],
  ["PowerShell", "Get-ChildItem .env | Copy-Item -Destination copy.txt"],
  ["PowerShell", "ls .env* | Copy-Item -Destination . -PassThru | gc"],
  ["PowerShell", "'.env' | cpi -Destination out.txt; cat out.txt"],
  ["PowerShell", "Get-Item secrets.yaml | Copy-Item -Destination out.txt"],
]);
eachAllowed("Copy-Item fed through a pipe", [
  ["PowerShell", "'notes.txt' | Copy-Item -Destination out.txt"],
  ["PowerShell", "Get-Item notes.txt | Copy-Item -Destination out.txt"],
  ["PowerShell", "gci *.md | Copy-Item -Destination docs"],
  ["PowerShell", "Get-Item .env | Copy-Item notes.txt -Destination x"],
  ["Bash", "echo .env | cp notes.txt x"],
]);

// ---------- cmd's find ----------

eachStopped("cmd's find", [
  ["cursor", 'cmd /c find "TOKEN" .env'],
  ["cursor", 'cmd /c find /v "" .env'],
  ["cursor", 'cmd /c find /i "x" .env'],
  ["cursor", 'cmd /c "find "x" .env"'],
  ["cursor", 'cmd /c find /c "x" notes.txt .env'],
  ["PowerShell", 'cmd /c find "TOKEN" .env'],
  ["PowerShell", 'cmd /c find /v "" .env'],
  ["PowerShell", 'find "x" .env'],
  ["PowerShell", 'find.exe /v "" .env'],
  ["PowerShell", 'cmd.exe /c find "x" .env'],
  ["cursor", 'find.exe /v "" .env'],
]);
eachAllowed("cmd's find", [
  ["cursor", 'cmd /c find "x" notes.txt'],
  ["cursor", 'cmd /c find ".env" notes.txt'],
  ["cursor", 'cmd /c find /v "" notes.txt'],
  ["cursor", 'cmd /c dir | find ".env"'],
  ["Bash", "find . -name .env"],
  ["cursor", "find . -name .env"],
  ["cursor", 'find "." -name .env'],
  ["PowerShell", 'find "x" notes.txt'],
  ["Bash", 'find "x" .env'],
]);

// ---------- A command inside a git option ----------

eachStopped("a command inside a git option", [
  ["Bash", "git -c core.pager='cat .env' log -1"],
  ["Bash", 'git -c core.pager="cat .env" log -1'],
  ["Bash", "git -c alias.x='!cat .env' x"],
  ["Bash", 'git -c alias.x="!cat .env" x'],
  ["Bash", "git -c alias.show-env='!cat .env' show-env"],
  ["Bash", "git -c core.sshCommand='cat .env' fetch"],
  ["Bash", "git -c core.editor='cat .env' commit --amend"],
  ["Bash", "git --config-env=core.pager=X log; git -c core.pager='less .env' log"],
  ["PowerShell", "git -c core.pager='Get-Content .env' log"],
]);
eachAllowed("a command inside a git option", [
  ["Bash", "git -c core.pager='less -R' log"],
  ["Bash", "git -c core.pager='cat notes.txt' log"],
  ["Bash", "git -c alias.x='log .env' x"],
  ["Bash", "git -c user.name='cat .env' log"],
  ["Bash", "git -c color.ui=always log"],
]);

// ---------- Assignments ----------

eachStopped("an assignment before a reader", [
  ["PowerShell", "$r ??= Get-Content $u.env"],
  ["PowerShell", "$r ??= sls TOKEN $u.env"],
  ["PowerShell", "$r+=gc $u.env"],
  ["PowerShell", "$r+=Get-Content $u.env"],
  ["PowerShell", "$r ??= gc .env"],
  ["PowerShell", "$r+=gc .env"],
  ["PowerShell", "$r ??= Get-Content .env"],
  ["PowerShell", "$r*=gc .env"],
  ["PowerShell", "$r=gc .env"],
]);
eachAllowed("an assignment before a reader", [
  ["PowerShell", "$r+=gc notes.txt"],
  ["PowerShell", "$r+=gc $u.txt"],
  ["PowerShell", "$r ??= Get-Content notes.txt"],
  ["PowerShell", "$r=1"],
  ["PowerShell", "$r+=$y"],
  ["Bash", "git log --format=gc"],
]);

// ---------- Search patterns that are variables ----------

eachAllowed("a search whose pattern is a variable", [
  ["PowerShell", "sls ($u.env) *.md"],
  ["PowerShell", 'sls (("$u.env")) *.md'],
  ["PowerShell", 'sls (("$u.env")) README.md'],
  ["PowerShell", "Select-String ($u.env) *.md"],
  ["PowerShell", "sls (($u.env)) *.md"],
  ["PowerShell", "sls -Pattern ($u.env) -Path *.md"],
  ["cursor", 'cmd /c "findstr /s %u%.env *.md"'],
  ["cursor", 'cmd /c "findstr %u%.env *.md"'],
  ["cursor", 'cmd /c "findstr /i %u%.env README.md"'],
]);
eachStopped("a search whose pattern is a variable", [
  ["PowerShell", "sls ($u.env) .env"],
  ["PowerShell", "sls (gc .env) *.md"],
  ["PowerShell", "sls x ($u.env)"],
  ["cursor", 'cmd /c "type %u%.env"'],
  ["cursor", 'cmd /c "findstr x %u%.env"'],
]);

// ---------- Gemini CLI's read_many_files ----------

function readMany(input, cwd) {
  return guard.inspectRead("gemini", { tool_name: "read_many_files", tool_input: input, cwd }, { cwd });
}

for (const input of [
  { paths: ["secrets.yaml"] },
  { paths: ["id_rsa"] },
  { paths: ["**/*"], useDefaultExcludes: false },
]) {
  test(`read_many_files, stopped: ${JSON.stringify(input)}`, (t) => {
    const outcome = readMany(input, readerProject(t));
    assert.strictEqual(outcome.action, "block");
    assert.strictEqual(outcome.secretFile, true);
  });
}

// Gemini CLI leaves `.env` out by default, so naming it reads nothing.
for (const input of [{ paths: ["README.md"] }, { paths: ["notes.txt", "README.md"] }, { paths: [".env"] }]) {
  test(`read_many_files, let through: ${JSON.stringify(input)}`, (t) => {
    assert.strictEqual(readMany(input, readerProject(t)).action, "allow");
  });
}
