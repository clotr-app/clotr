# Why Clotr's security promises hold

## Summary

[SECURITY.md](../.github/SECURITY.md) says what Clotr promises and what it can't do, and this page argues why those promises
hold in the code that ships. What someone types, and what Clotr keeps about it, can't leave the device through Clotr
or be read back as the original text, and Clotr never stops someone sending their own message.

Below are who Clotr defends against, then the trust boundaries, design principles and weakness table, which tie
each claim to its check, mostly automated tests. "What's left" covers the limits. The findings, fixed and accepted, are in
[security-review.md](security-review.md), and the parts in [architecture.md](architecture.md).

## What Clotr has to protect

The most valuable thing is what someone types into an AI chat before sending it. Next comes what Clotr keeps about it
on the device: the history of warnings (time, site, kind, choice and a salted fingerprint), the vault's fingerprints,
the salt and the person's settings, which an optional encrypted backup also holds.

## Who it defends against

- An AI chat site, or a script running on it. It already gets the message, but it could try to read Clotr's storage,
  plant fake history, probe which names are in your vault or knock Clotr's warning off the page.
- Any other web page, which shouldn't reach Clotr at all.
- An attached file built to make a reader hang or blow up in size.
- Someone else's code coming in through the build, like a hijacked dependency, a changed GitHub Action or a swapped
  release file.
- Someone who later gets into the browser profile and tries to turn the stored fingerprints back into values.

## Where trust changes

1. The web page and Clotr's content scripts. The scripts run in the browser's isolated world, out of the page's
   reach, and treat its text, events and replies as untrusted. A key press or click counts only when the browser
   marks it as the person's own (`isTrusted`), so a page can't probe the vault with fake input. The warning lives in
   a closed shadow root.
2. The content scripts and the background worker. Storage is locked to Clotr's own pages and worker
   (`TRUSTED_CONTEXTS`), so the in-page part asks the background by message for only what it needs.
3. The extension and the network. There isn't a crossing, since Clotr's pages run under `connect-src 'self'` and
   there's no network code.
4. The person's files and Clotr's readers. Attachments and backups are untrusted input, read in memory with size and
   time limits.
5. The source and what people install. Pull requests and CI lead to a tagged release, rebuilt byte for byte on two
   operating systems and published with SHA-256 sums and a signed build provenance record. The stores serve the same
   build.
6. An office's IT team and the extension. A team policy comes through the browser's managed storage, which only the
   computer's administrator can set, and it can make Clotr stricter for that office.

## Secure design principles

The checklist is Saltzer and Schroeder's.

- Economy of mechanism. No dependencies, no code-changing build step, and plain patterns anyone can read in
  `extension/engine/`.
- Fail-safe defaults. Nothing can be sent (boundary 3), only the built-in AI sites are covered until someone adds
  one, and "Everywhere I type" starts off. Only the chat fails open, so a broken Clotr lets the message go, as
  SECURITY.md records.
- Complete mediation. Every write passes the checks in the origin and input rows below, and warning less on every
  site needs a yes on Clotr's own page, which a site can't click.
- Open design. Everything is public, patterns included, so nothing relies on secrecy.
- Separation of privilege. A new site needs the person's click in Clotr and the browser's permission prompt.
- Least privilege. Required host permissions name only the built-in AI sites. Broader ones are optional, asked for
  only when the person turns on what needs them.
- Least common mechanism. Boundaries 1 and 2 keep Clotr apart from the page.
- Psychological acceptability. Clotr warns instead of blocking, in everyday words, so people keep it on.

## Common weaknesses and how each is countered

| Weakness | How Clotr counters it | What checks it |
| --- | --- | --- |
| Cross-site scripting (CWE-79) | The DOM is built with `createElement` and `textContent`, never HTML strings, and Clotr's pages run only the extension's own scripts. | A rule test and ESLint fail on `innerHTML`, `outerHTML`, `insertAdjacentHTML` and `document.write`, and the manifest's page policy is checked. |
| Code injection (CWE-94) | No `eval`, no `Function` and no remote code. | The rule tests, and ESLint's `no-eval`, `no-implied-eval` and `no-new-func`. |
| Sending sensitive data out (CWE-200, CWE-319) | No network code, and every `fetch` reads one of the extension's own files through `chrome.runtime.getURL`. | The rule tests fail on any network call or remote code in `extension/`, and a browser check confirms nothing typed is stored. |
| Sensitive data in logs (CWE-532) | Logs name kinds of data only, never values or file names. | A rule test. |
| Missing origin checks (CWE-346) | No `externally_connectable` or web-accessible resources, and the background answers only messages from Clotr's own `sender.id`. | A rule test on the manifest, and browser checks on the storage lock. |
| Weak input validation (CWE-20) | The background rebuilds every write field by field from an allowlist of shapes. A restored backup keeps only known keys with allowed values, and kind names must match `^[a-z_]{2,40}$`. | Unit tests in `tests/backup.test.js`, and browser checks on the vault. |
| Regular expression denial of service (CWE-1333) | Every repeat in a pattern is bounded by the real limit of what it matches, and the whole check has a time limit, after which the remaining patterns are skipped and the message goes through. | A fuzz test runs every pattern on hostile text, and timing tests check that long text is read in linear time. |
| Resource exhaustion from files (CWE-400, CWE-409) | Attachment readers are linear scanners with caps on size, inflation and stream count, and they fail open. | Unit growth tests, and browser checks on hostile PDF and Office files. |
| Weak or home-made cryptography (CWE-327, CWE-330) | Standard algorithms only. Backups use Web Crypto PBKDF2 and AES-GCM with a 256-bit key, and salts and IVs from `crypto.getRandomValues`. Fingerprints are salted SHA-256 from a small synchronous implementation in `extension/engine/respond/fingerprints.js`, since the browser's own answers too late for a send checked the instant Enter is pressed. | `tests/backup.test.js`, and a unit test that the fingerprint SHA-256 matches Node's own. |
| Clickjacking (CWE-1021) | Clotr's own pages can't be framed (`frame-ancestors 'none'`). A hostile AI page can still cover the on-page warning, a known limit in SECURITY.md. | The page policy in the manifest. |
| Supply chain (CWE-1357) | No third-party code ships. Dev tools are locked in `package-lock.json` with install scripts off, Dependabot updates wait a week after a release, GitHub Actions are pinned to commits with read-only permissions, and releases are reproducible (boundary 5). | A rule test on the workflows, the reproducible-build job in CI, OpenSSF Scorecard and CodeQL. |
| Leaked secrets (CWE-798) | No credentials in the code. GitHub secret scanning and push protection are on, and `.gitleaks.toml` lists the made-up test values. | GitHub's scanning on every push. |

## What's left

Clotr can't defend against a compromised computer or browser, which can read what's typed without it, or see an AI
assistant that sends your data on by itself, outside any chat box. Of the limits in SECURITY.md and
security-review.md's "Accepted limits", the biggest is that a hostile AI site can defeat Clotr on its own pages,
though it learns nothing it wasn't already about to receive. The security reviews on record are in security-review.md,
which also says which releases have none. Every pull request runs checks selected from its changed files, the full unit
and browser suites run on each push to main and once a week, and CodeQL and OpenSSF Scorecard scan the public repo.
