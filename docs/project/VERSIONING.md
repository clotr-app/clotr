# Versioning

My ambition and learning are finally coming together, and as such I'm changing release workflow slightly. Clotr is several products, and each one has its own version, tag and changelog. Releasing one doesn't change the others, and the numbers don't have to match. Feel free to reach out to me about this, I may also post something about it on my blog on clotr.app

| Product | Tag | Changelog |
|---|---|---|
| Clotr, the browser extension | `vX.Y.Z` | [CHANGELOG.md](../../CHANGELOG.md) |
| Clotr engine (`clotr-engine` on npm) | `engine-vX.Y.Z` | [apps/engine/CHANGELOG.md](../../apps/engine/CHANGELOG.md) |
| Clotr Guard (`clotr-guard` on npm) | `guard-vX.Y.Z` | [apps/guard/CHANGELOG.md](../../apps/guard/CHANGELOG.md) |
| Clotr MCP, inside Clotr Guard | `mcp-vX.Y.Z` | [apps/mcp/CHANGELOG.md](../../apps/mcp/CHANGELOG.md) |
| Clotr for VS Code | `vscode-vX.Y.Z` | [apps/vscode/CHANGELOG.md](../../apps/vscode/CHANGELOG.md) |
| Clotr for JetBrains IDEs | `jetbrains-vX.Y.Z` | [apps/jetbrains/CHANGELOG.md](../../apps/jetbrains/CHANGELOG.md) |
| Clotr for Windows | `windows-vX.Y.Z` | [apps/desktop/CHANGELOG.md](../../apps/desktop/CHANGELOG.md) |

Clotr for Android follows the same rules. Its changelog isn't in this repository. It's got a few things parked for me to fully release it yet. I don't have an ETA on this unfortunately.

| Release | Example | What goes in it |
|---|---|---|
| **Minor** | 1.1 → **1.2.0** | New features or changes you'll notice. Most releases are minor. |
| **Patch** | 1.2.0 → **1.2.1** | Fixes only: bugs, false alarms, missed details, a site that changed under Clotr, security fixes. |
| **Major** | 1.x → **2.0.0** | A new generation of the product: a big change in what it is or how it works. Rare. |

## How a release is made

- A product's release comes out when its fixes are done and reviewed. An urgent fix for a security problem, a leak or a chat Clotr breaks can come out on its own, at any time.
- Every release has its product's tag and a section in its changelog with the same number and its date.
- The extension's tag also makes a GitHub release with the packages and their SHA-256 checksums, and the same version goes to the Chrome Web Store, Edge Add-ons and Firefox Add-ons on the same day.
- The engine and Guard go to npm from their own tags, and Clotr MCP to the MCP registry. The editor plugins and the apps go to their own marketplace or store.
- A store can show the previous version for a few days while it reviews the new one.
- Stores show the version exactly as written here (1.2.0), never a build number.

## Builds between releases

Development builds add a fourth number (1.2.0.3) now, so testers can tell one build from the next. They are never tagged, published or sent to a store; their notes collect under "Unreleased" at the top of the product's changelog until the release.
