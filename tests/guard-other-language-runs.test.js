// Guard's shell check and reads of a secret file through another language's command runner or module, a step
// it has to follow (a name kept, decoded or joined first), or an interpreter with a version in its name.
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

// ---------- Helpers ----------

// A small project with secret files and ordinary ones. The values are made up.
function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-language-runs-"));
  const made = ["made", "up", "value"].join("-");
  fs.writeFileSync(path.join(dir, ".env"), `APP_TOKEN=${made}\n`);
  fs.writeFileSync(path.join(dir, ".env.local"), `APP_TOKEN=${made}\n`);
  fs.writeFileSync(path.join(dir, ".env.example"), "APP_TOKEN=\n");
  fs.writeFileSync(path.join(dir, "secrets.yaml"), `password: ${made}\n`);
  fs.writeFileSync(path.join(dir, "notes.txt"), "notes\n");
  fs.writeFileSync(path.join(dir, "index.php"), "<?php echo 1;\n");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function answer(shell, command, cwd) {
  return guard.inspectShell("claude", { tool_name: shell, tool_input: { command } }, { cwd });
}

function eachStopped(title, cases) {
  for (const [shell, command] of cases) {
    test(`${title}, stopped: ${shell} ${command.slice(0, 90)}`, (t) => {
      assert.strictEqual(answer(shell, command, project(t)).action, "block");
    });
  }
}

function eachAllowed(title, cases) {
  for (const [shell, command] of cases) {
    test(`${title}, let through: ${shell} ${command.slice(0, 90)}`, (t) => {
      assert.strictEqual(answer(shell, command, project(t)).action, "allow");
    });
  }
}

// The same command said many times, then the one that reads.
function after(times, first, last) {
  return Array(times).fill(first).concat(last).join("; ");
}

// ---------- A command handed to a runner, or a module's read ----------

eachStopped("a command or module of another language reading .env", [
  ["Bash", `python3 -c "import subprocess; print(subprocess.check_output(['cat','.env']).decode())"`],
  ["Bash", `python -c "import subprocess; subprocess.call('cat .env', shell=True)"`],
  ["Bash", `node -e "require('child_process').execSync('cat .env')"`],
  ["Bash", `node -e "require('child_process').spawnSync('cat', ['.env'], {stdio: 'inherit'})"`],
  ["Bash", `perl -e 'system "cat .env"'`],
  ["Bash", `perl -MPath::Tiny -e 'print path(".env")->slurp'`],
  ["Bash", "php .env"],
  ["Bash", "php -f .env.local"],
  ["Bash", `ruby -e 'puts File.read(ARGV[0])' .env`],
  ["Bash", `x=$(echo Y2F0IC5lbnY= | base64 -d); eval "$x"`],
  ["Bash", `ruby -e 'puts File.new(".env").read'`],
  ["Bash", "bash <(echo Y2F0IC5lbnY= | base64 -d)"],
  ["Bash", `eval "$(printf '\\x63\\x61\\x74 .env')"`],
  ["PowerShell", "iex ('gc .exx'.Replace('xx','nv'))"],
  ["PowerShell", "& ('g'+'c') .env"],
  ["PowerShell", "$c = 'g'+'c'; & $c .env"],
  ["Bash", `deno eval "new Deno.Command('cat', {args: ['.env']}).spawn()"`],
  ["Bash", `ruby -e 'puts IO.popen(["cat", ".env"]).read'`],
  ["Bash", `sh -c "perl -e 'system \\"cat .env\\"'"`],
]);

eachAllowed("the same commands on an ordinary file, or not reading", [
  ["Bash", `python3 -c "import subprocess; print(subprocess.check_output(['ls','-la']).decode())"`],
  ["Bash", `node -e "require('child_process').execSync('git status', {stdio: 'inherit'})"`],
  ["Bash", `perl -e 'system "cat notes.txt"'`],
  ["Bash", "php index.php"],
  ["Bash", "php -l index.php"],
  ["Bash", "php --version"],
  ["Bash", `ruby -e 'puts File.read(ARGV[0])' .env.example`],
  ["Bash", `x=$(echo bHM= | base64 -d); eval "$x"`],
  ["Bash", `ruby -e 'File.new(".env", "w").write("A=1")'`],
  ["Bash", "bash <(echo ZGF0ZQ== | base64 -d)"],
  ["Bash", `eval "$(direnv hook bash)"`],
  ["PowerShell", "iex ('Get-Dxxe'.Replace('xx','at'))"],
  ["PowerShell", "& ('g'+'c') notes.txt"],
  ["PowerShell", "& ('Get-'+'Date')"],
]);

// ---------- Ruby's Pathname, Groovy's readers, and more shells for decoded text ----------

eachStopped("more ways of reading .env from another language or decoded text", [
  ["Bash", `ruby -rpathname -e 'puts Pathname(".env").read'`],
  ["Bash", `groovy -e 'new File(".env").eachLine { println it }'`],
  ["Bash", `groovy -e 'new File(".env").withReader { r -> println r.text }'`],
  ["PowerShell", "'g'+'c .env' | ForEach-Object { iex $_ }"],
  ["Bash", "echo Y2F0IC5lbnY= | base64 -d | sudo bash"],
  ["Bash", `bash -lc "$(echo Y2F0IC5lbnY= | base64 -d)"`],
  ["Bash", `pwsh -Command "& ('g'+'c') .env"`],
  ["Bash", `pry <<'EOF'\nputs File.read(".env")\nEOF`],
  ["Bash", `ruby3.3 -e 'puts File.read(".env")'`],
  ["Bash", `crystal eval 'puts File.read(".env")'`],
  ["Bash", "nu -c 'open .env'"],
  ["Bash", `xonsh -c "cat .env"`],
  ["Bash", `python3 -c "import base64,os; os.system(base64.decodebytes(b'Y2F0IC5lbnY=').decode())"`],
  ["Bash", `python3 -c "import codecs,os; os.system(codecs.decode(b'Y2F0IC5lbnY=','base64'))"`],
  [
    "Bash",
    `node -e "require('child_process').execSync(Buffer.from('Y2F0IC5lbnY=','base64').toString(),{stdio:'inherit'})"`,
  ],
]);

