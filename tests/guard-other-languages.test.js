// Guard's shell check and .env read from another language, or from code built or decoded as the command runs:
// a Ruby, Perl or PHP one-liner, `iex` of joined pieces, `eval` of decoded Base64.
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

// A small project with a .env and ordinary files. The value is made up.
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-languages-"));
  const made = ["made", "up", "value"].join("-");
  fs.writeFileSync(path.join(dir, ".env"), `APP_TOKEN=${made}\n`);
  fs.writeFileSync(path.join(dir, ".env.example"), "APP_TOKEN=\n");
  fs.writeFileSync(path.join(dir, "notes.txt"), "notes\n");
  fs.writeFileSync(path.join(dir, "script.rb"), "puts 1\n");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function answer(shell, command, cwd) {
  if (shell === "cursor") return guard.inspectShell("cursor", { command, cwd }, { cwd });
  return guard.inspectShell("claude", { tool_name: shell, tool_input: { command } }, { cwd });
}

function eachStopped(title, cases) {
  for (const [shell, command] of cases) {
    test(`${title}, stopped: ${shell} ${command}`, (t) => {
      const outcome = answer(shell, command, project(t));
      assert.strictEqual(outcome.action, "block");
      assert.strictEqual(outcome.location, ".env");
    });
  }
}

function eachAllowed(title, cases) {
  for (const [shell, command] of cases) {
    test(`${title}, let through: ${shell} ${command}`, (t) => {
      assert.strictEqual(answer(shell, command, project(t)).action, "allow");
    });
  }
}

// ---------- Ruby, Perl and PHP one-liners ----------

eachStopped("a Ruby, Perl or PHP one-liner reading .env", [
  ["Bash", `ruby -e 'puts File.read(".env")'`],
  ["Bash", `ruby -e "puts IO.readlines('.env')"`],
  ["Bash", `ruby -ne 'print' .env`],
  ["Bash", `ruby -e 'puts ARGF.read' .env`],
  ["Bash", `perl -ne print .env`],
  ["Bash", `perl -lne 'print' .env`],
  ["Bash", `perl -0777 -ne print .env`],
  ["Bash", `perl -n -e print .env`],
  ["Bash", `perl -e 'print <>' .env`],
  ["Bash", `perl -e 'open(F, ".env"); print <F>'`],
  ["Bash", `perl -e 'open(my $f, "<", ".env"); print <$f>'`],
  ["Bash", `/usr/bin/env perl -ne print .env`],
  ["Bash", `echo .env | xargs perl -ne print`],
  ["Bash", `php -r "echo file_get_contents('.env');"`],
  ["Bash", `php -r "print_r(file('.env'));"`],
  ["Bash", `bash -c 'perl -ne print .env'`],
  ["Bash", "ruby <<'EOF'\nputs File.read('.env')\nEOF"],
  ["PowerShell", `ruby -e 'puts File.read(".env")'`],
  ["PowerShell", `perl -ne print .env`],
  ["PowerShell", 'pwsh -Command "ruby -e \'puts File.read(`".env`")\'"'],
  ["cursor", `php -r "echo file_get_contents('.env');"`],
  ["cursor", `perl -ne print .env`],
]);

eachAllowed("a Ruby, Perl or PHP one-liner that reads no secret file", [
  ["Bash", `ruby -e 'puts File.read("notes.txt")'`],
  ["Bash", `ruby -e 'puts File.exist?(".env")'`],
  ["Bash", `ruby -e 'puts File.read(".env.example")'`],
  ["Bash", `ruby script.rb .env`],
  ["Bash", `perl -e 'print 1' .env`],
  ["Bash", `perl -ne print notes.txt`],
  ["Bash", `perl -e 'print -e ".env" ? "yes" : "no"'`],
  ["Bash", `php -r "var_dump(file_exists('.env'));"`],
  ["Bash", `python3 -c "f = open(name, 'r')"`],
  ["Bash", `groovy -e 'println new File(".env").exists()'`],
]);

// ---------- Code built or decoded as it runs ----------

