# Changelog

## 0.1.6 (2026-12-27)

- Rust files set off far fewer false password warnings, since a type like `token: Option<Token>` stays quiet. So do a
  name like `const password = userInput;` and a path like `DB_PASSWORD=/run/secrets/db_password`.
- Years, prices, ISBNs, Git logins, dev links and everyday phrases like "500 GB drive" stay quiet too.
- A password after its type in Rust, like `const PASSWORD: &str = "Mapleriver7"`, is found.
- When a check of your clipboard runs out of time, Hide it checks the whole text again, so a password the first check
  missed isn't left in the cleaned text.
- Set up or remove Guard lists Antigravity.

Known issues: some code about a password still warns, like `const token = parts[1];`, as in 0.1.5.

A few real details are missed where 0.1.5 warned, because they look the same as something harmless. They're listed in
`apps/engine/docs/1.6.7-details.md` in the repo.

## 0.1.5 (2026-12-21)

- Typing stays responsive while Clotr checks an open file.
- A file that only mentions a service-account key keeps its other findings.
- Engine 1.6.6 finds PuTTY and SSH2 private keys and covers them whole, and a Stripe test secret key with nothing
  around it, like `sk_test_…`.
- PagerDuty routing keys, Azure Search keys and Cosmos DB and Azure primary keys are found under their own names,
  like `PAGERDUTY_ROUTING_KEY=`, `searchKey:` or `{"primaryKey": "…"}`.
- More passwords and keys under a camelCase setting are found, like `clientSecret: "qRmVxKsJpWfTnYh"` or
  `dbPassword: velvet-canyon-otter-drum`. A name, a reference, a version or a path there stays quiet, and so does a
  Java class name, where 0.1.4 warned on `jwtSecret: "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder"`.
- A password told in a sentence that ends in `!`, like `my password is Summer2024!`, is covered with its `!`. A check
  run again on the covered text no longer warns on the label Hide it put there.
- A password told in a forgotten-password story is found when a time, a place or a person comes before "it was", like
  `I forgot my password at work, it was orchid205`.
- A key wrapped over two or three lines is covered whole when the line above it ends in another key or an ID.
- An email setting on the line under a bare "Password:" label, like `Email=sam@example.com`, is read as an email
  and no longer warns as the password.
- A short password after `secret:`, like `apiKey: secret:Tiger`, and a licence serial like
  `licenseKey: SYZ0033-OX8-TNF23` are found again.

Known issues: a password with spaces in it under a camelCase setting, like `dbPassword = "amber falcon river"`, isn't
found, as in 0.1.4. A file with many camelCase settings takes up to about 2 times as long to check as it did on 0.1.4.

## 0.1.4 (2026-12-10)

- Engine 1.6.5 finds a password named in a plain sentence, like `Is Harbor159 a good password for my bank?` or "I
  forgot my password, it was Maple268". A product or game name asked about the same way, like
  `Is Windows11 a good password?`, stays quiet.
- More passwords and keys under a camelCase setting are found, in a sentence, in inline code, on a `.env` line and in
  XML, like `<DbPassword>Maple268</DbPassword>`. A value that only points at a secret stays quiet, like
  `apiKey: user_id` or `authToken: /run/secrets/db_password`, where 0.1.3 warned.
- A password under a dashed ref name is found, like `db-password-ref: Hollow!Crane44`, and a vault path under a ref
  name, like `password_ref: prod/db/main`, stays quiet. In inline code a password under a dotted name is found too,
  like `` `db.password.value='myMonkey'` ``.
- The code in a sign-in, verify or reset link is found, like
  `https://app.wibblecorp.io/auth/reset/Q8zR2LmX9vTn4KpWc7Yb`. A password in a link is covered whole when the link's
  scheme name is long or the password is five or six words.
- A password set through AWS Secrets Manager is found in more ways it's written, like `<SecretString>` in XML, Go's
  `aws.String(…)`, the CLI's `--secret-string` and the output of `get-secret-value`.
- A login code in backticks or a `<code>` tag before its name is found, like `` `482913` is my verification code ``,
  and so is one 6-digit backup code after its label. "The backup codes page shows error code 404" stays quiet, where
  0.1.3 warned.
- With personal details on, more UK and Australian phone numbers are found after words like "ring me on" or "my
  number is", like `0355506627` run together or a number said aloud with "nought" for a zero.

Known issues: a few short values 0.1.3 warns on under a camelCase setting are quiet now, like `apiKey: ~/sunshine` or
`licenseKey: SYZ0033-OX8-TNF23`. An algorithm's or a product's name under one on a config line can warn as a
password, like `passwordEncoder: Argon2` or `authToken=SENTRY-Staging-Token`. As in 0.1.3, a link with `token=` in
it, like an unsubscribe link, warns as a password, and a plain number after a login code and "and" gets a warning of
its own.

## 0.1.3 (2026-11-28)

Known issues: a path under a camelCase setting, like `authToken: /run/secrets/db_password`, gets a password warning,
as 0.1.2 does under `auth_token:`. A plain number after a login code and "and", like `the login code is 482913 and
551234.`, gets a warning of its own.

- Engine 1.6.4 finds passwords under camelCase names like `dbPassword:` in YAML, JSON and XML, tokens in 19 more
  formats, secret webhook links, and a password in a link like `ssh://deploy:wibble99@files.wibblecorp.io`.
- Fewer false alarms on stand-in keys and passwords, a key block of only `...`, a key file's path like
  `apiKey: ./certs/server.pem`, a setting in backticks like `secret: true` and an order number shaped like a card.
- Check my clipboard and Check selection show less of a found value. A password or private key shows only dots, and a
  made-up AWS key that 0.1.2 showed as `AKIA…3N` shows as `AK…3N`.
- When one of those checks runs out of time, Copy a cleaned version checks the rest of the text first, and copies
  nothing if it can't finish. 0.1.2 copied the unchecked part as it was.
- A file of thousands of blank lines is checked in under half a second. 0.1.2 took 22 to 91 seconds and stopped partway.
- The icon's corner mark is the same steel disc as the VS Code extension's. The source is now readable files grouped by
  what they do, and nothing about how the plugin works for you changes.

## 0.1.2 (2026-11-08)

- The plugin marks a file or clipboard check that stops early as incomplete, so unchecked text no longer counts as clean.
- Medical record, Medicare, driver's license and insurance member numbers, your own IP address and gamer tags now wait
  for the personal details setting, like other personal details. 0.1.1 warned on them with that setting off. Card,
  card security code, gift card and bank numbers still warn by default.
- Each copy of a repeated credential gets its own warning and quick fix. A copy inside a longer word or number, like a
  PIN inside an order number, doesn't get one.
- The status bar counts only files open in an editor. Ignore checks read parent `.gitignore` files, repository excludes and the global ignore file.
- Guard setup works on the project in the current IDE window and explains which assistants changed when setup fails.
- The skip-pattern list scrolls, Spanish messages match English, and the 1.6.1 engine finds more national IDs, access tokens and wrapped credentials.

## 0.1.1 (2026-10-27)

- Git ignore checks use bounded matching. Add to `.gitignore` escapes paths and refuses links or non-regular files.
- Plugin builds and the IDE sandbox stay under the project's `build/` directory.
- Clotr now catches access tokens from Open VSX, RubyGems and JetBrains Marketplace.
- Changing Clotr's settings rechecks files that are already open, so their warnings and the status bar count follow
  the new settings right away.
