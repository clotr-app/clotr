"use strict";
/* global require, module, Buffer */

const path = require("path");
const { languageParts } = require("./run-places.js");
const { hasOwn } = require("../limits-and-messages.js");

// ---------- Command names and words ----------

// Words before a command that run it as it is: `sudo cat`, `time cat`, `{ cat`, `if cat`.
const SHELL_WRAPPER_WORD = /^(?:sudo|command|exec|nohup|time|env|builtin|\{|!|if|then|else|elif|do|while|until)$/i;
// A word that's an output redirection (PowerShell's `*>` too), or `<&`, with its target in the next word
// (`2>`, `&>`), or with it joined on (`2>/dev/null`, `2>&1`, `>|log`).
const SHELL_REDIRECTION_WORD = /^(?:\d*|\*|\{\w+\})(?:&>>?|>>?|>&|>\||<&)$/;
const SHELL_REDIRECTION_AT = /^(?:\d*|\*|\{\w+\})(?:&>>?|>>?|>&|>\||<&)./;
const SHELL_REDIRECTION_HEAD = /^(?:\d*|\*|\{\w+\})(?:&>>?|>>?|>&|>\||<&)/;

// A command's name without its folder or .exe: `/usr/bin/cat` and `cat.exe` are cat.
function commandName(value) {
  const base = value.slice(Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\")) + 1);
  return base.replace(/\.exe$/i, "");
}

// Where a command's own name is, past the words that only run it (`sudo`, `env`, `cmd /c`), variables it sets
// and redirections before it (`2>/dev/null cat`). A wrapper word may be quoted or escaped, as in `"sudo" cat`
// or `\time cat`: the shell takes its quotes off before it looks the word up. A quoted `x=1` is a command's
// name, not a variable.
function commandStart(words, dialect, from = 0) {
  let index = from;
  while (index < words.length) {
    const { value, quoted } = words[index];
    const hasNext = index + 1 < words.length;
    if (SHELL_WRAPPER_WORD.test(value)) index += words[index + 1]?.value === "--" ? 2 : 1;
    else if (!quoted && SHELL_REDIRECTION_WORD.test(value) && hasNext) index += 2;
    else if (!quoted && SHELL_REDIRECTION_AT.test(value)) index += 1;
    else if (quoted && !/^cmd$/i.test(commandName(value))) break;
    else if (dialect === "bash" && /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/.test(value)) index += 1;
    // `function f { cat .env; }`: the body's first command comes after the name.
    else if (dialect === "bash" && !quoted && value === "function" && hasNext) index += 2;
    else if (dialect === "powershell" && /^\$[^=]*[-+*/%?]?=$/.test(value)) index += 1;
    else if (
      dialect === "powershell" &&
      /^\$\S+$/.test(value) &&
      hasNext &&
      /^(?:\?\?|[-+*/%?])?=$/.test(words[index + 1].value)
    ) {
      index += 2;
    } else if (/^cmd$/i.test(commandName(value)) && hasNext && CMD_SWITCHES.test(words[index + 1].value)) {
      const past = pastCmdSwitches(words, index);
      if (past < 0) break;
      index = past;
    } else break;
  }
  return index;
}

// Whether the shell takes a parsed word as a redirection: "word" for one with its target in the next word,
// "at" for one with its target joined on, or null. Its operator can't be quoted or escaped (`2\>x`, `"2>x"`),
// but its target can (`2>"/dev/null"`). A word that isn't the parser's own, a PowerShell group's value, is no
// redirection.
function shellRedirection(word) {
  if (word.quoted || word.quotedAt === undefined) return null;
  if (SHELL_REDIRECTION_WORD.test(word.value)) return word.quotedAt === -1 ? "word" : null;
  const head = SHELL_REDIRECTION_HEAD.exec(word.value);
  if (!head || (word.quotedAt !== -1 && word.quotedAt < head[0].length)) return null;
  return "at";
}

// A command's words with each PowerShell group's words right after the word it's in, so a group that's a
// copy's last word stays its destination.
function withGroupValues(words) {
  return words.flatMap((word) => (word.values ? [word, ...word.values] : [word]));
}

// ---------- Shells inside shells ----------

// PowerShell's -Command, as short as it takes it: -c, -co, ... -command.
const POWERSHELL_COMMAND_SWITCH = /^[-/]c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$/i;
// Shells that run the text they're given: the switch that names that text, and the quote rules it's read
// with.
const SHELL_INVOKERS = [
  // xonsh runs the commands in its -c text as a shell does: `xonsh -c "cat .env"`.
  { name: /^(?:(?:ba|z|da|k|mk|a|fi)?sh|xonsh)$/i, dialect: "bash", run: /^-[A-Za-z]*c[A-Za-z]*$/ },
  { name: /^(?:pwsh|powershell)$/i, dialect: "powershell", run: POWERSHELL_COMMAND_SWITCH },
  { name: /^cmd$/i, dialect: "cmd", run: /^\/\/?[ckr]$/i },
  { name: /^wsl$/i, dialect: "bash", run: /^(?:-e|--exec|--)$/ },
  { name: /^eval$/i, dialect: null, run: null },
  { name: /^(?:iex|Invoke-Expression)$/i, dialect: "powershell", run: null },
];
// PowerShell's -EncodedCommand and its short forms, whose text is Base64 of UTF-16.
const POWERSHELL_ENCODED =
  /^[-/](?:ec|e(?:n(?:c(?:o(?:d(?:e(?:d(?:c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?)?)?)?)?)?)?)?)$/i;
// cmd's /c, /k or /r with other switches or its text glued on: `/d/c`, `/v:on/c`, `/ctype`, and Git Bash's
// `//ctype` (see CMD_SWITCHES). Anchored, and each repeat is one switch with any value up to the next `/`, so
// it can't backtrack more than the word is long.
const CMD_GLUED_RUN = /^(?:\/+[a-z](?::[^/\s]*)?)*?\/+[ckr]/i;
// A word of cmd switches alone, `/d`, `/d/c`, `/v:on/c`, and the ones ending in /c, /k or /r. Git Bash turns
// a leading `//c` into `/c` for a Windows program, and cmd reads `///c` as `/c` too, so any run of slashes
// counts.
const CMD_SWITCHES = /^(?:\/+[a-z](?::[^/\s]*)?)+$/i;
const CMD_RUN_LAST = /\/[ckr]$/i;
// How deep shells inside shells (`bash -c "pwsh -c '…'"`) are read.
const SHELL_NEST_MAX = 4;

// `cmd /d /s /c type .env`, `cmd /d/c type .env`: past the switches up to /c or /k, where the command it runs
// starts; -1 when no /c or /k ends them.
function pastCmdSwitches(words, cmdAt) {
  let at = cmdAt + 1;
  while (at < words.length && CMD_SWITCHES.test(words[at].value) && !CMD_RUN_LAST.test(words[at].value)) {
    at += 1;
  }
  if (at >= words.length || !CMD_SWITCHES.test(words[at].value) || !CMD_RUN_LAST.test(words[at].value)) return -1;
  return at + 1;
}

// The texts a shell inside the command will run, with the rules it reads them by: `bash -c '…'`, `pwsh
// -Command …`, `cmd /c …`, `eval …`, a shell given a here-document.
function nestedShellTexts(words, nameAt, dialect, heredocs) {
  const name = commandName(words[nameAt].value);
  const invoker = SHELL_INVOKERS.find((entry) => entry.name.test(name));
  if (!invoker) return [];
  const inner = invoker.dialect || dialect;
  const rest = words.slice(nameAt + 1);
  const texts = [];
  const at = invoker.run ? rest.findIndex((word) => !word.quoted && invoker.run.test(word.value)) : -1;
  texts.push(
    rest
      .slice(at + 1)
      .map((word) => word.value)
      .join(" "),
  );
  // An empty quoted word, `find /v "" .env`'s string, is kept as `""` in one more reading, so the words
  // after it keep their places.
  const run = rest.slice(at + 1);
  if (invoker.dialect === "cmd" && run.some((word) => word.quoted && word.value === "")) {
    texts.push(run.map((word) => (word.quoted && word.value === "" ? '""' : word.value)).join(" "));
  }
  // cmd also finds /c or /k glued to the text it runs or to the switches before it: `cmd /c"type .env"`,
  // `cmd /ctype .env`, `cmd /d/c type .env`.
  if (invoker.dialect === "cmd") {
    const glued = rest.findIndex((word) => CMD_GLUED_RUN.test(word.value) && !invoker.run.test(word.value));
    if (glued >= 0 && (at < 0 || glued < at)) {
      const { value } = rest[glued];
      const after = value.slice(CMD_GLUED_RUN.exec(value)[0].length);
      const following = rest.slice(glued + 1);
      texts.push([after, ...following.map((word) => word.value)].join(" "));
      // In a cmd terminal, `cmd /ctype "a&b" .env` keeps its quotes, so the `&` inside them ends nothing.
      // Read both ways: from Bash, a quoted `&` with no blank space reaches cmd bare and does end a command.
      if (following.some((word) => word.quoted)) {
        texts.push([after, ...following.map((word) => (word.quoted ? `"${word.value}"` : word.value))].join(" "));
      }
    }
  }
  if (at < 0) {
    for (const word of rest) if (/[\s;&|<>()`]/.test(word.value)) texts.push(word.value);
  }
  if (inner === "powershell") {
    const encoded = rest.findIndex((word) => POWERSHELL_ENCODED.test(word.value));
    if (encoded >= 0 && encoded + 1 < rest.length) {
      texts.push(Buffer.from(rest[encoded + 1].value, "base64").toString("utf16le"));
    }
  }
  texts.push(...heredocs);
  return texts.map((text) => [text, inner]);
}

// ---------- Lead-ins ----------

// Options of a lead-in that take the next word as their value, unless it's glued on (`-uroot`,
// `--user=root`). `short` holds the letters, `long` the names. `all`: every option takes a value but the
// flags listed.
function takesValue(value, { short = "", long = [], all = false }) {
  if (value.startsWith("--")) return !value.includes("=") && (all ? !long.includes(value) : long.includes(value));
  if (all) return [...value.slice(1)].some((letter) => !short.includes(letter));
  return value.length === 2 && short.includes(value[1]);
}

// The index of the first word past a lead-in's options, from `at`. A `--` ends them.
function pastOptions(words, from, options, quoted = false) {
  let at = from;
  while (at < words.length && (quoted || !words[at].quoted) && /^-./.test(words[at].value)) {
    if (words[at].value === "--") return at + 1;
    at += takesValue(words[at].value, options) ? 2 : 1;
  }
  return at;
}

const SUDO_OPTIONS = {
  short: "ugCprtUDRTh",
  long: ["--user", "--group", "--close-from", "--prompt", "--role", "--type", "--other-user", "--chdir", "--host"],
};
const DOCKER_GLOBAL = { short: "cHl", long: ["--context", "--host", "--log-level", "--config"] };
const COMPOSE_GLOBAL = {
  short: "fp",
  long: ["--file", "--project-name", "--profile", "--env-file", "--project-directory"],
};
const DOCKER_EXEC = { short: "euw", long: ["--env", "--env-file", "--user", "--workdir", "--detach-keys", "--index"] };
// `docker run` and `compose run` have many options with values, so all but these flags take one.
const DOCKER_RUN = {
  all: true,
  short: "dirtPT",
  long: ["--rm", "--init", "--privileged", "--read-only", "--detach", "--interactive", "--tty", "--publish-all"].concat(
    ["--no-deps", "--service-ports", "--use-aliases", "--no-TTY", "--build", "--remove-orphans"],
  ),
};
const SSH_OPTIONS = { short: "bcDEeFIiJLlmOopQRSWwB" };

// What a lead-in runs: `{ from, to }`, the words of the command it runs as given, or `{ text, dialect }`, a
// line a shell runs, or null. `nameAt` is where the lead-in's name is, as commandStart finds it, and `name`
// its name in lower case. A `sudo` that commandStart passed over leaves `nameAt` at its first option.
function leadInRuns(words, nameAt, name, dialect) {
  const afterSudo = nameAt > 0 && /^(?:sudo|doas)$/i.test(commandName(words[nameAt - 1].value));
  if (afterSudo && /^-./.test(words[nameAt].value)) {
    return { from: pastOptions(words, nameAt, SUDO_OPTIONS), to: words.length };
  }
  function from(at) {
    return { from: at, to: words.length };
  }
  const afterEnvOrTime = nameAt > 0 && !words[nameAt].quoted && /^-./.test(words[nameAt].value);
  const before = afterEnvOrTime ? commandName(words[nameAt - 1].value).toLowerCase() : "";
  if (before === "env") return from(pastAssignments(words, pastOptions(words, nameAt, ENV_OPTIONS)));
  if (before === "time") return from(pastOptions(words, nameAt, TIME_OPTIONS));
  const wrapped = wrapperRuns(words, nameAt, name);
  if (wrapped) return wrapped;
  if (name === "nice") return from(pastOptions(words, nameAt + 1, { short: "n", long: ["--adjustment"] }));
  if (name === "timeout") {
    // The time limit comes after the options, then the command.
    return from(pastOptions(words, nameAt + 1, { short: "sk", long: ["--signal", "--kill-after"] }) + 1);
  }
  if (name === "xargs") {
    const long = ["--arg-file", "--delimiter", "--max-args", "--max-procs", "--max-chars"];
    return from(pastOptions(words, nameAt + 1, { short: "adEILnPs", long }));
  }
  if (name === "call" && dialect === "cmd") return from(nameAt + 1);
  if (name === "find") return findExecRuns(words, nameAt);
  if (name === "watch") {
    const at = pastOptions(words, nameAt + 1, { short: "nq", long: ["--interval", "--equexit"] });
    return lineOf(words.slice(at));
  }
  if (name === "ssh") return lineOf(words.slice(pastOptions(words, nameAt + 1, SSH_OPTIONS) + 1));
  if (name === "kubectl" && words[nameAt + 1]?.value === "exec") {
    const dashes = words.findIndex((word, at) => at > nameAt && !word.quoted && word.value === "--");
    return dashes > 0 ? from(dashes + 1) : null;
  }
  const container = containerCommand(words, nameAt, name);
  return container && container.runs;
}

// ---------- Wrappers that run the command after them ----------

const PACKAGE_OPTIONS = {
  short: "pC",
  long: ["--package", "--dir", "--cwd", "--prefix", "--filter", "--workspace", "--userconfig", "--registry"],
};
const NPM_OPTIONS = { ...PACKAGE_OPTIONS, short: "pCw" };

// Each wrapper's options that take the next word as their value, and how many words it takes after them
// before the command: `chrt -i 0 cat`, `gosu node cat`. Some only run a command after a subcommand.
const WRAPPERS = {
  tini: { options: { short: "pe" }, skip: 0 },
  "dumb-init": { options: { long: ["--rewrite"] }, skip: 0 },
  gosu: { options: {}, skip: 1 },
  "su-exec": { options: {}, skip: 1 },
  chpst: { options: { short: "uUbe/nlLmdopfcrta" }, skip: 0 },
  setuidgid: { options: {}, skip: 1 },
  "s6-setuidgid": { options: {}, skip: 1 },
  setpriv: {
    options: { long: ["--reuid", "--regid", "--ruid", "--euid", "--rgid", "--egid", "--groups", "--bounding-set"] },
    skip: 0,
  },
  envdir: { options: {}, skip: 1 },
  "s6-envdir": { options: {}, skip: 1 },
  npx: { options: NPM_OPTIONS, skip: 0 },
  pnpx: { options: PACKAGE_OPTIONS, skip: 0 },
  bunx: { options: PACKAGE_OPTIONS, skip: 0 },
  npm: { options: NPM_OPTIONS, subcommand: /^(?:exec|x)$/, skip: 0 },
  pnpm: { options: PACKAGE_OPTIONS, subcommand: /^(?:exec|dlx)$/, skip: 0 },
  yarn: { options: PACKAGE_OPTIONS, subcommand: /^(?:exec|dlx)$/, skip: 0 },
  bun: { options: PACKAGE_OPTIONS, subcommand: /^x$/, skip: 0 },
  stdbuf: { options: { short: "ioe", long: ["--input", "--output", "--error"] }, skip: 0 },
  ionice: { options: { short: "cnpPuWt", long: ["--class", "--classdata", "--pid", "--pgid", "--uid"] }, skip: 0 },
  chrt: { options: { short: "TPD", long: ["--sched-runtime", "--sched-period", "--sched-deadline"] }, skip: 1 },
  taskset: { options: { short: "", long: [] }, skip: 1 },
  setsid: { options: { short: "", long: [] }, skip: 0 },
  flock: { options: { short: "wE", long: ["--timeout", "--conflict-exit-code"] }, skip: 1 },
  strace: {
    options: { short: "abeEIoOpPsSuUX", long: ["--output", "--attach", "--string-limit", "--user", "--trace"] },
    skip: 0,
  },
  ltrace: { options: { short: "aAeEflnopsSuDLx", long: ["--output"] }, skip: 0 },
  unbuffer: { options: { short: "", long: [] }, skip: 0 },
  doas: { options: { short: "uC", long: [] }, skip: 0 },
  runuser: { options: { short: "ugGwc", long: ["--user", "--group", "--supp-group", "--command"] }, skip: 0 },
  busybox: { options: { short: "", long: [] }, skip: 0 },
};
// env's and time's options, for `env -i cat` and `time -p cat`.
const ENV_OPTIONS = { short: "uCS", long: ["--unset", "--chdir", "--split-string"] };
const TIME_OPTIONS = { short: "of", long: ["--output", "--format"] };

// The words a wrapper runs, past its options and the words it takes before the command, or null for a word
// that isn't a wrapper. `taskset -p` and `chrt -p` act on a running process, and `flock` with `-c` runs a
// line, which is read as a shell's.
function wrapperRuns(words, nameAt, name) {
  if (!hasOwn(WRAPPERS, name)) return null;
  const wrapper = WRAPPERS[name];
  // A quoted option reaches the wrapper just as a bare one does, including `"--"`.
  let at = pastOptions(words, nameAt + 1, wrapper.options, true);
  if (wrapper.subcommand) {
    if (!wrapper.subcommand.test(words[at]?.value)) return null;
    at = pastOptions(words, at + 1, wrapper.options, true);
  }
  const optionWords = words.slice(nameAt + 1, at).map((word) => word.value);
  if (wrapper.options === NPM_OPTIONS) {
    const call = optionWords.find((value) => /^(?:-c|--call)(?:=|$)/.test(value));
    if (call) {
      const given = call.indexOf("=");
      return given < 0 ? lineOf(words.slice(at)) : lineOf([{ value: call.slice(given + 1) }]);
    }
  }
  if (name === "yarn" && at + 1 === words.length && /\s/.test(words[at].value)) return lineOf(words.slice(at));
  if (/^(?:taskset|chrt)$/.test(name) && optionWords.some((value) => /^-[a-z]*p|^--pid$/.test(value))) return null;
  const runAt = at + wrapper.skip;
  const runsLine = /^(?:-c|--command)$/.test(words[runAt]?.value ?? "");
  if (name === "flock" && runsLine) return lineOf(words.slice(runAt + 1));
  if (name === "runuser" && optionWords.some((value) => /^(?:-c|--command)$/.test(value))) return null;
  return runAt < words.length ? { from: runAt, to: words.length } : null;
}

// The first word past `NAME=value` words, as env takes them before its command.
function pastAssignments(words, from) {
  let at = from;
  while (at < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[at].value)) at += 1;
  return at;
}

// find's tests that run a command on what it finds.
const FIND_EXEC = /^-(?:exec|execdir|ok|okdir)$/;

// The words `find -exec` and the like run, up to the `;` or `+` that ends them.
function findExecRuns(words, nameAt) {
  const execAt = (word, index) => index > nameAt && !word.quoted && FIND_EXEC.test(word.value);
  const at = words.findIndex(execAt);
  if (at < 0) return null;
  let to = at + 1;
  while (to < words.length && !/^(?:;|\+)$/.test(words[to].value)) to += 1;
  return { from: at + 1, to };
}

// A line a shell runs, from words a program joins with spaces (`ssh host env`, `watch env`), or null for
// none. Text on its own lines is left to the line test, as for `bash -c`.
function lineOf(words) {
  const line = words.map((word) => word.value).join(" ");
  return line.trim() && !line.includes("\n") ? { text: line, dialect: "bash" } : null;
}

// Local files a container command takes, and the command it runs past the image or service name.
// A volume takes the host path before the colon. The rest names a place inside the container.
function containerCommand(words, nameAt, name) {
  if (!/^(?:docker|podman|docker-compose)$/.test(name)) return null;
  let at = name === "docker-compose" ? nameAt + 1 : pastOptions(words, nameAt + 1, DOCKER_GLOBAL);
  if (name !== "docker-compose" && words[at]?.value === "compose") at = pastOptions(words, at + 1, COMPOSE_GLOBAL);
  else if (name === "docker-compose") at = pastOptions(words, at, COMPOSE_GLOBAL);
  else if (words[at] && words[at].value === "container") at += 1;
  const sub = words[at]?.value;
  if (sub === "cp") {
    const first = words[pastOptions(words, at + 1, {})];
    const source = first && first.value;
    // A source like app:/file is inside the container. A drive letter can start a local path.
    const remote = /^[^/\\:]+:/.test(source) && !/^[a-z]:[/\\]/i.test(source);
    return { sources: source && !remote ? [source] : [], volumes: [], runs: null };
  }
  if (sub !== "exec" && sub !== "run") return null;
  const volumes = [];
  const sources = [];
  let target = at + 1;
  while (target < words.length && !words[target].quoted && /^-./.test(words[target].value)) {
    const option = words[target++];
    if (option.value === "--") break;
    const volume = sub === "run" && /^(?:--(volume|mount)(?:=|$)|-v=?)/.exec(option.value);
    if (!volume) {
      if (takesValue(option.value, sub === "exec" ? DOCKER_EXEC : DOCKER_RUN)) target += 1;
      continue;
    }
    const attached = option.value.slice(volume[0].length);
    const word = attached ? option : words[target++];
    if (!word) break;
    const value = attached || word.value;
    const source = volume[1] === "mount" ? bindSource(value) : volumeSource(value);
    if (source) {
      volumes.push(word);
      sources.push(source);
    }
  }
  const runs = target + 1 < words.length ? { from: target + 1, to: words.length } : null;
  return { sources, volumes, runs };
}

function volumeSource(value) {
  const colon = value.indexOf(":", /^[a-z]:[/\\]/i.test(value) ? 2 : 0);
  return colon > 0 ? value.slice(0, colon) : null;
}

function bindSource(value) {
  if (!/(?:^|,)type=bind(?:,|$)/.test(value)) return null;
  const source = /(?:^|,)(?:source|src)=([^,]+)/.exec(value);
  return source && source[1];
}

// ---------- Start-Process ----------

// Start-Process and its aliases, its parameters that take a value, and those that don't. Some names stand for
// another one (`-Args` is `-ArgumentList`). PowerShell takes any start of a name that only one name has.
const START_PROCESS = /^(?:start-process|saps|start)$/i;
const START_SAME = { pspath: "filepath", path: "filepath", args: "argumentlist", rsi: "redirectstandardinput" };
const START_VALUES = [
  ...["filepath", "pspath", "path", "argumentlist", "args", "credential", "workingdirectory", "verb", "windowstyle"],
  ...["redirectstandarderror", "rse", "redirectstandardinput", "rsi", "redirectstandardoutput", "rso", "environment"],
  ...["erroraction", "ea", "warningaction", "wa", "informationaction", "infa", "progressaction", "proga"],
  ...["errorvariable", "ev", "warningvariable", "wv", "informationvariable", "iv", "outvariable", "ov"],
  ...["outbuffer", "ob", "pipelinevariable", "pv"],
];
const START_SWITCHES = [
  ...["loaduserprofile", "lup", "nonewwindow", "nnw", "passthru", "wait", "usenewenvironment"],
  ...["whatif", "wi", "confirm", "cf", "verbose", "vb", "debug", "db"],
];

// A Start-Process parameter word, as { name } for one that takes a value (its full name, or "other" when the
// start given fits more than one), with `glued` for a value after a colon (`-FilePath:cat`), or { name: null }
// for a switch or a name Start-Process doesn't have. Not a parameter at all: null.
function startParameter(value) {
  const match = /^[-–—]([A-Za-z]+)(?::([\s\S]*))?$/.exec(value);
  if (!match) return null;
  const given = match[1].toLowerCase();
  const all = START_VALUES.concat(START_SWITCHES);
  const fits = all.includes(given) ? [given] : all.filter((name) => name.startsWith(given));
  if (!fits.length || fits.some((name) => START_SWITCHES.includes(name))) return { name: null };
  const names = new Set(fits.map((name) => START_SAME[name] || name));
  return { name: names.size === 1 ? [...names][0] : "other", glued: match[2] };
}

// What a Start-Process command runs, as the text of its program and arguments, and the file it gives the
// program as input (`-RedirectStandardInput`), or null when the words aren't one. Without names, the first
// value is the program and the next its arguments. An argument list may be a comma list, `'-c','cat .env'`:
// each word but the last is marked `listed` by the parser.
function startedProcess(words, nameAt) {
  if (words[nameAt].quoted || !START_PROCESS.test(words[nameAt].value)) return null;
  const given = { filepath: [], argumentlist: [], redirectstandardinput: [] };
  const loose = [];
  for (let at = nameAt + 1; at < words.length;) {
    const parameter = words[at].quoted ? null : startParameter(words[at].value);
    if (parameter && !parameter.name) {
      at += 1;
      continue;
    }
    let values;
    if (parameter && parameter.glued) {
      values = [parameter.glued];
      at += 1;
    } else {
      let end = parameter ? at + 1 : at;
      while (end < words.length - 1 && words[end].listed) end += 1;
      values = words.slice(parameter ? at + 1 : at, end + 1).map((word) => word.value);
      at = end + 1;
    }
    if (!parameter) loose.push(values);
    else if (given[parameter.name]) given[parameter.name].push(...values);
  }
  if (!given.filepath.length && loose.length) given.filepath.push(...loose.shift());
  for (const values of loose) given.argumentlist.push(...values);
  const program = given.filepath[0];
  if (!program) return null;
  const shown = /\s/.test(program) ? `'${program.replace(/'/g, "''")}'` : program;
  return { text: [shown, ...given.argumentlist].join(" "), input: given.redirectstandardinput[0] || null };
}

// ---------- Inline code ----------

// A name in quotes inside inline code, its quotes escaped or not: `'.env'`, `".env"`, `` `.env` ``, `\".env\"`.
// A long run of backslashes is read once, not once for each backslash in it: the name ends in something other
// than a backslash or is one backslash, and a match starts only where a run of backslashes does.
const CODE_STRING = String.raw`(?<!\\)\\*(['"${"`"}])([^'"${"`"}]*?[^'"${"`"}\\]|\\)\\*\1`;
const CODE_OPENS = String.raw`\b(?:open|readFileSync|readFile|createReadStream)\s*\(\s*`;
const CODE_OPEN_STRING = new RegExp(CODE_OPENS + CODE_STRING, "gi");
// pathlib: `Path(".env").read_text()`, `pathlib.Path('.env').read_bytes()`, `Path('.env').open()`.
const CODE_PATH_READ = new RegExp(
  String.raw`\bPath\s*\(\s*${CODE_STRING}\s*\)\s*\.\s*(?:read_text|read_bytes|open)\s*\(`,
  "g",
);
// A path joined in the call: `open(os.path.join('.', '.env'))`, or node's readFileSync of `__dirname` and `'.env'`
// joined by path.join.
const CODE_OPEN_JOIN = new RegExp(String.raw`${CODE_OPENS}(?:os\.)?path\.join\s*\(([^()]*)\)`, "gi");
// A variable given to the call, `readFileSync(p)`, and where the code sets it to a name, `const p='.env'`.
const CODE_OPEN_NAME = new RegExp(String.raw`${CODE_OPENS}([A-Za-z_$][\w$]*)\s*[,)]`, "gi");
// A name set to a quoted string in inline code, `p = '.env'`, where the name isn't part of a longer name or a
// property (`a.p`). Same case as written.
const CODE_SET_NAME = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*/g;
const CODE_SET_STRING = new RegExp(CODE_STRING, "y");

// The file names inline code in a command opens: `python -c "print(open(\".env\").read())"`, pathlib, a
// joined path, node's `fs.readFileSync(".env")` or one given through a variable. A joined path keeps only its
// quoted parts, so `__dirname` joined with `'.env'` is `.env`, as `__dirname` is the working folder for `node -e`.
// These are read anywhere in the command. The reads of other languages are read only in
// the part a language runs (see languageReaders).
function embeddedReaders(command) {
  const names = [];
  for (const match of command.matchAll(CODE_OPEN_STRING)) names.push(match[2]);
  for (const match of command.matchAll(CODE_PATH_READ)) names.push(match[2]);
  for (const match of command.matchAll(CODE_OPEN_JOIN)) {
    const parts = [...match[1].matchAll(new RegExp(CODE_STRING, "g"))].map((part) => part[2]);
    if (parts.length) names.push(path.posix.join(...parts));
  }
  let values = null;
  for (const match of command.matchAll(CODE_OPEN_NAME)) {
    values = values || codeAssignments(command);
    if (values.has(match[1])) names.push(values.get(match[1]));
  }
  for (const part of languageParts(command)) names.push(...languageReaders(part.code, part.name));
  return names;
}

// Each name inline code sets to a quoted string, and the string it's set to first, read in one pass over the
// code.
function codeAssignments(command) {
  const values = new Map();
  for (const match of command.matchAll(CODE_SET_NAME)) {
    if (values.has(match[1])) continue;
    CODE_SET_STRING.lastIndex = match.index + match[0].length;
    const set = CODE_SET_STRING.exec(command);
    if (set) values.set(match[1], set[2]);
  }
  return values;
}

// ---------- Other languages' reads ----------

// A quoted name as CODE_STRING reads it, and also with PowerShell's backtick before each quote:
// `` File.read(`".env`") `` inside `pwsh -Command "…"`.
const BACKTICK = "`";
const LANGUAGE_QUOTE_OPEN = String.raw`(?<!\\)(?:\\*|${BACKTICK}(?=["']))`;
const LANGUAGE_QUOTE_CLOSE = String.raw`(?:\\*|${BACKTICK})`;
const LANGUAGE_QUOTED_TEXT = String.raw`([^'"${BACKTICK}]*?[^'"${BACKTICK}\\]|\\)`;
const LANGUAGE_STRING = String.raw`${LANGUAGE_QUOTE_OPEN}(['"${BACKTICK}])${LANGUAGE_QUOTED_TEXT}${LANGUAGE_QUOTE_CLOSE}\1`;
// The calls that read a whole file in the languages one-liners are often written in: Python's and Lua's open,
// Node's fs, PHP's file_get_contents and the calls that print or parse a file, R's readLines and
// readChar, Lua's io.lines, Deno's read calls, and Ruby's File and IO reads.
const LANGUAGE_READ_CALLS = [
  "open|readFileSync|readFile|createReadStream|file_get_contents|highlight_file|show_source|parse_ini_file",
  "readLines|readChar|readTextFileSync|readTextFile",
  String.raw`io\s*\.\s*lines`,
  String.raw`(?:File|IO)\s*\.\s*(?:read|readlines|foreach|binread)!?`,
  // Ruby's YAML and JSON loaders, which read the whole file, and Bun's mapped file.
  String.raw`(?:YAML|Psych|JSON)\s*\.\s*(?:load_file|safe_load_file|unsafe_load_file)|Bun\s*\.\s*mmap`,
].join("|");
const LANGUAGE_OPENS = String.raw`\b(?:${LANGUAGE_READ_CALLS})\s*\(\s*`;
const LANGUAGE_OPEN_STRING = new RegExp(LANGUAGE_OPENS + LANGUAGE_STRING, "gi");
// Ruby's call with no brackets: `File.read ".env"`.
const RUBY_BARE_READ = new RegExp(
  String.raw`\b(?:File|IO)\s*\.\s*(?:read|readlines|foreach|binread)\s+${LANGUAGE_STRING}`,
  "g",
);
// Perl's open of a handle, with a mode or without: `open(F, ".env")`, `open my $f, '<', '.env'`. The handle
// is a bareword in capitals or a `$` variable, as Perl writes them.
const PERL_HANDLE = String.raw`(?:(?:my\s+)?[$]\w+|[A-Z][A-Z0-9_]*)`;
// A read mode may name layers: `"<:encoding(UTF-8)"`, `'<:raw'`.
const PERL_MODE = String.raw`\\*['"][<+]?(?::[\w-]+(?:\([\w-]*\))?)*\\*['"]\s*,\s*`;
const PERL_OPEN_HANDLE = String.raw`\bopen\s*\(?\s*${PERL_HANDLE}\s*,\s*`;
const CODE_PERL_OPEN = new RegExp(String.raw`${PERL_OPEN_HANDLE}(?:${PERL_MODE})?${LANGUAGE_STRING}`, "g");
// PHP's file(), which reads the whole file: `file('.env')`. Lower case, as PHP writes it, so Java's and
// Groovy's `new File(...)`, which opens nothing, isn't one.
const CODE_FILE_CALL = new RegExp(String.raw`(?<![\w$.])file\s*\(\s*${LANGUAGE_STRING}`, "g");
// Groovy's and Kotlin's read of a File: `new File(".env").text`, `.readLines()`, `.getText()`, and Groovy's
// readers, `.eachLine { … }`, `.newReader()`, `.withReader { … }`.
const GROOVY_FILE_READS = [
  "text|getText|readLines|readBytes|bytes",
  "eachLine|newReader|withReader|newInputStream|withInputStream|eachByte",
].join("|");
const CODE_FILE_TEXT = new RegExp(
  String.raw`\bnew\s+File\s*\(\s*${LANGUAGE_STRING}\s*\)\s*\.\s*(?:${GROOVY_FILE_READS})\b`,
  "g",
);
// Ruby's File.new and Pathname read with a method after them: `File.new(".env").read`,
// `Pathname(".env").read`.
// A read mode may follow the name (`File.new(".env", "r")`, `mode: "rb"`); a write mode (`"w"`) doesn't
// match, so a write isn't one.
const RUBY_READ_MODE = String.raw`(?:\s*,\s*(?:mode\s*:\s*)?\\*['"]r[bt]?\+?(?::[\w-]+)?\\*['"])?`;
const RUBY_OBJECT_READ = new RegExp(
  String.raw`\b(?:File\s*\.\s*new|Pathname(?:\s*\.\s*new)?)\s*\(\s*` +
    String.raw`${LANGUAGE_STRING}${RUBY_READ_MODE}\s*\)\s*\.\s*` +
    String.raw`(?:read|readlines|each_line|gets|readline|binread|lines)\b`,
  "g",
);
// Opens with a read mode or none: PHP's `fopen(".env", "r")`, Node's `fs.openSync('.env', 'r')`.
const MODE_OPEN = new RegExp(
  String.raw`\b(?:fopen|openSync)\s*\(\s*${LANGUAGE_STRING}\s*(?:\)|,\s*\\*['"${BACKTICK}]r)`,
  "g",
);
// PHP's include and require, which print a file with no PHP in it, and its SplFileObject.
// The space after `(` is read only when there is a `(`, so a long run of spaces is read once.
const PHP_RUNS_FILE = new RegExp(
  String.raw`(?:\b(?:include|require)(?:_once)?\s*(?:\(\s*)?|\bnew\s+SplFileObject\s*\(\s*)${LANGUAGE_STRING}`,
  "g",
);
// Bun's import of a file as text: `await import("./.env", { with: { type: "text" } })`.
const TEXT_IMPORT = new RegExp(
  String.raw`\bimport\s*\(\s*${LANGUAGE_STRING}\s*,\s*\{\s*(?:with|assert)\s*:\s*\{\s*type\s*:\s*\\*['"]text`,
  "g",
);
// Reads whose name is too common to look for in every language: Perl's Path::Tiny and File::Slurp, R's scan.
const PERL_MODULE_READ = new RegExp(
  String.raw`(?:\bpath\s*\(\s*${LANGUAGE_STRING}\s*\)\s*->\s*(?:slurp|lines|openr|filehandle)|` +
    String.raw`\b(?:read_file|read_lines|read_text|read_binary)\s*\(\s*${LANGUAGE_STRING.replace("\\1", "\\3")})`,
  "g",
);
const R_SCAN = new RegExp(String.raw`\bscan\s*\(\s*${LANGUAGE_STRING}`, "g");
// Nushell's open, its name quoted or not: `nu -c 'open .env'`.
const NU_OPEN = /\bopen\s+(?:-r\s+|--raw\s+)*\\*['"]?([^\s'"|;)\\]+)/g;
// Ruby's other ways to write a name: `%q(.env)`, `%q[.env]`, and a name joined to the working folder,
// `Dir.pwd + "/.env"` or `File.join(Dir.pwd, ".env")`. Each is written back as a plain quoted name.
const RUBY_PERCENT_STRING = /%[qQ]?(?:\(([^()'"]*)\)|\[([^[\]'"]*)\]|\{([^{}'"]*)\})/g;
const RUBY_PWD = String.raw`(?:Dir\s*\.\s*(?:pwd|getwd)|__dir__)`;
const RUBY_PWD_PLUS = new RegExp(String.raw`${RUBY_PWD}\s*\+\s*(\\*['"])\/`, "g");
const RUBY_PWD_JOIN = new RegExp(String.raw`File\s*\.\s*join\s*\(\s*${RUBY_PWD}\s*,\s*([^(),]+?)\s*\)`, "g");
// Tcl's open, its name unquoted: `[open .env]`.
const CODE_TCL_OPEN = /\[\s*open\s+"?([^\s"[\]]+)/g;
// A name joined from quoted pieces in the call that reads it, with `+` or PHP's `.`: `open('.e'+'nv')`,
// `file_get_contents('.e'.'nv')`.
const LANGUAGE_OPENS_AT = new RegExp(LANGUAGE_OPENS, "gi");
const CODE_PIECE = String.raw`(?:'[^']*'|"[^"]*")`;
const CODE_PIECES = new RegExp(String.raw`^\s*${CODE_PIECE}(?:\s*[+.]\s*${CODE_PIECE})+\s*$`);
// How far a call's first argument is read for pieces, and how many calls are, so a long command costs no
// more.
const CODE_ARGUMENT_MAX = 400;
const CODE_JOINED_CALLS_MAX = 32;

// The call's first argument when it's quoted pieces joined with `+` or `.`, joined; otherwise null. Escapes
// before a quote, a backslash or PowerShell's backtick, are taken off first.
function joinedArgument(command, from) {
  const text = command.slice(from, from + CODE_ARGUMENT_MAX).replace(/(?:\\+|`)(?=['"])/g, "");
  let quote = null;
  let end = 0;
  for (; end < text.length; end += 1) {
    const character = text[end];
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === "'" || character === '"') quote = character;
    else if (character === "," || character === ")") break;
  }
  const argument = text.slice(0, end);
  if (!CODE_PIECES.test(argument)) return null;
  return [...argument.matchAll(/'([^']*)'|"([^"]*)"/g)].map((piece) => piece[1] ?? piece[2]).join("");
}

// The file names the read calls of Ruby, PHP, Perl, R, Lua, Deno, Bun, Groovy and Tcl open in code a
// language runs, and a name joined from quoted pieces in any of them, Python's and Node's too.
function languageReaders(written, language = "") {
  const code = plainRubyNames(written);
  const names = [];
  const patterns = [LANGUAGE_OPEN_STRING, RUBY_BARE_READ, CODE_PERL_OPEN, CODE_FILE_CALL, CODE_FILE_TEXT];
  patterns.push(RUBY_OBJECT_READ, MODE_OPEN, PHP_RUNS_FILE, TEXT_IMPORT);
  if (language === "perl") patterns.push(PERL_MODULE_READ);
  if (language === "rscript") patterns.push(R_SCAN);
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) names.push(match[2] ?? match[4]);
  }
  if (language === "nu") for (const match of code.matchAll(NU_OPEN)) names.push(match[1]);
  for (const match of code.matchAll(CODE_TCL_OPEN)) names.push(match[1]);
  names.push(...bunReads(code));
  let calls = 0;
  for (const match of code.matchAll(LANGUAGE_OPENS_AT)) {
    const joined = joinedArgument(code, match.index + match[0].length);
    if (joined) names.push(joined);
    calls += 1;
    if (calls >= CODE_JOINED_CALLS_MAX) break;
  }
  return names;
}

// The code with Ruby's percent strings and names joined to the working folder written as plain quoted names.
function plainRubyNames(code) {
  if (!/%|Dir|__dir__/.test(code)) return code;
  return code
    .replace(RUBY_PERCENT_STRING, (_, ...inner) => `"${inner.slice(0, 3).find((text) => text !== undefined)}"`)
    .replace(RUBY_PWD_JOIN, "$1")
    .replace(RUBY_PWD_PLUS, "$1");
}

// ---------- Bun's file ----------

// Bun.file() opens nothing until something reads it, so code that only checks the file (`.exists()`, `.size`,
// `.type`) reads nothing. A read is one of its read methods, after any `.slice(…)`, or the file handed on:
// to a call, into a list or object, or returned, as in `Bun.write("out", Bun.file(".env"))`.
const BUN_CALL_ARGUMENTS = String.raw`\((?:[^()]|\([^()]*\))*\)`;
const BUN_MORE_ARGUMENTS = String.raw`(?:,(?:[^()]|\([^()]*\))*)?`;
const BUN_FILE_CALL = new RegExp(
  String.raw`\bBun\s*\.\s*file\s*\(\s*${LANGUAGE_STRING}\s*${BUN_MORE_ARGUMENTS}\)`,
  "g",
);
const BUN_SLICES = String.raw`(?:\s*\??\.\s*slice\s*${BUN_CALL_ARGUMENTS})*`;
const BUN_READ_NAMES = "text|json|arrayBuffer|bytes|stream|formData";
// A read method named in brackets may be in a template, escaped or not (`` [`text`] ``), or named by a
// variable and called, `f[read]()`, which may be any method.
const BUN_KEY_QUOTE = String.raw`\\*['"\x60]`;
const BUN_READ_CALL = [
  String.raw`\??\.\s*(?:${BUN_READ_NAMES})\b`,
  String.raw`\[\s*${BUN_KEY_QUOTE}(?:${BUN_READ_NAMES})${BUN_KEY_QUOTE}\s*\]`,
  String.raw`\[\s*[A-Za-z_$][\w$]*\s*\]\s*\(`,
].join("|");
const BUN_READ_METHOD = String.raw`${BUN_SLICES}\s*(?:${BUN_READ_CALL})`;
const BUN_READ_AFTER = new RegExp("^" + BUN_READ_METHOD);
const BUN_HANDED_OPEN = String.raw`(?:[(,[{:]|=>|\breturn)\s*(?:await\s+)?`;
const BUN_HANDED_CLOSE = String.raw`${BUN_SLICES}\s*[,)\]};]`;
const BUN_HANDED_BEFORE = new RegExp(BUN_HANDED_OPEN + "$");
const BUN_HANDED_AFTER = new RegExp("^" + BUN_HANDED_CLOSE);
// `if (f)` and `while (f)` test that the file is there. They don't read it or hand it on. A method of the
// same name, as in `o.if(f)`, is a call.
const BUN_TESTED_BEFORE = /(?<![\w$]|\.\s*)(?:if|while)\s*\(\s*$/;
// `assert(f)` and `Boolean(f)` test it too, when their answer isn't handed on: at a statement's start, after
// `!`, `&&`, `||` or `?`, as the test of an `if` or `while`, or printed by a console call.
const BUN_TEST_CALL_BEFORE = new RegExp(
  String.raw`(?:^|[;{}\n!?]|&&|\|\||(?<![\w$.])(?:if|while)\s*\()\s*(?<![\w$.])(?:assert|Boolean)\s*\(\s*$`,
);
const BUN_TEST_CALL_END = /(?<![\w$.])(?:assert|Boolean)\s*\(\s*$/;
// A mention of assert or Boolean that isn't a plain call: a parameter, a name set or imported, a key, a
// function's name. Code with one may make the call hand the file back.
const BUN_TEST_NAME_NOT_CALLED = /(?<![\w$.])(?:assert|Boolean)(?![\w$])(?!\s*\()|\bfunction\s+(?:assert|Boolean)\b/;
// Bun.write's first argument is where the data goes, so the file there is written, not read.
const BUN_WRITTEN_BEFORE = /(?<![\w$.])Bun\s*\.\s*write\s*\(\s*$/;
// Code that may change a global or one of Bun's members: Bun or Bun.write set or handed on, a key named
// write, or the calls that change any object's members. There the calls above may do something else.
const BUN_GLOBALS_CHANGED = new RegExp(
  String.raw`(?<![\w$.])Bun\s*(?:[^\s.]|\.\s*[\w$]+\s*=(?!=))|\bwrite\s*:|['"\x60]write['"\x60]|` +
    String.raw`\b(?:globalThis|window|self|Proxy|Reflect|defineProperty|defineProperties|assign|eval|Function)\b`,
);
// The members that give a plain value, not the file's text: whether the file is there, its size, type, name,
// time and stat, a writer to it, or deleting it. A name set to one of them doesn't hold the file.
const BUN_VALUE_NAMES = "exists|size|type|name|lastModified|stat|writer|delete";
const BUN_VALUE_MEMBER = String.raw`\??\.\s*(?:${BUN_VALUE_NAMES})\b|\[\s*['"](?:${BUN_VALUE_NAMES})['"]\s*\]`;
const BUN_VALUE_AFTER = new RegExp("^" + BUN_SLICES + String.raw`\s*(?:${BUN_VALUE_MEMBER})`);
// The rest of a statement, and a second Bun.file call in it. A comma before `name =` starts the next name
// of a declaration, as in `const a = …, b = …`.
const BUN_STATEMENT = /^[^;\n]*/;
const BUN_NEXT_DECLARED = /,\s*[A-Za-z_$][\w$]*\s*=(?![=>])/g;
const BUN_FILE_WORD = /\bBun\s*\.\s*file\b/;
// Printing a Bun file shows its name and type, not what it holds. The file is among a console call's
// arguments.
const BUN_PRINTED_BEFORE = /\bconsole\s*\.\s*\w+\s*\((?:[^()]|\([^()]*\))*$/;
// `const file = Bun.file(".env")`: the name the file is kept in, read on in the rest of the code. A name may
// be written in another script (`文件`), or be an object's member (`o.f`).
const BUN_LETTER = String.raw`A-Za-z_$\u00AA-\uFFFF`;
const BUN_WORD = String.raw`[${BUN_LETTER}][\w$\u00AA-\uFFFF]*`;
const BUN_NAME = String.raw`(?<![\w$.\u00AA-\uFFFF])(${BUN_WORD}(?:\.${BUN_WORD})*)`;
const BUN_SET_TO = String.raw`\s*(?<![=!<>])=\s*(?:await\s+)?`;
const BUN_KEPT_BEFORE = new RegExp(BUN_NAME + BUN_SET_TO + "$");
// `const g = f;`: a kept file set to another name, found from the name it's kept in.
const BUN_SET_AGAIN = String.raw`=\s*(?:await\s+)?`;
const BUN_STATEMENT_END = String.raw`\s*(?:[;,\n]|$)`;
// How many Bun.file calls are read, and how far a kept file is followed into other names, so a long command
// costs no more.
const BUN_CALLS_MAX = 32;
const BUN_NAMES_DEEP = 6;
const BUN_NAMES_WIDE = 4;
// Steps shared by every kept file in one command: each name followed and each place it's handed on or kept
// again. A command past it is read as far as it got.
const BUN_STEPS_MAX = 64;
const BUN_PRINT_LOOK_BACK = 80;

// True when `kept`, the name a Bun file is kept in, is read later in the code, handed on, or kept in another
// name that is.
function keptFileRead(code, kept, steps, depth = 0) {
  steps.left -= 1;
  if (steps.left < 0) return false;
  const name = kept.replace(/[$.]/g, "\\$&");
  const own = String.raw`(?<![\w$.\u00AA-\uFFFF])${name}(?![\w$\u00AA-\uFFFF])`;
  if (new RegExp(own + BUN_READ_METHOD).test(code)) return true;
  // Handed on by `||`, `??`, `&&` or `? :`, which give the file back, read as handed on. Not where a member
  // follows, as in `f && f.size`: that gives the member, and a read member is found above.
  const branchBefore = String.raw`(?:\|\||\?\?|&&|(?<![?.])\?(?![.?]))\s*${own}(?!\s*(?:\??\.|\[))`;
  const branchAfter = String.raw`${own}\s*(?:\|\||\?\?)`;
  if (new RegExp(`${branchBefore}|${branchAfter}`).test(code)) return true;
  const handedOn = new RegExp(BUN_HANDED_OPEN + own + BUN_HANDED_CLOSE, "g");
  for (const handed of code.matchAll(handedOn)) {
    const before = code.slice(Math.max(0, handed.index - BUN_PRINT_LOOK_BACK), handed.index + 1);
    const after = code.slice(handed.index + handed[0].length - 1);
    // A test or a write costs no step, so many `if (f)` can't use up the steps before a read.
    if (handed[0].startsWith("(") && bunHandedUnread(before, after, steps.testCalls)) continue;
    steps.left -= 1;
    if (steps.left < 0) return false;
    // Only the file itself given to a console call is printed; `console.log([f][0].text())` reads it.
    if (!/^[(,]/.test(handed[0]) || !BUN_PRINTED_BEFORE.test(before)) return true;
  }
  if (depth >= BUN_NAMES_DEEP) return false;
  // Found from the name itself, which is quicker than trying every word before an `=`.
  const keptAgain = new RegExp(BUN_SET_AGAIN + own + BUN_SLICES + BUN_STATEMENT_END, "g");
  let names = 0;
  for (const again of code.matchAll(keptAgain)) {
    steps.left -= 1;
    if (steps.left < 0) return false;
    const before = code.slice(Math.max(0, again.index - BUN_PRINT_LOOK_BACK), again.index + 1);
    const other = BUN_KEPT_BEFORE.exec(before);
    if (!other) continue;
    names += 1;
    if (names > BUN_NAMES_WIDE) break;
    const rest = code.slice(again.index + again[0].length);
    if (keptFileRead(rest, other[1], steps, depth + 1)) return true;
  }
  return false;
}

// The part of a statement up to the next name a declaration sets, when the comma before it is outside any
// brackets: in `(a, b = c)` the comma is inside, so it's the whole statement.
function bunStatementPart(statement) {
  // Brackets are counted once from left to right, so a long statement costs one pass.
  // Brackets inside quotes don't count, and a comma inside quotes isn't a new name.
  let depth = 0;
  let quote = null;
  let counted = 0;
  for (const next of statement.matchAll(BUN_NEXT_DECLARED)) {
    for (; counted < next.index; counted += 1) {
      const character = statement[counted];
      if (quote) {
        if (character === "\\") counted += 1;
        else if (character === quote) quote = null;
      } else if ("'\"`".includes(character)) quote = character;
      else if ("([{".includes(character)) depth += 1;
      else if (")]}".includes(character)) depth -= 1;
    }
    if (depth === 0 && !quote) return statement.slice(0, next.index);
  }
  return statement;
}

// True when a file handed on at `before` and `handed` only goes where nothing reads it: tested in `if (…)`
// or written to as Bun.write's first argument. `testCalls` is false when the code may have changed what
// those calls do, and then only `if` and `while` count.
function bunHandedUnread(before, handed, testCalls) {
  if (BUN_TESTED_BEFORE.test(before)) return true;
  if (!testCalls) return false;
  if (BUN_TEST_CALL_BEFORE.test(before)) return true;
  const outside = before.replace(BUN_TEST_CALL_END, "");
  if (outside !== before && BUN_PRINTED_BEFORE.test(outside)) return true;
  return BUN_WRITTEN_BEFORE.test(before) && /^\s*,/.test(handed);
}

// A name set once to a quoted name, to pieces joined with `+`, to the one name of a loop's list, or to a
// Bun file's `.name`: `const x = ".env"`, `for (const n of [".env"])`, `const n = Bun.file(".env").name`.
const BUN_PATH_PIECES = String.raw`(${CODE_PIECE}(?:\s*\+\s*${CODE_PIECE})*)`;
const BUN_PATH_SET = new RegExp(
  String.raw`\b(?:const|let|var)\s+(${BUN_WORD})\s*=\s*(?:${BUN_PATH_PIECES}|Bun\s*\.\s*file\s*\(\s*(${CODE_PIECE})\s*\)\s*\.\s*name\b)|` +
    String.raw`\bfor\s*\(\s*(?:const|let|var)\s+(${BUN_WORD})\s+of\s*\[\s*(${CODE_PIECE})\s*\]\s*\)`,
  "g",
);

// The code with `Bun.file(x)` written as `Bun.file("…")` where x is a name set once to a name (see
// BUN_PATH_SET).
function bunNamesWritten(code) {
  if (!/\bBun\s*\.\s*file\s*\(\s*[^\s'"`]/.test(code)) return code;
  const values = new Map();
  const unquote = (piece) => piece.replace(/\\(?=['"])/g, "").slice(1, -1);
  for (const match of code.matchAll(BUN_PATH_SET)) {
    const name = match[1] ?? match[4];
    const pieces = match[2] ?? match[3] ?? match[5];
    const value = pieces
      .split(/\s*\+\s*/)
      .map(unquote)
      .join("");
    values.set(name, values.has(name) ? null : value);
  }
  if (!values.size) return code;
  const call = new RegExp(String.raw`\bBun\s*\.\s*file\s*\(\s*(${BUN_WORD})\s*(?=[,)])`, "g");
  return code.replace(call, (whole, name) => {
    const value = values.get(name);
    if (!value || /["\\]/.test(value)) return whole;
    return `Bun.file("${value}"`;
  });
}

// The names Bun.file opens in code that reads them.
function bunReads(written) {
  const code = bunNamesWritten(written);
  const names = [];
  const unread = new Set();
  const changed = BUN_GLOBALS_CHANGED.test(code) || BUN_TEST_NAME_NOT_CALLED.test(code);
  const steps = { left: BUN_STEPS_MAX, testCalls: !changed };
  let calls = 0;
  for (const match of code.matchAll(BUN_FILE_CALL)) {
    calls += 1;
    if (calls > BUN_CALLS_MAX) break;
    const before = code.slice(Math.max(0, match.index - BUN_PRINT_LOOK_BACK), match.index);
    const rest = code.slice(match.index + match[0].length);
    if (BUN_READ_AFTER.test(rest)) {
      names.push(match[2]);
      continue;
    }
    const handed = BUN_HANDED_BEFORE.test(before) && BUN_HANDED_AFTER.test(rest);
    if (handed && bunHandedUnread(before, rest, steps.testCalls)) continue;
    if (handed && !BUN_PRINTED_BEFORE.test(before)) {
      names.push(match[2]);
      continue;
    }
    // `Bun.file(p).name && Bun.file(p)` can still leave the file in the name.
    const statement = bunStatementPart(BUN_STATEMENT.exec(rest)[0]);
    if (BUN_VALUE_AFTER.test(rest) && !BUN_FILE_WORD.test(statement)) continue;
    const kept = BUN_KEPT_BEFORE.exec(before);
    // A name not read after an earlier call isn't read after a later one either, so it's looked for once.
    if (!kept || unread.has(kept[1])) continue;
    if (keptFileRead(rest, kept[1], steps)) names.push(match[2]);
    else unread.add(kept[1]);
  }
  return names;
}

// ---------- Perl and Ruby given files ----------

// Perl's and Ruby's switches that take the next word as their value when nothing is glued on: the code for
// -e (and Perl's -E), and Ruby's -r, -I, -C and -E.
const SCRIPT_CODE_SWITCH = { perl: "eE", ruby: "e" };
const SCRIPT_VALUE_SWITCH = { perl: "", ruby: "rICE" };
// Switches whose value is the rest of their word: `-MFoo`, `-i.bak`, `-F,`.
const SCRIPT_GLUED_SWITCH = { perl: "MmIiFxCdDV", ruby: "iFxK" };
// Switches that may take digits glued on and are followed by more switches: `-l0ne`, `-0777ne`, `-W0ne`.
const SCRIPT_DIGITS_SWITCH = { perl: "l0", ruby: "0WT" };
// Code that reads the files after it: Perl's `<>`, `<<>>`, `<ARGV>` and readline, Ruby's ARGF, `$<`, its
// gets, readline and readlines with no receiver, and a file named by ARGV handed to a read.
const ARGV_READ_CALL = String.raw`\.\s*(?:read|readlines|foreach|binread|new|open)\s*`;
const ARGV_READ = String.raw`(?:File|IO|Pathname)\s*(?:${ARGV_READ_CALL})?\(?\s*ARGV\b`;
const SCRIPT_READS_ARGUMENTS = new RegExp(
  String.raw`<<?>>?|<ARGV>|\bARGF\b|\$<|(?<![\w.$:>])(?:gets|readlines|readline)\b|${ARGV_READ}`,
);
// With -i, what the loop prints goes back into the file. Code that is one plain substitution prints nothing
// else: Perl's `s/a/b/` and Ruby's `sub(/a/, "b")` or `gsub`. No `$`, `@`, `#`, `(` or backslash in the
// parts, so no variable, interpolated code, `(?{…})` or `/e` can print the file somewhere else.
// Switches that load or run code of their own: Perl's -M, -m and -d (the debugger), Ruby's -r.
const SCRIPT_LOADS_CODE = { perl: "Mmd", ruby: "r" };
// Variables set before the program that load code or a debugger into it.
const SCRIPT_SETUP_VARIABLE = /^(?:PERL5OPT|PERL5DB|PERL5LIB|PERLLIB|RUBYOPT|RUBYLIB)=/;
const SCRIPT_PLAIN_SUBSTITUTION = {
  perl: /^s([/|#!,:])(?:(?!\1)[^$@\\(])*\1(?:(?!\1)[^$@\\(])*\1[gimsx]*;?$/,
  ruby: /^g?sub\s*\(\s*\/[^#\\(/]*\/[imx]*\s*,\s*(?:"[^"#\\]*"|'[^'\\]*')\s*\)\s*;?$/,
};

// The words naming files a Perl or Ruby one-liner reads: those after its code when -n or -p loops over them
// (`perl -ne print .env`, `ruby -pe '' .env`) or its code reads them (`perl -e 'print <>' .env`, `ruby -e
// 'puts ARGF.read' .env`). A script run from a file reads the words after it with -n or -p. Null when it
// reads none.
function scriptReadOperands(words, nameAt) {
  // A version after the name is the same language: `perl5.36`, `ruby3.3`. JRuby reads as Ruby does.
  const language = commandName(words[nameAt].value)
    .toLowerCase()
    .replace(/(?<![\d.])[\d.]+$/, "")
    .replace(/^jruby$/, "ruby");
  if (language === "php") return phpScriptFile(words, nameAt);
  if (language !== "perl" && language !== "ruby") return null;
  let loops = false;
  let inPlace = false;
  let loadsModule = false;
  let keepsCopy = false;
  let codeParts = 0;
  let code = null;
  let at = nameAt + 1;
  for (; at < words.length && !words[at].quoted && /^-./.test(words[at].value); at += 1) {
    const { value } = words[at];
    if (value === "--") {
      at += 1;
      break;
    }
    if (value.startsWith("--")) continue;
    for (let letter = 1; letter < value.length; letter += 1) {
      const switchLetter = value[letter];
      const rest = value.slice(letter + 1);
      if ("np".includes(switchLetter)) loops = true;
      // `-i.bak` keeps a copy of the file under another name, so only a bare -i counts. A module loaded
      // with -M or -m can run code of its own.
      if (switchLetter === "i" && !rest) inPlace = true;
      if (switchLetter === "i" && rest) keepsCopy = true;
      if (SCRIPT_LOADS_CODE[language].includes(switchLetter)) loadsModule = true;
      const takesCode = SCRIPT_CODE_SWITCH[language].includes(switchLetter);
      if (takesCode || SCRIPT_VALUE_SWITCH[language].includes(switchLetter)) {
        const given = rest || words[at + 1]?.value || "";
        if (takesCode) codeParts += 1;
        if (takesCode) code = (code ?? "") + given;
        if (!rest) at += 1;
        break;
      }
      if (SCRIPT_GLUED_SWITCH[language].includes(switchLetter)) break;
      if (SCRIPT_DIGITS_SWITCH[language].includes(switchLetter)) {
        const digits = /^(?:x[0-9a-fA-F]+|[0-9]*)/.exec(rest)[0];
        letter += digits.length;
      }
    }
  }
  // With no -e, the first word left is the script's file.
  const files = code === null ? words.slice(at + 1) : words.slice(at);
  if (!loops && !(code !== null && SCRIPT_READS_ARGUMENTS.test(code))) return null;
  // Two or more -e parts are joined by a line break, which can turn part of one into a comment.
  const plain = codeParts === 1 && SCRIPT_PLAIN_SUBSTITUTION[language].test(code.trim());
  const setUp = words.slice(0, nameAt).some((word) => SCRIPT_SETUP_VARIABLE.test(word.value));
  if (inPlace && plain && !loadsModule && !setUp && !keepsCopy) return null;
  return files;
}

// ---------- PHP given a file ----------

// PHP's switches that take the next word as their value, and those that give it code to run instead of a
// file.
const PHP_VALUE_SWITCH = /^-[cdzt]$|^-S$/;
const PHP_CODE_SWITCH = /^(?:-[rBRE]|-a|--run|--process-begin|--process-code|--process-end|--interactive)$/;

// The file PHP runs, which prints any text outside `<?php` as it is: `php .env`, `php -f .env`. Null when PHP
// is given code or no file.
function phpScriptFile(words, nameAt) {
  for (let at = nameAt + 1; at < words.length; at += 1) {
    const { value, quoted } = words[at];
    if (quoted || !/^-./.test(value)) return [words[at]];
    if (value === "--") return words[at + 1] ? [words[at + 1]] : null;
    if (PHP_CODE_SWITCH.test(value)) return null;
    if (value === "-f" || value === "--file") return words[at + 1] ? [words[at + 1]] : null;
    if (PHP_VALUE_SWITCH.test(value)) at += 1;
  }
  return null;
}

module.exports = {
  SHELL_WRAPPER_WORD,
  SHELL_INVOKERS,
  POWERSHELL_ENCODED,
  CMD_GLUED_RUN,
  CMD_SWITCHES,
  CMD_RUN_LAST,
  SHELL_NEST_MAX,
  SHELL_REDIRECTION_WORD,
  SHELL_REDIRECTION_AT,
  SHELL_REDIRECTION_HEAD,
  commandName,
  commandStart,
  nestedShellTexts,
  shellRedirection,
  withGroupValues,
  takesValue,
  pastOptions,
  leadInRuns,
  containerCommand,
  startedProcess,
  START_PROCESS,
  embeddedReaders,
  scriptReadOperands,
};
