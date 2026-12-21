// Harmless searches and copies near a secret file run, each beside a near twin that reads one and is
// stopped. Every value is made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// Guard loads the engine from its own bundle; build it here when it's missing.
const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.strictEqual(built.status, 0, built.stderr);
}
const { quotedSeparatorShell } = require("./guard-shell.js");

// ---------- The project ----------

const SECRET_FILES = {
  ".env": "API_KEY=made-up-value-for-tests\n",
  id_rsa: "-----BEGIN OPENSSH PRIVATE KEY-----\nmadeup\n-----END OPENSSH PRIVATE KEY-----\n",
  "credentials.json": '{"client_secret": "made-up"}\n',
};

const ORDINARY_FILES = {
  "README.md": "# demo\nTODO: write\n",
  "config.json": '{"port": 3000}\n',
  ".env.example": "API_KEY=\n",
  "list.txt": "README.md\nconfig.json\n",
  "list-with-secret.txt": "README.md\n.env\n",
  "exclude-plus.txt": "+ README.md\n- *\n",
  "list-nul.txt": "README.md\0.env\0",
  "list-cr.txt": "README.md\r.env\n",
  "src/a.js": "const x = 1;\n",
  "src/b.ts": "export const y = 2;\n",
  "src/env.go": "package env\n",
  "out/.keep": "",
};

function project(t, { secrets = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-harmless-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = secrets ? { ...ORDINARY_FILES, ...SECRET_FILES } : ORDINARY_FILES;
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

// Each [command, tool] gets the answer it should, as "allow" or "block".
function assertAnswers(root, cases, action) {
  const shell = quotedSeparatorShell(root);
  for (const [command, toolName] of cases) {
    assert.equal(shell(command, toolName).action, action, `${toolName} ${JSON.stringify(command)}`);
  }
}

// ---------- Container files ----------

test("a folder mount gives the container a working folder, a file mount can give it a secret", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ['docker run --rm -v "$PWD:/app" node:20 npm test', "Bash"],
      ['docker run --rm \\\n  -v "$PWD:/app" \\\n  node:20 npm test', "Bash"],
      ['docker run --volume="$PWD:/workspace:ro" node:20 npm test', "Bash"],
      ['podman run --volume "$PWD:/src" node:20 npm test', "Bash"],
    ],
    "allow",
  );
  assertAnswers(
    root,
    [
      ['docker run -v "$PWD/.env:/app/.env" node:20 npm test', "Bash"],
      ['docker run --volume="$PWD/.env:/config:ro" node:20 npm test', "Bash"],
      ['docker run --mount "type=bind,src=$PWD/.env,dst=/config" node:20 npm test', "Bash"],
      ['docker run --rm -v "$PWD:/app" -v "./.env:/config" node:20 npm test', "Bash"],
      ['docker run -v "$PWD:/app" node:20 cat /app/.env', "Bash"],
      ['docker run -v "$PWD:/app" node:20 npm test; cat .env', "Bash"],
      ['docker run -v "$PWD:/app" -e "password=/app" node:20 npm test', "Bash"],
      ['echo "$PWD:/app"', "Bash"],
    ],
    "block",
  );
});

test("a container copy reads the local source and leaves the destination alone", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ["docker cp .env demo:/app/", "Bash"],
      ["docker container cp -L .env demo:/app/config", "Bash"],
      ["podman cp id_rsa demo:/cfg", "Bash"],
    ],
    "block",
  );
  assertAnswers(
    root,
    [
      ["docker cp README.md demo:/app/.env", "Bash"],
      ["docker cp demo:/app/notes.txt .env", "Bash"],
    ],
    "allow",
  );
});

// ---------- Quoted pipes and brackets in a search ----------

