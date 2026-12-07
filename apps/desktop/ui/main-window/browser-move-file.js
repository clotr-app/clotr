// Brings settings over from the extension's .clotr move file. The engine bundle's backup.js opens it with
// its password through Web Crypto on this PC, and the engine's guards clean it. Only the settings, the
// vault's fingerprints and formats, and the salt that keeps them matching come back. History stays behind,
// and Clotr for Windows checks everything again before writing it.
(() => {
  "use strict";
  const C = globalThis.Clotr;
  const Host = globalThis.ClotrHost;

  // The keys the move file carries that mean something here.
  const KEEP = ["responses", "guided", "keepDays", "largeText", "salt", "vault"];

  // The settings in `text`, opened with `password`. Throws "not-a-backup" or "wrong-password".
  async function open(text, password) {
    const settings = await C.Backup.open(String(text), String(password));
    const clean = Host.clean(settings);
    const kept = KEEP.filter((key) => clean[key] !== undefined);
    return Object.fromEntries(kept.map((key) => [key, clean[key]]));
  }

  globalThis.ClotrMoveFile = { open, KEEP };
})();
