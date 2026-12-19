// camelCase settings, like apiKeyRef or dbPassword: when the name means a secret and the value could be one.
(() => {
  "use strict";

  const {
    PASSPHRASE,
    realPassphrase,
    secretValue,
    LOOKUP_TOKEN_LABEL,
    CREDENTIAL_KEY_LABEL,
    namedValue,
    LOOKUP_KEY_LABEL,
    lookupKeyHoldsCredential,
    typedPasswordLabel,
    twinName,
    ABOUT_THE_SECRET,
    SECRET_WORD_WHOLE,
    LABELLED_SECRET,
    LABELLED_API_KEY,
    keyLike,
    hexKey,
    looksRandomLetters,
    readsAsWords,
    UNIT_NUMBER,
    decodeBase64,
  } = globalThis.ClotrInternal;

  // ── camelCase settings ──
  // Whether the password or key checks after namedSettings could take a camelCase setting's value, so a value they'd
  // turn down ("3600", "production") is dropped before its record is built.
  function camelValueCouldBeRead(text, name, kind, value, at) {
    if (/^sourceToken$/i.test(name) && /^[0-9a-f]{40}$/i.test(value)) return false;
    // A page or cursor token (nextToken) is a lookup, as its twin's label is.
    if (LOOKUP_TOKEN_LABEL.test(`${twinName(name)}:`)) return false;
    if (kind === "key" && !twinIsSecretLabel(name)) {
      if (!twinIsKeyLabel(name)) return false;
      const secret = secretValue(value, true, 12);
      return Boolean(secret) && (keyLike(secret) || hexKey(secret) || looksRandomLetters(secret));
    }
    if (kind === "key") return Boolean(secretValue(value, true, 12));
    const typed = typedPasswordLabel(name, value, kind);
    return Boolean(secretValue(value, true, 4, typed)) || PASSPHRASE.test(text.slice(at, at + 90));
  }
  // Whether LABELLED_SECRET reads a camelCase name's snake_case twin as its label, as it reads jwt_secret.
  const SECRET_LABEL_AT_START = new RegExp(String.raw`^(?:${LABELLED_SECRET.source})`, "i");
  const twinIsSecretLabel = (name) => SECRET_LABEL_AT_START.test(`${twinName(name)}: x`);
  // Whether LABELLED_API_KEY reads the twin as its label: stripe_key_ref has a word after its key, so it isn't read.
  const KEY_LABEL_AT_START = new RegExp(String.raw`^(?:${LABELLED_API_KEY.source})`, "i");
  const twinIsKeyLabel = (name) => KEY_LABEL_AT_START.test(`${twinName(name)}: x`);
  // A camelCase key name read as its snake_case twin's label is: a lookup key's name (storageKey) holds a
  // name unless the value has a cloud key's shape, and a key not named for a credential holds a name when the
  // value is made of words. A generated key of joined parts is never a name.
  function camelKeyNamesSomething(name, value) {
    if (generatedJoinedValue(value)) return false;
    const twin = twinName(name);
    if (camelValueNamesSomething(value, "key") && !looksRandomLetters(value)) return true;
    if (LOOKUP_KEY_LABEL.test(twin) && !lookupKeyHoldsCredential(twin, value)) return true;
    return !CREDENTIAL_KEY_LABEL.test(twin) && namedValue(value);
  }
  // Whether a camelCase setting's value names something rather than holding a secret. A config written in camelCase
  // names things in its values too: a Secret (pg-creds), a key inside one (admin-password), an env or vault reference
  // (env:TOKEN, vault:secret/data/db, ref+vault://secret/db#pass), an id (userId), a service (SecretsManager),
  // another setting (adminPassword) or a resource and its year (OrdersDb2024). Weak passwords of the same shapes
  // (MyPassword1, SuperSecret) go quiet here too. Under a key setting, digits in joined words and marks are still
  // read. Under a password setting, a digit in a plain word or a password mark can be part of the secret.
  // A capitalised word and a year (Orders2024).
  const WORD_AND_YEAR = /^[A-Z][a-z]{2,}(?:19|20)\d{2}$/;
  // Under a key's name (`kind` "key") a UUID, lowercase words joined by "-" or "_" with a number, or a mixed-case
  // dotted token is read as the key, since generated and weak keys have those shapes (winter-silver-79). A dotted
  // code path (process.settings.apiKeyV2) or a capitalised name (Users_v2_Index) is a name.
  // A random part mixes cases out of word order (wCLlE3Cf, HiJkLmNo); PascalCase words (AppConfig) are a name.
  function randomMixedCase(part) {
    return /[A-Z]/.test(part) && /[a-z]/.test(part) && !/^(?:[A-Z][a-z]{2,})+$/.test(part);
  }
  // ── Generated values with "-" or "_" ──
  // A token generator's alphabet has "-" and "_", so a random token can look like joined parts.
  // A name's part is read one run at a time (capitals, small letters, digits), each run once, so a long
  // run that doesn't fit is turned down in one pass instead of being split every way.
  const PART_RUNS = /[A-Z]+|[a-z]+|\d+/g;
  const VOWEL = /[aeiouy]/i;
  // Two-letter words that start a hump (MyApp, LinkedIn, DeLuca, McDonald).
  const SHORT_HUMPS = new Set("My In On Of Up To By At Is It Go Do De Le La Mc".split(" "));
  // Consonants a word ends on after a capital vowel (App, DevOps, Arm64, AspNet).
  const VOWEL_CAPITAL_ENDING = /^(?:pp|ps|rm|sp|ll|ss|st|nd|nt|rt|ct|ck|ng|nk|rk|mp|dd|ff|pt|lt|ld|sk|xt|ws|ds)$/;
  // A run of capitals read as a word (STAGING, OAUTH, STRIPE): two vowels or more, and no more than two
  // consonants in a row after the first vowel.
  const SHOUTED_WORD = /^(?=(?:.*[AEIOU]){2})[^AEIOU]{0,3}(?!.*[^AEIOU]{3})[A-Z]+$/;
  // Protocol names longer than four capitals.
  const LONG_ACRONYMS = new Set(["HTTPS", "LDAPS", "SMTPS", "IMAPS"]);

  // Whether one capital and the small letters after it read as a word (Staging, Index, My, App).
  function nameHump(capital, smalls) {
    if (smalls.length === 1) return SHORT_HUMPS.has(capital + smalls);
    if (VOWEL.test(smalls)) return true;
    return VOWEL.test(capital) && VOWEL_CAPITAL_ENDING.test(smalls);
  }
  // Whether a run of capitals on its own, before a digit or at the end, reads as a name's:
  // a short acronym (US, HMAC), one before digits (PBKDF2, SHA512), or a capital word (STAGING).
  function nameCapitals(capitals, beforeDigits) {
    if (capitals.length <= 4) return true;
    if (beforeDigits && capitals.length <= 6) return true;
    if (LONG_ACRONYMS.has(capitals)) return true;
    if (capitals.length > 12) return false;
    return SHOUTED_WORD.test(capitals);
  }
  // Whether a lone small letter reads as part of a name: an i or e before a capitalised word (iPhone, eBay),
  // or a j or s after a word and a single digit at the end (Log4j, Neo4j).
  function nameLetter(runs, index) {
    const run = runs[index];
    const next = runs[index + 1];
    if (index === 0 && /^[ie]$/.test(run) && next && /^[A-Z]$/.test(next)) {
      const smalls = runs[index + 2];
      return Boolean(smalls) && smalls.length >= 2 && VOWEL.test(smalls);
    }
    const digit = runs[index - 1];
    const word = runs[index - 2];
    if (next !== undefined || !/^[js]$/.test(run) || !digit || !/^\d$/.test(digit)) return false;
    return Boolean(word) && /^[a-z]{2,}$/.test(word) && VOWEL.test(word);
  }
  // Whether a part reads as a name's: PascalCase words (AppConfig, MyApp, LinkedIn), small words (session),
  // a small letter before a word (iPhone), acronyms and capital words (HTTPServer, STAGING), numbers
  // (Users_v2_Index, US-EAST-1, PBKDF2) and a word with a digit and a letter on the end (Log4j).
  function namePart(part) {
    const runs = part.match(PART_RUNS);
    if (!runs || runs.join("") !== part) return false;
    for (let index = 0; index < runs.length; index++) {
      const run = runs[index];
      const next = runs[index + 1];
      if (/^\d/.test(run)) continue;
      if (/^[a-z]/.test(run)) {
        if (run.length >= 2 && VOWEL.test(run)) continue;
        if (nameLetter(runs, index)) continue;
        return false;
      }
      if (next === undefined || /^\d/.test(next)) {
        if (!nameCapitals(run, next !== undefined)) return false;
        continue;
      }
      // The last capital starts the word after it, and any before it are an acronym (HTTPServer).
      if (run.length - 1 > 4) return false;
      if (!nameHump(run.slice(-1), next)) return false;
      index++;
    }
    return true;
  }
  // A random part is five or more characters that don't read as a name's words (rUr5JYe5, kRGznaAUtXwrI),
  // or that has letters between two numbers (V7A7ziXS, 4ie82SAM).
  function randomPart(part) {
    if (part.length < 5 || !/[A-Za-z]/.test(part)) return false;
    return !namePart(part) || /\d[A-Za-z]+\d/.test(part);
  }
  // A licence key's groups: three or more runs of capitals and digits, 12 or more in all,
  // with a group mixing both or every group the same length (HW3PN-8KD2Q-7MX4T, UC4U-6ZHF-K53W).
  // Groups of different lengths whose only digits end a group name an algorithm (PBKDF2-HMAC-SHA512),
  // unless every group is a serial's (serialGroups).
  function codeGroups(parts) {
    if (parts.length < 3 || parts.join("").length < 12) return false;
    if (serialGroups(parts)) return true;
    if (!parts.every((part) => /^[A-Z0-9]{3,}$/.test(part))) return false;
    const sameLength = parts.every((part) => part.length === parts[0].length);
    if (parts.some((part) => /\d[A-Z]/.test(part))) return true;
    if (sameLength && parts.some((part) => /\d/.test(part) && /[A-Z]/.test(part))) return true;
    return sameLength && parts[0].length >= 4;
  }
  // A licence serial's groups of different lengths: each is capitals then digits (SYZ0033-OX8-TNF23).
  // An algorithm's or a product's name has a group without digits (PBKDF2-HMAC-SHA512) or is one of
  // the names listed for that (SHA512, AES256).
  const SERIAL_GROUP = /^[A-Z]{1,4}\d{1,4}$/;
  function serialGroups(parts) {
    if (!parts.every((part) => SERIAL_GROUP.test(part))) return false;
    return !parts.some((part) => ALGORITHM_NAME.test(part));
  }
  // Whether a value with "-" or "_" and a capital is made of generated parts rather than a name's.
  function randomJoinedParts(value, parts) {
    if (!/[A-Z]/.test(value) || !/[-_]/.test(value)) return false;
    return parts.some(randomPart) || codeGroups(parts);
  }
  // Whether a whole value is a generated key of joined parts. One is never cut where a next line
  // could start.
  function generatedJoinedValue(value) {
    if (!/^[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)+$/.test(value)) return false;
    return randomJoinedParts(value, value.split(/[-_.]/));
  }
  // A UUID in either case, with a short number or two to four capitals on the end (…29CE-01, …29CE-CB).
  const UUID_HEX = String.raw`[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}`;
  const UUID_WITH_SUFFIX = new RegExp(String.raw`^${UUID_HEX}(?:-(?:\d{1,4}|[A-Z]{2,4}))?$`);
  // A class in code with its package, as a setting names the class that handles it
  // (com.example.auth.TokenService, org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder). A dotted
  // passphrase can end in a capitalised word too (harbor.river.lantern.Canyon), so a bare capitalised ending isn't
  // enough. Two shapes count, one pattern each.
  // First: it starts with a usual package word, then lowercase parts, then one or more class words.
  const CLASS_PATH_PACKAGE =
    /^(?:com|org|net|io|dev|java|javax|jakarta)(?:\.[a-z][a-z0-9]*)+\.[A-Z][A-Za-z]*[a-z](?:\.[A-Z][A-Za-z]*[a-z])*$/;
  // Second: any lowercase package, when the last class word has a capital inside it (TokenService, BCryptPasswordEncoder).
  const CLASS_PATH_INNER_CAPITAL =
    /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+\.[A-Z][a-z0-9]*[A-Z][A-Za-z0-9]*[a-z](?:\.[A-Z][A-Za-z]*[a-z])*$/;
  // The headers that carry a credential, which a setting names when it says where to send it
  // (bearerToken: "Authorization"). Their hyphenated forms (Proxy-Authorization, Set-Cookie) read as names already.
  const CREDENTIAL_HEADER = /^(?:authorization|cookie)$/i;
  // A translation file puts plain words under these names (newPassword: "Nueva contraseña"), so words stay quiet.
  // Two words or more, a ¿ or ¡ in front and a ? or ! after. A word is parts joined by "-" or an apostrophe
  // (palavra-passe, E-Mail-Passwort, d'accès). A part is a few capitals (API), a word with a capital in front
  // (Passwort) or letters with no case (한국어). Letters in random case (QpWoEiRuTy) fit no part, so they aren't words.
  // Two small letters in a row, or one uncased letter, keep a line of capitals from reading as words.
  const WORD_PART = String.raw`(?:\p{Lu}{1,5}|\p{Lu}?\p{Ll}+|[\p{Lo}\p{M}]+)`;
  const WORD = String.raw`${WORD_PART}(?:[-'’]${WORD_PART})*`;
  const PLAIN_WORDS = new RegExp(String.raw`^(?=.*(?:\p{Ll}{2}|\p{Lo}))[¿¡]?${WORD}(?: ${WORD})+ ?[?!]?$`, "u");
  // One capitalised word, with capitals and a hyphen in front (Passwort, API-Schlüssel) and a ? or ! after.
  const PLAIN_CAPITALISED_WORD = /^(?:\p{Lu}+-)?\p{Lu}\p{Ll}+[?!]?$/u;
  // A line an app shows, as a translation file holds it. Anything with a space or a letter outside English, written
  // out or as a \uXXXX escape, is left to the first reading, which finds what 1.6.5 found ("Save & continue").
  const SPACE_OR_OTHER_SCRIPT = /[^\x21-\x7e]|\\u(?!00[0-7])[0-9A-Fa-f]{4}/;
  // One English word or hyphened pair with a label's mark after it (Password:, API-Key*, Password(s), Refreshing...).
  const LABEL_WITH_MARK = /^[A-Za-z]+(?:-[A-Za-z]+)*(?:\(s\)[:*]?|[:*]|\.{3})$/;
  // An error code, a version, a time or a length range (ERR_401, v1.2, 10:30, 8-64).
  const SHORT_CODE = /^(?:[A-Z]{1,4}[-_]?\d{1,4}|v?\d{1,3}(?:\.\d{1,3})+|\d{1,2}:\d{2}|\d{1,3}-\d{1,3})$/;
  function camelValueIsAppLine(value) {
    const line = value.trim();
    return SPACE_OR_OTHER_SCRIPT.test(line) || LABEL_WITH_MARK.test(line) || SHORT_CODE.test(line);
  }
  // Three words or more that read as a passphrase (velvet canyon harbor) are still read, as on 1.6.5.
  function camelValueIsPlainWords(value) {
    const words = value.trim();
    if (!PLAIN_WORDS.test(words) && !PLAIN_CAPITALISED_WORD.test(words)) return false;
    const phrase = PASSPHRASE.exec(words);
    // Only spaces split words here, so "Nova palavra-passe" is two words, not a three-word passphrase.
    return !(phrase && words.split(" ").length > 2 && realPassphrase(phrase[1]));
  }
  function camelValueNamesSomething(value, kind = "password") {
    const trimmed = value.trim();
    const underKey = kind === "key";
    if (CREDENTIAL_HEADER.test(trimmed)) return true;
    // A UUID in either case is an id under a password's name and can be the key under a key's name,
    // with or without its suffix.
    if (UUID_WITH_SUFFIX.test(trimmed)) return !underKey;
    if (/^(?:[A-Z][a-z]{0,6}\d{1,4}){2,}$/.test(trimmed)) return true;
    if (WORD_AND_YEAR.test(trimmed)) return true;
    if (/^[A-Z][a-z]+(?:[A-Z][a-z]+)+(?:V|Version)\d{1,4}$/.test(trimmed)) return true;
    if (/^[a-z][a-z0-9+]*:(?:\/\/)?[A-Za-z][A-Za-z_]*(?:[/.#-][A-Za-z_]+)*$/.test(trimmed)) return true;
    if (/^[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)+$/.test(trimmed)) {
      const parts = trimmed.split(/[-_.]/);
      if (underKey && trimmed.includes(".") && parts.every(randomMixedCase)) return false;
      if (randomJoinedParts(trimmed, parts)) return false;
      if (CLASS_PATH_PACKAGE.test(trimmed) || CLASS_PATH_INNER_CAPITAL.test(trimmed)) return true;
      if (!/\d/.test(trimmed) && parts.length <= 3) return true;
      const joinedWords = underKey && /^[a-z0-9_-]+$/.test(trimmed);
      if (!joinedWords && /\d/.test(trimmed) && parts.length >= 3) return true;
      return parts.some(isSecretWord) || ABOUT_THE_SECRET.has(parts[parts.length - 1]);
    }
    if (/^[a-z]{3,}\d{2,}[a-z]{3,}$/.test(trimmed)) return true;
    const humps = /^[A-Za-z][a-z]*(?:[A-Z][a-z]+)+(\d{0,4})$/.exec(trimmed) && trimmed.split(/(?=[A-Z])/);
    if (!humps) return false;
    if (!/\d$/.test(trimmed)) return true;
    const words = humps.map((hump) => hump.replace(/\d+$/, ""));
    return (
      words.slice(1).some((word) => isSecretWord(word) || word.length === 2) || words.every((word) => word.length >= 4)
    );
  }
  // ── Values that point at a secret ──
  // A camelCase setting's value can say where a secret is kept instead of holding it: a file path, a time,
  // or the base64 of a name, a path or an ARN. These are read the same under every camelCase secret name,
  // so apiKey, authToken and dbPassword agree.

  // A path with words, dotted file names or dotfiles for its parts (./certs/server.pem, ~/.ssh/id_rsa,
  // /run/secrets/db_password), or a store's path after its scheme (ssm:/prod/orders/db_password).
  // The schemes a secret store's reference starts with (env:TOKEN, ssm:/prod/db, vault:secret/db).
  const REFERENCE_SCHEMES = "env|ssm|vault|kv|op|ref|file|secret|secrets|k8s|aws|gcp|azurekeyvault";
  const PATH_START = String.raw`(?:(?:${REFERENCE_SCHEMES}):)?(?:~|\.{1,2})?`;
  // Each part is lowercase words or a file name (id_ed25519, server.pem), so a random key (/ooSchxA8Oz) or a
  // weak password (~/Tiger42) with a "/" isn't a path.
  const PATH_PART = String.raw`\/\.?[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*`;
  const POINTER_PATH = new RegExp(String.raw`^${PATH_START}(?:${PATH_PART}){1,12}$`);
  // A date and time as a log or an API writes it: 2026-11-17T10:22:31Z.
  const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
  // An AWS ARN, the name of a resource such as a stored secret.
  const ARN = /^arn:aws[\w-]*:[\w-]+:[\w-]*:\d{0,12}:\S+$/;
  // Plain name parts joined by "/", as a vault or a store writes a secret's place (vault/db/password-3).
  // Each part is lowercase words, with digits only as a part of their own (password-3), so a password with a
  // "/" in it (r00t/Pa55w0rd, deploy/fz8qlm2w9) isn't one.
  const NAME_WORDS = String.raw`[a-z]+(?:[-_](?:[a-z]+|\d+))*`;
  const NAME_PATH = new RegExp(String.raw`^${NAME_WORDS}(?:\/${NAME_WORDS})+$`);
  // A commit hash or a UUID: under a camelCase name inside a sentence, a .env line or a tag, it's an id.
  const COMMIT_HASH = /^[0-9a-f]{40}$/;
  const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

  // A link names where the secret is kept, unless it carries a user and a password before its host
  // (https://user:pass@host), a query (?token=…) or a random key in its path.
  const LINK = /^https?:\/\/[^\s/@?#]+(?:\/[^\s?#]*)?$/;
  function linkPoints(value) {
    if (value[0] !== "h" || !LINK.test(value)) return false;
    // A path part that reads as a random key is a token carried in the link.
    const pathParts = value.split("/").slice(3);
    return !pathParts.some((part) => camelRandomKey(part, true));
  }
  // A Windows file path, like C:\secrets\api_key.txt.
  const WINDOWS_PATH = /^[A-Za-z]:\\(?:[\w .-]+\\)*[\w .-]+$/;
  // A word in a Windows path's part (AppData, backup2024, Python311, GPGKeys, NTUSER, x64).
  // Humps are a capital and two or more lowercase letters. Digits come only at the end,
  // after a lowercase word or a capitalised one of three or more letters.
  // Letters and digits mixed the other way (xqU5ku8yHC92, Qa7JYiCd), one-letter humps (krNfDl)
  // and short chunks with digits (Tz8_Lp3, QWErty12) read as a key.
  const WINDOWS_HUMPS = String.raw`(?:[A-Z][a-z]{2,})*`;
  const WINDOWS_WORD = new RegExp(
    String.raw`^(?:(?:[a-z]+|[A-Z][a-z]{2,})${WINDOWS_HUMPS}\d*` +
      String.raw`|[A-Z][a-z]?${WINDOWS_HUMPS}` +
      String.raw`|[A-Z]{1,8}${WINDOWS_HUMPS}` +
      String.raw`|[a-z]?\d*)$`,
  );
  // A file's extension, as the last part of a path ends (token.json, key.p8).
  const FILE_EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;
  // A Windows path points when each part after the drive is made of words (C:\Users\deploy\api_key.txt).
  // A lone part with digits and no extension is a password or a key (D:\hunter2), as a word and
  // digits after ~/ is. A lone word without digits stays a folder, since a label reader can stop a
  // longer path there (D:\keys). `letterKeys` says when a lone part of small letters is a key (LETTER_KEYS).
  // A path in JSON or a Java string has each "\" written twice (C:\\Program Files\\App\\app.key), so it's read as the
  // path it spells.
  function windowsPathPoints(written, letterKeys = LETTER_KEYS.long) {
    const value = written[1] === ":" && written.includes("\\\\") ? written.replace(/\\\\/g, "\\") : written;
    if (value[1] !== ":" || !WINDOWS_PATH.test(value)) return false;
    const parts = value.slice(3).split("\\");
    if (parts.length === 1 && loneKeyPart(parts[0], letterKeys)) return false;
    if (parts.some((part) => camelRandomKey(part, true))) return false;
    return parts.every((part) => part.split(/[ ._-]/).every((word) => WINDOWS_WORD.test(word)));
  }
  // Twelve different letters is the fewest a random-looking key of letters takes (looksRandomLetters),
  // and longer than the folder a label reader stops at (D:\keys, D:\workspace).
  const LETTER_KEY_LENGTH = 12;
  // When a lone part of small letters is a key. On a camelCase name's own line any long one is
  // (long). Inside a sentence, inline code or a .env line it also has to read as machine-made, as a
  // provider token's letters do (random), since a folder named there is often talked about. A
  // PascalCase name's line is read only through its labels, so there it stays a folder (none).
  const LETTER_KEYS = { long: "long", random: "random", none: "none" };
  // A lone part after the drive that is a key: digits with no extension (D:\hunter2), or only small
  // letters, with "_", "-" or "." between chunks, as long as a generated key (C:\ohsbwdszvczwfkhz).
  function loneKeyPart(part, letterKeys) {
    if (FILE_EXTENSION.test(part)) return false;
    if (/\d/.test(part)) return true;
    if (letterKeys === LETTER_KEYS.none) return false;
    const letters = part.replace(/[._-]/g, "");
    if (letters.length < LETTER_KEY_LENGTH || !/^[a-z]+$/.test(letters)) return false;
    if (letterKeys === LETTER_KEYS.long) return true;
    return looksRandomLetters(letters) && !readsAsWords(letters);
  }
  // Whether a camelCase secret setting's value points at the secret rather than holding it. `inline` is
  // whether the setting sits inside a sentence, inline code, a tag or a .env line, where the base64 of words
  // and numbers reads as a name. `ids` is whether a commit hash or a UUID there is read as an id. On a
  // config's own line those shapes can be a real key or password, so they're read there. `letterKeys`
  // goes to windowsPathPoints.
  const idLength = (value) => value.length === 40 || value.length === 36;
  function camelValuePoints(value, inline = false, ids = inline, letterKeys = LETTER_KEYS.long) {
    const trimmed = value.trim();
    // Cheap checks of length and marks come first, since this runs for every camelCase value.
    if (pathPoints(trimmed) || (trimmed[4] === "-" && TIMESTAMP.test(trimmed))) return true;
    if (linkPoints(trimmed) || windowsPathPoints(trimmed, letterKeys)) return true;
    if (ids && idLength(trimmed) && (COMMIT_HASH.test(trimmed) || UUID.test(trimmed))) return true;
    if (base64Points(trimmed, inline)) return true;
    return pointsBeforeNextLine(trimmed);
  }
  // A wrapped value is joined up with the line under it, so a path or a name's base64 can run on into the
  // next line's setting or first word (./certs/server.pem and port:, …Jk and app.port=8080). The part
  // before it is read alone. The next line's start ends in its setting's ":" or "=", or holds an
  // apostrophe, which no base64 or path part has.
  const NEXT_LINE_START = /^[A-Za-z][\w'’-]*(?:\.[A-Za-z][\w-]*)*(?::|=[^\s=]+)?$/;
  // A reader can stop the next line's word at its apostrophe (C of C'est), so after base64's "=" padding or
  // alone as a capital letter, a short start counts too.
  function nextLineCut(before, rest) {
    if ([":", "=", "'", "’"].some((mark) => rest.includes(mark))) return true;
    return before.endsWith("=") || (rest.length === 1 && rest >= "A" && rest <= "Z");
  }
  const NEXT_LINE_LONGEST = 40;
  const CAPITAL_WORD = /^[A-Z][a-zäöüßéèàç]+$/;
  // A path's parts are lowercase, so a capital word after one starts the next line (Das ist…).
  function capitalWordAfterPath(before, rest) {
    if (rest[0] < "A" || rest[0] > "Z") return false;
    return CAPITAL_WORD.test(rest) && pathPoints(before);
  }
  function pointsBeforeNextLine(value, points = pathOrBase64Points) {
    const firstCut = Math.max(1, value.length - NEXT_LINE_LONGEST);
    for (let cut = firstCut; cut < value.length; cut++) {
      const rest = value.slice(cut);
      const before = value.slice(0, cut);
      if (points === pathOrBase64Points && capitalWordAfterPath(before, rest)) return true;
      if (!nextLineCut(before, rest) || !NEXT_LINE_START.test(rest)) continue;
      if (points(before)) return true;
    }
    return false;
  }
  const pathOrBase64Points = (value) => pathPoints(value) || base64Points(value);
  // Under a camelCase label set with ":" (apiKey: …, "apiKey": …), a value that names something or points
  // at the secret is read as a name. Code that sets the name with "=" is read the usual way. A UUID stays read,
  // since some services' API keys are UUIDs.
  function camelLabelPoints(label, value) {
    if (!label.includes(":") || label === label.toLowerCase()) return false;
    const setting = /([A-Za-z][A-Za-z0-9]*)["']?[^\S\r\n]*:[^\S\r\n]*["'\x60]?[^\S\r\n]*$/.exec(label);
    if (!setting || !/^[a-z][a-z0-9]*[A-Z]/.test(setting[1])) return false;
    // Inline code's closing backticks aren't part of the value.
    const unquoted = value.endsWith("\x60") ? value.replace(/\x60+$/, "") : value;
    // A link under a key's label can be a webhook, which is itself the secret.
    if (UUID.test(unquoted) || linkPoints(unquoted)) return false;
    if (labelValueNamesSomething(unquoted) || camelValuePoints(unquoted)) return true;
    return pointsBeforeNextLine(unquoted, labelValueNamesSomething);
  }
  // The names a key's label can hold, narrower than camelValueNamesSomething, since a weak password or a
  // provider's token can be joined words too (purple_monkey, CorrectHorseBattery,
  // yvbUklgC.vmmPuNCO.u91Z9x5a). A field's or a Secret's name whose last word says what it names (user_id,
  // pg-creds), a reference after a store's scheme (env:TOKEN) and a code path of words with a secret's word
  // in it (process.settings.openaiApiKeyV2x).
  const NAME_ENDINGS = "id|name|key|ref|creds|credentials|secret|secrets|token";
  const SHORT_NAME = new RegExp(String.raw`^[a-z]+[-_](?:${NAME_ENDINGS})$`);
  const SCHEME_REFERENCE = new RegExp(
    String.raw`^(?:${REFERENCE_SCHEMES}):(?:\/\/)?[A-Za-z][A-Za-z_]*(?:[/.#-][A-Za-z_]+)*$`,
  );
  // "secret:" and one capitalised word (secret:Tiger) is a short password after the word secret. A store's
  // reference names a path or a variable (secret:prod/db, env:TOKEN).
  const SECRET_THEN_WORD = /^secrets?:[A-Z][a-z]+$/;
  function secretThenWord(value) {
    return SECRET_THEN_WORD.test(value);
  }
  const CODE_PATH = /^[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)+$/;
  // A code path's part: a lowercase word, camelCase humps, and a version at the end (openaiApiKeyV2x).
  const CODE_PART = /^[a-z]+(?:[A-Z][a-z]+)*(?:V?\d+[a-z]?)?$/;
  function labelValueNamesSomething(value) {
    if (SHORT_NAME.test(value)) return true;
    if (SCHEME_REFERENCE.test(value)) return !secretThenWord(value);
    if (!CODE_PATH.test(value)) return false;
    const parts = value.split(".");
    if (!parts.every((part) => CODE_PART.test(part))) return false;
    const humps = parts.flatMap((part) => part.replace(/V?\d+[a-z]?$/, "").split(/(?=[A-Z])/));
    return humps.some(isSecretWord);
  }
  // A lone lowercase word and digits (qwerty123, tiger_66).
  const WORD_AND_DIGITS = /^[a-z]+[_-]?\d+$/;
  // A path points when no part of it reads as a random key (/xk9mp2qrz7wq is a password).
  function pathPoints(value) {
    if (!value.includes("/") || !POINTER_PATH.test(value)) return false;
    const parts = value.split("/").slice(1);
    const anchored = !value.startsWith("/");
    if (parts.length < 2 && !anchored) return false;
    // A lone word and digits after ~/ or ./ is a weak password (~/qwerty123), not a file.
    if (parts.length === 1 && WORD_AND_DIGITS.test(parts[0])) return false;
    return !parts.some((part) => camelRandomKey(part, true));
  }
  // The base64 of a path, an ARN or a secret's name (svc-orders-token) points at the secret too. A random
  // key's base64 decodes to bytes that aren't text, and a password's keeps its marks (Welcome#1). Words and
  // numbers (admin-user-2024) read as a name only inside a line, since a generated or weak password
  // (kqzmtp-rTvxwq-lbnc9d, user_hockey_5604) has that shape too.
  function base64Points(value, inline = false) {
    if (value.length < 12 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
    const decoded = decodeBase64(value);
    if (!decoded || !/^[A-Za-z0-9~./][\w./:~-]*$/.test(decoded)) return false;
    if (!/[-_./:]/.test(decoded)) return false;
    if (ARN.test(decoded) || NAME_PATH.test(decoded)) return true;
    if (pathPoints(decoded) && !/[A-Z]/.test(decoded)) return true;
    return inline && camelValueNamesSomething(decoded);
  }

  // ── A camelCase setting inside a line ──
  // In a sentence or inline code, a value after a camelCase name is often about the setting rather than its secret.
  // A number with a unit says how much ("dbPassword: 100% of calls failed"). Stars and a few characters are a masked
  // value as a log prints it ("****1a2b"). A Secret's name and its key joined with "#" say where the password is
  // kept: the part after "#" is a secret's word with a number or a prefix (postgres#password2, k8s#db_password2).
  // Words and numbers joined by ":" are a stored key's name (orders:2026:list).
  function camelInlineValueNamesSomething(value) {
    if (UNIT_NUMBER.test(value)) return true;
    if (/^(?:[A-Za-z]+|\d+)(?::(?:[A-Za-z]+|\d+))+$/.test(value)) return true;
    if (/^[*•]{3,}[A-Za-z0-9]{1,6}$/.test(value)) return true;
    const keyAfterHash = /#([A-Za-z0-9_-]+)$/.exec(value);
    if (!keyAfterHash) return false;
    const lastWord = keyAfterHash[1].split(/[_-]/).pop();
    return isSecretWord(lastWord.replace(/\d+$/, ""));
  }

  // ── Settings about a secret, inside a line ──
  // A name ending in one of these words holds a setting about the secret, not the secret (passwordHashType:
  // Argon2id). They're the snake_case reader's own words for that, so a camelCase name and its snake_case twin
  // read the same. A token's issuer is a provider's public name (tokenIssuer: Auth0), never the token, so it's
  // here too. Under any other name, an algorithm's name is kept quiet by the list below.
  const ABOUT_THE_SECRET_INLINE = new Set("algorithm algo format type hash hasher mode issuer".split(" "));
  // The names of algorithms, encodings and formats that carry a digit, so they look like a word with digits.
  // Each family's real sizes are listed, so a word at a size the family doesn't have (Bcrypt99, Cp1234) is read as
  // a weak password, as its snake_case twin is.
  // A bcrypt cost runs from 4 to 31.
  const BCRYPT_COSTS = String.raw`[4-9]|[12]\d|3[01]`;
  // The code pages in use: DOS, Windows and the Asian double-byte ones.
  const CODE_PAGES = [
    "437 737 775 850 852 855 857 858 860 861 862 863 864 865 866 869 874",
    "932 936 949 950 1250 1251 1252 1253 1254 1255 1256 1257 1258",
  ]
    .join(" ")
    .split(" ")
    .join("|");
  // ISO-8859 runs from part 1 to part 16, with no part 12.
  const ISO_8859_PARTS = String.raw`1[0-13-6]|[1-9]`;
  // The named elliptic curves.
  const SEC_CURVES = "256k1|256r1|384r1|521r1";
  const ALGORITHM_NAMES = [
    String.raw`base(?:16|32|36|58|62|64|85)(?:url)?`,
    String.raw`utf-?(?:7|8|16|32)(?:mb[34]|be|le)?`,
    String.raw`(?:iso-?8859-?(?:${ISO_8859_PARTS})|latin-?1|cp(?:${CODE_PAGES}))`,
    String.raw`(?:hmac-?)?(?:sha-?(?:1|2|3)?-?(?:224|256|384|512)?|md[245])`,
    String.raw`(?:blake[23][bs]?|crc32c?|adler32|ripemd160|xxhash(?:32|64|128)?|xxh(?:3|32|64|128)|murmur3)`,
    String.raw`(?:keccak-?(?:224|256|384|512)|whirlpool(?:512)?|scrypt|(?:twofish|camellia)(?:128|192|256)?)`,
    String.raw`(?:kyber(?:512|768|1024)|dilithium[235])`,
    String.raw`(?:base45|ascii85|windows-?125[0-8]|ucs-?[24]|uuid)`,
    String.raw`aes-?(?:128|192|256)(?:-?(?:gcm|cbc|ctr|ecb|siv))?`,
    String.raw`(?:3des|des3|rc4|chacha20(?:-?poly1305)?|poly1305|x?salsa20)`,
    String.raw`pkcs-?(?:1|5|7|8|11|12)`,
    String.raw`bcrypt(?:-?(?:${BCRYPT_COSTS}))?`,
    String.raw`argon2(?:id|i|d)?`,
    String.raw`pbkdf2(?:[-_]?(?:with)?[-_]?hmac)?(?:[-_]?sha-?\d{1,3})?`,
    String.raw`(?:hs|rs|es|ps)(?:256|384|512)`,
    String.raw`(?:ed25519|ed448|x25519|x448|curve(?:25519|448)|secp(?:${SEC_CURVES})|p-?(?:256|384|521))`,
    String.raw`rsa-?(?:oaep-?(?:sha-?)?(?:1|256|384|512)?|1024|2048|3072|4096)`,
    String.raw`(?:x\.?509(?:v3)?|oauth-?2|tls-?1\.?[0-3])`,
  ];
  // A sentence's mark can follow the name when a space or the line's end comes next ("we use passwordEncoder:
  // SHA256."). A "?" counts only when the sentence is a question about the setting, read below. In a statement
  // ("we use dbPassword: SHA256?") and after "!" (Sha256!), the mark is a weak password's shape. The list holds
  // only real sizes, so a word at a size the family doesn't have (Bcrypt99?) never gets here.
  const ALGORITHM_NAME = new RegExp(`^(?:${ALGORITHM_NAMES.join("|")})(\\??)([.,;:)\\]]*)$`, "i");

  // Whether a camelCase setting inside a line is about the secret rather than holding it: its name ends in a word
  // for such a setting, or its value is an algorithm's or a format's name. `at` is where the value starts in
  // `text`. A weak password of a word and digits (Summer2024) is neither, so it's read.
  function camelInlineAboutTheSecret(name, value, text, at) {
    if (ABOUT_THE_SECRET_INLINE.has(lastHump(name))) return true;
    if (!hasOnlyAlgorithmCharacters(value)) return false;
    const algorithm = ALGORITHM_NAME.exec(value);
    if (!algorithm) return false;
    const [, question, marks] = algorithm;
    const after = text[at + value.length] || "";
    const endsSentence = after === "" || /\s/.test(after);
    if (!question) return marks === "" || endsSentence;
    return endsSentence && asksAboutTheSetting(text, at, at + value.length);
  }

  // ── A question about the setting ──
  // Words that open a question in English. A sentence that starts with one asks ("Can I keep passwordEncoder:
  // BCrypt12?", "Isn't dbPassword: Sha256?"), and one led by a word or two and a comma too ("wait, is it Sha256?").
  // A Spanish question opens with "¿".
  const ASKING_WORDS = "is are was were can could should would will do does did what why how which where when who";
  const OPENS_A_QUESTION = new RegExp(
    String.raw`^(?:¿|(?:\p{L}+\s+)?\p{L}+,\s+)?(?:${ASKING_WORDS.split(" ").join("|")})(?:n['’]t)?(?![\p{L}])|^¿`,
    "iu",
  );
  // A word that closes a message, after the question ("so passwordEncoder: Sha256? ok").
  const CLOSING_WORD = /^\s+(?:ok|okay|thanks|thx|right)[.!?]*\s*$/i;
  // Whether the "?" ending the value that runs from `from` to `to` closes a question: its sentence opens with an
  // asking word, or only a closing word follows it.
  function asksAboutTheSetting(text, from, to) {
    if (CLOSING_WORD.test(text.slice(to))) return true;
    const before = text.slice(Math.max(0, from - 200), from);
    return OPENS_A_QUESTION.test(before.slice(sentenceStartIn(before)).trimStart());
  }
  // Where the last sentence in `before` starts: after a line break, or after a ".", "!" or "?" with a space next.
  // A dot inside a word (v1.2, example.com) doesn't end a sentence. Two spaces in a row end one too, since the
  // second reading of a text turns a sentence's dot into a space ("Thanks  Can I keep").
  function sentenceStartIn(before) {
    for (let at = before.length - 1; at >= 0; at--) {
      const character = before[at];
      if (character === "\n") return at + 1;
      if (character === " " && before[at - 1] === " ") return at + 1;
      if (".!?".includes(character) && /\s/.test(before[at + 1] || "")) return at + 1;
    }
    return 0;
  }
  // A quick look before the pattern: an algorithm's name is short and has no password mark.
  const ALGORITHM_CHARACTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.,;:)]?";
  function hasOnlyAlgorithmCharacters(value) {
    if (value.length > 32) return false;
    for (const character of value) if (!ALGORITHM_CHARACTERS.includes(character)) return false;
    return true;
  }

  // ── A weak password of a word and a year, inside a line ──
  // Under a name that ends in a password's or a secret's word, a word and a year is the weak password its
  // snake_case twin reads (Summer2024). Under other names (tokenAudience: Api2024, secretRef: Orders2024) it names
  // something, and a placeholder's word with a year (Example2024) is a sample.
  const PASSWORD_NAME_ENDINGS = new Set("password passwd pwd pass passphrase secret".split(" "));
  // Words for how a password is kept that the snake_case reader reads past (db_password_hashing: Summer2024 is a
  // password there), so the camelCase twin is read as a password's name too.
  const HOW_IT_IS_KEPT = new Set("encoder encoding hashing cipher serializer encryption".split(" "));
  const SAMPLE_WORDS = new Set("example sample placeholder dummy fake".split(" "));
  function camelInlineWeakWordAndYear(name, value) {
    if (!endsInPasswordName(name)) return false;
    if (!WORD_AND_YEAR.test(value)) return false;
    return !SAMPLE_WORDS.has(value.slice(0, -4).toLowerCase());
  }
  function endsInPasswordName(name) {
    const last = lastHump(name);
    if (PASSWORD_NAME_ENDINGS.has(last)) return true;
    if (!HOW_IT_IS_KEPT.has(last)) return false;
    const before = name.slice(0, name.length - last.length);
    return PASSWORD_NAME_ENDINGS.has(lastHump(before) || before.toLowerCase());
  }
  // The last capitalised part of a camelCase name, in lowercase, or "" for a name of one part. Read without a
  // pattern, since it runs for every setting on a line.
  function lastHump(name) {
    for (let at = name.length - 1; at > 0; at--) {
      const letter = name[at];
      if (letter >= "A" && letter <= "Z") return name.slice(at).toLowerCase();
    }
    return "";
  }

  // ── A camelCase password's shape ──
  // A password's own marks. A name, path, link, env reference or template joins its parts with the others
  // (- _ . / : + @ = $ { }), so those don't count.
  const PASSWORD_MARK = /[!#%^&*?~]/;
  const DIGIT_PASSWORD_WITHOUT_MARK = /^[A-Za-z]{3,}\d{1,6}$/;
  function camelPasswordHasSimpleDigits(value) {
    return DIGIT_PASSWORD_WITHOUT_MARK.test(value) && !camelValueNamesSomething(value);
  }
  // Whether a camelCase password, secret or token setting (dbPassword, passwordRef, clientSecret, accessToken) holds
  // something without a real password's shape. A digit and password mark, a plain word with digits or a random key is
  // read there. Anything else is most often a name (pg-creds-v2, vault:secret/data/db1, orders-db-2024). A version
  // range or a hash's digest is a name too, and the marks that join a name's parts (camelMarkText) don't count.
  // `quoted` is whether the value sits in quotes or right after an XML tag's ">", where YAML can't read an alias.
  function camelPasswordLacksShape(kind, value, quoted = false, allowShortRandom = false, allowRandomKey = true) {
    if (kind !== "password") return false;
    if (VERSION_RANGE.test(value) || HASH_DIGEST.test(value)) return true;
    // Spaced words are a passphrase only when the snake_case reader would read them as one ("see the setup guide").
    const phrase = allowShortRandom && /\s/.test(value) && !value.includes("-") && PASSPHRASE.exec(value);
    if (phrase && realPassphrase(phrase[1])) return false;
    return lacksPasswordShape(value, quoted, allowShortRandom, allowRandomKey);
  }
  function lacksPasswordShape(value, quoted, allowShortRandom, allowRandomKey) {
    const hasDigitAndMark = /\d/.test(value) && PASSWORD_MARK.test(camelMarkText(value, quoted));
    if (hasDigitAndMark || camelPasswordHasSimpleDigits(value)) return false;
    return !(allowRandomKey && camelRandomKey(value, allowShortRandom));
  }
  // A version range: ^2.3.1, ~1.4.0, >=3.2.0 <4.0.0, ^0.9.2 || ^1.0.0.
  const VERSION_RANGE = /^(?:(?:[~^]|[<>]=?|=)?v?\d+(?:\.(?:\d+|[xX*])){1,3}(?:-[\w.]+)?(?:\s*\|\|\s*|\s+|$))+$/;
  // A hash's digest, alone or after an image's name: sha256: and 64 hex, app@sha256:…
  const HASH_DIGEST = /^(?:[\w./:-]+@)?(?:sha\d{1,3}|md5):[0-9a-f]{32,128}$/i;
  // The part of a value whose marks count. These marks join a name's parts rather than a password's: in a link,
  // what follows "#", and a query after its host (camelLinkMarkText); an encoded "/" in a lowercase name
  // (secret%2Fdb-2); "~/" at the start of a path to a dotfile, a folder or a file with an extension (~/.pgpass2,
  // ~/secrets/client2.json); and "*" before a YAML alias's name (*db_password_1, camelAliasName). A "#" between
  // two words still counts: welcome#pass_1 and dogs-rule#password1 are weak passwords, and a Secret's name and key
  // (db-secret#password2) have the same shape, so both are found.
  function camelMarkText(value, quoted) {
    if (/:\/\//.test(value)) return camelLinkMarkText(value);
    const marked = value
      .replace(/^[a-z0-9]+(?:(?:[-_.]|%2[Ff])[a-z0-9]+)+$/, (name) => name.replace(/%2F/gi, "/"))
      .replace(/^~\/(?=\.|[\w.-]+\/|[\w-]+\.\w)/, "/");
    if (camelAliasName(marked, quoted)) return marked.slice(1);
    return marked;
  }
  // Whether a value starting with "*" reads as a YAML alias's name. Bare, any name with two parts or more does
  // (*defaults_2). In quotes YAML reads no alias, and JSON and XML have none, so there a "*" value is the password
  // itself (*secret-123, *super_secret_1).
  function camelAliasName(value, quoted) {
    return !quoted && /^\*[A-Za-z][A-Za-z0-9]*(?:[_.-][A-Za-z0-9]+)+$/.test(value);
  }
  // A link's part whose marks count: what precedes "#", without the query after the host when no parameter there is
  // named for a secret and each parameter holds a name or a version (queryNamesSomething: vault://kv/db?version=3,
  // ?rev=4&env=prod). A value like hunter-42 under any parameter or Maple47!qz keeps the query, and its "?" counts.
  function camelLinkMarkText(value) {
    const link = value.replace(/#[^#]*$/, "");
    const host = link.indexOf("/", link.lastIndexOf("@") + 1 || link.indexOf("://") + 3);
    if (host < 0 || /[?&;][\w.-]*(?:pass|pwd|secret|token|key|auth)[\w.-]*=/i.test(link)) return link;
    const query = /\?(.*)$/.exec(link.slice(host));
    if (!query || !query[1].split(/[&;]/).every(queryNamesSomething)) return link;
    return link.slice(0, host + query.index);
  }
  // Whether a query's parameter holds a name or a version rather than a password: a number or a version (2, v2,
  // 1.4.0) or words with no digit (prod, us-east). Words and numbers mixed (prod-2, hunter-42) read as a password
  // under any parameter.
  const queryNamesSomething = (param) =>
    /^(?:v?\d+(?:\.\d+)*|[A-Za-z]+(?:[-_.][A-Za-z]+)*)?$/.test(param.slice(param.indexOf("=") + 1));
  function pascalPasswordShape(value) {
    if (/\d/.test(value) && PASSWORD_MARK.test(value)) return true;
    if (camelPasswordHasSimpleDigits(value)) return true;
    return camelRandomKey(value) && /[a-z]/.test(value) && /[A-Z]/.test(value);
  }
  // A random key's shape: an unbroken run of 16 or more letters, digits and base64 marks that keyLike takes, where
  // letters and digits swap places at least three times. A name with a version or a year (my-release-postgresql-0,
  // keycloak-admin-1, myapp2024production) swaps once or twice.
  const camelRandomKey = (value, allowShortRandom) => {
    if (allowShortRandom && /^[A-Za-z0-9]{7,15}$/.test(value)) {
      const changes = value.match(/[A-Za-z](?=\d)|\d(?=[A-Za-z])/g) || [];
      if (changes.length >= 3) return true;
    }
    return (value.match(/[A-Za-z0-9+/=]{16,}/g) || []).some(
      (run) => keyLike(run) && (run.match(/[A-Za-z](?=\d)|\d(?=[A-Za-z])/g) || []).length >= 3,
    );
  };
  // Whether a word is a secret's word, alone or plural: password, Token, Secrets.
  const isSecretWord = (word) =>
    SECRET_WORD_WHOLE.test(word) || (/s$/i.test(word) && SECRET_WORD_WHOLE.test(word.slice(0, -1)));

  globalThis.ClotrInternal = {
    ...globalThis.ClotrInternal,
    camelValueCouldBeRead,
    camelPasswordHasSimpleDigits,
    SECRET_LABEL_AT_START,
    twinIsSecretLabel,
    twinIsKeyLabel,
    camelKeyNamesSomething,
    camelValueNamesSomething,
    camelValueIsPlainWords,
    camelValueIsAppLine,
    UUID_WITH_SUFFIX,
    generatedJoinedValue,
    LETTER_KEYS,
    camelPasswordLacksShape,
    HASH_DIGEST,
    pascalPasswordShape,
    camelInlineValueNamesSomething,
    camelInlineAboutTheSecret,
    camelInlineWeakWordAndYear,
    camelValuePoints,
    camelLabelPoints,
    pointsBeforeNextLine,
  };
})();
