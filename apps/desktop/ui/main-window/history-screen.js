// The History screen of Clotr for Windows. It shows the last 12 weeks as stacked bars (Clotr hid, Left in,
// Counted) with the totals in words beside the legend. Below come the scans Clotr has run, once there are
// any, and the warnings table. It shows only counts and kinds, so a file name or a value never appears.
// Every node is made with createElement and textContent.
(() => {
  "use strict";
  const C = globalThis.Clotr;
  const W = globalThis.ClotrWords;
  const SCAN_TIMES_ENABLED = globalThis.ClotrDesktopFeatures?.scanTimes === true;
  const $ = (id) => document.getElementById(id);

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  }

  const CHOICE_TAG = { redacted: "good", allowed: "", suppressed: "" };
  const WEEK_MS = 7 * 86_400_000;
  const WEEKS = 12;
  const SCAN_LABEL = { quick: "ws.quick", full: "ws.full", chosen: "ws.folders", lookback: "ws.lookback" };

  function scanLabel(scan, t = W.t) {
    return SCAN_LABEL[scan] ? t(SCAN_LABEL[scan]) : scan;
  }

  function readLabel(row, t = W.t) {
    return t(row.scan === "lookback" ? "ws.scanRowChats" : "ws.scanRowFiles", String(row.items));
  }

  function durationLabel(seconds, t = W.t) {
    if (!Number.isFinite(Number(seconds))) return t("ws.scanRowNoTime");
    const value = Math.max(0, Math.floor(Number(seconds) || 0));
    if (value < 60) return t("ws.scanRowSeconds", String(value));
    return t("ws.scanRowMinutes", String(Math.floor(value / 60)));
  }

  // The kinds a scan found as a sentence, like "Credit Card Number and Phone Number (2)", or the
  // "nothing worth a look" line when it found none. It names kinds and counts, never a value.
  function foundLabel(counts, kinds, opts = {}) {
    const { t = W.t, lang = document.documentElement.lang } = opts;
    const parts = Object.entries(counts || {}).map(([id, n]) => {
      const name = kinds.get(id) || id;
      return n > 1 ? `${name} (${n})` : name;
    });
    if (!parts.length) return t("ws.scanRowFoundNone");
    return new Intl.ListFormat(lang, { type: "conjunction" }).format(parts);
  }

  // The last 12 weeks, oldest first, each a count per action. The chart is aria-hidden. The totals beside its
  // legend and the table below give the same numbers in words.
  function weekBuckets(events) {
    const start = Date.now() - WEEK_MS * WEEKS;
    const buckets = Array.from({ length: WEEKS }, () => ({ redacted: 0, allowed: 0, suppressed: 0 }));
    for (const event of events) {
      const week = Math.floor((event.t - start) / WEEK_MS);
      if (week >= 0 && week < WEEKS && Object.hasOwn(buckets[week], event.action)) buckets[week][event.action]++;
    }
    return buckets;
  }

  function drawWeeks(events) {
    const buckets = weekBuckets(events);
    const totals = { redacted: 0, allowed: 0, suppressed: 0 };
    const max = Math.max(1, ...buckets.map((week) => week.redacted + week.allowed + week.suppressed));
    $("weeks").replaceChildren(
      ...buckets.map((week) => {
        const total = week.redacted + week.allowed + week.suppressed;
        const bar = el("div", { className: "bar" });
        bar.style.height = `${total ? Math.max(6, (total / max) * 100) : 2}%`;
        for (const kind of ["redacted", "allowed", "suppressed"]) {
          totals[kind] += week[kind];
          if (week[kind] <= 0) continue;
          const seg = el("span", { className: `seg ${kind}` });
          seg.style.flexGrow = String(week[kind]);
          bar.append(seg);
        }
        return bar;
      }),
    );
    $("weeks-redacted").textContent = String(totals.redacted);
    $("weeks-allowed").textContent = String(totals.allowed);
    $("weeks-suppressed").textContent = String(totals.suppressed);
  }

  function drawScans(scans, kinds) {
    const rows = [...scans].sort((a, b) => b.t - a.t).slice(0, 300);
    $("scans-empty").hidden = rows.length > 0;
    $("scans-table").hidden = rows.length === 0;
    const when = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
    $("scans-table")
      .querySelector("tbody")
      .replaceChildren(
        ...rows.map((row) => {
          const cells = [
            el("td", { textContent: when.format(new Date(row.t)) }),
            el("td", { textContent: scanLabel(row.scan) }),
            el("td", { textContent: readLabel(row) }),
            el("td", { textContent: foundLabel(row.counts, kinds) }),
          ];
          if (SCAN_TIMES_ENABLED) {
            const added = `${W.t("ws.scanRowAdded")}: ${foundLabel(row.added, kinds)}`;
            const gone = `${W.t("ws.scanRowGone")}: ${foundLabel(row.gone, kinds)}`;
            cells.push(
              el("td", { textContent: durationLabel(row.seconds) }),
              el("td", { textContent: `${added} · ${gone}` }),
            );
          }
          return el("tr", {}, cells);
        }),
      );
  }

  function draw(view) {
    drawWeeks(view.events);
    const names = new Map(view.apps.map((app) => [`app:${app.id}`, app.name]));
    const kinds = new Map(C.PATTERNS.map((pattern) => [pattern.id, pattern.name]));
    drawScans(view.scans || [], kinds);
    const events = [...view.events].sort((a, b) => b.t - a.t).slice(0, 300);
    $("empty").hidden = events.length > 0;
    $("history").hidden = events.length === 0;
    const when = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
    $("history")
      .querySelector("tbody")
      .replaceChildren(
        ...events.map((event) =>
          el("tr", {}, [
            el("td", { textContent: when.format(new Date(event.t)) }),
            el("td", { textContent: names.get(event.site) || event.site.replace(/^app:/, "") }),
            el("td", { textContent: kinds.get(event.type) || event.name }),
            el("td", {}, [
              el("span", {
                className: `tag ${CHOICE_TAG[event.action] ?? ""}`,
                textContent: W.t(`settings.${event.action}`),
              }),
            ]),
          ]),
        ),
      );
    $("keep").value = String(view.settings.keepDays || 365);
  }

  // Wired once: `save`, `call` and `show` come from the main window.
  function wire({ save, call, show, saved }) {
    $("keep").addEventListener("change", () => save({ keepDays: Number($("keep").value) }));
    $("clear").addEventListener("click", async () => {
      show(await call("clear_history"));
      saved(W.t("settings.cleared"));
    });
  }

  globalThis.ClotrHistory = { draw, wire, scanLabel, readLabel, foundLabel, durationLabel };
})();
