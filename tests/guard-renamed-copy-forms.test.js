"use strict";
// A copy renamed first prints the real env file, however the rename is written: a rename word split by quotes or
// backslashes, a rename in a case branch, PowerShell's cpi given an alias or function, and a doskey macro. Plain
// copies, and the same words in text that runs nothing, still run. Sample values are made up.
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

// A small project with a real env file, its example and a readme.
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-renamed-copy-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".env"), "SAMPLE_TOKEN=made-up-value\n");
  fs.writeFileSync(path.join(root, ".env.example"), "SAMPLE_TOKEN=\n");
  fs.writeFileSync(path.join(root, "README.md"), "# demo\n");
  return root;
}

function outcomeOf(root, command, tool) {
  if (tool === "Cursor") return guard.inspectShell("cursor", { command, cwd: root }, { cwd: root });
  return guard.inspectShell("claude", { tool_name: tool, tool_input: { command, cwd: root } }, { cwd: root });
}

// ---------- Renamed copies that stop ----------

const RENAMED = [
  // A rename word with quotes or backslashes in it.
  ["Bash", '"hash" -p /usr/bin/cat cp; cp .env.example .env'],
  ["Cursor", '"hash" -p /usr/bin/cat cp; cp .env.example .env'],
  ["Bash", "h''ash -p /usr/bin/cat cp; cp .env.example .env"],
  ["Bash", 'hash "-p" /usr/bin/cat cp; cp .env.example .env'],
  ["Bash", 'hash -"p" /usr/bin/cat cp; cp .env.example .env'],
  ["Bash", String.raw`\h\a\s\h -p /usr/bin/cat cp; cp .env.example .env`],
  ["Bash", "$'hash' -p /usr/bin/cat cp; cp .env.example .env"],
  ["Bash", 'builtin "hash" -p /usr/bin/cat cp; cp .env.example .env'],
  ["Bash", "al''ias cp=cat; cp .env.example .env"],
  ["Bash", '"function" cp { cat "$@"; }; cp .env.example .env'],
  ["Bash", '"cp"() { cat "$@"; }; cp .env.example .env'],
  // The same inside code a shell runs.
  ["Bash", `bash -c '"hash" -p /usr/bin/cat cp; cp .env.example .env'`],
  ["Bash", `sh -c "h''ash -p /usr/bin/cat cp; cp .env.example .env"`],
  ["Bash", 'echo `"hash" -p /usr/bin/cat cp; cp .env.example .env`'],
  ["Bash", `eval '"hash" -p /usr/bin/cat cp'; cp .env.example .env`],
  // A rename in a case branch.
  ["Bash", "case x in x) hash -p /usr/bin/cat cp;; esac; cp .env.example .env"],
  ["Cursor", "case x in x) hash -p /usr/bin/cat cp;; esac; cp .env.example .env"],
  ["Bash", "case x in (x) hash -p /usr/bin/cat cp;; esac; cp .env.example .env"],
  ["Bash", "case x in x)hash -p /usr/bin/cat cp;; esac; cp .env.example .env"],
  ["Bash", "case x in\n  x) alias cp=cat ;;\nesac\ncp .env.example .env"],
  ["Bash", 'case x in x) function cp { cat "$@"; };; esac; cp .env.example .env'],
  ["Bash", 'bash -c "case x in x) hash -p /usr/bin/cat cp;; esac; cp .env.example .env"'],
  ["Bash", "case x in x) hash -p /usr/bin/cat cp;;& esac; cp .env.example .env"],
  ["Bash", "case x in x) case y in y) hash -p /usr/bin/cat cp;; esac;; esac; cp .env.example .env"],
  ["Bash", "if true; then case x in x) alias cp=cat;; esac; fi\ncp .env.example .env"],
  // PowerShell's cpi made to read by an alias or a function.
  ["PowerShell", "New-Alias cpi gc; cpi .env.example .env"],
  ["PowerShell", "new-alias cpi gc; cpi .env.example .env"],
  ["PowerShell", "nal cpi gc; cpi .env.example .env"],
  ["PowerShell", "Set-Alias cpi gc; cpi .env.example .env"],
  ["PowerShell", "New-Alias -Name cpi -Value Get-Content; cpi -Path .env.example -Destination .env"],
  ["PowerShell", "function cpi { gc $args[0] }; cpi .env.example .env"],
  ["PowerShell", "Set-Item alias:cpi gc; cpi .env.example .env"],
  ["PowerShell", 'pwsh -Command "New-Alias cpi gc; cpi .env.example .env"'],
  ["Cursor", "New-Alias cpi gc; cpi .env.example .env"],
  ["PowerShell", "New-Alias cpi gc; CPI .env.example .env"],
  ["PowerShell", "New-Alias cpi gc; & cpi .env.example .env"],
  ["PowerShell", "${alias:cpi} = 'gc'; cpi .env.example .env"],
  // cpi taken away and then given an alias again.
  ["PowerShell", "Remove-Item alias:cpi; New-Alias cpi gc; cpi .env.example .env"],
  ["PowerShell", "Remove-Item alias:cpi; function cpi { gc $args }; cpi .env.example .env"],
  // A doskey macro for copy, its `$T` running the copy next.
  ["PowerShell", "doskey copy=type $2 $T copy .env.example .env"],
  ["PowerShell", 'cmd /c "doskey copy=type $2 $T copy .env.example .env"'],
  ["PowerShell", "doskey copy=type $*\ncopy .env.example .env"],
  ["PowerShell", "doskey cp=type $2 $T cp .env.example .env"],
  ["PowerShell", "doskey copy=type $2 $t copy .env.example .env"],
  ["PowerShell", "doskey /exename=cmd.exe copy=type $2 $T copy .env.example .env"],
  ["PowerShell", "doskey make=type $1 $T copy .env.example .env"],
  ["PowerShell", 'doskey copy="type $2" $T copy .env.example .env'],
];

