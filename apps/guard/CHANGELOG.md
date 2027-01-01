# Changelog

What changed in each version of Clotr Guard and Clotr MCP, the MCP server that comes with it.

## 0.1.8 (2027-01-02)

Known issue: a search that only names a secret file still stops, like `grep -rn ".env" src`, and so does a wildcard
after a `cd`, like `cd src && cat *.ts`. 0.1.7 stops both.

Known issue: the newest Windsurf, now called Devin Desktop, may not load Guard's hooks. Its docs name other hook files
than the ones setup writes, and I haven't tried it there yet.

Known issue: on Windows, Claude Code's prompts and reads aren't checked while the `NODE_OPTIONS` variable names a script
that's missing. 0.1.7 does the same.

- The Claude Code plugin now starts Guard from your home folder. npx looks in the folder it starts in first, so an open
  project could run its own copy in Guard's place, or have npm ask another registry for it. That can still happen when
  your home folder is itself the project, and a Guard of the same version installed in your home folder is used.
- If your assistant starts the MCP server with `npx -y clotr-guard mcp`, updating Guard doesn't change that line, and
  an open project can still run its own copy through it. Install Guard with `npm install -g clotr-guard` and put the
  snippet from `clotr-mcp --print-config claude` in its place, with your assistant's name instead of `claude`. The
  README no longer suggests the npx line.
- When Claude searches inside a file named like `secrets.ts`, Guard now checks the file's text first, as it does when
  Claude reads it. A real key in there could show up in the search results before. In a file over 256 KiB, Guard checks
  the first 256 KiB and a note says the rest wasn't checked. If the file only looks like a service account file, Guard
  asks before the search. This makes such a search slower. On one Windows PC, searching a small file took 256 to 272 ms
  in 0.1.7 and takes 595 to 688 ms now, over four runs each.
- Running setup again keeps `--personal-details`, `--unattended` and `--min-severity low` and tells you it did. They
  used to be dropped without a word. If your hooks had `--min-severity high`, setup goes back to medium and says so,
  and typing the option again brings it back. Setup for the Git hook keeps `--personal-details` too.
  To drop an option, add `--no-personal-details`, `--no-unattended` or `--min-severity medium`.
- Clotr for JetBrains can't turn these options off yet, because it names one to Guard only when it's on. If you turn
  off personal details or a low severity there, setting up again keeps it in Guard's hooks. To turn personal details
  off, run `clotr-guard setup claude --no-personal-details`. To go back from low to medium, run
  `clotr-guard setup claude --min-severity medium`. Put your assistant's name in place of `claude`. For Windsurf in a
  JetBrains IDE, run `clotr-guard setup windsurf --windsurf-jetbrains --no-personal-details` or
  `clotr-guard setup windsurf --windsurf-jetbrains --min-severity medium`.
- The engine is 1.6.8, up from 1.6.7. It finds more cards that have an expiry date right after them, as in
  "4111 1111 1111 1111 12/28", and Guard pauses a prompt that holds one.

## 0.1.7 (2026-12-27)

After you update, run `clotr-guard setup claude` again. Updating doesn't change a hook you already have, and the first
fix below is in the hook.

Known issue: a search that only names a secret file still stops, like `grep -rn ".env" src`, and so does a wildcard
after a `cd`, like `cd src && cat *.ts`. 0.1.6 stops both.

Known issue: the newest Windsurf, now called Devin Desktop, may not load Guard's hooks. Its docs name other hook files
than the ones setup writes, and I haven't tried it there yet.

Known issue: on Windows, Claude Code's prompts and reads aren't checked while the `NODE_OPTIONS` variable names a script
that's missing. 0.1.6 still checked them.

- Claude Code's hook no longer has only a shell as its command. Another tool that read Claude Code's settings could
  start that shell with your prompt as its input.
- When a command names a path on another computer, like `//host/share`, Guard no longer looks there while it checks a
  folder change, a listing, a write or Git. On Windows that lookup could hand the other computer your sign-in hash. A
  read it can't see into there, like `gci //host/share | gc`, now stops. If your project itself is on a share, or on a
  WSL path, Guard still looks on that share.