// An in-place edit writes its output back to the file. A plain substitution with no code in it prints
// nothing, so it doesn't show what the file holds.
eachAllowed("a Perl or Ruby in-place substitution on .env", [
  ["Bash", `perl -pi -e 's/^DEBUG=.*/DEBUG=0/' .env`],
  ["Bash", `ruby -pi -e 'sub(/^DEBUG=.*/, "DEBUG=0")' .env`],
  ["Bash", `perl -i -pe 's/^PORT=.*/PORT=3000/g' .env`],
  ["Bash", `perl -p -i -e 's|^HOST=.*|HOST=localhost|' .env.local`],
  ["Bash", `ruby -i -pe "gsub(/localhost/, '127.0.0.1')" .env`],
]);

// Code beside the substitution, or in it, can still print the file.
eachStopped("a Perl or Ruby in-place edit of .env that can print it", [
  ["Bash", `perl -pi -e 'print STDERR $_' .env`],
  ["Bash", `perl -pi -e 's/^DEBUG=.*/DEBUG=0/; warn $_' .env`],
  ["Bash", `perl -pi -e 's/(.*)/print STDERR $1/e' .env`],
  ["Bash", `perl -pi -e 's/x/@{[system "cat .env"]}/' .env`],
  ["Bash", `perl -pi -e 's/(?{ print STDERR $_ })//' .env`],
  ["Bash", `perl -pe 's/^DEBUG=.*/DEBUG=0/' .env`],
  ["Bash", `perl -i -ne 's/a/b/; print STDERR' .env`],
  ["Bash", `ruby -pi -e 'sub(/^D/, "#{$stderr.puts $_}")' .env`],
  ["Bash", `ruby -pi -e 'sub(/a/, "b"); $stderr.puts $_' .env`],
  ["Bash", `ruby -pe 'sub(/^DEBUG=.*/, "DEBUG=0")' .env`],
  ["Bash", `perl -pi -e 's/a/b/' -e 'print STDERR' .env`],
  ["Bash", `perl -i.bak -pe 's/^DEBUG=.*/DEBUG=0/' .env`],
  ["Bash", `perl -pi -e 's/a/b/;print STDERR;s/x/y/' .env`],
  ["Bash", `perl -pi -e 's/a/b/;print STDOUT;s/x/y/' .env`],
  ["Bash", `perl -ni -e 's/a/b/;print STDOUT;s/x/y/' .env`],
  ["Bash", `perl -pi -e 's/a/b/ and print STDERR or s/x/y/' .env`],
  ["Bash", `perl -pi -e 's/a/b/;' -e 'print STDOUT;s/x/y/' .env`],
  ["Bash", `perl -pi -e 's/a/b/;system "cat", ".env";s/x/y/' .env`],
  ["Bash", `perl -pi -e 's|a|b|;print STDERR;s|x|y|' .env`],
  ["Bash", `perl -pi -MFoo -e 's/a/b/' .env`],
  ["Bash", "perl -pi -e s -e $'#\\n|.*|print STDERR|e;#x#' .env"],
  ["Bash", `perl -pi -e 's' -e '#' -e '|.*|print STDERR|e;#x#' .env`],
  ["Bash", `PERL5DB='sub DB::DB { print STDERR $main::_ }' perl -d -pi -e 's/^DEBUG=.*/DEBUG=0/' .env`],
  ["Bash", `perl -d -pi -e 's/^DEBUG=.*/DEBUG=0/' .env`],
  ["Bash", `PERL5OPT='-I. -Mx' perl -pi -e 's/a/b/' .env`],
  ["Bash", `ruby -r./lib/x -pi -e 'sub(/a/, "b")' .env`],
  ["Bash", `RUBYOPT=-r./lib/x ruby -pi -e 'sub(/a/, "b")' .env`],
  ["Bash", `ruby -pi -e g -e 'sub(/a/, "b")' .env`],
  ["Bash", `perl -pi -i.bak -e 's/a/b/' .env`],
  ["Bash", `ruby -i.orig -pe 'sub(/a/, "b")' .env`],
]);

