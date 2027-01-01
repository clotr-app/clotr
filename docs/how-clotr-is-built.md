# How Clotr is built

Clotr is one detection engine and the products built on it. This page shows how a change gets from the engine to each of
them, and who checks it on the way.

## One engine, then each product

A false alarm or a missed key is nearly always the engine's fault, so that's where it gets fixed. The products pick the
fix up afterwards, each in its own release.

```mermaid
flowchart LR
    rule["A rule and its test"] --> engine["Clotr engine"]
    engine --> guard["Clotr Guard, with the MCP server inside"]
    engine --> browsers["Clotr for browsers"]
    engine --> vscode["Clotr for VS Code"]
    engine --> jetbrains["Clotr for JetBrains IDEs"]
```

The engine is a set of plain JavaScript files in [`extension/engine/`](../extension/engine/README.md). They sit inside
the extension's folder because the browser loads those same files directly, with no build step between what you read
here and what runs. Everything outside the browser can't do that, so
[`tools/engine-bundle.js`](../tools/engine-bundle.js) joins the files into one bundle, byte for byte and in the same
order, with a header that names the engine's version.

| Product | Code | How it runs the engine |
| --- | --- | --- |
| Clotr engine, on npm | [`apps/engine`](../apps/engine) | The bundle, with `detect` and `redact` to import |
| Clotr Guard, with Clotr MCP | [`apps/guard`](../apps/guard), [`apps/mcp`](../apps/mcp) | The bundle, in Node, each time a coding assistant's hook or the MCP server asks |
| Clotr for browsers | [`extension`](../extension/README.md) | The engine files themselves, in the order [`files.js`](../extension/engine/files.js) lists them |
| Clotr for VS Code | [`apps/vscode`](../apps/vscode) | A copy of Guard with the bundle inside it |
| Clotr for JetBrains IDEs | [`apps/jetbrains`](../apps/jetbrains) | The bundle, in a JavaScript sandbox on the JVM that can't reach files or the network |

Nobody copies the bundle by hand. Each product's build makes it fresh from the engine files, and Guard's runs every time
it's packed for npm. `tests/vscode.test.js` then builds the VS Code extension and compares its answers with the engine's
on the same made-up secrets.

### One fix, followed through

Engine 1.6.6 missed a password written after its type in Rust, like `const PASSWORD: &str = "Mapleriver7"`. The fix is
in [`secret-label-words.js`](../extension/engine/rules/passwords-and-codes/secret-label-words.js), and it went out in
engine 1.6.7. Then Clotr for browsers 1.6.7, VS Code 0.3.5 and JetBrains 0.1.6 each shipped with that engine, and you
can find the same line in all four changelogs. None of those product releases touched a file in `extension/engine/`.

That's also why a release here is one product at a time, with its own version number and tag, as
[VERSIONING.md](project/VERSIONING.md) explains. If the JetBrains plugin has a bad week, Guard doesn't have to wait.

## Who does what

| Step | Who |
| --- | --- |
| Set the direction and say what a job should achieve | Me |
| Write the change, starting a bug fix with a test that fails | The worker named on the commit |
| Read the finished branch, and read it once more after fixes | The lead reviewer named on the commit |
| Read the pull request, merge it or send it back, and decide when it ships | Me |

The lead reviewer never signs its own work. There's one review and one recheck. A fix that still fails the recheck
comes out of the release, and gets written down instead of starting another round.

You don't have to take either one's word for it. Every pull request runs a selection of the tests, picked from the files
it changes, whoever wrote it. The full unit and browser suites run on each push to main and once a week. Some of the
tests only exist to hold a promise, like the one that fails on any network call in the extension. What ships, what gets
dropped, what Clotr says to people and what it will never do are my decisions.

### Where you can see it

Commits made this way end with two lines, starting with the engine 1.6.7 release.

```text
Worker: clotr-builder (Claude), <date and time>
Lead Reviewer: Astra 6.3 (<effort> effort), <date and time>
```

The reviewer's line goes on only after that commit has been read as it is now, and older commits don't have the lines.
Pull requests from other people don't need them, only the sign-off in [CONTRIBUTING.md](../CONTRIBUTING.md). The steps
and branch names a worker follows are in [AGENTS.md](../AGENTS.md), and [security-review.md](security-review.md) keeps
the record of past reviews.

## Where to go next

- [apps/engine/docs/how-it-works.md](../apps/engine/docs/how-it-works.md) follows one message through the engine.
- [architecture.md](architecture.md) covers the browser extension's parts, messages and storage.
- [assurance-case.md](assurance-case.md) ties each security promise to the test that checks it.
