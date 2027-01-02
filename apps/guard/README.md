# Clotr Guard

Clotr Guard checks prompts and file reads through hooks for supported AI coding assistants. You can also check a text
file yourself or set up the Git pre-commit check. It uses the same on-device engine as Clotr's other apps. A clean
prompt passes. Medium and high findings pause that prompt and show their kind. Low findings pass with one short note in
the assistant's window. The default lets email addresses, license plates, gamer tags and share links through. To
send a paused prompt anyway, send it again in the same session. For two minutes after the warning, another prompt in
that session goes through if it has the same blocking findings, and a new finding pauses it again. A hook event with no
session id counts in any session of that assistant.

Guard is a seatbelt, not a vault. It stops the accidental reads of your secrets that happen in normal work. Reads crafted to dodge it are tracked as hardening.

Clotr Guard supports Claude Code, Cursor, Gemini CLI and Codex CLI. Its Cline hooks, on macOS and Linux, are a preview.
In Antigravity it checks file reads, an MCP server's file reads and terminal commands.
Cursor became Grok Build on 30 November 2026, and Guard hasn't been tested there yet. Windsurf became Devin Desktop,
whose docs name other hook files than the ones Guard writes, so don't count on Guard's Windsurf hooks there.
Its checks run on your computer, and Clotr has no server to send your text to. A prompt that the assistant is allowed
to send still goes to that assistant's AI service as usual. Guard needs Node.js 20 or newer.

## Runs locally

Guard, including `clotr-mcp`, runs as a local child process and talks to your AI client over stdio (standard input
and output). Prompt hooks keep salted fingerprints of findings for two minutes so you can resend a paused prompt.
They never store prompt text. In MCP, "server" means the process that offers tools.

## Stable and preview

Stable features have automated tests and keep working the way this page describes. Preview features are tested as
well, but they may still change, and the reasons are under the table.

| Feature | Status | Tests |
| --- | --- | --- |
| Prompt check in Claude Code, Cursor, Gemini CLI and Codex CLI | Stable | [guard.test.js][guard-tests] |
| Sending a stopped prompt again within two minutes | Stable | [guard.test.js][guard-tests] |
| File-read check in Claude Code, Cursor and Gemini CLI | Stable | [guard.test.js][guard-tests] |
| Secret files turned away by each file-read check | Stable | [guard.test.js][guard-tests] |
| MCP tool-call check in Claude Code and Cursor | Stable | [guard.test.js][guard-tests] |
| Shell command check in Claude Code and Cursor | Preview | [guard.test.js][guard-tests] |
| File-read and terminal command check in Antigravity | Preview | [guard-antigravity-hooks.test.js][antigravity-tests] |
| `setup` and `remove`, with `--project` and `--dry-run` | Stable | [guard.test.js][guard-tests] |
| Prompt and file-read check in Cline on macOS and Linux | Preview | [guard.test.js][guard-tests] |
| Prompt and file-read check in Windsurf Cascade | Preview | [guard.test.js][guard-tests] |
| `check`, `commit-check` and the Git pre-commit hook | Stable | [guard.test.js][guard-tests] |
| `clotr-mcp` (or `clotr-guard mcp`) and its three tools | Preview | [mcp.test.js][mcp-tests] |
| The assistant skill | Preview | [guard.test.js][guard-tests] |
| No web request code in Guard's JavaScript | Stable | [rules.test.js][rules-tests] |

The shell check is a preview because it knows the usual ways to print a file or the environment, and a command it
doesn't know can still print one. `clotr-mcp` runs only when the assistant decides to call it, and its tools may change as assistants use them. The
skill is new, and each assistant looks for skills in its own folder. Antigravity's hooks are a preview because Clotr hasn't
confirmed them in Antigravity itself yet. Cline's are a preview for the same reason. Windsurf's were written for
Cascade, and nobody has confirmed them in Devin Desktop.

[guard-tests]: https://github.com/clotr-app/clotr/blob/main/tests/guard.test.js
[mcp-tests]: https://github.com/clotr-app/clotr/blob/main/tests/mcp.test.js
[antigravity-tests]: https://github.com/clotr-app/clotr/blob/main/tests/guard-antigravity-hooks.test.js
[rules-tests]: https://github.com/clotr-app/clotr/blob/main/tests/rules.test.js

