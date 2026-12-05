// Every setting read by its name, in YAML, JSON, XML, .env and code, including values one level under a name.
(() => {
  "use strict";

  const {
    isPlaceholder,
    PASSPHRASE,
    realPassphrase,
    QUOTE_CLOSE,
    wholeValue,
    LOOKUP_TOKEN_LABEL,
    LOOKUP_KEY_LABEL,
    nameRole,
    roleNameValueReads,
    SECRET_WORD_AT_END,
    camelSecretName,
    STORAGE_KEY_NAME,
    PAIR,
    CAMEL_PAIR,
    CAMEL_XML_PAIR,
    VALUE_ROWS,
    NAME_SPLIT,
    readName,
    LABELLED_SECRET,
    LABELLED_API_KEY,
    storageKeyName,
    settingRecord,
    labelledNotSecret,
    keyLike,
    hexKey,
    looksRandomLetters,
    looksLikePath,
    SETTING_CALL,
    ATTR_PAIR,
    HCL_DEFAULT,
    YAML_BLOCK,
    camelValueCouldBeRead,
    SECRET_LABEL_AT_START,
    SECRET_WORD_ANYWHERE,
    twinIsSecretLabel,
    twinIsKeyLabel,
    camelKeyNamesSomething,
    camelValueNamesSomething,
    UUID_WITH_SUFFIX,
    generatedJoinedValue,
    camelPasswordHasSimpleDigits,
    camelPasswordLacksShape,
    camelInlineValueNamesSomething,
    camelInlineAboutTheSecret,
    camelInlineWeakWordAndYear,
    pascalPasswordShape,
    camelValuePoints,
    LETTER_KEYS,
    pointsBeforeNextLine,
  } = globalThis.ClotrInternal;

  // ---------- Settings under a name ----------

  // ── Values one level under a YAML name ──
  // A YAML name with nothing after its ":" can hold its value one level under it: a CloudFormation parameter's
  // Default:, a Helm value:, a text: or a list item. These are the keys read under such a name. Any other key under
  // it (Type:, description:, secretKeyRef:) describes the secret or says where it's kept, and isn't read.
  const UNDER_NAME_KEYS = [
    { key: "value", reads: /^value$/i },
    { key: "default", reads: /^default$/i },
    { key: "text", reads: /^text$/i },
    { key: "list item", reads: /^-$/ },
    { key: "scalar", reads: /^$/ },
  ];
  const UNDER_NAME = /(?:^|\n)([^\S\r\n]*)([\w.-]{1,60})[^\S\r\n]*:[^\S\r\n]*(?:#[^\r\n]*)?(?=\r?\n)/g;
  const UNDER_NAME_LINE = /^([^\S\r\n]*)(?:(-)[^\S\r\n]+|([\w.-]{1,60})[^\S\r\n]*:[^\S\r\n]+)([^\r\n]*)$/;
  // A name is read only when its own line would be: "password:" and "db_password:", but not a bare "key:".
  const UNDER_NAME_LABELS = [LABELLED_SECRET, LABELLED_API_KEY].map((re) => new RegExp(`^(?:${re.source})$`, "i"));
  // Lines read under one name, so a long block costs each name only a few lines.
  const UNDER_NAME_LINES = 40;
  // The value that starts a line's rest, read as a label's value is: its first run, then as far as wholeValue takes it.
  function valueAt(text, restAt) {
    const at = restAt + (QUOTE_CLOSE[text[restAt]] ? 1 : 0);
    const first = /^[^\s"',;]+/.exec(text.slice(at, at + 256));
    return first ? { value: wholeValue(text, at, first[0]), at } : null;
  }
  // A camelCase or PascalCase name (DbPassword, PasswordHint) read as its snake_case twin, so the about checks see
  // its words.
  const snakeTwin = (name) =>
    /[a-z0-9][A-Z]/.test(name) ? name.split(NAME_SPLIT).filter(Boolean).join("_").toLowerCase() : name;
  // The keyed lines one level under a name line `m`: only lines at the first line's depth under it, up to the first
  // line back at the name's depth or less. Each gives the line's start and its parsed key and rest.
  function linesUnderName(text, m) {
    const lines = [];
    let lineStart = text.indexOf("\n", m.index + m[0].length) + 1;
    let depth = null;
    for (let n = 0; lineStart > 0 && n < UNDER_NAME_LINES; n++) {
      const lineEnd = text.indexOf("\n", lineStart);
      const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd).replace(/\r$/, "");
      const indent = /^[^\S\r\n]*/.exec(line)[0].length;
      if (line.trim()) {
        if (indent <= m[1].length || (depth !== null && indent < depth)) break;
        if (depth === null) depth = indent;
        const child = indent === depth && UNDER_NAME_LINE.exec(line);
        if (child) {
          lines.push({ key: child[2] || child[3], rest: child[4], restAt: lineStart + line.length - child[4].length });
        } else {
          const scalar = /^[^\S\r\n]*(\S[^\r\n]{3,127})$/.exec(line);
          if (scalar && !scalar[1].startsWith("#")) {
            lines.push({ key: "", rest: scalar[1], restAt: lineStart + line.indexOf(scalar[1]) });
          }
        }
      }
      lineStart = lineEnd < 0 ? 0 : lineEnd + 1;
    }
    return lines;
  }
  // What a name says about the value under it, as its role words say on its own line: "points" for a name that says
  // where a secret is kept (password_ref, secret_arn, existing_secret), else "holds".
  function underNameRole(name) {
    const named = SECRET_WORD_AT_END.exec(name);
    if (/^existing_/i.test(name) || (named && nameRole(named[1]) === "points")) return "points";
    return "holds";
  }
  // Whether a snake_case name is a lookup's, as its own line's labels read it: a page token, or a cache, sort or bucket
  // key that the password label doesn't read either, and that isn't holding a cloud key or a primary key's hex.
  function underNameLookup(name, value) {
    const nameLabel = `${name}:`;
    if (LOOKUP_TOKEN_LABEL.test(nameLabel)) return true;
    if (!LOOKUP_KEY_LABEL.test(nameLabel) || SECRET_LABEL_AT_START.test(`${nameLabel} x`)) return false;
    const cloudKey = /^[A-Za-z0-9+/]{40,88}={0,2}$/.test(value) && keyLike(value);
    const primary = /\bprimary[ _.-]key\b/i.test(nameLabel) && ((hexKey(value) && !isPlaceholder(value)) || cloudKey);
    return !primary && !(/(?:storage|s3)[ _.-]key\b/i.test(nameLabel) && cloudKey);
  }
  // The settings one level under a name with nothing after its ":", each as the record of the name and the value under
  // it. Only the keys in UNDER_NAME_KEYS are read, and not one whose value is a key of its own (`- name: x`). A
  // camelCase or PascalCase name's record keeps it as camelName, so readSettingsByName can give it the camelCase
  // reader's checks too.
  function settingsUnderName(text) {
    const records = [];
    for (const m of text.matchAll(UNDER_NAME)) {
      const name = snakeTwin(m[2]);
      if (!readName(name, PAIR).kind || !UNDER_NAME_LABELS.some((re) => re.test(`${name}: Qz7wPq`))) continue;
      const from = m.index + (m[0].startsWith("\n") ? 1 : 0);
      for (const line of linesUnderName(text, m)) {
        const read = UNDER_NAME_KEYS.some((row) => row.reads.test(line.key));
        if (!read || /^[\w.-]{1,60}:(?:\s|$)/.test(line.rest)) continue;
        const found = valueAt(text, line.restAt);
        if (!found) continue;
        const record = settingRecord(text, { name, ...found, from, shape: "yaml-under", labelPart: `${name}: ` });
        records.push(name === m[2] ? record : { ...record, camelName: m[2] });
      }
    }
    return records;
  }

  // ---------- Reading every setting ----------

  // Spaced words are a passphrase only as the snake_case reader reads one.
  // So "paste your key here" stays a sentence.
  function realPassphraseValue(value) {
    const phrase = PASSPHRASE.exec(value);
    return Boolean(phrase) && realPassphrase(phrase[1]);
  }

  // ── Every setting read by its name ──
  const settingKind = ({ name }) => readName(name, PAIR).kind;
  // These structural finders see a camelCase label in common config markup. The name table alone decides what it says.
  // Check the name before reading a value, since prose often has commas and colons.
  const CAMEL_SECRET_SETTING_NAME = String.raw`(?=[A-Za-z0-9]{0,60}(?:${SECRET_WORD_ANYWHERE.source})[A-Za-z0-9]{0,60}[^\S\r\n]*:)`;
  const CAMEL_YAML_SETTING = new RegExp(
    String.raw`(?:^|\n|[{,])[^\S\r\n]*${CAMEL_SECRET_SETTING_NAME}([A-Za-z][A-Za-z0-9]{1,59})[^\S\r\n]*:[^\S\r\n]*([^\r\n]{1,256})`,
    "gi",
  );
  // A camelCase setting inside a line: in a sentence, in inline code, or as a .env or properties line ("Set
  // `dbPassword: …` in the config", dbPassword=…, app.dbPassword=…). The name follows a space, a backtick, a tag's ">"
  // or the line's start, after up to three dotted words. It's set with ":", or with "=" and no space before it, as a
  // .env line writes it. Code's "name = value" and "name := value" are left to the code readers, so a spaced "=" is
  // read only in a sentence (spacedSetInSentence).
  const CAMEL_INLINE_SETTING_NAME = String.raw`(?=[A-Za-z0-9]{0,60}(?:${SECRET_WORD_ANYWHERE.source})[A-Za-z0-9]{0,60}[^\S\r\n]*[:=])`;
  const CAMEL_INLINE_SET = String.raw`([^\S\r\n]*:|=|[^\S\r\n]+=(?=[^\S\r\n]))`;
  const CAMEL_INLINE_SETTING = new RegExp(
    String.raw`(?<![^\s\x60>])(?:[A-Za-z][\w-]{0,30}\.){0,3}${CAMEL_INLINE_SETTING_NAME}([A-Za-z][A-Za-z0-9]{1,59})${CAMEL_INLINE_SET}(?=([^\r\n]{1,256}))`,
    "gi",
  );
  // A spaced "=" in a sentence: words and a space before the name on its line ("we use dbPassword = … and it works"),
  // and an unquoted value. Code sets a quoted string or a call, or starts its line with the name.
  function spacedSetInSentence(text, nameAt, raw) {
    if (/^[^\S\r\n]*["'\x60]/.test(raw)) return false;
    // Only the few characters before the name count, so a long line isn't read again for each setting on it.
    const before = text.slice(Math.max(0, nameAt - 8), nameAt);
    return /[A-Za-z][^\S\r\n]+$/.test(before);
  }
  // A YAML list item ("- dbPassword: …") is read with the list's other settings, not as a line of its own.
  const LIST_ITEM_BEFORE = /(?:^|\n)[^\S\r\n]*-[^\S\r\n]+$/;
  const UUID_VALUE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const CAMEL_JSON_SETTING = /"([A-Za-z][A-Za-z0-9]{1,59})"[^\S\r\n]*:[^\S\r\n]*"([^"\r\n]{1,256})"/g;
  const CAMEL_XML_SETTING = /<([A-Za-z][A-Za-z0-9]{1,59})>([^<]{1,256}?)<\/\1>/g;
  // The password and key checks both read the same text's settings, so the last text's list is kept.
  let lastSettingsText = null;
  let lastSettings = null;
  function namedSettings(text) {
    if (text !== lastSettingsText) {
      lastSettings = readSettingsByName(text);
      lastSettingsText = text;
    }
    return lastSettings;
  }
  function readSettingsByName(text) {
    const out = [];
    // `at` is where the value starts: `tail` characters before the match's end.
    const push = (m, shape, name, value, tail) => {
      const at = m.index + m[0].length - tail;
      const record = settingRecord(text, { name, value, at, shape, from: m.index, labelPart: text.slice(m.index, at) });
      const kind = settingKind(record);
      if (kind) out.push({ kind, value, record });
    };
    for (const m of text.matchAll(SETTING_CALL)) push(m, "call", m[2], m[4], m[4].length + 1);
    for (const m of text.matchAll(ATTR_PAIR)) push(m, "attribute", m[2], m[4], m[4].length + 1);
    for (const m of text.matchAll(HCL_DEFAULT)) push(m, "hcl-default", m[1], m[2], m[2].length + 1);
    // A PEM key under "private_key: |" is the private key kind's, whole.
    for (const m of text.matchAll(YAML_BLOCK)) {
      if (m[3].length > m[1].length && !m[4].startsWith("-----")) push(m, "yaml-block", m[2], m[4].trim(), m[4].length);
    }
    // A config repeats its names, so each name's reading is kept unless a row that reads the value could answer.
    const readings = new Map();
    // Whether a reading is about the secret rather than holding it, worked out once for each reading.
    const abouts = new WeakMap();
    const readsAbout = (reading) => {
      if (!abouts.has(reading)) abouts.set(reading, Boolean(reading.about));
      return abouts.get(reading);
    };
    // A name a value row reads is kept with its value too, so a line of the same settings reads each pair once.
    const camelReading = (name, role, value) => {
      const key = `${role}\n${name}`;
      if (readings.has(key)) return readings.get(key);
      const valueKey = `${key}\n${value}`;
      if (readings.has(valueKey)) return readings.get(valueKey);
      const reading = readName(name, role, value);
      const readAs = name.split(NAME_SPLIT).filter(Boolean).join("_");
      const valueRead = VALUE_ROWS.some((r) => r.role === role && r.shape.test(readAs));
      readings.set(valueRead ? valueKey : key, reading);
      return reading;
    };
    // The camelCase reader's checks on a value under a camelCase name, the same on the name's own line and one level
    // under it. Gives the name's reading, or null when the value isn't read.
    const camelValueReading = (
      name,
      value,
      at,
      role = CAMEL_PAIR,
      asKind,
      allowShortRandom = false,
      allowRandomKey = true,
      inline = false,
    ) => {
      if (!camelSecretName(name)) return null;
      if (role === CAMEL_XML_PAIR && /[/:.]/.test(value)) return null;
      let named = camelReading(name, role, value);
      if (!named.kind && role === CAMEL_XML_PAIR) named = camelReading(name, CAMEL_PAIR, value);
      if (!named.kind || readsAbout(named)) return null;
      const reading = asKind ? { ...named, kind: asKind } : named;
      // A token's storage key holding a stored name (accessTokenKey: app:authToken), as its twin's label reads it.
      const readAs = name.split(NAME_SPLIT).filter(Boolean).join("_");
      if (storageKeyName({ storageKey: STORAGE_KEY_NAME.test(readAs) }, value.trim())) return null;
      // A key name's path, like privateKey: ./certs/server.pem, names the file the key is in.
      if (reading.kind === "key" && looksLikePath({ value }) && !twinIsSecretLabel(name)) return null;
      // A quoted sentence is a message or a hint, as the snake_case label reader reads one ("use the one from the
      // vault").
      const first = /^[^\s"',;]+/.exec(value);
      if (
        role === CAMEL_PAIR &&
        first &&
        /^[^\S\r\n]+\S/.test(value.slice(first[0].length)) &&
        !realPassphraseValue(value)
      ) {
        if (wholeValue(text, at, first[0]) === first[0]) return null;
      }
      // A value right after a quote or an XML tag's ">" is a plain string, where YAML reads no alias.
      const quoted = /["'>]/.test(text[at - 1] || "");
      // A path, a time or a name's base64 says where the secret is kept. In XML a password's tag can hold a
      // hex password, so only a key's tag reads a hash or a UUID as an id. A PascalCase name's own line is
      // read only through its labels, so it's read like a value in a line here.
      const tagged = role === CAMEL_XML_PAIR || /^[A-Z]/.test(name);
      const ids = inline || (tagged && reading.kind !== "password");
      if (camelValuePoints(value, inline || tagged, ids, letterKeysFor(tagged, inline))) return null;
      const keyNamesSomething = (part) =>
        camelKeyNamesSomething(name, part) || (camelValueNamesSomething(part, "key") && !looksRandomLetters(part));
      // A whole UUID, with its suffix, or a generated key of joined parts is a key's shape, so it isn't cut
      // where a next line could start (…29CE-CB as …29CE-C and B, …-8KQX as …-8KQ and X).
      const keyShape = () => UUID_WITH_SUFFIX.test(value) || generatedJoinedValue(value);
      const cutAtNextLine = () => !keyShape() && pointsBeforeNextLine(value, keyNamesSomething);
      if (reading.kind === "key") {
        if (keyNamesSomething(value) || cutAtNextLine()) return null;
      }
      // Inside a line, a word and a year under a password's name is the weak password its snake_case twin reads
      // (Summer2024). On a config's own line it's more often a resource's name (OrdersDb2024).
      // Looked at only for a value about to be dropped, since most values aren't.
      const weakWordAndYear = () =>
        inline && reading.kind === "password" && endsInDigit(value) && camelInlineWeakWordAndYear(name, value);
      if (reading.kind === "password" && camelValueNamesSomething(value) && !weakWordAndYear()) return null;
      const lacksShape = camelPasswordLacksShape(reading.kind, value, quoted, allowShortRandom, allowRandomKey);
      if (lacksShape && !weakWordAndYear()) return null;
      if (!camelValueCouldBeRead(text, name, reading.kind, value, at)) return null;
      return reading;
    };
    // How a lone part of small letters after a drive letter is read (LETTER_KEYS).
    function letterKeysFor(tagged, inline) {
      if (tagged) return LETTER_KEYS.none;
      return inline ? LETTER_KEYS.random : LETTER_KEYS.long;
    }
    const endsInDigit = (value) => value.length > 0 && value[value.length - 1] >= "0" && value[value.length - 1] <= "9";
    const pushCamel = (
      shape,
      name,
      value,
      at,
      from,
      role = CAMEL_PAIR,
      allowShortRandom = false,
      allowRandomKey = true,
      asKind = undefined,
    ) => {
      const inline = shape === "camel-inline";
      const reading = camelValueReading(name, value, at, role, asKind, allowShortRandom, allowRandomKey, inline);
      if (!reading) return;
      // Looked at last, so only a value that would be flagged is read for it.
      if (inline && camelInlineAboutTheSecret(name, value, text, at)) return;
      const record = settingRecord(text, { name, value, at, shape, from, labelPart: text.slice(from, at) });
      if (labelledNotSecret(record)) return;
      out.push({ kind: reading.kind, value, record, camel: true });
    };
    // A value under a camelCase or PascalCase name is read only when the camelCase reader would read it on the name's
    // own line, with the name's reading or, where its snake_case twin is a password's name (apiSecret), as a
    // password. A PascalCase name's own line (DbPassword:) is read only through its labels, so under one the value
    // also needs a password's shape: a digit and a password's mark, or a random key in mixed case. A KMS key id or a
    // commit hash under SecretKmsKey or SourceToken is neither.
    const underCamelReads = (name, value, at, kind) => {
      // One level under its name (value: <uuid>), a UUID is a resource's id more often than its key.
      // Under a name that ends in Key, Token or Secret (apiKey, authToken, webhookSecret) it can be
      // the key, since some services' keys are UUIDs.
      if (UUID_VALUE.test(value) && !/(?:Key|Token|Secret)$/.test(name)) return false;
      const camel = name[0].toLowerCase() + name.slice(1);
      const kinds = kind === "password" ? [undefined, kind] : [undefined];
      if (!kinds.some((k) => camelValueReading(camel, value, at, CAMEL_PAIR, k))) return false;
      return camel === name || pascalPasswordShape(value);
    };
    // A value one level under its name is judged by the checks its snake_case twin's own line uses: a lookup name
    // (next_token, s3_key) stays a lookup, and the value is read only when it's shaped like a password or a key under
    // the name's role (roleNameValueReads). A path, a link or joined words under the name say where the secret is kept
    // as often as they hold it, and under a name that points at a secret (password_ref, existing_secret) so does a
    // capitalised name with a number. Under a camelCase or PascalCase name (SecretKmsKey, PasswordRef, clientSecret)
    // the camelCase reader's checks for that name's own line have to read the value too.
    for (const record of settingsUnderName(text)) {
      const { name, value, camelName } = record;
      if (underNameLookup(name, value)) continue;
      const kind = settingKind(record);
      if (camelName) {
        if (!underCamelReads(camelName, value, record.at, kind)) continue;
      }
      if (
        !roleNameValueReads(value, underNameRole(name)) &&
        !(camelName && kind === "password" && camelPasswordHasSimpleDigits(value))
      ) {
        continue;
      }
      if (kind && !labelledNotSecret(record)) out.push({ kind, value, record });
    }
    // A camelCase name's value on its own line, read from `raw`, the rest of the line after the name's ":" or "=".
    const readCamelLine = (m, name, raw, shape, rawAt = m.index + m[0].length - raw.length) => {
      if (!camelSecretName(name)) return;
      if (raw.trimStart().startsWith("=") || /[,;]$/.test(raw.trimEnd())) return;
      const comment = raw.trimStart().startsWith("#");
      const content = comment ? raw.trimStart().slice(1) : raw;
      const trimmed = content.trimStart();
      const leading = content.length - trimmed.length;
      const quote = QUOTE_CLOSE[trimmed[0]];
      const commentStart = comment ? raw.indexOf("#") + 1 : 0;
      const at = rawAt + commentStart + leading + (quote ? 1 : 0);
      // Unquoted, the value is its first word, read on as the snake_case label reader reads it, so a sentence or a
      // type after the name ("set this in the dashboard first", "string | null") isn't taken whole.
      const phrase = !quote && PASSPHRASE.exec(trimmed);
      const rawValue = quote
        ? trimmed.slice(1).split(quote, 1)[0]
        : phrase
          ? phrase[1]
          : (/^[^\s"',;{}]+/.exec(trimmed) || [""])[0];
      if (!rawValue || /^!/.test(rawValue) || /^\$\{/.test(rawValue)) return;
      if (shape === "camel-inline") {
        readCamelInline(name, rawValue, at, m.index + m[0].indexOf(name), Boolean(quote));
        return;
      }
      const value = wholeValue(text, at, rawValue);
      // After a comma the name sits inside a sentence or a list ("In review, dbPassword: SHA256 should be stronger"),
      // so it's read the way a sentence's setting is.
      if (m[0].startsWith(",") && camelInlineAboutTheSecret(name, value, text, at)) return;
      const from = m.index + m[0].indexOf(name);
      pushCamel(shape, name, value, at, from, CAMEL_PAIR, true, true, kindAs(shape, name));
    };
    // Inside a line, inline code or a tag ends the value at its closing backtick or "</" (`dbPassword: …` in the
    // config, <code>dbPassword: …</code>).
    const readCamelInline = (name, rawValue, at, from, quoted) => {
      const unquoted = quoted ? rawValue : beforeCodeEnd(rawValue);
      if (!unquoted) return;
      const value = unquoted === rawValue ? wholeValue(text, at, rawValue) : unquoted;
      // Shorter than any password the readers take, so the name's checks aren't run for it.
      if (value.length < 4 || camelInlineValueNamesSomething(value)) return;
      pushCamel("camel-inline", name, value, at, from, CAMEL_PAIR, true, true, kindAs("camel-inline", name));
    };
    // The value before a closing backtick or "</", found without a pattern, since it runs for every setting.
    const beforeCodeEnd = (rawValue) => {
      const ends = [rawValue.indexOf("\x60"), rawValue.indexOf("</")].filter((at) => at >= 0);
      return ends.length ? rawValue.slice(0, Math.min(...ends)) : rawValue;
    };
    // Inside a line, a name is read with the kind its snake_case twin's label gives there: client_secret is a key's
    // label, billing_secret a password's.
    const inlineKinds = new Map();
    const kindAs = (shape, name) => {
      if (shape !== "camel-inline") return undefined;
      if (!inlineKinds.has(name)) inlineKinds.set(name, inlineKind(name));
      return inlineKinds.get(name);
    };
    const inlineKind = (name) => {
      if (twinIsKeyLabel(name)) return "key";
      if (twinIsSecretLabel(name)) return "password";
      return undefined;
    };
    const yamlNames = new Set();
    for (const m of text.matchAll(CAMEL_YAML_SETTING)) {
      yamlNames.add(m.index + m[0].indexOf(m[1]));
      readCamelLine(m, m[1], m[2], "camel-yaml");
    }
    for (const m of text.matchAll(CAMEL_INLINE_SETTING)) {
      const [, name, set, raw] = m;
      // The rest of the line is looked at, not taken, so a second setting on it is read too.
      const nameAt = m.index + m[0].length - set.length - name.length;
      if (yamlNames.has(nameAt) || LIST_ITEM_BEFORE.test(text.slice(Math.max(0, m.index - 80), m.index))) continue;
      if (set.length > 1 && set.endsWith("=") && !spacedSetInSentence(text, nameAt, raw)) continue;
      readCamelLine(m, name, raw, "camel-inline", m.index + m[0].length);
    }
    for (const m of text.matchAll(CAMEL_JSON_SETTING)) {
      const value = m[2];
      const at = m.index + m[0].lastIndexOf(value);
      pushCamel("camel-json", m[1], value, at, m.index, CAMEL_PAIR, true);
    }
    for (const m of text.matchAll(CAMEL_XML_SETTING)) {
      const raw = m[2];
      const value = raw.trim();
      if (!value) continue;
      const at = m.index + m[0].indexOf(raw) + raw.indexOf(value);
      pushCamel("camel-xml", m[1], value, at, m.index, CAMEL_XML_PAIR, true, /^dbpassword$/i.test(m[1]));
    }
    return out;
  }

  globalThis.ClotrInternal = { ...globalThis.ClotrInternal, namedSettings };
})();