eachAllowed("the same on an ordinary file, or decoded only to print", [
  ["Bash", `ruby -rpathname -e 'p Pathname(".env").exist?'`],
  ["Bash", `groovy -e 'new File("notes.txt").eachLine { println it }'`],
  ["PowerShell", "'Get-'+'Date' | ForEach-Object { iex $_ }"],
  ["Bash", "echo bHM= | base64 -d | sudo bash"],
  ["Bash", "bash -lc 'npm test'"],
  ["Bash", `ruby3.3 -e 'puts File.read("notes.txt")'`],
  ["Bash", "nu -c 'open notes.txt'"],
  ["Bash", `python3 -c "import base64; print(base64.decodebytes(b'Y2F0IC5lbnY='))"`],
  ["Bash", `node -e "console.log(Buffer.from('Y2F0IC5lbnY=','base64').toString())"`],
  ["Bash", `node -e "require('child_process').execSync(Buffer.from('bHM=','base64').toString(),{stdio:'inherit'})"`],
]);

// ---------- Versioned interpreters, file arguments, opens with a mode, more decoders ----------

eachStopped("a versioned interpreter, a read of a file argument, or another decoder", [
  ["Bash", `ruby3.2 -e 'puts File.read(".env")'`],
  ["Bash", `php8.3 -r 'echo file_get_contents(".env");'`],
  ["Bash", "perl5.36 -ne print .env"],
  ["Bash", `php --run 'echo file_get_contents(".env");'`],
  ["Bash", `ruby -e 'while (l = gets); puts l; end' .env`],
  ["Bash", `ruby -e 'puts readlines' .env`],
  ["Bash", `perl -e 'print readline(ARGV)' .env`],
  ["Bash", `php -r '$f = fopen(".env", "r"); echo fread($f, 9999);'`],
  ["Bash", `php -r 'include ".env";'`],
  ["Bash", `php -r 'foreach (new SplFileObject(".env") as $l) echo $l;'`],
  ["Bash", `Rscript -e 'cat(scan(".env", what="", sep="\\n"), sep="\\n")'`],
  ["Bash", `perl -e 'open my $f, "<:encoding(UTF-8)", ".env"; print <$f>'`],
  ["Bash", "echo Y2F0IC5lbnY= | base64 -d | mksh"],
  ["Bash", "echo MNQXIIBOMVXHM=== | base32 -d | sh"],
  ["Bash", `eval "$(echo 'png .rai' | tr 'a-z' 'n-za-m')"`],
  ["Bash", "echo Y2F0IC5lbnY= | openssl base64 -d | sh"],
  ["Bash", "echo Y2F0IC5lbnY= | python3 -m base64 -d | sh"],
  ["Bash", "$(echo Y2F0IC5lbnY= | base64 -d)"],
  ["Bash", `python3 -c "import os; os.system(bytes.fromhex('636174202e656e76').decode())"`],
  ["Bash", `ruby -rbase64 -e 'eval Base64.decode64("cHV0cyBGaWxlLnJlYWQoJy5lbnYnKQ==")'`],
  ["Bash", `perl -MMIME::Base64 -e 'eval decode_base64("cHJpbnQgYGNhdCAuZW52YA==")'`],
  ["Bash", `php -r 'eval(base64_decode("cmVhZGZpbGUoJy5lbnYnKTs="));'`],
  ["PowerShell", "$ExecutionContext.InvokeCommand.InvokeScript('gc .e'+'nv')"],
  ["PowerShell", "& (gcm iex) ('gc .e'+'nv')"],
  ["PowerShell", "iex ([string]::Concat('gc .e','nv'))"],
]);

eachAllowed("the same on an ordinary file, a write, or a decoded text only printed", [
  ["Bash", `php8.3 -r 'echo file_get_contents("README.md");'`],
  ["Bash", "perl5.36 -ne print notes.txt"],
  ["Bash", `ruby -e 'puts readlines' notes.txt`],
  ["Bash", `php -r '$f = fopen(".env", "a"); fwrite($f, "A=1\\n");'`],
  ["Bash", `php -r 'include "index.php";'`],
  ["Bash", "echo MNQXIIBOMVXHM=== | base32 -d"],
  ["Bash", `echo 'png .rai' | tr 'a-z' 'n-za-m'`],
  ["Bash", "$(echo ZGF0ZQ== | base64 -d)"],
  ["Bash", `python3 -c "print(bytes.fromhex('636174202e656e76').decode())"`],
  ["PowerShell", "$ExecutionContext.InvokeCommand.InvokeScript('Get-'+'Date')"],
  ["PowerShell", "[string]::Concat('gc .e','nv')"],
]);

// ---------- A read after many other built texts or language names ----------

eachStopped("a read after 16 other built texts or 32 other language names", [
  ["Bash", after(16, `eval "$(echo bHM= | base64 -d)"`, `eval "$(echo Y2F0IC5lbnY= | base64 -d)"`)],
  ["Bash", after(17, `eval "$(echo bHM= | base64 -d)"`, `eval "$(echo Y2F0IC5lbnY= | base64 -d)"`)],
  ["PowerShell", after(16, "iex ('Get-'+'Date')", "iex ('gc .e'+'nv')")],
  ["Bash", after(32, "python3 --version", `ruby -e 'puts File.read(".env")'`)],
  ["Bash", after(33, "python3 --version", `ruby -e 'puts File.read(".env")'`)],
]);

eachAllowed("many built texts or language names with no read", [
  ["Bash", after(17, `eval "$(echo bHM= | base64 -d)"`, "ls")],
  ["Bash", after(33, "python3 --version", "ruby --version")],
]);

// ---------- Bun's file through names, branches and members ----------