test("a search with a quoted | or ) in its pattern reads only the folder it names", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ["grep -rn 'a|b' src", "Bash"],
      ['grep -rn "(a|b)" src', "Bash"],
      ["grep -rn 'a)' src", "Bash"],
      ["grep -rnE 'TODO|FIXME' src", "Bash"],
      ["grep -r -n -e 'a|b' src docs", "Bash"],
      ["rg 'TODO|FIXME' src", "Bash"],
      ["rg -n 'process\\.env\\.(API_KEY|TOKEN)' src", "Bash"],
      ["grep -rn 'a|b' src | head -20", "Bash"],
      ["echo $(grep -rn 'a|b' src)", "Bash"],
      ["grep -rn 'a|b' src", "Cursor"],
      ["grep -rnE '^(foo|bar)' src", "Cursor"],
    ],
    "allow",
  );
  assertAnswers(
    root,
    [
      // The whole folder, a secret file named outright, and a reader the shell runs inside double quotes.
      ["grep -rn 'a|b' .", "Bash"],
      ["rg 'a|b'", "Bash"],
      ["grep -rn 'a|b' src .env", "Bash"],
      ['grep -rn "a|$(cat .env)" src', "Bash"],
      ["grep -rn 'a|b' src; cat .env", "Bash"],
      // cmd, which may run a Cursor command, doesn't quote with `'`: with a `^` in it, or where the split
      // would start a program that prints what the search found.
      ["grep -rn 'a|b' src ^& echo", "Cursor"],
      ["grep -rnE '?=|findstr /v /c:' /i", "Cursor"],
      ["grep -rn 'foo|bar|baz' src", "Cursor"],
      ["rg 'a|b&type;.env&' src", "Cursor"],
    ],
    "block",
  );
});

test("a quoted | or ) search of the working folder written as a substitution still stops", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ["grep -rn 'TODO|FIXME' $PWD", "Bash"],
      ["grep -rn 'TODO|FIXME' ${PWD}", "Bash"],
      ["grep -rn 'TODO|FIXME' $(pwd)", "Bash"],
      ["grep -rn 'TODO|FIXME' $(pwd)/", "Bash"],
      ["grep -rn 'TODO|FIXME' \"$(pwd)\"", "Bash"],
      ["grep -rn 'TODO|FIXME' \"$PWD\"", "Bash"],
      ["grep -rn 'TODO|FIXME' `pwd`", "Bash"],
      ["grep -rn 'TODO|FIXME' $(git rev-parse --show-toplevel)", "Bash"],
      ["rg 'a(b)' $(pwd)", "Bash"],
      ["grep -rn 'a|b' src $(pwd)", "Bash"],
      ["grep -rn 'a|b' src `echo .`", "Bash"],
      ["grep -rnE 'a|b' src `ls`", "Bash"],
      ["rg 'a|b' $PWD", "PowerShell"],
      ["rg 'a|b' (Get-Location)", "PowerShell"],
      ["rg 'a|b' (Get-Location).Path", "PowerShell"],
      ["grep -rn 'a|b' (pwd)", "PowerShell"],
      ["rg 'a|b' $pwd.Path", "PowerShell"],
      ["rg 'a|b' $PWD", "Cursor"],
      ["rg 'a|b' $(pwd)", "Cursor"],
      ["rg 'a|b' %CD%", "Cursor"],
      ['rg "a|b" "%CD%"', "Cursor"],
      // A brace list or cmd's delayed `!CD!` is filled in by the shell too.
      ["grep -rn 'a|b' {src,.env}", "Bash"],
      ["grep -rn 'a|b' {.,src}", "Bash"],
      ["grep -rn 'a|b' src{,/..}", "Bash"],
      ["rg 'a|b' {src,.}", "PowerShell"],
      ['rg "a|b" {src,.}', "Cursor"],
      ['rg "a|b" !CD!', "Cursor"],
    ],
    "block",
  );
  // A named folder with no secret file still runs.
  assertAnswers(
    root,
    [
      ["grep -rn 'TODO|FIXME' src", "Bash"],
      ["rg 'a|b' src", "PowerShell"],
      ["rg 'a|b' src", "Cursor"],
    ],
    "allow",
  );
});

test("a quoted | or ) search of a folder named by a tilde still stops", (t) => {
  const root = project(t);
  // `~-` is the folder before the last `cd`, here the project that holds .env.
  assertAnswers(
    root,
    [
      ["cd src && grep -rn 'a|b' ~-", "Bash"],
      ["cd docs && rg 'API_KEY|TOKEN' ~-", "Bash"],
      ["cd src; grep -rn 'a|b' ~-/", "Bash"],
      ["cd src && grep -rln 'a|b' ~- | head", "Bash"],
      ["cd src && grep -rn 'a|b' ~- --include=*.js", "Bash"],
      ["grep -rn 'TODO|FIXME' ~-", "Bash"],
      ["grep -rn 'a|b' src ~-", "Bash"],
      ["grep -rn 'a|b' src\t~-", "Bash"],
      ["grep -rn 'a|b' ~+", "Bash"],
      ["grep -rn 'a|b' ~-0", "Bash"],
      ["grep -rn 'a(b)' ~0", "Bash"],
    ],
    "block",
  );
  // A `~` inside quotes or inside a word is a plain letter.
  assertAnswers(
    root,
    [
      ["grep -rn 'a|b' \"~-\"", "Bash"],
      ["grep -rn 'a|b' src/~x", "Bash"],
      ["grep -rn 'a|b' src --label=~-", "Bash"],
    ],
    "allow",
  );
});

