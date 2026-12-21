// Writes the web view's files that come from elsewhere into ui/dist/, which git ignores and nobody edits.
// - clotr-engine.js is Clotr's engine bundle from tools/engine-bundle.js with scans on, byte for byte. It
//   holds the extension's detection, decisions, words and move-file cleaning, with ClotrHost, plus Look
//   back's and Extension check's shared readers. The scan worker loads it alone, since attachments.js,
//   pictures.js, zip.js and lookback-core.js ride along in it.
// - desktop-features.js says which Cargo features the build turned on, as ClotrDesktopFeatures.
// - warning-ui.js and ui-styles.js are the browser's own warning, unchanged, which the card reuses.
// - app-words.js carries the words only the apps use (apps/locales/*.json) as ClotrAppWords.
// - ai-sites.js is Extension check's AI site list (extension/ai-sites.json) as ClotrAiSites.
// - kit/ holds the suite's tokens and parts, the Recursive variable font, the Atkinson fonts and their
//   SIL OFL licences, which the main window wears, byte for byte.
// A file is written only when it changed, so a build that runs this (build.rs) doesn't start the next
// build again. Run it with node tools/prepare-ui.js.
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..", "..");
const OUT = path.join(__dirname, "..", "ui", "dist");
const { build } = require(path.join(ROOT, "tools", "engine-bundle.js"));

function words() {
  const dir = path.join(ROOT, "apps", "locales");
  const all = {};
  for (const f of fs
    .readdirSync(dir)
    .filter((n) => /^[a-z]{2}\.json$/.test(n))
    .sort()) {
    const list = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    for (const [k, v] of Object.entries(list)) {
      if (typeof v !== "string") throw new Error(`${f}: ${k} must be a string`);
    }
    all[f.slice(0, 2)] = list;
  }
  return `// Written by apps/desktop/tools/prepare-ui.js from apps/locales/*.json; never edit or commit this file.\nglobalThis.ClotrAppWords = ${JSON.stringify(all, null, 1)};\n`;
}

// Extension check's AI site list, as a classic-script copy of extension/ai-sites.json. It's carried in
// the same way app-words.js carries the locale files, so the page never needs `fetch()` for its own
// bundled data. The network rule bans the call outright, whatever the address.
function aiSites() {
  const data = fs.readFileSync(path.join(ROOT, "extension", "ai-sites.json"), "utf8");
  JSON.parse(data); // a broken file stops the build, not the app
  return `// Written by apps/desktop/tools/prepare-ui.js from extension/ai-sites.json; never edit or commit this file.\nglobalThis.ClotrAiSites = ${data};\n`;
}

function desktopFeatures(env = process.env) {
  const features = {
    oneClotr:
      env.CLOTR_ONE_CLOTR_ENABLED === "true" ||
      (env.CLOTR_ONE_CLOTR_ENABLED === undefined && env.CARGO_FEATURE_ONE_CLOTR === "1"),
    scanTimes:
      env.CLOTR_SCAN_TIMES_ENABLED === "true" ||
      (env.CLOTR_SCAN_TIMES_ENABLED === undefined && env.CARGO_FEATURE_SCAN_TIMES === "1"),
    codingEditors:
      env.CLOTR_CODING_EDITORS_ENABLED === "true" ||
      (env.CLOTR_CODING_EDITORS_ENABLED === undefined && env.CARGO_FEATURE_CODING_EDITORS === "1"),
  };
  return `// Written by apps/desktop/tools/prepare-ui.js from Cargo features; never edit or commit this file.\nglobalThis.ClotrDesktopFeatures = Object.freeze(${JSON.stringify(features)});\n`;
}

// The suite kit's files the pages use (design/suite/README.md has the rest).
const KIT = [
  "tokens.css",
  "components.css",
  "fonts/Recursive-var-normal.woff2",
  "fonts/OFL-Recursive.txt",
  "fonts/atkinson-hyperlegible-400.woff2",
  "fonts/atkinson-hyperlegible-700.woff2",
  "fonts/OFL.txt",
];

function files(env = process.env) {
  const copy = (name) => fs.readFileSync(path.join(ROOT, "extension", name));
  const kit = (name) => fs.readFileSync(path.join(ROOT, "design", "suite", name));
  return {
    "clotr-engine.js": Buffer.from(build({ scans: true }).text),
    "desktop-features.js": Buffer.from(desktopFeatures(env)),
    "warning-ui.js": copy("on-websites/warning-ui.js"),
    "ui-styles.js": copy("on-websites/warning-styles.js"),
    "ai-sites.js": Buffer.from(aiSites()),
    "app-words.js": Buffer.from(words()),
    ...Object.fromEntries(KIT.map((name) => [`kit/${name}`, kit(name)])),
  };
}

// Every file under `dir`, as "a/b.css".
function listed(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? listed(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  });
}

function prepare(out = OUT) {
  fs.mkdirSync(out, { recursive: true });
  const want = files();
  const written = [];
  for (const [name, bytes] of Object.entries(want)) {
    const file = path.join(out, name);
    if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    written.push(name);
  }
  // Nothing else: the app is built from this folder, so a file an older version wrote doesn't ride along.
  for (const name of listed(out)) if (!Object.hasOwn(want, name)) fs.rmSync(path.join(out, name));
  for (const e of fs.readdirSync(out, { withFileTypes: true })) {
    if (e.isDirectory() && !listed(path.join(out, e.name)).length) {
      fs.rmSync(path.join(out, e.name), { recursive: true });
    }
  }
  return written;
}

module.exports = { prepare, files, desktopFeatures };

if (require.main === module) {
  const written = prepare();
  console.log(written.length ? `ui/dist: ${written.join(", ")}` : "ui/dist: up to date");
}