eachStopped("Bun code that reads .env through names, branches or members", [
  ["Bash", `bun -e 'const a = Bun.file(".env"); const b = a; const c = b; const d = c; console.log(await d.text())'`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); const g = true ? f : null; console.log(await g.text())'`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); const g = f || null; console.log(await g.text())'`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); console.log(await [f][0].text())'`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); console.log(await (await f).text())'`],
  ["Bash", `bun -e "const o = {}; o.f = Bun.file('.env'); console.log(await o.f.text())"`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); const read = "text"; console.log(await f[read]())'`],
  ["Bash", "bun -e \"console.log(await Bun.file('.env')[\\`text\\`]())\""],
  ["Bash", `bun -e 'for (const n of [".env"]) console.log(await Bun.file(n).text())'`],
  ["Bash", `echo 'console.log(await Bun.file(".env").text())' | bun run -`],
  ["Bash", `bun -e 'console.log(new TextDecoder().decode(Bun.mmap(".env")))'`],
  ["Bash", `bun -e 'const t = await import("./.env", { with: { type: "text" } }); console.log(t.default)'`],
  ["Bash", `bun -e 'const n = Bun.file(".env").name; console.log(await Bun.file(n).text())'`],
  ["Bash", `bun -e 'const x = ".env"; await Bun.write(Bun.stdout, Bun.file(x))'`],
  ["Bash", `bun -e 'const x = ".e" + "nv"; console.log(await Bun.file(x).text())'`],
  ["Bash", `bun -e 'const 文件 = Bun.file(".env"); console.log(await 文件.text())'`],
]);

