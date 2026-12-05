// Two-step backup codes: told after their label, or pasted as the file a site has you download.
(() => {
  "use strict";

  // ── Backup codes told after their label ──
  // Two-factor backup codes and recovery keys, as in "backup codes are 1234 5678, 2345 6789". Reads
  // everything after the label as one list of codes, and requires a digit somewhere in it, so a sentence
  // like "…is lost" doesn't count as a code. Another backup or recovery label starts its own list, as in
  // "two-factor code 902731, backup code: 158364", so the list ends before it. A plain word before "code",
  // as in "first code …, second code …", stays inside the list.
  const ENGLISH_RECOVERY_LABEL = String.raw`(?:backup|recovery|2fa|two[- ]factor|mfa)\s+(?:codes?|keys?)`;
  const SPANISH_RECOVERY_LABEL = String.raw`(?:c[oó]digos?|claves?)\s+de\s+(?:respaldo|recuperaci[oó]n)`;
  const RECOVERY_LABEL = `${ENGLISH_RECOVERY_LABEL}|${SPANISH_RECOVERY_LABEL}`;
  // A few words saying whose codes they are may come before "is", as in "the recovery key for the laptop is".
  const WHOSE = String.raw`(?:\s+(?:for|of|on|from)(?:\s+\p{L}+){1,4}?(?=\s+(?:are|is|was|were)\s))?`;
  const IS_OR_ARE = String.raw`${WHOSE}(?:\s+(?:are|is|was|were|es|son|era|eran))?`;
  const RECOVERY_HEAD = String.raw`(?<![\p{L}])(?:${RECOVERY_LABEL})(?![\p{L}])${IS_OR_ARE}\s*`;
  // One code in the list, as in "4821" or "ab12-cd34", and what comes after it.
  const LIST_CODE = String.raw`[A-Za-z0-9]{3,8}(?:-[A-Za-z0-9]{3,8}){0,7}`;
  // A full stop, "!" or "?" ends the list, as in "backup codes are: 4821 5590. Then I logged in".
  const LIST_GAP = String.raw`(?:\s*[,;]\s*|\s+|$|(?=[.!?](?:\s|$)))`;
  const NOT_A_NEW_LABEL = String.raw`(?!(?:${RECOVERY_LABEL})(?![\p{L}]))`;
  const LIST_ITEM = String.raw`${NOT_A_NEW_LABEL}${LIST_CODE}${LIST_GAP}`;
  // After the first code, "and" right before the next label joins the lists, so it isn't a code, as in
  // "backup codes: 4821 and recovery codes are stored offline".
  const NOT_A_JOIN = String.raw`(?!and\s+(?:${RECOVERY_LABEL})(?![\p{L}]))`;
  const RECOVERY_LIST = String.raw`(${LIST_ITEM}(?:${NOT_A_JOIN}${LIST_ITEM}){0,15})`;
  const RECOVERY_CODES = new RegExp(String.raw`${RECOVERY_HEAD}(?::\s*)?${RECOVERY_LIST}`, "giu");
  // A label with a comma or semicolon right after it, as in "backup codes 4821, recovery codes, 9027". It opens a
  // list where it follows another list or label, or on its own when the list holds a code.
  const RECOVERY_MARKED = new RegExp(String.raw`${RECOVERY_HEAD}[,;]\s*${RECOVERY_LIST}`, "giu");
  const AFTER_LABEL = new RegExp(String.raw`(?:${RECOVERY_LABEL})[\s,;:]*$`, "iu");
  // The same label and list with no stop at a later label, so a list runs on through it.
  const RECOVERY_RUN = new RegExp(String.raw`${RECOVERY_HEAD}(?::\s*)?((?:${LIST_CODE}${LIST_GAP}){1,16})`, "giu");

  // ---------- A downloaded two-step backup-code file ----------
  // Google's ten 8-digit codes (printed two to a line) or GitHub's github-recovery-codes.txt (a short
  // letters-and-digits code per line) aren't read out after a label like "backup codes are 1234…" above; they're
  // saved as their own file, so the label is somewhere in the file instead (a title line), not right next to the
  // grid. A plain list of 8-digit numbers alone is too common a shape (order numbers, part numbers) to flag on
  // its own, so this still needs the same backup/recovery/2FA wording to appear anywhere in the text.
  const RECOVERY_WORD = new RegExp(RECOVERY_LABEL, "iu");
  // One code: Google's 8 digits, or GitHub's 6 to 10 letters and digits with at least one of each.
  const GOOGLE_CODE = "[0-9]{8}";
  const GITHUB_CODE = String.raw`(?=[A-Za-z0-9]{6,10}$)(?=[^0-9]*[0-9])(?=[^A-Za-z]*[A-Za-z])[A-Za-z0-9]{6,10}`;
  const ONE_BACKUP_CODE = `${GOOGLE_CODE}|${GITHUB_CODE}`;
  // A line of one code or two.
  const BACKUP_CODE = new RegExp(String.raw`^[ \t]*(${ONE_BACKUP_CODE})(?:[ \t]+(${ONE_BACKUP_CODE}))?[ \t]*$`);
  // `labelled`: true when that wording sits outside `text`, a window of a large paste, as for findSeedPhrases.
  function findBackupCodes(text, _reasons, labelled) {
    if (!labelled && !RECOVERY_WORD.test(text)) return [];
    const found = [];
    let runStart = -1;
    let runEnd = -1;
    let codeCount = 0;
    const closeRun = () => {
      if (codeCount >= 8) found.push(text.slice(runStart, runEnd));
      runStart = -1;
      codeCount = 0;
    };
    for (const m of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
      const line = m[0].replace(/\r?\n$/, "");
      if (!line.trim()) continue; // a blank line doesn't break a run, or extend one
      const codes = BACKUP_CODE.exec(line);
      if (!codes) {
        closeRun();
        continue;
      }
      if (runStart < 0) runStart = m.index;
      runEnd = m.index + line.length;
      codeCount += codes[2] ? 2 : 1;
    }
    closeRun();
    return found.concat(listedUnderLabel(text));
  }

  // ---------- The shape of one listed code ----------
  // Read like the downloaded file above: Google's 8 digits, or letters and digits mixed. Ids under a heading,
  // as in "AUTH-1042", "release-2024", "abc1234" or "202401", have a group of letters only, groups of two
  // lengths, one letter run before one digit run, or too few digits.
  const EIGHT_DIGITS = /^[0-9]{8}$/;
  const MIXED_CODE = /^[A-Za-z0-9]{8}$/;
  const RUNS = /[0-9]+|[A-Za-z]+/g;

  // Letters and digits that change places at least twice, as in "kq7m" or "a7k2m9x4", not "abc1234".
  function mixesWell(group) {
    const runs = group.match(RUNS) || [];
    return /[0-9]/.test(group) && /[A-Za-z]/.test(group) && runs.length >= 3;
  }

  // Groups of one length, each all digits or well mixed, as in "5821-0937" or "HW3PN-8KD2Q".
  function groupedCode(groups) {
    if (groups.some((group) => group.length !== groups[0].length)) return false;
    return groups.every((group) => /^[0-9]+$/.test(group) || mixesWell(group));
  }

  // ---------- Values that only look like a code ----------
  // A date in any order, a range, a round size or a hash name has a code's shape but reads as another thing.
  const YEAR = "(?:19|20)[0-9]{2}";
  const MONTH = "(?:0[1-9]|1[0-2])";
  const DAY = "(?:0[1-9]|[12][0-9]|3[01])";
  // Year first, day first or month first, as in "20250314", "30112024" or "11302024". A year and month then
  // two digits stays a stamp even when the day isn't real, as in the build "20250399".
  const DATE_DIGITS = new RegExp(`^(?:${YEAR}${MONTH}[0-9]{2}|${DAY}${MONTH}${YEAR}|${MONTH}${DAY}${YEAR})$`);
  // A size or a time written beside a number, as in "TTL (ms)" or "10485760 bytes".
  const UNIT_WORD = new RegExp(
    String.raw`(?<![\p{L}])(?:bytes?|[kmgt]i?b|ms|millis(?:econds)?|seconds?|secs?|minutes?|mins?|hours?|days?)` +
      String.raw`(?![\p{L}])`,
    "iu",
  );
  // The name of a hash or a way to store one, then its number, as in "argon2id", "pbkdf2v2" or "sha256x2".
  const HASH_NAME = /^(?:argon|pbkdf|bcrypt|scrypt|blake|sha|hmac|ecdsa|base|oauth|https?)[0-9]{1,3}[A-Za-z0-9]*$/i;

  // Many bytes or milliseconds are round in base 2 or base 10, as in 16777216 or 86400000. Few codes are.
  function roundNumber(digits) {
    return /000$/.test(digits) || Number(digits) % 65536 === 0;
  }

  function powerOfTwo(number) {
    return number >= 1024 && Number.isInteger(Math.log2(number));
  }

  // A rising pair with round ends, as the ports "8000-8080" and "3000-3999" or the hours "0900-1700".
  // A code's pair, as in "2300-8321", has an uneven end.
  function digitRange(groups) {
    if (groups.length !== 2 || !groups.every((group) => /^[0-9]+$/.test(group))) return false;
    const [low, high] = groups.map(Number);
    if (high <= low) return false;
    const roundStart = /00$/.test(groups[0]) || powerOfTwo(low);
    const roundEnd = /(?:0|99)$/.test(groups[1]) || powerOfTwo(high);
    return roundStart && roundEnd;
  }

  // A code's shape, as the downloaded file's codes have.
  function codeShape(code) {
    // A stand-in a help page writes, as in "12345678" or "11111111".
    if (globalThis.ClotrInternal.isPlaceholder(code)) return false;
    const groups = code.split("-");
    if (groups.length > 1) return groupedCode(groups);
    if (EIGHT_DIGITS.test(code)) return true;
    return MIXED_CODE.test(code) && mixesWell(code);
  }

  // A value in a code's shape that reads as something else. `context` is the rest of its line or table row,
  // where a unit can sit.
  function lookAlike(code, context) {
    const groups = code.split("-");
    if (groups.length > 1) return digitRange(groups);
    if (EIGHT_DIGITS.test(code)) return DATE_DIGITS.test(code) || roundNumber(code) || UNIT_WORD.test(context);
    return HASH_NAME.test(code);
  }

  // ---------- Codes listed one per line under their label ----------
  // "backup codes:" on its own line, then one code a line, as a bullet list, a numbered list, a table
  // column or in backticks. The label line can be a heading or bold. Two or more codes count.
  // The line is trimmed first, and the marks after the label are one run, so padding can match only one way.
  const LABEL_LINE = new RegExp(
    String.raw`^(?:#{1,6}[ \t]+)?[*_]{0,2}(?:(?:my|the|your|our|new)[ \t]+){0,2}` +
      String.raw`(?:${RECOVERY_LABEL})[ \t*_:]*$`,
    "iu",
  );
  const LIST_MARK = /^[ \t]*(?:[-*•+][ \t]+|\d{1,2}[.)][ \t]+)?/;
  const FENCE = /^[ \t]*```[\w-]*[ \t]*$/;
  const TABLE_RULE = /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*(?::?-{3,}:?[ \t]*)?$/;
  const LISTED_CODE = new RegExp(String.raw`^\x60?(${LIST_CODE})\x60?$`);
  const MIN_LISTED = 2;

  function isLabelLine(line) {
    return LABEL_LINE.test(line.trim());
  }

  // The cells of a table row, as in "| github | 4821-5590 |".
  function tableCells(line) {
    return line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  }

  // The column of a header row whose cell is a backup label, or -1.
  function labelColumn(line) {
    if (!/^[ \t]*\|.*\|[ \t]*$/.test(line)) return -1;
    return tableCells(line).findIndex(isLabelLine);
  }

  // The value in a code's shape a list line holds, or "". In a table, only the label's column is read.
  function listedCode(line, column) {
    const item = column >= 0 ? tableCells(line)[column] || "" : line.replace(LIST_MARK, "");
    const code = LISTED_CODE.exec(item.trim());
    if (!code || !codeShape(code[1])) return "";
    return code[1];
  }

  // A list of codes has at least as many real codes as look-alikes, so one date-shaped code among real ones
  // doesn't end it, and a list of dates or sizes stays quiet.
  function realList(codes, lookAlikes) {
    if (codes.length < MIN_LISTED) return false;
    return lookAlikes * 2 <= codes.length;
  }

  function listedUnderLabel(text) {
    const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
    const found = [];
    for (let at = 0; at < lines.length; at++) {
      const column = labelColumn(lines[at]);
      if (column < 0 && !isLabelLine(lines[at])) continue;
      // A unit can sit in the row, or in the header row of a table.
      const header = column >= 0 ? lines[at] : "";
      const codes = [];
      let lookAlikes = 0;
      let next = at + 1;
      for (; next < lines.length; next++) {
        const line = lines[next];
        if (!line.trim() || FENCE.test(line) || (column >= 0 && TABLE_RULE.test(line))) continue;
        const code = listedCode(line, column);
        if (!code) break;
        codes.push(code);
        if (lookAlike(code, `${line.replace(code, "")} ${header}`)) lookAlikes++;
      }
      at = next - 1;
      // A loop, not push(...codes), so a huge list can't overflow the stack.
      if (realList(codes, lookAlikes)) for (const code of codes) found.push(code);
    }
    return found;
  }

  globalThis.ClotrInternal = {
    ...globalThis.ClotrInternal,
    RECOVERY_LABEL,
    RECOVERY_CODES,
    RECOVERY_MARKED,
    AFTER_LABEL,
    RECOVERY_RUN,
    RECOVERY_WORD,
    findBackupCodes,
  };
})();
