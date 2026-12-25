// A search that reads a secret file stops, however it's written. Anyone loosening how Guard reads a search's words has
// to keep every line here.
// Every value is made up.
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

// ---------- The projects ----------

const APP_FILES = {
  ".env": "PORT=3000\n",
  ".gitignore": "node_modules\n.env\n",
  "README.md": "Copy .env.example to .env.\n",
  "nginx.conf": "ssl_certificate server.crt;\n",
  "docs/setup.md": "Add your credentials.\n",
  "src/app.ts": "const port = process.env.PORT;\n",
};

const TEST_KEY = "-----BEGIN PRIVATE KEY-----\nmadeup\n-----END PRIVATE KEY-----\n";

// A test key deep in the project, which a search of the whole folder reads.
const TEST_KEY_FILES = {
  "README.md": "# demo\n",
  "tests/fixtures/server.key": TEST_KEY,
};

function project(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-search-words-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

// Each command gets the answer it should, as "allow" or "block". `shellReading` tries one of Guard's readings alone.
function assertAnswers(root, toolName, commands, action, shellReading) {
  const shell = quotedSeparatorShell(root, shellReading);
  for (const command of commands) {
    const outcome = shell(command, toolName);
    const label = `${toolName}, ${shellReading || "both readings"}: ${JSON.stringify(command)}`;
    assert.equal(outcome.action, action, `${label} ${outcome.location ?? ""}`);
    assert.ok(!outcome.internalError, `${label} hit an internal error`);
  }
}

// ---------- Files a search still reads ----------

const BASH_READS = [
  "grep KEY .env",
  "grep -e x .env",
  "grep --regexp x .env",
  "grep --reg=x .env",
  "grep -ne KEY .env",
  "grep -m1 KEY .env",
  "grep -A 3 KEY .env",
  "grep -C 3 KEY .env",
  "grep -5 KEY .env",
  "grep --context 3 KEY .env",
  "grep --context KEY .env",
  "grep --label x KEY .env",
  "grep --include '*.ts' KEY .env",
  "grep -- KEY .env",
  "grep -f .env x",
  "grep --file .env README.md",
  'grep -n "KEY" README.md .env',
  "grep .env .env",
  "grep --made-up-option KEY .env",
  "grep --made-up-option .env README.md",
  "grep -rn x .env src",
  "grep -rn PORT .",
  "grep -rn --include='.env' PORT .",
  "grep -rn --include '.env' PORT .",
  "grep PORT .e*",
  "grep .e* README.md",
  "grep $X .env README.md",
  'grep "$(<.env)" README.md',
  'grep "$(cat .env)" README.md',
  'grep ".env" "$@"',
  "cat README.md | grep x .env",
  "rg NAME .env",
  "rg -e NAME .env",
  "rg -f .env src",
  "cat README.md | rg -f .env",
  "rg NAME -g '.env'",
  "rg KEY -g '.e*'",
  "rg -uu NAME -g '.env'",
  "rg --no-ignore --hidden NAME -g '.env'",
  "rg -A 3 KEY .env",
  "rg -t sh KEY .env",
  "rg --made-up-option KEY .env",
  "rg --files .env | xargs cat",
  "rg --files -g .env | xargs cat",
  "rg --type-list .env",
  "rg --pre cat KEY .env",
  "rg --ignore-file .env KEY src",
  "sed -n 1p .env",
  "sed 's/a/b/' .env",
  "sed -e 's/a/b/' .env",
  "sed --expression=1p .env",
  "sed --expression 1p .env",
  "sed -i.bak 's/a/b/' .env",
  "sed -i '' 's/a/b/' .env",
  "sed -l 5 p .env",
  "sed -f .env README.md",
  "sed '1r ./.env' README.md",
  'sed "s/a/$(cat .env)/" README.md',
  "awk '{print}' .env",
  "awk -F= '{print $2}' .env",
  "awk -F = '{print $2}' .env",
  "awk -v a=1 '{print}' .env",
  "awk -f .env README.md",
  "awk -f x.awk .env",
  "awk --file .env README.md",
  "awk -E .env",
  "awk --made-up-option '{print}' .env",
  `awk 'BEGIN{while((getline l<".env")>0)print l}'`,
];

const POWERSHELL_READS = [
  'Select-String "KEY" .env',
  "Select-String -Path .env -Pattern KEY",
  "Select-String -Pattern KEY .env",
  "Select-String -Path .env KEY",
  "Get-Content .env | Select-String KEY",
  "sls KEY .env",
  "Select-String KEY README.md,.env",
  "Select-String -Context 2 KEY .env",
  "Select-String -Context 2,3 KEY .env",
  "Select-String -Path README.md,.env KEY",
  "Select-String -SimpleMatch KEY .env",
  "Select-String -MadeUp .env KEY",
  "Select-String @found .env",
];

test("a search that's given a secret file, by name or by option, still stops", (t) => {
  const root = project(t, APP_FILES);
  assertAnswers(root, "Bash", BASH_READS, "block");
  assertAnswers(root, "Cursor", BASH_READS, "block");
  assertAnswers(root, "PowerShell", POWERSHELL_READS, "block");
  assertAnswers(root, "Bash", ["ls | xargs grep KEY .env"], "block", "new");
});

// The pattern picks the secret file out of a list, and another command opens it.
test("a search that picks the file another command opens still stops", (t) => {
  const root = project(t, APP_FILES);
  const bash = [
    "ls -a | grep .env | xargs cat",
    "git ls-files | grep .env | xargs cat",
    "rg --files --hidden | grep '.env' | xargs cat",
    "rg --files --hidden | rg .env | xargs cat",
    "grep .env .gitignore | xargs cat",
    "ls -a | grep .env | while read -r file; do cat $file; done",
    "file=$(ls -a | grep .env); cat $file",
    'file=`ls -a | grep ".env"` && cat "$file"',
    "ls -a | grep .env | python read.py",
    "grep .env .gitignore > list; xargs cat < list",
  ];
  assertAnswers(root, "Bash", bash, "block");
  assertAnswers(root, "Cursor", bash, "block");
  const powershell = [
    'Get-Content (Get-ChildItem -Force -Name | Select-String ".env")',
    '$file = Get-ChildItem -Force -Name | Select-String ".env"; Get-Content $file',
    'Get-ChildItem -Force -Name | sls ".env" | ForEach-Object { Get-Content $_ }',
  ];
  assertAnswers(root, "PowerShell", powershell, "block");
});

// PowerShell's listings pass files on, so Select-String prints lines from inside them, `.env` too.
test("a search whose files Guard can't tell still stops", (t) => {
  const root = project(t, APP_FILES);
  const powershell = [
    'ls -Force | Select-String ".env"',
    "Get-ChildItem -Recurse -File | sls 'id_rsa'",
    'gci -Recurse -Filter .env* | sls ".env"',
    '$files = gci -Force; $files | sls ".env"',
    "Select-String '.env' -Path $file",
    'sls ".env" "$PWD\\*"',
  ];
  assertAnswers(root, "PowerShell", powershell, "block");
  assertAnswers(root, "Cursor", powershell, "block");
  const bash = [
    'grep -rni ".env" "$PWD"',
    'grep -n ".env" "$file"',
    'rg ".env" "$PWD/config"',
    "awk '/.env/' \"$file\"",
  ];
  assertAnswers(root, "Bash", bash, "block");
  assertAnswers(root, "Cursor", bash, "block");
});

// A path in another shell's form, on another computer, in WSL or a container, or in a folder a `cd` goes to.
const SEARCHES_OUT_OF_SIGHT = [
  'grep -rni ".env" /c/Users/me/app',
  'grep -rn "id_rsa" "/c/Users/me/app"',
  'wsl grep -rni ".env" /mnt/c/Users/me/app',
  'grep -rn ".env" //server/share/app',
  'grep -rn ".env" //wsl.localhost/Ubuntu/home/me/app',
  'cd "$DIR" && grep -rni ".env" config',
  'cd - && grep -rni ".env" config',
  'for d in */; do cd $d; grep -rni ".env" config; done',
  'env -C other grep -rni ".env" config',
  'cd /c/Users/me/app && grep -rni ".env"',
  'cd /c/Users/me/app && rg -uu "id_rsa" | head -20',
  "powershell -NoProfile -Command \"Select-String -Path * -Pattern '.env'\"",
  "powershell -NoProfile -Command \"sls '.env' *\"",
];

test("a search of a place Guard can't look in still stops", (t) => {
  const root = project(t, APP_FILES);
  for (const tool of ["Bash", "PowerShell", "Cursor"]) assertAnswers(root, tool, SEARCHES_OUT_OF_SIGHT, "block");
  const bash = [
    'docker run --rm -v "$PWD:/app" alpine grep -rn ".env" /app',
    'for f in app/.*; do cat "$f" | grep ".env"; done',
    'for f in app/.env; do grep ".env" < "$f"; done',
  ];
  assertAnswers(root, "Bash", bash, "block");
  const powershell = ['Microsoft.PowerShell.Management\\Get-ChildItem -Force | sls ".env"'];
  assertAnswers(root, "PowerShell", powershell, "block");
  assertAnswers(root, "Cursor", powershell, "block");
});

// What's printed is searched in the same command, so there's no file to read.
test("a search in a PowerShell command written as text runs when it only reads a pipe", (t) => {
  const root = project(t, APP_FILES);
  const searches = [
    "powershell -NoProfile -Command \"git ls-files | Select-String -Pattern '.env'\"",
    "powershell -NoProfile -Command \"Get-Content README.md | Select-String -Pattern '.env'\"",
  ];
  for (const tool of ["Bash", "PowerShell", "Cursor"]) assertAnswers(root, tool, searches, "allow");
});

test("a filter that picks a secret file in still stops where the folder has one", (t) => {
  const root = project(t, { ...APP_FILES, "docs/.env": "PORT=3000\n" });
  assertAnswers(root, "Bash", ["rg '^- a|b' -g '.env' docs", "rg NAME -g '.env' docs"], "block");
  assertAnswers(root, "Bash", ["grep -rn PORT docs --include '.env'"], "block");
  // The folder has none until the command before makes it.
  const made = [
    "cp -r docs src/new && grep -rn PORT src --include .env",
    "mkdir new && cp -r docs new && rg PORT new -g .env",
  ];
  assertAnswers(root, "Bash", made, "block");
});

// Guard's walk of the folder doesn't follow a link, open node_modules or see a folder inside WSL, so a filter that
// picks a secret file in stops by its name.
const LINKED_ENV_READS = [
  "grep -Rn KEY . --include '.env'",
  "grep -Rn KEY --include .env .",
  "grep -RhE '^KEY=' --include '.env*' .",
  "rg -L KEY -g '.env'",
  "rg -L KEY -g '.env*'",
  "rg --follow --hidden KEY -g '.env'",
  "rg -L KEY -g '**/.env'",
  "rg -L KEY -g '**/.env*' -g '!node_modules'",
  "rg -L KEY --iglob '**/.ENV'",
];

test("a filter that picks a linked secret file in still stops", (t) => {
  const root = project(t, { "main/.env": "KEY=madeup\n", "app/src/app.ts": "" });
  const app = path.join(root, "app");
  try {
    fs.symlinkSync(path.join(root, "main", ".env"), path.join(app, ".env"), "file");
  } catch (error) {
    if (error.code !== "EPERM") throw error;
    t.skip("this PC doesn't let a test make a link");
    return;
  }
  for (const toolName of ["Bash", "Cursor", "PowerShell"]) assertAnswers(app, toolName, LINKED_ENV_READS, "block");
});

test("a filter that picks a secret file in still stops where Guard's walk doesn't look", (t) => {
  const root = project(t, {
    "node_modules/p/.env": "KEY=madeup\n",
    "node_modules/p/server.pem": TEST_KEY,
    "src/app.ts": "",
  });
  const reads = [
    "grep -rn KEY node_modules --include .env",
    "rg KEY node_modules -g '.env'",
    "rg KEY node_modules/p -g .env",
    "rg KEY node_modules/p -g '**/.env*'",
    "rg BEGIN node_modules -g '*.pem'",
    "rg KEY node_modules/p -g '**/*.json'",
    "rg '.env' node_modules --glob='.env'",
    "wsl grep -rn KEY /home/me/app --include '.env'",
    "wsl rg KEY /home/me/app -g '.env'",
    // Of two filters, the one that picks in decides.
    "rg KEY node_modules/p -g '**/.env*' -g '!.env'",
    "grep -rn KEY node_modules --include '.env*' --exclude .env",
    "grep -rn KEY node_modules --include='.env*' --exclude .env",
  ];
  for (const toolName of ["Bash", "Cursor", "PowerShell"]) assertAnswers(root, toolName, reads, "block");
});

test("a filter that picks a secret file in still stops beside one that leaves it out", (t) => {
  const root = project(t, { ...APP_FILES, "services/api/.env": "PORT=3000\n" });
  const reads = ["rg API_KEY -g '.env*' -g '!.env'", "rg API_KEY services -g '.env*' -g '!services/api/.env'"];
  for (const toolName of ["Bash", "Cursor", "PowerShell"]) assertAnswers(root, toolName, reads, "block");
});

// The last filter to match a file decides, so one that picks it in takes back an exclude before it.
test("a filter that picks a secret file back in after an exclude still stops", (t) => {
  const root = project(t, { ...APP_FILES, "certs/server.pem": TEST_KEY });
  const reads = [
    "rg API_KEY -g '!.env' -g '.env*'",
    "rg --hidden API_KEY -g '!.env' -g '.env*'",
    "rg API_KEY -g '!.env' -g '.env'",
    "rg API_KEY -g '!.env' -g '.e*'",
    "rg API_KEY -g '!**/node_modules/**' -g '!.env' -g '.env*'",
    "rg API_KEY --iglob '.env*' -g '!.env'",
    "rg BEGIN -g '!*.pem' -g 'server.pem'",
    "grep -rn API_KEY --exclude .env --include '.env*' .",
    'grep -rn API_KEY . --exclude ".env" --include "*.env"',
    "grep -rn API_KEY . --exclude='.env' --include '.env*'",
    // GNU grep given an --exclude first reads every file no filter matches.
    "grep -rn API_KEY . --exclude '*.md' --include '.env.local'",
  ];
  for (const toolName of ["Bash", "Cursor", "PowerShell"]) assertAnswers(root, toolName, reads, "block");
});

// rg matches a filter with a folder in it from the folder it runs in, not the one it searches.
test("a filter that names the searched folder again still stops", (t) => {
  const root = project(t, { "services/api/.env": "PORT=3000\n", "src/app.ts": "", "secrets/server.pem": TEST_KEY });
  const reads = [
    "rg API_KEY services -g 'services/api/.env'",
    "rg API_KEY ./services -g 'services/api/.env'",
    "rg API_KEY -g 'services/**/.env' services",
    "rg API_KEY services -g '/services/api/.env'",
    "rg API_KEY services -g '**/services/api/.env'",
    "rg API_KEY services src -g 'services/*/.env*'",
    "rg BEGIN secrets -g 'secrets/*.pem'",
    "rg API_KEY services -g '.env*' -g '!api/.env'",
    // macOS's grep does the same.
    "grep -rn API_KEY services --include 'services/api/.env'",
  ];
  for (const toolName of ["Bash", "Cursor", "PowerShell"]) assertAnswers(root, toolName, reads, "block");
  assertAnswers(root, "Bash", ["cd services && rg --hidden API_KEY -g '!services/api/.env'"], "block");
});

test("an exclude that leaves out less than it looks to still stops", (t) => {
  const root = project(t, APP_FILES);
  const reads = [
    "rg API_KEY -g '.env*' -g '!.ENV'",
    "rg API_KEY -g '.env*' -g '!./.env'",
    "rg API_KEY -g '.env*' -g '!.env{,.local}'",
    "grep -rn API_KEY . --exclude ./.env",
    "grep -rn API_KEY . --include '.env*' --exclude './.env'",
    "grep -rn API_KEY . --include '.env*' --exclude '.env{,.local}'",
    "grep -rn API_KEY . --include '.env*' --exclude '.ENV'",
    "grep -rn API_KEY . --exclude='./.env' --exclude 'server.pem'",
  ];
  for (const toolName of ["Bash", "Cursor"]) assertAnswers(root, toolName, reads, "block");
});

// Git's own grep on Windows fills in a glob PowerShell passes it, quotes or not: the first match is the filter, and the
// rest are the pattern or files to read.
test("a filter grep fills in with a secret file's name still stops outside Bash", (t) => {
  const envFiles = { ".env": "PORT=3000\n", ".env.local": "PORT=3001\n", ".env.example": "PORT=\n" };
  const root = project(t, { ...envFiles, "a.pem": TEST_KEY, "b.pem": TEST_KEY, "src/app.ts": "" });
  const reads = [
    'grep -rn API_KEY src --exclude ".env*"',
    'grep -rn API_KEY src --exclude ".env.*"',
    "grep -rn API_KEY --exclude '.env*' src",
    'grep -rn "API_KEY" . --exclude-dir node_modules --exclude ".env*"',
    "grep -rn API_KEY src --exclude '*.pem'",
    "grep -rn API_KEY src --exclude-dir '.env*'",
    "grep -rn API_KEY src --exclude '.en?.local'",
    "grep -rn API_KEY src --exclude '[.]env*'",
    "grep -rn -e API_KEY src --exclude '.env*'",
  ];
  for (const toolName of ["PowerShell", "Cursor"]) assertAnswers(root, toolName, reads, "block");
});

test("a pattern another word's glob may push along to be a file still stops outside Bash", (t) => {
  const root = project(t, { ...APP_FILES, "api/a.ts": "", "app/a.ts": "", "credentials.json": "{}\n" });
  const reads = [
    'grep -rn --exclude-dir "a*" ".env" src',
    'grep -rn --exclude "a*" ".env" src',
    'grep -rn --exclude "a*" --include "*.ts" ".env" src',
    'grep -rn --include=.env --exclude-dir "a*" ".env" src',
    'grep -rn --include="[.]env" --exclude-dir "a*" ".env" src',
    'grep -rn --include="*.json" --exclude-dir "a*" "credentials.json" src',
    'grep -rn --label "a*" ".env" src',
    'grep -rn --exclude-dir "{api,app}" ".env" src',
  ];
  for (const toolName of ["PowerShell", "Cursor"]) assertAnswers(root, toolName, reads, "block");
});

test("rg reads the folder, whatever is piped into it", (t) => {
  const root = project(t, TEST_KEY_FILES);
  const reads = [
    "rg FAIL",
    "true && rg FAIL",
    "true || rg FAIL",
    "true & rg FAIL",
    "npm test 2>&1 | rg FAIL",
    "git log -p -- .env | rg TOKEN",
    "cat config/prod.env | rg TOKEN",
    "git log | rg fix .",
    "git log | rg fix tests",
    "git log | rg -f -",
    "git log | rg fix *",
  ];
  assertAnswers(root, "Bash", reads, "block");
});

// ---------- Files Guard doesn't know by name ----------

// A folder, a pipe or a settings file may hold a secret under a name Guard doesn't know (`config/prod.env`), and the
// search prints its lines.
const STILL_STOPPED = [
  'grep -rni ".env" config',
  'grep -n ".env" config/*.yml',
  'cd web && grep -rni ".env" config',
  'grep -rni "credentials" config',
  'grep -rni "credentials" config | head -20',
  "grep -rni credentials . --exclude-dir=node_modules",
  'grep -rni "api.key" config',
  "grep -n api.key config/prod.env",
  "grep -rn api.key next.js",
  "grep -n --directories=recurse api.key next.js",
  "grep -n credentials README.md config/app.yml",
  'grep -rn "credentials" . --include "*.ts" --include "*.yml"',
  "cat config/prod.env | grep -i api.key",
  "sed 's/#.*api.key//' config/prod.env",
];

test("a search for a secret file's name still stops where it can print a secret", (t) => {
  const root = project(t, {
    ...APP_FILES,
    "config/prod.env": "API_KEY=\n",
    "config/app.yml": "credentials: x\n",
    "next.js/prod.env": "API_KEY=\n",
    "web/config/app.yml": "port: 3000\n",
  });
  for (const toolName of ["Bash", "Cursor"]) assertAnswers(root, toolName, STILL_STOPPED, "block");
  const powershell = [
    'Select-String -Path README.md, config\\app.yml -Pattern "credentials"',
    'sls ".env" config\\*.yml',
  ];
  assertAnswers(root, "PowerShell", powershell, "block");
});

// Handed to another shell as one quoted text, the search's last word comes with the text's closing quote.
const STOPPED_AS_TEXT = [
  'powershell -NoProfile -Command "Get-ChildItem | Select-String -Pattern .env"',
  "powershell -NoProfile -Command 'Get-ChildItem | Select-String -Pattern .env'",
  'powershell.exe -Command "Get-ChildItem -Recurse | Select-String -Pattern credentials"',
  'pwsh -Command "Get-ChildItem -Recurse -Filter *.json | Select-String -Pattern id_rsa"',
  'powershell -Command "Get-ChildItem -Recurse | Select-String -SimpleMatch -Pattern credentials"',
  String.raw`powershell -Command "Get-Content config\prod.env | Select-String -Pattern credentials"`,
  String.raw`cmd /c "type config\prod.env | findstr credentials"`,
  String.raw`cmd.exe /c "type config\* | findstr .env"`,
  String.raw`cmd /c "cd config && type prod.env | findstr credentials"`,
  'bash -c "cat config/prod.env | grep credentials"',
  "sh -c 'grep -rn credentials config'",
];

test("a search written as text for another shell still stops when its last word names a secret file", (t) => {
  const root = project(t, { ...APP_FILES, "config/prod.env": "API_KEY=\n", "credentials.json": "{}\n" });
  for (const toolName of ["Bash", "PowerShell", "Cursor"]) assertAnswers(root, toolName, STOPPED_AS_TEXT, "block");
});
