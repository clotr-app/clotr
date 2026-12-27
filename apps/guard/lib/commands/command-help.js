"use strict";
/* global require, module, console */

const { IMPLEMENTED_TOOL_NAMES, hasMcpServer, hasOwn } = require("../limits-and-messages.js");

// The options each command a person types takes, and whether one is followed by a value. Hook commands aren't listed:
// an assistant runs those, and a stray option there must never stop a prompt.
const COMMAND_OPTIONS = {
  check: { "--json": false, "--min-severity": true },
  "commit-check": { "--personal-details": false },
  "ignore-value": { "--kind": true },
  setup: {
    "--project": false,
    "--dry-run": false,
    "--min-severity": true,
    "--personal-details": false,
    "--no-personal-details": false,
    "--unattended": false,
    "--no-unattended": false,
    "--windsurf-jetbrains": false,
    "--mcp": false,
    "--json": false,
  },
  remove: {
    "--project": false,
    "--dry-run": false,
    "--min-severity": true,
    "--personal-details": false,
    "--windsurf-jetbrains": false,
    "--mcp": false,
    "--json": false,
  },
  mcp: { "--print-config": true },
  status: { "--json": false },
};

// ---------- Listing hooks and help ----------

function printHelp() {
  const mcp = hasMcpServer();
  const tools = IMPLEMENTED_TOOL_NAMES.join(", ");
  const lines = [
    "Clotr checks prompts before they reach an AI coding assistant.",
    "",
    "Usage",
    "  clotr-guard check [file] [--json] [--min-severity low|medium|high]",
    "  clotr-guard hook <tool> [--min-severity low|medium|high]",
    "  clotr-guard read <tool> [--min-severity low|medium|high]",
    "  clotr-guard setup <tool> [--project] [--dry-run] [--min-severity low|medium|high]",
    "  clotr-guard setup claude [--unattended|--no-unattended] [--project] [--dry-run]",
    "  clotr-guard remove <tool> [--project]",
    ...(mcp
      ? ["  clotr-guard setup <tool> --mcp [--dry-run] [--json]", "  clotr-guard remove <tool> --mcp [--json]"]
      : []),
    "  clotr-guard commit-check [--personal-details]",
    "  clotr-guard ignore-value [--kind <kind>]",
    "  clotr-guard setup git [--project] [--dry-run] [--personal-details|--no-personal-details]",
    "  clotr-guard remove git",
    "  clotr-guard status [--json]",
    ...(mcp ? ["  clotr-guard mcp [--print-config <host>]"] : []),
    "  clotr-guard --version",
    "  clotr-guard --help",
    "",
    `Tools: ${tools}`,
    ...(mcp ? [`With --mcp: ${tools}`] : []),
    "",
    "Remove takes out Guard's entries and deletes unchanged settings files setup made once nothing else is left.",
  ];
  console.log(lines.join("\n"));
}

// The first option a typed command doesn't take, or null. A value after an option that takes one is skipped.
function unknownOption(action, args) {
  const known = COMMAND_OPTIONS[action];
  if (!known) return null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("-") || arg === "-") continue;
    if (!hasOwn(known, arg)) return arg;
    if (known[arg]) index += 1;
  }
  return null;
}

module.exports = {
  COMMAND_OPTIONS,
  printHelp,
  unknownOption,
};
