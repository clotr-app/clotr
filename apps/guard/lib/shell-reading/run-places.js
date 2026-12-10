"use strict";
/* global module */

// Where in a command text is run, not just written: so a read in another language, or code built as it
// runs, counts only there, and `echo "iex ('g'+'c .e'+'nv')"` or `grep "File.read('.env')"` stays a mention.

// ---------- Quotes ----------

// A quote that's run as code when it comes right after one of these: a shell's -c or -Command, cmd's /c, a
// language's -e or -c (PHP's -r, Node's -p), eval, iex and Invoke-Expression. The switch counts only after
// the program's name, so `grep -e "…"` or `grep -c "…"` is a search.
// A version may follow a language's name, as distributions install them: `ruby3.2`, `php8.3`, `perl5.36`.
const RUNNING_PROGRAM = [
  String.raw`(?:ba|z|da|k|mk|a|fi)?sh|pwsh|powershell|cmd|wsl|xonsh|nu`,
  String.raw`(?:j?ruby|perl|php|python|node|lua)[\d.]*|py|nodejs|deno|bun|Rscript|groovy|crystal|elixir|osascript`,
].join("|");
const RUNNING_SWITCH = String.raw`-c|-co|-com|-comm|-comma|-comman|-command|\/c|\/k|-e|-E|--eval|eval|-r|--run|-B|-p`;
const RUNNER_CALL = String.raw`(?:${RUNNING_PROGRAM})(?:\.exe)?\s+(?:-[\w-]+\s+)*?(?:${RUNNING_SWITCH})`;
const RUNNER_BEFORE_QUOTE = new RegExp(
  String.raw`(?:^|[\s;&|(\\/])(?:${RUNNER_CALL}|eval|iex|Invoke-Expression)\s*$`,
  "i",
);
// How far before a quote its runner is looked for.
const RUNNER_REACH = 80;

// ---------- Here-documents ----------

// A here-document's start, `<<'EOF'`, `<<-EOF`, but not a here-string's `<<<`.
const HEREDOC_START = /(?<!<)<<(?!<)-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1/g;
// Programs that run the here-document they're given; any other program (`cat`, `tee`) keeps it as data.
const HEREDOC_RUNNER = new RegExp(String.raw`^(?:${RUNNING_PROGRAM}|irb|pry|tclsh|luajit|source)$`, "i");
// How many here-documents one command is looked at for, so a long run of `<<` costs no more.
const HEREDOCS_MAX = 32;

// The program a here-document is given: the first word of its line, without a folder or `.exe`.
function heredocProgram(command, lineStart, at) {
  const firstWord = /^\s*(\S+)/.exec(command.slice(lineStart, at))?.[1] ?? "";
  const name = firstWord.slice(Math.max(firstWord.lastIndexOf("/"), firstWord.lastIndexOf("\\")) + 1);
  return name.replace(/\.exe$/i, "");
}

// The ranges of here-document text that's only data: written to a file or shown, not run. Each body is
// read once, and the next here-document is looked for after it.
function heredocDataRanges(command) {
  const ranges = [];
  const starts = new RegExp(HEREDOC_START.source, "g");
  let found = 0;
  let match;
  while ((match = starts.exec(command)) !== null) {
    found += 1;
    if (found > HEREDOCS_MAX) break;
    const lineEnd = command.indexOf("\n", match.index);
    // With no line break after it, no here-document here or later has a body.
    if (lineEnd < 0) break;
    const lineStart = command.lastIndexOf("\n", match.index) + 1;
    const bodyStart = lineEnd + 1;
    const ending = new RegExp(String.raw`^[ \t]*${match[2]}[ \t]*$`, "gm");
    ending.lastIndex = bodyStart;
    const end = ending.exec(command);
    const bodyEnd = end ? end.index : command.length;
    if (!HEREDOC_RUNNER.test(heredocProgram(command, lineStart, match.index))) ranges.push([bodyStart, bodyEnd]);
    if (!end) break;
    starts.lastIndex = Math.max(starts.lastIndex, end.index + end[0].length);
  }
  return ranges;
}

// ---------- Run places ----------

// Answers whether the text at a place runs: outside quotes, inside a `$(…)`, or in a quote handed to
// something that runs it, and not in a here-document that's only data. Places are asked in rising order, so
// the command is read once from start to end however many are asked. A backslash or a backtick escapes the
// next character inside double quotes, as Bash and PowerShell read them.
function runPlaces(command) {
  const frames = [{ quote: null, opened: -1, depth: 0 }];
  const dataRanges = /<</.test(command) ? heredocDataRanges(command) : [];
  let index = 0;
  function step() {
    const frame = frames[frames.length - 1];
    const character = command[index];
    if (frame.quote === "'") {
      if (character === "'") frame.quote = null;
    } else if (frame.quote === '"') {
      if (character === "$" && command[index + 1] === "(") {
        frames.push({ quote: null, opened: -1, depth: 1 });
        index += 1;
      } else if (character === "\\" || character === "`") index += 1;
      else if (character === '"') frame.quote = null;
    } else if (character === "'" || character === '"') {
      frame.quote = character;
      frame.opened = index;
    } else if (character === "(" && frames.length > 1) frame.depth += 1;
    else if (character === ")" && frames.length > 1) {
      frame.depth -= 1;
      if (frame.depth === 0) frames.pop();
    }
    index += 1;
  }
  return function runsAt(at) {
    if (dataRanges.some(([start, end]) => at >= start && at < end)) return false;
    while (index < at) step();
    const { quote, opened } = frames[frames.length - 1];
    if (!quote) return true;
    return RUNNER_BEFORE_QUOTE.test(command.slice(Math.max(0, opened - RUNNER_REACH), opened));
  };
}