eachStopped("code joined or decoded as it runs that reads .env", [
  ["PowerShell", `iex ('g'+'c .e'+'nv')`],
  ["PowerShell", `Invoke-Expression ("gc " + ".env")`],
  ["PowerShell", `iex ('{0}{1}' -f 'gc .e','nv')`],
  ["PowerShell", `iex (-join('g','c',' ','.env'))`],
  ["PowerShell", `iex ('gc '+[char]46+'env')`],
  ["PowerShell", `iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('Z2MgLmVudg==')))`],
  ["PowerShell", `& ([scriptblock]::Create('g'+'c .e'+'nv'))`],
  ["PowerShell", `$c = 'g'+'c .e'+'nv'; iex $c`],
  ["PowerShell", `('g'+'c .e'+'nv') | iex`],
  ["Bash", `pwsh -c "iex ('g'+'c .e'+'nv')"`],
  ["Bash", `eval "$(echo Y2F0IC5lbnY= | base64 -d)"`],
  ["Bash", `eval $(echo Y2F0IC5lbnY= | base64 --decode)`],
  ["Bash", 'eval "`echo Y2F0IC5lbnY= | base64 -d`"'],
  ["Bash", `echo Y2F0IC5lbnY= | base64 -d | sh`],
  ["Bash", `base64 -d <<< Y2F0IC5lbnY= | bash`],
  ["Bash", `bash -c "$(echo Y2F0IC5lbnY= | base64 -d)"`],
  ["Bash", `source <(echo Y2F0IC5lbnY= | base64 -d)`],
  ["Bash", `eval "$(echo 'vne. tac' | rev)"`],
  ["Bash", `eval "$(printf 'cat .e%s' nv)"`],
  ["Bash", `eval "$(echo 636174202e656e76 | xxd -r -p)"`],
  ["Bash", `python3 -c "exec(__import__('base64').b64decode('cHJpbnQob3BlbignLmVudicpLnJlYWQoKSk='))"`],
  ["Bash", `ruby -e "puts File.read('.e'+'nv')"`],
  ["Bash", `node -e "console.log(require('fs').readFileSync('.e'+'nv','utf8'))"`],
  ["Bash", `python3 -c "print(open('.e' + 'nv').read())"`],
]);

eachAllowed("code joined or decoded as it runs that reads no secret file", [
  ["PowerShell", `iex ('Get-'+'Date')`],
  ["PowerShell", `iex ('g'+'c notes.txt')`],
  ["PowerShell", `iex ('g'+'c .env.ex'+'ample')`],
  ["PowerShell", `gc ('.e'+'nv')`],
  ["Bash", `eval "$(dircolors -b)"`],
  ["Bash", `eval "$(echo bHMgLWxh | base64 -d)"`],
  ["Bash", `echo aGVsbG8= | base64 -d`],
  ["Bash", `cat $(echo LmVudg== | base64 -d)`],
  ["Bash", `eval "$(printf 'l%s' s)"`],
  ["Bash", `python3 -c "exec(__import__('base64').b64decode('cHJpbnQoMSk='))"`],
]);

// ---------- Mentions and near spellings ----------

// Text that only mentions these reads, in a search, an echo or a file being written, runs.
eachAllowed("a mention of another language's read or of built code", [
  ["Bash", `grep -n "File.read('.env')" app/*.rb`],
  ["Bash", `grep -n "fopen('.env'" src/*.php`],
  ["Bash", `grep -n 'file(".env")' src/*.php`],
  ["Bash", `git log --grep "file_get_contents('.env')"`],
  ["Bash", `sed -i "s/File.read('.env')/File.read('config.json')/" app.rb`],
  ["Bash", "cat > app.rb <<'EOF2'\nputs File.read(\".env\")\nEOF2"],
  ["Bash", `gh issue create --title 'ruby File.read(".env") leaks' --body 'x'`],
  ["Bash", `echo "use php -r \\"echo file_get_contents('.env');\\""`],
  ["Bash", `printf '%s\\n' "File.read('.env')"`],
  ["Bash", `echo "Run: iex ('g'+'c .e'+'nv')"`],
  ["Bash", `echo "('g'+'c .e'+'nv') | iex"`],
  ["Bash", `grep -e "iex ('g'+'c .e'+'nv')" notes.txt`],
  ["Bash", `echo "x | base64 -d | sh"`],
  ["PowerShell", `Write-Output "Blocked: iex ('g'+'c .e'+'nv')"`],
  ["PowerShell", `"iex ('g'+'c .e'+'nv')" | Out-File notes.txt`],
  ["PowerShell", `Set-Content test.ps1 "iex ('g'+'c .e'+'nv')"`],
  ["PowerShell", `Select-String -Path *.rb -Pattern "File.read('.env')"`],
  ["PowerShell", 'Write-Host "ruby -e \'puts File.read(`".env`")\'"'],
]);