- A command, or Claude Code's own Read, can open files that are only named like secrets, such as `.env.local.example`,
  `secrets.ts` or `secrets.md`, and `.env.local.example` can be copied to `.env.local`. `secrets.json`, `secrets.yaml`
  and `secrets.py` still stop.
- Writing to `.env` runs, like `cat .env.example > .env`, and so does writing a code or settings file that only mentions
  a secret's name. A command that reads `.env` still stops.
- A long commit or pull request message that mentions `.env` goes through in PowerShell's `@'…'@` form and from a quoted
  here-document.
- Asking about a variable without printing it runs, like `env | grep -c '^AWS='`. When Guard stops a command, the message
  says how to do that.
- Cursor's commands are checked in your project's folder instead of Cursor's own, and Cline's `search_codebase` is
  checked like its other searches.
- A click on a page's "Password input", a broken `package.json` and a Claude Code search of one file type no longer stop
  your assistant.
- Committing a font is no longer stopped over its digits. Of the 610 fonts on a Windows PC, 0.1.6 refused 23 and 0.1.7
  refuses none.
- The engine is 1.6.7, up from 1.6.6. Rust code sets off far fewer false password warnings.

What 0.1.6 stops and this version doesn't, and every other change, is in `apps/guard/docs/0.1.7-details.md` in the repo.

## 0.1.6 (2026-12-21)

Known issue: in Claude Code, a background job's finish notice that quotes a test title after a key label, like
"security-question answers are secrets", can still be stopped, and the session then waits for you to type. 0.1.4 and
0.1.5 stop more of these notices.

Known issue: engine 1.6.6 warns on a setting like `dbPassword: *defaults`, where the value is a name with a star in
front. 1.6.5 is quiet there, though it warns on `db_password: *defaults`. A password with spaces in it under a camelCase
setting, like `dbPassword = "amber falcon river"`, isn't found, and 1.6.5 misses it too.

- Guard sets up hooks in Antigravity, which stop reads of `.env` and other secret files through `read_file`, an MCP
  server's file read or a terminal command. Run `clotr-guard setup antigravity`, then restart Antigravity (thanks to
  gilnett for asking, #57 and #59).
- More reads of `.env` are stopped, like `curl -F f=@.env`, `dd if=.env`, `jq -R . .env`, `tar -cO .env` and Cursor's
  `@type .env`. A commit that skips hooks with `--no-verify` is stopped when it would add a secret file. Guard also
  follows a file that was moved or renamed first.
- `find . | xargs tar -czf all.tgz` and `find . -exec tar -rf changed.tar {} +` run. Writing an archive isn't a read,
  and `find . | xargs tar -cO` is still stopped.
- Fewer false alarms. A `docker run` that mounts your folder with `-v "$PWD:/app"` and a PowerShell path like
  `gc $PWD\notes.txt` run. Mounting or copying `.env` into a container is stopped.
- In Claude Code, a compose file written with a here-document and an `env_file` line runs. Running a compose file that
  loads `.env` is still stopped.
- Guard reads through launchers like `tini`, `gosu` and `npx` to the command they start.
- Ordinary test words in a background job's finish notice no longer stop it, so an unattended session isn't left
  waiting. A key quoted in the notice is still stopped.
- `clotr-guard remove` takes away a settings file that setup made if it's unchanged, and keeps one you changed or one
  that was there before.
- Setup works on a settings file that's empty, like the 0-byte `mcp_config.json` Antigravity leaves on its first start,
  and `remove` puts the empty file back. `clotr-guard status` says not set up instead of an error. Claude Code's
  `~/.claude.json` is still refused when it's empty.
- The engine is 1.6.6, up from 1.6.5. It finds PuTTY and SSH2 private keys, a Stripe test key with nothing around it,
  and more passwords and keys under camelCase settings, like `clientSecret: "qRmVxKsJpWfTnYh"`.