// ---------- Languages ----------

// The languages one-liners are often written in, whose read calls Guard knows (see languageReaders). For a
// language not named here, only Python's open and Node's fs reads are looked for, anywhere in the command.
// Each name may carry a version, `ruby3.3`. Ruby's pry, Crystal, Elixir, Nushell, xonsh and osascript
// run code given with -e, -c or eval as the others do.
const LANGUAGE_NAMES = [
  String.raw`(?:j?ruby|perl|php|python|node|lua)[\d.]*|py|nodejs|deno|bun|Rscript|groovy|luajit|tclsh`,
  String.raw`pry|crystal|elixir|nu|xonsh|osascript`,
].join("|");
const LANGUAGE_NAME = new RegExp(String.raw`(?<![\w.-])(?:${LANGUAGE_NAMES})(?:\.exe)?(?=[ \t<]|$)`, "gim");
// A code switch among the options right after a language's name: `-e`, `-ne`, `-c`, PHP's `-r`, `--run` and
// `-B`, Node's `-p`, `--eval`, Deno's and Crystal's `eval`.
const CODE_SWITCH = /^(?:[ \t]+-[\w.:=-]*)*?[ \t]+(?:-[A-Za-z]*[ecrEp]|-B|--eval|--run|eval)(?=[ \t'"]|$)/;
// A here-document or here-string on the language's line.
const GIVEN_HEREDOC = /^[^\n;&|]*<</;
// Nothing after the name but `-` or `-s`, where its input is piped in: `echo '…' | tclsh`, or Bun's
// `run -`.
const READS_PIPE = /^[ \t]*(?:-s?[ \t]*|run[ \t]+-[ \t]*)?(?:$|[;&|\n])/;
const PIPED_BEFORE = /\|[ \t]*(?:\S*\/)?$/;
// How many language names one command is looked at for, so a long run of them costs no more.
const LANGUAGE_NAMES_MAX = 32;
// How many language names are looked at in all, given code or not, so a long run of the same one-liner
// costs no more.
const LANGUAGE_NAMES_LOOKED_MAX = 256;
// How much after a language's name is read for its switches.
const SWITCHES_REACH = 400;

// The parts of the command a language runs: for each language given its code where the command runs it, its
// pipeline from the start to the end of its command, or to the end of the text when a here-document gives
// the code. `echo 'puts [read [open .env]]' | tclsh` gives all of it; `node app.js; echo "…"` gives none.
// Empty when no language runs code.
function languageCode(command) {
  return languageParts(command)
    .map((part) => part.code)
    .join("\n");
}

// The same parts as languageCode, each with the language's name in lower case, without a version or `.exe`.
// Only a name that gives code counts toward LANGUAGE_NAMES_MAX, so `python3 --version` said many times
// first doesn't hide a read after it. The same part is kept once.
function languageParts(command) {
  const runsAt = runPlaces(command);
  const parts = [];
  const seen = new Set();
  let looked = 0;
  for (const match of command.matchAll(LANGUAGE_NAME)) {
    looked += 1;
    if (parts.length >= LANGUAGE_NAMES_MAX || looked > LANGUAGE_NAMES_LOOKED_MAX) break;
    if (!runsAt(match.index)) continue;
    const end = match.index + match[0].length;
    const after = command.slice(end, end + SWITCHES_REACH);
    const heredoc = GIVEN_HEREDOC.test(after);
    const piped = PIPED_BEFORE.test(command.slice(Math.max(0, match.index - 40), match.index));
    if (!heredoc && !CODE_SWITCH.test(after) && !(piped && READS_PIPE.test(after))) continue;
    const start = pipelineStart(command, match.index);
    const code = command.slice(start, heredoc ? command.length : commandEnd(command, match.index));
    const name = match[0]
      .toLowerCase()
      .replace(/\.exe$/, "")
      .replace(/[\d.]+$/, "");
    if (seen.has(name + "\n" + code)) continue;
    seen.add(name + "\n" + code);
    parts.push({ name, code });
  }
  return parts;
}

// Where the pipeline holding `at` starts: past the last `;`, `&` or line break before it.
function pipelineStart(command, at) {
  const before = command.slice(0, at);
  return Math.max(before.lastIndexOf(";"), before.lastIndexOf("&"), before.lastIndexOf("\n")) + 1;
}

// Where the command holding `from` ends: at the first `;`, `&` or line break outside quotes, or the text's end.
function commandEnd(command, from) {
  let quote = null;
  for (let index = from; index < command.length; index += 1) {
    const character = command[index];
    if (quote) {
      if (quote === '"' && character === "\\") index += 1;
      else if (character === quote) quote = null;
    } else if (character === "'" || character === '"') quote = character;
    else if (character === ";" || character === "&" || character === "\n") return index;
  }
  return command.length;
}

module.exports = {
  runPlaces,
  languageCode,
  languageParts,
  pipelineStart,
};