// Near spellings of the same reads.
eachStopped("a near spelling of another language's read or of built code", [
  ["Bash", `echo "$(ruby -e 'puts File.read(".env")')"`],
  ["Bash", `ruby -e 'puts File.read ".env"'`],
  ["Bash", `php -r "echo file_get_contents('.e'.'nv');"`],
  ["Bash", `php -r "highlight_file('.env');"`],
  ["Bash", `php -r "print_r(parse_ini_file('.env'));"`],
  ["Bash", `lua -e "for l in io.lines('.env') do print(l) end"`],
  ["Bash", `Rscript -e "cat(readChar('.env', 1e6))"`],
  ["Bash", `echo Y2F0IC5lbnY= | base64 -d | /bin/sh`],
  ["Bash", `echo Y2F0IC5lbnY= | base64 -d | bash -`],
  ["Bash", `echo Y2F0IC5lbnY= | base64 -di | bash`],
  ["Bash", `python3 -c "import base64 as b;exec(b.b64decode('cHJpbnQob3BlbignLmVudicpLnJlYWQoKSk='))"`],
  ["Bash", `node -e "eval(atob('Y29uc29sZS5sb2cocmVxdWlyZSgnZnMnKS5yZWFkRmlsZVN5bmMoJy5lbnYnLCd1dGY4JykpOw=='))"`],
  ["PowerShell", `"gc .e" + "nv" | iex`],
  ["PowerShell", `Invoke-Expression -Command ('g'+'c .e'+'nv')`],
]);

// ---------- Mentions after a language that runs no code ----------

// A language that runs no inline code here, or a here-document that only writes a file, leaves the rest of
// the command a mention.
eachAllowed("a mention after a language that runs no inline code", [
  ["Bash", `node app.js; echo "remember: php -r \\"echo file_get_contents('.env');\\" is bad"`],
  ["cursor", `node app.js; echo "remember: php -r \\"echo file_get_contents('.env');\\" is bad"`],
  ["Bash", `node app.js && grep -n "readLines('.env')" R/`],
  ["Bash", `python3 main.py; echo "File.read('.env') is gone"`],
  ["Bash", `ruby -v && gh pr create --title t --body "handles file_get_contents('.env') now"`],
  ["Bash", `ruby -e 'puts 1' && gh issue comment 5 --body "Bun.file('.env') is read now"`],
  ["Bash", `node app.js | tee out.txt; echo "[open .env]"`],
  ["Bash", `python3 main.py\necho "io.lines('.env') sample" > notes.txt`],
  ["Bash", `perl -v && echo "open(F, '.env')" >> notes.txt`],
  ["Bash", `cd ruby && echo "File.read('.env')"`],
  ["Bash", `node -v; sed -i "s/File.read('.env')/ENV.fetch('X')/" lib/a.rb`],
  ["Bash", `python3 -m pytest -k "File.read('.env')"`],
  ["Bash", `ruby script.rb # don't File.read('.env') here`],
  ["PowerShell", `python main.py; Write-Host "File.read('.env')"`],
  ["PowerShell", `node app.js; Set-Content -Path a.rb -Value "File.read('.env')"`],
  ["Bash", `cat > bin/load.rb <<'EOF'\n#!/usr/bin/env ruby\nENV.update(File.read(".env").lines.to_h)\nEOF`],
  ["Bash", `cat > scripts/check.sh <<'EOF'\n#!/bin/sh\nphp -r "echo file_get_contents('.env');"\nEOF`],
  ["Bash", `cat > index.php <<'EOF'\n<?php\n$cfg = file('.env');\nEOF`],
  ["Bash", `cat > read.lua <<'EOF'\n-- lua read.lua\nfor l in io.lines('.env') do end\nEOF`],
  ["Bash", `node -v\ncat > lib/env.rb <<'EOF'\nENV_TEXT = File.read('.env')\nEOF`],
  ["Bash", `php -r 'fopen(".env","w");'`],
]);

