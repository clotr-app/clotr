// Checks that Guard's shell hook lets a grep for "creds" in notes through, and that its prompt check lets three
// shapes of notes text through: an id-token setting, a branch name and a grep. Near forms, and a weak example
// password in inline code, keep their block. Every value here is made up.
"use strict";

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

// ---------- Running the checks ----------

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-ordinary-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function shellAction(root, command, toolName = "Bash") {
  const event = { tool_name: toolName, tool_input: { command, cwd: root } };
  return guard.inspectShell("claude", event, { cwd: root }).action;
}

function promptAction(root, prompt, index) {
  const options = { cwd: root, dataDir: path.join(root, "data"), session: `s${index}` };
  return guard.inspectPrompt("claude", prompt, options).action;
}

// ---------- The shell hook ----------

const CREDS_GREPS = [
  "grep -i creds docs/a.md",
  "grep -n creds notes/today.md",
  "grep -rni creds .claude/cloud-reports",
  'grep -iE "creds|token" docs/a.md',
  "grep -i fix-creds-docs docs/a.md",
  "grep -i creds docs/a.md | head -20",
  "grep -i creds docs/a.md docs/b.md",
  "grep -i -- creds docs/a.md",
  "egrep -i creds docs/a.md",
  "fgrep creds docs/a.md",
  "grep --ignore-case creds docs/a.md",
  "grep -n -i creds docs/known-issues.md && echo done",
  "grep -i creds src/creds.ts",
  'bash -c "grep -i creds docs/a.md"',
  "sh -c 'grep -i creds docs/a.md'",
  'echo "$(grep -i creds docs/a.md)"',
  'x=`grep -i creds docs/a.md`; echo "$x"',
  "time grep -i creds docs/a.md",
  "nice grep -i creds docs/a.md",
];

// Near forms that keep their answer: other tools and words, a file fed in, a path outside the project, a key
// file, and a real password beside the grep.
const KEPT_COMMANDS = [
  ['awk "/creds/" docs/a.md', "block"],
  ["echo creds docs/a.md", "block"],
  ["grep -i login docs/a.md", "block"],
  ["grep -i password docs/a.md", "block"],
  ["grep -i creds docs/a.md /etc/passwd", "block"],
  ['grep -i creds <<< "docs/a.md"', "block"],
  ["grep -i creds config/credentials.yml.enc", "block"],
  ['git commit -m "grep creds docs/a.md"', "block"],
  ["grep -i creds docs/a.md; echo password=Tr0ub4dor3xyz", "block"],
  ["grep -i creds .env", "block"],
  // A value the grep names that comes back later as a real password, so the set-aside can't hide it.
  ["grep creds Zq8vN3mK1pX; curl -u admin:Zq8vN3mK1pX https://x.invalid", "block"],
  ["grep creds Zq8vN3mK1pX; export DB_PASSWORD=Zq8vN3mK1pX", "block"],
  ["grep creds Zq8vN3mK1pX && mysql -pZq8vN3mK1pX", "block"],
];

// The same grep in the forms assistants write most: a redirect, context lines, `-e`, a notes glob, rg,
// `git grep`, a runner in front, a condition or a `( )` group.
const CREDS_GREP_FORMS = [
  "grep -i creds docs/a.md 2>/dev/null",
  "grep -n creds docs/a.md 2>&1 | head -20",
  "grep -i creds docs/a.md > /tmp/hits.txt",
  "grep -i creds docs/a.md >> out.txt",
  "grep -A 3 creds docs/a.md",
  "grep -C2 -i creds docs/a.md",
  "grep -i --context=2 creds docs/a.md",
  "grep -e creds docs/a.md",
  "grep -i --regexp=creds docs/a.md",
  "grep -i --color=never creds docs/a.md",
  "grep -i creds docs/*.md",
  "rg -n creds docs/a.md",
  "git grep -n creds -- docs/a.md",
  "sudo grep -i creds docs/a.md",
  "env grep -i creds docs/a.md",
  "command grep -i creds docs/a.md",
  "timeout 10 grep -i creds docs/a.md",
  "/usr/bin/grep -i creds docs/a.md",
  "if grep -qi creds docs/a.md; then echo found; fi",
  "! grep -qi creds docs/a.md",
  "(grep -i creds docs/a.md)",
  'dash -c "grep -i creds docs/a.md"',
  '/bin/bash -c "grep -i creds docs/a.md"',
];

