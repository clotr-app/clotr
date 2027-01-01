# Clotr security review

## Summary

This page records Clotr's security reviews from 0.9 to extension 1.6.1 and Guard 0.1.2, and the December 2026 review of
extension 1.6.7, Guard 0.1.7 and the products released with them. The first read every entry point in `extension/` and
the update tooling in `tools/`, and later ones added Clotr for Windows, the detection engine, Guard and its tool server,
the VS Code and JetBrains plugins and the website. Each one up to 1.6.1 pairs a code read with hostile-input and timing
tests.

Every review up to 1.6.1 ended with nothing release-blocking open, and each fix came with a regression test, most
seen failing first. The December 2026 review was narrower. It checked each release against the version people already
had, and didn't read all of Clotr again from the start. Of the nine problems listed as open under 1.6.1, two are
fixed and five partly, and "Since 1.6.1" says which. The 15 low findings from 1.5.0 were reported for a later fix.

AI models did these reviews, not an outside security firm.

Findings 1 to 25 come first, in tables, then a section per release from the team pack on. "Events a page's
script can cause" explains how Clotr tells a person's action from a script's, "Accepted limits" lists what Clotr
can't fix, and "Automated from now on" names the automated checks.

## Found and fixed
| # | Finding | Impact | Fix | Test |
|---|---------|--------|-----|------|
| 1 | **ReDoS in the email pattern.** Unbounded repeats backtracked quadratically, so 20k characters like `a-a-a-…` took about 3 s | Any page or pasted log could freeze typing and Enter | Each part bounded by its real limit, 64 characters for the local part, 253 for the domain, 63 for a label | Unit "no pattern is slow on hostile text", a fuzz of every pattern |
| 2 | Same class in the internal-hostname pattern, about 0.3 s per 20k characters | Smaller freeze | Labels bounded to 63, at most 8 | Same fuzz |
| 3 | Same class in the street-address pattern, 4 s per 40k characters of number words | Enter froze | Spelled-out house numbers capped at 8 words in 0.9.7 | Unit budget test, e2e PERF1 |
| 4 | After an update, the orphaned copy's dialog couldn't close and blocked Enter | The chat could get stuck | Since 0.9.5 and 0.9.9 extension calls can't throw into the UI, and the orphaned copy only warns | e2e FO1–FO4 |

## Reviewed, no change needed
- Clotr has no `externally_connectable` or web-accessible resources, so web pages can't message Clotr or load its
  pages. The background takes only Clotr's own messages, checked by `sender.id`, and validates every write.
  `cleanEvent` rebuilds events field by field, `cleanVaultEntry` takes only fingerprint- or format-shaped entries,
  and type ids must match `^[a-z_]{2,40}$`.
- The dialog and notice sit in closed shadow roots, so page scripts can't read or press them and synthetic events do
  nothing. Detected values are masked anyway.
- The fingerprint salt reaches only extension pages and Clotr's isolated content-script world, and "What Clotr
  stores" hides it.
- Tests enforce no remote code, network call, `eval`, `Function` or `innerHTML`, and that every `fetch` reads the
  extension's own files through `chrome.runtime.getURL`, like `manifest.json` for the local update check.
- Permissions cover only the built-in AI sites. Any other site needs a click on "Protect this site" and one optional
  host permission, narrowed to the chosen section on a shared host, or the "Everywhere I type" switch, off by
  default.