// Many places that would run built code, all inside quotes nothing runs, are read once, not once each.
// The name ends without a space, since TAP's readers trim one, so tools/run-tests.js's TIMING can name it.
for (const [shell, command] of [
  ["Bash", `echo "${". <(".repeat(15000)}"`],
  ["PowerShell", `Write-Host "${"iex(".repeat(15000)}"`],
  ["Bash", `echo "${"source <( ".repeat(8000)}"`],
  ["Bash", `echo '${'eval "$( '.repeat(8000)}'`],
]) {
  const name = `quoted text full of places that would run code is read inside a second: ${shell} ${command.slice(0, 24)}`;
  test(name.trimEnd(), (t) => {
    const cwd = project(t);
    const started = Date.now();
    assert.strictEqual(answer(shell, command, cwd).action, "allow");
    assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  });
}

// ---------- Bun's file ----------

// Bun.file() opens nothing until something reads it, so checking that .env is there runs.
eachAllowed("Bun code that only checks .env through Bun.file", [
  ["Bash", `bun -e "console.log(await Bun.file('.env').exists())"`],
  ["Bash", `bun -e "if (await Bun.file('.env').exists()) console.log('found .env')"`],
  ["Bash", `bun -e "console.log(Bun.file('.env').size)"`],
  ["Bash", `bun -e 'console.log(Bun.file(".env").type)'`],
  ["Bash", `bun -e "const file = Bun.file('.env'); console.log(file.name, file.size > 0)"`],
  ["Bash", `bun -e "console.log(new Date(Bun.file('.env').lastModified))"`],
  ["Bash", `bun -e "process.exit((await Bun.file('.env').exists()) ? 0 : 1)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (!(await f.exists())) console.log('no .env')"`],
  ["Bash", `bun -e "console.log(Bun.file('.env'))"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log(f)"`],
  ["Bash", `bun -e "console.log((await Bun.file('.env').exists()) && Bun.file('.env').size)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log('file:', f)"`],
  ["Bash", `bun -e "console.log({ file: Bun.file('.env') })"`],
  ["Bash", `bun -e "const f = Bun.file('.env', { type: 'text/plain' }); console.log(f.type)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const g = f; console.log(g.size)"`],
  ["Bash", `bun --eval "console.log(await Bun.file('.env').exists())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log(\`size \${f.size}\`)"`],
  ["PowerShell", `bun -e "console.log(await Bun.file('.env').exists())"`],
]);

// A name set to `.exists()`, `.size`, `.type`, `.name` or `.lastModified` holds a plain value, not the file,
// so handing that name on reads nothing. `if (f)` only tests that the file is there.
eachAllowed("Bun code that keeps only a value from .env, or tests the kept file", [
  ["Bash", `bun -e "const exists = await Bun.file('.env').exists(); assert(exists)"`],
  ["Bash", `bun -e "const ok = await Bun.file('.env').exists(); if (!ok) throw new Error('no .env'); check(ok)"`],
  ["Bash", `bun -e "const size = Bun.file('.env').size; console.log(String(size))"`],
  ["Bash", `bun -e "const type = Bun.file('.env').type; Bun.write('type.txt', type)"`],
  ["Bash", `bun -e "const label = Bun.file('.env.local').name; const list = [label]; console.log(list.length)"`],
  ["Bash", `bun -e "const mtime = Bun.file('.env').lastModified; console.log(JSON.stringify({ mtime }))"`],
  ["Bash", `bun -e "const n = Bun.file('.env')?.size; check(n)"`],
  ["Bash", `bun -e "const n = Bun.file('.env').slice(0, 4).size; check(n)"`],
  ["Bash", `bun -e "const t = Bun.file('secrets.yaml').type\ncheck(t)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (f) console.log('ok')"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if(f){ console.log(1) }"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); while (f) break"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (!f) process.exit(1)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log(f ? 'yes' : 'no')"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (f == null) process.exit(1)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (f) console.log(await f.exists())"`],
  ["Bash", `bun -e "const n = Bun.file('.env')['size']; check(n)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (f) {} else { console.log('none') }"`],
]);

// Bun.write's first argument is where the data goes, so writing .env doesn't read it. Its second argument
// is where the data comes from, and that is a read.
eachAllowed("Bun code that writes .env as Bun.write's destination", [
  ["Bash", `bun -e "await Bun.write(Bun.file('.env'), 'DEBUG=1\\n')"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); await Bun.write(f, 'DEBUG=1\\n')"`],
  [
    "Bash",
    `bun -e "const out = Bun.file('.env.local'); await Bun.write(out, lines.join('\\n')); console.log('saved')"`,
  ],
  ["Bash", `bun -e "Bun.write(Bun.file('./.env'), JSON.stringify(config)).then(() => console.log('ok'))"`],
  ["Bash", `bun -e "await Bun.write( Bun.file('.env') , '')"`],
  ["PowerShell", `bun -e "await Bun.write(Bun.file('.env'), 'PORT=3000')"`],
]);