## Install

Install it globally:

```text
npm install -g clotr-guard
```

Hook setup and `clotr-mcp --print-config` stop when run through npx, and tell you to install Guard globally first.
Start the MCP server from the installed copy too (see [Add Clotr MCP to an assistant](#add-clotr-mcp-to-an-assistant)).

## Install from a clone

From the repository root, build the engine bundle first with
`node tools/engine-bundle.js --out apps/guard/dist/clotr-engine.js`, then run `npm link ./apps/guard` to add the
`clotr-guard` and `clotr-mcp` commands to your PATH. You can also run `node apps/guard/bin/clotr-guard.js` instead. The
bundle is built from the checked-in engine files but isn't checked in itself, so until it's built every check answers
that Clotr couldn't check the text. Build it again after the engine changes, since `npm test` fails on a stale copy.

## Add Clotr MCP to an assistant

The MCP server ships in the Guard package and uses its engine and secret-file rules. It starts with `clotr-mcp` or
`clotr-guard mcp`, which run the same server. After installing Guard, print the configuration snippet for the
assistant you use:

```text
clotr-mcp --print-config claude
clotr-mcp --print-config cursor
clotr-mcp --print-config gemini
clotr-mcp --print-config codex
clotr-mcp --print-config windsurf
clotr-mcp --print-config antigravity
clotr-mcp --print-config cline
clotr-mcp --print-config vscode
clotr-mcp --print-config opencode
clotr-mcp --print-config openclaw
```

Add the snippet to Claude Code's `.mcp.json` or its MCP settings, Cursor's project or user MCP settings, Gemini CLI's
`~/.gemini/settings.json` or project `.gemini/settings.json`, Windsurf's MCP settings, Antigravity's
`~/.gemini/config/mcp_config.json`, Cline's MCP Servers settings or `~/.cline/data/settings/cline_mcp_settings.json` for
the CLI, VS Code's `.vscode/mcp.json` under `servers`, Codex CLI's `~/.codex/config.toml` under `[mcp_servers.clotr]`,
OpenCode's `~/.config/opencode/opencode.json` or project `opencode.json` under `mcp`, or OpenClaw's
`~/.openclaw/openclaw.json` under `mcp.servers`. In OpenClaw, `openclaw mcp set clotr '<json>'` with the inner `clotr`
object works too.
[Gemini CLI's MCP guide](https://geminicli.com/docs/tools/mcp-server/) describes its `mcpServers` settings.

Or let Guard add it for you. `clotr-guard setup <tool> --mcp` sets up the hooks and adds the `clotr` server to that
tool's own MCP settings, and `clotr-guard remove <tool> --mcp` takes both out again. It works for claude, cursor,
gemini, codex, windsurf, cline and antigravity. Cline on Windows gets the server only, since its hooks don't run
there. Antigravity gets its hooks and the server. Codex gets the same block `--print-config codex` prints, added at the end of
`~/.codex/config.toml`. Claude Code's server goes in `~/.claude.json`, which gets no backup copy because it holds your
account details, so Guard changes the `clotr` key and nothing else. A `clotr` server you wrote yourself stays as
it is. Add `--json` to setup or remove to get the answer as JSON.

Earlier versions of this page also showed `npx -y clotr-guard mcp`. If your assistant starts the server that way,
install Guard globally and run `clotr-mcp --print-config claude`, with your assistant's name in place of `claude`, for
the snippet to use in its place. Most assistants start a server in the project you have open, and npx looks there first,
so a project could bring its own program named `clotr-guard` or name its own npm registry, and that program would get the
text you wanted checked.

If you added Clotr from an MCP registry, your assistant starts it with npx too, so an open project can bring its own
`clotr-guard` there as well. Install Guard with `npm install -g clotr-guard` and put the snippet from
`clotr-mcp --print-config claude` in place of the registry's entry, with your assistant's name in place of `claude`.
Updating Guard doesn't change an entry you already added.

The server runs on this computer over standard input and output. It checks only when the assistant calls it and
returns finding kinds and masked forms. `include_personal_details` adds personal details to `check_text` and
`clean_text`; credentials stay checked either way. When the engine runs out of time, both tools return
`truncated: true` and say in words that part of the text wasn't checked, `check_text` in its verdict and `clean_text`
in a `note`.

## Give your assistant the Clotr skill

The package carries a skill file for coding assistants,
[`skills/clotr/SKILL.md`](https://github.com/clotr-app/clotr/blob/main/apps/guard/skills/clotr/SKILL.md). It tells
the assistant that when Clotr stops something, it should tell you what was stopped and leave the choice to you instead
of trying another way to get the same text. It also says how to call the MCP tools. Copy the `skills/clotr` folder to
`~/.claude/skills/clotr` for Claude Code, or to `~/.agents/skills/clotr` for Codex CLI, Gemini CLI and Cursor. The
installed copy sits in `clotr-guard/skills/clotr` under the folder that `npm root -g` prints.

## Set up a hook

Run one command for each assistant you use:

```text
clotr-guard setup claude
clotr-guard setup cursor
clotr-guard setup gemini
clotr-guard setup codex
clotr-guard setup windsurf
clotr-guard setup cline
clotr-guard setup antigravity
clotr-guard setup git
```

These commands add the prompt hook and, where supported, the file-read hook to your user settings. Antigravity has no
prompt hook, so it gets the file-read and terminal command hooks only. Run the command
inside a project with `--project` to add them to that project's settings instead. A project's hooks run
`clotr-guard` by name and hold no path from your PC, so you can commit them, and they work for each teammate who has
Clotr Guard installed. On Windows they call `clotr-guard.cmd`, which PowerShell runs under its default settings. Cursor
and Gemini CLI take a single command. A project set up for them on Windows runs `clotr-guard` on a teammate's Mac or
Linux PC, and if Guard isn't installed there, the hook stops the prompt and says to run setup again on that PC. One
set up for them on a Mac or Linux PC is for Mac and Linux PCs. Setup writes the `clotr-guard` line only when it finds
`clotr-guard` on your PATH. Otherwise it names your PC's node and Guard and tells you the hook works on this PC only.
On a Mac or Linux PC, setup also writes `~/.config/clotr/guard`, a short launcher naming the node and Guard it ran
with, so a project hook started from the Dock or a desktop menu, or after you switch Node with nvm, still finds Guard.
Run setup again after you install Guard under a new Node. It refuses to write through a symlinked `~/.config/clotr`.
`remove` leaves the launcher, since other projects may use it, so delete the file yourself when you uninstall Guard.
On Windows, setup writes `%APPDATA%\clotr\guard.cmd` the same way, and a project hook for Codex CLI, Windsurf, Cursor
or Gemini CLI runs it before `clotr-guard.cmd`, so it works where your editor's PATH lacks npm's folder. There,
`remove` takes the launcher away once the project has no hook left that runs it.
A hook that can't find `clotr-guard` or the launcher when it runs stops the prompt or file read and says how to set it up again. Use `--dry-run` to
preview the change. Run `clotr-guard remove <tool>` to remove Clotr's hooks, or add `--project` to remove its project hooks.
Codex CLI skips a new hook until you trust it, so after `clotr-guard setup codex` open Codex, type `/hooks` and trust
Clotr's. Do that again whenever setup changes the hook.
Run `clotr-guard status` to see what's set up in each tool, or `clotr-guard status --json` for the same as JSON. It
reads the settings files and changes nothing.
Before a change is written, Clotr saves a copy of an existing settings file beside it with `.clotr-guard.bak` on the
end, and a `.bak` of your own is left alone. When setup makes a new settings file, it leaves a `.clotr-guard.made`
note beside it. Remove deletes both once all of Clotr's entries come out and the file still matches the note.
Remove may save settings beside the original as `<name>.clotr-guard.kept-<hex>`. This applies to `settings.json`,
`hooks.json`, `mcp.json`, `mcp_config.json`, `.claude.json` and Codex's `config.toml`. If the original file is missing,
rename its kept file back to `<name>`.
Your existing settings files and files your tool has saved since setup stay, with Clotr's entries taken out.
`setup git` installs a local pre-commit hook in the current repository; `remove git` removes it or restores the
hook that was there before.

Claude Code normally asks before it reads an ordinary file with a credential, or sends flagged shell or MCP
arguments. A background session, like `claude --bg`, has nobody to answer that question, so it waits on it. For a
Claude setup used by unattended runs, add `--unattended` to `clotr-guard setup claude`. Guard then
denies those actions and gives Claude Code a reason it can report. A denied file stays unread. The option applies to
every session using those configured hooks, so use `--project` to keep it to one project. Without the option, Guard
keeps asking as before. The option leaves prompt checks as they are.

On macOS and Linux, Claude Code's hook runs Guard through a short sh step. If Guard crashes before it can answer,
say from a broken install, the step stops the prompt or shell command and asks about the read or tool call, the same
as when Guard's own check fails. If you uninstall Guard and leave the hook, Claude Code goes ahead with a note on how
to set Guard up again or take the hook out. It does the same when the Node the hook names is gone after an upgrade.
On Windows the hook starts the Node it names directly, and doesn't clear `NODE_OPTIONS`.

Some Claude Code hooks from Guard 0.1.6 and earlier had only `/bin/sh` or `cmd.exe` as their command. Another tool that reads Claude
Code's settings and skips a hook's `args` could start that shell with your prompt as its input. `clotr-guard status`
points out an old hook, and running `clotr-guard setup claude` again replaces it. Updating Guard doesn't.
`clotr-guard status` looks at your user settings only. If you set a project up with `--project`, run
`clotr-guard setup claude --project` from the folder with that project's `.claude` folder in it. From a subfolder, the
old hook stays.

Running setup again keeps `--personal-details`, `--unattended` and `--min-severity low` when your hooks already have
them, and says so. `--min-severity high` lets more through, so setup goes back to medium unless you type it again, and
tells you when it did. To drop an option, add `--no-personal-details`, `--no-unattended` or `--min-severity medium`.

The other tools' hooks on macOS and Linux pass the node and Guard they name to `/bin/sh`. Every hook Guard writes
there clears `NODE_OPTIONS` first, so a Node preload that prints can't get in the way of Guard's answer. A hook only
ever runs the node and Guard it names, never a `node` or `clotr-guard` it finds on your PATH, since that could be one
your project ships. So after a Node upgrade that removes the old Node, run `clotr-guard setup <tool>` again.

Claude Code uses `~/.claude/settings.json` and its `UserPromptSubmit` hook. Cursor uses `~/.cursor/hooks.json` and
`beforeSubmitPrompt`. Gemini CLI uses `~/.gemini/settings.json` and `BeforeAgent`. Codex CLI uses
`~/.codex/hooks.json` and `UserPromptSubmit`. Windsurf Cascade uses `~/.codeium/windsurf/hooks.json`, `pre_user_prompt`
and `pre_read_code`; project setup uses `.devin/hooks.json`, or the existing `.windsurf/hooks.json` when it is the
active legacy file. Cline uses extensionless executable hooks in `~/Documents/Cline/Hooks/` and its `UserPromptSubmit`
and `PreToolUse` events; project setup uses `.clinerules/hooks/`. In Cline, turn on **Enable Hooks** in Feature
Settings. [Cline's hook guide](https://github.com/cline/cline/blob/main/.clinerules/hooks/README.md) lists its supported
events and platforms. Cline hooks are supported on macOS and Linux only. In Cline, Guard checks your prompt, file
reads (`read_file` and `read_files`) and searches (`search_files` and `search_codebase`), and not the commands Cline
runs. `read_files` is checked as a search of the whole project, so one secret file there stops it. A stop ends the
whole Cline task, not only that read. Cline's command-line tool gives a hook no way to stop a prompt, so there Guard can
only stop reads and searches. Antigravity uses `~/.gemini/config/hooks.json`, where Guard
keeps its hooks under the name `clotr-guard` on `PreToolUse`, and your own hooks in that file stay as they are. Setup for
it is for your own settings only, so it refuses `--project`, and Antigravity has to be restarted to load the hook. On
Windows its hook line has no quote marks, and a folder with a space in its path is named by its short (8.3) name; if
there's none, setup stops and says so. Other project settings files are `.claude/settings.json`,
`.cursor/hooks.json`, `.gemini/settings.json` and `.codex/hooks.json` in the current directory.

Prompt, file-read, shell, MCP tool and commit checks leave personal details out by default while credentials stay
checked. Personal details are the kinds the engine groups as personal, such as email addresses, phone numbers,
street addresses, national ID and passport numbers, and dates of birth. Card numbers, card security codes, gift-card
codes and bank account numbers sit in that group too, but they're money, so Guard always checks them like a
credential. Guard can't spot people's names. Add `--personal-details` to Guard hook setup or `commit-check` to include the rest. An internal network
address or host name
counts as a personal detail here. With the option on, Guard names it in a short line but lets the prompt, read or
commit through, since telling an assistant about your own server is ordinary work.

The prompt hook checks what you type and the messages Claude Code sends when a job finishes. If Claude Code marks
a message with `source: "system"` or leaves out the source, a test title like `ok 1 - API key: detects bare credentials`
can go through. Guard still stops a key in the same report. A system message never counts as a resend, and a
warning on one won't let your next prompt through.

Claude Code also checks `mcp__` tool arguments, and Cursor checks MCP arguments and shell commands. Credentials and
medium or high findings are stopped, or put to you where the tool can ask.

Claude Code's `Bash` and `PowerShell` hooks, Cursor's shell hook and Antigravity's `run_command` hook look for credentials in commands, environment dumps
and readers that would print a secret file, with the same secret-file rules as reads and commits. They read a command
the way common shells write it, so an unusual one can still get past them. Past their listing and lookup limits they
judge paths by name alone. A folder that a reader such as `grep -r` reads in full is walked up to 131,072 entries, and
one too big or slow for that stops the command, as does a check that runs past 10 seconds.

File-read hooks check Claude Code's `Read`, Cursor's Agent file reads, Gemini CLI's `read_file`, Windsurf Cascade's
`pre_read_code`, Antigravity's `read_file` and its MCP servers' file reads, and Cline's `PreToolUse`. A secret file is
denied in each of these tools, with a reason for the assistant. The check runs when the assistant uses one of them, so
it doesn't cover a file that reaches the assistant another way. In Claude Code an ordinary file with credentials asks
you first by default. With `setup claude --unattended`, it stops the read with a reason Claude can report. The other
tools stop it, and reading it again won't get it through. Binary files and folders pass. Text in UTF-16 or an older
code page is checked like any other, and so is a UTF-8 line another tool added to a UTF-16 file with a byte order mark.
Past 256 KiB only the start is checked, with a note saying so.

Gemini CLI loads `.env` files by default. `setup gemini` prints how to turn that off with `advanced.ignoreLocalEnv` and
leaves the choice to you.

A message names the kind of finding and never shows its full value. Guard keeps its repeat record, a random salt,
salted fingerprints of findings and the time of the first warning, in `%LOCALAPPDATA%\Clotr\guard` on Windows and the
per-user app data folder elsewhere. The record is local plain state readable by the same computer account or its
processes, and Guard doesn't sync it. Guard saves no prompt text or file contents.

If Clotr hits an internal error while checking a prompt, like an engine file that's missing or broken, the prompt is
stopped, and the message says to try again or run setup again. A file read or an MCP tool call is put to you, or
stopped where the assistant can't ask. A shell command is stopped, and the message says its check hit an error. A hook
that hits an error once it has started answers the same way. A file Clotr can't open here, like one that isn't there or one on
another computer, still goes through with a visible note that says it wasn't checked. A check that doesn't finish in
time stops the prompt or the shell command, and a read or tool call that runs out of time is put to you, or stopped
where the assistant can't ask. Guard stops input it can't read, including malformed hook input and text
over the size limit.

### Search results

The read hook also checks searches that return matching lines: Claude Code's `Grep` only in `output_mode: "content"`,
Gemini CLI's `search_file_content` and `grep_search`, Cline's `search_files` and `search_codebase`, and Gemini's
`read_many_files`. Claude's `files_with_matches` and `count` modes return paths or counts and pass. A search Claude
runs in one file that's only named like a secret one, such as `secrets.ts`, is checked by the file's text, as a read of
it is. Past 256 KiB the rest of that file isn't checked, and a note says so. Guard checks the search path and include
glob, then walks up to 2,048 entries or 250 ms total, skipping `.git` and `node_modules`. Ripgrep and Git reachability
probes share that same time limit. If a limit is reached, the search passes with a note in the assistant's window.

Guard follows the tools' filters when deciding whether a found file can be returned:

- Claude Code's Grep runs ripgrep with hidden paths enabled; ripgrep's ignore rules still apply. [Ripgrep's FAQ](https://ripgrep.dev/docs/faq/)
  describes its ignore-file behavior.
- A Grep with a `type` of js, ts, py, go, rust or md reads only that type's files, so a `.npmrc` elsewhere in the folder
  doesn't stop it. A type with a glob beside it, or with `RIPGREP_CONFIG_PATH` set, is judged as if no type was given.
- Cline's searches invoke ripgrep without `--hidden`, so hidden paths such as `.env` are skipped, along with
  ripgrep's normal ignored paths. If ripgrep is unavailable, Cline's fallback uses an extension allowlist and skips
  extensionless dotfiles. See [Cline's search executor](https://github.com/cline/cline/blob/main/sdk/packages/core/src/extensions/tools/executors/search.ts).
- In both, a search glob that matches a file overrides ripgrep's ignore and hidden-file rules, so Guard counts a
  secret file the glob matches, such as `.env` under `*`, as one the search can return.
- Gemini's content search tries `git grep --untracked` first, which skips Git-ignored untracked files but can search
  tracked files; its system `grep` fallback can include hidden and ignored files. `names_only` returns paths only, and
  `exclude_pattern` filters matching lines, not filenames. See [Gemini's grep tool](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/tools/grep.ts).
- Gemini's `read_many_files` uses glob patterns and includes dotfiles. Its default exclusions include `.env`, common
  development directories and binary formats. It respects `.gitignore` and `.geminiignore` by default; `useDefaultExcludes: false`
  or disabling ignore filtering can make a file reachable. See [Gemini's multi-file reader](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/tools/read-many-files.ts)
  and [its default exclusions](https://github.com/google-gemini/gemini-cli/blob/main/packages/core/src/utils/ignorePatterns.ts).

When Guard stops a content search, its message names the secret file and gives an example file glob that leaves it out.

Use `--min-severity low`, `medium` or `high` with `check`, `setup`, `hook` or `read` to change the stop threshold. The
default is `medium`.

## Check text yourself

Pass one or more files, or pipe text through standard input:

```text
clotr-guard check prompt.txt
clotr-guard check notes.txt plan.md
type prompt.txt | clotr-guard check --json
```

The command prints one masked finding per line and returns 1 if it found something at or above the minimum severity.
`--json` prints the result object, including its decision and masked findings. When nothing is found, the command
prints "Nothing found." in a terminal and nothing at all when its output goes to another program.
If the engine stops before the end of the text, for example after 10 seconds, the command also prints "Clotr ran out
of time, so part of this text wasn't checked." to stderr, `--json` adds `truncated: true` and its decision is
`block`, and the command returns 1, as for a finding, since the rest of the text wasn't checked. When Clotr can't check
the text at all, it prints "Clotr couldn't check this text." and returns 2. Files above 1 MiB return that same error.
With more than one file, each file is checked in turn and each finding starts with its file's name. The command
returns 1 if any file has a finding or ran out of time, and 2, after checking the rest, if any file couldn't be
checked, naming it. `--json` takes one file. A file is read the way the read hook reads it, UTF-16 included. Text
with a few stray bytes, like a zero byte, still lists what's found in it and returns 1. So does a UTF-16 file with a part that isn't text. A mostly binary file,
or one of those where nothing is found, returns that error.

## Check staged Git changes

Run `clotr-guard commit-check` to check staged changes before committing. It checks added lines in the staged diff,
plus staged secret-file names. A staged secret file stops the commit even when Git ignores it, since a forced add is
how it got there; take it out of the commit instead. Credential findings print a quoted file name, line, kind and
masked value. Git treats a file saved as UTF-16 as binary, so Clotr reads that file from the staging area and checks
the lines the last commit didn't have. Any other file Git calls binary, like an image, a database or a compiled file,
is read the way `check` reads it, along with its runs of plain text. Those runs aren't sentences, so only a value with
a shape of its own stops the commit there: a service's key or token, a private key's header, a login in a connection
link, a password or token right after its setting name (`aws_secret_access_key=...`), a card number, and an SSN when
you check personal details. In a font or a program, a card number written without spaces needs a word like "card" or
"Visa" just before it, since those are full of digit runs that look like one. A file like that over 16 MiB has only
its first 16 MiB checked, with a line saying so. If Git can't hand over a staged file, the commit stops. Personal
details do not stop a commit unless you add `--personal-details`. The working copy is not scanned. In Claude Code and
Cursor, Guard's shell hook stops a `--no-verify` commit that would add a secret file.

Guard reads each staged diff separately. If one is larger than 16 MiB, it checks the first 256 KiB of added text,
names the file, says the rest wasn't checked and stops the commit. Split the change or keep large generated files out
of the repository. A file whose added lines the engine runs out of time on is named and stops the commit the same way.
If a file's diff can't be read, Guard names that
file and stops the commit after checking the other staged files. Only a check that can't run at all, such as one
outside a Git repository or with Git or Guard missing, lets the commit through with a line saying it wasn't checked.

`clotr-guard setup git` installs a local `pre-commit` hook. If the repository already has one, Clotr saves it beside
the hook and calls it after the staged check passes. That hook still runs when Node.js can't be found, with a line
saying Clotr's check was skipped. Use `clotr-guard remove git` to restore that hook. A hook Clotr didn't write, such
as one you wrote around `clotr-guard commit-check`, stays as it is. If an older backup is still beside the hook, setup
stops and asks you to move it first. Repositories with a custom `core.hooksPath` are left unchanged. Running setup
again points the hook at the Guard and the node you ran it from. If the hook's Guard or node has been removed, say by
a Node upgrade, commits go through with a line asking you to set the check up again, and the same goes for a check
that fails to run. Setup and remove still know a hook whose node is gone as Clotr's, so either one fixes it. Add
`--personal-details` to `setup git` and the hook checks personal details too. If you added it by hand to a hook Guard
0.1.4 wrote, setup keeps it too. The Git check stops findings of medium
severity and up, so `setup git` refuses `--min-severity`.

For the pre-commit framework, add this to your `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: local
    hooks:
      - id: clotr-guard
        name: Check staged changes with Clotr Guard
        entry: clotr-guard commit-check
        language: system
        pass_filenames: false
        always_run: true
```

It runs the `clotr-guard` you installed globally.

Using Guard on a team? Add your team to [ADOPTERS.md](https://github.com/clotr-app/clotr/blob/main/docs/project/ADOPTERS.md), or email [support@clotr.app](mailto:support@clotr.app?subject=We%20use%20Clotr%20at%20work&body=How%20many%20people%20use%20Clotr%20at%20your%20work%3F%20%28just%20me%20%2F%202-5%20%2F%206-25%20%2F%2026-100%20%2F%20more%20than%20100%29%0A%0AWhich%20Clotr%20tools%20do%20you%20use%3F%20%28Guard%2C%20MCP%2C%20VS%20Code%2C%20JetBrains%2C%20the%20engine%2C%20the%20browser%20extension%2C%20Windows%2C%20Android%29%0A%0AIs%20anything%20missing%20that%20your%20team%20would%20need%3F%20%28optional%29%0A%0ACan%20I%20add%20you%20to%20ADOPTERS.md%3F%20%28yes%20%2F%20no%29%0A%0AIf%20yes%2C%20should%20I%20list%20your%20organization%27s%20name%20or%20just%20what%20it%20does%3F%20%28optional%29%0A%0A) with the subject "We use Clotr at work".

## `.clotrignore`

Clotr Guard reads a `.clotrignore` at the repository root for every hook and the pre-commit check.

Only exact value fingerprints in `.clotrignore` suppress Guard findings. Path patterns are ignored and cannot turn
checks off for a file. Value lines never hold a raw value, because the file gets committed and someone will paste a
real key into it to silence a warning. Instead `clotr-guard ignore-value [--kind <kind>]` reads a value from stdin (never an argument,
so it stays out of shell history), and appends `fingerprint: <salted SHA-256>` with a per-repository salt kept in
`.clotrignore` itself as `salt: <random>`. Anyone who can read the repository can read that salt too and try every
likely value against a fingerprint, so the command refuses passwords, personal details and values with too little
length or character variation. When a caller knows the finding kind, it can pass `--kind <kind>`; the value still
comes from stdin. Refused values should be removed from the source or ignored once in the editor. Raw values in the
file (`value: ...`) are refused with one short message saying to use the command.

Secret files (the shared secret-file list, `.env` and friends) stay protected by Guard's separate secret-file rules.
