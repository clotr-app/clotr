# Clotr engine

## 1.6.8 (2027-01-02)

Known issue: some sentences and code about a password still warn, like "the password was rejected" or
`const token = parts[1];`. 1.6.7 does the same.

Known issue: a number near a code's name still warns when it isn't the code, like `OTP_EXPIRY=4821` or `pin: PB13`.
1.6.7 does the same.

- Clotr finds more cards that have an expiry date or a security code right after them, as in
  "4111 1111 1111 1111 12/28". A card written without spaces, or with only a security code after it, needs a word like
  "card" or "Visa" right before it, since an invoice number and a date look the same. Without such a word, a text about
  an order or an invoice stays quiet. Some cards next to other numbers can still be missed.
- Copy a cleaned version hides more copies of a detail. The code in "CVV2123" goes even when the same three digits
  stand somewhere else. So do a phone in its own WhatsApp or call link, an accented street inside a map link, a CSV
  password with a quote in it, and many passwords with letters and numbers that you repeat without the exclamation
  mark. Cover it does the same in plain text boxes. Some links and some copies in rich-text editors can still be
  missed, so read the cleaned text before you share it. The browser extension gets these changes to its buttons in its
  own later release.

## 1.6.7 (2026-12-27)

Known issue: some sentences and code about a password still warn, like "the password was rejected" or
`const token = parts[1];`. 1.6.6 does the same.

Known issue: a number near a code's name still warns when it isn't the code, like `OTP_EXPIRY=4821` or `pin: PB13`.
1.6.6 does the same.

- Rust code sets off far fewer false password warnings, since a type like `token: Option<Token>` stays quiet. So do a
  name like `const password = userInput;`, a path like `DB_PASSWORD=/run/secrets/db_password` and "the password is
  valid".
- A password after its type in Rust, like `const PASSWORD: &str = "Mapleriver7"`, is found.
- A dev link with a port and an `@` later on, like `http://localhost:5173/@vite/client`, isn't called a login anymore,
  and `.env.local` or `chrome.storage.local` isn't called an internal host.
- Years, prices and help lines aren't read as ID or account numbers, like `Medicare 2026` or
  `Savings account: 45,000.00`. A code like `RFC8259` isn't either.
- Sums, opening hours, Windows error codes and ISBNs aren't reported as phones, and a 13-digit product barcode isn't
  reported as a card.
- Git logins like `git@github.com`, a link's user name and Kotlin labels like `this@MainActivity.finish` aren't flagged
  as emails. A birth date isn't flagged either when its year, in digits, is more than 120 years ago.
- Everyday phrases aren't read as street addresses, like "one easy way to learn", "500 GB drive" or "4 wheel drive".
- A Spanish account number with a word like "pendiente" right after it is found, and so is a whole foreign phone right
  after an ID that starts with `00`.
- Quieting all that means a few real details are missed where 1.6.6 warned, like a password with no quotes in a line of
  code, `const password = velvetKayak;`. The details page lists them.

Every change in detail is in `apps/engine/docs/1.6.7-details.md` in the repo.

## 1.6.6 (2026-12-19)

Known issue: a very large config of camelCase settings, like 4,000 lines (120 KB) of `dbPassword` and `apiKey`
lines, takes about 1.3 times as long as on 1.6.5, around 190 ms against 140 ms.

Known issue: a password with spaces in it under a camelCase setting, like `dbPassword = "amber falcon river"`, isn't
found. 1.6.5 misses it too.

- PuTTY and SSH2 private keys are found and covered whole. So is a Stripe test secret key with no label around it,
  like `sk_test_…`.
- PagerDuty routing keys, Azure Search keys and Cosmos DB and Azure primary keys are found under their own names,
  like `PAGERDUTY_ROUTING_KEY=`, `searchKey:` or `{"primaryKey": "…"}`. 1.6.5 missed most of them.
- More passwords and keys under a camelCase or PascalCase setting are found, like `clientSecret: "qRmVxKsJpWfTnYh"`,
  `dbPassword: velvet-canyon-otter-drum` or a short random value in quotes under `apiSecret`. In a Kubernetes Secret, 445 of 450 saved
  base64 passwords of a word and a number are found, up from 312. A name, a reference, a version, a digest,
  or a path there stays quiet, and so does a Java class name, where 1.6.5 flagged
  `jwtSecret: "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder"`.
- A password told in a sentence that ends in `!`, like `my password is Summer2024!`, is covered with its `!`. A check
  run again on the covered text no longer warns on the label Hide it put there.
- A password told in a forgotten-password story is found when a time, a place or a person comes before "it was", like
  `I forgot my password at work, it was orchid205`. A label for a thing there, like `Bed47` after "at the hospital",
  stays quiet.
- A key wrapped over two or three lines is joined and covered whole when the line above it ends in another key or an
  ID.
- Saved words glued straight onto each other are all found and covered, like a saved name right before a saved ID in
  a link (`Zorblat%20QuenwickAB-1234`). So is a saved word in a link that was encoded twice, like
  `Zorblat%2520Quenwick`.
