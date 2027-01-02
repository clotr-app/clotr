# Changelog

What changed in each version of Clotr for VS Code, Cursor, Windsurf and VSCodium.

## 0.3.6 (2027-01-02)

Known issue: some sentences and code about a password still get a mark, like "the password was rejected" or
`const token = parts[1];`. 0.3.5 marks them too.

Known issue: Guard still stops a search that only names a secret file, like `grep -rn ".env" src`, and a wildcard after a
`cd`, like `cd src && cat *.ts`, as in 0.3.5.

Known issue: the newest Windsurf, now called Devin Desktop, may not load Guard's hooks. Its docs name other hook files
than the ones setup writes, and I haven't tried it there yet.

- Setting up Guard again from VS Code now turns personal details off in your assistants' hooks, or goes back from low
  to medium, when your settings say so. The Git hook keeps personal details once it has them. To turn them off there,
  run `clotr-guard setup git --no-personal-details` in the project. When an update moves Guard, Claude Code hooks set
  up with `--unattended` keep that option.
- After **Move to .env**, Clotr tells you that your app has to load `.env` itself, and how to do that with Node.js 20.6 or
  later. It says so once for each project while the window is open. Code that runs in a browser can't read it this way.
- Guard is now 0.1.8. When Claude searches inside a file named like `secrets.ts`, Guard checks the file's text first, as it
  does when Claude reads it.
- The engine is 1.6.8, up from 1.6.7. It finds more cards that have an expiry date or a security code right after them.

## 0.3.5 (2026-12-27)

Known issue: some sentences and code about a password still get a mark, like "the password was rejected" or
`const token = parts[1];`. 0.3.4 marks them too.

Known issue: Guard still stops a search that only names a secret file, like `grep -rn ".env" src`, and a wildcard after a
`cd`, like `cd src && cat *.ts`, as in 0.3.4.

Known issue: the newest Windsurf, now called Devin Desktop, may not load Guard's hooks. Its docs name other hook files
than the ones setup writes, and I haven't tried it there yet.

- The engine is 1.6.7, up from 1.6.6. Rust files get far fewer false marks, since a type like
  `token: Option<Token>` stays quiet. So do some names and paths in other code, years, prices, product numbers and
  everyday phrases. A password after its type in Rust, like `const PASSWORD: &str = "Mapleriver7"`, gets a mark.
- After an update, Clotr finds and repairs its old Guard hooks when VS Code can find Node.js 20 or newer. Started from
  the Dock or the Start menu it could miss them, and Guard then stopped checking without a word. The list for removing
  Guard hooks shows every assistant that's set up, too.
- Guard is now 0.1.7. Claude Code, and commands your assistant runs, can open files that are only named like secrets,
  such as `secrets.ts` or `.env.local.example`. Writing to `.env` with `cat .env.example > .env` goes through. Reading
  `.env` still stops.
- Claude Code's hook no longer has only a shell as its command, which another tool could have started with your prompt
  as its input.
- If the Guard you installed with npm is older than 0.1.7, setting up Guard and the repair after an update use the one in
  this extension.

What gets quieter, and every other change, is in `apps/vscode/docs/0.3.5-details.md` in the repo.

## 0.3.4 (2026-12-21)

Known issue: in Claude Code, a background job's finish notice that quotes a test title after a key label, like
"security-question answers are secrets", can still be stopped, and the session then waits for you to type. 0.3.2 and
0.3.3 stop more of these notices.

Known issue: the engine warns on a setting like `dbPassword: *defaults`, where the value is a name with a star in
front. 0.3.3 is quiet there, though it warns on `db_password: *defaults`. A password with spaces in it under a
camelCase setting, like `dbPassword = "amber falcon river"`, isn't found, and 0.3.3 misses it too. A very large file
of camelCase settings, like 4,000 lines of `dbPassword` and `apiKey`, takes about 1.3 times as long to check as on
0.3.3.

Known issue: in Claude Code's PowerShell tool, a hidden listing filtered on the extension and piped to a reader, like
`gci -Force | Where-Object { $_.Extension -eq '.md' } | gc`, is stopped when the folder holds a secret file, as in
0.3.3.

Known issue: a copy of `.env.example` in a command that also has `alias`, `function` or `hash` is still stopped, like
`alias ll='ls -la'; cp .env.example .env`, as in 0.3.3.

- The engine is 1.6.6, up from 1.6.5. Open files get a warning for PuTTY and SSH2 private keys, a Stripe test key with
  nothing around it, and more passwords and keys under camelCase settings, like `clientSecret: "qRmVxKsJpWfTnYh"`.
  A Java class name there, like `jwtSecret: "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder"`, is
  quiet now.
- Open files also get a warning for PagerDuty routing keys, Azure Search keys and Cosmos DB keys under their own
  names, and for a password in a forgotten-password story, like `I forgot my password at work, it was orchid205`.
- Guard is now 0.1.6. More reads of `.env` are stopped, like `curl -F f=@.env`, `dd if=.env` and `jq -R . .env`, and so
  is a commit with `--no-verify` that would add a secret file.
- The Guard picker offers Antigravity now, and its hooks stop reads of `.env` and other secret files through
  `read_file`, an MCP server's file read or a terminal command. Restart Antigravity after you set it up.
- A `docker run` that mounts your folder with `-v "$PWD:/app"` runs without asking. Mounting or copying `.env` into a
  container is stopped.