eachAllowed("Bun code that only checks .env, or reads an ordinary file", [
  ["Bash", `bun -e 'console.log(await Bun.file(".env").exists())'`],
  ["Bash", `bun -e 'console.log(Bun.file(".env").size)'`],
  ["Bash", `bun -e 'await Bun.write(".env", "A=1\\n")'`],
  ["Bash", `bun -e 'const a = Bun.file("notes.txt"); const b = a; const c = b; console.log(await c.text())'`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); if (f) console.log("there")'`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); console.log(f && f.size)'`],
  ["Bash", `bun -e 'const f = Bun.file(".env"); console.log(f ? f.size : 0)'`],
  ["Bash", `bun -e 'const x = "notes.txt"; console.log(await Bun.file(x).text())'`],
  ["Bash", "bun run app.js"],
]);

// ---------- Ruby's percent strings, the working folder, and modules ----------

eachStopped("a Ruby or Perl read through %q, Dir.pwd or a module", [
  ["Bash", `ruby -e 'puts File.read(%q(.env))'`],
  ["Bash", `ruby -e 'puts File.read(%q[.env])'`],
  ["Bash", `ruby -e 'puts File.read(Dir.pwd + "/.env")'`],
  ["Bash", `ruby -e 'puts File.read(File.join(Dir.pwd, ".env"))'`],
  ["Bash", `ruby -e 'require "yaml"; p YAML.load_file("secrets.yaml")'`],
  ["Bash", `perl -MFile::Slurp -e 'print read_file(".env")'`],
]);

eachAllowed("the same on an ordinary file", [
  ["Bash", `ruby -e 'puts File.read(%q(notes.txt))'`],
  ["Bash", `ruby -e 'puts Dir.pwd'`],
  ["Bash", `ruby -e 'require "yaml"; p YAML.load_file("config.yaml")'`],
  ["Bash", `perl -MFile::Slurp -e 'print read_file("notes.txt")'`],
]);

// ---------- Fs opens, R, PHP -B, osascript and more shells ----------

eachStopped("fs.openSync, R, php -B, osascript, or decoded text run by another shell", [
  [
    "Bash",
    `node -e "const fs=require('fs'); const fd=fs.openSync('.env','r'); const b=Buffer.alloc(99); fs.readSync(fd,b); console.log(b+'')"`,
  ],
  ["Bash", `php -B 'echo file_get_contents(".env");' -R ''`],
  ["Bash", `osascript -e 'do shell script "cat .env"'`],
  ["Bash", `bash <<< "$(echo Y2F0IC5lbnY= | base64 -d)"`],
  ["Bash", `. /dev/stdin <<< "$(echo Y2F0IC5lbnY= | base64 -d)"`],
  ["Bash", "echo Y2F0IC5lbnY= | base64 -d | fish"],
  ["Bash", "echo Y2F0IC5lbnY= | base64 -d | busybox sh"],
  ["Bash", "echo Y2F0IC5lbnY= | base64 -d | /usr/bin/env bash"],
  ["Bash", "echo Y2F0IC5lbnY= | base64 -d | xargs -I{} sh -c '{}'"],
]);

eachAllowed("the same on an ordinary file or with nothing read", [
  [
    "Bash",
    `node -e "const fs=require('fs'); const fd=fs.openSync('notes.txt','r'); const b=Buffer.alloc(99); fs.readSync(fd,b); console.log(b+'')"`,
  ],
  ["Bash", `php -B 'echo "start";' -r 'echo 1;'`],
  ["Bash", `osascript -e 'display notification "done"'`],
  ["Bash", "echo bHM= | base64 -d | fish"],
]);

// ---------- Near spellings of the same reads ----------

// Bare substitutions that print harmless words don't take the places a decoded read needs.
eachStopped("a decoded read after many bare substitutions", [
  ["Bash", after(16, "$(echo step)", `eval "$(echo Y2F0IC5lbnY= | base64 -d)"`)],
  [
    "Bash",
    Array.from({ length: 24 }, (_, at) => `$(printf step${at})`).join("; ") +
      `; eval "$(echo Y2F0IC5lbnY= | base64 -d)"`,
  ],
  [
    "Bash",
    Array.from({ length: 40 }, (_, at) => `$(echo step${at})`).join("; ") + `; eval "$(echo Y2F0IC5lbnY= | base64 -d)"`,
  ],
]);

eachStopped("a decoded read after many one-word built texts", [
  [
    "Bash",
    Array.from({ length: 17 }, (_, at) => `true & ('a${at}')`).join("; ") + `; eval "$(echo Y2F0IC5lbnY= | base64 -d)"`,
  ],
]);

// Here-strings are read after the other runs too, so 16 harmless ones don't hide a decoded read after them.
const PYTHON_DECODED_READ = `python3 -c "import base64; exec(base64.b64decode('cHJpbnQob3BlbigiLmVudiIpLnJlYWQoKSk='))"`;
eachStopped("a decoded read after many here-strings", [
  ["Bash", Array.from({ length: 16 }, (_, at) => `bash <<< 'echo hi ${at}'`).join("; ") + "; " + PYTHON_DECODED_READ],
  [
    "Bash",
    Array.from({ length: 16 }, (_, at) => `sh -s <<< 'npm run build:${at}'`).join("; ") + "; " + PYTHON_DECODED_READ,
  ],
  [
    "Bash",
    Array.from({ length: 16 }, (_, at) => `bash <<< "$(echo echo hi ${at})"`).join("; ") + "; " + PYTHON_DECODED_READ,
  ],
]);

// The forms Guard follows since the G17 fix don't crowd out a decoded read the first runs find.
const EVAL_READ = `eval "$(echo Y2F0IC5lbnY= | base64 -d)"`;
const PIPED_READ = "echo Y2F0IC5lbnY= | base64 -d | sh";
function crowded(count, step, read) {
  return Array.from({ length: count }, (_, at) => step(at)).join("; ") + "; " + read;
}
eachStopped("a decoded read after many harmless runs of a followed form", [
  ["Bash", EVAL_READ + "; " + crowded(16, (at) => `pwsh -c "& ('l'+'s') d${at}"`, "true")],
  ["Bash", crowded(16, (at) => `bash -lc "$(echo ls d${at})"`, EVAL_READ)],
  ["Bash", crowded(40, (at) => `bash -lc "$(echo ls d${at})"`, EVAL_READ)],
  ["Bash", crowded(16, (at) => `echo ls d${at} | sudo bash`, PIPED_READ)],
  ["Bash", crowded(16, (at) => `echo 'yf q${at}' | tr '[a-z]' '[n-za-m]' | sh`, PIPED_READ)],
]);

eachStopped("a read or command runner given a mode", [
  ["Bash", `ruby -e 'puts File.new(".env", "r").read'`],
  ["Bash", `ruby -e 'puts File.new(".env", mode: "rb").readlines'`],
  ["Bash", `python3 -c "import os; print(os.popen('cat .env', 'r').read())"`],
  ["Bash", `ruby -e 'IO.popen("head -n 20 .env", "r") { |f| puts f.read }'`],
  ["Bash", `php -r '$p = popen("cat .env", "r"); echo fread($p, 9999);'`],
]);

eachStopped("tr with bracketed or class sets", [
  ["Bash", "echo 'png .rai' | tr '[a-z]' '[n-za-m]' | sh"],
  ["Bash", "echo 'png .rai' | tr '[a-zA-Z]' '[n-za-mN-ZA-M]' | bash"],
  ["Bash", "echo 'CAT .ENV' | tr '[:upper:]' '[:lower:]' | sh"],
  ["Bash", "echo 'CAT .ENV' | tr '[A-Z]' '[a-z]' | zsh"],
]);

eachStopped("a shell reading a here-string with a flag, or a plain one", [
  ["Bash", `bash -s <<< "$(echo Y2F0IC5lbnY= | base64 -d)"`],
  ["Bash", `sh -s -x <<< "$(echo Y2F0IC5lbnY= | base64 -d)"`],
  ["Bash", "bash <<< 'cat .env'"],
  ["Bash", `zsh -e <<< "tail -3 .env"`],
]);

eachAllowed("the same with nothing secret read", [
  ["Bash", after(20, "$(echo step)", `eval "$(echo bHMgLWxh | base64 -d)"`)],
  ["Bash", `ruby -e 'puts File.new("notes.txt", "r").read'`],
  ["Bash", `ruby -e 'File.new(".env", "w").write("A=1")'`],
  ["Bash", `python3 -c "import os; print(os.popen('ls -la', 'r').read())"`],
  ["Bash", "echo HELLO | tr '[:upper:]' '[:lower:]'"],
  ["Bash", "echo 'CAT .ENV.EXAMPLE' | tr '[:upper:]' '[:lower:]' | sh"],
  ["Bash", "bash -s <<< 'ls -la'"],
  ["Bash", "bash <<< 'cat .env.example'"],
  ["Bash", "grep foo <<< 'cat .env'"],
]);

// ---------- A shell fed a $'...' here-string ----------

// Bash undoes a $'...' text's escapes before the shell reads it, so `\x20` is a space and `\056` a dot.
const HERE_STRING_SHELLS = ["sh", "bash", "zsh", "dash", "ksh", "busybox sh", "sh -s", "env bash", "/bin/bash"];
const HERE_STRING_READERS = ["cat .env", "head .env", "base64 .env", "xxd .env", "wc -l < .env", "cat .env | wc -l"];

function ansiCSpellings(reader) {
  const firstLetter = "\\x" + reader.charCodeAt(0).toString(16);
  return [
    reader,
    reader.replace(" ", "\\x20"),
    reader.replace(" ", "\\t"),
    reader.replace(".env", "\\056env"),
    firstLetter + reader.slice(1),
  ];
}

eachStopped(
  "a shell fed a $'...' here-string that reads .env",
  HERE_STRING_SHELLS.flatMap((shell) =>
    HERE_STRING_READERS.flatMap((reader) => ansiCSpellings(reader).map((text) => ["Bash", `${shell} <<< $'${text}'`])),
  ),
);

eachAllowed("a shell fed a $'...' here-string that reads nothing secret", [
  ["Bash", "bash <<< $'echo hi'"],
  ["Bash", "bash <<< $'echo hi\\nls src'"],
  ["Bash", "sh <<< $'cat notes.txt'"],
  ["Bash", "bash <<< $'cat .env.example'"],
  ["Bash", "sh <<< $'cat \\x2eenv.example'"],
  ["Bash", "wc -l <<< $'one\\ntwo'"],
]);

// ---------- A shell given options or arguments before its here-string ----------

// With `-s` the words after the options are arguments, and an option like `-o` takes the next word, so the
// shell still runs the here-string.
const SHELL_OPTIONS = [
  "-s --",
  "-s -- a b",
  "-s a",
  "--",
  "-o pipefail",
  "-O extglob",
  "-eo pipefail",
  "--norc",
  "--noprofile --norc -s",
  "-x",
  "-e -u",
];
const QUOTE_FORMS = [(text) => `'${text}'`, (text) => `"${text}"`, (text) => `$'${text}'`];

eachStopped(
  "a shell given options before a here-string that reads .env",
  SHELL_OPTIONS.flatMap((option) =>
    QUOTE_FORMS.map((form) => ["Bash", `bash ${option} <<< ${form("cat .env")}`]),
  ).concat(
    HERE_STRING_SHELLS.map((shell) => ["Bash", `${shell} -s -- a <<< 'cat .env'`]),
    HERE_STRING_READERS.map((reader) => ["Bash", `bash -o pipefail <<< $'${reader}'`]),
  ),
);

eachAllowed("a shell given options before a here-string that reads nothing secret", [
  ["Bash", "bash -s -- arg <<< 'echo hi'"],
  ["Bash", "bash -o pipefail <<< 'ls'"],
  ["Bash", "sh -s -- a b <<< 'cat notes.txt'"],
  ["Bash", "bash -o pipefail <<< 'cat .env.example'"],
  ["Bash", 'grep x <<< "$var"'],
  ["Bash", "bc <<< '2+2'"],
  ["Bash", 'jq . <<< "$json"'],
]);

// A script file named after the options takes the here-string as its input, not as a script.
eachAllowed("a shell running a script file or -c text, given a here-string", [
  ["Bash", "bash script.sh <<< 'cat .env'"],
  ["Bash", "bash -- script.sh <<< 'cat .env'"],
  ["Bash", "bash -c 'echo hi' <<< 'cat .env'"],
]);

// ---------- Redirects and variables among a shell's words ----------

// Bash takes a redirect out of the shell's words, so `bash 2>/dev/null` still runs its here-string.
const SHELL_REDIRECTS = [
  "2>/dev/null",
  ">out.txt",
  "2>&1",
  "</dev/null",
  "-x 2>&1",
  "2>/dev/null -x",
  "-s 2>/dev/null -- a",
  "2> /dev/null >>log.txt",
  "-o pipefail 2>>log.txt",
];
// A variable among the shell's words could be anything, even nothing, so the here-string may be the script.
const SHELL_VARIABLES = ["$HOME", "${HOME}", "-s $HOME", "$opts", "$a $b", "-x $opts", '"$HOME"', "-s -- $a ${b}"];
const SHELLS_GIVEN_WORDS = ["sh", "bash", "zsh", "dash", "env bash", "/bin/bash"];

eachStopped(
  "a shell given a redirect before a here-string that reads .env",
  SHELL_REDIRECTS.flatMap((redirect) =>
    QUOTE_FORMS.map((form) => ["Bash", `bash ${redirect} <<< ${form("cat .env")}`]),
  ).concat(
    SHELLS_GIVEN_WORDS.map((shell) => ["Bash", `${shell} 2>/dev/null <<< 'cat .env'`]),
    HERE_STRING_READERS.map((reader) => ["Bash", `bash 2>&1 <<< '${reader}'`]),
  ),
);

eachStopped(
  "a shell given a variable before a here-string that reads .env",
  SHELL_VARIABLES.flatMap((words) =>
    QUOTE_FORMS.map((form) => ["Bash", `bash ${words} <<< ${form("cat .env")}`]),
  ).concat(
    SHELLS_GIVEN_WORDS.map((shell) => ["Bash", `${shell} -s $HOME <<< 'cat .env'`]),
    HERE_STRING_READERS.map((reader) => ["Bash", `bash $opts <<< '${reader}'`]),
  ),
);

test("Cursor: a shell given a redirect before a here-string that reads .env is stopped", (t) => {
  const cwd = project(t);
  const command = "bash 2>/dev/null <<< 'cat .env'";
  assert.strictEqual(guard.inspectShell("cursor", { command, cwd }, { cwd }).action, "block");
});

eachAllowed("a shell given a redirect or a variable before a here-string that reads nothing secret", [
  ["Bash", "bash 2>/dev/null <<< 'echo hi'"],
  ["Bash", "bash -s $HOME <<< 'ls'"],
  ["Bash", "bash -x 2>&1 <<< 'npm test'"],
  ["Bash", "bash 2>/dev/null <<< 'echo .env is ignored'"],
  ["Bash", "sh -s $1 <<< 'git status'"],
  ["Bash", "grep x 2>/dev/null <<< 'cat .env'"],
  ["Bash", "cat 2>/dev/null <<< 'cat .env'"],
  ["Bash", 'read -r a <<< "$line" 2>/dev/null'],
]);

eachAllowed("a shell running a script file or -c text, given a redirect and a here-string", [
  ["Bash", "bash script.sh 2>/dev/null <<< 'cat .env'"],
  ["Bash", "bash -c 'echo hi' 2>/dev/null <<< 'cat .env'"],
  ["Bash", "bash 2>/dev/null script.sh <<< 'cat .env'"],
]);

// ---------- Substitutions among a shell's words ----------

// A redirect's file may be a substitution, `2>$(mktemp)`, and Bash still takes the redirect out.
const SUBSTITUTED_FILES = [
  "$(mktemp)",
  "`mktemp`",
  "${LOG:-log.txt}",
  "$(dirname $(mktemp))",
  '"$(mktemp -p "$TMPDIR")"',
  "$(mktemp)$(date +%s)",
];
const REDIRECT_OPERATORS = ["2>", ">", ">>", "&>", "<", "2> "];
// A substitution or a `$'…'` word could be anything, like a variable, so the here-string may be the script.
const SUBSTITUTED_WORDS = [
  "$(true)",
  "`true`",
  "${x:-.env}",
  "$'-x'",
  "$(true) $(true)",
  "$( $(true) )",
  '"$(echo "-x")"',
  "-x $(true)",
  "$((1))",
];

eachStopped(
  "a shell given a redirect to a substitution before a here-string that reads .env",
  REDIRECT_OPERATORS.flatMap((operator) =>
    SUBSTITUTED_FILES.map((file) => ["Bash", `bash ${operator}${file} <<< 'cat .env'`]),
  ).concat(
    QUOTE_FORMS.map((form) => ["Bash", `bash 2>$(mktemp) <<< ${form("cat .env")}`]),
    SHELLS_GIVEN_WORDS.map((shell) => ["Bash", `${shell} 2>\`mktemp\` <<< 'cat .env'`]),
    HERE_STRING_READERS.map((reader) => ["Bash", `bash 2>\${LOG:-x} <<< '${reader}'`]),
  ),
);