- An email setting on the line under a bare "Password:" label, like `Email=sam@example.com`, is found as an email
  instead of the password. A setting there that only looks like an email, like `Wifi=Pa$$w0rd!@Home.Net`, is still
  found as the password and hidden whole.
- A short password after `secret:`, like `apiKey: secret:Tiger`, and a licence serial like
  `licenseKey: SYZ0033-OX8-TNF23` are found again.

Every change in detail is in `apps/engine/docs/1.6.6-details.md` in the repo.

## 1.6.5 (2026-12-05)

Known issue: a link with `token=` in it, like a newsletter's unsubscribe link or a shop search with an empty
`token=`, warns as a password. 1.6.4 does this too.

Known issue: a name under a camelCase setting on a config line can warn as a password. An algorithm's or a format's
name does, like `passwordEncoder: Argon2` or `dbPassword: Base64`, as `password_encoder: Argon2` does on 1.6.4. So
does a capital product name, like `authToken=SENTRY-Staging-Token`, where 1.6.4 is quiet.

Known issue: a few values 1.6.4 finds are quiet now. A short password under `apiKey:` written like a home folder, a
path or a reference reads as a pointer, like `~/sunshine`, `/river/rocket` or `secret:Tiger`, and so does one in
dotted chunks after a drive letter, like `authToken: C:\abcd.efgh.ijkl`. A licence key in groups of capitals then
digits with different lengths, like `licenseKey: SYZ0033-OX8-TNF23`, isn't found either.

- A password named in a plain sentence is found, like `Is Harbor159 a good password for my bank?` or "I forgot my
  password, it was Maple268". A product or game name asked about the same way, like `Is Windows11 a good password?`,
  stays quiet.
- More passwords and keys under a camelCase setting are found, inside a sentence, in inline code, on a `.env` line
  and in an XML element, like Set `dbPassword: Maple268` in the config or `<DbPassword>Maple268</DbPassword>`. A value
  there that only points at a secret stays quiet, like `apiKey: user_id`, `authToken: /run/secrets/db_password` or
  `"apiSecret": "auth.accessToken"`, where 1.6.4 flagged it. A password that's two words around a number, like
  `dbPassword=Copper7Falcon`, can still be quiet.
- A password under a dashed ref name is found, like `db-password-ref: Hollow!Crane44`. A vault path under a ref name,
  like `password_ref: prod/db/main`, stays quiet, where 1.6.4 flagged it.
- More UK and Australian phone numbers are found after words like "ring me on", "call me on" or "my number is".
  Those include one run together, like `0355506627`, a UK 0800 number, and one said aloud, like an Australian
  landline or a number with "nought" for a zero.
- A password in a link is covered whole when the link's scheme name is long or the password is five or six words.
  1.6.4 left part of it showing. The token in a verify or sign-in link is found too, under `?code=` or at the end of
  the path, like `/auth/reset/<token>`.
- In inline code, a password under a dotted name is found, like `` `db.password.value='myMonkey'` `` or
  `` `api.token.value: summer2024` ``. A variable's name there, like `PG_PASS_1`, stays quiet.
- Backup codes are found in more places, like one 6-digit code after its label or codes one a row in a table. A
  sentence about the backup codes page that names an error, like "the backup codes page shows error code 404", stays
  quiet, where 1.6.4 warned.
- A password set through AWS Secrets Manager is found in more ways it's written, like `<SecretString>` in XML, Go's
  `aws.String(…)`, Java's `.secretString(…)`, the CLI's `--secret-string` and `get-secret-value`'s escaped JSON.
- A login code in backticks or a `<code>` tag before its name is found, and in quotes in Spanish, like
  `` `482913` is my verification code ``. So is a second code in its own HTML tag right after the first.

Every change in detail is in `apps/engine/docs/1.6.5-details.md` in the repo.

## 1.6.4 (2026-11-27)

Known issue: a plain number right after a login code and "and", ", and" or "or", like
`the login code is 482913 and 551234.`, is read as a second code, so Hide it covers it too. 1.6.3 does this too.

- A password in any link with a login, like `smb://sam:hunter2!@nas.wibblecorp.io/share` or an `ssh://` link, is
  found as a connection string, and Hide it covers all of it, even with a space in the password or a stand-in link
  right before it. 1.6.3 read many of these as an email or missed them, and could leave part of the password showing.
- A stand-in password in a link, like `password` or `secret`, stays quiet, where 1.6.3 read it as an email.
- A note under a password's ref name, like `password_ref: prod database password`, stays quiet. A passphrase there,
  like `db_password_ref: correct horse battery staple`, is still found.
- A typed password that only sounds made up, like `password: example123!`, is found, and so is one under its own
  `.value`, like `db.password.value=maple_2093`.
- A key after `sessionKey:` or `authKey:` is found, and so is a crypto private key after `clave privada` and a JWK
  with a brace in a quoted value.