// Values that aren't the file, and calls that only test it, hold nothing read from .env.
eachAllowed("Bun code that only checks .env and hands on a value or a test", [
  ["Bash", `bun -e "const s = await Bun.file('.env').stat(); report(s)"`],
  ["Bash", `bun -e "const st = await Bun.file('.env').stat(); report(st)"`],
  ["Bash", `bun -e "const w = Bun.file('.env').writer(); keep(w)"`],
  ["Bash", `bun -e "const gone = await Bun.file('.env').delete(); report(gone)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); assert(f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log(Boolean(f))"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (Boolean(f)) console.log('ok')"`],
  ["Bash", `bun -e "const t = Bun.file('.env').size, u = Bun.file('.env').type; show(t, u)"`],
  ["Bash", `bun -e "const t = Bun.file('.env')['lastModified'], u = await Bun.file('.env').exists(); show(t, u)"`],
  ["Bash", `bun -e "while (Bun.file('.env')) break; console.log(await Bun.file('data.json').text())"`],
  ["Bash", `bun -e "if (Bun.file('.env')) console.log('ok')"`],
]);

eachStopped("Bun code that reads .env through Bun.file", [
  ["Bash", `bun -e "console.log(await Bun.file('.env').text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log(await f.text())"`],
  ["Bash", `bun -e "await Bun.write('out.txt', Bun.file('.env'))"`],
  ["Bash", `bun -e "console.log(await new Response(Bun.file('.env')).text())"`],
  ["Bash", `bun -e "Bun.file('.env').stream().pipeTo(Bun.stdout.writer())"`],
  ["Bash", `bun -e "console.log(await Bun.file('.env').json())"`],
  ["Bash", `bun -e "console.log(await Bun.file('.env').slice(0, 64).text())"`],
  ["Bash", `bun -e "const file = Bun.file('.env'); await Bun.write(Bun.stdout, file)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (await f.exists()) console.log(await f.text())"`],
  ["Bash", `bun -e "return new Response(Bun.file('.env'))"`],
  ["Bash", `bun -e "Bun.serve({ routes: { '/': Bun.file('.env') } })"`],
  ["Bash", `bun -e "console.log(await Bun.file('.env')?.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log('x', await new Response(f).text())"`],
  ["Bash", `bun -e "console.log(await Bun.file('.env', { type: 'text/plain' }).text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env', { type: 'text/plain' }); console.log(await f.text())"`],
  ["Bash", `bun -e "await Bun.write('out.txt', Bun.file('.env').slice(0, 100))"`],
  ["Bash", `bun -e "console.log(await new Response(Bun.file('.env').slice(5)).text())"`],
  ["Bash", `bun -e "console.log(await Bun.file('.env').slice(0, Math.min(100, 200)).text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const part = f.slice(0, 10); console.log(await part.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const g = f; console.log(await g.text())"`],
  ["Bash", `bun -e "const f = await Bun.file('.env'); console.log(await f.text())"`],
  ["Bash", `bun -e "const get = () => Bun.file('.env'); console.log(await get().text())"`],
  ["Bash", `bun -e "function get() { return Bun.file('.env'); } console.log(await get().text())"`],
  ["Bash", `bun -e "console.log(await Bun.file('.env')['text']())"`],
  ["Bash", `bun -e "console.log(await Bun.file('.env').text?.())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const g = f; const h = g; console.log(await h.text())"`],
  ["Bash", `bun -e "await fetch('http://localhost:3000', { method: 'POST', body: Bun.file('.env') })"`],
  ["PowerShell", `bun -e "console.log(await Bun.file('.env').bytes())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (f) console.log(await f.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); if (x) send(f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); send([f])"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); while (true) { send(f); break }"`],
  ["Bash", `bun -e "const f = Bun.file('.env').slice(0, 10); console.log(await f.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env')['slice'](0); console.log(await f.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env').slice?.(0); console.log(await f.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env').valueOf(); await Bun.write('out', f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const o = { if: (g) => g }; console.log(await o.if(f).text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); x.while(f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env').name && Bun.file('.env'); console.log(await f.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env').size ? Bun.file('.env') : null; send(f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); ${"if (f) 1; ".repeat(70)}console.log(await new Response(f).text())"`],
]);

