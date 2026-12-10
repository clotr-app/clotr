"use strict";
/* global require, module */

const { secretOperandOpened } = require("./opened-file-check.js");

// ---------- PowerShell's ${path} reads ----------

// PowerShell reads a file's text when a variable's name is a drive path, `${c:.env}` or `${C:\app\.env}`.
// In the PowerShell tool, a name written as a path, `${.\.env}`, is read the same way, since it plainly
// means the file. A hook that may run Bash reads only the drive form: there `${f/a/.env}` and `${f%/.env}`
// are Bash's own expansions, which read no file.
// Not Bash's `${name:-default}` or `${a:=b}`, nor a name holding another variable.
const DRIVE_NAME = /^[A-Za-z]:(?![-=?+])/;
const PATH_SEPARATOR = /[\\/]/;
const NOT_A_PATH = /[$:]/;
// More than this many `${` in one command aren't read past, to keep the check quick.
const VARIABLE_PATH_MOST = 200;

// The names of the `${…}` in a PowerShell command, outside single quotes, where they expand.
function bracedVariableNames(command) {
  const names = [];
  let quote = null;
  for (let at = 0; at < command.length && names.length < VARIABLE_PATH_MOST; at += 1) {
    const char = command[at];
    if (quote === "'") {
      if (char === "'") quote = null;
      continue;
    }
    if (char === "`") {
      at += 1;
      continue;
    }
    if (char === '"') quote = quote === '"' ? null : '"';
    else if (char === "'" && quote === null) quote = "'";
    else if (char === "$" && command[at + 1] === "{") {
      const read = bracedName(command, at + 2);
      names.push(read.name);
      at = read.end;
    }
  }
  return names;
}

// The name in a `${…}` from `from`, past its backtick escapes, and where its `}` is.
function bracedName(command, from) {
  let name = "";
  let at = from;
  while (at < command.length && command[at] !== "}") {
    if (command[at] === "`" && at + 1 < command.length) at += 1;
    name += command[at];
    at += 1;
  }
  return { name, end: at };
}

// Whether a variable's name reads a file: one with a drive letter, or, where only PowerShell runs the
// command, one with a path separator.
function namesFilePath(name, powerShellOnly) {
  if (name.includes("$")) return false;
  if (DRIVE_NAME.test(name)) return true;
  if (!powerShellOnly) return false;
  return PATH_SEPARATOR.test(name) && !NOT_A_PATH.test(name);
}

// The first secret file a PowerShell command reads through a `${path}`, or null. `powerShellOnly` says no
// other shell may run the command.
function secretInVariablePaths(command, cwd, shellGlobs, powerShellOnly) {
  if (!command.includes("${")) return null;
  for (const name of bracedVariableNames(command)) {
    if (namesFilePath(name, powerShellOnly) && secretOperandOpened(name, cwd, shellGlobs)) return name;
  }
  return null;
}

module.exports = {
  secretInVariablePaths,
};
