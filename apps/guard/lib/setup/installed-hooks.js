"use strict";
/* global require, module, process */

const fs = require("fs");
const path = require("path");
const { isDeepStrictEqual } = require("util");
const { readConfigFile, assertNoSymlinkComponents } = require("../safe-file-writes.js");
const { minSeverity } = require("../text-checks/check-text.js");
const { userHome, toolSettingsPath, hookEventsKey } = require("./assistant-settings-paths.js");
const { hookCommand } = require("./hook-command-writer.js");
const { hookCommandWords, hasManagedHook, hookFlagsChosen } = require("./hook-command-reader.js");
const { gitHookScript, gitHookPaths } = require("./git-hook-setup.js");
const { clineHookInfo } = require("./cline-hooks.js");
const { parseSettings } = require("./settings-file-reader.js");

// ---------- Listing hooks and help ----------

// The Guard scripts that Clotr's hooks for one tool run, each with the options it was set up with. An editor
// that carries its own copy of Guard reads this to set the hooks up again when an update moves that copy.
// With `withNode`, each entry also names the node its hook runs and says whether setup would write the hook that
// same way today, for `clotr-guard status`.
function managedHooks(tool, { project = false, cwd = process.cwd(), home = userHome(), withNode = false } = {}) {
  const found = new Map();
  function add(script, minimum = "medium", includePersonalDetails = false, node = null, todaysShape = false) {
    const entry = { script, minimum: minSeverity(minimum), includePersonalDetails };
    if (withNode) Object.assign(entry, { node, todaysShape });
    found.set(JSON.stringify(entry), entry);
  }
  try {
    if (tool === "git") {
      const { commonDir, hook } = gitHookPaths(cwd);
      assertNoSymlinkComponents(commonDir, hook);
      try {
        const current = readConfigFile(hook);
        const script = gitHookScript(current.content);
        if (script) add(script, "medium", / commit-check --personal-details$/m.test(current.content));
      } catch {
        // A missing or unsafe Git hook isn't a managed hook to repair from the IDE.
      }
    } else if (tool === "cline") {
      const directory = project
        ? path.join(cwd, ".clinerules", "hooks")
        : path.join(home, "Documents", "Cline", "Hooks");
      for (const name of ["UserPromptSubmit", "PreToolUse"]) {
        const file = path.join(directory, name);
        const backup = `${file}.clotr-guard.bak`;
        let current;
        try {
          current = readConfigFile(file);
        } catch {
          continue;
        }
        const info = clineHookInfo(current.content, name, backup, cwd, project);
        if (info) add(info.script, info.minimum, info.includePersonalDetails, info.node ?? null, info.todaysShape);
      }
    } else {
      function visit(value) {
        if (!value || typeof value !== "object") return;
        if (Array.isArray(value)) {
          value.forEach(visit);
          return;
        }
        for (const mode of ["prompt", "read", "shell", "tool"]) {
          if (!hasManagedHook(value, tool, mode, cwd, project)) continue;
          const words = hookCommandWords(value, cwd, tool, project);
          const { includePersonalDetails } = hookFlagsChosen(words);
          add(
            words[1],
            words[5],
            includePersonalDetails,
            words[0],
            withNode && isTodaysShape(value, tool, mode, words),
          );
          return;
        }
        Object.values(value).forEach(visit);
      }
      const file = toolSettingsPath(tool, { project, cwd, home });
      if (fs.existsSync(file)) {
        const events = parseSettings(readConfigFile(file).content)[hookEventsKey(tool)];
        // Antigravity's hooks page can turn Guard's entry off, and a hook that's off isn't set up.
        if (!(tool === "antigravity" && events?.enabled === false)) visit(events);
      }
    }
  } catch {
    // A settings file that isn't JSON, or a folder that isn't a repository, has no Clotr hooks to list.
  }
  return [...found.values()];
}

// Whether setup would write this hook the same way today, for the node, Guard and options its words name. Only for
// the person's own settings, where a hook names both paths.
function isTodaysShape(hook, tool, mode, words) {
  // Antigravity's hook has had one shape, and its Windows line holds short folder names that need a lookup.
  if (tool === "antigravity") return true;
  const [node, script] = words;
  const { includePersonalDetails, unattended } = hookFlagsChosen(words);
  const today = hookCommand(tool, mode, words[5], includePersonalDetails, { node, script, unattended });
  return isDeepStrictEqual(hook, today);
}

function previewManagedHooks(settings, tool, cwd = process.cwd(), project = false) {
  const preview = {};
  for (const [event, entries] of Object.entries(settings?.[hookEventsKey(tool)] || {})) {
    if (!Array.isArray(entries)) continue;
    if (tool === "cursor" || tool === "windsurf") {
      const hooks = entries.filter((entry) =>
        ["prompt", "read", "shell", "tool"].some((mode) => hasManagedHook(entry, tool, mode, cwd, project)),
      );
      if (hooks.length) preview[event] = hooks;
      continue;
    }
    const groups = entries
      .map((group) => {
        if (!group || typeof group !== "object" || !Array.isArray(group.hooks)) return null;
        const hooks = group.hooks.filter((hook) =>
          ["prompt", "read", "shell", "tool"].some((mode) => hasManagedHook(hook, tool, mode, cwd, project)),
        );
        return hooks.length ? { ...group, hooks } : null;
      })
      .filter(Boolean);
    if (groups.length) preview[event] = groups;
  }
  return preview;
}

module.exports = {
  managedHooks,
  previewManagedHooks,
};