## Added later (v0.9.27–0.9.31)
| # | Finding | Fix | Test |
|---|---------|-----|------|
| 5 | Invisible or look-alike characters, like no-break and zero-width spaces or full-width digits, hid leaks | Text cleaned before checking, matches mapped back | Unit and e2e UN1, and a rule test keeping raw invisible and bidi characters out of shipped files |
| 6 | Paste-then-Enter sent before the warning could be read | "Just sent" after a confirmed send | e2e FS1–FS3 |
| 7 | Word, Excel and PowerPoint attachments went unread | Unzipped with hard zip-bomb caps, failing open | e2e R8d, R8x, R8z |
| 8 | An attached file's name was logged | Only its extension is | A rule test keeping values, drafts and file names out of logs |
| 9 | The PDF reader's regex stream finder took 24 s on 900 KB of unclosed dictionaries | Linear, bounded indexOf scanners, with capped windows and inflation | Unit growth tests, e2e R8p, R8q, R8r |
| 10 | The Office XML tag stripper `/<[^>]*>/g` took 54 s on 600 KB of `<a <a <a…`, under every size cap | One linear pass, looking at most 10 characters ahead for entities | Unit growth test, `assertLinear` |
| 11 | PDFs without stream lengths caused up to 400 searches to the end of a 20 MB file | Capped at 2 MB ahead and 50 such streams | e2e R8s |
| 12 | Starting at document_idle, after the page's scripts, let a site's early window-level Enter handler send before Ask before sending held the message | Start at document_start, on built-in and added sites | e2e EG1, reproduced first, an enforcing test, real ChatGPT re-checked |
| 13 | Unlabeled send buttons bypassed Ask before sending | Composer buttons count as possible sends, and Warn records only once the box empties | e2e UB1–UB3b |
| 14 | Vault fields could reach the browser's restore data or cloud spell check | Autocomplete and spellcheck off, cleared on pagehide | e2e V1s |
| 15 | Packaging took every file in `extension/` but logs, so a stray note, saved chat or editor backup could reach a public zip | Only git-tracked files are packaged, with a warning outside a checkout, and zips are reproducible with a published SHA-256 | A unit test that an untracked file with a phone number never reaches the zip |
| 16 | On AI hosts' sign-in pages, usernames, passwords shown by "show password", one-time codes and sign-up forms were watched like chat boxes, so Clotr warned and could fingerprint login details | Clear sign-in fields are skipped, judged by autocomplete hints, password or code names and labels, or a password field in the form | e2e LG1, failing first, with that page's chat box still warning |
| 17 | Hide it, then Cover it, could fail silently. On an editor that applies edits later, like Kimi's, the key stayed beside a hidden copy, the notice closed and history said *Hidden*, so a user would send it thinking it gone | Clotr waits for the editor, records *Covered* only if the text changed, and otherwise says "Clotr couldn't cover it here… delete it by hand" | e2e KM1, KM2, failing first, verified on kimi.com |
| 18 | Sites that change URL without reloading, like a new ChatGPT chat or grok.com just after loading, made the background forget the tab, so the badge vanished and it looked unprotected | On a finished load in an unknown tab, the background asks that tab's Clotr for its state | e2e HC4, failing first, verified on grok.com |
| 19 | Clotr's in-page part could read and write all its storage, including history across AI sites, every site's settings and the salt | Storage is locked to Clotr's pages and worker. The in-page part asks by message for its site's pause, mode, responses, vault and tips, and changes responses only by a checked message. It still gets vault fingerprints and the salt, since fingerprints are made in the page so typed text never leaves, and Firefox has no storage lock | e2e SEC1, failing first, a test that content scripts never touch storage, Firefox 4/4 |
| 20 | A page that removed Clotr's dialog, hostile or just rebuilding, left *Ask before sending* holding every Enter with no dialog and focus off the chat box | Clotr notices, stops holding messages there, failing open, gives the chat box the keyboard back, and the self-check says "This page removed Clotr's warnings" with a red ! badge | An e2e check, stuck before the fix |
| 21 | Found testing 20. Since 19's storage lock, a chat tab still starting up could miss a popup settings change until it was hidden and shown again | Changes go to every tab, registered yet or not | e2e SET1, and EG1 caught it |
| 22 | Can a hostile page plant fake history by scripting its chat box? | Not in the test. Scripting a detail in and out of the box, with no Enter or click from you, recorded nothing as *sent* | An e2e check, kept as a regression test |
| 23 | **A page could probe your vault.** It could script guesses like "Emma? Liam?" into its box, fire a fake input or Enter, and watch for the warning vault names give only when they're yours, or after one real send add guesses as "reply" text for 90 seconds | Clotr reacts only to events the browser marks as the person's own, ignoring trusted events a script can cause, covered under "Events a page's script can cause". The reply is checked once per message, after 3 seconds of quiet | e2e SEC2-SEC8, RP5 |
| 24 | Clotr's pages could connect out if a future change tried | A strict CSP with `connect-src 'self'`, `object-src 'none'` and more | A rule test, and e2e CSP1, failing without it |

ChatGPT, Gemini and Grok were checked live, logged out with fake data, and none sends anything typed before Send,
verified by `tools/draft-leak-monitor.js` with a positive control.

The full report, from 0.9.37-0.9.40, only reads history. It counts fingerprints without showing them (e2e DSH2) and
sets every value as text. Its export leaves out the fingerprint secret, so fingerprints can't be matched against
guesses, checked by e2e DSH3. Retention is 90, 365 or 730 days only, and the share card holds only counts.

## Bandage and the live line (0.9.95-0.9.98)
- While typing, the label-to-detail map lives only in page memory, keyed by a salted fingerprint, and nothing new is
  stored. Events record only that a detail was covered, with its fingerprint, as `via: "bandage"`. Keys and
  passwords are never covered and keep their warning. If a chat box refuses the edit, the normal warning returns,
  failing open. Only a message from a site's own tab can switch Bandage there.
