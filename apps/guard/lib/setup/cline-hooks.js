"use strict";
/* global require, module, process, Buffer */

const fs = require("fs");
const path = require("path");
const {
  SEVERITIES,
  MAX_STDIN_BYTES,
  MAX_SETTINGS_BYTES,
  MAX_READ_STDIN_BYTES,
  HOOK_TIMEOUT_SECONDS,
  GUARD_SCRIPT,
} = require("../limits-and-messages.js");
const { removeFile, atomicWriteFile, assertNoSymlinkComponents } = require("../safe-file-writes.js");
const { minSeverity } = require("../text-checks/check-text.js");
const { userHome } = require("./assistant-settings-paths.js");
const { shellQuote, nodeCommand, GUARD_COMMAND } = require("./hook-command-writer.js");
const { isGuardScriptPath, isMovedGuardScript } = require("./hook-command-reader.js");
const { readConfigIfThere } = require("./git-hook-setup.js");

// ---------- Cline's hook files ----------

// `cleared` false gives 0.1.4's form, which kept NODE_OPTIONS, so that hook is still read as Clotr's own.
function clineHookSource(
  { name, backup, script, node, minimum, includePersonalDetails, chain, portable },
  includeLimitMessage = true,
  cleared = true,
) {
  if (portable) return clinePortableHookSource({ name, minimum, includePersonalDetails, chain });
  const action = name === "UserPromptSubmit" ? "hook" : "read";
  const metadata = {
    version: 1,
    name,
    backup: path.resolve(backup),
    script: path.resolve(script),
    node: path.resolve(node),
    minimum: minSeverity(minimum),
    includePersonalDetails: Boolean(includePersonalDetails),
    chain: Boolean(chain),
  };
  const encodedMetadata = Buffer.from(JSON.stringify(metadata)).toString("base64");
  const args = [
    metadata.script,
    action,
    "cline",
    "--min-severity",
    metadata.minimum,
    ...(metadata.includePersonalDetails ? ["--personal-details"] : []),
  ];
  const source = clineHookScript({
    name,
    chain: metadata.chain,
    backupExpression: JSON.stringify(metadata.backup),
    command: metadata.node,
    args,
    includeLimitMessage,
  });
  const header = `#!/bin/sh\n# clotr-guard-hook:v1:${encodedMetadata}\n`;
  const named = `exec ${shellQuote(metadata.node)} -e ${shellQuote(source)}`;
  if (!cleared) return `${header}${named}\n`;
  // A Node preload in NODE_OPTIONS that prints to stdout would spoil Guard's answer, so it's cleared.
  // Only this node runs. Once an upgrade takes it away the hook can't start, as 0.1.4's couldn't, since a
  // node or clotr-guard found on PATH could be a project's own.
  return `${header}unset NODE_OPTIONS\n${named}\n`;
}

// The file builds between 0.1.4 and this one wrote: once its node was gone it ran the node and clotr-guard on
// PATH. Setup only reads it, so it replaces or removes that file.
function pathFallbackHookSource(metadata, includeLimitMessage) {
  const named = clineHookSource(metadata, includeLimitMessage, false);
  const [header, body] = [named.split("\n").slice(0, 2).join("\n") + "\n", named.split("\n")[2]];
  const quotedNode = shellQuote(metadata.node);
  const whenThere = `if [ -x ${quotedNode} ] && [ -f ${shellQuote(metadata.script)} ]; then ${body}; fi`;
  const onPath = clinePortableExec({ ...metadata, includeLimitMessage });
  const thisNodeRuns = `exec ${quotedNode} ${onPath.slice("exec node ".length)}`;
  const withThisNode = `if [ -x ${quotedNode} ]; then ${thisNodeRuns}; fi`;
  return `${header}${whenThere}\n${withThisNode}\n${onPath}\n`;
}