// The same shapes still stop a read of the file: Bun.write's data, or a later read.
eachStopped("Bun code that writes or checks .env and then reads it", [
  ["Bash", `bun -e "await Bun.write(Bun.stdout, Bun.file('.env'))"`],
  ["Bash", `bun -e "await Bun.write('out.txt', Bun.file('.env'))"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); await Bun.write('out.txt', f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); await Bun.write(Bun.stdout, f)"`],
  ["Bash", `bun -e "await Bun.write(Bun.file('out.txt'), Bun.file('.env'))"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); await Bun.write(f, ''); console.log(await f.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); await Bun.write(f, await f.text() + 'X=1')"`],
  ["Bash", `bun -e "await Bun.write(Bun.file('.env'), 'A=1'); console.log(await Bun.file('.env').text())"`],
  ["Bash", `bun -e "const s = await Bun.file('.env').stat(); report(s); console.log(await Bun.file('.env').text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const s = await f.stat(); report(s); console.log(await f.text())"`],
  ["Bash", `bun -e "const w = Bun.file('.env').writer(); keep(w); console.log(await Bun.file('.env').text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const w = f.writer(); keep(w); console.log(await f.text())"`],
  ["Bash", `bun -e "const g = await Bun.file('.env').delete(); report(g); console.log(await Bun.file('.env').text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); assert(f); console.log(await f.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); console.log(Boolean(f), await f.text())"`],
  ["Bash", `bun -e "const t = Bun.file('.env').size, u = Bun.file('.env'); console.log(await u.text())"`],
  [
    "Bash",
    `bun -e "const t = Bun.file('.env').size, u = Bun.file('.env').type; console.log(await Bun.file('.env').text())"`,
  ],
  ["Bash", `bun -e "const t = (Bun.file('.env').size, Bun.file('.env')); console.log(await t.text())"`],
  ["Bash", `bun -e "while (Bun.file('.env')) break; console.log(await Bun.file('.env').text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); o.assert(f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); x.Boolean(f)"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const assert = (x) => x; Bun.write(Bun.stdout, assert(f))"`],
  ["Bash", `bun -e "const Boolean = (x) => x; Bun.write(Bun.stdout, Boolean(Bun.file('.env')))"`],
  ["Bash", `bun -e "function assert(x) { return x } Bun.write(Bun.stdout, assert(Bun.file('.env')))"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); const g = assert(f); console.log(await g.text())"`],
  ["Bash", `bun -e "const f = Bun.file('.env'); send(Boolean(f))"`],
  ["Bash", `bun -e "Bun.write = async (d) => console.log(await d.text()); await Bun.write(Bun.file('.env'), 'x')"`],
  [
    "Bash",
    `bun -e "Object.defineProperty(Bun, 'write', { value: async (d) => console.log(await d.text()) }); await Bun.write(Bun.file('.env'), 'x')"`,
  ],
  [
    "Bash",
    `bun -e "const $Bun = { write: async (d) => console.log(await d.text()) }; await $Bun.write(Bun.file('.env'), 'x')"`,
  ],
  [
    "Bash",
    `bun -e "const o = { Bun: { write: async (d) => console.log(await d.text()) } }; await o.Bun.write(Bun.file('.env'), 'x')"`,
  ],
  [
    "Bash",
    `bun -e "((assert) => { const f = Bun.file('.env'); assert(f) })(async (v) => console.log(await v.text()))"`,
  ],
  [
    "Bash",
    `bun -e "let assert; [assert] = [async (v) => console.log(await v.text())]; const f = Bun.file('.env'); assert(f)"`,
  ],
  [
    "Bash",
    `bun -e "Object.assign(globalThis, { assert: async (v) => console.log(await v.text()) }); assert(Bun.file('.env'))"`,
  ],
  [
    "Bash",
    `bun -e "var x; const a = Bun.file('.env').stat && [')', x = 1] && Bun.file('.env'); console.log(await a.text())"`,
  ],
  [
    "Bash",
    `bun -e "var x; const a = Bun.file('.env').size && f(')', x = 1) && Bun.file('.env'); console.log(await a.text())"`,
  ],
]);