Every change in detail is in `apps/guard/docs/0.1.6-details.md` in the repo.

## 0.1.5 (2026-12-10)

Known issue: in Claude Code's PowerShell tool and in Cursor, a hidden listing filtered on the extension and piped to a
reader is stopped when the folder holds a secret file, like `gci -Force | Where-Object { $_.Extension -eq '.md' } | gc`.
0.1.4 runs it. Cursor also stops a filter on the name, like `Where-Object { $_.Name -like '*.md' }`.

Known issue: in Claude Code, a note written with a here-document that holds a key now asks you first, where 0.1.4
stopped it. In Cursor a note that only names `.env` is still stopped, as in 0.1.4.

Known issue: a commit is slower when it stages a large binary, since Guard now reads it. A 16 MB archive alone takes
about 1.3 s, up from about 0.2 s.

- On Windows, a project hook for Codex CLI, Windsurf, Cursor or Gemini CLI checks your prompts even when your editor's
  PATH is missing npm's folder. Setup writes a small launcher at `%APPDATA%\clotr\guard.cmd`, and the hook runs it
  first. The project file still names nothing from your PC.
- A project hook can be committed and works on a teammate's PC that has Guard. A teammate without Guard gets the
  install line on each prompt. On a Mac or Linux PC that ran setup, the hook also works from an editor started from
  the Dock.
- A read through an add-on tool is stopped when any of its file fields names a secret file, like `filePath`, a
  `file://` link or a list. A branch or note beside the file, like `fix/credentials`, no longer stops it.
- A folder listing piped into a reader is stopped when it reaches a secret file, like `ls -a | grep env$ | xargs cat`
  or `gci -Force | gc`, and `ls -a | grep md$ | xargs cat` still runs.
- More reads of `.env` are stopped, like `bash <<< 'cat .env'`, `[IO.File]::ReadAllText('.env')`, `php .env`,
  `git show HEAD:.env` and `grep -rn x docs | xargs cat .env`.
- Fewer false alarms. In Claude Code a note your assistant writes that only names `.env`, like a `.gitignore` line,
  runs again, and so do a comment, an `echo` or a pull request body that names it, `grep -i creds docs/notes.md`
  and an `rg` search split over two lines.
- A commit with a key like an AWS key in a staged image or database is stopped, and after a Node upgrade
  `clotr-guard setup git` repairs the pre-commit hook.
- `clotr-guard check` finds a key in UTF-16 piped in with no byte order mark and in a SQLite database.
- If Guard crashes before it answers, Claude Code's hook on macOS and Linux stops the prompt or command and asks about
  the read. Checks that could run long now answer in time and end any Git they started.
- Guard never starts a program from your project by bare name, like a `git` or `rg` it ships, and your own hooks
  never run a `node` found on PATH.
- `clotr-guard status` shows what Guard set up in each tool, `setup <tool> --mcp` adds the MCP server with the hooks,
  and `remove <tool> --mcp` takes it out again.
- The engine is 1.6.5, up from 1.6.4. A password named in a sentence, like `Is Harbor159 a good password?`, is found.

Every change in detail is in `apps/guard/docs/0.1.5-details.md` in the repo.

## 0.1.4 (2026-11-27)

Known issue: a command that copies the example env file is stopped when it also has `alias`, `function` or `hash`
in it, even in quotes, like `alias ll='ls -la'; cp .env.example .env`. 0.1.3 runs it. Run the two parts one at a
time.

- A copy of the example env file that renames the copy command first, like `alias cp=cat; cp .env.example .env` or
  `function copy { gc $args[1] }; copy .env.example .env`, is stopped. 0.1.3 ran it and printed the real `.env`.
- Copying the example env file with a comment or a second line after it, like
  `Copy-Item .env.example .env  # first run only`, runs again in PowerShell and Cursor.
