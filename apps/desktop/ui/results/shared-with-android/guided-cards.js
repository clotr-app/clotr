// Clotr for Windows: Guided results, the walk's cards, one finding at a time. They follow
// what-to-do-plan.js's order, worst first, the same way what-to-do-plan.js is built over finding-groups.js.
// Pure, like what-to-do-plan.js. It reads only a file's `{ index, name, folder, kind, ext, found }`, and a
// card carries names but never `found` itself, the same rule what-to-do-plan.js follows, so a card is as safe
// to show.
"use strict";

(() => {
  const F = () => globalThis.ClotrFindings;
  const P = () => globalThis.ClotrPlan;
  const K = () => globalThis.ClotrFileKinds;

  // A place's files past the sixth bundle into one card: a scan with 300 needs a look still walks
  // as about twenty cards, a scan with 3 as three.
  const BUNDLE_AT = 6;

  function hasFinds(file) {
    return Boolean(file.found && Object.keys(file.found).length);
  }

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  // Severity then name, the same order Results reads a folder's rows in (finding-groups.js's compareEntries),
  // so a private key never sits below a file with only a hostname in it.
  function compareEntries(a, b) {
    const bySeverity = (a.severity ?? 1) - (b.severity ?? 1);
    if (bySeverity) return bySeverity;
    const byName = collator.compare(a.file.name, b.file.name);
    if (byName) return byName;
    return a.file.index - b.file.index;
  }

  // The same fix buttons Results offers (results-screen.js's canRecycle, canHideText, canRedrawPicture,
  // canMovePrivate). They're repeated here so this file doesn't load results-screen.js, which touches
  // document, and stays pure and Node-testable.
  // Move to the Recycle Bin is open to every kind that needs a look, in any type of file.
  function canRecycle(file) {
    return F().needsALook(file);
  }
  function canHideText(file) {
    return file.kind === "text";
  }
  function canRedrawPicture(file) {
    return file.kind === "picture" && !/^hei[cf]$/i.test(file.ext || "");
  }
  // Move it somewhere private: offered for an ID photo or an ID document, the same group what-to-do-plan.js's
  // idPhotos/idDocs steps match on (finding-groups.js's groupOf).
  function canMovePrivate(file) {
    return F().groupOf(file) === "ids";
  }

  // The recommended button per step.
  const RECOMMENDED = {
    keys: (file) => (canRecycle(file) ? "recycle" : canHideText(file) ? "hide" : "open"),
    idPhotos: () => "movePrivate",
    idDocs: () => "movePrivate",
    photoPlace: (file) => (canRedrawPicture(file) ? "stripPlace" : "open"),
    money: (file) => (canRecycle(file) ? "recycle" : "open"),
    leaveOutFolders: () => "leaveOut",
  };

  function slimFile(file) {
    const slim = {
      index: file.index,
      name: file.name,
      folder: file.folder || "",
      kind: file.kind,
      ext: file.ext || "",
    };
    if (file.place?.length) slim.place = file.place;
    if (file.earlier) slim.earlier = true; // Kept from a previous Full, labeled rather than dropped silently
    // What kind of file this is, one locale key (file-kinds.js): who made it when the folder says so, else
    // what the extension is for, else nothing. Every file this walk names gets the same lookup, fileCard's
    // one file and every file a bundleCard lists alike.
    const kindLine = K()?.lineKeyFor(file) || "";
    if (kindLine) slim.kindLine = kindLine;
    return slim;
  }

  // Every button a file's own card can offer, the recommended one first: the
  // fixes that apply, then keep it and leave the folder out, then Open the folder when nothing else does.
  function actionsFor(file, recommended) {
    const all = [];
    if (canRecycle(file)) all.push("recycle");
    if (canHideText(file)) all.push("hide");
    if (canRedrawPicture(file)) all.push("stripPlace");
    if (canMovePrivate(file)) all.push("movePrivate");
    all.push("ignore", "leaveOut", "open");
    return [...new Set([recommended, ...all])];
  }

  function fileCard(spec, entry) {
    const recommended = RECOMMENDED[spec.id]?.(entry.file) || "open";
    return {
      type: "file",
      stepId: spec.id,
      words: spec.words,
      file: slimFile(entry.file),
      copies: (entry.copies || []).map(slimFile),
      recommended,
      actions: actionsFor(entry.file, recommended),
    };
  }

  // A bundle speaks for every file past the sixth in one place. Most steps' files are a mix of kinds, so a
  // bundle only offers Ignore and Leave this folder out, which act on all of them. An idPhotos or idDocs
  // bundle is never a mix, since every file in it matched the same `canMovePrivate` group, so it can move the
  // whole bundle in one call. "One at a time" (expandBundle, below) splits it back into its own cards.
  function bundleCard(spec, folder, entries) {
    const movable = spec.id === "idPhotos" || spec.id === "idDocs";
    const recommended = spec.id === "leaveOutFolders" ? "leaveOut" : movable ? "movePrivate" : "ignore";
    const base = movable ? ["movePrivate", "ignore", "leaveOut"] : ["ignore", "leaveOut"];
    return {
      type: "bundle",
      stepId: spec.id,
      words: spec.words,
      folder,
      count: entries.length,
      files: entries.map((entry) => slimFile(entry.file)),
      recommended,
      actions: [...new Set([recommended, ...base])],
    };
  }

  // One step's own cards: its files grouped by place, each place sorted worst-then-name, the worst place
  // first; a place's seventh file and on become one bundle card after the first six.
  function stepCards(spec, entries) {
    const byFolder = new Map();
    for (const entry of entries) {
      const label = entry.file.folder || "";
      if (!byFolder.has(label)) byFolder.set(label, []);
      byFolder.get(label).push(entry);
    }
    const folders = [...byFolder.entries()].map(([label, list]) => {
      list.sort(compareEntries);
      return { label, list, worst: Math.min(...list.map((entry) => entry.severity ?? 1)) };
    });
    folders.sort((a, b) => a.worst - b.worst || collator.compare(a.label, b.label));
    const cards = [];
    for (const { label, list } of folders) {
      for (const entry of list.slice(0, BUNDLE_AT)) cards.push(fileCard(spec, entry));
      const rest = list.slice(BUNDLE_AT);
      if (rest.length) cards.push(bundleCard(spec, label, rest));
    }
    return cards;
  }

  // The whole walk follows what-to-do-plan.js's order, worst first, with copies folded into one card.
  // A card gets what-to-do-plan.js's `{ index, name, folder, kind, ext }` shape and none of the file's finds.
  // The only extra is a severity rank from 0 to 2, used to sort a place's files.
  function buildCards(files) {
    const entries = F().foldCopies((files || []).filter(hasFinds));
    for (const entry of entries) entry.severity = F().worstSeverity(entry.file);
    const cards = [];
    for (const spec of P().STEPS) {
      const matched = entries.filter((entry) => spec.match(entry.file));
      if (matched.length) cards.push(...stepCards(spec, matched));
    }
    return cards;
  }

  // "One at a time": a bundle's files become their own cards, the same shape stepCards would have
  // built for them had the place held six or fewer.
  function expandBundle(card) {
    if (card.type !== "bundle") return [card];
    const spec = { id: card.stepId, words: card.words };
    return card.files.map((file) => fileCard(spec, { file, copies: [] }));
  }

  // The rail has one entry per step. buildCards walks P().STEPS in order and turns each step's matches into
  // cards in one run, so a step's cards are always one unbroken stretch of the flat array.
  // `files` counts what the step is about, so a bundle counts every file inside it.
  function groupRail(cards) {
    const groups = [];
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const files = card.type === "bundle" ? card.count : 1;
      const last = groups[groups.length - 1];
      if (last && last.stepId === card.stepId) {
        last.length += 1;
        last.files += files;
      } else {
        groups.push({ stepId: card.stepId, words: card.words, start: i, length: 1, files });
      }
    }
    return groups;
  }

  globalThis.ClotrGuided = { buildCards, expandBundle, groupRail, BUNDLE_AT };
})();
