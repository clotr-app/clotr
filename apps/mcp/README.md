# Clotr MCP

Clotr MCP is a local server an AI tool can call to check or clean text. It runs only when the tool calls it, so it's
not an automatic send guard. The text is already in that tool, so Clotr MCP cannot keep it from the tool's own AI service.
It returns kinds and masked forms, and writes no scanned text to disk.

## Runs locally

Clotr MCP runs locally as a child process and talks to your AI client over stdio (standard input and output). It
can keep the last text it scanned, with what it found, in memory until the next one or until it stops. Clotr has no server to send it to. In MCP, "server" means the process that offers tools.

The `clotr-mcp` command ships with Clotr Guard and uses Guard's engine and secret-file rules. It implements MCP
2026-07-28 and accepts the older `initialize` handshake for existing clients.

## Tools

`check_text` checks text and returns finding kinds, masked forms, and a one-line verdict. Personal details are left out
unless the caller sets `include_personal_details` to `true`.

`clean_text` returns the text with each finding replaced by the engine's placeholder, plus the finding kinds and masked
forms. Credentials stay checked, while personal details are left out unless `include_personal_details` is `true`. The
text is capped at 64 KiB per call.

The MCP server does not read `.clotrignore` and has no ignore option. Each submitted text is checked as sent. It keeps
no ignore salt or persistent finding history.

`is_secret_file` checks a path with Guard's secret-file rules. It does not read the file.

## Run it

Install Guard globally with `npm install -g clotr-guard`, then run `clotr-mcp`. The process communicates through
stdin and stdout. There is no network transport. The tool does not change any host
settings.

From a source checkout, run `node apps/mcp/bin/clotr-mcp.js` from the repository root.

Print a host-specific configuration snippet with:

```text
node apps/mcp/bin/clotr-mcp.js --print-config claude
node apps/mcp/bin/clotr-mcp.js --print-config cursor
node apps/mcp/bin/clotr-mcp.js --print-config gemini
node apps/mcp/bin/clotr-mcp.js --print-config windsurf
node apps/mcp/bin/clotr-mcp.js --print-config antigravity
node apps/mcp/bin/clotr-mcp.js --print-config cline
node apps/mcp/bin/clotr-mcp.js --print-config vscode
node apps/mcp/bin/clotr-mcp.js --print-config codex
node apps/mcp/bin/clotr-mcp.js --print-config opencode
node apps/mcp/bin/clotr-mcp.js --print-config openclaw
```

Run `clotr-mcp --print-config <assistant>` after installation to print a snippet that points to the installed package.
Add it to the matching host file. The command only prints a snippet; it never writes settings.

| Tool | Where its MCP configuration goes |
| --- | --- |
| Claude Code | `.mcp.json` or the settings file managed by `claude mcp` |
| Cursor | `mcp.json` in the project or Cursor settings |
| Gemini CLI | `~/.gemini/settings.json` or `.gemini/settings.json` in the project |
| Windsurf Cascade | MCP settings, including `%APPDATA%\devin\mcp_config.json` on Windows |
| Antigravity | `~/.gemini/config/mcp_config.json` |
| Cline | MCP Servers settings, or `~/.cline/data/settings/cline_mcp_settings.json` for the CLI |
| VS Code | `.vscode/mcp.json`, under `servers` |
| Codex CLI | `~/.codex/config.toml` or `.codex/config.toml`, under `[mcp_servers.clotr]` |
| OpenCode | `~/.config/opencode/opencode.json` or `opencode.json` in the project, under `mcp` |
| OpenClaw | `~/.openclaw/openclaw.json`, under `mcp.servers`, or `openclaw mcp set clotr '<json>'` |

The snippets use each host's documented local stdio format. The MCP specification was version `2026-07-28`, dated 28
July 2026. Platform configuration docs were checked on 25 October 2026, and Antigravity's, OpenCode's and OpenClaw's on 4 December
2026:

- [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28)
- [Claude Code MCP](https://docs.anthropic.com/en/docs/claude-code/mcp)
- [Cursor MCP](https://docs.cursor.com/context/model-context-protocol)
- [Gemini CLI MCP servers](https://geminicli.com/docs/tools/mcp-server/)
- [Windsurf Cascade MCP](https://docs.devin.ai/desktop/cascade/mcp)
- [Antigravity MCP](https://antigravity.google/docs/mcp)
- [Cline MCP](https://docs.cline.bot/mcp/mcp-overview)
- [VS Code MCP servers](https://code.visualstudio.com/docs/agent-customization/mcp-servers)
- [Codex MCP](https://developers.openai.com/codex/mcp)
- [OpenCode MCP servers](https://opencode.ai/v1/docs/mcp-servers/)
- [OpenClaw MCP config](https://docs.openclaw.ai/gateway/config-extensions)

## Limits

Text over 64 KiB is refused before the engine checks it. Findings contain only a kind and masked form. Cleaned text
contains the original text around each replaced finding, so review the cleaned copy before sending it.

The engine can stop a scan before the end of the text, for example after 10 seconds. Then `check_text` and
`clean_text` return `truncated: true` and say "Clotr ran out of time, so part of this text wasn't checked." The
`check_text` verdict ends with that sentence, and `clean_text` gives it as a `note`. Findings in the part it didn't
reach aren't listed or replaced.