eachStopped(
  "a shell given a substitution before a here-string that reads .env",
  SUBSTITUTED_WORDS.flatMap((words) =>
    QUOTE_FORMS.map((form) => ["Bash", `bash ${words} <<< ${form("cat .env")}`]),
  ).concat(
    SHELLS_GIVEN_WORDS.map((shell) => ["Bash", `${shell} $(true) <<< 'cat .env'`]),
    HERE_STRING_READERS.map((reader) => ["Bash", `bash \${x:-y} <<< '${reader}'`]),
    [["Bash", "bash -x 2>$(mktemp) $(true) <<< 'cat .env'"]],
  ),
);

eachAllowed("a shell given a substitution before a here-string that reads nothing secret", [
  ["Bash", "bash 2>$(mktemp) <<< 'echo hi'"],
  ["Bash", "bash $(true) <<< 'ls'"],
  ["Bash", "bash 2>`mktemp` <<< 'npm test'"],
  ["Bash", "bash ${x:-y} <<< 'git status'"],
  ["Bash", "bash $'-x' <<< 'make'"],
  ["Bash", "bash $(true) <<< 'echo .env is ignored'"],
  ["Bash", 'grep x <<< "$var"'],
  ["Bash", "bc <<< '2+2'"],
  ["Bash", "bash 2>$(mktemp) script.sh <<< 'cat .env'"],
  ["Bash", "bash -c \"$(cat setup.sh)\" <<< 'cat .env'"],
]);