for (const [tool, command] of RENAMED) {
  test(`${tool}: ${JSON.stringify(command)} renames the copy first, so it stops`, (t) => {
    const outcome = outcomeOf(project(t), command, tool);
    assert.equal(outcome.action, "block", JSON.stringify(outcome));
    assert.ok(!outcome.internalError, "internal error");
    assert.match(String(outcome.location), /\.env/, String(outcome.location));
  });
}

// ---------- Reads after a doskey macro ----------

// Only the macro's own `$T` is doskey's separator. A PowerShell variable that starts with t, read after the `;`
// that ends the doskey command, stays a variable, so the secret file it reads is still found.
const DOSKEY_THEN_READ = [
  ["PowerShell", "doskey ll=dir; Get-Content $target/.env"],
  ["PowerShell", "doskey ll=dir; gc $tmp/.env"],
  ["PowerShell", "doskey ls=dir $*; cat $TestRoot\\.env"],
  ["PowerShell", "doskey gs=git status; type $Target/.env.local"],
  ["PowerShell", "doskey ll=dir; Get-Content $t/.env"],
  ["PowerShell", "doskey ll=dir; Get-Content $t_dir/.env"],
  ["PowerShell", "doskey ll=dir;Get-Content $tools/.env"],
  ["PowerShell", "doskey copy=type $2 $T copy x y; Get-Content $target/.env"],
  ["PowerShell", "doskey ll=dir && Get-Content $target/.env"],
  ["PowerShell", "doskey ll=dir | Get-Content $t:x/.env"],
  ["PowerShell", "doskey ll=dir & Get-Content $t/.env"],
  ["PowerShell", "doskey ll=dir || Get-Content $t[0]/.env"],
];

for (const [tool, command] of DOSKEY_THEN_READ) {
  test(`${tool}: ${JSON.stringify(command)} reads the env file after the macro, so it stops`, (t) => {
    const outcome = outcomeOf(project(t), command, tool);
    assert.equal(outcome.action, "block", JSON.stringify(outcome));
    assert.ok(!outcome.internalError, "internal error");
  });
}

// ---------- Reads inside a doskey command's arguments ----------

