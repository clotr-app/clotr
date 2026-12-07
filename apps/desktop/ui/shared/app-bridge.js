// The one way Clotr's pages talk to Clotr for Windows, through Tauri's commands and events. Each window may
// call only its own commands (see src-tauri/capabilities/), and nothing here goes online.
(() => {
  "use strict";
  const T = window.__TAURI__;
  let slowWaySaid = false;
  globalThis.ClotrApp = {
    call: (command, args = {}) => T.core.invoke(command, args),
    // A command that hands back a file's raw bytes (scan_next). Tauri sends those as an ArrayBuffer over its
    // own IPC protocol, the only one the CSP lets in (connect-src ipc: http://ipc.localhost). If that ever
    // fails, Tauri falls back to postMessage, where the bytes arrive as a plain array of numbers, about four
    // times the file in text, which a worker's transfer list refuses. Either way this returns an ArrayBuffer.
    bytes: async (command, args = {}) => {
      const got = await T.core.invoke(command, args);
      if (got instanceof ArrayBuffer) return got;
      // A typed array may be a window on a bigger buffer, so copy just its own bytes.
      if (ArrayBuffer.isView(got)) return got.buffer.slice(got.byteOffset, got.byteOffset + got.byteLength);
      if (!slowWaySaid) {
        slowWaySaid = true;
        console.warn("[Clotr]", "file bytes are coming the slow way: Tauri's IPC protocol isn't reachable");
      }
      return Uint8Array.from(got ?? []).buffer;
    },
    on: (event, fn) => T.event.listen(event, (message) => fn(message.payload)),
  };
  // A page of Clotr's own, not a browser: no right-click menu.
  document.addEventListener("contextmenu", (event) => event.preventDefault());
  // Rust's "visible" event (main.rs) turns false the moment this window is minimized or hidden, so theme.css
  // can stop every animation while nobody can see it.
  globalThis.ClotrApp.on("visible", (visible) => {
    if (visible) {
      document.documentElement.removeAttribute("data-visible");
    } else {
      document.documentElement.setAttribute("data-visible", "false");
    }
  });
})();
