"use strict";
/* global Buffer, require, module, process */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { TextDecoder } = require("util");
const { MAX_SETTINGS_BYTES } = require("./limits-and-messages.js");

function removeFile(file, force = false) {
  try {
    fs.unlinkSync(file);
  } catch (error) {
    if (!force || error.code !== "ENOENT") throw error;
  }
}

// The temp file is closed before rename. On Windows an open file can't be replaced, so a tool
// saving its own settings right after Guard's rename would get EPERM.
function atomicWriteFile(file, contents, { mode, backdateSeconds = 0 } = {}) {
  const temporary = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`,
  );
  const stamped = writeTemporary(temporary, contents, mode, backdateSeconds);
  try {
    fs.renameSync(temporary, file);
    return statStampedWrite(file, stamped);
  } catch (error) {
    removeFile(temporary, true);
    throw error;
  }
}

// Writes and stamps through the descriptor, then closes it.
// Returns the stamped file's stats, or null when nothing was stamped.
function writeTemporary(temporary, contents, mode, backdateSeconds) {
  const descriptor = fs.openSync(temporary, "wx", mode);
  try {
    try {
      fs.writeFileSync(descriptor, contents);
      if (mode !== undefined) fs.fchmodSync(descriptor, mode & 0o777);
      if (!backdateSeconds) return null;
      return stampWrite(descriptor, backdateSeconds);
    } finally {
      fs.closeSync(descriptor);
    }
  } catch (error) {
    removeFile(temporary, true);
    throw error;
  }
}

function stampWrite(descriptor, seconds) {
  try {
    const written = fs.fstatSync(descriptor);
    const stamp = Math.floor(written.mtimeMs / 1000) - seconds;
    fs.futimesSync(descriptor, written.atime, stamp);
    return fs.fstatSync(descriptor, { bigint: true });
  } catch {
    return null;
  }
}

// Rename can change ctime, so read the file again by path after rename.
// It's Guard's write only if it is still the same file, size and time.
function statStampedWrite(file, stamped) {
  if (stamped === null) return null;
  try {
    const current = fs.lstatSync(file, { bigint: true });
    if (current.dev !== stamped.dev || current.ino !== stamped.ino) return null;
    if (current.size !== stamped.size || current.mtimeNs !== stamped.mtimeNs) return null;
    return current;
  } catch {
    return null;
  }
}

// keepBom keeps a UTF-8 byte order mark at the start of the text, for a file written back as text.
function readConfigFile(file, maxBytes = MAX_SETTINGS_BYTES, { keepBom = false } = {}) {
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes) throw new Error("unsafe-settings-file");
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.size > maxBytes || (before.ino && opened.ino && before.ino !== opened.ino)) {
      throw new Error("unsafe-settings-file");
    }
    const buffer = Buffer.alloc(maxBytes + 1);
    let count = 0;
    while (count < buffer.length) {
      const read = fs.readSync(descriptor, buffer, count, buffer.length - count, count);
      if (!read) break;
      count += read;
    }
    if (count > maxBytes) throw new Error("unsafe-settings-file");
    return {
      content: new TextDecoder("utf-8", { fatal: true, ignoreBOM: keepBom }).decode(buffer.subarray(0, count)),
      stat: opened,
    };
  } finally {
    fs.closeSync(descriptor);
  }
}

function assertNoSymlinkComponents(root, target) {
  const base = path.resolve(root);
  const absolute = path.resolve(target);
  const relative = path.relative(base, absolute);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("settings-path-outside-root");
  }
  let current = base;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error("settings-symbolic-link");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

// Whether `candidate` is `root` or inside it, both resolved first.
function pathInside(root, candidate) {
  if (!root) return false;
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

module.exports = { removeFile, atomicWriteFile, readConfigFile, assertNoSymlinkComponents, pathInside };
