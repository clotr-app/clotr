<div align="center">

[![Tests](https://github.com/clotr-app/clotr/actions/workflows/test.yml/badge.svg)](https://github.com/clotr-app/clotr/actions/workflows/test.yml)
[![License](https://img.shields.io/badge/license-AGPL--3.0-lightgrey)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/clotr-app/clotr/badge)](https://scorecard.dev/viewer/?uri=github.com/clotr-app/clotr)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/15419/badge)](https://www.bestpractices.dev/projects/15419)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/readme/clotr-header-dark.svg">
  <img src="docs/brand/readme/clotr-header-light.svg" width="812" alt="Clotr. Helps keep your secrets and private data from leaking to AI. Free, runs on your device, for coding assistants and AI chats.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/readme/quote-dark.svg">
  <img src="docs/brand/readme/quote-light.svg" width="812" alt="“Privacy shouldn’t require technical knowledge, expensive tools, or opting out of modern life. It should be the default.” u/monarch-03, on r/privacy">
</picture>

Clotr helps keep your secrets and private data from leaking to AI. It's free, and the checks run on your own device.

- [Clotr Guard](#clotr-guard) is for coding assistants. It checks your prompts before they're sent and stops files like `.env` from being opened. Not every tool gets both, so check [the table](#clotr-guard) for yours.
- [Clotr for browsers](#clotr-for-browsers) is for ChatGPT, Claude, Gemini and other AI chats. It warns you when there's a password, a card number or your home address in your message. It only warns to start with, so the message still goes if you press Send.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/readme/catch-dark.png">
  <img src="docs/brand/readme/catch-light.png" width="812" alt="VS Code with a Claude chat. A message pasting a made-up .env file was stopped before it was sent: Clotr found a database connection string in it.">
</picture>

## Install

<p align="center">
<a href="#clotr-guard"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/readme/install-guard-dark.svg"><img src="docs/brand/readme/install-guard-light.svg" width="260" alt="Clotr Guard: coding assistants and Git"></picture></a>
<a href="https://clotr.app/extension.html"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/brand/readme/install-browsers-dark.svg"><img src="docs/brand/readme/install-browsers-light.svg" width="260" alt="Clotr for browsers: Chrome, Edge, Firefox"></picture></a>
</p>

- For coding assistants, run `npm install -g clotr-guard` (you'll need Node.js 20 or newer), then [the setup line for your tool](#clotr-guard)
- For browsers, get it from the [Chrome Web Store](https://chromewebstore.google.com/detail/gkgpgejhhmmhklaghdnbjbalkmpjnmab) (Brave too), [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/clotr-clot-your-data-leaks/) or [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/hbangnmofjeaieaeamlncpcfmhbclbkj)
- For a zip, download it from [Releases](https://github.com/clotr-app/clotr/releases), unzip it, turn on Developer mode at `chrome://extensions` and pick the folder with Load unpacked

## Clotr Guard

[Clotr Guard](https://www.npmjs.com/package/clotr-guard) hooks into your coding assistant and checks things before the AI gets them. When it finds a key or a password in your prompt, it stops the prompt and tells you what kind of thing it found. If you meant to send it, send it again in the same chat within two minutes and it goes through. So does another prompt with the same things Guard stopped you for. A new one stops it again.

| Tool | Set it up with | What Guard checks |
| --- | --- | --- |
| Claude Code | `clotr-guard setup claude` | Prompts, file reads, shell commands and MCP tool calls |
| Cursor | `clotr-guard setup cursor` | Prompts, file reads, shell commands and MCP tool calls |
| Gemini CLI | `clotr-guard setup gemini` | Prompts and file reads |
| Codex CLI | `clotr-guard setup codex`, then trust the hook with `/hooks` in Codex | Prompts |
| Antigravity (preview) | `clotr-guard setup antigravity` | File reads and terminal commands |
| Cline (preview, macOS and Linux) | `clotr-guard setup cline`, then turn on **Enable Hooks** in Cline's Feature Settings | Prompts (in the editor only) and file reads |
| Git | `clotr-guard setup git` | What you're about to commit |

Out of the box Guard stops passwords, keys and card numbers. Add `--personal-details` to the setup line and it stops phone numbers, street addresses, birth dates and Social Security numbers too. Email addresses need `--min-severity low` as well, which the Git check doesn't take. It can't spot names at all.

The shell command check is a preview too. Cursor became Grok Build on 30 November, and Guard hasn't been tested under the new name yet.

There's also an MCP server, `clotr-mcp`, so your assistant can ask Clotr to check or clean some text. It only checks when the assistant calls it, and `clotr-mcp --print-config claude` prints the settings to paste in.

Guard is made for the accidental leaks that happen in normal work, and [its README](https://github.com/clotr-app/clotr/tree/main/apps/guard#readme) lists what it can't catch.

## Clotr for browsers

**Like a water line, Clotr 'clots' your PII leaks.** It watches the message box on 19 AI chat sites, and the text in files you attach, for passwords, keys, card and ID numbers, phone numbers and addresses, even when they're spelled out or misspelled (thanks, Craigslist spam, for "Nine 1 Eight ..."). **Clot this leak** covers the detail in your message, **Leave it alone** closes the warning, and you still press Send yourself. For a file, take it off yourself. The site may already have a copy.

Out of the box it only warns, so a quick Enter can beat it. If you'd rather be stopped, set passwords, keys or anything else to ask before sending in Settings, and Send waits until you choose.

**Bandage** swaps your phone number, or a name on your list, for a cover name like `[Phone 1]` before the AI ever sees it, and you can copy the answer with your real details put back in. It doesn't cover passwords or keys, so those still get a warning.

If you copy a command on an AI chat that matches the "verify you're human, paste this" trick, Clotr warns you before you ever run it. This one may be clunky, so please report any issues you have. It helps.

It tries to warn about scams too, like when a message asks for a sign-in code or a gift card number. You can also paste a message into its "Is this a scam?" page, but one it finds nothing in can still be a scam. Think of it as a cashier at Home Depot asking your grandfather if anyone told him to buy a $1,000 gift card.

Email and chat sites like Gmail and Discord stay off until you tick them.

## Also available

There's a [VS Code extension](https://marketplace.visualstudio.com/items?itemName=clotr-app.clotr) (also on [Open VSX](https://open-vsx.org/extension/clotr-app/clotr)) and a [JetBrains plugin](https://plugins.jetbrains.com/plugin/35407-clotr). Both underline keys in your open files and can set up Guard for you. If you're building something of your own, the engine is on npm as [`clotr-engine`](https://www.npmjs.com/package/clotr-engine).

## How it works

Clotr is plain pattern matching, and anyone can read it in `extension/engine/`. The checks run on your device without asking an AI service to do them, and Clotr has no server or account. If you choose to send a message, the AI service gets it as usual.

The extension keeps a short record in your browser with the kind of thing it found, the site, the time, your choice, and a scrambled code so it knows when the same thing comes up again without storing what it was. You can see or clear your history in Settings, and export it from the full report on Overview. Every change to the extension goes through a test that looks for network calls.

[PRIVACY.md](PRIVACY.md) has the full details, and how well it does on my test set is on [clotr.app](https://clotr.app/how-it-works.html#results-title).

## How it's built

Every Clotr product runs the same engine. A miss or a false alarm gets fixed there first, then each product picks it up in its own release.

```mermaid
flowchart LR
    rule["A rule and its test"] --> engine["Clotr engine"]
    engine --> guard["Clotr Guard, with the MCP server inside"]
    engine --> browsers["Clotr for browsers"]
    engine --> vscode["Clotr for VS Code"]
    engine --> jetbrains["Clotr for JetBrains IDEs"]
```

Each finished change gets a review, and I decide what gets merged and what ships. [How Clotr is built](docs/how-clotr-is-built.md) follows a real fix from the engine into three products, and shows the two sign-off lines to look for in the commits.

## Permissions

Open the table to see what each one is actually for, and what it never does.

<details>
<summary>What each browser permission is for</summary>

| Permission | What Clotr uses it for | What it never does |
| --- | --- | --- |
| `storage` | Keeps your settings, your vault's scrambled entries and a history of what it caught (the kind of thing, the site, the time, your choice, and a scrambled code so it can tell when the same thing comes up again) on your own device. | Save the word or number it caught, or send any of that to a server, since there isn't one. |
| `activeTab` | Lets one click on the toolbar icon check whether the site you're on looks like an AI chat worth protecting. | Read any tab you haven't clicked into, or read that same tab again on its own. |
| `scripting` | Starts the checker on a site you've just added, and restarts it in AI chat tabs you already had open after an install or an update. | Run on a site you haven't added yourself, unless you turn on "Everywhere I type". |
| `declarativeContent` | Lights a small dot on the toolbar icon when a page's address looks like an AI chat and it has a message box, so you know there's something to turn on. | Show Clotr what's on the page. The browser does that check itself. |
| `alarms` | Refreshes the toolbar's "today" count every half hour and clears history past the age you chose to keep. | Reach the network. It only sets a timer inside the browser. |
| `nativeMessaging` (optional, never asked for) | Nothing. It was held for a link to a desktop app that I've since dropped. | Do anything in this build. Nothing asks you for it. |
| The built-in AI chat sites (`host_permissions`) | Lets Clotr read the message box on the sites listed in `extension/ai-sites.json`, Gemini, ChatGPT, Claude and the rest, so it can check what you're about to send before it goes. | Read a site outside that list unless you add it yourself. |
| `management` (optional, not asked for yet) | Held for a feature that isn't switched on yet. | Do anything in this build. Nothing asks you for it until that feature ships. |
| Any other site (optional `https://*/*`) | Asked for only when you choose to add a site yourself, one at a time from Settings, or all at once with the "Everywhere I type" switch, which stays off until you turn it on. | Get granted when you install Clotr, or reach a site on its own. |

</details>

## Free, and staying that way

Clotr is free for everyone. Anything people contribute stays free and open under the same license, and I keep none of the rights to relicense it. If I ever charge for something, it's my own time or a separate tool, never Clotr itself or code someone contributed. The promises, and how the project is funded, are in [COMMITMENTS.md](docs/project/COMMITMENTS.md).

## Found a problem?

Open an issue for a false alarm, something it missed, or a bug. Please describe the detail instead of pasting it, like "a phone number written as five five five…". Security problems go through [SECURITY.md](.github/SECURITY.md).

## Want to help?

I'm the only maintainer, so replies can take a couple days, but a first pull request, a missing AI site or a false alarm with a test is always welcome. You keep your copyright and sign off each commit, and [CONTRIBUTING.md](CONTRIBUTING.md) shows how and lists good first things to try. If an AI tool is doing the work, have it read [AGENTS.md](AGENTS.md) first.

To build it, run `npm install`, then `npm test` and `npm run lint`. [docs/architecture.md](docs/architecture.md) shows how the extension's parts fit together, and [docs/project/VERSIONING.md](docs/project/VERSIONING.md) explains the version numbers.

Using Clotr at work? Adding your team to [ADOPTERS.md](docs/project/ADOPTERS.md) helps more than you'd think.

## License

AGPL-3.0-or-later. If you share a changed version, or run one for other people over a network, you share its source too. The name and logo aren't covered, so a changed version needs its own. Questions: <support@clotr.app>.