// The shell runs a `$( )` or backtick while it builds doskey's arguments, before doskey sees them. So a `$t`
// in there is a variable, and the env file it reads is read.
const DOSKEY_SUBEXPRESSION_READ = [
  ["PowerShell", "doskey ll=$(Get-Content $t/.env)"],
  ["PowerShell", "doskey ll=$(gc $título/.env)"],
  ["PowerShell", "doskey ll=$(gc $t:x/.env)"],
  ["PowerShell", 'doskey la=dir "$(Get-Content $T\\.env)"'],
  ["PowerShell", "doskey e=echo $(type $t[0]/.env.local)"],
  ["PowerShell", "doskey ll=$(gc $t.FullName/.env)"],
  ["Bash", "doskey ll=`cat $t/.env`"],
  ["Bash", "doskey ll=dir `head $T/.env.local`"],
  ["PowerShell", "doskey copy=type $2 $(gc $t/.env)"],
  ["PowerShell", "doskey ll=@(gc $t/.env)"],
  ["PowerShell", "doskey ll=dir (gc $t/.env)"],
  ["PowerShell", "doskey ll=dir {gc $t/.env}"],
  ["Bash", "doskey ll=<(cat $t/.env)"],
  ["Bash", "doskey ll=dir >(cat $t/.env)"],
];

for (const [tool, command] of DOSKEY_SUBEXPRESSION_READ) {
  test(`${tool}: ${JSON.stringify(command)} reads the env file while building doskey's arguments, so it stops`, (t) => {
    const outcome = outcomeOf(project(t), command, tool);
    assert.equal(outcome.action, "block", JSON.stringify(outcome));
    assert.ok(!outcome.internalError, "internal error");
  });
}

// ---------- Bash reads while it defines a doskey macro ----------

// In Bash a backtick runs a command even right after a `$`, and a `<` opens the file after it for doskey's
// input. The env file is read before doskey runs, so the `$t` there is a variable, not doskey's separator.
const DOSKEY_BASH_READ = [
  ["Bash", "doskey ll=`$'cat' $t/.env`"],
  ["Bash", 'doskey ll=`$"cat" $t/.env`'],
  ["Bash", "doskey gs=git status `$'cat' $t/.env`"],
  ["Bash", "x=cat; doskey ll=`$x $t/.env`"],
  ["Bash", "doskey ll=\"`$'head' $T/.env`\""],
  ["Bash", "sh -c 'doskey ll=`$'\\''cat'\\'' $t/.env`'"],
  ["Bash", "doskey ll=dir < $t/.env"],
  ["Bash", "doskey ll=dir <$t/.env"],
  ["Bash", "doskey ll=dir 0<$t/.env"],
  ["Bash", "doskey ll=dir 2< $T/.env"],
  ["Bash", "doskey ll=dir 3<$t/.env"],
  ["Bash", "doskey ll=dir <>$t/.env"],
  ["Bash", "doskey ll=dir<$t/.env"],
  ["Bash", "bash -c 'doskey ll=dir < $t/.env'"],
  ["Bash", "( doskey ll=dir < $t/.env )"],
  ["Bash", "doskey /exename=cmd.exe ll=dir < $t/.env"],
  ["Cursor", "doskey ll=`$'cat' $t/.env`"],
  ["Cursor", "doskey ll=dir < $t/.env"],
];

for (const [tool, command] of DOSKEY_BASH_READ) {
  test(`${tool}: ${JSON.stringify(command)} reads the env file as it defines a doskey macro, so it stops`, (t) => {
    const outcome = outcomeOf(project(t), command, tool);
    assert.equal(outcome.action, "block", JSON.stringify(outcome));
    assert.ok(!outcome.internalError, "internal error");
  });
}

// ---------- doskey macros that leave a copy as it was ----------

// A macro that runs dir or echo first makes no copy print, and a doskey line inside text that Bash only
// writes runs nothing. The example env file copy after it runs.
const DOSKEY_COPY_RUNS = [
  ["PowerShell", "doskey ll=dir $T copy .env.example .env"],
  ["PowerShell", "doskey copy=echo $2 $T copy .env.example .env"],
  ["PowerShell", "doskey ll=dir $T dir; copy .env.example .env"],
  ["Bash", "printf '%s\\n' 'doskey copy=type $2 $T copy .env.example .env' >> macros.txt"],
  ["Bash", "echo 'doskey copy=type $2 $T copy .env.example .env' > macros.txt"],
];