- The shell check stops more reads of a secret file. It follows a `cd` or a variable earlier in the command, like
  `cd .kube && cat config`, and reads `xargs`, `find -exec`, `Start-Process` and inline code like
  `python -c "print(open(\".env\").read())"`.
- More ways of printing the environment are stopped, like `env > e.txt`, `sudo env` or `docker exec app env`, and
  `printenv PATH` runs again.
- A commit message that mentions a secret file, like `git commit -m "read PORT once; type .env values"`, runs. So
  does a wildcard like `cat config*` that matches no secret file.
- A file read through a tool server, like GitHub's `get_file_contents` on `.env`, is stopped by its name.
- Hook input that never ends, a Git that doesn't answer and a network share that stalls get an answer in time,
  where 0.1.3 could hang.
- A stopped prompt sent again goes through only in the session that showed the warning, and an error inside Guard
  stops the prompt instead of letting it through.
- `clotr-guard check` checks every file it's given, finds a key in a UTF-16 file with no byte order mark, and shows
  less of each value.
- The engine is 1.6.4, up from 1.6.1. A password in a link like `smb://sam:hunter2!@nas.example.org/share` is found.

Every change in detail is in `apps/guard/docs/0.1.4-details.md` in the repo.

## 0.1.3 (2026-11-08)

This fixes the known issue in 0.1.2. Commands that only mention a secret file, like `Copy-Item .env.example .env` or
`rg "credentials" README.md`, run again, and a command that reads one is still stopped.

- A search's pattern isn't taken for a file it searches, in rg, Select-String and findstr, and that includes
  `findstr //i` run from Git Bash.
- Copy-Item's destination isn't taken for a file it copies, even with a splat set in the same command. Where Guard
  can't tell which word is the destination, it reads the command the way 0.1.2 did.
- The Dockerfile is gone from the repo. Install Guard from npm.

## 0.1.2 (2026-11-06)

Known issue: Guard can stop a few harmless commands that only mention a secret file, like `Copy-Item .env.example .env` or `rg "credentials" README.md`. I'm fixing it in the next Guard release. Until then, run them in your own terminal.

- A shell command is stopped when its check hits an internal error or the 10-second limit. A prompt is stopped when its
  check runs out of time, and a file read or MCP tool call is put to you, or stopped where the assistant can't ask.
- Guard never looks up a path on another computer (`\\host\share`, `file:` URLs). On Windows that can hand the other
  computer your sign-in hash, so these paths are judged by name alone.
- More secret-file reads are stopped: a search that reaches a git-ignored secret file, `grep -r` across a credentials
  folder, links, Windows short names and `/proc` environment files.
- Commands are read the way each shell reads them, so quotes, escapes and carets don't hide a path (`cat .e\nv`,
  `` gc `.env ``, `cmd /c type .e^nv`).
- A broad glob like `src/*` is stopped only when it can match a secret file in its folder.
- A filesystem MCP server's file reads are checked as reads of the files they name.
- With personal details off, the default, every personal kind stays out of the checks. Card and bank numbers stay
  checked like credentials.
- The commit check names a file it ran out of time on and stops the commit.
- A key among a megabyte of email addresses is found in about two seconds instead of 30 or more.
- A typical shell check takes about 0.44 s, up from 0.23 s.
- The engine is the one in Clotr 1.6.1, including Irish PPS and New Zealand IRD and NHI numbers.

Every change in detail is in `apps/guard/docs/0.1.2-details.md` in the repo.

## 0.1.1 (2026-10-27)

- `clotr-guard mcp` starts the MCP server, so `npx -y clotr-guard mcp` works.
- Cline hooks on macOS and Linux.
- Prompts piped from Windows PowerShell, which adds a byte order mark, are checked instead of passing unchecked.
- `clotr-guard check` says "Nothing found." in a terminal when it's clean and stays quiet in a pipe, and a mistyped
  tool or option gets a line that names it.
- A `.clotrignore` entry only takes hard-to-guess values.
- Hook block messages name the finding and where it came from without showing any of the value.
- The README's pre-commit config works.
