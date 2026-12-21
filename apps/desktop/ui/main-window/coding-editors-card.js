// The Coding editors card on the Protection screen. It lists the coding editors on this PC and what Clotr
// Guard has set up in each, from one editors_status call. Each found editor has a switch that sets Guard and
// the Clotr MCP server up in it or takes them out, and a link that shows what the switch would change first.
// The page only ever sends an editor's id and on or off. The card exists only in a build with the
// coding-editors feature.
//
// Every node is made with createElement and textContent.
(() => {
  "use strict";
  const W = globalThis.ClotrWords;
  const ENABLED = globalThis.ClotrDesktopFeatures?.codingEditors === true;
  const INSTALL_COMMAND = "npm install -g clotr-guard";
  const $ = (id) => document.getElementById(id);

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    node.append(...children);
    return node;
  }

  // ---------- Words ----------

  const TOP_LINES = {
    "no-node": "ce.noNode",
    "node-timed-out": "ce.nodeTimedOut",
    "node-too-old": "ce.nodeTooOld",
    "no-guard": "ce.noGuard",
    "guard-too-old": "ce.guardTooOld",
    "guard-failed": "ce.guardFailed",
  };

  // Guard's error codes that have their own line. Any other code gets the general one.
  const ERROR_LINES = {
    "settings-jsonc": "ce.errJsonc",
    "settings-empty": "ce.errEmpty",
    "settings-not-json": "ce.errNotJson",
    "settings-not-object": "ce.errNotObject",
    "settings-hooks-shape": "ce.errHooksShape",
  };

  // The line at the top of the card when Clotr can't ask Guard. Empty when it can.
  function topLine(guard) {
    const key = TOP_LINES[guard.readiness];
    return key ? W.t(key, guard.version || "") : "";
  }

  // The install lines come with a Copy button for the command.
  function topLineCopies(guard) {
    return guard.readiness === "no-guard" || guard.readiness === "guard-too-old";
  }

  // The small line under an editor's name.
  function stateLine(row) {
    if (row.guardGone) return W.t("ce.guardGone");
    if (row.settingsElsewhere) return W.t("ce.settingsElsewhere");
    if (row.customOptions) return W.t("ce.ownOptions");
    if (row.kind === "link") {
      if (row.found.clotr) return "";
      return W.t(row.found.installed ? "ce.installedWithoutPlugin" : "ce.notOnPc");
    }
    if (row.error === "guard-failed") return W.t("ce.rowGuardFailed");
    if (row.error || row.state === "error") return W.t(ERROR_LINES[row.error] || "ce.rowError");
    if (row.ownMcpEntry && row.state !== "set-up") return W.t("ce.ownMcp");
    if (row.state === "set-up") return W.t(row.kind === "mcp-only" ? "ce.mcpOnly" : "ce.guardAndMcp");
    if (row.state === "needs-refresh") return W.t("ce.needsRefresh");
    if (row.state === "partly-set-up") return W.t(row.hooksOn ? "ce.partlyHooks" : "ce.partlyMcp");
    return W.t(row.found.installed ? "ce.installed" : "ce.usedBefore");
  }

  function isOn(row) {
    return ["set-up", "needs-refresh", "partly-set-up"].includes(row.state);
  }

  // What a finished switch says on its row.
  function resultLine(answer) {
    const files = answer.files.join(", ");
    if (answer.done && !files) return W.t("ce.doneNoChange");
    if (answer.done) return W.t(answer.on ? "ce.doneOn" : "ce.doneOff", files);
    if (answer.problem === "redirected") return W.t("ce.redirected", files);
    if (answer.problem === "settings-elsewhere") return W.t("ce.settingsElsewhere");
    if (answer.problem === "guard-stricter") return W.t("ce.ownOptions");
    if (answer.problem === "not-ready") return topLine(answer.status.guard) || W.t("ce.setFailed");
    // Guard's own line, as it wrote it for people.
    if (answer.message) return answer.message;
    return W.t("ce.setFailed");
  }

  // The words of a preview, one sentence a line.
  function previewLines(preview) {
    if (preview.guard.readiness !== "ready") return [topLine(preview.guard)];
    if (preview.problem === "guard-failed") return [W.t("ce.previewFailed")];
    if (preview.problem) return [preview.message || W.t(ERROR_LINES[preview.problem] || "ce.rowError")];
    if (preview.files.length === 0) return [W.t("ce.previewNothing")];
    const lines = [W.t(preview.on ? "ce.previewOn" : "ce.previewOff", preview.files.join(", "))];
    if (preview.hooks === 1) lines.push(W.t("ce.previewHook"));
    if (preview.hooks > 1) lines.push(W.t("ce.previewHooks", String(preview.hooks)));
    if (preview.mcp) lines.push(W.t(preview.on ? "ce.previewMcpOn" : "ce.previewMcpOff"));
    if (preview.personsEntry) lines.push(W.t("ce.ownMcp"));
    if (preview.backups.length) lines.push(W.t("ce.previewBackup", preview.backups.join(", ")));
    return lines;
  }

  // ---------- State between draws ----------

  let call = null;
  let ready = false;
  let busy = false;
  // What the last switch on each row did, kept until the next one.
  const results = new Map();
  let lastFocusRefresh = null;
  const FOCUS_REFRESH_MS = 30_000;

  function focusRefreshMayRun(now, last) {
    return last === null || now - last >= FOCUS_REFRESH_MS;
  }

  // ---------- Rows ----------

  function tile(name) {
    const node = el("span", { className: "app-tile", textContent: name.slice(0, 1) });
    node.setAttribute("aria-hidden", "true");
    return node;
  }

  function copyButton(text, label = "ce.copy") {
    const button = el("button", { type: "button", className: "btn text", textContent: W.t(label) });
    button.addEventListener("click", () => copy(button, text));
    return button;
  }

  async function copy(button, text) {
    const copied = await call?.("copy_note", { text }).catch(() => false);
    button.textContent = W.t(copied ? "ce.copied" : "ce.copy");
  }

  function previewArea(row) {
    const area = el("div", { className: "editor-preview", hidden: true });
    area.id = `editor-preview-${row.id}`;
    const link = el("button", { type: "button", className: "btn text", textContent: W.t("ce.preview") });
    link.setAttribute("aria-expanded", "false");
    link.setAttribute("aria-controls", area.id);
    link.disabled = !ready || row.settingsElsewhere;
    link.addEventListener("click", () => togglePreview(row, link, area));
    return { link, area };
  }

  function editorRow(row) {
    const small = el("small", { textContent: stateLine(row) });
    const name = el("span", {}, [el("b", { className: "app-name", textContent: row.name }), small]);
    if (row.kind === "link") {
      const tags = row.found.clotr ? [el("span", { className: "tag good", textContent: W.t("ce.pluginIn") })] : [];
      const controls = [];
      if (!row.found.clotr) {
        const install = el("button", { type: "button", className: "btn text", textContent: W.t("ce.installPlugin") });
        install.addEventListener("click", () => call?.("editors_open_plugin", { id: row.id }).catch(() => {}));
        controls.push(install);
      }
      return el("li", { className: "editor-row" }, [tile(row.name), name, ...tags, ...controls]);
    }
    if (row.settingsElsewhere) return el("li", { className: "editor-row" }, [tile(row.name), name]);
    const { link, area } = previewArea(row);
    const more = el("span", { className: "editor-more" }, [link]);
    if (row.state === "needs-refresh" && !row.customOptions) {
      const again = el("button", { type: "button", className: "btn text", textContent: W.t("ce.setUpAgain") });
      again.disabled = !ready;
      again.addEventListener("click", () => setEditor(row, true));
      more.append(again);
    }
    if (row.customOptions) {
      const levels = ["low", "medium", "high"];
      const minimum = levels.includes(row.minimum) ? row.minimum : "medium";
      const command = `clotr-guard setup ${row.id} --mcp --min-severity ${minimum}${row.includePersonalDetails ? " --personal-details" : ""}`;
      more.append(copyButton(command, "ce.copyCommand"));
    }
    name.append(more);
    if (results.has(row.id)) {
      const result = el("small", { className: "editor-result", textContent: results.get(row.id) });
      result.setAttribute("role", "status");
      name.append(result);
    }
    name.append(area);
    const box = el("button", {
      type: "button",
      className: "switch",
      disabled: !ready,
    });
    box.setAttribute("role", "switch");
    box.setAttribute("aria-checked", String(isOn(row)));
    box.setAttribute("aria-label", W.t("ce.switchLabel", row.name));
    box.addEventListener("click", () => setEditor(row, !isOn(row)));
    return el("li", { className: "editor-row" }, [tile(row.name), name, box]);
  }

  function drawTopLine(guard, editors) {
    const line = topLine(guard);
    const parts = [line];
    if (line && topLineCopies(guard)) parts.push(" ", copyButton(INSTALL_COMMAND));
    // A remembered editor adds its line after the install line, so the install line and Copy stay.
    const gone = editors.some((row) => row.guardGone) ? W.t("ce.guardGoneTop") : "";
    if (gone) parts.push(line ? " " : "", gone);
    $("editors-line").replaceChildren(...parts.filter((part) => part !== ""));
    $("editors-line").hidden = !line && !gone;
  }

  function draw(status) {
    if (status.findTimedOut) {
      ready = false;
      results.clear();
      $("editors").replaceChildren();
      $("editors-none").hidden = true;
      $("editors-missing").hidden = true;
      $("editors-mcp-note").hidden = true;
      const retry = el("button", { type: "button", className: "btn text", textContent: W.t("ce.tryAgain") });
      retry.addEventListener("click", () => refresh(call));
      $("editors-line").replaceChildren(W.t("ce.findTimedOut"), " ", retry);
      $("editors-line").hidden = false;
      $("editors-card").setAttribute("aria-busy", "false");
      return;
    }
    ready = status.guard.readiness === "ready";
    const links = status.editors.filter((row) => row.kind === "link");
    const found = status.editors.filter((row) => row.kind !== "link" && (row.found.installed || row.found.used));
    const visible = [...found, ...links];
    const missing = status.editors.filter((row) => row.kind !== "link" && !row.found.installed && !row.found.used);
    drawTopLine(status.guard, status.editors);
    $("editors").replaceChildren(...visible.map(editorRow));
    $("editors-none").hidden = visible.length > 0;
    $("editors-missing").hidden = missing.length === 0;
    $("editors-missing-list").textContent = missing.map((row) => row.name).join(", ");
    $("editors-mcp-note").hidden = !found.some((row) => row.kind === "mcp-only");
    $("editors-card").setAttribute("aria-busy", "false");
  }

  // ---------- Asking Rust ----------

  let asking = null;

  // While one Guard run goes, the rows stay greyed and nothing else starts.
  function startBusy() {
    busy = true;
    $("editors-card").setAttribute("aria-busy", "true");
    for (const control of document.querySelectorAll?.("#editors button") || []) control.disabled = true;
  }

  function endBusy() {
    busy = false;
    $("editors-card").setAttribute("aria-busy", "false");
  }

  // Runs every time the Protection screen opens. One call at a time: a second open waits for the first.
  function refresh(caller, options = {}) {
    call = caller;
    if (options.focus) {
      const now = Date.now();
      if (!focusRefreshMayRun(now, lastFocusRefresh)) return Promise.resolve();
      lastFocusRefresh = now;
    }
    if (!ENABLED || asking) return asking;
    if (busy) return Promise.resolve();
    $("editors-card").setAttribute("aria-busy", "true");
    asking = caller("editors_status")
      .then(draw)
      .catch(() => {
        $("editors-line").replaceChildren(W.t("ce.guardFailed"));
        $("editors-line").hidden = false;
      })
      .finally(() => {
        asking = null;
        $("editors-card").setAttribute("aria-busy", "false");
      });
    return asking;
  }

  // The switch, and Set up again. Rust answers with every row as it is on disk afterwards.
  async function setEditor(row, on) {
    if (!ENABLED || !call || busy || !ready) return;
    startBusy();
    const answer = await call("editors_set", { id: row.id, on }).catch(() => null);
    endBusy();
    if (answer) {
      results.set(row.id, resultLine(answer));
      draw(answer.status);
      return;
    }
    results.set(row.id, W.t("ce.setFailed"));
    await refresh(call);
  }

  // "What this changes": Guard's dry run, in words, with its exact lines under them.
  async function togglePreview(row, link, area) {
    const open = link.getAttribute("aria-expanded") === "true";
    link.setAttribute("aria-expanded", String(!open));
    area.hidden = open;
    if (open || !call || busy) return;
    area.replaceChildren(el("p", { textContent: W.t("ce.previewAsking") }));
    let preview;
    try {
      preview = await call("editors_preview", { id: row.id, on: !isOn(row) });
    } catch {
      area.replaceChildren(el("p", { textContent: W.t("ce.previewFailed") }));
      return;
    }
    const words = previewLines(preview).map((line) => el("p", { textContent: line }));
    if (preview.lines) {
      const exact = el("details", {}, [
        el("summary", { textContent: W.t("ce.guardLines") }),
        el("pre", { textContent: preview.lines }),
      ]);
      words.push(exact);
    }
    area.replaceChildren(...words);
  }

  // A command, not words, so it isn't in the word lists. The page shows and copies the same text.
  const projectCommand = "clotr-guard setup <tool> --project";
  $("editors-project-command").textContent = projectCommand;
  $("editors-project-copy").addEventListener("click", () => copy($("editors-project-copy"), projectCommand));

  globalThis.ClotrCodingEditors = {
    refresh,
    draw,
    stateLine,
    topLine,
    resultLine,
    previewLines,
    setEditor,
    focusRefreshMayRun,
  };
})();