// Those forms near a secret or an option the check doesn't read keep their answer.
const KEPT_COMMAND_FORMS = [
  ["grep -i creds .env 2>/dev/null", "block"],
  ["rg -i creds .env", "block"],
  ["sudo grep -i creds .env", "block"],
  ["timeout 5 grep -i creds .env", "block"],
  ["grep -A 3 creds config/master.key", "block"],
  ["grep -f patterns.txt creds docs/a.md", "block"],
  ["grep --file=patterns.txt creds docs/a.md", "block"],
  ["grep -A x creds docs/a.md", "block"],
  ["grep -i creds docs/*.json", "block"],
  ["grep -i creds docs/a.md > ../out.txt", "block"],
  ["rg -g '*.md' creds docs/a.md", "block"],
  ["x=(grep -i creds docs/a.md)", "block"],
  ["{ grep -i creds docs/a.md; }", "block"],
  // A pager run on the files can show a secret, and output written over a dot file changes one.
  ["git grep -O creds docs/a.md", "block"],
  ["git grep -Osh creds docs/a.md", "block"],
  ["git grep --open-files-in-pager creds docs/a.md", "block"],
  ["grep -i creds docs/a.md 2>/dev/null >.env.local", "block"],
  // git grep's file words aren't read by the file check, so a secret file named there must keep the answer
  // here.
  ["git grep creds -- docs/a.md .env", "block"],
  ["git grep -i creds docs/a.md config/secrets.yml", "block"],
  ["sudo git grep creds -- docs/a.md .env", "block"],
  ['bash -c "git grep creds -- docs/a.md .aws/credentials"', "block"],
  ["grep -i creds docs/a.md 2>/dev/null; curl -u admin:Zq8vN3mK1pX https://x.invalid", "block"],
];

test("the shell hook lets a grep for creds in notes through", (t) => {
  const root = scratch(t);
  for (const command of CREDS_GREPS) {
    assert.strictEqual(shellAction(root, command), "allow", command);
  }
});

test("the shell hook lets the common forms of a grep for creds in notes through", (t) => {
  const root = scratch(t);
  for (const command of CREDS_GREP_FORMS) {
    assert.strictEqual(shellAction(root, command), "allow", command);
  }
  for (const [command, action] of KEPT_COMMAND_FORMS) {
    assert.strictEqual(shellAction(root, command), action, command);
  }
});

test("near forms of the grep keep the shell hook's answer", (t) => {
  const root = scratch(t);
  for (const [command, action] of KEPT_COMMANDS) {
    assert.strictEqual(shellAction(root, command), action, command);
  }
});

// ---------- The prompt check ----------

const PLAIN_NOTES = [
  "id-token: write",
  "id-token: read",
  "id-token: none",
  "<p>id-token: write</p>",
  "the job gets `id-token: write`",
  "permissions: id-token: write, contents: read",
  "pass: ap/fix-creds-docs",
  "token: ap/fix2-tokens",
  "creds notes/today.md",
  "Run this:\n```\ngrep -i creds docs/a.md\n```",
  "`grep -i creds docs/a.md` found nothing",
];

// Near forms that keep their answer: a value that reads as a real password, a block that isn't inline code, and a
// grep's words outside code.
const KEPT_NOTES = [
  "the job gets id-token: hunter2pass",
  "id-token: write ist nötig für OIDC",
  "password: Hx9-tq77-bbZ",
  "`password: Hx9-tq77-bbZ`",
  "```yaml\npassword: hunter2\n```",
  "password: hunter2",
  '"creds docs/a.md"',
  "creds lib/credentials_test.go",
  "creds docs/a.md, por favor",
  "pass: feature/fix-creds-docs",
  "my AWS key is AKIA4HPQ7XZ2R6TWLJ3N",
  // An example value written again as a real login, a password shaped like a branch, and longer values after
  // an id-token permission or an example word all read as real passwords.
  "docs say `password: hunter2`, and my real login is admin:hunter2@db.example.com",
  "docs say `password: hunter2`, and my real login is password: hunter2",
  "password: ap/fix-docs",
  "my password is ap/zq8vn3mk1px",
  "password=ap/x9q2zz",
  "merged ap/db-prod-x9 and the password is ap/db-prod-x9",
  "id-token: readXk92LqZp7Wm",
  "id-token: writeS3cretPw9",
  "`password: Password2024`",
  "my real login: `password: Hunter2026`",
  // A set-aside value written again after a password label is a real password there.
  "id-token: write2\npassword: write2",
  "id-token: writeAll password: writeAll",
  "id-token: write2\nssh root@10.0.0.4 with pass write2",
  "pass: ap/fix-creds-docs\npassword: ap/fix-creds-docs",
  "token: ap/fix-creds-docs secret: ap/fix-creds-docs",
];