// The Node script inside a Cline hook file: read the event with a size limit, run the hook it chains to, then
// run Guard. `backupExpression` is JavaScript for the chained hook's path.
function clineHookScript({ name, chain, backupExpression, command, args, includeLimitMessage }) {
  const action = name === "UserPromptSubmit" ? "hook" : "read";
  const maxBytes = action === "read" ? MAX_READ_STDIN_BYTES : MAX_STDIN_BYTES;
  const boundary = action === "hook" ? "prompt" : "read";
  const failure = JSON.stringify({
    cancel: true,
    errorMessage: `Clotr couldn't check this ${boundary}, so it was stopped. Check it by hand, then try again.`,
  });
  const tooLarge = JSON.stringify({
    cancel: true,
    errorMessage: `This ${boundary} exceeded Clotr Guard's ${action === "read" ? "64 MiB" : "1 MiB"} hook-input limit, so it was stopped. Shorten it or check it by hand, then try again.`,
  });
  const previousHook = chain
    ? `const first=spawnSync(${backupExpression},{input,encoding:"utf8",timeout:${HOOK_TIMEOUT_SECONDS * 1000},maxBuffer:65536});if(first.error||first.status===null){process.stdout.write(bad);proceed=false}else if(first.status!==0){process.exitCode=first.status;proceed=false}else{try{if(JSON.parse(first.stdout||"{}").cancel){if(first.stdout)process.stdout.write(first.stdout);proceed=false}}catch{}}`
    : "";
  const limitBinding = includeLimitMessage ? `,limit=${JSON.stringify(tooLarge)}` : "";
  const limitOutput = includeLimitMessage ? "limit" : "bad";
  return `const fs=require("node:fs"),{spawnSync}=require("node:child_process"),bad=${JSON.stringify(failure)}${limitBinding};const chunks=[];const buffer=Buffer.alloc(65536);let size=0,tooLarge=false;for(;;){const length=Math.min(buffer.length,${maxBytes + 1}-size);if(length<=0){tooLarge=true;break}const count=fs.readSync(0,buffer,0,length,null);if(!count)break;size+=count;chunks.push(Buffer.from(buffer.subarray(0,count)));if(size>${maxBytes}){tooLarge=true;break}}if(tooLarge)process.stdout.write(${limitOutput});else{const input=Buffer.concat(chunks,size).toString("utf8");let proceed=true;${previousHook}if(proceed){const out=spawnSync(${JSON.stringify(command)},${JSON.stringify(args)},{input,encoding:"utf8",timeout:${HOOK_TIMEOUT_SECONDS * 1000},maxBuffer:65536});if(out.error||out.status!==0)process.stdout.write(bad);else{if(out.stdout)process.stdout.write(out.stdout);if(out.stderr)process.stderr.write(out.stderr)}}}`;
}

// ---------- Cline's project hook files ----------

// A project's hook file is committed, so it names no path from this PC. It runs the node and the clotr-guard
// on PATH, and finds the hook it chains to beside itself through "$0".
function clinePortableMetadata({ name, minimum, includePersonalDetails, chain }) {
  return {
    version: 2,
    name,
    minimum: minSeverity(minimum),
    includePersonalDetails: Boolean(includePersonalDetails),
    chain: Boolean(chain),
  };
}

function clinePortableHookSource(options) {
  const metadata = clinePortableMetadata(options);
  const encodedMetadata = Buffer.from(JSON.stringify(metadata)).toString("base64");
  return `#!/bin/sh\n# clotr-guard-hook:v2:${encodedMetadata}\nunset NODE_OPTIONS\n${clinePortableExec(metadata)}\n`;
}

// The line that runs the node and clotr-guard on PATH, with the chained hook found beside the file.
function clinePortableExec({ name, minimum, includePersonalDetails, chain, includeLimitMessage = true }) {
  const metadata = clinePortableMetadata({ name, minimum, includePersonalDetails, chain });
  const action = metadata.name === "UserPromptSubmit" ? "hook" : "read";
  const args = [
    action,
    "cline",
    "--min-severity",
    metadata.minimum,
    ...(metadata.includePersonalDetails ? ["--personal-details"] : []),
  ];
  const backupName = `${metadata.name}.clotr-guard.bak`;
  const source = clineHookScript({
    name: metadata.name,
    chain: metadata.chain,
    backupExpression: `require("node:path").resolve(require("node:path").dirname(process.argv[1]),${JSON.stringify(backupName)})`,
    command: GUARD_COMMAND,
    args,
    includeLimitMessage,
  });
  return `exec node -e ${shellQuote(source)} "$0"`;
}

