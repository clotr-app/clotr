// Clotr for Windows: "What to do", read by Results, Save a summary and the print page. It's a short numbered
// plan built from a scan's finds, grouped by the action it calls for, worst first.
// Pure, like finding-groups.js. It reads only a file's `{ index, name, folder, kind, found }` and hands back
// names without `found`, so a step's file list is safe to show on screen, in a saved summary or on paper.
"use strict";

(() => {
  const F = () => globalThis.ClotrFindings;

  // Everyday folders a Quick or Full scan expects to find things in (finding-groups.js's FOLDER_RANK). A
  // credential or number outside all of these reads as someone's own project rather than a backup.
  const EVERYDAY_FOLDERS = new Set(["desktop", "downloads", "documents", "pictures"]);

  // The catalog, worst first, in finding-groups.js's group order: keys, ids, photos, money. Contact details
  // don't need a look, so there's no step for them. Each `match` picks the file entries the step speaks to.
  // `words` are the three ws.* keys ("what to do", "why", "how") that saved-summary.js and results-screen.js
  // both read, so a step's wording lives in one place. "Leave these folders out" comes last and can share
  // files with "keys", "idDocs" or "money", since leaving a folder out doesn't undo needing to change what's
  // in it.
  const STEPS = [
    {
      id: "keys",
      words: { what: "ws.planKeysWhat", why: "ws.planKeysWhy", how: "ws.planKeysHow" },
      match: (file) => F().groupOf(file) === "keys",
    },
    {
      id: "idPhotos",
      words: { what: "ws.planIdPhotosWhat", why: "ws.planIdPhotosWhy", how: "ws.planIdPhotosHow" },
      match: (file) => F().groupOf(file) === "ids" && file.kind === "picture",
    },
    {
      id: "idDocs",
      words: { what: "ws.planIdDocsWhat", why: "ws.planIdDocsWhy", how: "ws.planIdDocsHow" },
      match: (file) => F().groupOf(file) === "ids" && file.kind !== "picture",
    },
    {
      id: "photoPlace",
      words: { what: "ws.planPhotoPlaceWhat", why: "ws.planPhotoPlaceWhy", how: "ws.planPhotoPlaceHow" },
      match: (file) => F().groupOf(file) === "photos",
    },
    {
      id: "money",
      words: { what: "ws.planMoneyWhat", why: "ws.planMoneyWhy", how: "ws.planMoneyHow" },
      match: (file) => F().groupOf(file) === "money",
    },
    {
      id: "leaveOutFolders",
      words: { what: "ws.planLeaveOutWhat", why: "ws.planLeaveOutWhy", how: "ws.planLeaveOutHow" },
      match: (file) =>
        file.kind !== "picture" &&
        ["keys", "ids", "money"].includes(F().groupOf(file)) &&
        !EVERYDAY_FOLDERS.has(String(file.folder || "").toLowerCase()),
    },
  ];

  function hasFinds(file) {
    return Boolean(file.found && Object.keys(file.found).length);
  }

  // One step per catalog entry that matches something, each with every file it's about but not that file's
  // `found`. Copies are folded the same way Results and Save a summary read them. A scan of any size hands
  // back at most STEPS.length steps. The cap on a step's file list, applied where it's drawn, keeps a step's
  // size from growing with the scan.
  function buildPlan(files) {
    const entries = F().foldCopies((files || []).filter(hasFinds));
    const steps = [];
    for (const spec of STEPS) {
      const matched = entries.filter((entry) => spec.match(entry.file));
      if (!matched.length) continue;
      steps.push({
        id: spec.id,
        words: spec.words,
        count: matched.length,
        // `kind` and `ext` ride along so the photo place step's fix button (results-screen.js's
        // `canRedrawPicture`, `saveCopy`) knows whether and how to redraw the file. Both are already visible
        // in the file's name and icon. `place` is the folders below `folder`, for saying where.
        files: matched.map((entry) => ({
          index: entry.file.index,
          name: entry.file.name,
          folder: entry.file.folder || "",
          ...(entry.file.place?.length ? { place: entry.file.place } : {}),
          kind: entry.file.kind,
          ext: entry.file.ext || "",
        })),
      });
    }
    return steps;
  }

  globalThis.ClotrPlan = { buildPlan, STEPS };
})();
