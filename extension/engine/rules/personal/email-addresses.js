// findEmails(): email addresses, spelled-out ones too ("bob at gmail dot com").
(() => {
  "use strict";

  const { looksRandom, looksRandomHex } = globalThis.ClotrInternal;

  // ---------- Emails, including spelled-out forms ----------

  // Each part is bounded by its real limit: 64 for the local part, 253 for the domain, 63 for a label.
  // Unbounded, "a-a-a-…" would backtrack quadratically.
  const EMAIL_RE = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}\b/g;
  const TLDS = "com|net|org|edu|gov|mil|us|uk|ca|au|de|fr|io|co|me|info|biz|app|dev|ai|es|mx|ar|cl|pe";
  // With "at" instead of "@", only a personal provider makes it an email: "bob at gmail dot com" is one,
  // "I work at google dot com" isn't. Common misspellings ("gmial", "yahooo") are on the list.
  const PROVIDERS = [
    "gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|protonmail|proton|pm",
    "comcast|att|verizon|sbcglobal|bellsouth|charter|cox|earthlink|gmx|zoho|yandex|mail",
    // misspellings
    "gmial|gmal|gamil|gmaill|gnail|yaho|yahooo|yahho|hotmial|hotmal|hotmai|homail|outlok|outloook|iclod|icoud",
  ].join("|");
  // "jane dot doe", "jane(dot)doe", Spanish "juan punto perez".
  const LOCAL_CHARS = String.raw`[A-Za-z0-9._%+-]{1,64}`;
  const SPELLED_DOT = String.raw`(?:\s+(?:dot|punto)\s+|\s*[(\[{<]\s*(?:dot|punto)\s*[)\]}>]\s*)`;
  const EMAIL_LOCAL_PART = String.raw`${LOCAL_CHARS}(?:${SPELLED_DOT}${LOCAL_CHARS}){0,4}`;
  const DOMAIN_LABEL = String.raw`[A-Za-z0-9-]{1,63}`;
  const EMAIL_DOT = String.raw`(?:\s*[(\[{<]\s*(?:dot|punto)\s*[)\]}>]\s*|\s+(?:dot|punto)\s+|\s*\.\s*)`;
  // "(at)", "[at]", "{at}", "<at>", or an "@" with spaces around it: always someone hiding an address.
  const EMAIL_AT = String.raw`(?:\s*[(\[{<]\s*at\s*[)\]}>]\s*|\s+@\s*|\s*@\s+)`;
  // The rest of the domain after its first label, up to ".com" or another ending.
  const REST_OF_DOMAIN = String.raw`(?:${EMAIL_DOT}${DOMAIN_LABEL}){0,4}?${EMAIL_DOT}(?:${TLDS})\b`;
  const EMAIL_BRACKETED = new RegExp(
    String.raw`\b${EMAIL_LOCAL_PART}${EMAIL_AT}${DOMAIN_LABEL}${REST_OF_DOMAIN}`,
    "gi",
  );
  const EMAIL_WORDED = new RegExp(
    String.raw`\b${EMAIL_LOCAL_PART}\s+(?:at|arroba)\s+(?:${PROVIDERS})${REST_OF_DOMAIN}`,
    "gi",
  );
  // "my email is janedoe at yahoo": a big provider with no ".com", only right after an email word.
  const BIG_PROVIDERS = "gmail|googlemail|yahoo|ymail|hotmail|outlook|aol|icloud|protonmail|comcast|gmx|zoho|yandex";
  // Not "janedoe at yahoo dot com" or "janedoe at yahoo.com": those are read as full addresses.
  const NO_DOT_AFTER = String.raw`(?!\s*(?:[(\[{<]\s*)?(?:dot|punto)\b|\.[A-Za-z]|\s*@)`;
  const EMAIL_NO_TLD = new RegExp(
    String.raw`\b(?:e-?mail|correo)\b[^\n@]{0,20}?` +
      String.raw`\b([A-Za-z0-9][A-Za-z0-9._%+-]{0,63}\s+(?:at|arroba)\s+(?:${BIG_PROVIDERS}))\b${NO_DOT_AFTER}`,
    "gi",
  );
  // .invalid is reserved and never resolves. GitHub's and GitLab's no-reply addresses take no mail: a commit shows
  // them in place of a private address.
  const NO_MAIL_ADDRESS = /\.invalid$|@users\.noreply\.(?:github|gitlab)\.com$/i;

  const GIT_HOST = /@(?:github\.com|gitlab\.com|bitbucket\.org|ssh\.dev\.azure\.com|codeberg\.org|heroku\.com)$/i;

  // "git@github.com", "git@git.example.com:acme/app.git", "git@git.example.com: Permission denied" and
  // "ssh://git@git.example.com" are server logins. "git@acme-mail.com wrote:" is still an email.
  function gitLogin(text, match) {
    if (!/^(?:git|hg)@/i.test(match[0])) return false;
    if (GIT_HOST.test(match[0])) return true;
    const end = match.index + match[0].length;
    if (/^:(?:[\w.~-]+\/[\w.-]+| Permission denied\b)/i.test(text.slice(end, end + 200))) return true;
    return /ssh:\/\/$/i.test(text.slice(Math.max(0, match.index - 6), match.index));
  }

  // "https://<32 hex characters>@o123456.ingest.sentry.io/…": the key in a Sentry address is public.
  const SENTRY_KEY_LENGTH = 32;
  const SENTRY_ADDRESS = /^[0-9a-f]{32}@(?:[a-z0-9-]+\.)*sentry\.io$/i;

  function sentryKey(address) {
    return address.indexOf("@") === SENTRY_KEY_LENGTH && SENTRY_ADDRESS.test(address);
  }

  // Kotlin's "this@MainActivity.title" and "this@launch.cancel()": a capital inside the name, or a call right after it.
  // "super@example.org" is someone's address.
  const KOTLIN_LABELS = ["this@", "super@"];
  const KOTLIN_CLASS_NAME = /@\w*[a-z][A-Z]/;
  // Files and units like "getty@tty1.service", "react@npm-18.2.0.patch" and "vue@next.js". None of these endings is a
  // real mail domain's.
  const FILE_AND_UNIT_ENDINGS = new Set("service socket timer target patch tgz bundle css js".split(" "));

  function codeName(address, after) {
    const isLabelled = KOTLIN_LABELS.some((label) => address.startsWith(label));
    if (isLabelled && (after === "(" || KOTLIN_CLASS_NAME.test(address))) return true;
    return FILE_AND_UNIT_ENDINGS.has(address.slice(address.lastIndexOf(".") + 1).toLowerCase());
  }

  const PERSONAL_MAIL_HOST = new RegExp(String.raw`@(?:${PROVIDERS})(?:\.(?:${TLDS})){1,2}$`, "i");

  // looksRandom() needs 12 characters in a row with no dash, and a token like "R8mQ2xV7-T4zK9nB6cY5" has none. Its
  // runs of letters or digits are only 1 or 2 characters long. In a name like "jane-smith-1984" they're words.
  const LETTER_OR_DIGIT_RUN = /[A-Z]?[a-z]+|[A-Z]+|\d+/g;
  const SHORTEST_TOKEN = 12;
  const SHORTEST_NAME_RUN = 3;

  function shortRunToken(userName) {
    const runs = userName.match(LETTER_OR_DIGIT_RUN) || [];
    const length = runs.join("").length;
    return length >= SHORTEST_TOKEN && length / runs.length < SHORTEST_NAME_RUN;
  }

  // A token can stand in the user name's place, and this may be the only rule that sees it.
  function looksLikeToken(userName) {
    return looksRandom(userName) || looksRandomHex(userName) || shortRunToken(userName);
  }

  // "/acme/app.git" or ":8443/acme" after the host.
  const PORT_AND_PATH = /^(?::\d{1,5})?\/\w/;
  // An "@", or the "%40" a link writes for one.
  const AT_SIGN = /@|%40/;
  const LINE_LOOK_AHEAD = 300;

  // What's left of the line, or null when it's too long to check.
  function restOfLine(text, start) {
    const ahead = text.slice(start, start + LINE_LOOK_AHEAD);
    const lineEnd = ahead.indexOf("\n");
    if (lineEnd !== -1) return ahead.slice(0, lineEnd);
    return start + LINE_LOOK_AHEAD < text.length ? null : ahead;
  }

  // "https://acmeteam@bitbucket.org/…": the name right after "://" logs in to the link's server. It only counts when
  // a path follows the host and there's no other "@" on the line. An email used as the user name, as in
  // "smtp://sam@example.org:password@smtp.example.org", always has the link's own "@" further on.
  function linkUserName(text, match) {
    const beforeMatch = text.slice(Math.max(0, match.index - 9), match.index).toLowerCase();
    if (!beforeMatch.endsWith("://") || beforeMatch === "mailto://") return false;

    const rest = restOfLine(text, match.index + match[0].length);
    if (rest === null || !PORT_AND_PATH.test(rest)) return false;
    const userName = match[0].slice(0, match[0].indexOf("@"));
    if (AT_SIGN.test(userName) || AT_SIGN.test(rest)) return false;

    // "http://jane.doe@gmail.com/x" is an email typed where a link goes.
    return !PERSONAL_MAIL_HOST.test(match[0]) && !looksLikeToken(userName);
  }

  // "icon@2x.png" is an image file. Only the last "@" can start the pattern, so a digit check after it
  // skips the pattern for almost every real address.
  function sizeMarkImage(address) {
    const digit = address.charCodeAt(address.lastIndexOf("@") + 1) - 48;
    const isDigit = digit >= 0 && digit <= 9;
    if (!isDigit) return false;
    return /@\d+(?:\.\d+)?x\.(?:png|jpe?g|webp|gif|svg)$/i.test(address);
  }

  function plainEmails(text) {
    const emails = [];
    // "ssh://alex:sunshine9@server.example.com" holds a password and a host, not an email. The connection
    // rule reads every link login and keeps a stand-in like "password" quiet, so an address that ends a
    // link's password is left to it, unless the password is a blank like $DB_PASS.
    // That rule loads after this file, so it's looked up here, not at load.
    let passwordEnds = null;
    for (const match of text.matchAll(EMAIL_RE)) {
      const address = match[0];
      if (sizeMarkImage(address) || codeName(address, text[match.index + address.length]) || sentryKey(address)) {
        continue;
      }
      if (gitLogin(text, match) || linkUserName(text, match)) continue;
      if (passwordEnds === null) passwordEnds = globalThis.ClotrInternal.linkPasswordEnds(text);
      if (passwordEnds.has(match.index + address.indexOf("@"))) continue;
      emails.push(address);
    }
    return emails;
  }

  function findEmails(text) {
    const found = [
      ...plainEmails(text),
      ...(text.match(EMAIL_BRACKETED) || []),
      ...(text.match(EMAIL_WORDED) || []),
      ...[...text.matchAll(EMAIL_NO_TLD)].map((match) => match[1]),
    ];
    return found.filter((address) => !NO_MAIL_ADDRESS.test(address));
  }

  globalThis.ClotrInternal = { ...globalThis.ClotrInternal, findEmails };
})();