// The options of a project hook file Clotr wrote, or null when it isn't exactly one.
function clinePortableHookInfo(source, name) {
  const marker = /^#!\/bin\/sh\n# clotr-guard-hook:v2:([A-Za-z0-9+/=]+)\n/.exec(source);
  if (!marker) return null;
  let metadata;
  try {
    metadata = JSON.parse(Buffer.from(marker[1], "base64").toString("utf8"));
  } catch {
    return null;
  }
  const expectedKeys = ["chain", "includePersonalDetails", "minimum", "name", "version"];
  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata) ||
    Object.keys(metadata).sort().join(",") !== expectedKeys.join(",") ||
    metadata.version !== 2 ||
    metadata.name !== name ||
    typeof metadata.chain !== "boolean" ||
    typeof metadata.includePersonalDetails !== "boolean" ||
    !SEVERITIES.includes(metadata.minimum)
  ) {
    return null;
  }
  // Builds before this one wrote the file without the NODE_OPTIONS line, and that one counts too.
  const written = clinePortableHookSource(metadata);
  if (source !== written && source !== written.replace("\nunset NODE_OPTIONS\n", "\n")) return null;
  return { script: GUARD_COMMAND, minimum: metadata.minimum, includePersonalDetails: metadata.includePersonalDetails };
}

function clineLegacyHookInfo(source, name, backup, project) {
  const start =
    '#!/usr/bin/env node\nconst {spawnSync}=require("node:child_process");const input=require("node:fs").readFileSync(0,"utf8");';
  const outputStart = source.indexOf("const out=spawnSync(", start.length);
  if (outputStart < start.length) return null;
  const chain = source.slice(start.length, outputStart);
  const legacyChain = `const first=spawnSync(${JSON.stringify(backup)},{input,encoding:"utf8"});if(first.status!==0)process.exit(first.status||0);try{if(JSON.parse(first.stdout||"{}").cancel){process.stdout.write(first.stdout);process.exit(0)}}catch{}`;
  if (chain !== "" && chain !== legacyChain) return null;
  const match =
    /^const out=spawnSync\(("(?:[^"\\]|\\.)*"),(\[.*\]),\{input,encoding:"utf8"\}\);if\(out\.stdout\)process\.stdout\.write\(out\.stdout\);if\(out\.stderr\)process\.stderr\.write\(out\.stderr\);process\.exit\(out\.status\|\|0\);\n$/.exec(
      source.slice(outputStart),
    );
  if (!match) return null;
  let executable;
  let args;
  try {
    executable = JSON.parse(match[1]);
    args = JSON.parse(match[2]);
  } catch {
    return null;
  }
  const action = name === "UserPromptSubmit" ? "hook" : "read";
  if (
    typeof executable !== "string" ||
    !(path.isAbsolute(executable) || executable === "node") ||
    (executable !== "node" && !/^node(?:\.exe)?$/i.test(path.basename(executable))) ||
    !Array.isArray(args) ||
    args.length < 5 ||
    args.length > 6 ||
    !isGuardScriptPath(args[0], project) ||
    args[1] !== action ||
    args[2] !== "cline" ||
    args[3] !== "--min-severity" ||
    !SEVERITIES.includes(args[4]) ||
    (args.length === 6 && args[5] !== "--personal-details")
  ) {
    return null;
  }
  return { script: args[0], minimum: args[4], includePersonalDetails: args.length === 6, legacy: true };
}

