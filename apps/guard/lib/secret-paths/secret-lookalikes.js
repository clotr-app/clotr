"use strict";
/* global require, module */

const fs = require("fs");
const path = require("path");
const { isSecretFile } = require("../secret-files.js");
const { ORDINARY_NAME } = require("./secret-name-matching.js");
const { remoteLocation, windowsTidiedPaths } = require("../path-forms/windows-paths.js");

// Files that are only named like secrets: the example of an env file (`.env.local.example`), and code or docs named
// after secrets (`secrets.ts`, `app.secrets.md`). isSecretFile still says yes to these names, so a copy to one is
// judged as it always was. Only a check that knows nothing on the line could have put a secret in the file asks here.
const ENV_TEMPLATE = /^\.env\.[\w.-]+\.(?:example|sample|template|dist)$/i;
const CODE_OR_DOCS =
  /^(?!\.env\.)(?:[\w.-]+\.)?secrets\.(?:[\w.-]+\.)?(?:js|jsx|mjs|cjs|ts|tsx|go|java|kt|cs|swift|rs|md|mdx|rst)$/i;

function lastPartOf(filePath) {
  return filePath.slice(folderLength(filePath));
}

function folderLength(filePath) {
  return Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\")) + 1;
}

function isEnvTemplate(filePath) {
  return ENV_TEMPLATE.test(lastPartOf(filePath));
}

function isLookalikeName(filePath) {
  return isEnvTemplate(filePath) || CODE_OR_DOCS.test(lastPartOf(filePath));
}

// Whether the path is a lookalike Guard can see is a file of its own. A link, a second name for another file, a path
// through `..` (which a linked folder takes elsewhere), a file on another computer and one in a folder with a secret
// name, such as `credentials`, all keep the name rule.
function isPlainLookalike(filePath, cwd) {
  if (!isLookalikeName(filePath)) return false;
  if (filePath.split(/[\\/]/).includes("..") || /^[A-Za-z]:(?![\\/])/.test(filePath)) return false;
  if (remoteLocation(filePath, cwd) || windowsTidiedPaths(filePath, cwd)) return false;
  const absolutePath = path.resolve(cwd, filePath);
  if (/^[\\/]{2}/.test(absolutePath)) return false;
  const folders = path.dirname(absolutePath).split(path.sep);
  if (folders.some((folder) => isSecretFile(folder))) return false;
  try {
    const stats = fs.lstatSync(absolutePath);
    return stats.isFile() && stats.nlink === 1;
  } catch {
    return false;
  }
}

// The same path with an ordinary file name at its end, for the name rules to judge.
function ordinarilyNamed(filePath) {
  return `${filePath.slice(0, folderLength(filePath))}${ORDINARY_NAME}.txt`;
}

module.exports = { isEnvTemplate, isLookalikeName, isPlainLookalike, ordinarilyNamed };