- Peeking on hover never changes the AI's page. Labels are found with live Ranges, and the hotspots and bubble sit in
  closed shadow roots, so the page sees a Clotr element but not its contents. The bubble deliberately shows the
  person their own personal detail, while keys stay masked everywhere. A planted fake label gets a hotspot and
  learns nothing. "Copy with real names" writes to the clipboard only on a click, and an e2e check confirms the
  reply's HTML stays as the site wrote it.
- From 1.2.0 Clotr also reads the conversation on the page, in full once per chat and then only what changes, at most
  twice a second, looking only for its own labels so a new detail never reuses one after a reload. Nothing is kept,
  and a label from before the reload never shows a detail. This is `readBandageLabels` in
  `extension/engine/respond/bandage-labels.js`, with an e2e test.
- The 1.2.0 review found hotspots didn't remember their chat, so after switching chats in the sidebar an old label
  could show the new chat's detail. Each hotspot now shows only its own chat's detail, and all go when the chat
  changes. An e2e check caught it, failing first.
- The unpacked development build reloads when `local-update.txt` changes. That file is git-ignored and packaging
  takes only tracked files, so it can't ship, and triggering a reload already takes write access to the extension's
  folder.
- Backups carry the Bandage setting, checked on load as a map of host to true or false.

## The team pack (0.9.101)
- No new permissions, only a new manifest version. `storage.managed_schema` gains the preset, `orgName` and format
  fields, each typed and capped.
- The "policy applied" page, `clotr-pages/policy-applied/policy-applied.html` and its script, only reads the managed
  policy. It writes nothing, checked against `storage.local` before and after, requests only the extension's files and
  builds every field with `textContent`. Watch words show only once the person ticks the box, and the fingerprint hashes
  the policy, not anything typed.
- The floor, `Clotr.stricter`, ranks block over warn over count, with an unknown response counting as warn. A
  person's "OK to share" entry or a site on "Just count" stays saved but can't lower a required response while the
  policy holds. Warnings alone still never stop a message, since Clotr fails open.
- Watch formats like `EMP-#####` are capped at 20 formats of up to 40 characters, and from 1.3.0 at 50 formats and
  500 words, shared with a team's own kinds. The vault's format matcher reads them under the ReDoS fuzz, and no
  format is hashed as a literal phrase.
- No blocking issues.

## The release candidate (1.0.0-1.0.9)
This review covers the `extension/` changes since the team pack, the public export and the website's split. It reads
the diff line by line, searches for every API that sends, stores, runs code or acts on the page, and sweeps 50,000
characters of hostile input for ReDoS and timing, mixing letters, digits, number words, misspellings, brackets,
zero-width characters, and key and email look-alikes.

| # | Finding | Impact | Fix | Test |
|---|---------|--------|-----|------|
| 25 | **Reading a long run of digits was quadratic.** Each digit's list-marker check for "1." or "2)" walked the whole run, so 40,000 digits took about a second. It's older than 1.0, so 0.9.101 had it too | A huge numeric paste froze the chat page for a second or more | Cheap tests first, at most 3 digits and a "." or ")" gap. The sweep's worst case fell from 958 ms to 130 ms in 1.0.9 | Unit test, four times the digits take about four times as long |

- No new permissions since 0.9.101, only a new name and version.
- Report a problem, in `page-parts/report-a-problem.js`, opens GitHub's issue forms with `noopener`. The address carries
  only the form, Clotr's version, the browser, and the AI site's name if "Include this site" is ticked, never typed
  text, a stored value or a fingerprint. The false-alarm link names only the kind of detail, after a warning that
  reports are public.
- Leave it in and send acts only on the person's own click or Enter on Clotr's dialog, in a closed shadow root, so
  the page can't start it. It sends the way they were sending, by their button or form, the site's send button near
  the chat box for Enter, or Enter again. Allowed details stay in memory for that message only.
- The reply window, from 1.0.8, stays open up to 90 seconds after a send to place cover-name hotspots in Clotr's own
  layer. It reads only text the page shows and keeps nothing from the reply.
- The edit check, from 1.0.7, ignores zero-width characters when comparing the chat box with Clotr's text, and
  changes no detection.
- Moving to a new computer reports a file's contents and what came back only as counts, like "3 vault items, a PIN",
  never a detail or the PIN.
- Names and addresses were settled in 1.0.6. Firefox knows the add-on as clotr@billiambash, and Report a problem
  opens issues at github.com/clotr-app/clotr. Older releases link to github.com/BilliamBaSH/clotr, which forwards
  there, so the extension never points at someone else's repo.
- No blocking issues.