function clineHookInfo(source, name, backup, cwd = process.cwd(), project = false) {
  if (typeof source !== "string" || source.length > MAX_SETTINGS_BYTES) return null;
  const portable = clinePortableHookInfo(source, name);
  if (portable) return portable;
  const marker = /^#!\/bin\/sh\n# clotr-guard-hook:v1:([A-Za-z0-9+/=]+)\n/.exec(source);
  if (!marker) return clineLegacyHookInfo(source, name, backup, project ? cwd : null);
  let metadata;
  try {
    metadata = JSON.parse(Buffer.from(marker[1], "base64").toString("utf8"));
  } catch {
    return null;
  }
  const expectedKeys = ["backup", "chain", "includePersonalDetails", "minimum", "name", "node", "script", "version"];
  const markedAsGuards =
    metadata &&
    typeof metadata === "object" &&
    !Array.isArray(metadata) &&
    Object.keys(metadata).sort().join(",") === expectedKeys.join(",") &&
    metadata.version === 1 &&
    metadata.name === name;
  if (markedAsGuards && project) {
    const moved = movedClineHookInfo(source, metadata, cwd);
    if (moved) return moved;
  }
  if (
    !markedAsGuards ||
    metadata.backup !== path.resolve(backup) ||
    typeof metadata.chain !== "boolean" ||
    typeof metadata.includePersonalDetails !== "boolean" ||
    !SEVERITIES.includes(metadata.minimum) ||
    !path.isAbsolute(metadata.node) ||
    !/^node(?:\.exe)?$/i.test(path.basename(metadata.node)) ||
    !isGuardScriptPath(metadata.script, project ? cwd : null)
  ) {
    return null;
  }
  const written = [
    clineHookSource(metadata),
    clineHookSource(metadata, false),
    clineHookSource(metadata, true, false),
    clineHookSource(metadata, false, false),
    pathFallbackHookSource(metadata, true),
    pathFallbackHookSource(metadata, false),
  ];
  if (!written.includes(source)) return null;
  return {
    node: metadata.node,
    script: metadata.script,
    minimum: metadata.minimum,
    includePersonalDetails: metadata.includePersonalDetails,
    todaysShape: source === written[0],
  };
}

// ---------- A project hook file a Guard in another folder wrote ----------

