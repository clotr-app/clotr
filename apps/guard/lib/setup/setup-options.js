"use strict";
/* global require, module */

const { managedHooks } = require("./installed-hooks.js");

// ---------- Setting up again ----------

// What to type to go without an option setup would keep.
const TURNED_OFF_BY = {
  "--personal-details": "--no-personal-details",
  "--unattended": "--no-unattended",
  "--min-severity low": "--min-severity medium",
};

// What `setup` and `remove` pass on for a tool's hooks, from the options typed. A second setup, as after an update, keeps
// the options of the hooks already there that make Guard check more, and `kept` lists those. Each has an option that
// turns it off again (see TURNED_OFF_BY). `--min-severity high` makes Guard check less, and a project's hooks can come
// from someone else, so that one has to be typed each time, and `wentBackFrom` names it when it's left out.
// `reads` holds each settings file as it was read here, and setup changes that same copy (see updateSettings).
function hookSetupOptions(action, tool, rest, { cwd, home, platform, minimum }) {
  const options = {
    project: rest.includes("--project"),
    dryRun: rest.includes("--dry-run"),
    remove: action === "remove",
    cwd,
    home,
    platform,
    minimum,
    includePersonalDetails: rest.includes("--personal-details"),
    unattended: rest.includes("--unattended"),
    windsurfJetBrains: rest.includes("--windsurf-jetbrains"),
    kept: [],
    wentBackFrom: null,
    reads: new Map(),
  };
  // Cline's hooks don't run on Windows, so setup leaves the folder they'd be in alone.
  if (options.remove || (tool === "cline" && platform === "win32")) return options;
  const { project, windsurfJetBrains } = options;
  const hooks = managedHooks(tool, { project, cwd, home, windsurfJetBrains, forSetup: true, reads: options.reads });
  if (
    !options.includePersonalDetails &&
    !rest.includes("--no-personal-details") &&
    hooks.some((hook) => hook.includePersonalDetails)
  ) {
    options.includePersonalDetails = true;
    options.kept.push("--personal-details");
  }
  if (!options.unattended && !rest.includes("--no-unattended") && hooks.some((hook) => hook.unattended)) {
    options.unattended = true;
    options.kept.push("--unattended");
  }
  if (rest.includes("--min-severity")) return options;
  if (hooks.some((hook) => hook.minimum === "low")) {
    options.minimum = "low";
    options.kept.push("--min-severity low");
  } else if (hooks.some((hook) => hook.minimum === "high")) {
    options.wentBackFrom = "high";
  }
  return options;
}

// The lines setup prints for the options it kept or left out.
function setupOptionLines({ kept, wentBackFrom, dryRun }) {
  const lines = [];
  if (kept.length) {
    const off = kept.map((option) => TURNED_OFF_BY[option]).join(" and ");
    lines.push(
      `${dryRun ? "Setup would keep" : "Kept"} ${kept.join(" and ")} from your earlier setup. To go without, add ${off}.`,
    );
  }
  if (wentBackFrom) {
    lines.push(
      `Your earlier setup had --min-severity ${wentBackFrom}. Guard ${dryRun ? "would stop" : "now stops"} at medium too, so add that option again to go back.`,
    );
  }
  return lines;
}

module.exports = { hookSetupOptions, setupOptionLines };
