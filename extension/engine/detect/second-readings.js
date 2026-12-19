// Second readings of a cleaned text: phone-keyboard dots and JSON or log escapes as spaces, and a key wrapped
// over lines joined back up. detect.js runs the rules over these too.
(() => {
  "use strict";

  // ---------- A phone keyboard's dot ----------
  // On a phone, two spaces turn into ". ", so "driver’s. license L8426037" gets a dot it never had. The text is read
  // again with those dots as spaces (same length). A find may not span a dot or start with the next sentence's first
  // word, so "I changed my password. Thanks!" doesn't catch "Thanks".
  const PHONE_DOT = /(?<=\p{L})\. (?=\S)(\p{Lu}\p{Ll}*(?![\p{L}\p{N}]))?/gu;
  // After "is", "was", "es" or "era" the next word reads lowercase ("my password is. Sunshine" → "is  sunshine") and
  // gets its capital back in the find. In a question ("I forgot what my password is. Thanks!") the dot stays.
  const AFTER_IS = /(?<![\p{L}])(?:is|was|es|era)$/iu;
  const ASKS = /(?<![\p{L}])(?:what|whatever|where|who|whose|which|how|why|when)(?![\p{L}])[^.!?\n]*$/iu;
  function withoutPhoneDots(clean) {
    if (!clean.includes(". ")) return null;
    const firstWords = new Set();
    const lowered = new Set();
    const text = clean.replace(PHONE_DOT, (dot, word, at) => {
      const before = clean.slice(Math.max(0, at - 60), at);
      const afterIs = AFTER_IS.test(before);
      if (afterIs && ASKS.test(before)) return dot;
      if (!word) return "  ";
      const lower = word.toLowerCase();
      if (afterIs && lower.length === word.length) {
        lowered.add(lower);
        return `  ${lower}`;
      }
      firstWords.add(word);
      return `  ${word}`;
    });
    return text === clean ? null : { text, firstWords, lowered };
  }

  // ---------- A JSON or log escape ----------
  // JSON and logs write a line break or tab as \n, \r or \t, so "\nAKIA…" reads as "nAKIA…". The second reading turns
  // each escape into spaces (a JSON string's \n is already a real break, from cleanText).
  // A log holding JSON escapes the backslash again ("\\nAKIA…"). Matching from a run's first backslash keeps it linear.
  const ESCAPED_BREAK = /(?<!\\)\\+[nrt]/g;
  function secondReading(clean) {
    const dots = withoutPhoneDots(clean);
    const base = dots ? dots.text : clean;
    const text = base.includes("\\") ? base.replace(ESCAPED_BREAK, (escape) => " ".repeat(escape.length)) : base;
    if (text === base) return dots;
    return { firstWords: new Set(), lowered: new Set(), ...dots, text };
  }

  // ---------- A key wrapped across lines ----------
  // Wrapped values are short, so skip huge runs and cap how many get a second scan.
  const MAX_JOINED_TOKEN = 4096;
  const MAX_JOINED_RUNS = 300;
  const MAX_WORD_TAIL_READS = 32;
  // A letter, a digit, or one of _ . / + = -, the characters a key is made of.
  const isTokenCode = (code) =>
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 95 ||
    code === 46 ||
    code === 47 ||
    code === 43 ||
    code === 61 ||
    code === 45;

  // A chat box that keeps each line as its own paragraph (ProseMirror, Lexical) reads back a blank line between
  // the lines of a pasted key, so one blank line counts as the same break. Returns where the next line starts.
  function afterBreak(clean, newline) {
    let next = newline + 1;
    if (clean.charCodeAt(next) === 13 && clean.charCodeAt(next + 1) === 10) next++;
    return clean.charCodeAt(next) === 10 ? next + 1 : newline + 1;
  }

  // A wrapped key's next line can start with an indent, a tab or an email's "> " (or "> > " in a reply to a
  // reply). Returns where that line's own text starts, or `lineStart` when it has none.
  const MAX_LINE_PREFIX = 64;
  function linePrefixEnd(clean, lineStart) {
    let at = lineStart;
    while (at - lineStart < MAX_LINE_PREFIX) {
      const code = clean.charCodeAt(at);
      if (code !== 32 && code !== 9 && code !== 62) break;
      at++;
    }
    return at;
  }
  // What may follow the last part of a wrapped key on its line: a closing quote, bracket or comma, or nothing.
  // A part followed by "(", ":", "[" or "{" is code or a label, like "console.log(x)" or "region: eu".
  const CODE_AFTER = /[([{:]/;
  // A line that starts with a UUID, a date or a "name=value" is the person's own, not the rest of a key above it.
  const NOT_KEY_REST = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d\d-\d\d|[^=]+=[^=])/i;
  const LINE_REST = /["'`]?[,;)\]}]*\.?[ \t]*(?:\r?\n|$)/y;
  function restOfLineIsClosing(clean, at) {
    LINE_REST.lastIndex = at;
    return LINE_REST.test(clean);
  }

  // ---------- YAML blocks ----------
  // YAML literal and folded scalars indent every content line. Keep that indentation in the source map, but omit
  // it from the joined reading so a wrapped value can still match its provider rule.
  function yamlLiteralBlockLines(clean) {
    if (!clean.includes("\n") || !clean.includes(":") || !/[|>]/.test(clean)) return null;
    const headerPattern = /:[ \t]*[|>][+-]?[1-9]?[+-]?[ \t]*(?:#[^\r\n]*)?\r?$/m;
    if (!headerPattern.test(clean)) return null;

    const lines = new Map();
    let block = null;
    for (let lineStart = 0; lineStart < clean.length;) {
      let lineEnd = clean.indexOf("\n", lineStart);
      if (lineEnd < 0) lineEnd = clean.length;
      let contentEnd = lineEnd;
      if (contentEnd > lineStart && clean.charCodeAt(contentEnd - 1) === 13) contentEnd--;
      let firstText = lineStart;
      while (firstText < contentEnd && clean.charCodeAt(firstText) === 32) firstText++;
      const indent = firstText - lineStart;
      const blank = firstText === contentEnd;

      if (block && !blank) {
        // The block's first line of text sets its indent: the header's own number, or that line's indent.
        if (block.contentIndent === null && indent > block.parentIndent) {
          const contentIndent = block.explicitIndent === null ? indent : block.parentIndent + block.explicitIndent;
          if (indent >= contentIndent) block.contentIndent = contentIndent;
        }
        // A line indented less than the block's text ends the block.
        if (block.contentIndent === null || indent < block.contentIndent) {
          block = null;
        } else {
          const line = { contentStart: lineStart + block.contentIndent, block };
          lines.set(lineStart, line);
          lines.set(line.contentStart, line);
        }
      }

      if (!block && !blank) {
        const header = /^([^:]+):[ \t]*[|>]([+-]?[1-9]?[+-]?)[ \t]*(?:#[^\r\n]*)?$/.exec(
          clean.slice(firstText, contentEnd),
        );
        if (header) {
          const explicitIndent = /[1-9]/.exec(header[2])?.[0];
          const label = header[1].replace(/^['"]|['"]$/g, "");
          block = {
            parentIndent: indent,
            explicitIndent: explicitIndent === undefined ? null : Number(explicitIndent),
            contentIndent: null,
            sensitive: /(?:credential|secret|token|api[_. -]?key|password|private[_. -]?key)/i.test(label),
          };
        }
      }

      if (lineEnd === clean.length) break;
      lineStart = lineEnd + 1;
    }
    return lines.size ? lines : null;
  }

  function yamlContentLine(yamlLines, lineStart) {
    return yamlLines?.get(lineStart) || null;
  }

  // The start of a key whose own shape says what it is, so even a short first line of it is worth joining. An
  // email's quoted-printable "=" ending one of those lines is its soft break, not base64 padding.
  // pieced-keys.js reads this pattern's source as its list of prefixes, so the list stays in one group.
  const KEY_START = new RegExp(
    String.raw`^(?:AKIA|ASIA|gh[pousr]_|github_pat_|glpat-|sk-|[sr]k_(?:live|test)_|xox[abpors]-|AIza|hf_|npm_|` +
      String.raw`GOCSPX-|ya29\.|dckr_(?:pat|oat)_|sbp_|lsv2_|pcsk_|ntn_|gsk_|CFPAT-|pscale_|nvapi-|figd_|bkua_|` +
      String.raw`napi_|xkeysib-|sq0c[a-z]{2}-|dp\.(?:ct|pt|st|sa)\.)`,
  );
  // Where the word before a line break ends: a shell's "\" carrying a line on, or a soft "=" after a key's start,
  // belongs to the break.
  function wordEnd(clean, lineStart, lineEnd) {
    const BACKSLASH = 92;
    const EQUALS = 61;
    const mark = clean.charCodeAt(lineEnd - 1);
    if (mark !== BACKSLASH && mark !== EQUALS) return lineEnd;
    let start = lineEnd - 1;
    while (start > lineStart && isTokenCode(clean.charCodeAt(start - 1))) start--;
    if (mark === EQUALS) return KEY_START.test(clean.slice(start, lineEnd - 1)) ? lineEnd - 1 : lineEnd;
    return start < lineEnd - 1 ? lineEnd - 1 : lineEnd;
  }

  // Whether any line break sits between two key characters, the way a wrapped key's would.
  function hasTokenLineBreak(clean, yamlLines) {
    for (let newline = clean.indexOf("\n"); newline >= 0; newline = clean.indexOf("\n", newline + 1)) {
      let before = newline - 1;
      if (before >= 0 && clean.charCodeAt(before) === 13) before--;
      if (before > 0 && clean.charCodeAt(before) === 92) before--;
      const afterBreakStart = afterBreak(clean, newline);
      const after = yamlContentLine(yamlLines, afterBreakStart)?.contentStart ?? linePrefixEnd(clean, afterBreakStart);
      if (
        before >= 0 &&
        after < clean.length &&
        isTokenCode(clean.charCodeAt(before)) &&
        isTokenCode(clean.charCodeAt(after))
      ) {
        return true;
      }
    }
    return false;
  }

  // A short line under a wrapped value that reads as a word, like "Thanks" or "done.".
  const TAIL_WORD = /^[A-Z]?[a-z]+\.*$/;
  // Kinds read from a label or a value's general shape rather than a provider's own prefix.
  const LABEL_KINDS = new Set(["password", "service_token"]);

  // ---------- The joined reading ----------
  // Keep the removed line breaks in the source positions so Cover it can replace the exact pasted span.
  // A key's own start inside a part, at its start or after a label's "=" or ":", like "GITHUB_TOKEN=ghp_…".
  const KEY_START_IN_PART = new RegExp(`(?:^|[^A-Za-z0-9])${KEY_START.source.slice(1)}`);
  // Every key start in a part, found where it begins, so the last one can be read on its own.
  const KEY_STARTS_IN_PART = new RegExp(`(?<![A-Za-z0-9])${KEY_START.source.slice(1)}`, "g");

  // ---------- Whether a line already ends in a whole key ----------
  // A line can end in a whole key, like a full AWS key, and the next line start a new one.
  // Or it can end in a key's first half, and the rest under it happens to start "AKIA" or "npm_".
  // Only the rule table can tell those apart, so the line's last key is read against it, exactly and whole.
  const { PATTERNS } = globalThis.Clotr;
  let keyKinds = null;

  function keyKindsOnce() {
    if (keyKinds) return keyKinds;
    keyKinds = PATTERNS.filter(
      (pattern) => pattern.secret && pattern.group === "credentials" && !LABEL_KINDS.has(pattern.id),
    );
    return keyKinds;
  }

  function foundIn(pattern, text) {
    return pattern.find ? pattern.find(text) : text.match(pattern.regex) || [];
  }

  function isWholeKey(key) {
    for (const pattern of keyKindsOnce()) {
      if (foundIn(pattern, key).includes(key) && (!pattern.validate || pattern.validate(key))) return true;
    }
    return false;
  }

  // Whether a whole key's kind still reads it whole with the next line's first character on its end.
  // A fixed-length key can't take one more, while "sk_live_…" goes on in the same letters.
  function takesNextCharacter(key, nextPart) {
    const longer = key + nextPart[0];
    for (const pattern of keyKindsOnce()) {
      if (foundIn(pattern, longer).includes(longer)) return true;
    }
    return false;
  }

  // Whether a line's last part holds a key the next line's part goes on, so that part is the key's rest.
  // A key with no fixed length, like "sk_live_…", is already whole on its first line.
  // It still goes on when the next part carries on its letters with no separator between them.
  function endsInHalfKey(part, nextPart) {
    let lastStart = -1;
    for (const match of part.matchAll(KEY_STARTS_IN_PART)) lastStart = match.index;
    if (lastStart < 0) return false;
    const key = part.slice(lastStart);
    if (!isWholeKey(key)) return true;
    return takesNextCharacter(key, nextPart);
  }

  // A run's text so far, its lines put together, so a key that started lines above is read whole.
  function runText(clean, run, leftStart, lineEnd) {
    if (!run?.breaks) return clean.slice(leftStart, lineEnd);
    const first = run.breaks[0];
    const parts = [clean.slice(first.leftStart, first.leftEnd)];
    for (const boundary of run.breaks) parts.push(clean.slice(boundary.rightStart, boundary.rightEnd));
    return parts.join("");
  }

  function withoutTokenLineBreaks(clean, jsonBreaks, yamlLines) {
    const joined = [];
    let current = null;
    // Runs that hold a key's own start are counted apart from the rest.
    // So a long log whose lines each end in an ID can't use up the runs before a key below it.
    const runsKept = { plain: 0, keyed: 0 };
    const keepCurrent = () => {
      if (current?.breaks) {
        for (const at of current.breaks) joined.push(at);
        runsKept[current.keyed ? "keyed" : "plain"]++;
      }
      current = null;
    };
    let lineStart = 0;
    for (let newline = clean.indexOf("\n"); newline >= 0; newline = clean.indexOf("\n", newline + 1)) {
      const fromJson = Boolean(jsonBreaks?.has(newline));
      const currentYamlLine = yamlContentLine(yamlLines, lineStart);
      const currentStart = currentYamlLine?.contentStart ?? lineStart;
      let lineEnd = newline;
      if (lineEnd > lineStart && clean.charCodeAt(lineEnd - 1) === 13) lineEnd--;
      lineEnd = wordEnd(clean, currentStart, lineEnd);
      let leftStart = lineEnd;
      while (leftStart > currentStart && isTokenCode(clean.charCodeAt(leftStart - 1))) leftStart--;
      const afterBreakStart = afterBreak(clean, newline);
      const nextYamlLine = yamlContentLine(yamlLines, afterBreakStart);
      const sameYamlBlock = currentYamlLine && nextYamlLine && currentYamlLine.block === nextYamlLine.block;
      // An indented or "> "-quoted next line: its prefix stays out of the joined reading.
      const prefixEnd = sameYamlBlock ? afterBreakStart : linePrefixEnd(clean, afterBreakStart);
      const prefix = clean.slice(afterBreakStart, prefixEnd);
      const rightStart = sameYamlBlock ? nextYamlLine.contentStart : prefixEnd;
      let rightEnd = rightStart;
      while (rightEnd < clean.length && isTokenCode(clean.charCodeAt(rightEnd))) rightEnd++;
      const leftLength = lineEnd - leftStart;
      const rightLength = rightEnd - rightStart;
      // A key's next part under the same indent or quote is that whole line, and every later part sits under the
      // same prefix too, so indented code like "foo\n    bar()" or a quoted "region: eu" never joins.
      // A part of 8 or more followed by a space can be a key's rest too, like a split ID before its pair's next name.
      const rightWhole =
        rightLength > 0 &&
        (restOfLineIsClosing(clean, rightEnd) || (rightLength >= 8 && /[ \t]/.test(clean[rightEnd] || "")));
      const sensitiveYamlWrap =
        sameYamlBlock && currentYamlLine.block.sensitive && lineEnd - currentStart >= 16 && leftLength >= 8;
      // "B=2" or "X=1" on the next line is an assignment too, while a base64 value's last line can be just "Q==".
      const continuationAssignment = /^[A-Z](?:[A-Z0-9_]{1,39}=|=[^=\s])/.test(
        clean.slice(rightStart, rightStart + 42),
      );
      const splitAssignmentLabel =
        sensitiveYamlWrap &&
        continuationAssignment &&
        (clean.charCodeAt(lineEnd - 1) === 95 || /^TWILIO_[A-Z0-9_]+$/.test(clean.slice(leftStart, lineEnd)));
      const assignment = continuationAssignment && !splitAssignmentLabel;
      // A wrap goes on from a whole line, but a short line ends it.
      const runGoesOn = current && !current.tail && current.rightStart === leftStart && current.rightEnd === lineEnd;
      const continues = runGoesOn && current.prefix === prefix;
      const prefixFits = (!prefix || rightWhole) && (!runGoesOn || continues);
      // A JSON string's \n right after its value's first few characters, like {"secret":"AK\nIA…"} or a connection
      // string's "postgres\n://…", splits that one value, since no space sits between the opening quote and the
      // break, nor right after it. Each line is walked back only as far as its own start.
      let firstLine = leftStart;
      while (firstLine > lineStart && !/[\s"]/.test(clean[firstLine - 1])) firstLine--;
      const valueStart =
        fromJson && lineEnd > firstLine && clean.charCodeAt(firstLine - 1) === 34 && /[^\s"]/.test(clean[rightStart]);
      // A line can end on a key's own start alone, like "ghp_" or "AKIA", with the rest of the key under it.
      const leftLong =
        leftLength >= 16 ||
        (leftLength >= 8 && sensitiveYamlWrap) ||
        (leftLength >= 3 && KEY_START.test(clean.slice(leftStart, lineEnd)));
      // A next line that starts with a key's prefix starts a new key under a whole key or a long ID.
      // Under half a key, the next line is its rest, whatever it starts with.
      // A run that goes on is read from its first line, so a key's third line is read with the two above it.
      const startsNewKey =
        rightLength > 0 &&
        !valueStart &&
        KEY_START.test(clean.slice(rightStart, rightEnd)) &&
        !endsInHalfKey(runText(clean, continues && current, leftStart, lineEnd), clean.slice(rightStart, rightEnd));
      const eligible =
        (leftLong || continues || valueStart) &&
        (rightLength > 0 || valueStart) &&
        !assignment &&
        !startsNewKey &&
        prefixFits;
      const nextLineStart = eligible && (sameYamlBlock || prefix) ? rightStart : afterBreakStart;
      newline = nextLineStart - 1;
      // A next line under 8 characters is either a wrapped value's last bit or the next word, like the "Thanks"
      // under a key, so it joins only as a tail, which detect() keeps when the value needs it.
      const tail = rightLength < 8;
      const boundary = {
        newline,
        separatorStart: lineEnd,
        leftStart,
        leftEnd: lineEnd,
        rightStart,
        rightEnd,
        rightLength,
        tail,
        // Whether the next line's part could be the rest of a key: long enough, the whole of its line or closed by
        // a quote or bracket, and not shaped like a UUID, a date or an assignment. A JSON value split near its
        // start is one value, whatever its second line holds.
        keyRest:
          valueStart ||
          (rightLength >= 8 &&
            !CODE_AFTER.test(clean[rightEnd] || "") &&
            !NOT_KEY_REST.test(clean.slice(rightStart, rightEnd))),
      };

      if (eligible) {
        if (!continues) {
          keepCurrent();
          const size = Math.min(MAX_JOINED_TOKEN + 1, leftLength + rightLength);
          const keyed = KEY_START_IN_PART.test(clean.slice(leftStart, lineEnd));
          const runsLeft = runsKept[keyed ? "keyed" : "plain"] < MAX_JOINED_RUNS;
          current = {
            rightStart,
            rightEnd,
            size,
            tail,
            prefix,
            keyed,
            breaks: runsLeft && size <= MAX_JOINED_TOKEN ? [boundary] : null,
          };
        } else {
          current.tail = tail;
          current.rightStart = rightStart;
          current.rightEnd = rightEnd;
          current.size = Math.min(MAX_JOINED_TOKEN + 1, current.size + rightLength);
          if (current.breaks && current.size <= MAX_JOINED_TOKEN) current.breaks.push(boundary);
          else current.breaks = null;
        }
      } else {
        keepCurrent();
      }
      lineStart = nextLineStart;
    }
    keepCurrent();
    if (!joined.length) return null;

    const sourceStart = [];
    const sourceEnd = [];
    const breaks = [];
    const tails = new Map(); // where a tail break is → where its short line ends, both in the joined text
    const notKeyRest = new Set(); // breaks whose next line's part can't be the rest of a key
    const parts = [];
    let copiedThrough = 0;
    const copy = (from, to) => {
      parts.push(clean.slice(from, to));
      for (let i = from; i < to; i++) {
        sourceStart.push(i);
        sourceEnd.push(i + 1);
      }
    };
    for (const boundary of joined) {
      copy(copiedThrough, boundary.separatorStart);
      breaks.push(sourceStart.length);
      if (boundary.tail) tails.set(sourceStart.length, sourceStart.length + boundary.rightLength);
      if (!boundary.keyRest) notKeyRest.add(sourceStart.length);
      copiedThrough = boundary.newline + 1;
    }
    copy(copiedThrough, clean.length);
    return { text: parts.join(""), sourceStart, sourceEnd, breaks, tails, notKeyRest };
  }

  globalThis.ClotrInternal = {
    ...globalThis.ClotrInternal,
    PHONE_DOT,
    AFTER_IS,
    ASKS,
    secondReading,
    MAX_JOINED_TOKEN,
    MAX_WORD_TAIL_READS,
    isTokenCode,
    yamlLiteralBlockLines,
    KEY_START,
    hasTokenLineBreak,
    TAIL_WORD,
    LABEL_KINDS,
    withoutTokenLineBreaks,
  };
})();

// A last step after detect(): a setting named in camelCase or PascalCase is read again in snake_case.
// The label readers need "_" or "-" between a name's words, so `clientSecret: …` got past where
// `client_secret: …` is found. The step only adds. It never edits, re-sorts or drops what detect() found.
(() => {
  "use strict";

  const {
    camelValuePoints,
    camelValueNamesSomething,
    camelValueIsPlainWords,
    camelValueIsAppLine,
    camelPasswordLacksShape,
    pascalPasswordShape,
    HASH_DIGEST,
    looksRandomLetters,
    UUID_WITH_SUFFIX,
    LETTER_KEYS,
    camelInlineAboutTheSecret,
    LOOKUP_KEY_LABEL,
    lookupKeyHoldsCredential,
  } = globalThis.ClotrInternal;

  // ---------- Names ----------

  const SECRET_LAST_WORDS = new Set(["password", "passwd", "pwd", "passphrase", "secret", "token", "key"]);
  // Names that point at a secret or name one, never hold it: existingSecret, apiKeyRef, tokenId.
  const POINTER_NAME_WORDS = new Set(["existing", "ref", "refs", "reference", "id", "arn", "name"]);
  // A public key's name holds a value meant to be seen: publicKey, publishableKey, siteKey.
  const PUBLIC_NAME_WORDS = new Set(["public", "publishable", "site"]);
  const HUMP = /[a-z0-9][A-Z]/;
  const WORD_BREAK = /(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/;
  const NAME = String.raw`(?:[A-Za-z][\w-]{0,30}\.){0,3}[A-Za-z][A-Za-z0-9]{1,59}`;

  function lastPart(name) {
    return name.slice(name.lastIndexOf(".") + 1);
  }

  function nameWords(name) {
    return lastPart(name)
      .split(WORD_BREAK)
      .map((word) => word.toLowerCase());
  }

  function humpedSecretName(name) {
    if (!HUMP.test(lastPart(name))) return false;
    const words = nameWords(name);
    return words.length >= 2 && SECRET_LAST_WORDS.has(words[words.length - 1]);
  }

  // clientSecret → client_secret, app.clientSecret → app.client_secret.
  function snakeTwin(name) {
    const head = name.slice(0, name.lastIndexOf(".") + 1);
    return head + nameWords(name).join("_");
  }

  // ---------- Where a setting sits ----------
  // Each place is a pattern over one line, with groups for the name and the value.

  const QUOTED_VALUE = String.raw`(?<quote>["'])(?<value>(?:(?!\k<quote>).){1,256})\k<quote>`;
  const QUOTED_NAME = String.raw`(?<nameQuote>["'])(?<name>${NAME})\k<nameQuote>`;
  const PLACES = [
    // "name": "value" or 'name': 'value', as JSON and a Python dict write it.
    {
      quoted: true,
      pattern: new RegExp(String.raw`(?<![?:]\s*)${QUOTED_NAME}\s*:\s*${QUOTED_VALUE}`, "dg"),
    },
    // name: "value" as an object's entry, or name = "value" on its own line.
    {
      quoted: true,
      opensWithEntry: true,
      pattern: new RegExp(
        String.raw`(?:^|[{,]\s*|^\s*)(?<name>${NAME})\s*[:=]\s*${QUOTED_VALUE}\s*[,;]?\s*(?:\}\s*;?\s*)?$`,
        "dg",
      ),
    },
    // name=value, name: value or name = value alone on its line, with nothing after the value.
    {
      quoted: false,
      pattern: new RegExp(
        String.raw`^\s*(?:export\s+)?(?<name>${NAME})(?:=|\s*:\s+|\s+=\s+)(?<value>[^\s"',;{}()\[\]<>|]{4,256})\s*$`,
        "dg",
      ),
    },
  ];

  // ---------- Is this code? ----------
  // Asked only before adding, so "yes" means nothing is added. It can't take a find away.

  const CODE_LINE_START = new RegExp(
    String.raw`^\s*(?:\/\/|\/?\*|#|(?:export\s+)?` +
      String.raw`(?:const|let|var|type|interface|enum|class|function|return|import)\b|` +
      String.raw`this\.|(?:module\.)?exports\.)`,
  );
  const COMMENT_START = /^\s*(?:\/\/|\/?\*)/;
  // A bare word, a member chain, a number or a constant can be a variable, a type or a setting's default.
  const BARE_CODE_VALUE =
    /^(?:!{0,2}[A-Za-z_$][\w$]*(?:\??\.[\w$]+)*|[-+]?\d+(?:\.\d+)?|true|false|null|undefined|None|nil)$/;
  const LETTER_DIGIT_SWAP = /[A-Za-z](?=\d)|\d(?=[A-Za-z])/g;
  // A value that says where the secret is kept: a store's reference, a path, a link, a template or a lookup.
  const POINTER_VALUE = new RegExp(
    String.raw`^(?:[a-z][a-z0-9+]*:(?:\/\/)?[A-Za-z~./]` + // a link or a store: vault://, secret:name
      String.raw`|[~.]{0,2}\/` + // a path
      String.raw`|\$[{(A-Za-z]|\{\{|<|%\w+%|@[A-Z]` + // a template or a lookup
      String.raw`|arn:)`,
  );
  // Small words joined by "-" that end in a secret's word name a key in a store: signing-key, app1-creds.
  const KEY_NAME_VALUE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-(?:key|password|token|secret|creds|credentials)s?$/;
  // A spaced "=" with ";" ending the line is a statement that sets a variable.
  const SPACED_EQUALS = /\s=\s/;
  const ENDS_WITH_SEMICOLON = /;\s*$/;
  const HAS_BRACE = /[{}]/;
  const ALL_DIGITS = /^\d+$/;
  const RANDOM_LENGTH_MIN = 12;

  function looksRandom(value) {
    const swaps = value.match(LETTER_DIGIT_SWAP) || [];
    return swaps.length >= 3;
  }

  function valueWords(value) {
    return value
      .split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])/)
      .filter(Boolean)
      .map((word) => word.toLowerCase());
  }

  // Whether the value is the name written again: clientSecret: "client-secret".
  function valueRepeatsName(value, words) {
    const joinedName = words.join("");
    const joinedValue = value.toLowerCase().replace(/[^a-z0-9]/g, "");
    return joinedValue === joinedName || valueWords(value).join("") === joinedName;
  }

  // Whether the value holds the name's words in order: MetaCheckoutToken: "fake-meta-checkout-token-nonce".
  function valueHoldsName(value, words) {
    let at = 0;
    for (const word of valueWords(value)) {
      if (word === words[at]) at++;
    }
    return at === words.length;
  }

  // Whether the value is itself a secret setting's name: adminPasswordKey: "mysqlRootPassword".
  function valueIsSecretName(value) {
    return HUMP.test(value) && humpedSecretName(value);
  }

  function valueIsCode(value, words) {
    if (ALL_DIGITS.test(value)) return true;
    if (valueIsSecretName(value)) return true;
    if (valueRepeatsName(value, words) || valueHoldsName(value, words)) return true;
    if (POINTER_VALUE.test(value)) return true;
    return KEY_NAME_VALUE.test(value);
  }

  // ---------- Does the value name something? ----------
  // The step adds a find only where the value reads like a secret: a real-looking password, or a long
  // random or hex value. Where the camelCase reader reads the value as a name, a reference, a version,
  // a digest, an alias or a path, the step adds nothing. Asked only before adding, so it can't take a
  // find away.

  // A key's characters only, with no mark that joins a name's parts (":", "@", "%", ".").
  const KEY_CHARACTERS = /^[A-Za-z0-9+/=_-]+$/;
  // Lowercase words joined by "/" name a path in a secret store: vault/prod/db.
  const STORE_PATH = /^[a-z][a-z0-9_-]*(?:\/[a-z0-9_-]+)+$/;

  // A long run of key characters where letters and digits swap back and forth, or random letters as the
  // reader reads them, is machine-made, not a name (kX9q-Lm2v-Rt8z-Wp4n, qTzRkWmvHbLsPd, a 40-character hex
  // token). A UUID is an id's shape, with or without a short suffix (…B016-01), so the reader's call
  // stands there.
  function longRandom(value) {
    if (value.length < RANDOM_LENGTH_MIN || !KEY_CHARACTERS.test(value)) return false;
    if (UUID_WITH_SUFFIX.test(value)) return false;
    return looksRandom(value) || looksRandomLetters(value);
  }

  // The reader saw a digit and a password's mark, then read the mark as joining a name's parts: a
  // version range (^2.3.1), an encoded path (secret%2Fdb-2), a bare YAML alias (*defaults_2) or a home
  // path (~/.pgpass2).
  function marksJoinAName(value, quoted) {
    return pascalPasswordShape(value) && camelPasswordLacksShape("password", value, quoted, false, true);
  }

  // ---------- Values that name a thing ----------
  // Shapes the readers have no call for, read here as what they are, so the step adds nothing on them and
  // doesn't spend a read on them either.

  // A relative path to a file: parts joined by "/", the last with its extension (keys/jwtRS256.key).
  const RELATIVE_FILE_PATH = /^[\w.-]+(?:\/[\w.-]+)+\.[a-z][a-z0-9]{1,4}$/;
  // The characters Kubernetes and Kustomize draw a generated name's suffix from. With no vowels and no
  // 0, 1 or 3 it never spells a word.
  const SUFFIX_CHARACTER = "[bcdfghjklmnpqrstvwxz2456789]";
  // A Secret's or a Pod's name: words, then the suffix (regcred-g2c8tk6b9m, orders-api-7d9f8b6c5-x2k4p).
  const GENERATED_NAME = new RegExp(
    String.raw`^[a-z]+(?:-[a-z0-9]+)*-(?<suffix>${SUFFIX_CHARACTER}{5,10})(?:-${SUFFIX_CHARACTER}{5})?$`,
  );
  // Words joined by "-" with a version last: orders-v12, billing-api-v3.
  const NAME_WITH_VERSION = /^[a-z]+(?:-[a-z]+)*-v\d{1,4}$/;
  // One word, or capitalised words with a number at a word's end: Development, Db1Connection.
  const WORDS_ONLY = /^(?:[A-Z][a-z]+\d{0,4})+$/;
  // At least one of them is a whole word, so short chunks (Wq7Rz2Kd9) aren't read as words.
  const WHOLE_WORD = /[A-Z][a-z]{3,}/;
  const SPACED_WORD = /\s+/;

  function relativeFilePath(value) {
    if (!RELATIVE_FILE_PATH.test(value)) return false;
    return !value.split("/").some(longRandom);
  }

  function generatedName(value) {
    const match = GENERATED_NAME.exec(value);
    if (!match) return false;
    const { suffix } = match.groups;
    return /\d/.test(suffix) && /[a-z]/.test(suffix);
  }

  // A key is machine-made, so under a name ending in "key" a value made of words names something.
  function wordsUnderKeyName(value, words) {
    if (words[words.length - 1] !== "key") return false;
    if (NAME_WITH_VERSION.test(value)) return true;
    return WORDS_ONLY.test(value) && WHOLE_WORD.test(value);
  }

  // A phrase that says one of the name's secret words is the text a page shows:
  // resetPasswordToken: "Enter your new password 3".
  function phraseAboutTheSecret(value, words) {
    if (!SPACED_WORD.test(value.trim())) return false;
    const phraseWords = valueWords(value);
    return words.some((word) => SECRET_LAST_WORDS.has(word) && phraseWords.includes(word));
  }

  // ---------- What the camelCase reader already decided ----------
  // The reader keeps some values quiet under a camelCase name on purpose, even where the snake_case
  // twin is read. The step goes by the reader there, since it only adds where the reader had no call.

  // A YAML tag stands in front of a value (!ENV ${API_KEY}, !!str 12345). The value is read without it.
  const YAML_TAG = /^!{1,2}[A-Za-z][\w.-]*\s+/;

  function withoutYamlTag(value) {
    return value.replace(YAML_TAG, "");
  }

  // A PascalCase name's line is read only through its labels, so a letters-only part after a drive
  // letter stays a folder there (AuthToken: C:\documentation).
  function letterKeysFor(name) {
    const last = lastPart(name);
    return last[0] === last[0].toUpperCase() ? LETTER_KEYS.none : LETTER_KEYS.long;
  }

  // A key named for what it looks up (primaryKey, cacheKey) holds a name or a hash, unless the value
  // has that cloud key's shape. The reader takes the twin's label for this (camelKeyNamesSomething).
  function lookupKeyNamesIt(name, value) {
    const label = snakeTwin(lastPart(name));
    return LOOKUP_KEY_LABEL.test(label) && !lookupKeyHoldsCredential(label, value);
  }

  function readerKeepsItQuiet(setting) {
    const { line, name, value, valueStart } = setting;
    if (lookupKeyNamesIt(name, value)) return true;
    // An algorithm's or a format's name is a setting about the secret (jwtSecret=PBKDF2WithHmacSHA512).
    return camelInlineAboutTheSecret(name, value, line, valueStart);
  }

  function camelReaderCallsItAName(value, quoted, words, letterKeys) {
    if (HASH_DIGEST.test(value) || STORE_PATH.test(value)) return true;
    if (relativeFilePath(value) || generatedName(value)) return true;
    if (phraseAboutTheSecret(value, words)) return true;
    if (marksJoinAName(value, quoted)) return true;
    // A path, a link or a name's base64. Read as inside a line, so the base64 of a Secret's name points
    // too, but without the id shapes, so a hex token is left to its random look below.
    if (camelValuePoints(value, true, false, letterKeys)) return true;
    // Plain words and a line an app shows come before the random look, since a long German word (Zugriffstoken)
    // can look random. Only this second reading quiets them, so the first reading finds what 1.6.5 found.
    if (camelValueIsPlainWords(value) || camelValueIsAppLine(value)) return true;
    if (longRandom(value)) return false;
    return wordsUnderKeyName(value, words) || camelValueNamesSomething(value);
  }

  function isCode(setting) {
    const { line, place, name } = setting;
    const value = withoutYamlTag(setting.value);
    const words = nameWords(name);
    if (words.some((word) => POINTER_NAME_WORDS.has(word) || PUBLIC_NAME_WORDS.has(word))) return true;
    if (readerKeepsItQuiet(setting)) return true;
    if (valueIsCode(value, words)) return true;
    if (camelReaderCallsItAName(value, place.quoted, words, letterKeysFor(name))) return true;
    if (SPACED_EQUALS.test(line) && ENDS_WITH_SEMICOLON.test(line) && !HAS_BRACE.test(line)) return true;
    if (place.quoted) return Boolean(place.opensWithEntry) && COMMENT_START.test(line);
    if (CODE_LINE_START.test(line)) return true;
    return BARE_CODE_VALUE.test(value) && !looksRandom(value);
  }

  // ---------- Settings on a line ----------

  const LINE_LENGTH_MAX = 600;
  const CROSSES_LINE = /[\r\n]/;
  // Each read again is one short line, but a paste can hold many, so the step stops after this many.
  const TWIN_READS_MAX = 200;

  // Every camelCase or PascalCase secret setting in the text, with where its name and value sit.
  function humpedSettings(text) {
    const settings = [];
    let lineStart = 0;
    for (const line of text.split("\n")) {
      const from = lineStart;
      lineStart += line.length + 1;
      const body = line.endsWith("\r") ? line.slice(0, -1) : line;
      if (body.length > LINE_LENGTH_MAX || !HUMP.test(body)) continue;
      for (const place of PLACES) {
        for (const match of body.matchAll(place.pattern)) {
          const { name, value } = match.groups;
          if (!humpedSecretName(name)) continue;
          const [nameStart] = match.indices.groups.name;
          const [valueStart] = match.indices.groups.value;
          settings.push({ line: body, from, place, name, value, nameStart, valueStart });
        }
      }
    }
    return settings;
  }

  // Where the finds sit over the settings' values, as spans sorted by start, worked out once per call.
  // A find on one line can only cover a value on that line, so each setting's line is searched.
  // A find with a line break, or a carriage return a setting's line leaves off, is searched in the text.
  function foundSpans(text, foundValues, settings) {
    const spans = [];
    const oneLine = new Map(); // length → the finds of that length
    const firstLetters = new Set(); // where a find can start, so most starts cost no slice
    for (const found of foundValues) {
      if (!found) continue;
      if (CROSSES_LINE.test(found)) {
        for (let at = text.indexOf(found); at >= 0; at = text.indexOf(found, at + 1)) {
          spans.push([at, at + found.length]);
        }
        continue;
      }
      if (!oneLine.has(found.length)) oneLine.set(found.length, new Set());
      oneLine.get(found.length).add(found);
      firstLetters.add(found[0]);
    }
    for (const { line, from, valueStart, value } of settings) {
      const valueEnd = valueStart + value.length;
      for (const [length, finds] of oneLine) {
        // Starts that put a find of this length over the value.
        const last = Math.min(valueEnd - 1, line.length - length);
        for (let at = Math.max(0, valueStart - length + 1); at <= last; at++) {
          if (!firstLetters.has(line[at])) continue;
          if (finds.has(line.slice(at, at + length))) spans.push([from + at, from + at + length]);
        }
      }
    }
    spans.sort((a, b) => a[0] - b[0]);
    const furthestEnd = [];
    let furthest = -1;
    for (const span of spans) {
      furthest = Math.max(furthest, span[1]);
      furthestEnd.push(furthest);
    }
    return { starts: spans.map((span) => span[0]), furthestEnd };
  }

  // Whether a found value sits over [start, end): a span that starts before `end` and reaches past `start`.
  function alreadyCovered(index, start, end) {
    let low = 0;
    let high = index.starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (index.starts[middle] < end) low = middle + 1;
      else high = middle;
    }
    return low > 0 && index.furthestEnd[low - 1] > start;
  }

  // ---------- The twin reading ----------

  // The line with the name in snake_case, read by detect() itself, and what it finds over the value.
  // A find counts only when it sits wholly after the name, so it reads the same in the line as written.
  function twinFinds(setting, read) {
    const { line, name, nameStart, valueStart, value } = setting;
    const twin = snakeTwin(name);
    const twinLine = line.slice(0, nameStart) + twin + line.slice(nameStart + name.length);
    const shift = twin.length - name.length;
    const twinValueStart = valueStart + shift;
    const twinValueEnd = twinValueStart + value.length;
    const twinNameEnd = nameStart + twin.length;
    const finds = [];
    for (const result of read(twinLine)) {
      const matches = [];
      for (const match of result.matches || []) {
        if (!match) continue;
        for (let at = twinLine.indexOf(match); at >= 0; at = twinLine.indexOf(match, at + 1)) {
          const end = at + match.length;
          if (at < twinNameEnd || at >= twinValueEnd || end <= twinValueStart) continue;
          matches.push(match);
          break;
        }
      }
      if (matches.length) finds.push({ result, matches });
    }
    return finds;
  }

  // ---------- The step ----------

  // `results` is detect()'s list for `text`, and `read` reads one line the way detect() does.
  // The list comes back as it was, with a new value after its kind's own values,
  // and a kind the list didn't have yet after the last entry.
  function readCamelNamesAsSnake(text, results, read) {
    if (readCamelNamesAsSnake.off || results.truncated || !HUMP.test(text)) return results;
    const settings = humpedSettings(text);
    if (!settings.length) return results;
    const foundValues = new Set(results.flatMap((result) => result.matches || []));
    const covered = foundSpans(text, foundValues, settings);
    const added = new Map(); // kind → { result, matches, reasonOf }
    let reads = 0;
    let cutShort = false;
    for (const setting of settings) {
      const valueStart = setting.from + setting.valueStart;
      const valueEnd = valueStart + setting.value.length;
      if (alreadyCovered(covered, valueStart, valueEnd)) continue;
      if (isCode(setting)) continue;
      if (reads >= TWIN_READS_MAX) {
        cutShort = true;
        break;
      }
      reads++;
      for (const { result, matches } of twinFinds(setting, read)) {
        if (!added.has(result.id)) added.set(result.id, { result, matches: [], reasonOf: new Map() });
        const entry = added.get(result.id);
        for (const match of matches) {
          if (foundValues.has(match)) continue;
          foundValues.add(match);
          entry.matches.push(match);
          const reason = result.reasonOf?.get(match);
          if (reason) entry.reasonOf.set(match, reason);
        }
      }
    }
    if (!cutShort && ![...added.values()].some((entry) => entry.matches.length)) return results;
    return withAdded(results, added, cutShort);
  }

  // A new list: each entry of `results` copied, with its kind's new values after its own, then the new kinds.
  function withAdded(results, added, cutShort) {
    const out = results.map((result) => {
      const entry = added.get(result.id);
      if (!entry || !entry.matches.length) return result;
      added.delete(result.id);
      const grown = { ...result, matches: [...result.matches, ...entry.matches] };
      if (entry.reasonOf.size) grown.reasonOf = new Map([...(result.reasonOf || []), ...entry.reasonOf]);
      return grown;
    });
    for (const { result, matches, reasonOf } of added.values()) {
      if (!matches.length) continue;
      const fresh = { ...result, matches };
      delete fresh.asks;
      if (reasonOf.size) fresh.reasonOf = reasonOf;
      else delete fresh.reasonOf;
      out.push(fresh);
    }
    if (cutShort) out.truncated = true;
    return out;
  }

  // A test turns the step off to compare the two lists (tests/engine/camel-names.test.js).
  readCamelNamesAsSnake.off = false;

  globalThis.ClotrInternal = {
    ...globalThis.ClotrInternal,
    readCamelNamesAsSnake,
  };
})();