test("a quoted | or ) search reads a file named in an option's = form", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ["grep -rn 'a|b' --file=.env src", "Bash"],
      ["grep -rn 'a|b' src --file=.env", "Bash"],
      ["grep -rln 'a|b' --exclude-from=.env src", "Bash"],
      ["grep -rn 'a|b' --exclude-f=.env src", "Bash"],
      ["grep -rn 'a|b' --file='.env' src", "Bash"],
      ['grep -rn "a)b" --file=credentials.json src', "Bash"],
      ["grep -rn 'a|b' --file=id_rsa src", "Bash"],
      ["rg 'a|b' --ignore-file=.env src", "Bash"],
      ["rg -n 'a|b' src --ignore-file=./.env", "Bash"],
      ["rg 'a|b' --file=.env src", "Bash"],
      // The short option with its value in the same word.
      ["grep -rn 'a|b' -f.env src", "Bash"],
      ["grep -rn 'a|b' -rnf.env src", "Bash"],
      ["rg 'a|b' -f.env src", "Bash"],
      ["grep -rn 'a|b' -5f.env src", "Bash"],
      ["grep -rn 'a|b' -rn5f.env src", "Bash"],
      // The shell drops quotes inside the word.
      ["grep -rn 'a|b' --file=.e\"nv\" src", "Bash"],
      ["grep -rn 'a|b' --file=\"\".env src", "Bash"],
      ["grep -rn 'a|b' \"--file=.env\" src", "Bash"],
      ["grep -rn 'a|b' '--file=.env' src", "Bash"],
      ["rg 'a|b' --ignore-file=.e\"nv\" src", "Bash"],
      ["grep -rn 'a|b' -f.e'nv' src", "Bash"],
    ],
    "block",
  );
  // Ordinary files and options that don't name a file to read still run.
  assertAnswers(
    root,
    [
      ["grep -rn 'a|b' --file=.env.example src", "Bash"],
      ["rg 'a|b' --ignore-file=.gitignore src", "Bash"],
      ["grep -rn 'a|b' --exclude=.env src", "Bash"],
      ["grep -rn 'a|b' --include=*.ts src", "Bash"],
      ["grep -rn 'a|b' -e.env src", "Bash"],
      ["grep -rn 'a|b' -m1 src", "Bash"],
    ],
    "allow",
  );
});

// ---------- A quoted pattern that starts with ^- ----------

// The shell strips the quotes, so a quoted word that starts with `-` is still an option to grep and rg. A
// pattern that starts with `^`, like a markdown list item `^- `, never is.
function markdownProject(t) {
  const root = project(t);
  fs.mkdirSync(path.join(root, "docs"));
  fs.writeFileSync(path.join(root, "docs", "tasks.md"), "- [ ] write\n- [x] test\n");
  return root;
}

test("a quoted | search for markdown list items in a named folder runs", (t) => {
  const root = markdownProject(t);
  const searches = [
    "grep -rn '^- \\[ \\]|^- \\[x\\]' docs",
    "rg '^- \\[ \\]|^- \\[x\\]' docs",
    "grep -rnE '^- \\[ \\]|^- \\[x\\]' docs",
    "grep -rn '^- TODO|^- FIXME' docs",
    "rg '^- TODO|^- FIXME' docs",
    "grep -rnE '^- TODO|^- FIXME' docs",
    "grep -rn '^- x|y' docs",
    "rg '^- x|y' docs",
    "grep -rnE '^- x|y' docs",
    "grep -rn '^- \\[ \\]|y' docs",
    "rg '^- \\[ \\]|y' docs",
    "grep -rnE '^- \\[ \\]|y' docs",
    "grep -rn '^- (a|b)' docs",
    "rg '^- (a|b)' docs",
    "grep -rnE '^- (a|b)' docs",
    "grep -rni '^- note|^- step' src docs",
    "rg -n '^- fix|task' docs/",
    "rg -i '^- done|^- item' src",
    "grep -rn '^- TODO|FIXME' -- docs",
    "rg -uu '^- a|b' docs",
    "grep -rn '^- a)' docs",
  ];
  assertAnswers(
    root,
    searches.map((command) => [command, "Bash"]),
    "allow",
  );
  assertAnswers(
    root,
    [
      ["grep -rn '^- \\[ \\]|^- \\[x\\]' docs", "PowerShell"],
      ["rg '^- TODO|^- FIXME' docs", "PowerShell"],
      ["grep -rn '^- \\[ \\]|^- \\[x\\]' docs", "Cursor"],
    ],
    "allow",
  );
});

