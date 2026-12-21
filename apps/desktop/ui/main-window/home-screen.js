// The Home screen of Clotr for Windows, with the line shield, the status and the Protection and This month
// row. status() in Rust decides the state in `view.status` (quiet, look, paused or notRunning), so one
// place owns the state machine and this file only draws it. In the look state the lead line says what's
// new since the weekly check and what was already waiting. It reads two counts from
// `view.settings.lastWeeklyFind` and never a path, a kind or a value.
(() => {
  "use strict";
  const W = globalThis.ClotrWords;
  const $ = (id) => document.getElementById(id);

  const STATES = ["quiet", "look", "paused", "notRunning"];

  function listOf(names, lang) {
    return new Intl.ListFormat(lang === "en" ? "en-GB" : lang, { type: "conjunction" }).format(names);
  }

  // The AI apps the copy check can reach on this PC, installed or seen in front at least once. main.rs sends
  // `covered`. The rest of the built-in list doesn't count, so Home only names apps that are there.
  function coveredApps(view) {
    return (view.apps || []).filter((app) => app.covered !== false);
  }

  function checkedApps(view) {
    const paused = view.settings.pausedApps || {};
    return coveredApps(view).filter((app) => !paused[app.id]);
  }

  // The kicker over Home's title, as a word and its count. It says paused, no AI app here yet, every one
  // switched off, or how many are checked.
  function kickerWord(view, status) {
    const apps = checkedApps(view);
    if (status === "paused") return ["ws.kickerPaused"];
    if (!coveredApps(view).length) return ["ws.kickerNone"];
    if (!apps.length) return ["ws.kickerOff"];
    if (apps.length === 1) return ["ws.kickerQuietOne"];
    return ["ws.kickerQuiet", apps.length];
  }

  // The first run's one line. Clotr doesn't start with Windows until the person turns it on, so the line
  // comes with the switch. main.rs sends `startLine` on the first launch only. The line stays hidden where
  // the switch can't help, as when Task Manager or a policy holds it off or the build has no startup task.
  // Once switched on, it says so until the next start.
  function startLineView({ startLine, startupTaskState }) {
    const on = startupTaskState === "enabled";
    const shown = startLine === true && (on || startupTaskState === "disabled");
    return { shown, on, word: on ? "ws.firstStartOn" : "ws.firstStart" };
  }

  const DOT = { quiet: "good", look: "test", paused: "test", notRunning: "test" };
  const TITLE = { quiet: "ws.quiet", look: "ws.look", paused: "ws.pausedNow", notRunning: "ws.notRunning" };
  const LEAD = {
    quiet: "settings.lead",
    look: "settings.lead",
    paused: "settings.paused",
    notRunning: "ws.notRunningLead",
  };

  // "1 new since last week, 3 still here." These are the two clauses a weekly check can have, joined when
  // both are there.
  function weeklyFindLead(view) {
    const { new: fresh = 0, still = 0 } = view.settings.lastWeeklyFind || {};
    const clauses = [];
    if (fresh > 0) clauses.push(fresh === 1 ? W.t("ws.weeklyFindNewOne") : W.t("ws.weeklyFindNew", fresh));
    if (still > 0) clauses.push(still === 1 ? W.t("ws.weeklyFindStillOne") : W.t("ws.weeklyFindStill", still));
    return clauses.length ? `${clauses.join(", ")}.` : "";
  }

  function drawLead(view, status) {
    const guardGone = status === "look" && view.guardGone === true;
    const weekly = status === "look" && !guardGone && weeklyFindLead(view);
    $("home-lead").hidden = guardGone;
    $("home-lead").textContent = weekly || W.t(LEAD[status]);
    $("home-guard-gone").hidden = !guardGone;
    if (guardGone) $("home-guard-gone").textContent = W.t("ws.guardGone");
    // The lead names the browser extension, so the way to get it sits right under it.
    $("home-browser").hidden = guardGone || Boolean(weekly) || LEAD[status] !== "settings.lead";
  }

  function draw(view, lang) {
    const status = STATES.includes(view.status) ? view.status : "quiet";
    $("home-shield").dataset.status = status;

    const apps = checkedApps(view);
    const none = !coveredApps(view).length;
    $("home-kicker").textContent = W.t(...kickerWord(view, status));
    $("home-dot").className = `dot ${status === "quiet" && !apps.length ? "" : DOT[status]}`;

    $("title-home").textContent = W.t(TITLE[status]);
    drawLead(view, status);

    const firstRun = startLineView(view);
    $("home-start").hidden = !firstRun.shown;
    if (firstRun.shown) {
      $("home-start-label").textContent = W.t(firstRun.word);
      $("home-start-switch").setAttribute("aria-checked", String(firstRun.on));
    }

    // A safety net for a program signed by a known AI maker that matched no app (`view.unmatchedMaker`).
    // It's named by its file name and the maker's name, never by a path.
    const unmatched = view.unmatchedMaker;
    $("home-unmatched-maker").hidden = !unmatched;
    if (unmatched) $("home-unmatched-maker").textContent = W.t("ws.unmatchedMaker", unmatched.file, unmatched.maker);

    // The typing check's self-check names an AI app whose message box Clotr couldn't read this run.
    // It's said once here, without a popup.
    const blind = view.typingBlind || [];
    $("home-typing-blind").hidden = !blind.length;
    if (blind.length) $("home-typing-blind").textContent = W.t("ws.typingBlind", listOf(blind, lang));

    $("home-resume").hidden = status !== "paused";
    $("home-run").hidden = status === "paused";
    $("home-choose").hidden = status === "paused";

    $("sum-copy-apps").textContent = apps.length
      ? listOf(
          apps.map((app) => app.name),
          lang,
        )
      : W.t(none ? "ws.kickerNone" : "ws.kickerOff");
    const state = copyCheckState(status, apps.length);
    $("sum-copy-dot").className = `dot ${state[0]}`;
    $("sum-copy-tag").className = `tag ${state[0]}`;
    $("sum-copy-tag").textContent = W.t(state[1]);
    // With no AI app here, the line under it already says so, and "Off" would read as something switched off.
    $("sum-copy-tag").hidden = none && status !== "paused";

    // "Check what I type in AI apps" is on unless switched off, for the same apps the copy check covers.
    const typingOn = view.settings.typingCheck !== false;
    $("typing-check").setAttribute("aria-checked", String(typingOn));
    $("sum-typing-apps").textContent = $("sum-copy-apps").textContent;
    $("sum-typing-dot").className = `dot ${typingOn && apps.length && status !== "paused" ? "good" : ""}`;

    const tqWord = globalThis.ClotrTourniquet?.wordFor(view.settings) || "";
    const tqState = tqWord ? ["good", "ws.on"] : ["", "ws.off"];
    $("sum-tq-dot").className = `dot ${tqState[0]}`;
    $("sum-tq-tag").className = `tag ${tqState[0]}`;
    $("sum-tq-tag").textContent = W.t(tqState[1]);
    const TQ_SUB = { child: "ws.tqChildOpt", adult: "ws.tqAdultOpt", after_scam: "ws.tqScamOpt" };
    $("sum-tq-sub").textContent = W.t(tqWord ? TQ_SUB[tqWord] : "ws.tourniquetSub");

    // This month shows what Clotr hid, what you left in and what it only counted.
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const month = (view.events || []).filter((event) => event.t >= start.getTime());
    for (const action of ["redacted", "allowed", "suppressed"]) {
      $(`month-${action}`).textContent = String(month.filter((event) => event.action === action).length);
    }
  }

  // The dot and tag for the copy check's summary row, as a tag class and a word key.
  function copyCheckState(status, appCount) {
    if (status === "paused") return ["test", "ws.pausedNow"];
    if (appCount) return ["good", "ws.on"];
    return ["", "ws.off"];
  }

  // The shield's glint (line-shield.css) is one short pass round its edge every so often. Each pass starts
  // here, one at a time, so nothing animates in between. It runs only with Home on screen, the window
  // visible, someone using it (main-window.js's data-idle), motion allowed and something being watched.
  const GLINT_EVERY_MS = 14_000;
  function glintMayRun({ status, onHome, hidden, idle, still, reduced }) {
    return onHome && !hidden && !idle && !still && !reduced && (status === "quiet" || status === "look");
  }

  function glintNow() {
    const shield = $("home-shield");
    const root = document.documentElement.dataset;
    const may = glintMayRun({
      status: shield.dataset.status,
      onHome: $("screen-home").classList.contains("on"),
      hidden: root.visible === "false" || document.hidden,
      idle: root.idle === "true",
      still: root.motion === "still",
      reduced: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true,
    });
    // A glint cut short when Home is left mid-pass never fires animationend, so a leftover class is cleared.
    if (shield.classList.contains("glinting")) shield.classList.remove("glinting");
    else if (may) shield.classList.add("glinting");
  }

  function wireGlint() {
    const shield = $("home-shield");
    const done = () => shield.classList.remove("glinting");
    shield.addEventListener("animationend", (event) => event.animationName === "shield-glint" && done());
    shield.addEventListener("animationcancel", (event) => event.animationName === "shield-glint" && done());
    setInterval(glintNow, GLINT_EVERY_MS);
  }

  // While a scan is running, Home says so. It only reads the scan screen's dataset.state and --p, which
  // scan-screen.js already sets for its stage and progress bar, and leaves the scan itself alone.
  // `state` is scan-screen.js's own "idle" | "running" | "stopping" | "done" | "stopped".
  function scanIsActive(state) {
    return state === "running" || state === "stopping";
  }

  // Whether the shield shows a share of the bar or a calm sweep. It shows a share once scan-progress is
  // visible with a real number, and sweeps while the scan is still counting. Pure, so a test needs no page.
  function scanningView({ state, progressHidden, progressFraction }) {
    const active = scanIsActive(state);
    const determinate = active && progressHidden === false && Number.isFinite(progressFraction);
    return { active, determinate, progress: determinate ? Math.max(0, Math.min(1, progressFraction)) : 0 };
  }

  const SCAN_POLL_MS = 500;
  function pollScanning() {
    const stage = $("scan-stage");
    const bar = $("scan-progress");
    const fill = $("scan-progress-fill");
    const view = scanningView({
      state: stage?.dataset.state,
      progressHidden: bar?.hidden,
      progressFraction: fill ? Number(fill.style.getPropertyValue("--p")) : NaN,
    });
    const shield = $("home-shield");
    shield.classList.toggle("scanning", view.active);
    shield.classList.toggle("determinate", view.determinate);
    if (view.determinate) shield.style.setProperty("--progress", String(view.progress));
    else shield.style.removeProperty("--progress");
    $("home-scanning").hidden = !view.active;
    $("home-scanning-text").textContent = view.active ? $("stage-title")?.textContent || "" : "";
    $("home-actions-default").hidden = view.active;
    $("home-actions-scanning").hidden = !view.active;
  }

  // Wired once: `call` and `show` come from the main window.
  function wire({ call, show, save }) {
    wireGlint();
    pollScanning();
    setInterval(pollScanning, SCAN_POLL_MS);
    $("typing-check").addEventListener("click", () =>
      save({ typingCheck: $("typing-check").getAttribute("aria-checked") !== "true" }),
    );
    $("home-resume").addEventListener("click", async () => show(await call("set_paused", { on: false })));
    $("home-extension").addEventListener("click", () => call("open_extension_page").catch(() => {}));
    $("home-start-switch").addEventListener("click", () =>
      save({ startWithWindows: $("home-start-switch").getAttribute("aria-checked") !== "true" }),
    );
    // Both land on the Scan screen by their own href; this also starts a Quick scan there.
    $("home-run").addEventListener("click", () => globalThis.ClotrScanScreen.startQuick());
    $("home-files").addEventListener("click", () => globalThis.ClotrScanScreen.startQuick());
    $("home-lookback").addEventListener("click", () => globalThis.ClotrScanScreen.startLookback());
  }

  globalThis.ClotrHome = {
    draw,
    wire,
    weeklyFindLead,
    kickerWord,
    startLineView,
    glintMayRun,
    scanIsActive,
    scanningView,
  };
})();