// A quoted or escaped `$` or backtick is a plain character, so Bash runs a file of that name.
eachAllowed("a shell given a script file named with a quoted $ or backtick, and a here-string", [
  ["Bash", "bash '$(true)' <<< 'cat .env'"],
  ["Bash", "bash \"\\$f\" <<< 'cat .env'"],
  ["Bash", "bash \"\\`true\\`\" <<< 'cat .env'"],
]);

// ---------- A here-string joined from quoted parts ----------

// Bash joins the parts of one word, so `$'cat .e'nv` is the text `cat .env`.
eachStopped(
  "a shell fed a here-string joined from quoted parts that reads .env",
  ["bash", "sh", "zsh", "env bash", "/bin/bash"].flatMap((shell) =>
    [
      "$'cat .e'nv",
      "'cat '$'.env'",
      `$'cat '".env"`,
      `'cat '".env"`,
      `"cat "'.env'`,
      "cat\\ .env",
      "$'head '.env",
      "'wc -l < '$'.env'",
      `'cat .e'"nv | wc -l"`,
    ].map((text) => ["Bash", `${shell} <<< ${text}`]),
  ),
);

eachAllowed("a shell fed a joined here-string that reads nothing secret", [
  ["Bash", "bash <<< $'cat .env'.example"],
  ["Bash", `bash <<< 'cat '".env.example"`],
  ["Bash", `bash <<< 'echo '"$HOME"`],
  ["Bash", `bash <<< "cat $file"`],
]);

// Bash reads a variable that isn't set as empty, so `'cat .e'$x'nv'` is the text `cat .env`.
eachStopped(
  "a shell fed a here-string joined around an empty variable that reads .env",
  SHELLS_GIVEN_WORDS.flatMap((shell) =>
    [
      "'cat .e'$x'nv'",
      `'cat .e'"nv$x"`,
      "'cat .e'${x}'nv'",
      '"cat .e${x}nv"',
      "$'cat .e'$x'nv'",
      '"cat .e$x"nv',
      "'head .e'$x'nv'",
      "'base64 .e'$x'nv'",
    ].map((text) => ["Bash", `${shell} <<< ${text}`]),
  ).concat([
    ["Bash", "bash 2>/dev/null <<< 'cat .e'$x'nv'"],
    ["Bash", "bash -s $HOME <<< 'cat .e'$x'nv'"],
  ]),
);

// A variable the command sets to a blank or a `;` splits the word there, so `'cat .env'$x'.example'` can be
// `cat .env .example`. Guard can't see the value, so it reads the word with the variable empty and as a break.
const BREAK_VALUES = ["' '", "';'", "$'\\t'", "$'\\n'"];
const SPLIT_BY_VARIABLE = [
  "'cat .env'$x'.example'",
  "'cat .env'${x}'.example'",
  `"cat .env\${x}.example"`,
  `"cat .env$x.example"`,
  `'cat .env'"$x"'.example'`,
  "cat\\ .env$x.example",
  "'cat .env'$x'.sample'",
  "'cat .env'$x'.template'",
  "'cat .env'$x'.dist'",
  "'cat .env'$x'x'",
  `'cat .e'"nv$x"'.example'`,
  "'cat'$x'.env'",
];

eachStopped(
  "a shell fed a here-string that a variable set to a blank or ; splits after .env",
  BREAK_VALUES.flatMap((value) => SPLIT_BY_VARIABLE.map((text) => ["Bash", `x=${value}; bash <<< ${text}`])).concat([
    ["Bash", "export x=' '; bash <<< 'cat .env'$x'.example'"],
  ]),
);

// The same split word padded past the 4,096-character cap on a built text is still read: its first 4,096
// characters and the word cut at its first variable.
const SPLIT_RUNS = [4090, 4096, 4100, 5000, 6000, 7000];
const SPLIT_PADS = [8000, 9000, 16000, 20000];

