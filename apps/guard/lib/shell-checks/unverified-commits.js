"use strict";
/* global require, module, process, Buffer */

const fs = require("fs");
const os = require("os");
const { createHash } = require("crypto");
const path = require("path");
const { isSecretFile } = require("../secret-files.js");
const { commitSelection } = require("../shell-reading/commit-message-words.js");
const {
  parseShellCommands,
  SHELL_PARSE_MIN_STEPS,
  SHELL_PARSE_STEPS_PER_CHAR,
} = require("../shell-reading/command-line-parser.js");
const { SHELL_RIPGREP_MAX_BUFFER } = require("../limits-and-messages.js");
const {
  compileGlobLeaf,
  foldGlobText,
  globLeafMatches,
  GLOB_STAR,
  GLOB_GLOBSTAR,
} = require("../path-forms/glob-matching.js");
const { isDirectoryTarget, realPathAt, unseenLocation, resolvedPath } = require("../path-forms/windows-paths.js");
const { gitFolder, commitStatus, stagedStatus, SECRET_SPECS } = require("./commit-status.js");

// Words Git can be given as written, without expanding a variable, glob or shell expression.
const LITERAL_WORD = /^(?:[^\s$%~^*?[\]{}()<>`\\;&|'"#]|'[^']*'|"[^"$`\\%]*")*$/;
const HANDLE_REDIRECT = /^[012]>&[012]$/;
const STEP_GAP = /^[ \t]*(?:&&[ \t\r\n]*|[;\r\n][ \t\r\n]*)$/;

function secretInUnverifiedCommits(text, cwd, shellGlobs, dialects) {
  if (!/\bgit\b/i.test(text) || !/\bcommit\b/.test(text) || !/-(?:-no-verify|[A-Za-z]*n)/.test(text)) return null;
  try {
    const chains = dialects.map((dialect) => gitSteps(text, cwd, dialect, shellGlobs.budget));
    const steps = chains[0];
    if (!steps || chains.some((chain) => JSON.stringify(chain) !== JSON.stringify(steps))) return null;
    if (!steps.some((step) => step.selection?.skips)) return null;
    return commitSecret(steps, { cwd, budget: shellGlobs.budget });
  } catch {
    // The ordinary shell checks still apply when this commit can't be followed.
    return null;
  }
}

// Read the original shell words once. The other readers also try expanded and shortened spellings.
function gitSteps(text, cwd, dialect, budget) {
  const work = { left: SHELL_PARSE_MIN_STEPS + SHELL_PARSE_STEPS_PER_CHAR * text.length, budget };
  const { commands, unclosed, stray, textOnly, comments } = parseShellCommands(text, dialect, work);
  if (unclosed || stray || textOnly.length) return null;
  const steps = [];
  let currentFolder = cwd;
  let end = 0;
  for (const [index, command] of commands.entries()) {
    const { words } = command;
    if (
      !words.length ||
      command.inputs.length ||
      command.heredocs.length ||
      command.hereStrings.length ||
      command.piped
    ) {
      return null;
    }
    const gap = text.slice(end, words[0].start);
    if (end ? !STEP_GAP.test(gap) : gap.trim() !== "") return null;
    end = words[words.length - 1].end;
    const raw = (word) => text.slice(word.start, word.end);
    if (words.some((word) => word.grouped || !(LITERAL_WORD.test(raw(word)) || HANDLE_REDIRECT.test(raw(word))))) {
      return null;
    }
    const next = commands[index + 1];
    const after = text.slice(end, next?.words[0]?.start);
    const andThen = next && after.includes("&&");
    const [name, ...values] = words.map((word) => word.value);
    if (name === "cd" && values.length === 1 && !values[0].startsWith("-")) {
      if (!andThen || (process.env.CDPATH && !path.isAbsolute(values[0]) && !values[0].startsWith("."))) break;
      currentFolder = resolvedPath(values[0], currentFolder);
      if (!isDirectoryTarget(currentFolder, cwd)) break;
      continue;
    }
    if (name === "echo" && words.every((word) => LITERAL_WORD.test(raw(word)))) continue;
    if (name !== "git" && !(process.platform === "win32" && name.toLowerCase() === "git.exe")) break;
    let at = 0;
    let folder = currentFolder;
    while (values[at] === "-C" && at + 1 < values.length) {
      folder = resolvedPath(values[at + 1], folder);
      if (!isDirectoryTarget(folder, cwd)) return steps;
      at += 2;
    }
    while (values[at] === "--no-pager" || values[at] === "--paginate") at += 1;
    const verb = values[at];
    const args = words.slice(at + 2);
    if (args.some((word) => HANDLE_REDIRECT.test(raw(word))) && verb !== "commit") return null;
    const operands = args.filter((word) => !HANDLE_REDIRECT.test(raw(word))).map((word) => word.value);
    if (readOnlyGitStep(verb, operands)) continue;
    const step = gitStep(verb, operands, folder);
    if (!step) break;
    steps.push({ ...step, andThen: Boolean(andThen) });
    // A later commit would compare the index with this commit's new tree.
    if (step.selection) return commitMayRun(text, end, after, next, comments) ? steps : null;
  }
  return steps;
}

// Unknown commands can change what is staged. Only follow commands whose options we understand.
function readOnlyGitStep(verb, args) {
  if (verb === "status") {
    return args.every((arg) => /^(?:-s|--short|--porcelain|--branch|--no-ahead-behind)$/.test(arg));
  }
  return (
    verb === "diff" &&
    args.some((arg) => /^--(?:stat|name-only|name-status)$/.test(arg)) &&
    args.every((arg) => /^--(?:cached|staged|stat|name-only|name-status|no-ext-diff|no-textconv)$/.test(arg))
  );
}

function commitMayRun(text, end, after, next, comments) {
  if (next) {
    if (STEP_GAP.test(after) || /^\s*\|\|\s*$/.test(after)) return true;
    // A plain output reader in a pipeline leaves the index alone.
    return (
      /^\s*\|\s*$/.test(after) &&
      next.words.length === 1 &&
      next.words[0].value === "cat" &&
      !next.inputs.length &&
      !next.heredocs.length &&
      /^\s*;?\s*$/.test(text.slice(next.words[0].end))
    );
  }
  const comment = comments.find(([start]) => start >= end);
  return /^\s*;?\s*$/.test(text.slice(end, comment?.[0])) && (!comment || !text.slice(comment[1]).trim());
}

function gitStep(name, args, folder) {
  if (name === "commit") {
    const selection = commitSelection(args);
    return selection && { name, folder, selection };
  }
  if (name === "stash") {
    const flags = args[0] === "push" ? args.slice(1) : args;
    if (flags.some((flag) => !/^(?:-q|--quiet|--keep-index|-k)$/.test(flag))) return null;
    return { name, folder, keep: flags.includes("--keep-index") || flags.includes("-k") };
  }
  const accepted = INDEX_OPTIONS[name];
  if (!accepted) return null;
  const flags = new Set();
  const paths = [];
  let resetHead = false;
  let resetWord = false;
  for (const arg of args) {
    if (flags.has("--")) paths.push(arg);
    else if (arg === "HEAD" && name === "reset" && !paths.length && !resetHead) resetHead = true;
    else if (!arg.startsWith("-")) {
      if (name === "reset" && !resetHead && !paths.length) resetWord = true;
      paths.push(arg);
    } else if (arg === "--" || accepted.has(arg)) flags.add(arg);
    else if (/^-[a-zA-Z]{2,}$/.test(arg) && [...arg.slice(1)].every((flag) => accepted.has(`-${flag}`))) {
      for (const flag of arg.slice(1)) flags.add(`-${flag}`);
    } else return null;
  }
  if (resetWord && flags.has("--")) return null;
  if (name === "restore" && ((!flags.has("--staged") && !flags.has("-S")) || !paths.length)) return null;
  if (name === "rm" && (!flags.has("--cached") || !paths.length)) return null;
  const update = flags.has("-u") || flags.has("--update");
  if (name === "add" && !paths.length && !update && !flags.has("-A") && !flags.has("--all")) return null;
  return {
    name,
    folder,
    paths,
    update,
    force: flags.has("-f") || flags.has("--force"),
    ignoreUnmatch: flags.has("--ignore-unmatch"),
    checkResetWord: resetWord,
  };
}

const INDEX_OPTIONS = {
  add: new Set(["-A", "--all", "-u", "--update", "-f", "--force", "-v", "--verbose"]),
  reset: new Set(["-q", "--quiet", "--mixed"]),
  restore: new Set(["-S", "--staged", "-q", "--quiet"]),
  rm: new Set(["--cached", "-f", "--force", "-q", "--quiet", "-r", "--ignore-unmatch"]),
};

function commitSecret(steps, context) {
  const last = steps[steps.length - 1];
  if (!last?.selection?.skips) return null;
  const root = gitFolder(last.folder);
  if (
    !root ||
    process.env.GIT_DIR ||
    process.env.GIT_WORK_TREE ||
    process.env.GIT_COMMON_DIR ||
    process.env.GIT_INDEX_FILE ||
    process.env.GIT_NAMESPACE
  ) {
    return null;
  }
  for (const step of steps) {
    if (gitFolder(step.folder) !== root) return null;
    step.specs = pathspecs(step.paths ?? step.selection?.paths ?? [], step.folder, root);
  }
  const stagedOnly = last.selection.mode === "index" && steps.slice(0, -1).every((step) => step.name === "reset");
  const pathOnly = steps.length === 1 && last.selection.mode === "only";
  const scopes = steps.flatMap(({ specs }) =>
    specs.filter((spec) => !spec.exclude && spec.name !== ".").map((spec) => spec.query),
  );
  const pathspecsForQuery = pathOnly ? last.selection.paths : [...new Set([...SECRET_SPECS, ...scopes])];
  const untracked = scopes.length > 0 || steps.some((step) => step.name === "add" && !step.update);
  const state = stagedOnly
    ? stagedStatus(root, { ...context, folder: root }, pathspecsForQuery)
    : commitStatus(root, { ...context, folder: pathOnly ? last.folder : root }, pathspecsForQuery, untracked);
  if (!state) return null;
  state.root = root;
  state.stash = null;
  for (const step of steps.slice(0, -1)) {
    if (!changeIndex(state, step) && step.andThen) return null;
  }
  return selectedSecret(state, last);
}

function pathspecs(paths, folder, root) {
  const prefix = path.relative(root, realPathAt(folder)).split(path.sep).join("/");
  return paths.map((word) => {
    const long = /^:\(([^)]*)\)(.*)$/.exec(word);
    const short = !long && /^:(\/|!|\^)(.*)$/.exec(word);
    const raw = long?.[2] ?? short?.[2] ?? word;
    const flags = long ? long[1].split(",") : short ? [short[1] === "/" ? "top" : "exclude"] : [];
    if (flags.some((flag) => !["top", "literal", "glob", "icase", "exclude", "!", "^"].includes(flag))) {
      throw new Error("Unsupported Git pathspec");
    }
    const from = flags.includes("top") ? "" : prefix;
    if (!raw || raw === ":" || raw.includes("\\")) throw new Error("Unsupported Git pathspec");
    if (unseenLocation(raw, folder)) throw new Error("Pathspec leaves the repository");
    const relative = path.isAbsolute(raw)
      ? path.relative(root, raw).split(path.sep).join("/")
      : path.posix.normalize(`${from ? `${from}/` : ""}${raw}`);
    if (relative === ".." || relative.startsWith("../")) throw new Error("Pathspec leaves the repository");
    const name = relative.replace(/\/$/, "");
    const literal = flags.includes("literal") || !/[*?[]/.test(name);
    const icase = flags.includes("icase");
    const exclude = flags.some((flag) => ["exclude", "!", "^"].includes(flag));
    if (!literal && /[?[\]]/.test(name)) throw new Error("Unsupported Git pathspec wildcard");
    const mode = literal ? "literal" : flags.includes("glob") ? "glob" : "";
    const query = `:(${["top", mode, icase ? "icase" : ""].filter(Boolean).join(",")})${name}`;
    const glob = literal ? null : compileGlobLeaf(name, false, !icase)[0];
    if (glob && mode !== "glob") {
      glob.tokens = glob.tokens.map((token) => (token === GLOB_STAR ? GLOB_GLOBSTAR : token));
      glob.globstar = true;
    }
    return { name, literal, icase, exclude, glob, query };
  });
}

function matches(spec, file) {
  const name = spec.icase ? foldGlobText(spec.name) : spec.name;
  const candidate = spec.icase ? foldGlobText(file) : file;
  return (
    name === "." ||
    candidate === name ||
    candidate.startsWith(`${name}/`) ||
    Boolean(spec.glob && globLeafMatches(spec.glob, candidate))
  );
}

function selects(specs, file) {
  const include = specs.filter((spec) => !spec.exclude);
  return (
    (!include.length || include.some((spec) => matches(spec, file))) &&
    !specs.some((spec) => spec.exclude && matches(spec, file))
  );
}

// An unchanged tracked file has no status row. Untracked files and ignored directories do.
function hasPaths(state, specs, accepts) {
  return specs.every((spec) => {
    if (spec.exclude || spec.name === ".") return true;
    for (const [file, row] of state.files) {
      if (matches(spec, file) && accepts(row)) return true;
    }
    if (!spec.literal || state.files.has(spec.name)) return false;
    for (const [file, row] of state.files) {
      if (row.ignored && spec.name.startsWith(file.endsWith("/") ? file : `${file}/`)) return false;
    }
    return Boolean(fs.statSync(path.join(state.root, spec.name), { throwIfNoEntry: false })?.isFile());
  });
}

function selectedSecret(state, { selection: { mode }, specs }) {
  if (
    ["include", "only"].includes(mode) &&
    !hasPaths(state, specs, (row) => row.tracked || (mode === "only" && row.head))
  ) {
    return null;
  }
  for (const [file, row] of state.files) {
    if (!isSecretFile(file)) continue;
    const named = selects(specs, file);
    if (mode === "index" || (mode === "include" && !named)) {
      if (row.staged) return file;
    } else if (named && (row.tracked || (mode === "only" && row.head)) && changedInTree(state, file, row)) {
      return file;
    }
  }
  return null;
}

function resetMayNameTree(state, word) {
  if (/[~^@:]/.test(word) || /^[0-9a-f]{4,64}$/i.test(word)) return true;
  const refs = [
    word,
    `refs/${word}`,
    `refs/heads/${word}`,
    `refs/tags/${word}`,
    `refs/remotes/${word}`,
    `refs/remotes/${word}/HEAD`,
  ];
  if (
    refs.some((ref) =>
      [state.gitDir, state.common].some((dir) => fs.statSync(path.join(dir, ref), { throwIfNoEntry: false })?.isFile()),
    )
  ) {
    return true;
  }
  if (fs.existsSync(path.join(state.common, "reftable")) && !word.split("/").some((part) => part.startsWith("."))) {
    return true;
  }
  const packed = path.join(state.common, "packed-refs");
  if (!fs.existsSync(packed)) return false;
  const contents = readBounded(packed);
  return (
    !contents ||
    contents
      .toString("utf8")
      .split("\n")
      .some((line) => refs.includes(line.split(" ")[1]))
  );
}

function changeIndex(state, step) {
  const { name, specs, paths, update, force, keep, ignoreUnmatch, checkResetWord } = step;
  if (name === "stash") {
    if (state.unborn) return false;
    state.stash = keep ? "keep" : "reset";
    if (keep) return true;
    for (const row of state.files.values()) {
      row.hidden = row.staged || Boolean(row.head);
    }
  }
  if (name === "restore" && state.unborn) return false;
  if (checkResetWord && resetMayNameTree(state, paths[0])) throw new Error("Reset may use a different tree");
  const accepts = (row) => {
    if (name === "add") return row.tracked || (!update && (force || !row.ignored));
    return row.tracked || ((name === "reset" || name === "restore") && row.head);
  };
  if ((name !== "reset" || checkResetWord) && !hasPaths(state, specs, accepts)) {
    return name === "rm" && ignoreUnmatch;
  }
  for (const [file, row] of state.files) {
    if (!selects(specs, file) || (!accepts(row) && !(name === "reset" && !paths.length))) continue;
    if (name === "add") {
      if (!isSecretFile(file)) continue;
      if (state.stash === "keep") throw new Error("Stash changed the working tree");
      const changed = changedInTree(state, file, row);
      row.staged = changed;
      row.tracked = changed || Boolean(row.head);
    } else {
      row.staged = false;
      row.tracked = name !== "rm" && Boolean(row.head);
    }
  }
  return true;
}

function hasAttributes(state, file) {
  for (let folder = path.dirname(path.join(state.root, file)); ; folder = path.dirname(folder)) {
    if (fs.existsSync(path.join(folder, ".gitattributes"))) return true;
    if (folder === state.root) break;
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  if ([path.join(state.common, "info", "attributes"), path.join(xdg, "git", "attributes")].some(fs.existsSync)) {
    return true;
  }
  const configs = [
    path.join(state.common, "config"),
    path.join(state.gitDir, "config.worktree"),
    process.env.GIT_CONFIG_GLOBAL || path.join(os.homedir(), ".gitconfig"),
    path.join(xdg, "git", "config"),
    process.env.GIT_CONFIG_SYSTEM || "/etc/gitconfig",
  ];
  return configs.some((config) => {
    if (!fs.existsSync(config)) return false;
    const contents = readBounded(config);
    return !contents || /^\s*(?:attributesfile\s*=|\[include(?:if)?[\s\]])/im.test(contents.toString("utf8"));
  });
}

function readBounded(file) {
  let fd;
  try {
    const { O_RDONLY, O_NONBLOCK = 0, O_NOFOLLOW = 0 } = fs.constants;
    fd = fs.openSync(file, O_RDONLY | O_NONBLOCK | O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > SHELL_RIPGREP_MAX_BUFFER) return null;
    const bytes = Buffer.alloc(stat.size + 1);
    let at = 0;
    while (at < bytes.length) {
      const count = fs.readSync(fd, bytes, at, bytes.length - at, at);
      if (!count) break;
      at += count;
    }
    return at === stat.size ? bytes.subarray(0, at) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// A worktree commit uses the disk file. Compare its blob without running a filter.
function changedInTree(state, file, row) {
  if (state.stash === "keep") return Boolean(row.staged);
  if (row.hidden) return false;
  const absolute = path.join(state.root, file);
  const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat?.isFile()) return false;
  if (!row.head) return true;
  if (row.disk === "." && row.index) return row.index !== row.head;
  if (stat.size > SHELL_RIPGREP_MAX_BUFFER || hasAttributes(state, file)) return false;
  const contents = readBounded(absolute);
  if (!contents || contents.includes("\r\n")) return false;
  const hash = createHash(row.head.length === 64 ? "sha256" : "sha1")
    .update(`blob ${contents.length}\0`)
    .update(contents)
    .digest("hex");
  return hash !== row.head;
}

module.exports = { secretInUnverifiedCommits };