## The 1.3.0 candidate
This review covers what asks the browser for sites, runs a team's own patterns, or reads attached files and
pictures, through a line-by-line read, the checks guarding them and hostile-input tests.
- Only three functions ask the browser for sites, each pinned by a test, so a planted ask elsewhere, even through an
  alias or a bracket lookup, fails. One asks for email and chat apps by name from the built-in list, one for the site
  the popup is open on, and the welcome page's for built-in AI chats not yet granted, filtered to the manifest's
  list. A new check makes each ask come first in the click's own turn. The review also found that "Protect this
  site" waited for storage before asking, which Firefox refuses, so the button did nothing there. That's fixed.
- A team's own kinds come from the managed policy. A format becomes a pattern only from escaped literal characters
  and one character class per `#` or `@`, capped at 40 characters with no repeats or choices, and 50 hostile formats
  stay linear. "Nearby" words are a plain search in a 40-character window. Clotr makes the kind ids, so none can
  replace a built-in kind. Names are cut to 40 characters and shown with `textContent`. Words live only as salted
  fingerprints in memory, and nothing reports back to the organization.
- For pictures Clotr reads only the file's name and a photo's saved place, from EXIF or XMP in JPEG, PNG, WebP,
  HEIC, HEIF, AVIF or TIFF, never the picture. Reads stop at 256 KB, plus up to 64 KB for one HEIC item, every loop
  is capped and moves forward, and no recursion follows the file. 2,000 damaged and 22 hostile files give nothing
  back and never hold a send. The place is kept only as a salted fingerprint, rounded to about 100 metres.
- Files that hold up a send fail open, so a read that throws or runs past 20 seconds never holds the message.
- A send right after a page loaded could go unchecked, because the settings and salt came in two answers and a vault
  word or team policy couldn't match in between. They now come together, and a send in that moment waits up to 3
  seconds for them, then goes through as before.
- No blocking issues.

## Scam protection and Clotr for Windows (1.3.0), plus two features held back
This covers "Is this a scam?", Tourniquet and Clotr for Windows' no-network guarantee, all new or switched on in
1.3.0, plus Look back and Extension check, reviewed then and still held back from the extension.
- "Is this a scam?" (`clotr-pages/scam-check/scam-check.js` and `scam-signs.js`) has its own rule test beyond the
  generic ones. The page, `check.html` then and `scam-check.html` now, loaded only Clotr's six scripts at the time, none
  inline, and its paste box sets `autocomplete="off"` and `spellcheck="false"` so the spell checker can't carry pasted
  text off. `scam-check.js` never writes storage or calls `sendMessage`, has no `console.*`, `fetch`, XHR, beacon or
  WebSocket, and reads the vault once, read-only, to check your saved details. `scam-signs.js` uses no DOM or `chrome.*`
  and returns only each sign's name and position, leaving out the matched words.
- Tourniquet's stored state, in `backup.js` and `sites-and-policy/tourniquet-rules.js`, is validated the same way
  wherever it's read. It must be a child or grown-up setting, or the 30 days after a scam, ending after it starts and at
  most 61 days away, or it's rejected. `on-websites/content.js` only reads it from a settings broadcast and listens to
  nothing from the page, so a hostile AI site can't plant a setting.
- Look back's code in `clotr-pages/look-back/` (`look-back.js`, `chat-export-reader.js`, `look-back-worker.js` and
  `zip-reader.js`) hands your picked export to its worker as File objects, not copied bytes, read lazily while
  unzipping. The zip reader caps entries at 200,000, the central directory at 64 MB, and how far an entry can inflate
  past its compressed size, aborting mid-stream. Look back's reader also caps a chat's size, how far it peeks ahead and
  how many pictures it lists. A rebuilt chat link uses a validated ID and a fixed address, not the export's link text,
  so a tampered export can't make a convincing fake link.
- Extension check's `clotr-pages/extension-check/extension-check.js` and `extension-reach.js` ask for `management` in
  the click that starts the check and hand it back in a `finally` block, finished or failed, so it's held for that one
  look. Installed extensions are only compared in memory with the bundled reported-extensions list, and nothing about
  them reaches storage or a message.
- Clotr for Windows' no-network guarantee has two layers. `deny.toml` refuses to build if a networking crate like
  `reqwest`, `hyper` or `tauri-plugin-http` enters the dependency tree, and a second test reads the *built*
  program's Windows imports and fails on anything networking-shaped, like `ws2_32.dll`, `wininet.dll` or a socket or
  DNS call, catching a disguised dependency. An end-to-end suite also runs the built app through its real screens
  and expects no open sockets in the operating system's own list.
- `tools/auto-update.ps1` and `.sh` are dev-only and never ship. They `git fetch` the project's own GitHub remote to
  sync a local clone, fast-forward only and never over uncommitted changes, and nothing a person installs makes that
  call.