test("a quoted ^- search that reads a secret file, or a quoted option naming one, still stops", (t) => {
  const root = markdownProject(t);
  assertAnswers(
    root,
    [
      // A quoted word that starts with `-` is an option: `-f` reads .env as patterns, `-e x` leaves .env a file.
      ["grep -r '-f' .env src", "Bash"],
      ["grep -rn '-e' x .env", "Bash"],
      ["rg '-f' .env src", "Bash"],
      ["rg -n '-e' x .env", "Bash"],
      ["grep -rn '-f.env|^x' .env", "Bash"],
      // The ^- pattern searches a secret file, the whole folder, or names one to read.
      ["grep -rn '^- a|b' .env", "Bash"],
      ["grep -rn '^- a|b' docs .env", "Bash"],
      ["grep -rn '^- a|b' .", "Bash"],
      ["grep -rn '^- a|b'", "Bash"],
      ["rg '^- a|b'", "Bash"],
      ["grep -rn '^- a|b' --file=.env src", "Bash"],
      ["grep -rn '^- a|b' -f.env src", "Bash"],
      ["rg '^- a|b' --ignore-file=.env src", "Bash"],
      ["rg '^- a|b' -g '.env' docs", "Bash"],
      ["grep -rn '^- a|^- b' docs; cat .env", "Bash"],
      ["grep -rn '^- a|b' --file=.env src", "Cursor"],
      ["rg '^- a|b' --ignore-file=.env src", "PowerShell"],
    ],
    "block",
  );
});

// ---------- PowerShell copies with common switches ----------

test("a PowerShell copy with common switches reads only its source", (t) => {
  const root = project(t);
  const powershell = [
    "cp .env.example .env -ErrorAction SilentlyContinue",
    "cp .env.example .env -WhatIf",
    "cp .env.example .env -ea 0",
    "cp .env.example .env -Confirm:$false",
    "cp .env.example .env -Force -ErrorAction SilentlyContinue",
    "cp -ErrorAction SilentlyContinue .env.example .env",
    "copy .env.example .env -ErrorAction SilentlyContinue",
    "cp README.md .env -WhatIf",
    "cp config.json credentials.json -ErrorAction SilentlyContinue",
  ];
  assertAnswers(
    root,
    powershell.map((command) => [command, "PowerShell"]),
    "allow",
  );
  assertAnswers(root, [["cp .env.example .env -ErrorAction SilentlyContinue", "Cursor"]], "allow");
  assertAnswers(
    root,
    [
      ["cp .env backup.txt -ErrorAction SilentlyContinue", "PowerShell"],
      ["cp .env backup.txt -Force", "PowerShell"],
      ["cp -Path .env backup.txt -WhatIf", "PowerShell"],
      ["cp -LiteralPath .env -Destination backup.txt -ea 0", "PowerShell"],
      ["cp .env backup.txt -WhatIf", "Cursor"],
      // In Bash, cp is the POSIX cp, so -WhatIf is no PowerShell switch and .env is read as one of its sources.
      ["cp .env.example .env -WhatIf", "Bash"],
    ],
    "block",
  );
});

// ---------- rg's file types ----------

