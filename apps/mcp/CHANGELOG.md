# Changelog

What changed in each version of Clotr MCP. It ships inside Clotr Guard's npm package, so each version names the Guard
release that carries it.

## 0.1.8 (2027-01-02)

Comes with Clotr Guard 0.1.8, which carries engine 1.6.8.

Known issue: some sentences and code about a password still get a warning, like "the password was rejected". 0.1.7 does
the same.

Known issue: `is_secret_file` says yes for a file that's only named like a secret, such as `secrets.ts`, as 0.1.7 does.

- `check_text` and `clean_text` find more cards that have an expiry date or a security code right after them.
- `clean_text` hides more copies of a detail, like the code in "CVV2123" when the same three digits stand somewhere else.
- If your assistant starts this server with npx, from the line Clotr's page used to show or from an MCP registry, updating
  doesn't change that. An open project can still run its own copy through it. Install Guard with
  `npm install -g clotr-guard` and put the snippet from `clotr-mcp --print-config claude` in its place, with your
  assistant's name instead of `claude`.

## 0.1.7 (2026-12-27)

Comes with Clotr Guard 0.1.7, which carries engine 1.6.7.

Known issue: some sentences and code about a password still get a warning, like "the password was rejected". 0.1.6 does
the same.

Known issue: `is_secret_file` says yes for a file that's only named like a secret, such as `secrets.ts`, as 0.1.6 does.
Guard's own hooks let Claude Code read those now.

- `check_text` and `clean_text` find what engine 1.6.7 finds. There are far fewer false alarms on Rust code and
  fewer on dates, product numbers and everyday phrases, and a password after its type in Rust is found.

## 0.1.6 (2026-12-21)

Comes with Clotr Guard 0.1.6, which carries engine 1.6.6.

Known issue: engine 1.6.6 warns on a setting like `dbPassword: *defaults`, where the value is a name with a star in
front. 1.6.5 is quiet there, though it warns on `db_password: *defaults`. A password with spaces in it under a camelCase
setting, like `dbPassword = "amber falcon river"`, isn't found, and 1.6.5 misses it too.

- `clotr-guard setup antigravity --mcp` adds Guard's hooks to Antigravity as well as the server.
- `check_text` and `clean_text` find what engine 1.6.6 finds, like PuTTY and SSH2 private keys and more passwords
  under camelCase settings.

## 0.1.5 (2026-12-10)

Comes with Clotr Guard 0.1.5, which carries engine 1.6.5.

- `clotr-mcp --print-config antigravity`, `--print-config opencode` and `--print-config openclaw` print snippets for
  Antigravity's `mcp_config.json`, OpenCode's `opencode.json` and OpenClaw's `openclaw.json` (thanks to gilnett for
  asking, #57).
- `check_text` and `clean_text` find what engine 1.6.5 finds, like a password named in a sentence such as
  `Is Harbor159 a good password?`.
- `clotr-guard setup <tool> --mcp` adds this server to a tool's settings along with Guard's hooks, and
  `remove <tool> --mcp` takes it out again.

## 0.1.4 (2026-11-27)

Comes with Clotr Guard 0.1.4, which carries engine 1.6.4.

- `clean_text` hides a password in a link with a login, like `smb://sam:hunter2!@nas.example.org/share`, where 0.1.3
  left it in the text.
- A finding's masked form shows none of a password and at most a quarter of anything else, like `AK…3N` for a key.
- A call too large for one line, or sent in a batch, now gets an answer with its own id, so the assistant isn't left
  waiting for its timeout.
- When the engine runs out of time, `clean_text` also says part of the text wasn't checked, in a `note`.
- The server gives MCP's own version, the one in its registry listing, instead of Guard's package version. Both are
  0.1.4 in this release.

## 0.1.3 (2026-11-08)

Comes with Clotr Guard 0.1.3. The MCP server itself didn't change.

## 0.1.2 (2026-11-06)

Comes with Clotr Guard 0.1.2.

- Each tool has a title and read-only annotations, and `initialize` tells the assistant when to call each one.
- When the engine runs out of time, `check_text` and `clean_text` return `truncated: true`, and `check_text`'s verdict
  says part of the text wasn't checked.
- `clean_text` hides the values from the same scan it lists them from.
- `is_secret_file` judges a path on another computer by its name without looking it up, and reads a path with a
  trailing separator as the file.