- The test keeping values, drafts and file names out of console output read a hand-written list that missed
  the code now in `scam-check.js`, `scam-signs.js`, `backup.js`, `sites-and-policy/`, `chat-box.js` and
  `zip-reader.js`, though the "100% local" and "no innerHTML" tests scan every file. None of it logs anything it
  shouldn't, and the list now names those files.

No blocking issues. Worth watching is that no message from a page reaches Clotr's content script as something it
acts on, which keeps Tourniquet's storage out of a hostile page's reach. A feature adding one should come with a test
proving Tourniquet stays unreachable, as finding 23 got for vault probing.

## 1.4.0 and Clotr for Windows 1.0
Two reviews ran, one of the extension and Clotr for Windows, and a security scan of everything in `extension/`
changed since 1.3.0 and all of Clotr for Windows, with a hand check of the new detection code for slow patterns. Each
fix started with a failing test.
- A page could hide a phone number or SSN by gluing a letter to it, since the new check that skips file and release
  names like `Dune.Part.Two.2024.2160p` took it for part of a file name. Now only a whole token shaped like a release
  name, or with a resolution or codec tag, is skipped.
- A real recovery phrase after 500 repeated list words went unchecked, since the repeats spent the checksum check's
  budget. The budget now counts only real checksum checks, and all 2,048 list words in a row take about 120 ms.
- Removing a photo's place could miss one in its XMP data under another prefix and still report success. The remover
  and its check now find those fields under any prefix.
- Importing a settings backup read the whole file and took any amount of key-stretching work, so a crafted file could
  stall the settings page. Imports now stop at 1 MiB, check the salt and IV sizes exactly, and accept only the work
  count Clotr writes.
- In Clotr for Windows, a Results card from an earlier scan could recycle or move whichever file a new scan put in the
  same place in its list. Each scan now has its own number, and an older scan's actions are refused.
- "Move it somewhere private" checked a file by path, then moved it, so another program could swap in a link between
  the two. It now opens the file without following links and moves the file it checked.
- Automatic paste checked which window had focus, then pasted, so a program grabbing focus in between could get the
  paste. It now checks focus again right before pasting, which narrows the gap without closing it, and such a
  program can already read the clipboard.
- The zip library Clotr for Windows reads archives with had three published advisories, all about unpacking to disk,
  which Clotr never does. It was updated anyway.
- The new stronger fingerprint is 1,000 rounds of SHA-256, where a real password-hashing function would slow guessing
  on a graphics card far more. The scan rated it low, since it needs full access to the browser profile, and it
  stays because changing it changes every stored fingerprint.
- Two more candidates were ruled out, a timing gap in the private-folder checks reachable only through the stale
  Results card, and a build script's program search order, which nothing untrusted reaches. `npm audit`, zizmor and
  actionlint found nothing, and gitleaks found only a made-up test key.

## 1.4.1
1.4.1 changed three detections, all an outside contributor's fixes, for Cover it on a whole pasted private key,
16-character xAI keys and a Redis URL without a username. It added no new way of reading or storing anything and had
no security review of its own recorded, so the 1.5.0 review starts from it.

## 1.5.0
Three reviews ran, one partway through on the new handling of quoted email replies, then a two-pass review of
everything changed since 1.4.1 in the extension, the detection engine, Clotr for Windows 1.0.2, Guard, the VS Code
extension and the JetBrains plugin. Neither pass found a change that sends, stores or logs a person's text or a found
value in full. All 16 high and medium findings were fixed before release, each with a regression test seen failing
first.
- In email replies, a reply marker or forward header inside the sender's own quote made Clotr skip everything typed
  below it, the first thing typed into a quote was taken for old text, and a quote padded with blank lines cost
  seconds per keystroke. All four are fixed.
- A huge run of dashes in one value, one value pasted 130,000 times, or a list of 130,000 numbers overflowed the
  stack, so nothing in that paste got a warning. Pastes of many wrapped values, distinct emails, AWS key pairs or
  Twilio labels took from seconds to almost two minutes, against a fraction of a second in 1.4.1. Each check is
  linear again.
- Cover it could leave part or all of a secret in a JSON value split by an escaped line break near its start, after a
  doubly escaped line break, or in a Twilio token written twice, and in an email reply it silently stopped on a
  forwarded thread of about 120,000 characters. All are covered now.
- A cache or lookup key, like a CI log's `Cache saved with key:`, warned as a service token, which 1.4.1 never did.
- In Guard and the editor plugins, a `.clotrignore` rule full of stars, or long rules on a deep path, could hang a
  commit or an editor for seconds to minutes, and escaped wildcards were misread. `ignore-value` fingerprinted any
  value next to its salt in a file meant to be committed, so anyone with the repository could guess a phone number or
  PIN back out, and now it refuses such values. A large UTF-16 file in a commit went partly or wholly unchecked.