test("rg with one of its own file types reads only those files", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ["rg --hidden -tjs x", "Bash"],
      ["rg --hidden -t js x", "Bash"],
      ["rg --hidden --type js x", "Bash"],
      ["rg --hidden -tts -tjs x", "Bash"],
      ["rg -. -tjs x", "Bash"],
      ["rg --hidden --type=py x", "Bash"],
      ["bash -c 'rg --hidden -tjs x'", "Bash"],
      ["sudo rg --hidden -tjs x", "Bash"],
    ],
    "allow",
  );
  assertAnswers(
    root,
    [
      // A type Guard doesn't know, one the command adds to, an rg config file, or a secret file named outright.
      ["rg --hidden -tjson x", "Bash"],
      ["rg --hidden -tjs --type-add 'js:.env' x", "Bash"],
      ["RIPGREP_CONFIG_PATH=rg.conf rg --hidden -tjs x", "Bash"],
      ["rg --hidden -tjs x .env", "Bash"],
      ["rg --hidden -tjs -g '.env' x", "Bash"],
      // Following links, rg reaches .env through a link named like a .js file.
      ["rg --hidden -L -tjs x", "Bash"],
    ],
    "block",
  );
});

// ---------- Long brace lists ----------

const TYPES_17 = "md,txt,js,ts,jsx,tsx,css,scss,html,vue,py,rb,go,rs,java,kt,swift";
const TYPES_30 = `${TYPES_17},c,h,cpp,hpp,cs,php,pl,lua,sh,sql,xml,toml,yml`;

test("a long brace list of file types is expanded, not read as every file", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      [`grep -rn --include='*.{${TYPES_17}}' TODO .`, "Bash"],
      [`grep -rn --include=*.{${TYPES_30}} TODO .`, "Bash"],
      [`rg -g '*.{${TYPES_17}}' TODO`, "Bash"],
      [`rg --hidden -g '*.{${TYPES_30}}' TODO`, "Bash"],
      [`rg -g '*.{${TYPES_17}}' TODO`, "Cursor"],
      [`rg -g '*.{${TYPES_17}}' TODO`, "PowerShell"],
    ],
    "allow",
  );
  assertAnswers(
    root,
    [
      [`rg -g '*.{${TYPES_17},env}' TODO`, "Bash"],
      [`grep -rn --include='*.{${TYPES_30},json}' TODO .`, "Bash"],
    ],
    "block",
  );
});

// ---------- Trimmed variables ----------

test("a variable trimmed by a pattern isn't read as a wildcard", (t) => {
  for (const secrets of [true, false]) {
    const root = project(t, { secrets });
    assertAnswers(
      root,
      [
        ['cat "${0%/*}/config.json"', "Bash"],
        ['cat "${BASH_SOURCE%/*}/config.json"', "Bash"],
        ['cat "${BASH_SOURCE[0]%/*}/config.json"', "Bash"],
        ["bash -c 'cat \"${0%/*}/config.json\"' x", "Bash"],
      ],
      "allow",
    );
  }
  const root = project(t);
  assertAnswers(
    root,
    [
      ['cat "${0%/*}/.env"', "Bash"],
      ['cat "${0%/*}/credentials.json"', "Bash"],
      ["cat ${HOME%/*}/.ssh/id_rsa", "Bash"],
      // cmd, which may run a Cursor command, keeps `${` as letters and runs what follows its `&`.
      ["echo ${x%&type .env&}", "Cursor"],
      ["echo ${x%|type .env|}", "Cursor"],
      // A default value is what the shell opens, so its `*` is still a wildcard.
      ["cat ${D:-*}", "Bash"],
    ],
    "block",
  );
});

// ---------- Start-Process chains ----------

test("a chain of start words is read as the last one", (t) => {
  const root = project(t);
  const starts = (count, rest) => `${"start ".repeat(count)}${rest}`;
  assertAnswers(
    root,
    [
      [starts(8, "cmd /c dir"), "PowerShell"],
      [starts(9, "cmd /c dir"), "PowerShell"],
      [starts(8, "cmd /c dir"), "Cursor"],
      [starts(10, "cmd /c echo hi"), "Cursor"],
    ],
    "allow",
  );
  assertAnswers(
    root,
    [
      [starts(6, "cmd /c type .env"), "PowerShell"],
      [starts(10, "cmd '/c type .env'"), "PowerShell"],
      [starts(8, "cmd /c type .env"), "Cursor"],
      [starts(2, "-RedirectStandardInput .env cmd"), "PowerShell"],
    ],
    "block",
  );
});

// ---------- A comma in a quoted name ----------

