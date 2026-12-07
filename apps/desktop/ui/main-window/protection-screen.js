// The Protection screen of Clotr for Windows. It holds which AI apps Clotr checks, larger warnings,
// Tourniquet and what to do about each kind of detail. An app that isn't on this PC says so instead of
// offering a switch. Antibody's card stays hidden in main.html for now.
//
// Every change goes straight to the one writer, which checks it again. Every node is made with
// createElement and textContent.
(() => {
  "use strict";
  const C = globalThis.Clotr;
  const W = globalThis.ClotrWords;
  const $ = (id) => document.getElementById(id);

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  }

  const RANK = { block: 0, warn: 1, log: 2 };
  const TQ = globalThis.ClotrTourniquet;

  function drawTourniquet(view) {
    const word = TQ?.wordFor(view.settings) || "";
    $("tq-pick").value = word;
    const sites = globalThis.ClotrSites;
    const day = word === "after_scam" && sites?.tourniquetDay ? sites.tourniquetDay(view.settings.tourniquet) : null;
    $("tq-days").textContent = day ? W.t("ws.tqScamDays", String(day.day), String(day.of)) : "";
    $("tq-days").hidden = !day;
  }

  // `save` comes from the main window. It runs the changed settings through the engine's guards, then the
  // one writer.
  function draw(view, save) {
    const paused = view.settings.pausedApps || {};
    $("apps").replaceChildren(
      ...view.apps.map((app) => {
        const tile = el("span", { className: "app-tile", textContent: app.name.slice(0, 1) });
        tile.setAttribute("aria-hidden", "true");
        const name = el("span", { className: "app-name", textContent: app.name });
        if (app.covered === false) {
          return el("li", { className: "absent" }, [
            tile,
            name,
            el("span", { className: "tag", textContent: W.t("ws.notInstalled") }),
          ]);
        }
        const on = !paused[app.id];
        const box = el("button", { type: "button", className: "switch" });
        box.setAttribute("role", "switch");
        box.setAttribute("aria-checked", String(on));
        box.setAttribute("aria-label", W.t("settings.appCheck", app.name));
        box.addEventListener("click", () => {
          const next = { ...paused };
          if (on) next[app.id] = true;
          else delete next[app.id];
          save({ pausedApps: next });
        });
        return el("li", {}, [tile, name, box]);
      }),
    );

    const responses = view.settings.responses || {};
    const effResponses = (TQ?.effectiveSettings(view.settings) || view.settings).responses || responses;
    const firm = TQ?.firmIds(view.settings) || new Set();
    const rows = C.PATTERNS.map((pattern) => {
      const now = C.responseOf(pattern.id, { responses: effResponses, siteMode: null });
      const pick = el("select", { id: `kind-${pattern.id}` });
      let options = [
        ["warn", W.t("settings.warn")],
        ["log", W.t("settings.log")],
      ];
      if (now === "block") options.push(["block", W.t("settings.block")]);
      const isFirm = firm.has(pattern.id);
      // When Tourniquet's floor holds this kind, only choices at least as firm as it asks are offered.
      if (isFirm) options = options.filter(([value]) => RANK[value] <= RANK[now]);
      for (const [value, label] of options) {
        pick.append(el("option", { value, textContent: label, selected: value === now }));
      }
      pick.disabled = isFirm && options.length <= 1;
      pick.addEventListener("change", () => save({ responses: { ...responses, [pattern.id]: pick.value } }));
      const label = el("label", { htmlFor: pick.id, textContent: pattern.name });
      if (isFirm) label.append(el("small", { className: "tq-kept", textContent: ` – ${W.t("ws.tqKept")}` }));
      return el("div", { className: "kind" }, [label, pick]);
    });
    $("kinds").replaceChildren(...rows);
    $("large").setAttribute("aria-checked", String(view.settings.largeText === true));
    drawTourniquet(view);
  }

  // The Tourniquet setting for a pick, or null when it's switched off.
  function tourniquetFor(word) {
    if (!word) return null;
    if (word === "after_scam") return globalThis.ClotrSites?.afterScam(Date.now());
    return { for: word, since: Date.now() };
  }

  // Wired once. It reads its own switch's state at the click, so it doesn't need the view that drew it.
  function wire({ save, call, show }) {
    $("large").addEventListener("click", () => save({ largeText: $("large").getAttribute("aria-checked") !== "true" }));
    $("prot-extension").addEventListener("click", () => call("open_extension_page").catch(() => {}));
    $("tq-pick").addEventListener("change", async () => {
      const tourniquet = tourniquetFor($("tq-pick").value);
      show(await call("set_tourniquet", { tourniquet }));
    });
  }

  globalThis.ClotrProtection = { draw, wire };
})();