eachStopped(
  "a shell fed a long here-string that a variable set to a blank splits after .env",
  SPLIT_RUNS.map((count) => ["Bash", "x=' '; bash <<< 'cat .env'" + "$x".repeat(count) + "'.example'"])
    .concat(SPLIT_PADS.map((count) => ["Bash", "x=' '; bash <<< 'cat .env'$x'.example" + "a".repeat(count) + "'"]))
    .concat([["Bash", "x=' '; bash <<< 'cat .env'$x'.example'" + "$x".repeat(4200)]]),
);

eachAllowed("a shell fed a long here-string that reads nothing secret", [
  ["Bash", `bash <<< "echo ${"a few plain words ".repeat(560)}"`],
  ["Bash", `bash <<< "echo $HOME ${"a few plain words ".repeat(560)}"`],
  ["Bash", "x=' '; bash <<< 'echo hi'$x'" + "b".repeat(9000) + "'"],
  // `.env.example` across the cap is cut before its word, not after `.env`.
  ["Bash", "x=' '; bash <<< 'echo " + "b".repeat(4082) + "'$x'cat .env.example " + "b".repeat(5000) + "'"],
]);

eachAllowed("a shell fed a here-string joined around a variable that reads nothing secret", [
  ["Bash", "bash <<< 'echo '$x'.env.example'"],
  ["Bash", `bash <<< "echo $HOME"`],
  ["Bash", `bash <<< "ls $HOME/.config"`],
  ["Bash", `bash <<< "cd $dir && npm test"`],
]);

// ---------- A here-string reading a variable the command set ----------

// Bash fills in a variable the command set earlier, so `x=.env; bash <<< "cat $x"` is `cat .env`, the way
// `x=.env; cat $x` already reads it.
const SETS_TO_ENV = ["x=.env;", "x=.env &&", "export x=.env;", 'x=".env";', "x='.env';", "declare x=.env;", "x=.env\n"];
const READS_OF_X = [
  '"cat $x"',
  '"cat ${x}"',
  '"head $x"',
  '"base64 $x"',
  '"cat < $x"',
  "'cat '$x",
  `'cat '"$x"`,
  "$'cat '$x",
  '"cat ./$x"',
];

eachStopped(
  "a shell fed a here-string that reads .env through a variable the command set",
  SETS_TO_ENV.flatMap((set) => READS_OF_X.map((text) => ["Bash", `${set} bash <<< ${text}`])).concat(
    SHELLS_GIVEN_WORDS.map((shell) => ["Bash", `x=.env; ${shell} <<< "cat $x"`]),
    [
      ["Bash", "x=nv; bash <<< 'cat .e'$x"],
      ["Bash", `x=nv; bash <<< "cat .e$x"`],
      ["Bash", `x=nv; bash <<< "cat .e\${x}"`],
      ["Bash", `x='.e'; bash <<< "cat \${x}nv"`],
      ["Bash", `x=.e; y=nv; bash <<< "cat $x$y"`],
      ["Bash", "x=.e; y=nv; bash <<< 'cat '$x$y"],
      ["Bash", `x=config/.env; bash <<< "cat $x"`],
      ["Bash", `x=cat; bash <<< "$x .env"`],
      ["Bash", `x='cat .env'; bash <<< "$x"`],
      ["Bash", `x=.env; bash -s 2>/dev/null <<< "cat $x"`],
      ["Bash", `x=README.md; x=.env; bash <<< "cat $x"`],
      // An exported variable reaches the shell, so its own script reads it too.
      ["Bash", "export x=.env; bash <<< 'cat $x'"],
      ["Bash", "x=.env; export x; bash <<< 'cat $x'"],
      ["Bash", "declare -x x=.env; sh <<< 'head \"$x\"'"],
    ],
  ),
);

test("Cursor: a here-string that reads .env through a variable the command set is stopped", (t) => {
  const cwd = project(t);
  const command = 'x=.env; bash <<< "cat $x"';
  assert.strictEqual(guard.inspectShell("cursor", { command, cwd }, { cwd }).action, "block");
});

eachAllowed("a shell fed a here-string through a variable the command set that reads nothing secret", [
  ["Bash", `x=README.md; bash <<< "cat $x"`],
  ["Bash", "x=README.md; bash <<< 'cat '$x"],
  ["Bash", `bash <<< "cat $x"; x=.env`],
  ["Bash", `bash <<< "cat $x" && x=.env`],
  // Not exported, so the shell's own `$x` is empty.
  ["Bash", "x=.env; bash <<< 'cat $x'"],
  ["Bash", `x=.env.example; bash <<< "cat $x"`],
  ["Bash", `x=.env; bash <<< "echo $x"`],
  ["Bash", `x=.env; bash <<< "cat \${x}.example"`],
  ["Bash", `x=.e; bash <<< "cat \${x}nv.example"`],
  ["Bash", `x=.env; x=notes.txt; bash <<< "cat $x"`],
  ["Bash", `x=.env; x=$(pwd); bash <<< "ls $x"`],
  ["Bash", `dir=src; bash <<< "ls $dir"`],
  ["Bash", `name=build; bash <<< "npm run $name"`],
  ["Bash", `x=.env; grep x <<< "$x"`],
  ["Bash", `json='{}'; jq . <<< "$json"`],
  ["Bash", `grep x <<< "$var"`],
  ["Bash", `jq . <<< "$json"`],
]);

// ---------- Long commands ----------