- A clean build of Clotr for Windows 1.0.2 failed by granting commands for a held-back feature that only leftover
  generated files satisfied. The package was clean, and those grants now come only with that feature.
- The passes also recorded 17 low findings, 15 reported for a later fix and two left as they are by choice. Two of
  the 17 are older than 1.4.1.

## 1.6.0
Before the cut, three review passes covered the developer tools, and a fourth found nothing in the extension's
changes since 1.5.0. A separate security scan then took each part alone, the extension, the detection engine, Guard
and its built-in tool server, the VS Code extension, the JetBrains plugin and the website. Each fix came with a
regression test.
- A chat page could put guesses in its own box and watch for Clotr's warning or a Bandage label, to learn which were
  saved details. A saved detail now counts only in text the person typed, pasted or dictated there, and the reply
  check shows nothing on the page, sending a match to Clotr's toolbar count, popup and Activity instead.
- Reading a crafted photo's XMP place, and the copied-command check on long runs of invisible spaces, could freeze a
  chat tab, and both are linear now. A finding on how guessable short values' fingerprints are was already a known
  limit and stays one.
- Several password phrases in other languages, and one Twilio pattern, backtracked on long runs of spaces, and all
  are linear now. The engine package worked out the slow fingerprint for every finding with no cap, and now does it
  for at most eight per check.
- Guard's guessability check let ordinary passwords into `.clotrignore`, and the VS Code quick fix could write one
  there, and both now refuse passwords, personal details and weak values. On Linux the read hook let the process
  environment file through. Searches could return a secret file's contents, since the secret-file rule covered only
  read tools. Guard's messages to the assistant showed part of a refused value. Each is fixed, and the messages now
  name only kinds and places.
- Earlier passes found that malformed or oversized hook input could pass unchecked, which is stopped now. Setup and
  removal could replace another tool's hook or follow a link. Hook commands now quote their paths and name Node by
  its full path, and the editor plugins no longer run a `node`, `npm` or Guard placed inside the project. A
  workspace's own settings can't switch off VS Code's checks, and a `.clotrignore` path rule no longer silently skips
  ordinary files. The editors now say a file wasn't checked, where they used to show an all-clear for large or binary
  files. Look-alike letters from other alphabets in a label like "password" hid its value, as did a test-output
  prefix. A test-only dependency with a published advisory was updated.
- In VS Code and JetBrains, a project's `.gitignore` lines became backtracking patterns that could freeze the editor,
  and adding a file to `.gitignore` followed a linked `.gitignore` wherever it pointed. VS Code's "Move to .env" could
  write into a parent folder another user had set up, and the JetBrains build used fixed folder names in the shared
  temp folder. All are fixed.
- The website scan's three candidates weren't security problems, since pasted text is only checked in the person's
  own browser, but the slowdown behind them was real and is fixed, and the Try page now checks at most 100,000
  characters, like the extension. The tool server scan found nothing.

## 1.6.1 and Guard 0.1.2
A separate review covered the changes since 1.6.0 in the extension, the detection engine, Guard and its tool server,
and the apps. Each fix was written test-first, attacked by another reviewer and repaired until nothing
release-blocking was left.

Nine problems, all already in 1.6.0, were still open when 1.6.1 came out.
- Four are in Guard's preview shell check, which still misses a few less common command forms and can be held past
  its time limit.
- File-reading tools from other tool servers aren't checked for secret files.
- A search in count mode can still tell whether a secret file matches.
- An install path with a curly apostrophe breaks Guard's Windows hooks.
- One fingerprint step in the engine package has no time budget.
- The JetBrains plugin reads a folder-only `.gitignore` rule as covering a file of the same name.

Ten problems came from changes since 1.6.0, and all ten are fixed.
- A token after "Bearer", "Basic" and similar words under a secret label gave no warning.
- Real passwords that only look a little like code, like a dotted passphrase, were skipped.
- In a paste over 40,000 characters, a recovery phrase could go unwarned where the paste is split for checking.
- Hide it left a URL-encoded or JSON-quoted copy of a short value like an SSN.
- Guard placed findings in quadratic time, so a prompt holding tens of thousands of emails ran past the assistant's
  15-second hook limit and went unchecked.
- `is_secret_file` looked up the path it was given, so a network path made Windows connect to that host. It now
  judges such a path by its name.
- Clotr for Android's unreleased test build logged key presses for debugging, which is off now.
- Once Guard's shell check ran out of time on path lookups, it judged the rest of a long command's paths by name
  alone, so padding could slip a link or a Windows short name to a secret file through, undoing 1.6.0's link check on
  macOS and Linux. Now a path past that point that's on disk stops the command.
