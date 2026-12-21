// The main window of Clotr for Windows, with its sections in a sidebar and one screen at a time. Each screen
// file draws and wires its own screen, like home-screen.js or settings-screen.js, and shares two helpers.
// `save` runs the changed settings through the engine's guards, then through Clotr for Windows' one writer,
// which checks them again. `show` takes the view after a round trip and redraws it everywhere.
//
// Look, Motion and Language take effect at once without a reload. Every node is made with createElement
// and textContent.
(() => {
  "use strict";
  const Host = globalThis.ClotrHost;
  const W = globalThis.ClotrWords;
  const FEATURES = globalThis.ClotrDesktopFeatures || {};
  const { call, on } = globalThis.ClotrApp;
  const $ = (id) => document.getElementById(id);

  let view = { settings: {}, events: [], scans: [], apps: [], paused: false, locale: "en" };
  let lang = "en";

  // ---------- Idle ----------
  // A window nobody's touching still asks WebView2 to composite a frame every refresh while anything on the
  // page animates, and that can cost close to a full processor core. After this long with no mouse, keyboard
  // or touch input, data-idle tells home-screen.js to stop starting the shield's glint. That's the only thing
  // on Home that moves once it has drawn itself in. The next input or the window regaining focus clears it.
  const IDLE_MS = 30_000;
  let idleTimer = null;
  function wake() {
    delete document.documentElement.dataset.idle;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => (document.documentElement.dataset.idle = "true"), IDLE_MS);
  }
  function watchIdle() {
    for (const type of ["mousemove", "mousedown", "keydown", "wheel", "touchstart"]) {
      window.addEventListener(type, wake, { passive: true });
    }
    window.addEventListener("focus", wake);
    wake();
  }

  function words() {
    for (const node of document.querySelectorAll("[data-w]")) node.textContent = W.t(node.dataset.w);
    for (const node of document.querySelectorAll("[data-w-label]")) {
      node.setAttribute("aria-label", W.t(node.dataset.wLabel));
    }
    for (const node of document.querySelectorAll("[data-w-title]")) node.title = W.t(node.dataset.wTitle);
    // The sidebar's note, as a tooltip for when the sidebar shows icons only.
    $("offline").title = `${W.t("ws.offline")}. ${W.t("ws.offlineSub")}`;
  }

  function applyFeatureGates() {
    for (const node of document.querySelectorAll("[data-desktop-feature]")) {
      node.hidden = FEATURES[node.dataset.desktopFeature] !== true;
    }
  }

  // Settings' Language, or the system's own when it's "Like Windows".
  function effectiveLocale() {
    return W.pick(view.settings.language, view.locale);
  }

  // Settings' Look and Motion. A picked look is pinned on the root, so Windows' dark mode only moves System.
  // "dark" is Ember's old name.
  function applyLook() {
    const { look, motion } = view.settings;
    const theme = look === "dark" ? "ember" : look;
    if (theme === "light" || theme === "plum" || theme === "ember") document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    if (motion === "still") document.documentElement.dataset.motion = "still";
    else delete document.documentElement.dataset.motion;
  }

  // ---------- The sections ----------

  const SCREENS = ["home", "scan", "results", "protection", "history", "settings", "scamcheck"];

  // Shows one section; with `focus`, its heading takes the focus (so a screen reader starts there).
  function open(name, { focus = false } = {}) {
    if (!SCREENS.includes(name)) return;
    for (const screen of document.querySelectorAll(".screen")) {
      screen.classList.toggle("on", screen.dataset.screen === name);
    }
    for (const link of document.querySelectorAll(".nav a")) {
      if (link.dataset.screen === name) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    $("main").scrollTop = 0;
    if (focus) $(`title-${name}`).focus({ preventScroll: true });
    // The Coding editors card asks again each time, so it shows what's on disk now.
    if (name === "protection" && FEATURES.codingEditors === true) globalThis.ClotrCodingEditors.refresh(call);
    if (name === "home" && FEATURES.codingEditors === true) {
      call("settings_hello")
        .then(show)
        .catch(() => {});
    }
  }

  let savedTimer = null;
  function saved(text = W.t("settings.saved")) {
    $("saved").textContent = text;
    $("saved").classList.add("on");
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => $("saved").classList.remove("on"), 2500);
  }

  // Settings Clotr for Windows keeps beyond the browser's schema, like General and Notifications. The
  // engine's shared clean() doesn't know them, so they're carried through by hand. store_file.rs checks
  // them again, field by field, before anything is written.
  const DESKTOP_KEYS = [
    "startWithWindows",
    "look",
    "motion",
    "language",
    "weeklyCheck",
    "notifyFind",
    "typingCheck",
    "scanDevFiles",
    "planTicked",
    "resultsMode",
    "helperName",
  ];

  // A PC that already has a ticked plan step or an ignore has used Results before, so it starts on Detailed
  // without asking. Only a PC that has never opened Results sees the first-run chooser (results-screen.js),
  // which recommends Guided.
  function hasUsedResultsBefore(settings) {
    return (settings.planTicked?.length || 0) > 0 || (settings.scanIgnored?.length || 0) > 0;
  }

  async function save(change) {
    const merged = { ...view.settings, ...change };
    const next = Host.clean(merged);
    for (const key of DESKTOP_KEYS) if (merged[key] !== undefined) next[key] = merged[key];
    show(await call("save_settings", { settings: next }));
    saved();
  }

  function show(next) {
    view = next;
    // A PC that's used Results before goes straight onto Detailed. Once saved, Rust's reply carries
    // resultsMode back, so this fires only once.
    if (view.settings.resultsMode == null && hasUsedResultsBefore(view.settings)) {
      save({ resultsMode: "detailed" });
      return;
    }
    const locale = effectiveLocale();
    // Tourniquet's floor, when it's on, goes over the person's responses before the engine sees them, in
    // the same order the browser's background.js uses. view.settings keeps the person's own choices, for
    // Protection's switches to show and edit.
    const effective = globalThis.ClotrTourniquet?.effectiveSettings(view.settings) || view.settings;
    Host.init({ ...view.settings, locale, responses: effective.responses, largeText: effective.largeText });
    lang = W.use(locale);
    words();
    applyLook();
    $("prot-paused").hidden = !view.paused;
    globalThis.ClotrHome.draw(view, lang);
    globalThis.ClotrScanScreen.draw(view, lang);
    globalThis.ClotrLookback.draw(view, lang);
    globalThis.ClotrResults.draw(view, lang);
    globalThis.ClotrProtection.draw(view, save);
    globalThis.ClotrHistory.draw(view);
    globalThis.ClotrSettings.draw(view);
    globalThis.ClotrScamCheck.draw(view, lang);
  }

  // Where Rust sends this window, by a fresh window's #hash or the "go" event once it's open. The target is a
  // section's name, or "scan-quick" for the tray's "Run a quick scan", which starts one on Scan.
  function go(target, { focus = false } = {}) {
    if (target === "scan-quick") {
      open("scan", { focus });
      globalThis.ClotrScanScreen.startQuick();
      return;
    }
    open(SCREENS.includes(target) ? target : "home", { focus });
  }

  async function start() {
    applyFeatureGates();
    watchIdle();
    show(await call("settings_hello"));
    const first = location.hash.slice(1);
    if (first === "scan-quick") history.replaceState(null, "", "#scan"); // a reload never starts a second one
    window.addEventListener("hashchange", () => open(location.hash.slice(1), { focus: true }));
    // A section's link opens it even when it's already the one in the address.
    for (const link of document.querySelectorAll(".nav a")) {
      link.addEventListener("click", () => open(link.dataset.screen, { focus: true }));
    }
    globalThis.ClotrHome.wire({ call, show, save });
    globalThis.ClotrScanScreen.wire({ save });
    globalThis.ClotrLookback.wire();
    globalThis.ClotrResults.wire({ save });
    globalThis.ClotrProtection.wire({ save, call, show });
    globalThis.ClotrHistory.wire({ save, call, show, saved });
    globalThis.ClotrSettings.wire({ save, call, show, saved });
    globalThis.ClotrScamCheck.wire();
    go(first);
    on("settings", (settings) => show({ ...view, settings }));
    // Rust decides the status and a timed pause's time left, so this asks for a fresh hello.
    on("paused", async () => show(await call("settings_hello")));
    // A card elsewhere just recorded something. This is the same view settings_hello would give, so History
    // and Home's counts update at once.
    on("history", (next) => show(next));
    if (FEATURES.oneClotr === true) {
      on("one-clotr-changed", () => globalThis.ClotrSettings.refreshOneClotr());
    }
    // Back to the front, maybe after setting an editor up by hand: the card asks again.
    if (FEATURES.codingEditors === true) {
      window.addEventListener("focus", () => {
        if ($("screen-protection").classList.contains("on")) {
          globalThis.ClotrCodingEditors.refresh(call, { focus: true });
        }
      });
    }
    // The tray flyout's "Open Clotr" and "Run a quick scan", with this window already open: the same go().
    on("go", (target) => go(target, { focus: true }));
    // Rust's weekly check opens this window hidden, with nobody there to click. main.rs hears the result back
    // through weekly_check_done, which scan-screen.js's finish() sends when this flag is set.
    if (new URLSearchParams(location.search).get("weekly") === "1") {
      globalThis.ClotrWeeklyCheck = { active: true };
      globalThis.ClotrScanScreen.startQuick();
    }
  }

  start().catch(() => console.warn("[Clotr]", "the main window couldn't start"));
})();
