"use strict";
/* global Buffer, require, module */

const crypto = require("crypto");
const fs = require("fs");
const { MAX_SETTINGS_BYTES } = require("../limits-and-messages.js");
const { atomicWriteFile, readConfigFile, removeFile, assertNoSymlinkComponents } = require("../safe-file-writes.js");

const NOTE_TEXT = "Clotr Guard made the settings file beside this note. Remove takes both away.";
const NOTE_FINGERPRINT = /^size \d+ sha256 [a-f0-9]{64} written -?\d+ device \d+ file \d+ changed \d+$/;
const MAX_NOTE_BYTES = 4096;
const SECOND_NS = 1000000000n;
const STAMP_BEFORE_WRITE_SECONDS = 2;

function madeNotePath(file) {
  return `${file}.clotr-guard.made`;
}

// An ordinary save gets the current time, even on a file system with a coarse clock.
function hasSetupStamp(stat) {
  return (
    stat.isFile() &&
    stat.ino > 0n &&
    stat.nlink === 1n &&
    stat.mtimeNs % SECOND_NS === 0n &&
    stat.ctimeNs - stat.mtimeNs >= BigInt(STAMP_BEFORE_WRITE_SECONDS) * SECOND_NS
  );
}

function fileFingerprint(contents, stat, changed = stat.ctimeNs) {
  const hash = crypto.createHash("sha256").update(contents).digest("hex");
  return `size ${stat.size} sha256 ${hash} written ${stat.mtimeNs} device ${stat.dev} file ${stat.ino} changed ${changed}`;
}

// Null means absent. Undefined means there is no Guard note we can safely use.
function readMadeNote(file, root) {
  const note = madeNotePath(file);
  try {
    assertNoSymlinkComponents(root, note);
    const { content } = readConfigFile(note, MAX_NOTE_BYTES, { keepBom: true });
    const [header, fingerprint, end, ...extra] = content.split("\n");
    if (header === NOTE_TEXT && end === "" && extra.length === 0 && NOTE_FINGERPRINT.test(fingerprint)) {
      return content;
    }
  } catch (error) {
    if (error.code === "ENOENT") return null;
  }
  return undefined;
}

function readStampedFile(file, root) {
  try {
    assertNoSymlinkComponents(root, file);
    const before = fs.lstatSync(file, { bigint: true });
    if (!hasSetupStamp(before) || before.size > BigInt(MAX_SETTINGS_BYTES)) return null;
    const { content } = readConfigFile(file, Number(before.size), { keepBom: true });
    const stat = fs.lstatSync(file, { bigint: true });
    const same = ["dev", "ino", "size", "mtimeNs", "ctimeNs"].every((key) => before[key] === stat[key]);
    return same && hasSetupStamp(stat) ? { content, stat } : null;
  } catch {
    return null;
  }
}

function setupMade(file, root) {
  const note = readMadeNote(file, root);
  if (!note) return null;
  const read = readStampedFile(file, root);
  if (!read || note !== `${NOTE_TEXT}\n${fileFingerprint(read.content, read.stat)}\n`) return null;
  return { note, stat: read.stat };
}

function removeSetupMade(file, root, proof) {
  let aside;
  try {
    // This name can also hold the save if the tool has already made a new file at the original path.
    aside = `${file}.clotr-guard.kept-${crypto.randomBytes(8).toString("hex")}`;
    assertNoSymlinkComponents(root, file);
    fs.renameSync(file, aside);
  } catch {
    return;
  }
  const moved = readStampedFile(aside, root);
  try {
    // Moving a file can change ctime. It matched the note before rename, so check the other fields again.
    const fingerprint = moved && fileFingerprint(moved.content, moved.stat, proof.stat.ctimeNs);
    const same = fingerprint && moved.stat.birthtimeNs === proof.stat.birthtimeNs;
    if (!same || proof.note !== `${NOTE_TEXT}\n${fingerprint}\n`) {
      // A plain rename would replace a save that arrived just before restoration.
      assertNoSymlinkComponents(root, file);
      fs.linkSync(aside, file);
    }
    fs.unlinkSync(aside);
  } catch {
    // Either the original name is taken or we could not safely finish. Leave the moved file beside it.
  }
  try {
    if (readMadeNote(file, root) === proof.note) removeFile(madeNotePath(file), true);
  } catch {
    // A leftover note won't make a future remove delete a different file.
  }
}

function forgetSetupMade(file, root) {
  if (readMadeNote(file, root)) removeFile(madeNotePath(file), true);
}

function writeSettingsWithNote(file, root, contents, mode, owned) {
  const note = readMadeNote(file, root);
  const backdateSeconds = owned && note !== undefined ? STAMP_BEFORE_WRITE_SECONDS : 0;
  const written = atomicWriteFile(file, contents, { mode, backdateSeconds });
  if (!written || !hasSetupStamp(written) || written.size !== BigInt(Buffer.byteLength(contents))) {
    forgetSetupMade(file, root);
    return;
  }
  const fingerprint = fileFingerprint(contents, written);
  try {
    const current = fs.lstatSync(file, { bigint: true });
    if (!hasSetupStamp(current) || fileFingerprint(contents, current) !== fingerprint) return;
    const noteFile = madeNotePath(file);
    const record = `${NOTE_TEXT}\n${fingerprint}\n`;
    if (note === null) fs.writeFileSync(noteFile, record, { flag: "wx", mode: 0o600 });
    else if (note === readMadeNote(file, root)) atomicWriteFile(noteFile, record, { mode: 0o600 });
  } catch {
    // If the file or note moved, remove can keep the settings file.
  }
}

module.exports = { setupMade, removeSetupMade, forgetSetupMade, writeSettingsWithNote };
