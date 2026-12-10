"use strict";
/* global module */

// ---------- Commands git runs from a config value ----------

// The config keys whose value git runs as a shell command, set for one call with `git -c key=value`. An
// alias runs as a command only when its value starts with `!`.
const RUN_KEYS = /^(?:core\.pager|pager\.[^=]+|core\.editor|sequence\.editor|core\.sshcommand|diff\.external)$/i;
const ALIAS_KEY = /^alias\.[^=]+$/i;

// The command texts a git call's `-c key=value` options run, or [] for none. `nameAt` is where `git` is.
function gitConfigCommands(words, nameAt) {
  const texts = [];
  for (let at = nameAt + 1; at < words.length; at += 1) {
    const { value } = words[at];
    if (!/^-/.test(value)) break;
    let setting = null;
    if (value === "-c" && at + 1 < words.length) {
      at += 1;
      setting = words[at].value;
    } else if (/^-c./.test(value)) {
      setting = value.slice(2);
    }
    const text = setting === null ? null : commandOfSetting(setting);
    if (text) texts.push(text);
  }
  return texts;
}

// The command a `key=value` setting runs, or null.
function commandOfSetting(setting) {
  const equals = setting.indexOf("=");
  if (equals < 0) return null;
  const key = setting.slice(0, equals);
  const value = setting.slice(equals + 1);
  if (RUN_KEYS.test(key)) return value;
  if (ALIAS_KEY.test(key) && value.startsWith("!")) return value.slice(1);
  return null;
}

module.exports = {
  gitConfigCommands,
};
