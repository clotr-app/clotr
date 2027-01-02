"use strict";
/* global require, module, process */

const path = require("path");
const { isDeepStrictEqual } = require("util");
const { readConfigFile, assertNoSymlinkComponents } = require("../safe-file-writes.js");
const { minSeverity } = require("../text-checks/check-text.js");
const { userHome, toolSettingsPath, hookEventsKey } = require("./assistant-settings-paths.js");
const { hookCommand } = require("./hook-command-writer.js");
const { hookCommandWords, hasManagedHook, hookFlagsChosen } = require("./hook-command-reader.js");
const { gitHookScript, gitHookPaths } = require("./git-hook-setup.js");
const { clineHookInfo } = require("./cline-hooks.js");
const { readSettingsFile } = require("./settings-file-reader.js");

// ---------- Listing hooks and help ----------

// The Guard scripts that Clotr's hooks for one tool run, each with the options it was set up with. An editor
// that carries its own copy of Guard reads this to set the hooks up again when an update moves that copy.
// With `withNode`, each entry also names the node its hook runs and says whether setup would write the hook that
// same way today, for `clotr-guard status`. With `forSetup`, each also says whether its hook runs unattended, and hooks
// the person turned off count, since setup turns them on again (see setup-options.js). A settings file reached through
// a link isn't opened then, since setup won't write there either. A file that's there and can't be read is an error
// then, or setup would take the hooks in it for ones without options. `reads` is a Map that takes each file read then,
// null for one that isn't there, so setup can change the copy its options came from.
function managedHooks(
  tool,
  {
    project = false,
    cwd = process.cwd(),
    home = userHome(),
    withNode = false,
    forSetup = false,
    windsurfJetBrains = false,
    reads = new Map(),
  } = {},
) {
  const found = new Map();
  const root = path.resolve(project ? cwd : home);
  function add(
    script,
    minimum = "medium",
    includePersonalDetails = false,
    node = null,
    todaysShape = false,
    unattended = false,
  ) {
    const entry = { script, minimum: minSeverity(minimum), includePersonalDetails };
    if (withNode) Object.assign(entry, { node, todaysShape });
    if (forSetup) entry.unattended = unattended;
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
          if (forSetup) assertNoSymlinkComponents(root, file);
          current = readConfigFile(file);
        } catch (error) {
          if (forSetup && error.code !== "ENOENT") throw error;
          reads.set(file, null);
          continue;
        }
        reads.set(file, current);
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
          const { includePersonalDetails, unattended } = hookFlagsChosen(words);
          add(
            words[1],
            words[5],
            includePersonalDetails,
            words[0],
            withNode && isTodaysShape(value, tool, mode, words),
            unattended,
          );
          return;
        }
        Object.values(value).forEach(visit);
      }
      const file = toolSettingsPath(tool, { project, cwd, home, windsurfJetBrains });
      if (forSetup) assertNoSymlinkComponents(root, file);
      const read = readSettingsFile(file);
      reads.set(file, read);
      const events = read.settings[hookEventsKey(tool)];
      // Antigravity's hooks page can turn Guard's entry off, and a hook that's off isn't set up.
      if (forSetup || !(tool === "antigravity" && events?.enabled === false)) visit(events);
    }
  } catch (error) {
    if (forSetup) throw error;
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
