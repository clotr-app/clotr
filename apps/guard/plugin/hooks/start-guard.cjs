"use strict";
/* global require, process */
// Runs the command in its arguments from the person's home folder. npx looks in the folder it starts in before anywhere
// else, so in an open project it could run a copy of Guard the project brought along, or ask the registry the project's
// .npmrc names. The plugin's own folder won't do: in a clone it's inside the package npx is looking for, and npx then
// runs nothing. When the home folder isn't there, the top of its drive takes its place.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const home = os.homedir();
const cwd = fs.existsSync(home) ? home : path.parse(home || process.execPath).root;

// Windows starts npx.cmd only through a shell. The words come from hooks.json, never from the prompt.
const run = spawnSync(process.argv.slice(2).join(" "), { cwd, shell: true, stdio: "inherit" });
process.exitCode = run.status ?? 1;
