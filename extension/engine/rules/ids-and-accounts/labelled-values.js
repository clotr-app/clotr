// Reading the value right after a label, which the bank, ID and license rules share.
(() => {
  "use strict";

  const { spanText, digitsOf, numberRuns } = globalThis.ClotrInternal;

  // ---------- The value right after a label ----------
  // Reads things like "account number is 1234…", "routing: 021000021" or "driver's license: D1234567".
  // Medicare numbers can also stand on their own.

  // What may sit between a label and its value: "number", "no.", "#", ":", "is".
  const LABEL_CONNECTOR = String.raw`(?:\s*(?:number|no\.?|num|#|id))?\s*(?:[:=#]|is|was)?\s*`;
  // "driver's license", "driving licence" or "driving lic." as a label. Licenses and Spanish labels both read it.
  const LICENSE_WORDS = String.raw`(?:driver'?s?|driving)\s+lic(?:en[cs]e|\.)?`;
  const LETTERS_AND_DIGITS_ID = /[A-Za-z0-9][A-Za-z0-9-]{3,19}/y;

  function label(words, flags = "gi") {
    return new RegExp(String.raw`\b(?:${words})(?![a-z])${LABEL_CONNECTOR}`, flags);
  }

  // Number runs by where they start.
  function runsByStart(text) {
    return new Map(numberRuns(text).map((run) => [run.units[0].start, run]));
  }

  // A number (digits or number words) that starts exactly where the label ends.
  function numberAfter(labels, text, okDigits) {
    let byStart = null; // built only once a label is found
    const found = [];
    for (const labelRe of labels) {
      for (const match of text.matchAll(labelRe)) {
        if (!byStart) byStart = runsByStart(text);
        const run = byStart.get(match.index + match[0].length);
        if (run && okDigits(digitsOf(run.groups))) found.push(spanText(text, run.groups));
      }
    }
    return found;
  }

  // A letters-and-digits ID right after the label. It needs 4 digits: "the license is MIT" isn't one.
  function idAt(text, at) {
    LETTERS_AND_DIGITS_ID.lastIndex = at;
    const id = LETTERS_AND_DIGITS_ID.exec(text)?.[0].replace(/-+$/, "");
    if (!id) return null;
    return id.replace(/\D/g, "").length >= 4 ? id : null;
  }

  // "2026", "2023-07" or "2023-2024".
  const JUST_A_YEAR = /^(?:19|20)\d\d(?:[-/](?:\d\d|(?:19|20)\d\d))?$/;
  // After a year, another group of three or more digits means it's the start of an ID, as in "1987 654 321" or
  // "2023/4458". A second year ("2025 2026") or an amount ("2026 202.90") doesn't.
  const MORE_OF_THE_ID =
    /(?![ /](?:19|20)\d\d(?!\d))(?:[ ._–]\d{1,12}|\/[A-Z\d]{1,12}){0,4}?[ /._–]\d{3,12}(?![.,]?\d)/iy;
  // "1-800-633-4227" or "1-800-MEDICARE", with the dash a help line is written with.
  const TOLL_FREE = /^(?:1-)?8(?:00|33|44|55|66|77|88)-(?:\d{3}-\d{4}|[A-Z]{3,}-?[A-Z]{4,})$/i;

  function notJustAYear(value) {
    return !JUST_A_YEAR.test(value);
  }

  function startsAnId(text, end) {
    MORE_OF_THE_ID.lastIndex = end;
    return MORE_OF_THE_ID.test(text);
  }

  // idAt, without the year in "passport 2026 fees" and the help line in "Medicare 1-800-633-4227".
  function idNumberAt(text, at) {
    const id = idAt(text, at);
    if (!id || TOLL_FREE.test(id)) return null;
    return notJustAYear(id) || startsAnId(text, at + id.length) ? id : null;
  }

  function readAfter(labels, text, readAt) {
    const found = [];
    for (const labelRe of labels) {
      for (const match of text.matchAll(labelRe)) {
        const id = readAt(text, match.index + match[0].length);
        if (id) found.push(id);
      }
    }
    return found;
  }

  function idAfter(labels, text) {
    return readAfter(labels, text, idNumberAt);
  }

  // For labels whose numbers can be as short as a year, like a medical record's.
  function idOrYearAfter(labels, text) {
    return readAfter(labels, text, idAt);
  }

  globalThis.ClotrInternal = {
    ...globalThis.ClotrInternal,
    LICENSE_WORDS,
    label,
    runsByStart,
    numberAfter,
    idAt,
    JUST_A_YEAR,
    notJustAYear,
    idNumberAt,
    idAfter,
    idOrYearAfter,
  };
})();