test("a quoted name with a comma is one name, not a PowerShell list", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ['cat "a,id_rsa,b.txt"', "PowerShell"],
      ["cat 'notes,.env,draft.txt'", "PowerShell"],
      ['cat "a,id_rsa,b.txt"', "Cursor"],
      ['cat "notes,.env,draft.txt"', "Cursor"],
    ],
    "allow",
  );
  assertAnswers(
    root,
    [
      ["cat README.md,.env", "PowerShell"],
      ['cat "README.md",.env', "PowerShell"],
      ["cat a,id_rsa", "Cursor"],
      // cmd parts a word at any comma, and findstr gets the word as written.
      ['type "a,.env" ^& echo', "Cursor"],
      ['findstr x "README.md,.env"', "PowerShell"],
    ],
    "block",
  );
});

// ---------- rsync's rules ----------

// Windows still stops these copies, as 0.1.4 does. Run them there again once that known issue is fixed.
const WINDOWS_ANCHORED_RSYNC =
  process.platform === "win32" &&
  "known issue: On Windows, rsync's anchored excludes (--exclude=/.env) still stop a copy";

test("rsync's filter, include and files-from rules are read in order", (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [
      ["rsync -a --filter='- .env' --filter='- id_rsa' --filter='- credentials.json' ./ out/", "Bash"],
      ["rsync -a -f'- .env' -f'- id_rsa' -f'- credentials.json' ./ out/", "Bash"],
      ["rsync -a --include='*.md' --exclude='*' ./ out/", "Bash"],
      ["rsync -a --files-from=list.txt ./ out/", "Bash"],
      [
        "rsync -a --exclude-from=missing.txt --exclude=.env --exclude=id_rsa --exclude=credentials.json ./ out/",
        "Bash",
      ],
      ["rsync -a --exclude-from=exclude-plus.txt ./ out/", "Bash"],
      ["timeout 5 rsync -a --include='*.md' --exclude='*' ./ out/", "Bash"],
    ],
    "allow",
  );
  assertAnswers(
    root,
    [
      ["rsync -a --include='.env' --exclude='*' ./ out/", "Bash"],
      ["rsync -a --include='*.md' ./ out/", "Bash"],
      ["rsync -a -f'+ .env' -f'- *' ./ out/", "Bash"],
      ["rsync -a --exclude='*.md' --include='*.md' ./ out/", "Bash"],
      ["rsync -a -f'merge rules.txt' --exclude=.env ./ out/", "Bash"],
      ["rsync -a --files-from=list-with-secret.txt ./ out/", "Bash"],
      ["rsync -a --exclude=/.env ./ out/", "Bash"],
      ["rsync -a --exclude=/.env --exclude=/id_rsa --exclude=/credentials.json . out/", "Bash"],
      // A list split at NUL or at a lone CR, and a secret file read as the list, whose lines rsync prints.
      ["rsync -a --from0 --files-from=list-nul.txt . out/", "Bash"],
      ["rsync -a -0 --files-from=list-nul.txt . out/", "Bash"],
      ["rsync -a --files-from=list-cr.txt . out/", "Bash"],
      ["rsync -a --files-from=.env . out/", "Bash"],
      // -F reads filter files from the tree itself.
      ["rsync -a -F --exclude=.env --exclude=id_rsa --exclude=credentials.json ./ out/", "Bash"],
    ],
    "block",
  );
});

test("a copy whose anchored excludes leave every secret out runs", { skip: WINDOWS_ANCHORED_RSYNC }, (t) => {
  const root = project(t);
  assertAnswers(
    root,
    [["rsync -a --exclude=/.env --exclude=/id_rsa --exclude=/credentials.json ./ out/", "Bash"]],
    "allow",
  );
});

test("rsync -R matches an anchored rule against the whole kept path", async (t) => {
  const root = project(t);
  fs.mkdirSync(path.join(root, "sub"));
  fs.writeFileSync(path.join(root, "sub", ".env"), SECRET_FILES[".env"]);
  fs.writeFileSync(path.join(root, "sub", "ok.txt"), "ok\n");
  await t.test("without -R the rule matches at the copied folder's top", { skip: WINDOWS_ANCHORED_RSYNC }, () => {
    assertAnswers(root, [["rsync -a --exclude=/.env sub/ out/", "Bash"]], "allow");
  });
  assertAnswers(
    root,
    [
      ["rsync -aR --exclude=/.env sub/ out/", "Bash"],
      ["rsync -a -R --filter='- /.env' sub/ out/", "Bash"],
      ["rsync -a --relative --exclude=/.env ./sub/ out/", "Bash"],
    ],
    "block",
  );
});