// The node and Guard script the hook file runs, read from its spawnSync call.
const RUNS_GUARD = /const out=spawnSync\(("(?:[^"\\]|\\.)*"),\[("(?:[^"\\]|\\.)*")/;

// A project's hook file may come from a Guard in another folder or on another PC, so it names a node and
// Guard script this PC doesn't have, and a backup in that PC's copy of the project. Its first two lines
// are Guard's mark. The rest must be what Guard writes for the node and script it names, so a person's
// own edits keep the file theirs.
function movedClineHookInfo(source, metadata, cwd) {
  const runs = RUNS_GUARD.exec(source);
  if (!runs) return null;
  let node;
  let script;
  try {
    node = JSON.parse(runs[1]);
    script = JSON.parse(runs[2]);
  } catch {
    return null;
  }
  if (typeof node !== "string" || !path.isAbsolute(node) || !/^node$/.test(path.basename(node))) return null;
  if (!isMovedGuardScript(node, script, cwd)) return null;
  if (typeof metadata.chain !== "boolean" || typeof metadata.includePersonalDetails !== "boolean") return null;
  if (!SEVERITIES.includes(metadata.minimum) || typeof metadata.backup !== "string") return null;
  const named = { ...metadata, node, script };
  const body = withoutMark(source);
  const forms = [
    [true, true],
    [false, true],
    [true, false],
    [false, false],
  ];
  const written =
    forms.some(([limit, cleared]) => withoutMark(clineHookSource(named, limit, cleared)) === body) ||
    [true, false].some((limit) => withoutMark(pathFallbackHookSource(named, limit)) === body);
  if (!written) return null;
  return { script, minimum: metadata.minimum, includePersonalDetails: metadata.includePersonalDetails };
}

// A hook file's text after its #! line and Guard's mark.
function withoutMark(source) {
  return source.split("\n").slice(2).join("\n");
}

function isManagedClineHook(source, name, backup, cwd = process.cwd(), project = false) {
  return Boolean(clineHookInfo(source, name, backup, cwd, project));
}

function updateClineHooks({
  project = false,
  cwd = process.cwd(),
  home = userHome(),
  dryRun = false,
  remove = false,
  minimum = "medium",
  includePersonalDetails = false,
  platform = process.platform,
  bareLine = project,
  reads = new Map(),
} = {}) {
  if (!remove && platform === "win32") throw new Error("cline-hooks-unsupported-on-windows");
  // A project's hook files run the clotr-guard on PATH only when this PC has one.
  const portable = project && bareLine;
  const directory = project ? path.join(cwd, ".clinerules", "hooks") : path.join(home, "Documents", "Cline", "Hooks");
  const root = path.resolve(project ? cwd : home);
  assertNoSymlinkComponents(root, directory);
  const cli = portable ? GUARD_COMMAND : GUARD_SCRIPT;
  // Hook files that run the clotr-guard on PATH run the node on PATH too, so only the others need one found here.
  const node = portable ? "node" : nodeCommand();
  if (!node) throw new Error("node-not-found");
  const options = includePersonalDetails ? " --personal-details" : "";
  const definitions = {
    UserPromptSubmit: `hook cline --min-severity ${minSeverity(minimum)}${options}`,
    PreToolUse: `read cline --min-severity ${minSeverity(minimum)}${options}`,
  };
  const changed = [];
  if (!remove && !dryRun) {
    fs.mkdirSync(directory, { recursive: true });
    assertNoSymlinkComponents(root, directory);
  }
  const context = {
    directory,
    root,
    remove,
    dryRun,
    cli,
    node,
    minimum,
    includePersonalDetails,
    cwd,
    portable,
    project,
    reads,
  };
  for (const name of Object.keys(definitions)) {
    if (updateClineHook(name, context)) changed.push(name);
  }
  return {
    file: directory,
    changed: changed.length > 0,
    dryRun,
    remove,
    event: "UserPromptSubmit, PreToolUse",
    hooks: Object.entries(definitions).map(([event, args]) => ({
      event,
      command: portable ? `${cli} ${args}` : `${[node, cli, ...args.split(" ")].map(shellQuote).join(" ")}`,
    })),
    minimum: minSeverity(minimum),
  };
}

// Writes or removes one Cline hook file, `name`; whether it changed. Clotr's own hook is written again when its
// Guard path or options change, and keeps chaining to the backup.
function updateClineHook(
  name,
  { directory, root, remove, dryRun, cli, node, minimum, includePersonalDetails, cwd, portable, project, reads },
) {
  const file = path.join(directory, name);
  const backup = `${file}.clotr-guard.bak`;
  assertNoSymlinkComponents(root, file);
  assertNoSymlinkComponents(root, backup);
  // Setup already read the file for its options, so it's changed as it was then.
  const current = reads.has(file) ? reads.get(file) : readConfigIfThere(file);
  const previousBackup = readConfigIfThere(backup);
  const own = current && isManagedClineHook(current.content, name, backup, cwd, project);
  if (remove) {
    if (!own) return false;
    if (!dryRun) {
      removeFile(file);
      if (previousBackup) fs.renameSync(backup, file);
    }
    return true;
  }
  // Clotr's own hook is written again when its Guard path or options change, and keeps chaining to the
  // backup.
  const fileExists = Boolean(current);
  const existing = current?.content || "";
  if (previousBackup && !own) throw new Error("cline-hook-backup-exists");
  const prior = Boolean(previousBackup) || (fileExists && !own);
  const source = clineHookSource({
    name,
    backup,
    script: cli,
    node,
    minimum,
    includePersonalDetails,
    chain: prior,
    portable,
  });
  if (existing === source) {
    if (!dryRun && process.platform !== "win32" && (current.stat.mode & 0o777) !== 0o755) {
      fs.chmodSync(file, 0o755);
    }
    return false;
  }
  if (!dryRun && fileExists && !own) atomicWriteFile(backup, existing, { mode: current.stat.mode & 0o777 });
  if (!dryRun) {
    assertNoSymlinkComponents(root, file);
    atomicWriteFile(file, source, { mode: 0o755 });
    if (process.platform !== "win32") fs.chmodSync(file, 0o755);
  }
  return true;
}

module.exports = {
  clineHookSource,
  pathFallbackHookSource,
  clinePortableHookSource,
  clineLegacyHookInfo,
  clineHookInfo,
  isManagedClineHook,
  updateClineHooks,
};
