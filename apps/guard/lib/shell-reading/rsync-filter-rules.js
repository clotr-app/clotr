"use strict";
/* global require, module */

const fs = require("fs");
const path = require("path");

// ---------- Copy exclusions ----------

// The most of an rsync list file (`--exclude-from`, `--files-from`) read here.
const RSYNC_FROM_MAX = 64 * 1024;

// The globs that leave out what a copy's exclusion names: a plain name or a simple glob, anywhere in the
// tree, as rsync and robocopy match one. A file's exclusion leaves out files only; rsync's also leaves out
// folders, and a trailing slash makes it folders only. One with a slash inside it, or starting with one,
// isn't applied.
function copyExclusion(value, kind) {
  const bare = kind === "both" && value.endsWith("/") ? value.slice(0, -1) : value;
  if (!bare || /[\\/]/.test(bare)) return [];
  const folder = `**/${bare}/**`;
  if (kind === "folder" || bare !== value) return [folder];
  return kind === "file" ? [`**/${bare}`] : [`**/${bare}`, folder];
}

// ---------- rsync's rules ----------

// rsync tries its rules in order and the first that matches a file decides. Guard's filters keep a file that
// matches an include, when there are any, and matches no exclude. The two agree when every exclude comes
// before every include and the includes end with `- *`, which leaves out all the rest. With no include, the
// excludes alone. Any other mix reads as no rule at all, so every file counts.
const NO_RULES = { include: [], exclude: [] };

// The rules an rsync command gives, as Guard's filters ({ include, exclude }), from `--exclude`,
// `--include`, `--filter` and `-f` with a plain `-` or `+` rule, and small `--exclude-from` and
// `--include-from` files that are there. `root` is the one folder rsync copies the contents of (`./`), where a rule starting with `/`
// is anchored, or null. `-F` reads filter files from the tree itself, so with it none is applied.
function rsyncFilters(values, cwd, root) {
  const rules = rsyncRules(values, cwd);
  if (!rules) return NO_RULES;
  const exclude = [];
  const include = [];
  let closed = false;
  for (const rule of rules) {
    if (closed) return NO_RULES;
    if (rule.kind === "+") {
      if (rule.pattern.endsWith("/")) continue;
      const globs = includedGlobs(rule.pattern);
      if (!globs) return NO_RULES;
      include.push(...globs);
      continue;
    }
    if (rule.pattern === "*" || rule.pattern === "**") {
      closed = true;
      continue;
    }
    if (include.length) return NO_RULES;
    const globs = excludedGlobs(rule.pattern, root);
    exclude.push(...globs);
  }
  if (include.length && !closed) return NO_RULES;
  return { include, exclude };
}

// An include's globs: a name or simple glob with no slash, matched anywhere as rsync does. Null otherwise.
function includedGlobs(pattern) {
  if (!pattern || /[\\/]/.test(pattern)) return null;
  return [pattern];
}

// An exclude's globs (see copyExclusion). One starting with `/` names a file in the folder copied, only when
// that folder's path is plain, so the glob made from it matches nothing else.
function excludedGlobs(pattern, root) {
  const anchored = /^\/([^\\/*?[\]{}]+)$/.exec(pattern);
  if (!anchored) return copyExclusion(pattern, "both");
  if (!root || /[*?[\]{}\\!]/.test(root)) return [];
  return [path.join(root, anchored[1])];
}

// The rules in the order given, each { kind: "-" or "+", pattern }, or null where one can't be read here.
function rsyncRules(values, cwd) {
  // `-0` splits list files at NUL instead of at line ends.
  if (values.some(splitsAtNul)) return null;
  const rules = [];
  for (let at = 0; at < values.length; at += 1) {
    const value = values[at];
    const short = shortFilterValue(value);
    if (short === null) return null;
    if (short !== undefined) {
      const given = short || values[(at += 1)];
      const rule = filterRule(given ?? "");
      if (!rule) return null;
      rules.push(rule);
      continue;
    }
    const option = /^(--[a-z-]+)(?:=([\s\S]*))?$/.exec(value);
    if (!option) continue;
    const [, flag, glued] = option;
    if (!/^--(?:exclude|include|filter|exclude-from|include-from)$/.test(flag)) continue;
    const given = glued ?? values[(at += 1)];
    if (given === undefined) return null;
    const read = rulesOf(flag, given, cwd);
    if (!read) return null;
    rules.push(...read);
  }
  return rules;
}

// Whether a word is rsync's `--from0` or a short option word holding `-0`.
function splitsAtNul(value) {
  return value === "--from0" || /^-[A-Za-z0-9]*0/.test(value);
}

// A short option word's `-f` rule: undefined for a word without one, the rest of the word after the `f`
// (`-f- .env`, or "" when the rule is the next word), and null for a word that can't be read here: `-F`, or
// a letter before the `f` that takes a value of its own.
const RSYNC_SHORT_VALUES = "eBTM";

function shortFilterValue(value) {
  if (!/^-[^-]/.test(value)) return undefined;
  for (let at = 1; at < value.length; at += 1) {
    const letter = value[at];
    if (letter === "F") return null;
    if (letter === "f") return value.slice(at + 1);
    if (RSYNC_SHORT_VALUES.includes(letter)) return undefined;
    if (!/[A-Za-z0-9]/.test(letter)) return undefined;
  }
  return undefined;
}

// The rules one long option gives.
function rulesOf(flag, given, cwd) {
  if (flag === "--exclude") return [{ kind: "-", pattern: given }];
  if (flag === "--include") return [{ kind: "+", pattern: given }];
  if (flag === "--filter") {
    const rule = filterRule(given);
    return rule ? [rule] : null;
  }
  const lines = linesOfSmallFile(path.resolve(cwd, given));
  if (!lines) return [];
  const plainKind = flag === "--exclude-from" ? "-" : "+";
  const rules = [];
  for (const line of lines) {
    if (line.startsWith("!")) return null;
    const marked = /^([-+]) ([\s\S]+)$/.exec(line);
    rules.push(marked ? { kind: marked[1], pattern: marked[2] } : { kind: plainKind, pattern: line });
  }
  return rules;
}

// A `--filter` rule that only includes or excludes: `- name`, `+ name`, `exclude name` or `include name`.
// Merge files, modifiers and the other rule kinds are null.
function filterRule(text) {
  const rule = /^(-|\+|exclude|include) ([\s\S]+)$/.exec(text);
  if (!rule) return null;
  const kind = rule[1] === "-" || rule[1] === "exclude" ? "-" : "+";
  return { kind, pattern: rule[2] };
}

// The rule lines of a small rsync list file, or null when it isn't there or is too big to read here. rsync
// ends a line at a CR, an LF or both.
function linesOfSmallFile(file) {
  try {
    const stats = fs.statSync(file);
    if (!stats.isFile() || stats.size > RSYNC_FROM_MAX) return null;
    return fs
      .readFileSync(file, "utf8")
      .split(/\r\n|\r|\n/)
      .filter((line) => line && !/^[#;]/.test(line));
  } catch {
    return null;
  }
}

module.exports = {
  RSYNC_FROM_MAX,
  copyExclusion,
  rsyncFilters,
  linesOfSmallFile,
  splitsAtNul,
};