- A key file's path, like `apiKey: ./certs/server.pem`, stays quiet. So do the `Thanks!` in
  `I forgot what my password is. Thanks!` and a dated sentence like `backup codes are not working since 2024`.
- A phone number spelled with `nought`, `naught` or `ninty`, or with a spaced hyphen between number words, like
  `fifty - three`, is found whole.
- Hide it covers a copy of a value behind a second layer of URL encoding, like `%2530%2537`.
- `Clotr.numberRuns()` renamed some fields. `afterEnd` is now `afterPeriod`, `atEdge` is now `edgeOk`, and the kinds
  `weak` and `letter` are now `soundAlike` and `lookAlike`.

Every change in detail is in `apps/engine/docs/1.6.4-details.md` in the repo.

## 1.6.3 (2026-11-22)

Known issue: a plain number right after a login code and "and", ", and" or "or", like
`the login code is 482913 and 551234.`, is read as a second code, so Hide it covers it too.

- A Secrets Manager password is found in more of the ways it's written, like `SecretString=…` in a log line,
  `SecretString: …` in YAML or `"SecretString":"…"` in JSON. A file or a reference there stays quiet, like
  `SecretString: !Ref DbPass`. Without quotes, a password with no digit, or one with no space after the colon, is
  still missed.
- A message with two login codes, like `482913 is my verification code: 551234`, has both found and hidden. A second
  code inside an element, or one with its own name after it, is still missed.
- A setting in backticks in a sentence, like `secret: true` or `token: auto`, stays quiet. So does a one-word password
  in backticks, like `password: sunshine`, which 1.6.2 found.
- A password one level under its name in YAML is found, like a CloudFormation parameter's `Default:` or a `value:`
  under `password:`.
- A password inside an XML or HTML element is hidden without its closing tag, and a Secrets Manager ARN stays quiet.
- Under a camelCase password setting, a version range, a home path or a link to a vault stays quiet, like
  `adminPassword: ^2.3.1`. A path under `authToken:` is still flagged.

Every change in detail is in `apps/engine/docs/1.6.3-details.md` in the repo.

## 1.6.2 (2026-11-18)

Known issue: under a camelCase setting like `authToken:`, `jwtSecret:` or `dbPassword:`, a path, a URL or a timestamp
can be flagged, like `authToken: /run/secrets/db_password`. 1.6.1 flags the same value under `auth_token:`.

- A password with a digit and a symbol, or a key, under a camelCase name in YAML, JSON or XML is found, like
  `dbPassword: …`, and so is one under a name that ends in Value, Ref or Arn.
- A login code in quotes before its name, like `'482913' is my verification code`, is found.
- API tokens in 19 more formats are found with no label in front, and so are secret webhook links for Teams, Google
  Chat, IFTTT and Zapier.
- ID and tax numbers from 19 more European countries are found after their label or under a column named for them.
- A word saved in My details is found in more of the ways people type it.
- The masked preview shows less: only dots for a password, PIN or private key, and at most a quarter of anything else,
  like `AK…3N`. `mask()` takes the finding's kind as a second argument for this.
- Fewer wrong warnings on everyday numbers, image names like `icon@2x.png`, made-up stand-in keys, a key block that's
  only `…`, and `users.noreply.github.com` addresses.
- Long pastes of metric lines, blank lines or saved words take a moment again, not seconds.
- `detect()` returns an empty list for anything that isn't text, and `mask()` throws a `TypeError` for anything but a
  string.

Every change in detail is in `apps/engine/docs/1.6.2-details.md` in the repo.

## 1.6.1 (2026-11-06)

- Detection matches Clotr 1.6.1; its detection changes are in the extension's release notes.
- `ClotrHost.check` no longer makes strong history fingerprints, which made a 1,000-character check about 15 times
  slower. `ClotrHost.eventsFor` makes them when the person answers, for at most eight findings per check, with the
  same values and scheme. Its new optional fourth argument, the checked text, lets an engine started again since the
  check find the details again. Findings no longer carry `historyFp`.
- `detect()` keeps its last answer, so the same text isn't scanned twice. `redact()` given the same text takes the
  findings from that scan, and hides what the results array holds when it's called, so a finding taken out of the
  array stays visible.
- `ClotrHost.redact()` hides from `check()`'s own list for the same text, and cleans a share link instead of blanking
  it.
- A 1,000-character check takes about four fifths of the time it took in 1.6.0, even with the new rules.
- The sound-alike memo keeps only 4-to-7-letter words, so long runs of Chinese or Japanese text with no spaces no
  longer make it grow.
- The bundle loads on Node 14 again (VS Code 1.57's extension host).

## 1.6.0 (2026-10-27)

- Detection matches Clotr 1.6.0; its detection changes are in the extension's release notes.
- Long blank runs after password or login labels no longer hold up detection.
- `ClotrHost.check` makes strong history fingerprints for at most eight findings per check.
