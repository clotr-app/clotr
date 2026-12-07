// The Settings screen of Clotr for Windows. General holds start with Windows, language, look and motion.
// Notifications holds the weekly check, off by default, and whether it tells you. Then comes the move file.
// "What Clotr stores" and About are static text that words() fills in.
//
// Language, Look and Motion take effect at once without a reload. The weekly check and notify on find take
// effect when switched, since main.rs's hourly look reads them straight from the store.
//
// Start with Windows asks the MSIX startup task, or the per-user Run key in the unpackaged build
// (startup.rs). The switch then shows the state Windows reports back after the click.
//
// Leave out of scans lists each entry by name and parent folder only, and the paths stay in Rust. Every
// change goes straight to the one writer, which checks it again.
(() => {
  "use strict";
  const W = globalThis.ClotrWords;
  const ONE_CLOTR_ENABLED = globalThis.ClotrDesktopFeatures?.oneClotr === true;
  const $ = (id) => document.getElementById(id);

  const KEEP_LABEL = { 90: "settings.keep90", 365: "settings.keep365", 730: "settings.keep730" };

  // The app and Windows versions this draw() last heard. About-report's click in wire() hands them to
  // reportMailto for "Report a problem" without a second round trip to Rust.
  let appVersion = "";
  let osVersion = "";

  // What the move file changed, in counts and names without the values. main.rs's brought_summary decides
  // which fields count as changed, and this turns that into a sentence.
  function broughtMessage(brought) {
    if (!brought || !brought.changed) return W.t("settings.broughtNone");
    const parts = brought.parts;
    const bits = [];
    if ("responses" in parts) {
      bits.push(
        parts.responses === 1 ? W.t("settings.broughtResponsesOne") : W.t("settings.broughtResponses", parts.responses),
      );
    }
    if ("vault" in parts) {
      bits.push(parts.vault === 1 ? W.t("settings.broughtVaultOne") : W.t("settings.broughtVault", parts.vault));
    }
    if ("largeText" in parts) {
      bits.push(W.t(parts.largeText ? "settings.broughtLargeOn" : "settings.broughtLargeOff"));
    }
    if ("keepDays" in parts) {
      const keepLabel = W.t(KEEP_LABEL[parts.keepDays] || "settings.keep365");
      bits.push(W.t("settings.broughtKeepDays", keepLabel));
    }
    const lang = document.documentElement.lang;
    const list = new Intl.ListFormat(lang === "en" ? "en-GB" : lang, { type: "conjunction" }).format(bits);
    return `${W.t("settings.broughtIntro")} ${list}`;
  }

  function draw(view) {
    const s = view.settings;
    $("one-clotr-card").hidden = !ONE_CLOTR_ENABLED;
    const supported = view.startupTaskState !== "unsupported";
    $("start-windows").disabled = !supported;
    $("start-soon").hidden = supported;
    $("start-windows").setAttribute("aria-checked", String(supported && view.startupTaskState === "enabled"));
    // Off in Task Manager or by a policy wins over the switch, so say where to turn it back on.
    const held = { "disabled-by-user": "ws.startHeldUser", "disabled-by-policy": "ws.startHeldPolicy" }[
      view.startupTaskState
    ];
    $("start-note").hidden = !held;
    $("start-note").textContent = held ? W.t(held) : "";
    $("language").value = s.language === "en" || s.language === "es" ? s.language : "system";
    $("look").value = lookPick(s.look);
    $("motion").value = s.motion === "still" ? "still" : "system";
    $("results-mode").value = s.resultsMode === "detailed" ? "detailed" : "guided";
    if (document.activeElement !== $("helper-name")) $("helper-name").value = s.helperName || "";
    $("weekly-check").setAttribute("aria-checked", String(s.weeklyCheck === true));
    $("notify-find").setAttribute("aria-checked", String(s.notifyFind !== false));
    $("dev-files").setAttribute("aria-checked", String(s.scanDevFiles === true));
    $("ignored-count").textContent = W.t("settings.ignoredCount", String(s.scanIgnored?.length || 0));
    $("full-scan-kept").textContent = fullScanKept(view.fullScan);
    drawLeftOut(view.scanExcluded || []);
    drawAccuracy(view.accuracy || []);
    appVersion = view.appVersion || "";
    osVersion = view.osVersion || "";
    $("about-version").textContent = appVersion ? W.t("ws.aboutVersion", appVersion) : "";
    if (ONE_CLOTR_ENABLED) drawOneClotr();
  }

  // The Look menu's value for a saved look. "dark" is Ember's old name.
  function lookPick(look) {
    if (look === "dark") return "ember";
    if (["light", "plum", "ember"].includes(look)) return look;
    return "system";
  }

  // One Clotr's state line, as a word key.
  function oneClotrStateWord(status) {
    if (status.available === false) return "oc_unavailable";
    if (status.paired) return "oc_connected";
    if (status.pending) return "oc_connectBrowser";
    return "oc_notConnected";
  }

  async function drawOneClotr() {
    if (!ONE_CLOTR_ENABLED) return;
    try {
      const status = await host.call("one_clotr_status");
      const browsers = Array.isArray(status.browsers) ? status.browsers : [];
      $("one-clotr-browsers").textContent = browsers.join(", ");
      $("one-clotr-state").textContent = W.t(oneClotrStateWord(status));
      $("one-clotr-consent").hidden = !status.pending;
      $("one-clotr-consent").textContent = status.pending ? W.t("oc_consent") : "";
      $("one-clotr-accept").hidden = !status.pending;
      $("one-clotr-decline").hidden = !status.pending;
      $("one-clotr-disconnect").hidden = !status.paired;
      $("one-clotr-disconnect-sub").hidden = !status.paired;
    } catch {
      $("one-clotr-state").textContent = W.t("oc_notConnected");
    }
  }

  // "Was this right?" shows how many answers are kept, never which files they were about. Export and Clear
  // stay disabled with nothing to export or clear.
  function drawAccuracy(rows) {
    lastAccuracy = rows;
    const total = rows.reduce((sum, row) => sum + (row.yes || 0) + (row.no || 0), 0);
    $("accuracy-count").textContent = total
      ? W.t("settings.accuracyCount", String(total))
      : W.t("settings.accuracyNone");
    $("accuracy-export").disabled = total === 0;
    $("accuracy-clear").disabled = total === 0;
  }

  // The export itself. It names the four fields a row may hold again here instead of trusting whatever shape
  // arrived, so a row carries only these by the time it reaches a file.
  function accuracyExportRows(rows) {
    return (rows || []).map((row) => ({ kind: row.kind, tier: row.tier, yes: row.yes || 0, no: row.no || 0 }));
  }

  // wire()'s `call` and `show`, for each Remove button drawn later.
  let host = null;
  // This draw()'s accuracy rows, for Export's click. wire() runs once and draw() on every view.
  let lastAccuracy = [];

  // Leave out of scans has one row per folder, file or type, named with its parent folder and its own Remove.
  function drawLeftOut(entries) {
    $("leave-empty").hidden = entries.length > 0;
    $("leave-list").replaceChildren(
      ...entries.map((entry) => {
        const name = document.createElement("b");
        name.textContent = entry.name;
        const where = document.createElement("small");
        where.textContent =
          entry.kind === "type" ? W.t("settings.leaveIsType") : W.t("settings.leaveIn", entry.parent || "");
        const label = document.createElement("span");
        label.append(name, where);
        const remove = document.createElement("button");
        remove.className = "btn sm";
        remove.type = "button";
        remove.textContent = W.t("settings.leaveRemove");
        remove.setAttribute("aria-label", W.t("settings.leaveRemoveName", entry.name));
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          try {
            host.show(await host.call("scan_unexclude", { id: entry.id }));
          } catch {
            remove.disabled = false;
          }
        });
        const row = document.createElement("li");
        row.append(label, remove);
        return row;
      }),
    );
  }

  // What Clotr keeps for Quick scans. That's the last Full scan's fingerprints, sizes and dates, never a name
  // or a path.
  function fullScanKept(full) {
    if (!full) return W.t("settings.fullScanNone");
    const lang = document.documentElement.lang;
    const when = new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(new Date(full.at));
    return W.t("settings.fullScanKept", new Intl.NumberFormat(lang).format(full.files), when);
  }

  // Wired once, with `save`, `call`, `show` and `saved` from the main window. start-windows starts disabled
  // in main.html, shown as "Coming", until draw() hears a real state, so its click fires only after that.
  function wire({ save, call, show, saved }) {
    host = { call, show };
    if (ONE_CLOTR_ENABLED) {
      $("one-clotr-accept").addEventListener("click", async () => {
        await call("one_clotr_consent", { accepted: true });
        await drawOneClotr();
      });
      $("one-clotr-decline").addEventListener("click", async () => {
        await call("one_clotr_consent", { accepted: false });
        await drawOneClotr();
      });
      $("one-clotr-disconnect").addEventListener("click", async () => {
        await call("one_clotr_disconnect");
        await drawOneClotr();
      });
    }
    for (const kind of ["folder", "file"]) {
      $(`leave-${kind}`).addEventListener("click", async () => show(await call("scan_exclude_pick", { kind })));
    }
    $("leave-type").addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = $("leave-status");
      status.classList.remove("error");
      status.textContent = "";
      try {
        show(await call("scan_exclude_type", { ext: $("leave-type-input").value.trim() }));
        $("leave-type").reset();
      } catch {
        status.classList.add("error");
        status.textContent = W.t("settings.leaveTypeBad");
      }
    });
    $("start-windows").addEventListener("click", () =>
      save({ startWithWindows: $("start-windows").getAttribute("aria-checked") !== "true" }),
    );
    $("language").addEventListener("change", () => save({ language: $("language").value }));
    $("look").addEventListener("change", () => save({ look: $("look").value }));
    $("motion").addEventListener("change", () => save({ motion: $("motion").value }));
    $("results-mode").addEventListener("change", () => save({ resultsMode: $("results-mode").value }));
    $("helper-name").addEventListener("change", () => save({ helperName: $("helper-name").value.trim() }));
    $("weekly-check").addEventListener("click", () =>
      save({ weeklyCheck: $("weekly-check").getAttribute("aria-checked") !== "true" }),
    );
    $("notify-find").addEventListener("click", () =>
      save({ notifyFind: $("notify-find").getAttribute("aria-checked") !== "true" }),
    );
    $("dev-files").addEventListener("click", () =>
      save({ scanDevFiles: $("dev-files").getAttribute("aria-checked") !== "true" }),
    );
    $("show-ignored").addEventListener("click", async () => {
      show(await call("clear_scan_ignored"));
      saved(W.t("settings.ignoredCleared"));
    });
    $("accuracy-export").addEventListener("click", async () => {
      const status = $("accuracy-status");
      status.classList.remove("error");
      const text = JSON.stringify(accuracyExportRows(lastAccuracy), null, 2);
      const result = await call("save_accuracy_export", { text });
      status.textContent = result?.saved ? W.t("settings.accuracyExported") : "";
    });
    $("accuracy-clear").addEventListener("click", async () => {
      show(await call("clear_accuracy_answers"));
      saved(W.t("settings.accuracyCleared"));
    });
    $("about-report").addEventListener("click", async () => {
      const href = globalThis.ClotrNote?.reportMailto({ appVersion, osVersion, t: W.t });
      if (href) await call("open_mailto", { url: href }).catch(() => {});
    });
    $("move").addEventListener("submit", async (event) => {
      event.preventDefault();
      const file = $("move-file").files[0];
      const status = $("move-status");
      status.classList.remove("error");
      if (!file) return;
      try {
        if (file.size > globalThis.Clotr.Backup.MAX_FILE_BYTES) throw new Error("not-a-backup");
        const settings = await globalThis.ClotrMoveFile.open(await file.text(), $("move-password").value);
        const view = await call("import_settings", { settings });
        show(view);
        status.textContent = broughtMessage(view.brought);
        $("move").reset();
      } catch (err) {
        status.classList.add("error");
        status.textContent = W.t(err?.message === "wrong-password" ? "settings.moveWrong" : "settings.moveNot");
      }
    });
    if (ONE_CLOTR_ENABLED) drawOneClotr();
  }

  globalThis.ClotrSettings = { draw, wire, accuracyExportRows, broughtMessage, refreshOneClotr: drawOneClotr };
})();