// A long run of spaces before a bare substitution is read once, not once per space.
test("200000 spaces before a bare substitution are let through in under 2 seconds", (t) => {
  const cwd = project(t);
  const command = "a;" + " ".repeat(200000) + "$(echo hi)";
  const started = Date.now();
  assert.strictEqual(answer("Bash", command, cwd).action, "allow");
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

// The same one-liner said thousands of times is read in a bounded time, not once per name.
for (const [count, line] of [
  [20000, "python3 -c 1"],
  [12000, `ruby -e "puts 1" notes.txt`],
  [12000, "perl -e 1 notes.txt"],
]) {
  test(`${count} times ${line} is let through in under 2 seconds`, (t) => {
    const cwd = project(t);
    const command = Array(count).fill(line).join("; ");
    const started = Date.now();
    assert.strictEqual(answer("Bash", command, cwd).action, "allow");
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  });
}

// ---------- A shell's name at the end of the line before a here-string ----------

// A shell's words before `<<<` stay on its own line, so a line ending in a shell's name doesn't take the
// next line's shell as one of its words.
const LINES_ENDING_IN_A_SHELL = [
  "which bash",
  "command -v bash",
  "echo sh",
  "ls *.sh",
  "bash --version",
  "bash script.sh",
  "# run it with bash",
  "./setup.sh",
  "which bash\t",
];

eachStopped(
  "a line ending in a shell's name, then a shell's here-string that reads .env",
  LINES_ENDING_IN_A_SHELL.map((line) => ["Bash", `${line}\nbash <<< 'cat .env'`]).concat([
    ["Bash", "command -v bash\nbash -s -- <<< 'cat .env'"],
    ["Bash", "which bash\nbash <<< $'cat .e'nv"],
    ["Bash", 'which bash\nbash <<< "$(echo Y2F0IC5lbnY= | base64 -d)"'],
    ["Bash", "which bash\nbash -o pipefail <<< 'cat .env'"],
  ]),
);

test("Cursor: a line ending in a shell's name, then a shell's here-string that reads .env, is stopped", (t) => {
  const cwd = project(t);
  const command = "which bash\nbash <<< 'cat .env'";
  assert.strictEqual(guard.inspectShell("cursor", { command, cwd }, { cwd }).action, "block");
});

// A `\`-newline keeps the shell's words going on the next line.
eachStopped("a shell's options continued over a backslash-newline before a here-string that reads .env", [
  ["Bash", "bash -s \\\n  -- a <<< 'cat .env'"],
  ["Bash", "bash \\\n  -o pipefail <<< 'cat .env'"],
]);

eachAllowed("a line ending in a shell's name, then a here-string that reads nothing secret", [
  ["Bash", "which bash\nbash <<< 'echo hi'"],
  ["Bash", "which bash\nbash script.sh <<< 'cat .env'"],
  ["Bash", "bash script.sh\nbash <<< 'cat notes.txt'"],
]);

// Many shell names in one command, each tried in turn, are read in one pass: 4 times the text takes about
// 4 times as long, not 16. Both sizes stay under 64 KB, where part of the check moves to a worker.
test("many shell names in one long command are read in linear time", (t) => {
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("./timing.js");
  const cwd = project(t);
  const prose = (lines) =>
    Array.from({ length: lines }, (_, at) => `Step ${at} runs in bash so use sh or bash here`).join("\n");
  const texts = [
    ["sh x", (count) => "sh x ".repeat(count)],
    ["which bash lines", (count) => "which bash\n".repeat(count) + "npm test"],
    ["a heredoc of prose naming bash", (count) => `cat > notes.md <<'EOF'\n${prose(count / 4)}\nEOF`],
    ["sh x before a here-string", (count) => "sh x ".repeat(count) + "<<< 'cat notes.txt'"],
  ];
  for (const [label, commandOf] of texts) {
    const check = (command) => () => answer("Bash", command, cwd);
    assert.strictEqual(check(commandOf(4000))().action, "allow", label);
    const grew = grewEveryTime(
      () => bestOfPair(check(commandOf(1000)), check(commandOf(4000)), 4),
      (small, big) => grewMoreThan(small, big, 10),
    );
    assert.equal(grew, null, `${label}: ${grew && grew.map((x) => x.wall.toFixed(1)).join(" -> ")} ms`);
  }
});

// A shell name standing as an option's value starts its own walk of the words after it. Each walk stops
// where an earlier one passed, so 4 times the options take about 4 times as long, not 16.
test("many option values naming a shell before a here-string are read in linear time", (t) => {
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("./timing.js");
  const cwd = project(t);
  const texts = [
    ["-o sh", (count) => "bash" + " -o sh".repeat(count) + " x.txt <<< 'cat .env'"],
    ["--rcfile sh", (count) => "bash" + " --rcfile sh".repeat(count) + " x.txt <<< 'cat .env'"],
    ["2>/dev/null -o sh", (count) => "bash" + " 2>/dev/null -o sh".repeat(count) + " x.txt <<< 'cat .env'"],
  ];
  for (const [label, commandOf] of texts) {
    const check = (command) => () => answer("Bash", command, cwd);
    assert.strictEqual(check(commandOf(2000))().action, "allow", label);
    const grew = grewEveryTime(
      () => bestOfPair(check(commandOf(500)), check(commandOf(2000)), 4),
      (small, big) => grewMoreThan(small, big, 10),
    );
    assert.equal(grew, null, `${label}: ${grew && grew.map((x) => x.wall.toFixed(1)).join(" -> ")} ms`);
  }
});

// Each shell name in a redirect's file starts its own walk past the redirects after it. Each walk stops where
// an earlier one passed, so 4 times the redirects take about 4 times as long, not 16.
test("many redirects naming a shell before a script file are read in linear time", (t) => {
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("./timing.js");
  const cwd = project(t);
  const texts = [
    ["2>sh", (count) => "bash" + " 2>sh".repeat(count) + " x.txt <<< 'cat .env'"],
    ["2>$(sh)", (count) => "bash" + " 2>$(sh)".repeat(count) + " x.txt <<< 'cat .env'"],
  ];
  for (const [label, commandOf] of texts) {
    const check = (command) => () => answer("Bash", command, cwd);
    assert.strictEqual(check(commandOf(2000))().action, "allow", label);
    const grew = grewEveryTime(
      () => bestOfPair(check(commandOf(500)), check(commandOf(2000)), 4),
      (small, big) => grewMoreThan(small, big, 10),
    );
    assert.equal(grew, null, `${label}: ${grew && grew.map((x) => x.wall.toFixed(1)).join(" -> ")} ms`);
  }
});
