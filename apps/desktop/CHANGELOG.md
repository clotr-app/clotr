# Changelog

What changed in each version of Clotr for Windows.

## 1.6.6 (2026-12-21)

Known issues: a very big config of camelCase settings, like 4,000 lines of `dbPassword` and `apiKey`, takes about 1.3 times as long to check as in 1.6.5, around 190 ms against 140 ms. A password with spaces under a camelCase setting, like `dbPassword = "amber falcon river"`, isn't found, and 1.6.5 missed it too. A link with `token=` in it, like a newsletter's unsubscribe link, brings up a warning as a password, as it did in 1.6.5. So can a name under a camelCase setting, like `passwordEncoder: Argon2` or `authToken=SENTRY-Staging-Token`, as in 1.6.5. New in 1.6.6, a YAML alias under one, like `dbPassword: *defaults`, warns too, and 1.6.5 is quiet on it.

- Protection has a Coding editors card. One switch sets up Clotr Guard and the Clotr MCP server in the coding editors it finds, and the same switch takes them out. It needs Node.js 20 and Clotr Guard 0.1.6.
- A file that can't be read within 20 seconds is marked not read, and the scan carries on.
- PuTTY and SSH2 private keys are found and covered whole, and so is a Stripe test key with nothing around it, like `sk_test_` and 24 letters and digits.
- PagerDuty routing keys, Azure Search keys and Cosmos DB and Azure primary keys are found under their own names, like `PAGERDUTY_ROUTING_KEY=` or `searchKey:`.
- More passwords and keys under a camelCase setting are found, like `clientSecret: "qRmVxKsJpWfTnYh"` or `dbPassword: velvet-canyon-otter-drum`. A name, a reference, a version, a digest or a path there stays quiet, and so does a Java class name.
- A password said in a sentence that ends in `!`, like `my password is Summer2024!`, is covered with its `!`.
- A password told in a forgotten-password story is found when a time or a place comes before "it was", like `I forgot my password at work, it was orchid205`.
- A key wrapped over two or three lines is covered whole when the line above it ends in another key or an ID.
- Saved words glued straight onto each other are all found and covered, like a saved name right before a saved ID in a link.
- An email setting under a bare `Password:` label, like `Email=sam@example.com`, is found as an email, not as the password.
- A short password after `secret:`, like `apiKey: secret:Tiger`, and a licence key like `SYZ0033-OX8-TNF23` are found again, as in 1.6.4.

## 1.6.5 (2026-12-07)

Known issues: a link with `token=` in it, like a newsletter's unsubscribe link, brings up a warning as a password, as it did in 1.6.4. A name under a camelCase setting can bring one up too, like `passwordEncoder: Argon2` or `authToken=SENTRY-Staging-Token`. A few short values 1.6.4 found are quiet now, like `apiKey: secret:Tiger`, `authToken: C:\abcd.efgh.ijkl` or a licence key in groups of different lengths, like `SYZ0033-OX8-TNF23`. 1.6.4's known issues about a number said with `nought` on its own and a plain number after a login code still hold.

- A Full scan leaves out more folders that only a program fills, like Go's module cache, Scoop's apps and downloads, .NET tools, Nx's cache, Trae's history, CurseForge's Minecraft installs, AMD's driver installer in `C:\AMD` and Qt kits, so they bring up fewer false alarms. A Minecraft, AMD or Scoop folder you made yourself gets checked. Thanks to gilnett for finding and fixing it.
- A password named in a plain sentence is found, like `Is Harbor159 a good password for my bank?` or "I forgot my password, it was Maple268". A game or product name asked about the same way, like `Windows11`, stays quiet.
- A password is found in more of the places a config file keeps it, like under `db-password-ref:`, under a camelCase name like `dbPassword=` in a sentence or on a `.env` line, in XML like `<DbPassword>`, and in inline code like `` `db.password.value='myMonkey'` ``.
- Fewer false alarms on a name that only points at a secret, like a vault path under `password_ref:`, `apiKey: user_id` or `"apiSecret": "auth.accessToken"`. A path under `authToken:` is quiet now too, a 1.6.4 known issue.
- More UK and Australian phone numbers are found after words like "ring me on", "call me on" or "my number is", like one run together, a UK 0800 number or one said aloud with "nought" for a zero.
- A password in a link is covered whole when the link's type has a long name or the password is a few words with spaces. The token in a reset, verify or sign-in link is found too, like the end of `https://app.wibblecorp.io/auth/reset/…`.
- Backup and recovery codes are found in more places, like one code after its label, a list after a comma or a laptop's recovery key. A sentence about the backup codes page that names an error, like "the backup codes page shows error code 404", stays quiet.
- A password set through AWS Secrets Manager is found in more ways it's written, like the escaped output of `aws secretsmanager get-secret-value`, a 1.6.4 known issue, and the CLI's `--secret-string`.
- A login code in backticks or quotes before its name is found, like `` `482913` is my verification code ``.

