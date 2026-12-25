"use strict";
/* global require, module */

const { GUARD_GONE_MESSAGE } = require("../limits-and-messages.js");

// ---------- The crash step around a Claude Code hook ----------

// Claude Code goes ahead when a hook exits with anything but 0 or 2, so a Guard that crashes before
// it can answer would let the prompt or command through. On macOS and Linux the hook runs Guard
// through this sh step. It passes on Guard's answer when Guard printed its answered mark, and
// otherwise gives the failed check's answer that setup wrote into the hook.
// Its words after the script: the failed answer's stdout, its exit code, then Node and Guard's words.
const CRASH_STEP_NAME = "clotr-guard";

// A removed Guard or Node lets the command go ahead with this note.
const GONE_ANSWER = JSON.stringify({ systemMessage: GUARD_GONE_MESSAGE });
// The whole step sits in single quotes on the hook's line, where fish reads a backslash before a quote mark
// its own way. So the note's apostrophes are written \u0027, which JSON reads back as an apostrophe.
const GONE_ANSWER_UNQUOTED = GONE_ANSWER.replace(/'/g, "\\u0027");

function singleQuoted(text) {
  return `'${text.replace(/'/g, "'\\''")}'`;
}

// ---------- Finding Node and Guard ----------

// Only a node or script that isn't there at all counts as removed. An empty or broken script is a crash.
// When an upgrade or an uninstall has taken either away, the hook goes ahead with the note, as 0.1.4's
// couldn't start. It never runs a node or clotr-guard found on PATH, which could be a project's own.
// NODE_OPTIONS is cleared first. A preload there that prints to stdout would come before Guard's answer,
// which Claude Code then can't read, or after its mark, which reads as a crash.
function findStep(goneAnswer) {
  return [
    "unset NODE_OPTIONS",
    "answer=$1 code=$2",
    "shift 2",
    `gone=${singleQuoted(goneAnswer)}`,
    'if [ ! -e "$1" ] || [ ! -e "$2" ]; then',
    "  printf '%s\\n' \"$gone\"",
    "  exit 0",
    "fi",
  ];
}

const FIND_STEP = findStep(GONE_ANSWER_UNQUOTED);

// ---------- Running Guard ----------

// Guard runs in the background so a watcher can end it if the hook itself is ended (a timeout or an
// interrupt). Without that, a Guard stuck before it answers would keep running after the hook.
// The watcher holds none of the hook's pipes, so it never keeps Claude Code waiting.
// sleep isn't built into sh. `command -p` looks it up on the system's own PATH, never the person's,
// which can hold a project's bin folder.
const SYSTEM_SLEEP = "command -p sleep";

// Where the system has no sleep there, as on NixOS, the watcher hands over to this one, run by the
// Node the hook names. sh can't wait without sleep, and the hook can't learn Guard's process id
// without a file, so its own TERM trap can't end Guard.
const NODE_WATCHER = [
  "const [hook, guard] = process.argv.slice(1).map(Number);",
  "function alive(id) { try { process.kill(id, 0); return true; } catch (error) { return error.code === `EPERM`; } }",
  "setInterval(() => {",
  "  if (!alive(guard)) process.exit();",
  "  if (alive(hook)) return;",
  "  try { process.kill(guard, `SIGKILL`); } catch {}",
  "  process.exit();",
  "}, 100);",
].join("\n");

// Some shells, like yash, keep a subshell between `$!` and a background command. `exec` makes `$!`
// Guard itself, so the watcher's kill reaches it.
const START_GUARD =
  '    { CLOTR_GUARD_ANSWER_MARK=1; export CLOTR_GUARD_ANSWER_MARK; exec "$@" 2>&1 1>&4 4>&- <&3 3<&-; } &';
const NODE_WATCHER_STEP = `exec "$1" -e ${singleQuoted(NODE_WATCHER)} "$hook" "$guard"`;

// The steps unreleased builds wrote started Guard without `exec`, and their watchers ran the sleep
// found on PATH or just stopped with no system sleep.
const OLD_START_GUARD = '    CLOTR_GUARD_ANSWER_MARK=1 "$@" 2>&1 1>&4 4>&- <&3 3<&- &';

function runStep({ sleep, noSleep, startGuard }) {
  return [
    "hook=$$",
    "mark='clotr-guard answered'",
    "sep='clotr-guard exit'",
    // The hook's stderr waits on fd 5, closed inside `$( )`, so no subshell keeps a copy of it.
    "exec 5>&2 2>/dev/null",
    // Guard's stdout goes out through fd 4, its stderr is caught, and then the status and stderr follow.
    // A background command reads /dev/null unless told otherwise, so the event is passed on through fd 3.
    "result=$( exec 5>&-; { errors=$( exec 3<&0",
    startGuard,
    "    guard=$!",
    `    ( while kill -0 "$hook" && kill -0 "$guard"; do ${sleep} 0.1 || ${sleep} 1 || ${noSleep}; done`,
    '      kill -0 "$hook" || kill -9 "$guard" ) </dev/null >/dev/null 2>&1 3<&- 4>&- &',
    "    watcher=$!",
    '    wait "$guard"',
    "    status=$?",
    '    kill "$watcher"',
    '    exit "$status" )',
    '  printf \'\\n%s %s\\n.%s\' "$sep" "$?" "$errors"; } 4>&1 )',
    "exec 2>&5 5>&-",
  ];
}

const RUN_STEP = runStep({ sleep: SYSTEM_SLEEP, noSleep: NODE_WATCHER_STEP, startGuard: START_GUARD });
const SYSTEM_SLEEP_RUN_STEP = runStep({ sleep: SYSTEM_SLEEP, noSleep: "exit", startGuard: OLD_START_GUARD });
const PATH_SLEEP_RUN_STEP = runStep({ sleep: "sleep", noSleep: "exit", startGuard: OLD_START_GUARD });

// ---------- Reading Guard's answer ----------

const ANSWER_STEP = [
  'output=${result%%"',
  '$sep "*}',
  'rest=${result#*"',
  '$sep "}',
  'status=${rest%%"',
  '"*}',
  'errors=${rest#*"',
  '."}',
  '[ -z "$errors" ] || printf \'%s\\n\' "$errors" >&2',
  // Guard's answer is everything before its mark, which is its last line.
  'body=${output%"$mark',
  '"}',
  'case $output in *"$mark',
  '") answered=1 ;; *) answered= ;; esac',
  'case $body in "" | *"',
  '") ;; *) answered= ;; esac',
  'if [ "$status" = 2 ]; then',
  "  printf '%s' \"$body\"",
  "  exit 2",
  "fi",
  'if [ "$status" = 0 ] && [ -n "$answered" ]; then',
  "  printf '%s' \"$body\"",
  "  exit 0",
  "fi",
  "printf '%s\\n' \"$answer\"",
  'exit "$code"',
];

// ---------- The whole step ----------

// sh holds off a signal while it waits on `$( )`, so the steps run in a background subshell and
// the hook waits with `wait`, which a trapped signal ends at once. The hook then exits as a failed
// hook would, and the watcher ends Guard. The subshell gets the event through fd 3.
const OUTER_START = ["trap 'exit 130' INT", "trap 'exit 143' TERM", "trap 'exit 129' HUP", "exec 3<&0", "("];
const OUTER_END = [") <&3 3<&- &", 'wait "$!"', 'exit "$?"'];

const CRASH_STEP = [...OUTER_START, ...FIND_STEP, ...RUN_STEP, ...ANSWER_STEP, ...OUTER_END].join("\n");

// ---------- The older steps ----------

// Setup still reads them as Guard's, so it replaces or removes those hooks.
// Guard 0.1.5 and 0.1.6 wrote this one, with the note's apostrophes as they are.
const OLDER_FIND_STEP = findStep(GONE_ANSWER);
const QUOTED_NOTE_CRASH_STEP = [...OUTER_START, ...OLDER_FIND_STEP, ...RUN_STEP, ...ANSWER_STEP, ...OUTER_END].join(
  "\n",
);

// Unreleased builds wrote the rest.
const SYSTEM_SLEEP_CRASH_STEP = [
  ...OUTER_START,
  ...OLDER_FIND_STEP,
  ...SYSTEM_SLEEP_RUN_STEP,
  ...ANSWER_STEP,
  ...OUTER_END,
].join("\n");
const PATH_SLEEP_CRASH_STEP = [
  ...OUTER_START,
  ...OLDER_FIND_STEP,
  ...PATH_SLEEP_RUN_STEP,
  ...ANSWER_STEP,
  ...OUTER_END,
].join("\n");

// Some also ran the node or clotr-guard on PATH once the ones the step named were gone.
const PATH_FALLBACK_FIND_STEP = [
  "answer=$1 code=$2",
  "shift 2",
  `gone=${singleQuoted(GONE_ANSWER)}`,
  // The `.` after the path keeps a folder name's own last newline, which `$( )` would drop. A
  // relative name gets `./`, so cd never reads it as `-`.
  'real_folder() { ( unset CDPATH; case $1 in /*) ;; *) set -- "./$1" ;; esac',
  '  cd -P -- "$1" && pwd -P && echo . ) 2>/dev/null; }',
  // Whether a program found on PATH sits outside the project. Only its folder is resolved, since
  // plain sh has no portable way to read a link.
  "outside_project() {",
  "  case $1 in /*) ;; *) return 1 ;; esac",
  "  folder=${1%/*}",
  '  folder=$(real_folder "${folder:-/}") || return 1',
  '  folder=${folder%"',
  '."}',
  '  project=$(real_folder "${CLAUDE_PROJECT_DIR:-.}") || return 1',
  '  project=${project%"',
  '."}',
  '  case $folder/ in "${project%/}/"*) return 1 ;; esac',
  "}",
  // A script that's gone, as when nvm removes the Node folder a global Guard was installed in, gives
  // way to the clotr-guard on PATH outside the project, still run by the Node chosen below. A
  // project's own clotr-guard never runs, like its own node. With none the hook goes ahead with the note.
  'if [ ! -e "$2" ]; then',
  "  by_name=$(command -v clotr-guard) || by_name=",
  '  outside_project "$by_name" || { printf \'%s\\n\' "$gone"; exit 0; }',
  "  node=$1",
  "  shift 2",
  '  set -- "$node" "$by_name" "$@"',
  "fi",
  'if [ ! -e "$1" ]; then',
  "  node=$(command -v node) || node=",
  '  outside_project "$node" || { printf \'%s\\n\' "$gone"; exit 0; }',
  "  shift",
  '  set -- "$node" "$@"',
  "fi",
];
const PATH_FALLBACK_CRASH_STEP = [
  ...OUTER_START,
  ...PATH_FALLBACK_FIND_STEP,
  ...PATH_SLEEP_RUN_STEP,
  ...ANSWER_STEP,
  ...OUTER_END,
].join("\n");

// The words sh gets to run Guard's words through the step, with the failed answer `failed`.
function withCrashStep(words, failed) {
  return ["-c", CRASH_STEP, CRASH_STEP_NAME, failed.stdout || "", String(failed.code || 0), ...words];
}

// Guard's own words (Node first) in the words withCrashStep wrote, or null for any other words.
function wordsInsideCrashStep(args) {
  if (!Array.isArray(args) || args.length < 6) return null;
  if (args[0] !== "-c" || args[2] !== CRASH_STEP_NAME) return null;
  const steps = [
    CRASH_STEP,
    QUOTED_NOTE_CRASH_STEP,
    SYSTEM_SLEEP_CRASH_STEP,
    PATH_SLEEP_CRASH_STEP,
    PATH_FALLBACK_CRASH_STEP,
  ];
  if (!steps.includes(args[1])) return null;
  if (typeof args[3] !== "string" || args[3].length > 4096) return null;
  if (args[4] !== "0" && args[4] !== "2") return null;
  return args.slice(5);
}

module.exports = {
  CRASH_STEP,
  CRASH_STEP_NAME,
  QUOTED_NOTE_CRASH_STEP,
  SYSTEM_SLEEP_CRASH_STEP,
  PATH_SLEEP_CRASH_STEP,
  PATH_FALLBACK_CRASH_STEP,
  withCrashStep,
  wordsInsideCrashStep,
};
