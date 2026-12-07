// The Results actions in Clotr for Windows, Move it somewhere private and Move to the Recycle Bin, for every
// kind. Each function takes one file or a whole bundle and answers with one result per file that the views
// can show straight away. Both views use these, and this file never draws, reads `document` or touches
// results-screen.js, guided-cards.js or detailed-view.js.
"use strict";

(() => {
  function indexesOf(files) {
    return (Array.isArray(files) ? files : [files]).map((file) => (typeof file === "number" ? file : file.index));
  }

  // Windows' own folder picker, opened on OneDrive's Personal Vault when this PC has one. It hands back the
  // chosen folder's name, or null if the person closed the dialog. Rust keeps the path, as scan_pick_folders
  // does. movePrivate calls this itself when a scan has no folder chosen yet, so a view only calls it
  // directly for "choose a different folder".
  async function pickPrivateFolder() {
    const { call } = globalThis.ClotrApp;
    const folder = await call("move_pick_folder");
    return folder ? { folder } : null;
  }

  // Moves each file into the folder chosen this scan, picking one first if there's none yet. Rust's
  // `scan_move` refuses the whole call only in that case. Otherwise it answers `{ index, moved, reason }`
  // per file, in the order of `files`, with `reason` set only when `moved` is false.
  //   "changed"      the file was edited or replaced since the scan looked at it
  //   "linked"       the chosen folder or the file itself is a link
  //   "not-found"    the folder or the file is gone
  //   "outside"      the computed destination didn't stay inside the chosen folder
  //   "not-moved"    the move itself failed
  //   "not-allowed"  the scan ended, or the person closed the folder picker without choosing
  async function movePrivate(files) {
    const indices = indexesOf(files);
    if (!indices.length) return [];
    const refused = () => indices.map((index) => ({ index, moved: false, reason: "not-allowed" }));
    try {
      return await globalThis.ClotrResults.action("scan_move", { indices });
    } catch {
      const picked = await pickPrivateFolder();
      if (!picked) return refused();
      try {
        return await globalThis.ClotrResults.action("scan_move", { indices });
      } catch {
        return refused();
      }
    }
  }

  // Undo, right after Move it somewhere private on the same card: puts one file back exactly where it was.
  async function unmovePrivate(index) {
    return globalThis.ClotrResults.action("scan_unmove", { index });
  }

  // Moves one file or a bundle to the Recycle Bin and answers `{ index, recycled, reason }` per file, in
  // the order of `files`. `scan_recycle`'s guard sets `reason` to "changed" or "not-allowed" when
  // `recycled` is false. Underneath it acts one file at a time, like results-screen.js's bundle actions.
  async function recycle(files) {
    const indices = indexesOf(files);
    const results = [];
    for (const index of indices) {
      try {
        await globalThis.ClotrResults.action("scan_recycle", { index });
        results.push({ index, recycled: true });
      } catch (err) {
        results.push({ index, recycled: false, reason: String(err) });
      }
    }
    return results;
  }

  // Undo, right after Move to the Recycle Bin on the same card: puts one file back exactly where it was.
  async function unrecycle(index) {
    return globalThis.ClotrResults.action("scan_unrecycle", { index });
  }

  globalThis.ClotrActions = { pickPrivateFolder, movePrivate, unmovePrivate, recycle, unrecycle };
})();