## 1.6.4 (2026-11-28)

Known issues: a phone number said with `nought` or `naught` as its first or last zero, like `naught seven nine two two six six seven eight four`, can get no warning, where 1.6.1 warned on part of it. A plain number right after a login code and "and" or "or", like `the login code is 482913 and 551234.`, gets hidden too when you pick Clot this leak. A path under a camelCase setting, like `authToken: /run/secrets/db_password`, brings up a warning, the way `auth_token:` already did in 1.6.1.

- Opening Clotr for Windows no longer lets its window reach Microsoft's sign-in servers. A newer Windows web view turned that lookup back on by itself.
- A password in any link with a login, like `smb://sam:hunter2!@nas.wibblecorp.io/share`, is found, and Clot this leak covers the whole link. A stand-in like `password` or `secret` there stays quiet.
- More keys and IDs are found, like tokens in 19 more formats with no label in front, webhook links for Teams, Google Chat, IFTTT and Zapier, a password under `dbPassword:` or `SecretString:` in a config file, and ID and tax numbers from 19 more European countries.
- Fewer false alarms on order numbers, dates and prices in other languages, on image names like `icon@2x.png` and on a key file's path like `./certs/server.pem`.
- The warning's preview shows less of what it found. A password or PIN shows only dots, and anything else at most a quarter of itself, like `AK…3N`.
- Check my files reads text saved as UTF-16 and sign-in files like .pgpass. If you ran a Full scan before this update, the next scan reads everything again, so files the old one counted clean get checked.
- When the warning or Check my files couldn't check everything, it says so. The finish, Results and Save a summary say how many files weren't read and why, and a stopped scan says it was stopped.
- Check my files no longer waits forever on one file. A file that takes more than 20 seconds shows as not read and the scan goes on, and a big zip reads much faster.
- Light is back as a look in Settings, beside Plum and Ember.
- The app's source is now readable files grouped by what they do. Nothing about how Clotr for Windows works for you changes.

## 1.6.1 (2026-11-08)

- More national ID numbers and access tokens are caught, even without a label. Wrapped keys, keys in links, Bearer tokens and recovery phrases in everyday text are easier to spot, with fewer false alarms on dates and version numbers.
- The one-hour pause now ends on time after a restart, and a warning stays ready when you return to an app.
- The main window fits the available screen area better. Clotr for Windows now matches the site, with Plum and Ember in the Recursive font. If you picked Light, you're on Plum now.
- Moving a file somewhere private no longer fails or garbles its name on some file paths.
- Checks finish faster, even with these added rules.

## 1.6.0 (2026-10-27)

- Clot this leak covers the whole secret in more cases, like a private key missing its last line or a password with
  punctuation in it.
- More developer keys and tokens are caught, like Groq, OpenRouter and Supabase keys, and so are European phone
  numbers written without the country code.
- Answers to "Was this right?" are saved again, and exporting or clearing them works too.
- The browser connection is registered only after you turn it on.
- A Full scan keeps going past a folder named in another alphabet.
- A warning can be closed without changing the copy, and Home lists only the AI apps installed on your PC.
- Long credentials wrapped across indented lines in YAML files are found.
- Long runs of everyday words no longer slow the recovery-phrase checks. Large messages are scanned in smaller
  pieces, and Clotr marks the result if it has to stop before the end.
