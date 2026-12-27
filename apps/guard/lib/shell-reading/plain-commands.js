"use strict";
/* global module */

// ---------- Commands that run nothing they're given ----------

// Some text is only safe to pass over while nothing else on the line could run it, or change what the command
// that takes it means. These commands do neither: they run nothing they're given, and nothing another command
// prints or stores. Any command not listed here counts as one that might.
const PLAIN_COMMAND = /^(?:cd|pwd|ls|mkdir|touch|echo|cat|head|tail|wc|sort|uniq|cut|tr|true)$/;
const PLAIN_GIT = /^(?:add|branch|checkout|commit|diff|log|ls-files|restore|show|status|switch)$/;
// Git's pull and push can run a program named on the line (`--upload-pack 'sh x'`, `ext::sh x`), so they only count
// with these options and with plain names, such as `origin HEAD:main`.
const GIT_PULL_OR_PUSH = /^(?:pull|push)$/;
const PLAIN_PULL_OR_PUSH_WORD =
  /^(?:-[fnquv]|--(?:all|autostash|dry-run|ff-only|follow-tags|force|force-with-lease|no-rebase|no-verify|prune|quiet|rebase|set-upstream|tags|verbose)|[\w.@][\w./@-]*(?::[\w./@-]+)?)$/;
// PowerShell's own. Each command inside an `if` is a command of its own, and so is the `$?` it tests.
const PLAIN_POWERSHELL =
  /^(?:if|exit|\$\?|\$LASTEXITCODE|(?:set|push|pop)-location|get-(?:date|location)|out-null|select-object|write-(?:host|output))$/i;

function isPlainCommand({ words, dialect }) {
  const [name] = words;
  if (!name || name.partQuoted) return false;
  if (dialect === "powershell" && PLAIN_POWERSHELL.test(name.value)) return true;
  return PLAIN_COMMAND.test(name.value) || isPlainGit(gitCommandWords(words));
}

function isPlainGit([name, ...rest]) {
  if (!name) return false;
  if (GIT_PULL_OR_PUSH.test(name.value)) return rest.every((word) => PLAIN_PULL_OR_PUSH_WORD.test(word.value));
  return PLAIN_GIT.test(name.value);
}

// A git command's words from its own name on, past `-C folder`: `commit -m x`. Empty for any other command.
function gitCommandWords(words) {
  if (words[0]?.value !== "git" || words[0].partQuoted) return [];
  let at = 1;
  while (words[at]?.value === "-C") at += 2;
  return words.slice(at);
}

// Outside the text already read, a `(`, `$(`, `${` or backtick may run something or rename a command.
const MAY_RUN = /[`(]|\$\{/;

// Whether the text not marked in `quoted` may run something.
function mayRunOutside(text, quoted) {
  let rest = "";
  for (let at = 0; at < text.length; at += 1) rest += quoted[at] ? " " : text[at];
  return MAY_RUN.test(rest);
}

module.exports = {
  isPlainCommand,
  gitCommandWords,
  mayRunOutside,
};