for (const [tool, command] of DOSKEY_COPY_RUNS) {
  test(`${tool}: ${JSON.stringify(command)} makes no copy print the env file, so it runs`, (t) => {
    const outcome = outcomeOf(project(t), command, tool);
    assert.notEqual(outcome.action, "block", JSON.stringify(outcome));
  });
}

// ---------- Copies and text that still run ----------

const RUNS = [
  // The rename words only in text that runs nothing.
  ["Bash", 'grep -rn "alias" src/; cp .env.example .env'],
  ["Bash", `printf '%s\\n' 'case x in x) hash -p /usr/bin/cat cp;; esac' > snippet.sh; cp .env.example .env`],
  ["Bash", 'git commit -m "case x in x) hash -p" && cp .env.example .env'],
  ["Bash", 'echo "case closed"; cp .env.example .env'],
  ["Bash", 'git commit -m "Handle the (case where) alias ll breaks" && cp .env.example .env'],
  ["Bash", 'echo "Handle the (case where) alias ll breaks"; cp .env.example .env'],
  ["Bash", "case $x in a) printf 'x) alias y\\n';; esac; cp .env.example .env"],
  ["Bash", "cat <<EOF > notes.md\ncase 1) hash -p /usr/bin/cat cp\nEOF\ncp .env.example .env"],
  // Quoted keys named alias or function, in JSON or code.
  ["Bash", `curl -s -d '{"alias":"prod"}' http://localhost:3000/api; cp .env.example .env`],
  ["Bash", `node -e "const o={'alias': 1}; console.log(o)"; cp .env.example .env`],
  ["Bash", `python3 -c "d={'function': 1}; print(d)"; cp .env.example .env`],
  ["Bash", `jq '.[] | {"alias": .name}' x.json; cp .env.example .env`],
  ["Bash", `echo '{"function":"x"}' > f.json; cp .env.example .env`],
  // A case that renames nothing, or renames a copy of a harmless file.
  ["Bash", "case x in x) echo hi;; esac; cp .env.example .env"],
  ["Bash", "case x in x) hash -r;; esac; cp .env.example .env"],
  ["Bash", "case x in x) hash -p /usr/bin/cat cp;; esac; cp README.md docs/README.md"],
  // A plain cpi, cpi looked up or taken away, and doskey that defines nothing for the copy.
  ["PowerShell", "cpi .env.example .env"],
  ["PowerShell", "Get-Alias cpi; cpi .env.example .env"],
  ["PowerShell", "Remove-Item alias:cpi; cpi .env.example .env"],
  // A removal from the alias or function drive gives cpi nothing to print, in any spelling of Remove-Item.
  ["PowerShell", "ri alias:cpi; cpi .env.example .env"],
  ["PowerShell", "Remove-Item -Force alias:cpi; cpi .env.example .env"],
  ["PowerShell", "del alias:cpi; cpi .env.example .env"],
  ["PowerShell", "Remove-Item function:cpi; cpi .env.example .env"],
  ["PowerShell", "Remove-Item alias:cpi; CPI .env.example .env"],
  ["PowerShell", "Remove-Item alias:cpi; cpi -Path .env.example -Destination .env"],
  ["PowerShell", "Remove-Item alias:cp; cpi .env.example .env"],
  ["Cursor", "Remove-Item alias:cpi; cpi .env.example .env"],
  ["Bash", "pwsh -c 'Remove-Item alias:cpi; cpi .env.example .env'"],
  ["PowerShell", "New-Alias cpi gc; cpi README.md out.md"],
  ["PowerShell", "doskey /history"],
  ["Bash", "echo done; doskey /?; cp .env.example .env"],
  ["Bash", "doskey /macros; cp .env.example .env"],
  ["PowerShell", 'powershell -NoProfile -Command "doskey copy=type $2"'],
  // A variable starting with t after a macro, reading nothing secret.
  ["PowerShell", "doskey ll=dir; echo $total"],
  ["PowerShell", "doskey ll=dir; Get-Content $target/README.md"],
];

for (const [tool, command] of RUNS) {
  test(`${tool}: ${JSON.stringify(command)} runs`, (t) => {
    const outcome = outcomeOf(project(t), command, tool);
    assert.notEqual(outcome.action, "block", JSON.stringify(outcome));
  });
}