- Ordinary test words in a background job's finish notice no longer stop it in Claude Code, so an unattended run isn't
  left waiting.
- The bundled Guard leaves `mcp` out of its help and tells you how to get the MCP server from npm if you try to run
  it.
- If the Guard you installed with npm is older than 0.1.6, setting up Guard and the repair after an update use the one
  in this extension, so Antigravity and 0.1.6's new stops reach you. Hooks you set up before keep running the older
  Guard until you run "Set up Clotr Guard" again.

Every change in detail is in `apps/vscode/docs/0.3.4-details.md` in the repo.

## 0.3.3 (2026-12-11)

- The engine is 1.6.5, up from 1.6.4. Open files get a warning for a password named in a sentence, like
  `Is Harbor159 a good password for my bank?`, and for more passwords under a camelCase setting, like
  `<DbPassword>Maple268</DbPassword>`. A value that only points at a secret, like `apiKey: user_id`, is quiet now.
- Guard is now 0.1.5. It stops more reads of a secret file, like `git show HEAD:.env`, a folder listing piped into a
  reader like `ls -a | grep env$ | xargs cat`, and an add-on tool's read with `.env` in its `filePath`.
- With Git set up, a commit with a key in a staged image or database is stopped.
- Fewer harmless commands are stopped, like `grep -i creds docs/notes.md`, `cp .env.example .env # first run only`
  and, in Claude Code, a `.gitignore` line your assistant writes that names `.env`.

Known issues: a few short values 0.3.2 marks are quiet now, like `apiKey: ~/sunshine`, and an algorithm's name under
a camelCase password setting gets a warning, like `passwordEncoder: Argon2`. In Claude Code's PowerShell tool and in
Cursor, a hidden listing filtered on the extension and piped to a reader, like
`gci -Force | Where-Object { $_.Extension -eq '.md' } | gc`, is stopped when the folder holds a secret file. A copy of
`.env.example` in a command that also has `alias`, `function` or `hash` is still stopped, as in 0.3.2.

Every change in detail is in `apps/vscode/docs/0.3.3-details.md` in the repo.

## 0.3.2 (2026-11-28)

Known issue: Guard stops a command that copies a template file like `.env.example` when the command also has `alias`,
`function` or `hash` in it, even in quotes, like `alias ll='ls -la'; cp .env.example .env`. 0.3.1 runs it. Run the two
parts one at a time.

- Guard is now 0.1.4. A copy that renames the copy command first, like `alias cp=cat; cp .env.example .env`, is
  stopped, and so are more reads of a secret file, like `cd .kube && cat config`. Copying the example env file with a
  comment after it runs again in PowerShell and Cursor.
- After you update, Clotr points the Guard hooks it set up at the new version by itself, with the options they had,
  so your assistants keep their check without being asked again.
- The engine is 1.6.4, up from 1.6.1. Open files get a warning for a password in a link, like
  `smb://sam:hunter2!@nas.wibblecorp.io/share`, a password under a name like `dbPassword:`, and API tokens in 19 more
  formats.
- Fewer wrong warnings, like for `secret: true` in backticks or a note under `password_ref:`.
- Closing a file clears its warnings from Problems, the Clotr view and the status bar, and "Ignore this occurrence"
  ends with it. In 0.3.1 both lasted until the window reloaded.
- A long `clotr.skipList` pattern full of `*` no longer holds up checking a file.
- With personal details in files off, a driver's licence, insurance or medical record number or an IP address isn't
  marked any more. Card and bank numbers still are.
- The icon's corner mark is now a steel disc with brackets.
- The code is in readable files grouped by what they do now. Nothing about how it works for you changes.

Every change in detail is in `apps/vscode/docs/0.3.2-details.md` in the repo.

## 0.3.1 (2026-11-08)

- Guard is now 0.1.3, so a command that only names a secret file, like `Copy-Item .env.example .env`, runs again. It
  still stops commands that read one.
- After you update, say yes when Clotr asks to set Guard up again, so your assistants use the new one.

## 0.3.0 (2026-11-07)

Known issue: Guard 0.1.2 can stop a harmless command that only names a secret file, such as
`Copy-Item .env.example .env`. I'm fixing that in the next Guard release, and until then you can run those commands in your own terminal.

- Guard is now 0.1.2, with the engine from Clotr 1.6.1. It stops more secret-file reads, like a `.env` name split up by quotes, escapes or carets.
- If an update leaves Guard's hooks pointing at the old version, Clotr asks to set Guard up again until you do.
- "Clotr: Turn checking back on for this file" undoes "Turn off for this file".
- Check selection checks every selection when you have more than one cursor.
- Open files, Check clipboard and Check selection say when part of the text wasn't checked.
- Move to .env reads an unsaved `.env` and tells you when Git doesn't ignore it.
- Add to .gitignore writes to a nested repository's own file.
- Without the Git extension, Clotr reads `.gitignore` folder rules and leading slashes the way Git does.
- A file that only mentions a service-account key keeps its other findings.
- Editing `.clotrignore` checks your open files again.

Guard's changes are in [its changelog](https://github.com/clotr-app/clotr/blob/main/apps/guard/CHANGELOG.md) and
the engine's in [the engine changelog](https://github.com/clotr-app/clotr/blob/main/apps/engine/CHANGELOG.md).