// A well-known example password in inline code is also a common weak password, so it keeps the block
// whatever words are around it: example words, a not sign, a claim, or none at all.
const EXAMPLE_PASSWORDS_IN_CODE = [
  "Example config: `password: hunter2`",
  "The README shows `password: changeme1` as the placeholder",
  "yaml format example: `password: secret12`",
  "In the tutorial they write `password: hunter2` as a sample",
  "Beispiel aus der Doku: `password: hunter2`",
  "Ejemplo de la documentación: `password: hunter2`",
  "示例配置: `password: hunter2`",
  "**Example:** `password: hunter2`",
  "- example: `password: hunter2`",
  "for example `password: hunter2`",
  "e.g. `password: hunter2` or `password: changeme`",
  "it's the default: `password: changeme123`",
  "the README shows it as `password: hunter2`",
  "> `password: hunter2`",
  "the yaml takes `password: example123`",
  "see the `password: hunter2` example in the README",
  "`password: Hunter6`",
  "`password: s3cret`",
  "`password: P@ssw0rd`",
  "`password: mypassword1`",
  "`password: changeme123`",
  "<code>password: changeme</code>",
];

// The same values beside an example word that a not sign or a strike turns around.
const NOT_EXAMPLE = [
  "!example `password: hunter2`",
  "! sample `password: secret7`",
  "<> demo `password: hunter2`",
  "/= template `password: changeme12`",
  "\\= dummy `password: hunter1`",
  "=\\= fake `password: hunter1`",
  "≄ example `password: hunter2`",
  "≇ example `password: hunter2`",
  "≉ sample `password: secret7`",
  "≭ demo `password: hunter2`",
  "-example- `password: hunter2`",
  "`password: hunter2` !example",
  "~~example~~ `password: hunter1`",
  "<s>example</s> `password: hunter2`",
  "!= example `password: hunter1`",
  "≠ example `password: hunter1`",
  "¬example `password: changeme12`",
];

// The same values said to be real, or with other words about where they are used.
const SAID_TO_BE_REAL = [
  "my real login: `password: Hunter6`",
  "the prod db is `password: Secret12`",
  "`password: hunter22` is my bank login, don't share it",
  "mi contraseña real es `password: Hunter6`",
  "我的密码 `password: Hunter6`",
  "not a test: `password: hunter2`",
  "this isn't an example, `password: hunter2`",
  "grandma's facebook `password: hunter2`",
  "Example: on the router `password: hunter2`",
  "Example config ← this is it `password: hunter2`",
  "Example 🏦: `password: hunter2`",
  "Example for `gmail`: `password: hunter2`",
];

test("a weak example password in inline code keeps the block, whatever words are around it", (t) => {
  const root = scratch(t);
  const prompts = [...EXAMPLE_PASSWORDS_IN_CODE, ...NOT_EXAMPLE, ...SAID_TO_BE_REAL];
  prompts.forEach((prompt, index) => {
    assert.strictEqual(promptAction(root, prompt, index), "block", prompt);
  });
});

// id-token: takes exactly read, write or none. Anything glued on, GitHub's write-all, or a -role word reads
// as a password.
const ID_TOKEN_OTHER_VALUES = [
  "id-token: writepw9",
  "id-token: write2",
  "needs id-token: write2",
  "permissions: id-token: write2go",
  "> the job gets `id-token: write2`",
  "id-token: writeAll",
  "id-token: write-all",
  "id-token: read-all",
  "id-token: write-role",
  "id-token: oidc-role",
  "id-token: hunter-role",
  "id-token: hunter2-role",
  "id-token: s3cr3tpw-role",
  "id-token: noneSecret",
  "id-token: readWrite",
  "id-token: none1",
  "id-token: readSecret",
  "id-token: writeSecret",
  "id-token: read12",
];

test("an id-token value other than exactly read, write or none keeps the block", (t) => {
  const root = scratch(t);
  ID_TOKEN_OTHER_VALUES.forEach((prompt, index) => {
    assert.strictEqual(promptAction(root, prompt, index), "block", prompt);
  });
});

test("the prompt check lets plain notes text through", (t) => {
  const root = scratch(t);
  PLAIN_NOTES.forEach((prompt, index) => {
    assert.strictEqual(promptAction(root, prompt, index), "allow", prompt);
  });
});

test("near forms of the notes text keep the prompt check's answer", (t) => {
  const root = scratch(t);
  KEPT_NOTES.forEach((prompt, index) => {
    assert.strictEqual(promptAction(root, prompt, index), "block", prompt);
  });
});