- A Windows short name behind a `\\?\` or `\\.\` device path was judged by name alone, and is now checked as the
  drive path it opens.
- A folder too big to check now stops a command that reads a whole folder tree.

The reviewers also found that a path padded with a long run of dots or spaces could hold the shell check past the
hook time limit, so the command went ahead unchecked. That's fixed too.

Three older problems sat in code this release changed and were fixed too, including these.
- Guard ignored the engine's sign that it had stopped before the end of a long text, so a secret after enough filler
  went through. Now a check that doesn't finish stops the action.
- Hide it left URL-encoded copies outside a link, like in a form body or a request line.

## Since 1.6.1

### Up to extension 1.6.6 and Guard 0.1.6
There is no security review recorded here for the releases after extension 1.6.1 and Guard 0.1.2 through extension 1.6.6
and Guard 0.1.6. This part lists the main security fixes in them, and the changelogs have the rest.
- A masked preview shows less. A password, PIN, recovery phrase or private key shows only dots, and anything else
  longer than 8 characters shows at most a quarter of itself. It's in engine 1.6.2, and in extension 1.6.4 and Guard
  0.1.4.
- An error inside Guard stops the prompt instead of letting it through, since 0.1.4.
- Guard 0.1.4 limits each Git call to two seconds and handles a network share that stalls on its first file. 0.1.5 fixed
  more checks that could run late and ends Git when the shell check times out.
- Guard never starts a program your project ships just because it's named `git` or `rg`, since 0.1.5.
- The commit check finds a key stored as text inside a staged image or database of up to 16 MiB, since 0.1.5. It doesn't
  read a key you can only see in a screenshot.
- Since 0.1.6, Guard's shell hook in Claude Code and Cursor can stop a direct `git commit --no-verify` that would add a
  secret file. A chained command, like `npm test && git commit --no-verify`, still goes through.
- Cover it in the extension hides the whole of a database link that has both a password and a key in it, since 1.6.6.

Two of the nine problems left open at 1.6.1 are fixed.
- An install path with a curly apostrophe works in Guard's Windows hooks since 0.1.4. If yours was set up before that,
  run `clotr-guard setup <tool>` again with your original options, for example `clotr-guard setup claude`.
- JetBrains 0.1.3 reads a folder-only `.gitignore` rule the way Git does.

Five are partly fixed. A file read through another tool server is checked for secret files, in Claude Code and Cursor
since Guard 0.1.4 and in Gemini CLI with hooks set up by Guard 0.1.5 or later. If you set them up earlier, run
`clotr-guard setup gemini` again with your original options. An add-on's `read_files` in Claude Code can still miss a
secret file outside your project. The other four are in Guard's shell check. It stops many more ways of reading a secret
file, and 0.1.5 fixed more checks that could run late, but it still misses some less common command forms.

The last two are still open. A search in count mode can tell whether a secret file matches, and one fingerprint step in
the engine package has no time budget.

### Extension 1.6.7, engine 1.6.7, Guard 0.1.7, VS Code 0.3.5 and JetBrains 0.1.6
Astra, OpenAI's GPT-6.3 Astra at high effort, read each release and compared it with the one already published. Claude
ran both versions to see which findings were real. All five products went back for fixes after their first review. The
findings that would have left someone worse off in everyday use were fixed or taken out, and Astra signed the final
commits on 25 December 2026. What each update stops catching, and what still goes wrong in everyday use, is in its
release notes.

Guard 0.1.7 carries two security fixes, described in
[the security notice](https://github.com/clotr-app/clotr/security/advisories/GHSA-qchh-qwh6-j8w5).
- The Claude Code hook that 0.1.5 and 0.1.6 set up had only a shell as its command, so another tool that read those
  settings could have started a shell with your prompt as its input. Run `clotr-guard setup claude` again after you
  update, with your original options, since updating doesn't change the hook.
- Checking some commands made Guard look at a path on another computer, and on Windows that can hand over your sign-in
  hash. 0.1.7 takes that lookup out for commands that change folder, list, write or run Git on a share the command
  names. In a project that is itself on a share, Guard still looks on that share. This lowers the risk, and it isn't a
  promise that Guard can't be led to contact a computer in some other way.

The question was whether an update makes anything worse, so this wasn't a security review of everything Clotr does. It
ran on made-up pages and files, without real Gmail or a real IDE.

### Guard's plugin, after 0.1.7
The Claude Code plugin started Guard with npx in the project you had open, so a project could bring its own program named
`clotr-guard` and get your prompt. The fixed plugin, out since 31 December 2026, starts Guard from your home folder.
Astra read the fix before it was merged, and
[the security notice](https://github.com/clotr-app/clotr/security/advisories/GHSA-v9r9-j6cr-5vwg) has the details.
- Update the plugin, then check that its hook calls `hooks/start-guard.cjs`. The version number won't tell you, since
  both copies say 0.1.7.
- The same risk stays if your home folder is itself the project.
- Guard set up globally isn't affected.
- An MCP server that starts with npx has the same problem, including an entry from the MCP registry. Run
  `npm install -g clotr-guard`, then replace the entry with what `clotr-mcp --print-config claude` prints, using your
  assistant's name. Run both commands outside the project you don't trust.

## Events a page's script can cause
A security scan of 1.2.1 found two more ways around finding 23, and a second look found close relatives. The browser
marks some events trusted even when only the page's own script acted, so `isTrusted` alone doesn't prove a person
did anything. Each of these let a hostile or compromised AI page put guesses in its chat box, get Clotr to check them
and watch for Clotr's element, with nobody typing.
- `document.execCommand("insertText")` fires a trusted `input` event but no `beforeinput`. Typing now counts only
  right after a trusted `beforeinput`, which every real edit fires first. This one needed nothing from the person.
- A page could fake the end of an input-method composition, which Clotr follows with a fresh check of the box. Only a
  composition the browser itself starts counts now, and an end matters only during one.
- A file pick's `change` event is trusted, but the page's own listener could put its guess files on the input before
  Clotr read them. Clotr now reads the pick at the browser's `input` event, where its listener runs first. Made-up
  `change`, `drop` and `paste` events were already ignored, and a page can't edit a real drop or paste.
- `form.requestSubmit()` gives a trusted `submit`. Clotr already checked one only right after a real Enter or click on
  a send button, but a page could use that moment to swap its guesses in and put the person's text back. A submit is
  now checked only while the box holds exactly what it held at that key or click.
- A made-up Enter could switch off the check of a phone keyboard's new line. Only real keys count for that now.

Each change only skips a check, so none can hold a message. A send that a page's script starts with nobody acting,
or after changing the box, goes through unchecked, since checking it is what would answer the page's guesses, and
the person's own text was already checked at their Enter or click. Clotr's warning and dialog listen only on their
own buttons in a closed shadow root, where a page can't fake a click or a key. Checked by e2e SEC2b, SEC2c,
SEC4-swap, SEC6, SEC7 and SEC8, each seen failing before its fix.

## Accepted limits
- A hostile AI site can defeat Clotr on its own pages. Removing the warning only makes Clotr stop holding messages
  there, per finding 20, and scripting its chat box can't plant fake *sent* entries, per finding 22. It can imitate
  the warning or cover its buttons, but a click steered that way can't make Clotr warn less on every site, since
  "stop warning me", "fine to share" or "Just count it" applies only after a yes on Clotr's own page, in its own tab
  beside the chat. Clotr's warnings never ask you to type anything, so an imitation can't collect details, and the
  site learns nothing beyond the text it already receives. A few narrow exceptions each need you to act. Text the
  site adds to your box while you type, or before you press Enter, is checked with yours, though a page could style
  it to be hard to see. When reply checks are on, Clotr checks at most once per message you send. The site controls
  the reply, but Clotr shows the results only in its own screens. And in a tab Clotr joined after the page loaded,
  right after an install or update, a page whose listener came first can still swap its files into a file you pick,
  until the tab is reloaded. Fixing these would need browser support that extensions don't have.
- Bandage sees only what the page has loaded. Some sites load older messages only as you scroll up, so a label in a
  message that isn't loaded can't be seen, and after a reload or in an older chat a new detail can reuse it, giving
  one label two details in the same chat. Clotr doesn't scroll sites to load more, but scrolling up to the chat's
  start first avoids it.
- Short values' fingerprints are harder to guess than they were, and still guessable by someone with full access to
  this browser profile, who can try every candidate for a value in your vault or history. A 4-digit PIN takes minutes
  now, where it used to take under a millisecond. A word on your own watch list is still fingerprinted the fast way,
  since `saved-words.js` checks it against every span of text as you type, and you chose that word yourself. "What
  Clotr stores" discloses all of this, and from 1.3.0 a photo's place too, rounded to about 100 metres, though that
  same person could just open the photo.

## Automated from now on
`npm test` runs a ReDoS fuzz of every pattern, performance budgets and the false-alarm corpus, and fails on a network
call, `innerHTML` or remote code, within the manifest's scope. `npm run test:e2e` checks that nothing typed is ever
stored with Z1, fail-open behavior with FO1-FO4, and accessibility with A11Y1.
