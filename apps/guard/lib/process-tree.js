"use strict";
/* global require, module, process */

const path = require("path");
const { spawn } = require("child_process");

// ---------- Ending a process and all it started ----------

// Spawn options that let endProcessTree reach everything a child starts. On Mac and Linux the child leads a
// process group of its own, which its children join. Windows has no groups to set here: taskkill /T walks the
// tree by parent instead, and a detached child there would open a console.
function ownTreeOptions(platform = process.platform) {
  return platform === "win32" ? {} : { detached: true };
}

// Ends a child started with ownTreeOptions, and every process it started that is still running, such as a
// Git call it is waiting on. Killing only the child leaves those running, since nothing waits for them then.
function endProcessTree(child, platform = process.platform) {
  if (!child || !child.pid) return;
  if (platform === "win32") {
    endWindowsTree(child);
    return;
  }
  try {
    // A negative pid sends the signal to the child's whole process group.
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // The group is gone already, or the child never led one.
    killChild(child);
  }
}

// A drive letter, then a slash: a full path that starts on a drive.
const DRIVE_PATH = /^[A-Za-z]:[\\/]/;

// Where Windows keeps taskkill. Started by bare name, Windows would look in the hook's own folder, the
// project, before PATH, and run a taskkill.exe the project ships.
function taskkillPath(env = process.env) {
  return path.win32.join(windowsFolder(env), "System32", "taskkill.exe");
}

// SystemRoot when it is a full path on a drive, or the usual C:\Windows.
function windowsFolder(env) {
  const systemRoot = env.SystemRoot || env.SYSTEMROOT || "";
  if (DRIVE_PATH.test(systemRoot)) return systemRoot;
  return "C:\\Windows";
}

// taskkill /T has to run while the child is still alive, since it finds the rest of the tree from the child.
// It runs on its own, so the caller can answer while it works.
function endWindowsTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  let taskkill;
  try {
    taskkill = spawn(taskkillPath(), ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
  } catch {
    killChild(child);
    return;
  }
  taskkill.on("error", () => killChild(child));
}

function killChild(child) {
  try {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  } catch {
    // It has ended.
  }
}

module.exports = { ownTreeOptions, endProcessTree, taskkillPath };
