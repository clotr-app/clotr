// Watches AI chat inputs and scans their text locally against Clotr.PATTERNS. Each pattern's response, set in
// engine/rules/rule-table.js, decides what happens next. A block holds the message in a dialog until the person
// answers it, a warn shows a corner notice without holding anything, a log just counts it, and an off skips it.
// Nothing leaves the browser, and the detected values themselves never get stored, only settings and event
// metadata in chrome.storage.local. on-websites/warning-ui.js draws what the person sees; this file decides when to
// show it and what each choice does.
(() => {
  "use strict";

  const LOG = "[Clotr]";

  // This can run twice if the user adds a site and Chrome injects into an already-open tab.
  if (globalThis.__clotrActive) return;
  globalThis.__clotrActive = true;

  const {
    redact,
    generalize,
    wordStarts,
    isSavedWord,
    fingerprint,
    fingerprintStrong,
    setVault,
    vaultKinds,
    isPicture,
    readPicture,
    removePhotoPlace,
    namedDocument,
    readBandageLabels,
    bandageKindOf,
    msg,
  } = globalThis.Clotr;
  // Looked up fresh at each call, like readAttachmentDetailed below, so a test can stand in a result that was
  // cut short.
  const detect = (text) => globalThis.Clotr.detect(text);
  const {
    realTarget,
    findEditor,
    getText,
    replaceText,
    replaceMatchesInPlace,
    isChatComposer,
    composerInfo,
    sourceInputText,
    editSourceText,
  } = globalThis.Clotr.editor;
  const IS_TOP = window === window.top;
  // Which held-back features this build ships (`clotr_features` in manifest.json).
  const FEATURES = chrome.runtime.getManifest().clotr_features || {};

  // ---------- Which site this is ----------

  // Whether this page is one of the AI sites Clotr ships with, from the manifest's own static match list, not
  // a dynamic one registered for a site you added yourself or "Everywhere I type".
  // sites-and-policy/protected-sites.js already has this exact check (matchPatternToRegExp/urlMatchesAny),
  // but that file isn't shipped as a content script (its own comment says why), so this is a small,
  // self-contained copy. Used only to let the shape fallback below run here without Everywhere I type, never
  // for a permission or a message leaving this page.
  function isBuiltInSite() {
    const matches = chrome.runtime.getManifest().content_scripts?.[0]?.matches || [];
    return matches.some((pattern) => {
      const parts = /^(https?|\*):\/\/([^/]+)(\/.*)$/.exec(pattern);
      if (!parts) return false;
      const [, scheme, host, pathPart] = parts;
      const schemeSource = scheme === "*" ? "https?" : scheme;
      const pathSource = escapeForPattern(pathPart).replace(/\*/g, ".*");
      const pageMatch = new RegExp(`^${schemeSource}://${hostPatternSource(host)}${pathSource}$`);
      return pageMatch.test(location.href);
    });
  }

  // "*" is any host, "*.example.com" is the host or any of its subdomains, anything else is that host alone.
  function hostPatternSource(host) {
    if (host === "*") return "[^/]+";
    if (host.startsWith("*.")) return `([^/]+\\.)?${escapeForPattern(host.slice(2))}`;
    return escapeForPattern(host);
  }

  // Leaves "*" alone, since the caller turns it into a wildcard.
  function escapeForPattern(text) {
    return text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }

  const builtInSite = isBuiltInSite();

  // Page frames do not load sites-and-policy/protected-sites.js, so keep its fixed opt-in hosts available
  // at startup here.
  const LISTED_SITE_HOSTS = new Set([
    "mail.google.com",
    "outlook.live.com",
    "outlook.office.com",
    "mail.yahoo.com",
    "discord.com",
    "app.slack.com",
    "web.whatsapp.com",
    "www.messenger.com",
    "teams.microsoft.com",
    "teams.live.com",
    "www.google.com",
    "www.bing.com",
    "duckduckgo.com",
    "search.brave.com",
    "www.startpage.com",
    "www.ecosia.org",
    "search.yahoo.com",
    "widget.intercom.io",
    "widget.drift.com",
    "wchat.freshchat.com",
    "client.crisp.chat",
    "secure.livechatinc.com",
    "embed.tawk.to",
    "widget-v4.tidiochat.com",
  ]);
  const knownSite = builtInSite || LISTED_SITE_HOSTS.has(location.hostname);

  console.info(LOG, "active on", location.hostname, IS_TOP ? "(top frame)" : "(iframe)");

  // ---------- Fail open ----------

  // After an update, this page's copy of Clotr keeps running but is cut off from the extension: every call
  // into chrome.* now throws "Extension context invalidated". These helpers catch that so it never throws
  // into the chat or into Clotr's own UI.
  function message(payload) {
    try {
      return chrome.runtime.sendMessage(payload);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function orphaned() {
    try {
      return !chrome.runtime?.id;
    } catch {
      return true;
    }
  }

  // An orphaned copy keeps protecting with whatever settings it last loaded, but only warns. It never holds
  // a message or records anything, since reloading the page is what brings in the new version.
  let orphanLogged = false;
  function noteOrphaned() {
    if (!orphanLogged) {
      console.info(LOG, "Clotr was updated; this page keeps warning with the old copy until it's reloaded");
    }
    orphanLogged = true;
  }

  // After an update the background starts the new version in open tabs without a reload. The new copy runs
  // in a fresh script world, so it announces itself with a page event, and an orphaned older copy hears
  // that and steps aside. A page faking the event can't switch off a working copy, because only an
  // orphaned one is listening for it.
  let retired = false;
  document.addEventListener("clotr:hello", () => {
    if (!retired && orphaned()) retire();
  });
  document.dispatchEvent(new CustomEvent("clotr:hello"));

  function retire() {
    retired = true;
    clearTimeout(scanTimer);
    stopWatchingLabels();
    try {
      tabPort?.disconnect();
    } catch {
      /* already gone */
    }
    ui.retire();
    console.info(LOG, "the updated Clotr took over this page");
  }

  // Lets the toolbar show the protected icon + today's count for this tab.
  function reportTabState() {
    if (!IS_TOP) return;
    message({ type: "clotr:tabState", paused: isPaused() }).catch((err) =>
      console.warn(LOG, "could not update toolbar", err),
    );
  }

  // ---------- Self-check: does Clotr see the chat box here, and did its last edit work? ----------

  // Reported to the background (per tab, any frame), which the popup and toolbar read.
  const health = { editor: false, editFailed: false, uiRemoved: false };
  let currentScanText = "";
  let currentScanWasPaste = false;

  // ---------- The warning UI (on-websites/warning-ui.js) ----------

  // It draws what the person sees. The callbacks below are what each of their choices does. It's created
  // here, after the hello above, so an older copy's warnings stepping aside don't get mistaken for the
  // page removing Clotr's own UI.
  const ui = globalThis.Clotr.ui.create({
    safely,
    orphaned,
    retired: () => retired,
    editor: () => activeEditor,
    messageText: () => currentScanText,
    largeInput: () => currentScanWasPaste,
    largeText: () => largeText,
    everyday: () => everyday,
    search: () => search,
    tourniquet: () => tourniquet,
    isFirm: (id) => holds(id),
    bandageUnasked: () => bandage === undefined,
    canRemember: () => Boolean(saltValue),
    isVaultType: (id) => isVaultType(id),
    isTeamKind: (id) => isTeamKind(id),
    isGuided: (id) => Boolean(guided[id]),
    markGuided,
    responseOf: (id) => responseOf(id),
    setResponse,
    setToLog,
    addToVault,
    answerBandage,
    removedByPage,
    // A warning's "Get a second opinion": the background opens Clotr's Is this a scam? page. Fails quietly.
    // Held back in this build: no function here means no door (on-websites/warning-ui.js checks).
    openCheck: FEATURES.scamcheck ? () => message({ type: "clotr:openCheck" }).catch(() => {}) : undefined,
    // Clean link's explainer page: same new-tab-beside-the-chat pattern, ships unconditionally.
    openTracking: () => message({ type: "clotr:openTracking" }).catch(() => {}),
    // A hotspot keeps the chat it was made for: its detail comes from that chat only.
    currentChat: () => bandageChat(),
    realValue: (label, chat) => chat?.byLabel.get(label),
    realText: bandageRealText,
  });

  // One of Clotr's own boxes vanished without Clotr removing it, so the page itself removed it: maybe
  // deliberately, maybe because a framework like React rebuilt around it. Messages stop being held there so
  // nobody gets stuck, and the log says what happened.
  function removedByPage(node) {
    if (!health.uiRemoved && !retired) {
      console.info(LOG, "this page removed Clotr's warning; messages won't be held here");
      reportHealth({ uiRemoved: true });
    }
    // The dialog had the keyboard: give it back to the chat box so the user can carry on.
    if (node.nodeName === "CLOTR-GUARD" && activeEditor?.isConnected) activeEditor.focus();
  }

  function reportHealth(change) {
    Object.assign(health, change);
    message({ type: "clotr:health", ...change }).catch(() => {}); // orphaned copy: nothing to report
  }

  function noteEditor() {
    if (!health.editor) reportHealth({ editor: true });
  }

  // ---------- Finding the chat box ----------

  // On a page with no dedicated setup of its own, a box findEditor accepts still has to look like a chat
  // composer (isChatComposer), not just any textarea or contenteditable region. That's what keeps a shipping
  // form's address box or a sign-up form's fields from ever warning. Every spot that used to call
  // findEditor directly calls this instead. On every other kind of page it's exactly the same as findEditor.
  function qualifyingEditor(node) {
    const editor = findEditor(node);
    if (!editor || !everywhere) return editor;
    return isChatComposer(composerInfo(editor)) ? editor : null;
  }

  // Looks for the chat box right after load without waiting for the user to type, including inside open
  // shadow roots where sites like Gemini keep theirs. It keeps trying for a while, since focus and typing
  // events catch anything that shows up later. Returns the chat box, or null.
  function findChatBox(root = document, depth = 0) {
    for (const node of root.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""]')) {
      if (node.getClientRects().length && qualifyingEditor(node)) return qualifyingEditor(node);
    }
    // A built-in site's own box is always a textarea or one of those two contenteditable values above,
    // which is enough everywhere a built-in site has looked so far. A redesign can still move to a
    // contenteditable value the selector above doesn't list (Chrome's "plaintext-only", say). findEditor
    // already reads any of them through the DOM's own isContentEditable, so the shape rule (isChatComposer)
    // tells a real chat box apart from an unrelated editable region there, the same way it already does on
    // "Everywhere I type". This only ever runs on a built-in site, never one you added yourself or the open
    // web, which stay exactly as they are behind their own click or the broad switch.
    if (builtInSite) {
      for (const node of root.querySelectorAll("[contenteditable]")) {
        if (!node.getClientRects().length) continue;
        const editor = findEditor(node);
        if (editor && isChatComposer(composerInfo(editor))) return editor;
      }
    }
    if (depth > 2) return null;
    for (const node of root.querySelectorAll("*")) {
      const inside = node.shadowRoot && findChatBox(node.shadowRoot, depth + 1);
      if (inside) return inside;
    }
    return null;
  }

  // The popup's "Test Clotr here" button calls this to outline the chat box for a moment. Nothing gets
  // typed, sent, or recorded, and the outline removes itself and never blocks clicks.
  function showChatBox() {
    const box = activeEditor?.isConnected ? activeEditor : findChatBox();
    if (!box) return { found: false };
    ui.outline(box);
    noteEditor();
    return { found: true };
  }

  let chatBoxChecks = 0;
  let chatBoxWaits = 0;
  function lookForChatBox() {
    // On a page covered only by "Everywhere I type", nothing scans the page on its own. No list names this
    // page in advance, so repeatedly walking its whole DOM would mean doing that on every https site, chat
    // box or not. There, the self-check waits for the person's own focus or typing instead, same as the
    // warning itself.
    if (health.editor || retired || everywhere) return;
    // Until the settings say whether this page is one of those, don't walk it. Wait for them, up to 10 s,
    // before the usual tries start.
    if (!settingsLoaded && !prepFailed && ++chatBoxWaits < 20) {
      setTimeout(lookForChatBox, 500);
      return;
    }
    try {
      if (document.documentElement && findChatBox()) {
        noteEditor();
        return;
      }
    } catch {
      /* never let the self-check break the page */
    }
    if (++chatBoxChecks < 15) setTimeout(lookForChatBox, 2000);
  }
  setTimeout(lookForChatBox, 500);
  window.addEventListener(
    "focusin",
    safely((event) => {
      const editor = qualifyingEditor(realTarget(event));
      if (!editor) return;
      if (!health.editor) noteEditor();
    }),
    true,
  );

  // ---------- Send buttons and real people ----------

  // Matches the send buttons on ChatGPT, Claude, Gemini, and NotebookLM, plus a generic fallback for
  // ordinary form submit buttons.
  const SEND_BUTTON_SELECTOR = [
    'button[data-testid="send-button"]',
    'button[aria-label*="send" i]',
    'button[aria-label*="submit" i]',
    'form button[type="submit"]',
  ].join(",");

  const SCAN_DELAY_MS = 400; // wait for typing to pause so half-typed keys don't trigger

  // Checks whether a real person triggered this, not a script. Without it, a page could type guesses
  // into its own chat box, fire a fake keystroke or Enter, and watch whether Clotr's warning appears,
  // which would tell it what's in your vault. `isTrusted` is the one thing a page can't fake on an event
  // it dispatches itself, so that's the whole check here. A `submit` event needs its own, separate check
  // further down: the browser marks one trusted even when a page script starts it with
  // form.requestSubmit(), with no person acting at all.
  const byUser = (event) => event.isTrusted;

  // ---------- Per-pattern responses ----------

  // Set in the popup, or "stop warning me about this kind", which sets it to log.

  let responses = {}; // overrides only: { [patternId]: "block" | "warn" | "log" }

  // Per-site mode (popup → per-site view): "block" = stricter here, "log" = quieter here.
  let siteMode = null; // this site's mode, or null
  // What each found value does is decided in decide.js, the same on every host, from what this page knows.
  function known() {
    return {
      salt: saltValue,
      vault: vaultEntries,
      responses,
      siteMode,
      cache: vaultCache,
      budget: scanBudget,
    };
  }
  const responseOf = (patternId) => globalThis.Clotr.responseOf(patternId, { responses, siteMode });

  function setToLog(patternIds) {
    const asked = setResponse(patternIds, "log");
    const said = asked ? "Clotr's own page asks before it stops warning for" : "won't warn again for";
    console.info(LOG, said, patternIds);
  }

  // A stricter choice applies here right away. One that warns less, on every site, waits for the person to
  // say yes on Clotr's own page (background.js opens it), so it isn't applied here. This tab gets it with the
  // rest of the settings once they do. Returns true when a choice went there to be confirmed.
  function setResponse(patternIds, value) {
    const { stricter, responseFor } = globalThis.Clotr;
    const looser = patternIds.filter((id) => stricter(value, responseFor(id, responses)) !== value);
    responses = { ...responses };
    for (const id of patternIds) {
      if (!looser.includes(id)) responses[id] = value;
    }
    try {
      message({ type: "clotr:setResponses", ids: patternIds, value }).catch((err) =>
        console.warn(LOG, "could not save preference", err),
      );
    } catch (err) {
      console.warn(LOG, "could not save preference", err);
    }
    return looser.length > 0;
  }

  // ---------- Pause per site (toggled from the popup) ----------

  let paused = {};

  function isPaused() {
    return Boolean(paused[location.hostname]);
  }

  // ---------- Your vault (fingerprints only; see setVault in engine/vault/saved-words.js) ----------

  // Value entries (phone, email, address, …) mark something the regular patterns find as yours.
  // "protect" = always at least warn, even if that type is set to Log only.
  // "allow" = OK to share: never warns, still recorded (as "Just counted") like everything else.
  // Words and ID formats are matched in engine/vault/saved-words.js.

  let vaultEntries = [];
  const userInputTexts = new WeakMap(); // text the person supplied to each editor, bounded and kept only on this page
  const pendingUserEdits = new WeakMap(); // beforeinput details for editors that apply edits without firing input
  const enteredDetailsByEditor = new WeakMap(); // values supplied during this draft, for the offer after hand deletion
  const OWN_WORD_TYPES = new Set(["my_name", "family_name", "employer", "watch_list"]);
  // A team's own kinds from its policy: [{ id, name, cover }], their words among the vault's entries as
  // fingerprints. Never stored here; they come with the settings each time.
  let teamKinds = [];
  const vaultCache = new Map(); // "type\0match" → "protect" | "allow" | null, hashed once per page
  // Each scan gets this long to look values up in the vault (decide.js vaultMode). A value it didn't get to
  // keeps its kind's usual response, never quieter, and vaultLater works it out a few at a time, then scans
  // again.
  const VAULT_SCAN_MS = 50;
  let scanBudget = null; // { until, missed } while a scan runs
  const vaultQueue = new Map(); // "type\0match" → [type, match], waiting to be worked out
  let vaultRunning = false;
  let vaultRescanned = null; // the draft vaultLater last scanned again, so it never loops on one text
  let vaultLatestScan = null; // detected matches to reuse after catch-up when the draft stayed the same

  function vaultLater(missed, draft, raw, scannedDraft) {
    if (draft === vaultRescanned) {
      // Even the scan after catching up ran out of time (more values than the cache holds): they keep their
      // usual response.
      console.info(LOG, "too many details to check against your vault; they keep their usual warning");
      return;
    }
    vaultLatestScan = { draft, raw, scannedDraft };
    for (const [id, match] of missed) vaultQueue.set(`${id}\0${match}`, [id, match]);
    if (!vaultRunning) vaultCatchUp().catch((err) => console.warn(LOG, "could not finish the vault check", err));
  }

  async function vaultCatchUp() {
    vaultRunning = true;
    const allowed = [];
    let needsOwnIdScan = false;
    let needsResponseScan = false;
    try {
      console.info(LOG, "checking", vaultQueue.size, "details against your vault in the background");
      while (vaultQueue.size) {
        const [key, [id, match]] = vaultQueue.entries().next().value;
        vaultQueue.delete(key);
        // A saved detail can take longer on a busy computer, so let the page handle input between values.
        await pageTurn();
        if (retired) return;
        // No budget here: worked out in full, then cached.
        const mode = globalThis.Clotr.vaultMode(id, match, known());
        if (mode === "allow") allowed.push([id, match]);
        if (id === "my_id") needsOwnIdScan = true;
        if (mode === "protect" && responseOf(id) === "log") needsResponseScan = true;
      }
    } finally {
      vaultRunning = false;
      if (retired) vaultLatestScan = null;
    }
    const latest = vaultLatestScan;
    vaultLatestScan = null;
    const editor = activeEditor;
    if (!editor?.isConnected || isPaused() || ui.isDialogOpen() || composing || bandaging) return;
    const draft = getText(editor);
    if (!draft.trim()) return;
    vaultRescanned = draft;
    if (latest?.draft !== draft || latest.scannedDraft !== draft || !latest.raw) {
      scan(editor);
    } else if (needsOwnIdScan || needsResponseScan) {
      scan(editor, latest.raw);
    } else if (allowed.length) {
      applyAllowedVaultValues(allowed, Boolean(latest.raw.truncated));
    }
  }

  function applyVault() {
    vaultCache.clear();
    setVault({ salt: saltValue, entries: vaultEntries, kinds: teamKinds });
  }
  const isTeamKind = (id) => vaultKinds().some((kind) => kind.id === id);

  // Your vault's word on one value: "protect", "allow" or null, hashed once per page (cleared with the
  // vault).
  const vaultMode = (patternId, match) => globalThis.Clotr.vaultMode(patternId, match, known());
  // With a fingerprint of your own ID in the vault, IDs that only share its format are
  // named apart ("Account/ID Number") and ranked lower than yours ("Your Account/ID Number").
  const splitOwnIds = (results) => globalThis.Clotr.splitOwnIds(results, known());

  // The response for one detected value: the type's response, adjusted by the vault.
  const respFor = (result, match) => globalThis.Clotr.respFor(result, match, known());

  // ---------- Settings ----------

  // Kinds of data the user has already gotten a first-time tip about.
  let guided = {};
  function markGuided(id) {
    guided = { ...guided, [id]: Date.now() };
    message({ type: "clotr:guided", id }).catch(() => {});
  }
  // Bigger text and buttons in Clotr's boxes, turned on from settings → "Larger warnings".
  let largeText = false;
  let replyCheck = true; // Settings → "Check the AI's replies for my details"
  let commandCheck = true; // Settings → "Check commands I copy on AI chats"
  let bandage; // Bandage on this site: true on, false the user said no, undefined not asked yet
  let everyday = false; // an email, chat or support-chat app you switched on: your words go to people, not to an AI
  let search = false; // a search engine you switched on: what you type becomes a search, not a message
  // A page with no dedicated setup of its own, covered only by "Everywhere I type": here Clotr has to tell a
  // chat box from an ordinary form field itself (isChatComposer), instead of trusting any box it finds.
  let everywhere = !knownSite;
  let pictureNoted = false; // the "can't read pictures" note was already shown on this site
  // Tourniquet mode: "child", "adult", or "after_scam" for the 30 days after a scam, while it's on. Whatever
  // kinds it or an organization's policy holds, and whether settings are locked, the warning never offers a
  // way to loosen those, so there's no route around the PIN.
  let tourniquet = null;
  let firm = new Set();
  let locked = false;
  const holds = (id) => locked || firm.has(id);

  // A reload's content script starts out knowing nothing, and normally has to wait for loadSettings() to
  // come back before it knows whether Bandage is on here. In Firefox, though, the background can be an
  // asleep event page, and waking it can take several seconds, during which an old label already on the
  // page would show no hotspot at all. So a port opens instead of just a message, because holding a port
  // open also keeps the background from going back to sleep in the first place, so most reloads never hit
  // that wake delay to begin with. The port doesn't touch chrome.storage directly. The background answers
  // with just the Bandage flag, from its own fast, separate lookup, the moment the port connects.
  // loadSettings() below still runs right after and is the real answer, confirming this guess or switching
  // the watch off if Bandage was turned off for this site since.
  let tabPort;
  try {
    tabPort = chrome.runtime.connect({ name: "clotr:tab" });
    tabPort.onMessage.addListener((portMessage) => {
      if (portMessage?.type !== "clotr:bandage") return;
      if (portMessage.on === true && bandage === undefined && !retired) {
        bandage = true;
        safely(watchLabels)();
      }
    });
    tabPort.onDisconnect.addListener(() => {
      tabPort = null;
    });
  } catch {
    /* fail open: no port, loadSettings() below is still the answer */
  }

  // Settings come from the background, just the slice this frame needs, including this site's own pause
  // state and mode. They're fetched at start, whenever the background says something changed, and whenever
  // the tab is shown again.
  let settingsLoaded = false;
  let prepFailed = false; // asking the background for settings or the salt failed before they came: nothing waits
  // Two changes close together mean two requests in flight, and their answers can arrive in either order.
  // Each request is numbered, and an answer older than one already applied is dropped, so a stale answer
  // arriving last can't undo a newer setting (Bandage switched back off right after it was turned on, for
  // one).
  let settingsAsked = 0;
  let settingsApplied = 0;
  function loadSettings() {
    const asked = ++settingsAsked;
    return message({ type: "clotr:getSettings" })
      .then((answer) => applySettings(answer, asked))
      .catch((err) => {
        if (!settingsLoaded) prepFailed = true;
        console.warn(LOG, "could not load preferences", err);
      });
  }
  // Takes one answer from the background, unless a newer one was already applied.
  function applySettings(answer, asked) {
    if (!answer || answer.error) throw new Error(answer?.error || "no settings");
    if (asked < settingsApplied) return;
    settingsApplied = asked;
    const wasPaused = isPaused();
    readPageSettings(answer);
    readDetectionSettings(answer);
    if (!settingsLoaded) {
      firstSettingsApplied();
      return;
    }
    if (wasPaused === isPaused()) return;
    pauseChanged();
  }

  // What this page's warning does and looks like. `r` is the background's answer.
  function readPageSettings(r) {
    guided = r.guided || {};
    largeText = r.largeText === true;
    replyCheck = r.replyCheck !== false;
    commandCheck = r.commandCheck !== false;
    bandage = typeof r.bandage === "boolean" ? r.bandage : undefined;
    safely(watchLabels)(); // turns the label watch on (picking up labels from a reload) or off
    everyday = r.everyday === true;
    search = r.search === true;
    everywhere = everywhere && r.everywhere === true;
    pictureNoted = r.pictureNoted === true;
    teamHold = r.teamHold === true;
    holdFiles = r.holdFiles === true;
    tourniquet = ["child", "adult", "after_scam"].includes(r.tourniquet) ? r.tourniquet : null;
    firm = new Set(Array.isArray(r.firm) ? r.firm : []);
    locked = r.locked === true;
    if (!replyCheck) closeReplyWindow(); // off: don't read a reply already on its way, either
  }

  // What each found detail does here: responses, the vault, the team's kinds, the salt and the pause.
  function readDetectionSettings(answer) {
    responses = answer.responses || {};
    siteMode = answer.siteMode || null;
    vaultEntries = Array.isArray(answer.vault) ? answer.vault : [];
    teamKinds = Array.isArray(answer.kinds) ? answer.kinds : [];
    // The salt comes with the settings, so the words they fingerprinted can be matched at once. Loading a
    // saved file replaces it, so a newer one is taken too, or the vault it came with would never match here.
    const salt = answer.salt;
    if (typeof salt === "string" && /^[0-9a-f]{32}$/.test(salt) && salt !== saltValue) {
      saltValue = salt;
      saltPromise = Promise.resolve(salt);
    }
    applyVault();
    paused = answer.paused ? { [location.hostname]: true } : {};
  }

  function firstSettingsApplied() {
    settingsLoaded = true;
    console.info(LOG, "responses:", JSON.stringify(responses), isPaused() ? "(paused on this site)" : "");
    // What you typed while they were on the way, even if it was already checked with the defaults: a
    // warning they don't call for goes away.
    if (scanAfterReady || activeEditor) setTimeout(safely(scanNowReady), 0);
  }

  function pauseChanged() {
    console.info(LOG, isPaused() ? "paused on this site" : "resumed on this site");
    reportTabState();
    if (!isPaused()) return;
    ui.closeDialog();
    ui.closeNotice();
    pending = [];
    warnings = [];
    fileWarnings = [];
    dropFileHold();
  }

  loadSettings().finally(reportTabState);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !retired) loadSettings();
  });

  // ---------- Event reporting (metadata only) ----------

  // Salted SHA-256 of the normalized value, computed here so the raw value never leaves
  // this script. Lets the popup spot "same secret pasted again" without storing it.
  let saltPromise = null;
  let saltValue = null; // set once loaded, for the synchronous "It's me" check
  function getSalt() {
    saltPromise ??= message({ type: "clotr:getSalt" })
      .then((answer) => {
        if (!answer?.salt) throw new Error(answer?.error || "no salt");
        saltValue = answer.salt;
        applyVault();
        return answer.salt;
      })
      .catch((err) => {
        saltPromise = null; // retry next time
        if (!saltValue) prepFailed = true;
        throw err;
      });
    return saltPromise;
  }

  getSalt().catch((err) => console.warn(LOG, "could not load salt", err));

  // The strong fingerprint is deliberately slow (about 15 ms each), so a warning with hundreds of details
  // would hold the tab for seconds if they were all worked out in one go. This hands the page its turn every
  // few of them. A message-channel task waits its turn behind whatever the page already has queued (a timer,
  // a streamed reply), and unlike a timer it isn't slowed to once a second in a background tab.
  const turns = new MessageChannel();
  const waiting = [];
  turns.port1.onmessage = () => waiting.shift()?.();
  function pageTurn() {
    return new Promise((resolve) => {
      waiting.push(resolve);
      turns.port2.postMessage(0);
    });
  }

  async function strongFingerprints(salt, pairs) {
    const out = [];
    for (const [index, [id, match]] of pairs.entries()) {
      if (index && index % 3 === 0) await pageTurn();
      out.push(fingerprintStrong(salt, id, match));
    }
    return out;
  }

  // Records one event per detected value. The `via` field says how a "redacted" event happened, whether
  // Bandage covered it automatically or the person hid it by hand, so reports can tell the two apart.
  async function report(results, action, via) {
    if (orphaned()) return; // nothing can be recorded after an update
    try {
      const now = Date.now();
      const salt = await getSalt();
      const found = results.flatMap((result) => result.matches.map((match) => [result, match]));
      const fingerprints = await strongFingerprints(
        salt,
        found.map(([result, match]) => [result.id, match]),
      );
      const events = found.map(([result], index) => ({
        t: now,
        site: location.hostname,
        type: result.id,
        name: result.name,
        severity: result.severity,
        action,
        fp: fingerprints[index],
        scheme: 2,
        ...(via ? { via } : {}),
      }));
      if (events.length) await message({ type: "clotr:events", events });
    } catch (err) {
      console.warn(LOG, "could not record event", err);
    }
  }

  // ---------- State ----------

  // Both only last for the message currently being written. Once it's sent or the box is cleared, the next
  // message warns and logs again like normal.
  const allowedValues = new Set(); // values the user kept ("Leave it alone" in the dialog or notice) in this message
  const loggedSilenced = new Set(); // log-only values already recorded for this message
  function newMessage() {
    backToEdit = false;
    allowedValues.clear();
    loggedSilenced.clear();
    bandageFailed.clear();
    truncatedNoted = false;
  }
  let activeEditor = null; // the chat input the user last typed in
  const pastedEditors = new WeakMap(); // text actually pasted or dropped into an editor, used for accurate wording
  let pending = []; // "block" detections the user hasn't answered yet
  let warnings = []; // "warn" detections shown in the notice, not yet answered
  let fileWarnings = []; // detections in attached files, not yet acknowledged
  let truncatedNoted = false; // the standalone "part of it wasn't checked" notice already shown for this message
  const flagged = new Map(); // value → { id, name }: shown to the user and still in the text
  const offered = new Set(); // values already offered for the vault on this page
  // Vault-only types have nothing left to learn, and a team's own kinds are set by its policy, so the person
  // is never offered a way to loosen or remember either one.
  const VAULT_TYPES = new Set(["my_name", "family_name", "employer", "my_id", "watch_list"]);
  const isVaultType = (id) => VAULT_TYPES.has(id) || isTeamKind(id);
  let scanTimer = null;
  let backToEdit = false; // the user went back to the message from the dialog: don't reopen it until they send
  let heldVia = null; // while a send attempt is checked: what it used (the chat box for Enter, a button, a form)

  // ---------- Bandage: cover names while you type ----------

  // On a site where the user turned Bandage on, personal details turn into bracketed labels like [Phone 1]
  // or [Me] as soon as typing pauses, and the same detail keeps the same label for the rest of that chat.
  // Passwords and keys are never covered, so they still get the normal warning. The label-to-detail map
  // lives only in this page's memory, keyed by fingerprint, and nothing gets stored. A reload forgets that
  // map, but the labels already given are still visible in the conversation itself, so Clotr reads them
  // back off the page and numbers new details after them. That's what keeps one label from ever standing
  // for two different details.
  const bandageChats = new Map(); // conversation path → newBandageChat()
  // One chat's labels:
  // byKey: fingerprint → label.
  // byLabel: label → detail, for the labels this page gave.
  // counts: label kind (bl_phone…) → the highest number given here or found on the page.
  // given: ids (readBandageLabels) of the labels this page gave.
  // seen: ids of the labels found on the page.
  // read: the whole page has been read for labels since this chat began (or Bandage came on).
  function newBandageChat() {
    return { byKey: new Map(), byLabel: new Map(), counts: {}, given: new Set(), seen: new Set(), read: false };
  }
  const bandageFailed = new Set(); // details this chat box wouldn't let Clotr cover: they get the normal warning
  let bandagePath = null;
  let bandageCurrent = null; // the chat bandageChat() gave last: another one means the conversation changed
  let bandaging = false; // a swap is under way: a send waits for it
  let bandageHeldSend = false; // a send was held for the swap: say so once it's done
  let bandageRounds = [];
  // While an IME composition is in progress (Japanese, Chinese, Korean...), the text is never swapped, since
  // that would scramble it mid-composition. The scan right after it ends covers whatever was typed.
  // Only a real start counts, and an end matters only during one. A page could otherwise fake an end to get a
  // fresh check of whatever it just put in the box, which would let it test guesses against the vault. The
  // end itself isn't held to isTrusted: Chrome marks one committed through its DevTools input untrusted, so a
  // real input method might hit the same path.
  let composing = false;
  let compositionEditor = null;
  const compositionStartText = new WeakMap();
  addEventListener(
    "compositionstart",
    (event) => {
      if (!event.isTrusted) return;
      composing = true;
      const editor = qualifyingEditor(realTarget(event));
      compositionEditor = editor;
      if (!editor) return;
      activeEditor = editor;
      const text = getText(editor);
      compositionStartText.set(editor, text);
      if (!text) resetUserInput(editor);
    },
    true,
  );
  addEventListener(
    "compositionend",
    safely((event) => {
      if (!composing) return;
      composing = false;
      const editor = compositionEditor;
      compositionEditor = null;
      if (!editor?.isConnected) return;
      const after = getText(editor);
      const before = compositionStartText.get(editor) || "";
      const delta = textChange(before, after);
      const committed = delta.inserted || (event.data && after.includes(event.data) ? event.data : "");
      const source = editSourceText(userInputTexts.get(editor) || "", before, delta.at, delta.removed, committed);
      userInputTexts.set(editor, source);
      compositionStartText.delete(editor);
      clearTimeout(scanTimer);
      scanTimer = setTimeout(
        safely(() => scanWhenReady(editor)),
        SCAN_DELAY_MS,
      );
    }),
    true,
  );

  // A chat's page has no id in its path before the first message goes out, just something like "/", "/new",
  // or "/app". Once the first message sends, the page moves to the conversation's own path, and the labels
  // already given carry over to it so they don't reset. Only a send does that: opening an older chat from
  // the start page without sending is a switch, and that chat's labels already mean other details.
  const isStartPage = (path) => !path.split("/").some((part) => part.length >= 8 && /\d/.test(part));
  let sentFromPath = null; // the path a message last went out from, until the path next changes
  function bandageChat() {
    const path = location.pathname;
    if (path !== bandagePath) {
      const from = bandagePath;
      const sent = Boolean(from) && from === sentFromPath;
      sentFromPath = null;
      const carriesOver = sent && bandageChats.has(from) && !bandageChats.has(path);
      if (carriesOver && isStartPage(from) && !isStartPage(path)) {
        bandageChats.set(path, bandageChats.get(from));
        bandageChats.delete(from);
      }
      bandagePath = path;
    }
    if (!bandageChats.has(path)) bandageChats.set(path, newBandageChat());
    const chat = bandageChats.get(path);
    if (chat !== bandageCurrent) {
      const left = bandageCurrent;
      bandageCurrent = chat;
      if (left) bandageSwitched(chat);
    }
    return chat;
  }

  // Called when the conversation changes without a reload: the site's sidebar, back and forward, or a new
  // chat. The first send that moves a new chat to its own address keeps the same chat, so it doesn't call
  // this. Every hotspot gets cleared right away, since each one was made for the chat just left and could
  // otherwise show that chat's details here. The old chat's messages can also linger on the page for a
  // moment, so the whole page is read again for this chat's own labels. Any reply Clotr was still waiting on
  // belonged to the chat just left, so its labels never get marked here.
  function bandageSwitched(chat) {
    ui.clearSpots();
    chat.read = false;
    labelWatch.nodes.clear();
    labelWatch.unseen.clear();
    if (labelWatch.observer && !labelWatch.timer) {
      labelWatch.timer = setTimeout(safely(bandageReadPage), LABEL_READ_MS);
    }
    replyNodes.clear();
    replyChat = null;
  }

  // Picks the label word for a kind of detail. Anything else personal just becomes "ID". The kind also
  // serves as the numbering key, so a "[Teléfono 1]" label read from an earlier message still makes the
  // next phone "[Phone 2]", no matter the language.
  function bandageWord(id) {
    switch (id) {
      case "my_name":
        return ["bl_me", msg("bl_me", "Me")];
      case "employer":
        return ["bl_company", msg("bl_company", "My company")];
      case "family_name":
        return ["bl_family", msg("bl_family", "Family")];
      case "street_address":
        return ["bl_address", msg("bl_address", "Address")];
      case "phone_number":
        return ["bl_phone", msg("bl_phone", "Phone")];
      case "email":
        return ["bl_email", msg("bl_email", "Email")];
      case "date_of_birth":
        return ["bl_birth", msg("bl_birth", "Birth date")];
      case "credit_card":
        return ["bl_card", msg("bl_card", "Card")];
      case "bank_account":
        return ["bl_account", msg("bl_account", "Account")];
      case "public_ip":
        return ["bl_ip", msg("bl_ip", "IP address")];
      case "watch_list":
        return ["bl_term", msg("bl_term", "Term")];
      default: {
        // A team's own kind has its own word ("[Matter 1]"), numbered as bandage-labels.js reads it back.
        const own = vaultKinds().find((kind) => kind.id === id);
        if (own) return [bandageKindOf(own.cover), own.cover];
        return ["bl_id", msg("bl_id", "ID")];
      }
    }
  }

  // Returns the same id for a label regardless of language or case, using bandage-labels.js's own matcher, or
  // the label text itself if it isn't a recognized label.
  const labelId = (label) => readBandageLabels(label)[0]?.id ?? label;

  function bandageLabel(result, value) {
    const chat = bandageChat();
    const key = saltValue ? fingerprint(saltValue, result.id, value) : `${result.id}\0${value}`;
    if (chat.byKey.has(key)) return chat.byKey.get(key);
    // First, what the page shows now: a label the conversation already holds is never given again.
    bandageReadPage();
    let label = null;
    // A birth date with a written year keeps its decade, so the AI can still reason about age.
    const year = result.id === "date_of_birth" && value.match(/\b(19|20)\d\d\b/);
    if (year) {
      const decade = String(Math.floor(Number(year[0]) / 10) * 10);
      label = `[${msg("bl_bornIn", "born in the $1s", decade)}]`;
    }
    if (!label || chat.byLabel.has(label) || chat.seen.has(labelId(label))) {
      const [kind, word] = bandageWord(result.id);
      const number = (chat.counts[kind] || 0) + 1;
      chat.counts[kind] = number;
      // "Me" and "My company" stand alone. Everything else gets a number.
      const standsAlone = (result.id === "my_name" || result.id === "employer") && number === 1;
      label = standsAlone ? `[${word}]` : `[${word} ${number}]`;
    }
    chat.byKey.set(key, label);
    chat.byLabel.set(label, value);
    chat.given.add(labelId(label));
    return label;
  }

  // ---------- Bandage after a reload: the labels the conversation already holds ----------

  // Nothing gets stored, so after a reload Clotr no longer knows which detail an earlier label stood for,
  // though the page itself still shows those labels in your messages and the AI's replies. While Bandage is
  // on, the whole page is read once per chat, then only what changed since. A mutation observer collects
  // changed nodes, and they're read at most twice a second, plus once more right before handing out a new
  // label. Each kind's numbering picks up after the highest number already found, and a label this page
  // didn't give gets a hotspot whose bubble explains that Clotr never kept its real detail.
  // A label that isn't visible yet gets retried every LABEL_READ_MS for up to UNSEEN_TRIES tries, about 10
  // seconds, because a plain fade-in only changes a CSS style that the observer can't see. On ChatGPT the
  // hotspot usually waits for some other page change, 4 to 5 seconds. Text that stays hidden, like a screen
  // reader's own copy of a message, just runs out of tries and never gets one.
  const labelWatch = { observer: null, nodes: new Set(), timer: 0, unseen: new Set(), tries: 0 };
  const LABEL_READ_MS = 500;
  const UNSEEN_TRIES = 20;
  const MAX_CHANGED = 500; // more changed nodes than this before a read: read the whole page instead
  const NO_TEXT = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);

  function watchLabels() {
    const on = bandageOn() && !retired;
    if (!on || labelWatch.observer) {
      if (!on) stopWatchingLabels();
      return;
    }
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", safely(watchLabels), { once: true });
      return;
    }
    // What changed while it was off is read again.
    for (const chat of bandageChats.values()) chat.read = false;
    labelWatch.observer = new MutationObserver(safely(noteChangedNodes));
    labelWatch.observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    labelWatch.timer = setTimeout(safely(bandageReadPage), 0);
  }

  function noteChangedNodes(records) {
    // The page changed: if its chat did too, the old chat's hotspots go now (bandageSwitched).
    bandageChat();
    for (const record of records) {
      const nodes = record.type === "characterData" ? [record.target] : record.addedNodes;
      for (const node of nodes) {
        const root = changedElement(node);
        if (root) labelWatch.nodes.add(root);
      }
    }
    if (labelWatch.nodes.size > MAX_CHANGED) {
      labelWatch.nodes.clear();
      bandageChat().read = false;
    }
    if (!labelWatch.timer) labelWatch.timer = setTimeout(safely(bandageReadPage), LABEL_READ_MS);
  }

  // A changed text node counts as its parent. Anything that isn't text or an element doesn't count.
  function changedElement(node) {
    if (node.nodeType === 3) return node.parentNode;
    if (node.nodeType === 1) return node;
    return null;
  }

  function stopWatchingLabels() {
    labelWatch.observer?.disconnect();
    labelWatch.observer = null;
    labelWatch.nodes.clear();
    labelWatch.unseen.clear();
    clearTimeout(labelWatch.timer);
    labelWatch.timer = 0;
  }

  // Reads the labels the page gained since the last read (the whole page the first time in a chat).
  function bandageReadPage() {
    clearTimeout(labelWatch.timer);
    labelWatch.timer = 0;
    if (!bandageOn() || retired || !document.body) return;
    const chat = bandageChat();
    const retry = [...labelWatch.unseen];
    labelWatch.unseen.clear();
    const roots = chat.read ? [...labelWatch.nodes, ...retry] : [document.body];
    chat.read = true;
    labelWatch.nodes.clear();
    let spots = 0;
    for (const root of roots) {
      try {
        if (root.isConnected) spots += bandageReadLabels(root, chat);
      } catch (err) {
        console.warn(LOG, "Bandage couldn't read the labels on the page", err);
      }
    }
    if (spots) ui.placeSpots();
    if (!labelWatch.unseen.size) {
      labelWatch.tries = 0;
      return;
    }
    if (++labelWatch.tries <= UNSEEN_TRIES) {
      labelWatch.timer = setTimeout(safely(bandageReadPage), LABEL_READ_MS);
      return;
    }
    labelWatch.unseen.clear();
  }

  // Notes the labels in `root`'s text: each kind's highest number, and which ones this page didn't give. The
  // text is read whole, so a label a site splits across elements still counts. Returns the hotspots added.
  function bandageReadLabels(root, chat) {
    let older = false;
    for (const found of readBandageLabels(root.textContent)) {
      if (found.n) chat.counts[found.kind] = Math.max(chat.counts[found.kind] || 0, found.n);
      chat.seen.add(found.id);
      if (!chat.given.has(found.id)) older = true;
    }
    return older ? bandageSpotOlder(root, chat) : 0;
  }

  // A hotspot over each visible label in `root` that this page didn't give. Its bubble says the detail
  // wasn't kept.
  function bandageSpotOlder(root, chat) {
    let added = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let textNode = walker.nextNode(); textNode; textNode = walker.nextNode()) {
      const parent = textNode.parentElement;
      if (!textNode.nodeValue.includes("[") || !parent || NO_TEXT.has(parent.nodeName)) continue;
      const older = readBandageLabels(textNode.nodeValue).filter(
        (found) => !chat.given.has(found.id) && !ui.hasSpot(textNode, found.index),
      );
      if (!older.length || !validReplyNode(parent)) continue;
      if (unseenText(parent)) {
        // Fading in (as ChatGPT's messages do after a reload): looked at again soon.
        labelWatch.unseen.add(parent);
        continue;
      }
      for (const found of older) {
        if (!ui.addSpot(textNode, found.index, found.label, root, chat, true)) return added; // enough already
        added++;
      }
    }
    return added;
  }

  // Bandage covers personal details and watch words the user hasn't already marked fine to share. It never
  // covers the codes a scammer asks for, since those are marked `bandage: false` in rule-table.js and keep
  // their normal warning.
  const bandageOn = () => bandage === true && !orphaned();
  function coverable(result, match) {
    return (
      result.group !== "credentials" &&
      result.bandage !== false &&
      !bandageFailed.has(match) &&
      !allowedValues.has(match) &&
      respFor(result, match) !== "log"
    );
  }

  // Where the found values in `results`, found in `text`, count as there. A saved word counts only where it
  // stands as a word (cover-values.js wordStarts), never inside a longer one, just as redact() and generalize()
  // swap it. Anything else, a value in a saved format or one also found as something else included, counts
  // wherever it appears. So does a saved word that stands nowhere in `text`, since a found detail is never
  // left out of a cover.
  function wordRule(results, text) {
    const whole = new Map();
    for (const result of results) {
      for (const match of result.matches) {
        whole.set(match, (whole.get(match) ?? true) && isSavedWord(result, match));
      }
    }
    for (const [match, saved] of whole) {
      if (saved && !wordStarts(text, match, true).length) whole.set(match, false);
    }
    const wholeWord = (value) => whole.get(value) ?? false;
    const starts = (inText, value) => wordStarts(inText, value, wholeWord(value));
    return { wholeWord, starts, appears: (inText, value) => starts(inText, value).length > 0 };
  }

  // Swaps the details in `text` (the chat box's text right now) for their labels. If the box won't take the
  // edit, those details fall back to the normal warning.
  async function bandageCover(editor, text, results) {
    const plan = bandagePrepare(editor, text, results);
    bandaging = true;
    let edit = { changed: false, uncovered: [] };
    try {
      if (!plan.stuck) edit = await setText(editor, plan.next, plan.scopes);
    } catch (err) {
      console.warn(LOG, "Bandage couldn't edit the chat box", err);
    } finally {
      bandaging = false;
    }
    bandageAfterEdit(editor, results, edit, plan);
    if (editor.isConnected) scan(editor);
  }

  // Everything bandageCover works out before it edits the box: the new text, whether it's stuck, the
  // details it means to cover, and for an email's own parts, where each one goes.
  function bandagePrepare(editor, text, results) {
    const now = Date.now();
    bandageRounds = bandageRounds.filter((round) => now - round < 2000).concat(now);
    const rule = wordRule(results, text);
    const pairs = results
      .flatMap((result) => result.matches.map((match) => [match, bandageLabel(result, match)]))
      .sort((a, b) => b[0].length - a[0].length);
    const next = labelledText(text, pairs, rule.starts);
    // A swap that changes nothing, or keeps finding more to swap, would never end: warn instead.
    const stuck = next === text || bandageRounds.length > 5;
    const inPlace = editor?.isContentEditable && everyday ? emailParts(editor, text) : null;
    const targetText = inPlace ? inPlace.text : text;
    const targets = results.flatMap((result) => result.matches).filter((value) => rule.appears(targetText, value));
    const scopes = inPlace ? bandagePlan(results, inPlace, editor, rule) : null;
    return { next, stuck, inPlace, targets, scopes, appears: rule.appears };
  }

  // One pass over the text as it is, longest first, so a shorter detail never lands inside a longer one's
  // spot or inside a label just put in.
  function labelledText(text, pairs, starts) {
    const spans = [];
    for (const [match, label] of pairs) {
      for (const start of starts(text, match)) {
        const end = start + match.length;
        if (!spans.some((span) => start < span.end && end > span.start)) spans.push({ start, end, label });
      }
    }
    spans.sort((a, b) => a.start - b.start);
    let next = "";
    let at = 0;
    for (const span of spans) {
      next += text.slice(at, span.start) + span.label;
      at = span.end;
    }
    return next + text.slice(at);
  }

  // What's left after the edit: the covered details get recorded, and any the box kept get the normal
  // warning from now on.
  function bandageAfterEdit(editor, results, edit, plan) {
    const { inPlace, targets, stuck, appears } = plan;
    const after = getText(editor);
    const remainingText = inPlace ? emailParts(editor, after).text : after;
    const uncovered = new Set([...edit.uncovered, ...targets.filter((value) => appears(remainingText, value))]);
    const covered = targets.filter((value) => !uncovered.has(value) && !appears(remainingText, value));
    const complete = edit.changed && targets.length > 0 && !uncovered.size && covered.length === targets.length;
    if (covered.length) {
      report(
        filterMatches(results, (_r, value) => covered.includes(value)),
        "redacted",
        "bandage",
      );
    }
    if (complete) {
      console.info(
        LOG,
        "Bandage covered",
        results.map((result) => result.id),
      );
      if (bandageHeldSend) {
        bandageHeldSend = false;
        ui.tellCovered();
      }
      return;
    }
    bandageHeldSend = false;
    for (const value of uncovered) bandageFailed.add(value);
    if (uncovered.size && !stuck) reportHealth({ editFailed: true });
  }

  function bandagePlan(results, parts, editor, rule) {
    const scopes = [];
    const { wholeWord, appears } = rule;
    function scopeFor(kind, root, excludedNodes, start, end, match, replacement) {
      let scope = scopes.find(
        (item) =>
          item.kind === kind &&
          item.root === root &&
          item.excludedNodes === excludedNodes &&
          item.start === start &&
          item.end === end,
      );
      if (!scope) {
        scope = { kind, root, excludedNodes, start, end, pairs: [] };
        scopes.push(scope);
      }
      if (!scope.pairs.some(([value]) => value === match)) scope.pairs.push([match, replacement, wholeWord(match)]);
    }

    for (const result of results) {
      for (const match of result.matches) {
        const replacement = bandageLabel(result, match);
        if (appears(parts.main, match)) {
          scopeFor("main", editor, parts.excluded, undefined, undefined, match, replacement);
        }
        for (const edit of parts.edits) {
          if (appears(edit.text, match)) {
            scopeFor("edit", edit.root, undefined, edit.start, edit.end, match, replacement);
          }
        }
      }
    }
    return scopes;
  }

  function setBandageHere(on) {
    bandage = on;
    safely(watchLabels)();
    message({ type: "clotr:setBandage", on }).catch(() => {});
  }

  // The answer to the Bandage offer in the warning, the first time a personal detail shows up on a site.
  function answerBandage(on) {
    setBandageHere(on);
    if (on) {
      console.info(LOG, "Bandage on for this site");
      if (activeEditor?.isConnected) {
        scan(activeEditor);
        activeEditor.focus();
      } else ui.closeNotice();
    } else {
      console.info(LOG, "Bandage declined for this site");
      if (warnings.length) warn(warnings);
      else ui.closeNotice();
    }
  }

  // ---------- Detection ----------

  // Keeps only the matches in `results` that pass `keep`, dropping empty results.
  function filterMatches(results, keep) {
    const kept = results.map((result) => ({
      ...result,
      matches: result.matches.filter((match) => keep(result, match)),
    }));
    return kept.filter((result) => result.matches.length);
  }

  // ---------- Email quotes and forwards ----------

  const quoteOrigins = new WeakMap();
  const EMAIL_QUOTE_SELECTOR = ".gmail_quote, .gmail_attr, .yahoo_quoted, blockquote[type='cite']";
  const EMAIL_HISTORY_SELECTOR =
    '[id*="appendonsend" i], [id*="divRplyFwdMsg" i], [id*="mail-editor-reference-message-container" i]';
  const BLOCK_TEXT_TAGS = new Set([
    "ADDRESS",
    "ARTICLE",
    "BLOCKQUOTE",
    "DIV",
    "LI",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "TABLE",
    "TR",
  ]);
  const GMAIL_FORWARD_HEADER = /^-+\s*(?:forwarded message|mensaje reenviado)\s*-+$/i;
  // Both run on the whole quoted message, which the sender wrote, so neither may crawl on any input. A line
  // start followed by whitespace that can't cross into the next line keeps this one linear on blank lines.
  const FORWARD_WORDS =
    /forwarded message|begin forwarded message|mensaje reenviado|subject\s*:\s*(?:fw|fwd)\s*:|(?:^|\n)[^\S\n]*(?:fw|fwd)\s*:/i;

  // Collects pieces and joins them once. Asking a growing string whether it ends with a line break flattens
  // it every time, which made this walk quadratic on a message of tens of thousands of blank lines.
  function plainText(node, excluded = new Set()) {
    const pieces = [];
    let atLineStart = true; // nothing yet, or the last piece ended a line: no break needed before a block
    function lineBreak() {
      if (atLineStart) return;
      pieces.push("\n");
      atLineStart = true;
    }
    function walk(current) {
      if (excluded.has(current)) return;
      if (current.nodeType === 3) {
        if (!current.nodeValue) return;
        pieces.push(current.nodeValue);
        atLineStart = current.nodeValue.endsWith("\n");
        return;
      }
      if (current.nodeType !== 1) return;
      if (current.tagName === "BR") {
        lineBreak();
        return;
      }
      const blockElement = BLOCK_TEXT_TAGS.has(current.tagName);
      if (blockElement) lineBreak();
      for (const child of current.childNodes) walk(child);
      if (blockElement) lineBreak();
    }
    walk(node);
    return pieces
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^\n+|\n+$/g, "");
  }

  function editedPiece(before, now) {
    let start = 0;
    while (start < before.length && start < now.length && before[start] === now[start]) start++;
    let oldEnd = before.length;
    let newEnd = now.length;
    while (oldEnd > start && newEnd > start && before[oldEnd - 1] === now[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    if (start === newEnd) return null;
    const editStart = start;
    const labelStart = quoteLabelStart(now, start);
    while (start > 0 && !/[\s<>,'";!?]/.test(now[start - 1])) start--;
    while (newEnd < now.length && !/[\s<>,'";!?]/.test(now[newEnd])) newEnd++;
    // The piece as typed is kept too, so a value found on its own isn't lost to the label. Right after a
    // label it starts where the edit does, since "Reference:07700 900123" is one word.
    const typedStart = labelStart < editStart ? editStart : start;
    const typed = now.slice(typedStart, newEnd);
    // The whole word around the edit, read the way it was before labels were.
    const word = now.slice(start, newEnd);
    start = Math.min(start, labelStart);
    return { text: now.slice(start, newEnd), typed, word, start, end: newEnd };
  }

  // A quoted label just before an edit, like "CVV:" or "Security code: ", on its line or the line above.
  // The edited piece starts at the label, so what's typed after it reads as what it is. A label is short
  // and holds no long number, so none of the quote's own values come with it.
  const QUOTE_LABEL = /[\n.;!?]([^\n.;!?]{1,40}:[^\S\n]*(?:\n[^\S\n]*){0,2})$/;

  function quoteLabelStart(text, at) {
    const from = Math.max(0, at - 60);
    const head = (from === 0 ? "\n" : "") + text.slice(from, at);
    const label = QUOTE_LABEL.exec(head);
    if (!label || /\d{3}/.test(label[1])) return at;
    return at - label[1].length;
  }

  // The parts of a reply box that hold the message being answered: the email app's own quote blocks, the
  // header line before a cited quote, and everything after the app's reply marker or a forwarded-message
  // header. A marker that sits inside a part already left out is the sender's own text, not the app's, so it
  // never widens the quote to what's typed after it.
  function quoteRoots(editor) {
    const excluded = new Set(editor.querySelectorAll(EMAIL_QUOTE_SELECTOR));
    function insideExcluded(node) {
      for (let parent = node.parentNode; parent && parent !== editor; parent = parent.parentNode) {
        if (excluded.has(parent)) return true;
      }
      return false;
    }
    function addFollowing(marker) {
      if (insideExcluded(marker)) return;
      excluded.add(marker);
      let branch = marker;
      while (branch.parentNode && branch.parentNode !== editor) {
        for (let sibling = branch.nextSibling; sibling; sibling = sibling.nextSibling) excluded.add(sibling);
        branch = branch.parentNode;
      }
      if (branch.parentNode === editor) {
        for (let sibling = branch.nextSibling; sibling; sibling = sibling.nextSibling) excluded.add(sibling);
      }
    }
    for (const marker of editor.querySelectorAll(EMAIL_HISTORY_SELECTOR)) addFollowing(marker);
    for (const quote of editor.querySelectorAll("blockquote[type='cite']")) {
      const header = quoteHeaderOf(quote);
      const headerText = headerTextOf(header);
      if (/\bwrote:\s*$|(?:forwarded|original) message/i.test(headerText)) excluded.add(header);
    }
    // A forward header inside a part already left out changes nothing, so those parts aren't read at all. A
    // quoted message can run to tens of thousands of blocks.
    function forwardBlockFilter(node) {
      if (excluded.has(node)) return NodeFilter.FILTER_REJECT;
      if (node.tagName === "DIV" || node.tagName === "P") return NodeFilter.FILTER_ACCEPT;
      return NodeFilter.FILTER_SKIP;
    }
    const blocks = document.createTreeWalker(editor, NodeFilter.SHOW_ELEMENT, forwardBlockFilter);
    for (let marker = blocks.nextNode(); marker; marker = blocks.nextNode()) {
      if (GMAIL_FORWARD_HEADER.test(marker.textContent.trim())) addFollowing(marker);
    }
    const roots = [...excluded].filter((node) => !insideExcluded(node));
    return { excluded, roots };
  }

  // The node just before a cited quote, past blank text and line breaks: where "… wrote:" sits.
  function quoteHeaderOf(quote) {
    let header = quote.previousSibling;
    while (header && isBlankBeforeQuote(header)) header = header.previousSibling;
    return header;
  }

  function isBlankBeforeQuote(node) {
    if (node.nodeType === 3 && !node.nodeValue.trim()) return true;
    return node.nodeType === 1 && node.tagName === "BR";
  }

  function headerTextOf(header) {
    if (header?.nodeType === 3) return header.nodeValue.trim();
    if (header) return plainText(header).trim();
    return "";
  }

  // Before the first edit lands in a reply box, remember the quoted message as it was, so the first thing
  // typed into it counts as an edit like everything typed into it later.
  const quoteSeeded = new WeakSet();
  function seedQuoteOrigins(editor) {
    if (!everyday || !editor.isContentEditable || quoteSeeded.has(editor)) return;
    quoteSeeded.add(editor);
    for (const root of quoteRoots(editor).roots) {
      if (!quoteOrigins.has(root)) quoteOrigins.set(root, plainText(root));
    }
  }

  function emailParts(editor, draft) {
    if (!everyday || !editor.isContentEditable) {
      return {
        text: draft,
        main: draft,
        edits: [],
        typed: "",
        words: "",
        forwarded: "",
        forwardedRoots: [],
        excluded: new Set(),
      };
    }
    const { excluded, roots } = quoteRoots(editor);
    // One walk per part, read twice below.
    const quoteTexts = roots.map((root) => ({ root, text: plainText(root) }));
    const quoteText = quoteTexts
      .map(({ text }) => text)
      .filter(Boolean)
      .join("\n");
    const edits = [];
    roots.forEach((root, index) => {
      const now = quoteTexts[index].text;
      const before = quoteOrigins.get(root);
      if (before === undefined) {
        quoteOrigins.set(root, now);
        return;
      }
      if (before === now) return;
      const edit = editedPiece(before, now);
      if (edit) edits.push({ root, ...edit });
    });
    const forwarded = FORWARD_WORDS.test(quoteText) || FORWARD_WORDS.test(draft);
    const main = plainText(editor, excluded);
    const editedText = edits.map((edit) => `${edit.text}\n`).join("");
    // Each edit is scanned with its label, as its whole word and as typed (addEditFinds).
    const words = edits
      .filter((edit) => edit.word !== edit.text)
      .map((edit) => edit.word)
      .join("\n");
    const typed = edits
      .filter((edit) => edit.typed !== edit.text && edit.typed !== edit.word)
      .map((edit) => edit.typed)
      .join("\n");
    const text = [main, editedText].filter(Boolean).join("\n");
    return {
      text,
      main,
      edits,
      typed,
      words,
      forwarded: forwarded ? quoteText : "",
      forwardedRoots: forwarded ? quoteTexts.filter(({ text: quotePart }) => quotePart) : [],
      excluded,
    };
  }

  // Adds the values `list` doesn't have yet, one at a time. A spread into push() overflows the stack on a
  // long enough list, and includes() on each one grows with the square of it.
  function appendNew(list, values) {
    const have = new Set(list);
    for (const value of values) {
      if (have.has(value)) continue;
      have.add(value);
      list.push(value);
    }
  }

  // Adds what a scan of `text` finds to `results`, kind by kind, keeping only the values `wanted` takes.
  function addFinds(results, text, wanted = () => true) {
    if (!text) return { results, truncated: false };
    const moreFinds = detect(text);
    for (const found of moreFinds) {
      const values = found.matches.filter((value) => wanted(found, value));
      if (values.length === 0) continue;
      const existing = results.find((result) => result.id === found.id);
      if (existing) {
        appendNew(existing.matches, values);
      } else results.push({ ...found, matches: values });
    }
    return { results, truncated: Boolean(moreFinds.truncated) };
  }

  function addForwardCredentials(results, text) {
    return addFinds(results, text, (found) => found.group === "credentials");
  }

  // ---------- An edit read three ways ----------

  // Drops `values` from every kind but `kind`, and any kind left with none. A kind the person's own
  // reply gives a value stays: "my password is 555-555-0123" is a password, wherever else it's typed.
  function dropFromOtherKinds(results, kind, values, replyKinds) {
    for (const result of results) {
      if (result.id === kind) continue;
      const ownKind = replyKinds.get(result.id);
      result.matches = result.matches.filter((value) => !values.includes(value) || Boolean(ownKind?.has(value)));
    }
    for (let index = results.length - 1; index >= 0; index--) {
      if (results[index].matches.length === 0) results.splice(index, 1);
    }
  }

  // The values each kind finds in the person's own reply, kind by kind. The reply is scanned only when an
  // edit's value is in it, which it almost never is.
  function kindsInReply(main, wordFinds) {
    const replyKinds = new Map();
    const inReply = wordFinds.some((found) => found.matches.some((value) => main.includes(value)));
    if (!inReply) return replyKinds;
    for (const found of detect(main)) replyKinds.set(found.id, new Set(found.matches));
    return replyKinds;
  }

  // `results` holds the scan with each edit's label. One value keeps one kind, or the warning lists it twice
  // and Cover it logs it twice: "Account: 07700 900123" reads as an account, the number alone as a phone.
  // The kind the whole word gives wins, as before labels were read. The piece as typed then adds only
  // values nothing found, like a phone glued to "Reference:".
  function addEditFinds(results, parts) {
    const wordFinds = parts.words ? detect(parts.words) : [];
    const replyKinds = kindsInReply(parts.main, wordFinds);
    for (const found of wordFinds) dropFromOtherKinds(results, found.id, found.matches, replyKinds);
    addFinds(results, parts.words);
    const foundValues = new Set(results.flatMap((result) => result.matches));
    const typed = addFinds(results, parts.typed, (_found, value) => !foundValues.has(value));
    return { results, truncated: Boolean(wordFinds.truncated || typed.truncated) };
  }

  // ---------- Editor helpers (on-websites/chat-box.js) ----------

  // Replaces the chat box's text, returning true only if it really changed. Clotr's own edit isn't
  // something to rescan, and nothing in it counts as removed by hand.
  async function setText(editor, text, inPlace = null) {
    try {
      if (inPlace) {
        return await replaceMatchesInPlace(editor, inPlace);
      }
      return { changed: await replaceText(editor, text), uncovered: [] };
    } finally {
      clearTimeout(scanTimer);
      flagged.clear();
    }
  }

  function coverPlan(results, parts, general, editor, rule) {
    const scopes = [];
    const targets = [];
    const forwardedRoots = parts.forwardedRoots.map(({ root }) => root);
    const { wholeWord, appears } = rule;
    function targetFor(result, match) {
      let target = targets.find((item) => item.result.id === result.id && item.match === match);
      if (!target) {
        target = { result, match, sources: [] };
        targets.push(target);
      }
      return target;
    }
    function scopeFor(kind, root, excludedNodes, start, end, match, replacement) {
      let scope = scopes.find(
        (item) =>
          item.kind === kind &&
          item.root === root &&
          item.excludedNodes === excludedNodes &&
          item.start === start &&
          item.end === end,
      );
      if (!scope) {
        scope = { kind, root, excludedNodes, start, end, pairs: [] };
        scopes.push(scope);
      }
      if (!scope.pairs.some(([value]) => value === match)) scope.pairs.push([match, replacement, wholeWord(match)]);
    }

    for (const result of results) {
      for (const match of result.matches) {
        const replacement = coverReplacement(result, match, results, general);
        if (appears(parts.main, match)) {
          scopeFor("main", editor, parts.excluded, undefined, undefined, match, replacement);
        }
        for (const edit of parts.edits) {
          if (appears(edit.text, match)) {
            scopeFor("edit", edit.root, undefined, edit.start, edit.end, match, replacement);
          }
        }
        if (result.group === "credentials" && appears(parts.forwarded, match)) {
          scopeFor("forwarded", forwardedRoots, undefined, undefined, undefined, match, replacement);
        }
        if (appears(parts.text, match)) targetFor(result, match).sources.push({ kind: "text" });
        if (result.group === "credentials" && appears(parts.forwarded, match)) {
          targetFor(result, match).sources.push({ kind: "forwardedText" });
        }
      }
    }
    scopes.sort((a, b) => Number(a.kind === "forwarded") - Number(b.kind === "forwarded"));
    return { scopes, targets };
  }

  // What Cover it writes in place of one value. Hidden with every other find, so a value inside a cleaned link
  // is hidden in it too.
  function coverReplacement(result, match, results, general) {
    if (!general) return redact(match, results);
    return generalize(match, [{ ...result, matches: [match] }], navigator.language);
  }

  function coverOutcome(results, plan, parts, rule) {
    const covered = new Set();
    const uncovered = new Set();
    const { appears } = rule;
    function stillInSource(source, match) {
      if (source.kind === "main") return appears(parts.main, match);
      if (source.kind === "edit") {
        return parts.edits.some((edit) => edit.root === source.root && appears(edit.text, match));
      }
      if (source.kind === "text") return appears(parts.text, match);
      if (source.kind === "forwardedText") return appears(parts.forwarded, match);
      return parts.forwardedRoots.some((quote) => quote.root === source.root && appears(quote.text, match));
    }
    for (const result of results) {
      for (const match of result.matches) {
        const target = plan.targets.find((item) => item.result.id === result.id && item.match === match);
        if (!target) continue;
        const key = `${result.id}\0${match}`;
        if (target.sources.some((source) => stillInSource(source, match))) uncovered.add(key);
        else covered.add(key);
      }
    }
    return {
      covered: filterMatches(results, (result, match) => covered.has(`${result.id}\0${match}`)),
      uncovered: filterMatches(results, (result, match) => uncovered.has(`${result.id}\0${match}`)),
    };
  }

  // Hides the found items in the chat box. With `general` set, a birth date becomes just its month and year
  // and an address becomes just its town, with everything else still hidden outright. This only counts as
  // hidden once the text actually changed. If it didn't, the person is told plainly, so nobody sends a detail
  // believing it's gone. Either way, the exact detail itself never goes out.
  async function coverIn(editor, shown, general = false) {
    const text = editor ? getText(editor) : "";
    // Typed or pasted since the warning showed, the box hasn't been scanned again yet, and the edit below
    // cancels the scan waiting on it, so it's checked now and covered with the rest. A value since edited
    // away isn't hidden.
    const parts = editor ? emailParts(editor, text) : null;
    const unscanned = Boolean(parts) && parts.text !== currentScanText;
    const found = unscanned ? withNewFinds(shown, parts) : shown;
    const rule = wordRule(found, text);
    const { appears } = rule;
    // The scanned text, not innerText: innerText puts a blank line between <p> lines, so a key over several
    // lines isn't in it as found.
    const inBox = (match) => appears(parts.text, match) || appears(parts.forwarded, match) || appears(text, match);
    const results = unscanned ? filterMatches(found, (_result, match) => inBox(match)) : shown;
    const next = general ? generalize(text, results, navigator.language) : redact(text, results);
    const inPlace = editor?.isContentEditable && everyday ? parts : null;
    const plan = inPlace ? coverPlan(results, inPlace, general, editor, rule) : null;
    if (editor) await setText(editor, next, plan ? plan.scopes : null);
    const afterText = editor ? getText(editor) : "";
    if (plan) {
      const afterParts = emailParts(editor, afterText);
      const outcome = coverOutcome(results, plan, afterParts, rule);
      const before = `${parts.text}\n${parts.forwarded}`;
      const after = `${afterParts.text}\n${afterParts.forwarded}`;
      const checked = goneFromBox(outcome, before, after, (result, match) =>
        coverReplacement(result, match, results, general),
      );
      settleCover(editor, checked.covered, checked.uncovered, unscanned);
      return;
    }
    // A saved word left inside a longer word ("Ann" in "Annabelle") was never one to cover, so it isn't left
    // over.
    const allValues = results.flatMap((result) => result.matches);
    const originalValues = new Set(allValues.filter((value) => appears(text, value)));
    const remainingValues = new Set(allValues.filter((value) => appears(afterText, value)));
    const covered = filterMatches(
      results,
      (_result, value) => originalValues.has(value) && !remainingValues.has(value),
    );
    const uncovered = filterMatches(
      results,
      (_result, value) => originalValues.has(value) && remainingValues.has(value),
    );
    const checked = goneFromBox({ covered, uncovered }, text, afterText, (result, match) =>
      coverReplacement(result, match, results, general),
    );
    settleCover(editor, checked.covered, checked.uncovered, unscanned);
  }

  // ---------- Whether a covered value is gone ----------

  // A value counts as covered only once nothing of it is left in the box: not the value, and not a long
  // piece of it with letters and digits, like a link's password or one line of a key.
  const VALUE_PIECE_BREAKS = /[\s:/@?&=#,;"'()[\]{}<>]+/;

  function secretPieces(value) {
    const pieces = value.split(VALUE_PIECE_BREAKS);
    return pieces.filter((piece) => piece.length >= 10 && /\d/.test(piece) && /\p{L}/u.test(piece));
  }

  function copiesOf(text, piece) {
    let copies = 0;
    for (let at = text.indexOf(piece); at >= 0; at = text.indexOf(piece, at + piece.length)) copies++;
    return copies;
  }

  // Whether a piece of `value` is still where `before` had it, now that the box reads `after`. A piece the
  // box also holds outside the value doesn't count against it, nor one its replacement keeps, like a cleaned
  // link's path.
  function pieceLeft(value, replacement, before, after) {
    const copies = copiesOf(before, value);
    if (!copies) return false;
    for (const piece of secretPieces(value)) {
      const goes = copiesOf(value, piece) - copiesOf(replacement, piece);
      if (goes <= 0) continue;
      const gone = copiesOf(before, piece) - copiesOf(after, piece);
      if (gone < copies * goes) return true;
    }
    return false;
  }

  // Moves a value with a piece still in the box from covered to uncovered, so the log never calls it covered.
  function goneFromBox(outcome, before, after, replacementOf) {
    const left = (result, match) => pieceLeft(match, replacementOf(result, match), before, after);
    const stillThere = filterMatches(outcome.covered, left);
    if (!stillThere.length) return outcome;
    return {
      covered: filterMatches(outcome.covered, (result, match) => !left(result, match)),
      uncovered: outcome.uncovered.concat(stillThere),
    };
  }

  // Records what was covered and says plainly when something wasn't.
  function settleCover(editor, covered, uncovered, unscanned) {
    if (covered.length) report(covered, "redacted");
    if (uncovered.length) {
      reportHealth({ editFailed: true });
      ui.tellCoverFailed(uncovered);
      return;
    }
    if (!covered.length) return;
    if (health.editFailed) reportHealth({ editFailed: false });
    // Bandage and the warning still get their look at what was just added.
    if (unscanned && editor.isConnected) scan(editor);
  }

  // `results` with what a scan of `parts` would warn or ask about now added, leaving Bandage's share to
  // Bandage.
  function withNewFinds(results, parts) {
    const raw = detect(parts.text);
    addEditFinds(raw, parts);
    addForwardCredentials(raw, parts.forwarded);
    function stillOpen(result, match) {
      return (
        respFor(result, match) !== "log" && !allowedValues.has(match) && !(bandageOn() && coverable(result, match))
      );
    }
    const out = results.map((result) => ({ ...result, matches: [...result.matches] }));
    for (const result of filterMatches(splitOwnIds(raw), stillOpen)) {
      const same = out.find((kept) => kept.id === result.id);
      if (!same) out.push(result);
      else appendNew(same.matches, result.matches);
    }
    return out;
  }

  // ---------- What the person's choices do (on-websites/warning-ui.js draws them) ----------

  // Every warning offers a choice for just this once, Clot this leak or Leave it alone, plus a lasting
  // choice: either for this exact item, saved to the vault as "fine to share" or "always watch", or for this
  // whole kind of data.

  // "Fine to share" waits for the person to say yes on Clotr's own page, as setResponse explains. "Always
  // watch" is kept right away. Returns true when it went there to be confirmed.
  function addToVault(results, mode) {
    const found = results.flatMap((result) => result.matches.map((match) => [result.id, match]));
    const salt = saltValue;
    strongFingerprints(salt, found)
      .then((fingerprints) => {
        const added = Date.now();
        const entries = found.map(([type], index) => ({
          kind: "value",
          type,
          fp: fingerprints[index],
          scheme: 2,
          mode,
          added,
        }));
        return message({ type: "clotr:vaultAdd", entries });
      })
      .catch((err) => console.warn(LOG, "could not add to vault", err));
    return mode === "allow";
  }

  // "Ask before sending": one decision for everything found, the warn-level items included.
  function askFirst(results, truncated = false) {
    // Opened by a send attempt: leaving it in sends the message.
    const resend = heldVia;
    function answer(doRedact, general = false) {
      if (doRedact) {
        ui.closeDialog();
        ui.closeNotice();
        flagged.clear(); // removed by Clotr, not by hand: nothing to learn
        coverIn(activeEditor, results, general);
      } else {
        report(results, "allowed");
        allowEach(results);
        ui.closeDialog();
        ui.closeNotice();
        activeEditor?.focus();
        noteIgnored(results);
      }
      console.info(
        LOG,
        choiceWords(doRedact, general),
        results.map((result) => result.id),
      );
      pending = [];
      warnings = [];
      if (!doRedact && resend) {
        setTimeout(
          safely(() => sendAgain(resend)),
          0,
        );
      }
    }
    ui.showDialog(results, {
      resend: Boolean(resend),
      leave: () => answer(false),
      cover: () => answer(true),
      general: () => answer(true, true),
      truncated,
      // Back to the message without choosing: the dialog comes back when you send.
      back: () => {
        ui.closeDialog();
        backToEdit = true;
        activeEditor?.focus();
      },
    });
  }

  // What the log says the person chose in the dialog.
  function choiceWords(doRedact, general) {
    if (!doRedact) return "user allowed once";
    return general ? "user generalized" : "user redacted";
  }

  // Each value the person kept counts as allowed for the rest of this message.
  function allowEach(results) {
    for (const result of results) {
      for (const match of result.matches) allowedValues.add(match);
    }
  }

  // Shows the corner warning, which never blocks or takes focus. The `file` argument is { name, lines } for
  // an attached file, which can't be redacted in place, only removed by the user. `placeFile` is the actual
  // attached File, null unless this warning is for exactly one picture whose place was found, the only case
  // "Remove the place" offers.
  function warn(results, file = null, truncated = false, placeFile = null) {
    ui.showNotice(results, file, {
      leave: () => {
        allowWarnings();
        activeEditor?.focus();
        noteIgnored(results);
      },
      cover: (general = false) => {
        ui.closeNotice();
        flagged.clear();
        coverIn(activeEditor, results, general);
        warnings = [];
        console.info(
          LOG,
          general ? "user generalized it (notice)" : "user hid it (notice)",
          results.map((result) => result.id),
        );
      },
      truncated,
      strip: placeFile ? () => stripPlaceInFile(placeFile) : null,
    });
  }

  // ---------- "Remove the place, keep the photo" ----------

  // Rebuilding the file is on-websites/attached-pictures.js's job (a pure function over bytes). Getting the
  // result to the site before the original is this part's. Sites upload an attachment from their own handler
  // for the pick, drop or paste, the moment it fires. Clotr's listeners run first, but reading a file never finishes inside the
  // event, so for a JPEG or PNG the event stops at Clotr instead. Each picture is read, any place in it taken
  // out, and the page gets the same event again with those files a few milliseconds later. That is the only
  // case where Clotr says the site never saw the place. Everything else, a hold that runs long, or anything
  // that goes wrong, hands the page exactly what the person gave it.
  const HOLD_MAX_MS = 1500;
  function rebuildable(file) {
    if (!isPicture(file)) return false;
    return /^image\/(jpeg|png)$/i.test(file.type || "") || /\.(jpe?g|png)$/i.test(file.name || "");
  }
  // A page that ignored a drop or paste Clotr handed back gets every later one straight from the browser.
  const handBackIgnored = new Set();

  function holdsPictures(list, kind) {
    return (
      list.length > 0 &&
      list.length <= MAX_FILES &&
      list.every(rebuildable) &&
      settingsLoaded &&
      !everyday &&
      !retired &&
      !isPaused() &&
      !orphaned() &&
      !handBackIgnored.has(kind)
    );
  }

  // The files to hand the page, each with its place taken out where one was found and is set to warn.
  async function withoutPlaces(list) {
    const files = [];
    const removed = [];
    for (const file of list) {
      const place = (await readPicture(file)).filter((result) => result.id === "photo_location");
      const hits = filterMatches(
        place,
        (result, match) => respFor(result, match) !== "log" && !allowedValues.has(match),
      );
      const cleaned = hits.length ? await removePhotoPlace(file).catch(() => null) : null;
      if (cleaned) removed.push({ results: hits, original: file, cleaned });
      files.push(cleaned || file);
    }
    return { files, removed };
  }

  // Holds files the person just attached while their places come out, then gives them to the page through
  // `handBack(files)`, which returns the files the page actually got, or null if it ignored them. A send in
  // the meantime waits, as it does for any file still being read.
  function holdForPlaces(list, kind, handBack) {
    // `place` marks a picture that hasn't reached the page yet: a send waits for it whatever the responses
    // are.
    const reading = { names: list.map((file) => file.name), late: false, place: true };
    fileReads.add(reading);
    let finished = false;
    let timer = 0;
    function finish(files, removed) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      fileReads.delete(reading);
      let given = null;
      try {
        given = handBack(files);
      } catch (err) {
        console.warn(LOG, "couldn't hand the attached files to the page", err);
      }
      fileReadEnded();
      if (!given) {
        handBackIgnored.add(kind);
        ui.tellNotTaken(removed.length ? () => removed.forEach((copy) => saveCopy(copy.cleaned)) : null);
        return;
      }
      const done = removed.filter((copy) => given.includes(copy.cleaned));
      if (done.length) placesRemoved(done, handBack);
      scanFiles(given).catch((err) => console.warn(LOG, "file scan failed", err));
    }
    timer = setTimeout(() => finish(list, []), HOLD_MAX_MS);
    withoutPlaces(list).then(
      ({ files, removed }) => finish(files, removed),
      (err) => {
        console.warn(LOG, "couldn't check an attached picture for its place", err);
        finish(list, []);
      },
    );
  }

  // The site only ever got the copies without the place. "Put the place back" gives it the originals as
  // well, since an upload can't be taken back from the site. The person can take the clean copy off
  // themselves.
  function placesRemoved(done, handBack) {
    const results = done.flatMap((copy) => copy.results);
    report(results, "redacted");
    console.info(LOG, "removed the place from attached pictures before the page got them", done.length);
    ui.tellPlaceRemovedFirst(done.length === 1 ? done[0].original.name : null, done.length, () => {
      let back = null;
      try {
        back = handBack(done.map((copy) => copy.original));
      } catch (err) {
        console.warn(LOG, "couldn't give the page the original pictures", err);
      }
      if (!back) {
        ui.tellPlaceNotBack();
        return;
      }
      allowEach(results);
      report(results, "allowed");
      ui.tellPlaceBack(done.length);
    });
  }

  // Gives a held file input its files: swapped into its own FileList where they changed (the way a pick
  // arrives), then the events the browser would have fired. Returns what the input holds afterwards.
  function handBackToInput(el, files, inputHeld) {
    const now = [...(el.files || [])];
    if (now.length !== files.length || files.some((file, index) => file !== now[index])) {
      const transfer = new DataTransfer();
      files.forEach((file) => transfer.items.add(file));
      el.files = transfer.files;
    }
    const got = [...(el.files || [])];
    if (inputHeld) el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return got;
  }

  // Gives a held drop or paste its files, as the same kind of event on the same element. A page that takes
  // files from a drop or paste cancels the event (or the browser would open or insert the file itself), so
  // an event nobody cancelled means the page didn't take them. A paste's text goes back with it, and if the
  // page leaves the paste to the browser, the text goes in the way the browser would have put it.
  function handBackAsEvent(type, { path, init, strings }, files, withText) {
    const target = path.find((node) => node instanceof Node && node.isConnected);
    if (!target) return null;
    const transfer = new DataTransfer();
    if (withText) {
      for (const [format, value] of strings) transfer.setData(format, value);
    }
    files.forEach((file) => transfer.items.add(file));
    if (!target.dispatchEvent(resentEvent(type, init, transfer))) return files;
    const text = withText && strings.find(([format]) => format === "text/plain")?.[1];
    if (type === "paste" && text && document.execCommand("insertText", false, text)) return files;
    return null;
  }

  function resentEvent(type, init, transfer) {
    if (type === "drop") {
      return new DragEvent("drop", {
        ...init,
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer: transfer,
      });
    }
    return new ClipboardEvent("paste", { bubbles: true, cancelable: true, composed: true, clipboardData: transfer });
  }

  // The parts of a trusted drop or paste a page might read, copied while the event is still readable.
  function eventCopy(event, data) {
    const formats = [...(data?.types || [])].filter((format) => format !== "Files");
    const strings = formats.map((format) => [format, data.getData(format)]);
    const init = {};
    for (const key of ["clientX", "clientY", "screenX", "screenY", "ctrlKey", "shiftKey", "altKey", "metaKey"]) {
      if (key in event) init[key] = event[key];
    }
    return { path: event.composedPath(), init, strings };
  }

  // A real click on a detached link, same as any file download, never a fetch or a page navigation.
  function saveCopy(file) {
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // The warning's button, for a photo the site already got: a pick Clotr didn't hold (an email or chat app,
  // a picture among other files, a hold that ran long). The site has the original by now, so Clotr builds
  // the copy without the place for the person to attach instead, and records nothing as redacted.
  async function stripPlaceInFile(file) {
    let cleaned = null;
    try {
      cleaned = await removePhotoPlace(file);
    } catch (err) {
      console.warn(LOG, "couldn't remove a photo's place", err);
    }
    if (!cleaned) {
      ui.tellStripFailed();
      return;
    }
    ui.tellStripFallback(() => saveCopy(cleaned));
  }

  // ---------- Learning offers (local only): "add to your vault?", "warn less?" ----------

  // The user deleted flagged items by hand before sending: offer to always watch for them.
  function offerVault(removed) {
    const items = removed.filter(
      (item) => !offered.has(item.value) && !isVaultType(item.id) && vaultMode(item.id, item.value) === null,
    );
    if (!items.length || !saltValue) return;
    items.forEach((item) => offered.add(item.value));
    ui.offerVault(items, () =>
      message({
        type: "clotr:vaultAdd",
        entries: items.map((item) => ({
          kind: "value",
          type: item.id,
          fp: fingerprintStrong(saltValue, item.id, item.value),
          scheme: 2,
          mode: "protect",
          learned: true,
          added: Date.now(),
        })),
      })
        .then(() =>
          console.info(
            LOG,
            "learned vault items",
            items.map((item) => item.id),
          ),
        )
        .catch((err) => console.warn(LOG, "could not add to vault", err)),
    );
  }

  // The user kept, or ignored, a warning. After a few of the same type, Clotr offers to relax it. The
  // background's answer can come back late, and if some other warning is already showing by then, like one
  // for the next picture or for what's currently being typed, that one has priority and stays. The relax
  // offer just waits for the next kept warning, which asks the background again.
  function noteIgnored(results) {
    if (orphaned()) return;
    const types = [...new Set(results.map((result) => result.id).filter((id) => !isTeamKind(id)))];
    if (!types.length) return;
    message({ type: "clotr:ignored", types })
      .then((answer) => {
        const id = answer?.offer;
        const relaxKind = id && results.find((result) => result.id === id);
        if (!relaxKind || holds(id) || !["warn", "block"].includes(responseOf(id)) || ui.isDialogOpen()) return;
        if (ui.isNoticeOpen() && ui.noticeKind() !== "offer") return; // a warning has priority
        ui.offerRelax(
          relaxKind.name,
          answer.count,
          () => {
            setToLog([id]);
            message({ type: "clotr:relaxAnswer", id, accepted: true }).catch(() => {});
          },
          () => message({ type: "clotr:relaxAnswer", id, accepted: false }).catch(() => {}),
        );
      })
      .catch((err) => console.warn(LOG, "could not record choice", err));
  }

  // The user kept the warned items (clicked "Leave it alone" or sent anyway): count them as allowed.
  function allowWarnings() {
    const kept = warnings.concat(fileWarnings);
    if (!kept.length) return;
    report(kept, "allowed");
    allowEach(kept);
    console.info(
      LOG,
      "user kept warned items",
      kept.map((result) => result.id),
    );
    warnings = [];
    fileWarnings = [];
    ui.closeNotice();
  }

  // ---------- Scanning & blocking ----------

  function scan(editor, cachedRaw = null) {
    if (scanBudget) {
      scanNow(editor, cachedRaw); // a scan from inside a scan shares its budget
      return;
    }
    const budget = { until: performance.now() + VAULT_SCAN_MS, missed: [] };
    scanBudget = budget;
    let raw;
    const scannedDraft = getText(editor);
    try {
      raw = scanNow(editor, cachedRaw);
    } finally {
      scanBudget = null;
      if (budget.missed.length) vaultLater(budget.missed, getText(editor), raw, scannedDraft);
    }
  }

  function applyAllowedVaultValues(values, truncated) {
    const suppressed = [];
    const resolved = new Set();
    let changed = false;
    const keys = new Set(values.map(([id, match]) => `${id}\0${match}`));
    // Takes the allowed values out of one list, noting each one the first time.
    function withoutAllowed(results) {
      return results.flatMap((result) => {
        const matches = [];
        for (const match of result.matches) {
          if (!keys.has(`${result.id}\0${match}`)) {
            matches.push(match);
            continue;
          }
          changed = true;
          resolved.add(match);
          if (!loggedSilenced.has(match)) {
            loggedSilenced.add(match);
            suppressed.push({ ...result, matches: [match] });
          }
        }
        if (matches.length === result.matches.length) return [result];
        return matches.length ? [{ ...result, matches }] : [];
      });
    }
    warnings = withoutAllowed(warnings);
    pending = withoutAllowed(pending);
    if (!changed) return;
    // Flags key by text alone, so another kind may still need its warning.
    const stillWarned = new Set(warnings.concat(pending).flatMap((result) => result.matches));
    for (const match of resolved) {
      if (!stillWarned.has(match)) flagged.delete(match);
    }
    if (suppressed.length) report(suppressed, "suppressed");
    if (pending.length) {
      askFirst(pending.concat(warnings), truncated);
    } else {
      if (ui.isDialogOpen() && ui.dialogKind() === "ask") ui.closeDialog();
      if (warnings.length) warn(warnings, null, truncated);
      else if (ui.isNoticeOpen() && ui.noticeKind() === "warn") ui.closeNotice();
    }
  }

  function scanNow(editor, cachedRaw = null) {
    activeEditor = editor;
    const lost = orphaned(); // after an update: warn only, record nothing
    if (lost) noteLostCopy();
    if (isPaused()) return null;
    const draft = getText(editor);
    startDraft(editor, draft);
    const parts = emailParts(editor, draft);
    currentScanText = parts.text;
    // Read off detect()'s own return value: splitOwnIds and everything after it build new arrays that don't
    // carry this along.
    const raw = cachedRaw || detect(currentScanText);
    const edited = cachedRaw ? { truncated: false } : addEditFinds(raw, parts);
    const forwarded = addForwardCredentials(raw, parts.forwarded);
    const truncated = Boolean(raw.truncated || edited.truncated || forwarded.truncated);
    const all = scanFinds(editor, raw);
    countSilenced(all);
    const willCover = startBandage(editor, draft, all);
    sortFinds(all, willCover, lost);
    const removed = updateFlagged(editor, all, willCover);
    showScanResult(editor, removed, truncated, lost);
    return raw;
  }

  function noteLostCopy() {
    noteOrphaned();
    // No updated copy took over: ask for a reload.
    if (!ui.reloadAsked()) setTimeout(safely(ui.showReloadPrompt), 0);
  }

  // An empty box starts a new message. Whether this draft came from a paste is worked out here too.
  function startDraft(editor, draft) {
    syncPendingUserEdit(editor, draft);
    if (!draft.trim()) {
      resetUserInput(editor);
      newMessage();
      pastedEditors.delete(editor);
    }
    const paste = pastedEditors.get(editor);
    const normalizeLines = (text) => text.replace(/\r\n?/g, "\n");
    currentScanWasPaste = Boolean(paste && (!paste.text || normalizeLines(draft).includes(normalizeLines(paste.text))));
  }

  // What this scan found, leaving out what the vault or the team already knows about, unless the person
  // typed it here themselves.
  function scanFinds(editor, raw) {
    const found = splitOwnIds(raw);
    const sourceFingerprints = found.length ? personSourceFingerprints(editor) : new Set();
    function fromPerson(result, match) {
      if (!saltValue) return false;
      return sourceFingerprints.has(`${result.id}\0${fingerprint(saltValue, result.id, match)}`);
    }
    function isSavedMatch(result, match) {
      return (
        vaultMode(result.id, match) !== null ||
        isTeamKind(result.id) ||
        vaultEntries.some((entry) => entry.type === result.id && entry.kind !== "value")
      );
    }
    const all = filterMatches(found, (result, match) => !isSavedMatch(result, match) || fromPerson(result, match));
    const entered = filterMatches(found, fromPerson);
    if (entered.length) noteTyped(entered, editor);
    return all;
  }

  // Log-only patterns don't interrupt, but are still counted (once per value per page).
  function countSilenced(all) {
    const silenced = filterMatches(
      all,
      (result, match) => respFor(result, match) === "log" && !loggedSilenced.has(match),
    );
    if (!silenced.length) return;
    for (const result of silenced) {
      for (const match of result.matches) loggedSilenced.add(match);
    }
    report(silenced, "suppressed");
  }

  // Bandage turns personal details into labels, so they're never warned about or held. Returns whether a
  // value is one Bandage is covering.
  function startBandage(editor, draft, all) {
    const covering = bandageOn() && !composing ? filterMatches(all, coverable) : [];
    const willCover = (result, match) =>
      covering.some((cover) => cover.id === result.id && cover.matches.includes(match));
    if (covering.length && !bandaging) bandageCover(editor, draft, covering);
    return willCover;
  }

  // What asks before sending and what only warns. A copy cut off by an update only warns.
  function sortFinds(all, willCover, lost) {
    const open = (result, match) => !allowedValues.has(match) && !willCover(result, match);
    pending = filterMatches(all, (result, match) => respFor(result, match) === "block" && open(result, match));
    warnings = filterMatches(all, (result, match) => respFor(result, match) === "warn" && open(result, match));
    if (!lost) return;
    warnings = pending.concat(warnings);
    pending = [];
  }

  // A flagged value that disappeared while the message was still being written was removed by hand, which
  // is worth learning from. Returns those, and flags what this scan found.
  function updateFlagged(editor, all, willCover) {
    const text = getText(editor);
    const removed = [];
    for (const [value, flag] of flagged) {
      if (text.includes(value)) continue;
      flagged.delete(value);
      // Edited into another value of the same type ("555-555-5636" → "…5637") isn't a removal.
      if (text.trim() && !all.some((result) => result.id === flag.id)) removed.push({ value, ...flag });
    }
    for (const result of all) {
      for (const match of result.matches) {
        if (respFor(result, match) !== "log" && !willCover(result, match)) {
          flagged.set(match, { id: result.id, name: result.name });
        }
      }
    }
    return removed;
  }

  function showScanResult(editor, removed, truncated, lost) {
    // Editing after "Go back to my message": the dialog returns when they send.
    if (pending.length && backToEdit) return;
    if (pending.length) {
      // One decision for everything: the dialog also lists the warn-level items.
      console.info(
        LOG,
        "detected",
        pending.concat(warnings).map((result) => result.id),
      );
      ui.closeNotice();
      askFirst(pending.concat(warnings), truncated);
      return;
    }
    // A file's question stays: the file's still there.
    if (ui.isDialogOpen() && ui.dialogKind() === "ask") ui.closeDialog();
    if (warnings.length) {
      console.info(
        LOG,
        "warning about",
        warnings.map((result) => result.id),
      );
      warn(warnings, null, truncated);
    } else if (ui.isNoticeOpen() && ui.noticeKind() === "warn") {
      ui.closeNotice();
    }
    const enteredDetails = enteredDetailsByEditor.get(editor) || new Set();
    const removedByPerson = removed.filter((item) => {
      const itemFingerprint = saltValue && fingerprint(saltValue, item.id, item.value);
      return itemFingerprint && enteredDetails.has(`${item.id}\0${itemFingerprint}`);
    });
    if (!warnings.length && removedByPerson.length && !lost) {
      offerVault(removedByPerson);
      return;
    }
    // Nothing found, but the check itself gave up partway: silence here would read as "all clear", so say
    // so even with nothing to warn about. Once per message, so it doesn't reopen on every keystroke.
    if (warnings.length || !truncated || truncatedNoted || lost) return;
    if (ui.isDialogOpen() || ui.isNoticeOpen()) return;
    truncatedNoted = true;
    ui.tellTruncated();
  }

  // Re-checks right before a send, in case the debounced scan hasn't run yet. Block-level items stop the
  // send, while warn-level items go through and count as allowed. The `unsure` flag means the click landed
  // on an unlabeled button in the chat box that may or may not actually send. This can only hold a message
  // for an Ask-before-sending item; for warnings, nothing gets recorded until the box actually empties in
  // confirmSent, so clicking Attach or the microphone never counts as sending.
  function shouldBlock(opts) {
    const held = shouldHold(opts);
    if (!held) sentFromPath = location.pathname;
    if (!held && activeEditor) openReplyWindow();
    if (!held && !opts?.unsure) filesWentOut();
    return held;
  }

  // ---------- Ready before the first send ----------

  // A word a team's policy or your vault says to ask about can only be matched once this page has its
  // settings and the salt loaded. Right after a page loads, a send can come in before the background has
  // answered, maybe the computer's busy or the background is still waking up, so that send waits for them,
  // for at most 3 seconds, then gets the normal check anyway. If settings don't arrive in time, or asking
  // for them failed outright, the message goes the way it would have without Clotr. Getting ready can
  // delay a message a little, but it never stops one.
  const READY_WAIT_MS = 3000;
  let readyWait = 0; // the timer of the send that's waiting now
  let readyGaveUp = false; // waited the full 3 s once: later sends don't wait again
  let passThrough = false; // the send being let through after the wait: already checked
  const ready = () => settingsLoaded && Boolean(saltValue);
  const shouldWait = () => !ready() && !prepFailed && !readyGaveUp && !orphaned();

  // While you type, a warning waits for those settings too, so nothing you've marked OK to share, or set to
  // just count, gets warned about in the moment before they arrive. It waits at most the same 3 seconds,
  // then checks with the usual responses, as before.
  let scanAfterReady = null;
  let scanReadyTimer = 0;
  function scanWhenReady(editor) {
    if (!shouldWait()) {
      scan(editor);
      return;
    }
    scanAfterReady = editor;
    if (!scanReadyTimer) scanReadyTimer = setTimeout(safely(scanNowReady), READY_WAIT_MS);
  }
  function scanNowReady() {
    clearTimeout(scanReadyTimer);
    scanReadyTimer = 0;
    const editor = scanAfterReady || activeEditor;
    scanAfterReady = null;
    if (editor?.isConnected && !isPaused() && getText(editor).trim()) scan(editor);
  }
  function waitUntilReady(via) {
    if (readyWait) return true; // another Enter while waiting: still the one wait
    const started = Date.now();
    const check = safely(() => {
      if (shouldWait() && Date.now() - started < READY_WAIT_MS) {
        readyWait = setTimeout(check, 50);
        return;
      }
      readyWait = 0;
      if (!ready()) {
        readyGaveUp = true;
        console.info(LOG, "settings didn't come in time; the message goes");
      }
      if (!via?.isConnected) return; // the chat box or its button is gone: nothing to send
      try {
        if (!orphaned() && shouldBlock({ via })) return; // the normal check asks first
      } catch (err) {
        console.warn(LOG, "the check after waiting failed; the message goes", err);
      }
      passThrough = true;
      try {
        sendAgain(via);
      } finally {
        passThrough = false;
      }
    });
    readyWait = setTimeout(check, 50);
    return true;
  }

  // ---------- Holding a send ----------

  // The chat box a send button or form belongs to: the nearest one around it, or failing that the page's
  // own.
  function composerNear(via) {
    let area = via instanceof Element ? via : null;
    for (let level = 0; level < 6 && area; level++, area = area.parentElement) {
      for (const node of area.querySelectorAll("textarea, [contenteditable]")) {
        const editor = qualifyingEditor(node);
        if (editor) return editor;
      }
    }
    return findChatBox();
  }

  function shouldHold({ unsure = false, via = null } = {}) {
    if (passThrough) return false;
    if (isPaused() || health.uiRemoved) return false; // a page removing Clotr's dialog must not leave you stuck
    if (ui.isDialogOpen()) {
      if (!orphaned()) return true;
      ui.closeDialog(); // opened before the update: an orphaned copy never holds a message
    }
    // A draft the site put back or filled in itself was never typed here, so nothing has named the chat
    // box yet. A send still checks the box beside its button or form, the same as Enter would.
    if (via && !activeEditor?.isConnected) {
      const box = composerNear(via);
      if (box && getText(box).trim()) activeEditor = box;
    }
    // Nothing typed: an attached file can still be sent on its own.
    if (!activeEditor || !activeEditor.isConnected) return holdForFiles(via, unsure);
    if (!unsure && shouldWait()) return waitUntilReady(via || activeEditor);
    clearTimeout(scanTimer);
    backToEdit = false; // a send attempt brings the dialog back
    const seen = warningWasSeen();
    heldVia = via || activeEditor;
    try {
      scan(activeEditor);
    } finally {
      heldVia = null;
    }
    if (bandaging) {
      // Typed fast enough that the details are still being covered right now, so this send waits and the
      // next one sends the labels instead.
      bandageHeldSend = true;
      return true;
    }
    if (pending.length) return true;
    // Text comes first: a held file is asked about once the typed details are answered (the next send).
    if (holdForFiles(via || activeEditor, unsure)) return true;
    if (warnings.length && (!seen || unsure)) {
      confirmSent(activeEditor, warnings.slice(), !seen);
      return false;
    }
    if (unsure) return false;
    allowWarnings();
    flagged.clear(); // the message is going out: an emptied box isn't a removal
    // After this send attempt, not during it: a form's send button is two attempts (the click, then the
    // submit), and the second must still see what you allowed.
    setTimeout(() => retired || newMessage(), 0);
    return false;
  }

  // Warn never holds a message. When it went out before the warning could be read,
  // say what went, right after, and offer to ask first next time.
  const SEEN_MS = 1500;
  const CONFIRM_MS = 1200;
  const CONFIRM_POLL_MS = 100;

  // Was a warning on screen long enough to read before this send? (fast paste-and-Enter)
  function warningWasSeen() {
    if (!ui.isNoticeOpen() || ui.noticeKind() !== "warn") return false;
    return Date.now() - ui.noticeOpenedAt() >= SEEN_MS;
  }

  // Only say "Just sent", and record it, once the message really left. Some sites ignore an Enter pressed
  // too soon, Gemini among them, and a support widget can take its time, so the warning stays on screen
  // until it's clear. An empty box means it went, and "Just sent" takes the warning's place at once. Text
  // still there after CONFIRM_MS means it didn't, and the warning is refreshed in place. Closing it at Enter
  // and showing it again made it vanish for a second on a send that didn't go.
  function confirmSent(editor, results, tell = true) {
    const before = getText(editor).replace(/\s+/g, " ").trim();
    const started = Date.now();
    warnings = [];
    const check = safely(() => {
      const now = editor.isConnected ? getText(editor).replace(/\s+/g, " ").trim() : "";
      if (now && Date.now() - started < CONFIRM_MS) {
        setTimeout(check, CONFIRM_POLL_MS);
        return;
      }
      // Not sent: the box still holds the message, perhaps with more typed after it.
      if (now === before || (before && now.includes(before))) {
        scan(editor);
        return;
      }
      ui.closeNotice(); // the warning about what just went
      report(results, "allowed");
      allowEach(results);
      flagged.clear();
      newMessage();
      if (tell) justSent(results);
    });
    setTimeout(check, CONFIRM_POLL_MS);
  }

  // When "Leave it and send" answers a dialog that stopped a send, the message goes the same way it was
  // originally sent: the button or form the user used, or for Enter, the site's own send button near the
  // chat box, since a script click works on every site, and failing that, Enter again. If none of that
  // actually sends anything, the text stays in the box and the next real Enter goes through on its own, now
  // that its details are allowed.
  function sendAgain(via) {
    if (!via.isConnected || orphaned()) return;
    if (via instanceof HTMLFormElement) {
      via.requestSubmit();
      return;
    }
    if (via !== activeEditor) {
      via.click();
      return;
    }
    let area = via;
    for (let level = 0; level < 5 && area; level++) {
      area = area.parentElement || area.getRootNode().host;
      const button = area?.querySelector(SEND_BUTTON_SELECTOR);
      if (button && !button.disabled) {
        button.click();
        return;
      }
    }
    const key = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    for (const type of ["keydown", "keypress", "keyup"]) via.dispatchEvent(new KeyboardEvent(type, key));
  }

  function justSent(results) {
    if (orphaned()) return;
    const types = [...new Set(results.map((result) => result.id))];
    ui.tellJustSent(results, () => setResponse(types, "block"));
  }

  function block(event, why) {
    event.preventDefault();
    event.stopImmediatePropagation();
    console.info(LOG, "blocked send via", why);
    ui.shakeDialog();
  }

  function safely(handler) {
    return (event) => {
      if (retired) return; // a newer copy handles this page now
      try {
        handler(event);
      } catch (err) {
        console.error(LOG, "handler error", err);
      }
    };
  }

  // ---------- Typing and sending ----------

  // Capture-phase listeners on window run before the site's own handlers.
  // A page's own document.execCommand("insertText") fires an input event the browser marks trusted, with
  // nobody typing, though never a beforeinput. So an input event only counts right after a trusted
  // beforeinput, which every real edit fires first. Otherwise a page could type guesses by script and watch
  // for the warning.
  const REAL_EDIT_MS = 1000;
  let realEditAt = 0;
  const isBulkInput = (type) => /^insertFrom(?:Paste|Drop)/i.test(type || "");
  function textChange(before, after) {
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let beforeEnd = before.length;
    let afterEnd = after.length;
    while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
      beforeEnd--;
      afterEnd--;
    }
    return { at: start, removed: before.slice(start, beforeEnd), inserted: after.slice(start, afterEnd) };
  }
  function resetUserInput(editor) {
    userInputTexts.delete(editor);
    pendingUserEdits.delete(editor);
    enteredDetailsByEditor.delete(editor);
  }
  function applyUserEdit(editor, edit, after) {
    const delta = textChange(edit.before, after);
    let inserted = "";
    if (/^history(?:Undo|Redo)$/i.test(edit.inputType) && delta.inserted) inserted = delta.inserted;
    else if (edit.sourceText && delta.inserted) inserted = edit.sourceText;
    const current = userInputTexts.get(editor) || "";
    userInputTexts.set(editor, editSourceText(current, edit.before, delta.at, delta.removed, inserted));
    if (!after.length) resetUserInput(editor);
  }
  function noteTrustedBeforeInput(editor, event) {
    const before = getText(editor);
    syncPendingUserEdit(editor, before);
    const inputType = event.inputType || "";
    const paste = isBulkInput(inputType) ? pastedEditors.get(editor) : null;
    if (!before.length) resetUserInput(editor);
    // Typing into an empty box starts the next message, however the last one left: a send Clotr couldn't be
    // sure of (an unlabeled button), or the page emptying the box itself, as New chat does.
    if (!before.trim()) newMessage();
    const transferText = event.dataTransfer?.getData("text/plain") || "";
    const inserted = sourceInputText(inputType, event.data || transferText, paste?.text || transferText);
    const sourceText = /^insert.*Composition/i.test(inputType) ? null : inserted;
    pendingUserEdits.set(editor, { before, inputType, sourceText });
  }
  function noteTrustedInput(editor, event) {
    const after = getText(editor);
    const edit = pendingUserEdits.get(editor);
    if (!edit) return;
    pendingUserEdits.delete(editor);
    applyUserEdit(editor, { ...edit, inputType: event.inputType || edit.inputType }, after);
  }
  function syncPendingUserEdit(editor, after) {
    const edit = pendingUserEdits.get(editor);
    if (!edit) return;
    pendingUserEdits.delete(editor);
    applyUserEdit(editor, edit, after);
  }
  const onTyping = safely((event) => {
    let editor;
    if (event.type === "beforeinput" && event.isTrusted) {
      realEditAt = Date.now();
      if (isBulkInput(event.inputType) || everyday) {
        editor = qualifyingEditor(realTarget(event));
        if (editor && isBulkInput(event.inputType)) {
          const paste = pastedEditors.get(editor);
          const text = typeof event.data === "string" && event.data ? event.data : paste?.text || null;
          pastedEditors.set(editor, { ...paste, text });
        }
        if (editor) seedQuoteOrigins(editor); // before this edit lands
      }
    }
    if (event.type === "input" && Date.now() - realEditAt > REAL_EDIT_MS) return;
    if (isPaused() || globalThis.Clotr.editor.isEditing() || !byUser(event)) return;
    editor ??= qualifyingEditor(realTarget(event));
    if (!editor) return;
    if (event.type === "beforeinput") noteTrustedBeforeInput(editor, event);
    if (event.type === "input") noteTrustedInput(editor, event);
    activeEditor = editor;
    noteEditor();
    clearTimeout(scanTimer);
    scanTimer = setTimeout(
      safely(() => scanWhenReady(editor)),
      SCAN_DELAY_MS,
    );
  });
  window.addEventListener("input", onTyping, true);
  // Editors that cancel beforeinput and apply the edit themselves, Slate and CKEditor 5 do this, never fire
  // input. The scan still works, since it waits for typing to pause, so the edit has already landed by the
  // time it reads the text.
  window.addEventListener("beforeinput", onTyping, true);
  for (const type of ["paste", "drop"]) {
    window.addEventListener(
      type,
      safely((event) => {
        if (!event.isTrusted) return;
        const editor = qualifyingEditor(realTarget(event));
        if (!editor) return;
        const eventData = type === "paste" ? event.clipboardData : event.dataTransfer;
        const text = eventData?.getData("text/plain");
        if (text || !pastedEditors.has(editor)) {
          const paste = { text: text || null };
          pastedEditors.set(editor, paste);
          if (text) {
            const before = getText(editor);
            if (!before) resetUserInput(editor);
            pendingUserEdits.set(editor, {
              before,
              inputType: type === "paste" ? "insertFromPaste" : "insertFromDrop",
              sourceText: text,
            });
          }
          clearTimeout(scanTimer);
          scanTimer = setTimeout(
            safely(() => scanWhenReady(editor)),
            SCAN_DELAY_MS,
          );
        }
      }),
      true,
    );
  }

  // True while Enter is physically down, so its own check decides, not the new line it types.
  let enterDown = false;
  // A real Enter or a real click on something that could send is the evidence the submit check at the end
  // needs: when it happened, and what the chat box held at that moment.
  let armedAt = 0;
  let armedBox = null;
  let armedText = null;
  function armSubmit(editor) {
    armedAt = Date.now();
    try {
      armedBox = editor?.isConnected ? editor : null;
      armedText = armedBox ? getText(armedBox) : null;
    } catch (err) {
      armedAt = 0; // unarmed: a submit right after goes through unchecked; the key or click's own check still runs
      console.warn(LOG, "couldn't note the chat box for the send check", err);
    }
  }
  window.addEventListener(
    "keydown",
    safely((event) => {
      // Only real keys move this, or a page's made-up Enter could switch off the phone new-line check below.
      if (event.isTrusted) enterDown = event.key === "Enter";
      if (enterDown && event.isTrusted) armSubmit(qualifyingEditor(realTarget(event)) || activeEditor);
      if (event.key !== "Enter" || event.shiftKey || event.isComposing || !byUser(event)) return;
      const editor = qualifyingEditor(realTarget(event));
      if (!editor) return;
      activeEditor = editor;
      if (shouldBlock({ via: editor })) block(event, "Enter key");
    }),
    true,
  );
  window.addEventListener(
    "keyup",
    safely((event) => event.isTrusted && (enterDown = false)),
    true,
  );

  // Some phone keyboards never send a real Enter keydown, only the keyCode 229 placeholder, and just type
  // the new line directly. A phone chat built on an editor like ProseMirror treats that new line as if it
  // were Enter, on Android at least. So a new line typed without an Enter key counts as a send and gets
  // checked the same way Enter does. Shift+Enter and an actual Enter keydown never reach this listener.
  window.addEventListener(
    "beforeinput",
    safely((event) => {
      const newLine =
        event.inputType === "insertParagraph" ||
        event.inputType === "insertLineBreak" ||
        (event.inputType === "insertText" && /^\r?\n$/.test(event.data || ""));
      if (!newLine || enterDown || event.isComposing || !event.cancelable || !byUser(event)) return;
      if (globalThis.Clotr.editor.isEditing()) return;
      const editor = qualifyingEditor(realTarget(event));
      if (!editor) return;
      activeEditor = editor;
      if (shouldBlock({ via: editor })) block(event, "a phone keyboard's new line");
    }),
    true,
  );

  // Finds a send button with no "send" label at all, just an icon in a div the way DeepSeek does it: any
  // button close around the chat box whose label doesn't match one of the chat box's other tools.
  const NOT_SEND =
    /attach|upload|file|image|photo|camera|mic|voice|dictat|speak|record|model|mode|picker|select|switch|tool|plus|add|emoji|search|research|think|reason|canvas|setting|menu|more|option|stop|cancel|close|new|share|copy|edit|regenerat|retry|like|thumb|expand|collapse/i;
  function composerButton(target) {
    if (!activeEditor || !activeEditor.isConnected) return null;
    const button = target.closest('button, [role="button"]');
    if (!button || button === activeEditor || button.contains(activeEditor)) return null;
    const ariaLabel = button.getAttribute("aria-label") || "";
    const label = `${ariaLabel} ${button.getAttribute("title") || ""} ${button.textContent || ""}`;
    if (NOT_SEND.test(label)) return null;
    let area = activeEditor;
    for (let level = 0; level < 5 && area.parentElement; level++) {
      area = area.parentElement;
      if (area.contains(button)) return button;
    }
    return null;
  }

  window.addEventListener(
    "click",
    safely((event) => {
      const target = realTarget(event);
      if (!(target instanceof Element)) return;
      const sendButton = target.closest(SEND_BUTTON_SELECTOR);
      const otherButton = !sendButton && composerButton(target);
      if (event.isTrusted && (sendButton || otherButton)) armSubmit(activeEditor);
      if (!byUser(event)) return;
      if (sendButton) {
        if (shouldBlock({ via: sendButton })) block(event, "send button");
      } else if (otherButton && shouldBlock({ unsure: true, via: otherButton })) {
        block(event, "unlabeled button in the chat box");
      }
    }),
    true,
  );

  // ---------- Reply check: the AI mentions your own details that you didn't type here ----------

  // Checks only for your own vault details, matched by fingerprint, and only in text that shows up within
  // 90 seconds of you sending, so an old conversation loading back up never counts. It never flags anything
  // you typed yourself on this page, and each detail only ever gets flagged once. There's one check per
  // message you send, after the reply has gone quiet, because the page controls what appears and more
  // frequent checks would let it test guess after guess against your vault. Results stay in Clotr's UI and
  // local history.
  const REPLY_WINDOW_MS = 90000;
  const REPLY_QUIET_MS = 3000;
  const typedHere = new Set(); // fingerprints of everything detected in the chat box on this page
  const mentioned = new Set(); // fingerprints already pointed out
  const replyNodes = new Set();
  // The Bandage chat the message was sent in: its labels are marked only while it's still current.
  let replyChat = null;
  let replyWindowUntil = 0;
  let replyTimer = null;
  let replyObserver = null;
  let replyChecked = false; // this message's reply check is done

  // These sets live only in this page's memory and are never stored. The single-round fingerprint keeps
  // checking a long reply from holding the tab for seconds.
  const fpOf = (result, match) => (saltValue ? fingerprint(saltValue, result.id, match) : null);
  function personSourceFingerprints(editor) {
    const text = userInputTexts.get(editor) || "";
    if (!text || !saltValue) return new Set();
    const found = detect(text);
    const matches = new Set();
    for (const result of found) {
      for (const match of result.matches) {
        matches.add(`${result.id}\0${fingerprint(saltValue, result.id, match)}`);
      }
    }
    return matches;
  }

  function noteTyped(results, editor) {
    let entered = enteredDetailsByEditor.get(editor);
    if (!entered) enteredDetailsByEditor.set(editor, (entered = new Set()));
    for (const result of results) {
      for (const match of result.matches) {
        const typedFingerprint = fpOf(result, match);
        if (!typedFingerprint) continue;
        typedHere.add(typedFingerprint);
        entered.add(`${result.id}\0${typedFingerprint}`);
      }
    }
  }

  // One of your own words, or a vault value you asked to protect.
  function isOwn(result, match) {
    if (OWN_WORD_TYPES.has(result.id)) return true;
    return vaultMode(result.id, match) !== null && vaultMode(result.id, match) !== "allow";
  }

  function openReplyWindow() {
    const wantsReplyCheck = replyCheck && saltValue && vaultEntries.length;
    const wantsBandage = bandageOn() && bandageChat().byLabel.size;
    if (!wantsReplyCheck && !wantsBandage) return;
    replyChat = wantsBandage ? bandageChat() : null;
    replyWindowUntil = Date.now() + REPLY_WINDOW_MS;
    replyChecked = false;
    if (replyObserver || !document.body) return;
    replyObserver = new MutationObserver(noteReplyNodes);
    replyObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function noteReplyNodes(records) {
    if (Date.now() > replyWindowUntil) {
      replyObserver.disconnect();
      replyObserver = null;
      replyNodes.clear();
      return;
    }
    for (const record of records) {
      const nodes = record.type === "characterData" ? [record.target.parentElement] : [...record.addedNodes];
      for (const node of nodes) {
        if (node && replyNodes.size < 500) replyNodes.add(node.nodeType === 3 ? node.parentElement : node);
      }
    }
    clearTimeout(replyTimer);
    replyTimer = setTimeout(safely(checkReply), REPLY_QUIET_MS); // streaming: wait for a pause
  }

  function closeReplyWindow() {
    replyWindowUntil = 0;
    replyObserver?.disconnect();
    replyObserver = null;
  }

  function validReplyNode(node) {
    if (!node?.isConnected) return false;
    if (activeEditor && (node === activeEditor || node.contains(activeEditor) || activeEditor.contains(node))) {
      return false;
    }
    return !node.closest?.("textarea, input, [contenteditable='true'], [contenteditable='']");
  }

  function checkReply() {
    if (isPaused() || health.uiRemoved) return;
    const nodes = [...replyNodes].filter(validReplyNode);
    replyNodes.clear();
    const labelsToFind = bandageOn() && replyChat === bandageChat() && replyChat.byLabel.size > 0;
    if (labelsToFind) bandageMarkLabels(nodes, replyChat);
    if (!replyCheck || replyChecked) {
      if (!labelsToFind) closeReplyWindow();
      return;
    }
    let text = "";
    for (const node of nodes) {
      text += `${node.innerText || node.textContent || ""}\n`;
      if (text.length > 100000) break;
    }
    if (!text.trim()) return; // nothing to read yet: keep waiting for the answer
    replyChecked = true;
    if (!labelsToFind) closeReplyWindow();
    const own = filterMatches(splitOwnIds(detect(text)), (result, match) => {
      const replyFingerprint = fpOf(result, match);
      if (!replyFingerprint) return false;
      if (typedHere.has(replyFingerprint) || mentioned.has(replyFingerprint)) return false;
      return isOwn(result, match);
    });
    if (!own.length) return;
    for (const result of own) {
      for (const match of result.matches) mentioned.add(fpOf(result, match));
    }
    // Kind and fingerprint only, for the mind map, recorded even when a warning has priority.
    report(own, "mentioned");
  }

  // ---------- The command check: a copied "paste this command" trick ----------

  // A page shows a fake "verify you're human" step, puts a command on the clipboard, and tells the person to
  // press Win+R, paste it, and run it. Microsoft calls this ClickFix, and it now shows up in AI chats too.
  // Clotr looks only at what the person copies, right at the moment they copy it: the copied text and the
  // message it came from, checked once, only on the person's own action. Nothing can run until it's
  // actually pasted somewhere. The copy itself is never stopped or changed, and nothing about it gets
  // stored, counted, or logged outside this function. This never runs on email and chat apps or on Clotr's
  // own pages. commands.js decides whether something looks like a trick; this just watches for copies and
  // shows the note.
  const MAX_AROUND = 4000;
  // Copied commands already pointed out on this page (in memory only, bounded, never stored).
  const noted = new Set();

  // Anything Clotr itself drew on the page. A copy from inside one of its own boxes isn't the person
  // copying a command.
  function inOwnUI(node) {
    for (let element = node instanceof Element ? node : node?.parentElement; element; element = element.parentElement) {
      if (/^CLOTR-/.test(element.nodeName)) return true;
    }
    return false;
  }

  // A copy made inside the chat box or any editable field is the person's own text: skip it.
  function inEditable(node) {
    for (let element = node instanceof Element ? node : node?.parentElement; element; element = element.parentElement) {
      if (element.isContentEditable) return true;
      if (element.nodeName === "TEXTAREA" || element.nodeName === "INPUT") return true;
    }
    return false;
  }

  // Finds the message a copy came from, using the nearest message container's text, so the instruction
  // sitting beside a code block gets read without reaching into other messages. AI chats usually wrap each
  // turn in one of these containers. Without one, it climbs up a short, bounded distance and stops before
  // any ancestor that holds a second code block, since that would mean another message. Either way the
  // result is capped at MAX_AROUND.
  const MESSAGE_CONTAINER =
    "[data-message-author-role],[data-message-id],[data-testid*='message' i],[data-testid*='conversation-turn' i],article,li,[role='listitem'],[role='article']";
  function messageAround(node) {
    const start = node instanceof Element ? node : node?.parentElement;
    if (!start) return "";
    const container = start.closest?.(MESSAGE_CONTAINER);
    if (container) return (container.textContent || "").slice(0, MAX_AROUND);
    let best = start.textContent || "";
    for (let element = start.parentElement, level = 0; element && level < 6; element = element.parentElement, level++) {
      // Reached a block holding another message's code.
      if ((element.querySelectorAll?.("pre, code")?.length || 0) > 1) break;
      const text = element.textContent || "";
      if (text.length > MAX_AROUND) break;
      best = text;
    }
    return best.slice(0, MAX_AROUND);
  }

  // Finds the page's own Copy button beside a code block, which is how AI chats usually offer commands. A
  // page script that writes to the clipboard directly fires no copy event under the W3C spec, so watching
  // clicks is the only way to see those copies.
  const COPY_NAMES = /^(copy|copy code|copiar|copiar c[oó]digo)$/i;
  function copyButton(node) {
    for (let element = node instanceof Element ? node : node?.parentElement; element; element = element.parentElement) {
      if (element.nodeName !== "BUTTON" && element.getAttribute?.("role") !== "button") continue;
      const ariaLabel = element.getAttribute("aria-label");
      const label = element.textContent || ariaLabel || element.getAttribute("title") || "";
      if (COPY_NAMES.test(label.trim())) return element;
    }
    return null;
  }

  // The nearest code block to a Copy button: a <pre> or <code>, at most four levels up.
  function codeNear(button) {
    for (let element = button, level = 0; element && level < 5; element = element.parentElement, level++) {
      if (element.nodeName === "PRE" || element.nodeName === "CODE") return element;
      const found = element.querySelector?.("pre, code");
      if (found) return found;
    }
    return null;
  }

  // Whether the command check runs on this page right now.
  function commandCheckOn() {
    // Held back in this build: commands.js isn't even in the package then.
    if (!FEATURES.commandcheck || !commandCheck || everyday) return false;
    return !isPaused() && !retired && !orphaned() && settingsLoaded;
  }

  // A warning about the person's own details has priority over the command note.
  function otherWarningShowing() {
    if (ui.isDialogOpen()) return true;
    return ui.isNoticeOpen() && ui.noticeKind() !== "offer" && ui.noticeKind() !== "command";
  }

  function checkCopiedCommand(copied, source) {
    if (!commandCheckOn()) return;
    if (typeof copied !== "string" || !copied.trim() || inOwnUI(source)) return;
    if (otherWarningShowing()) return;
    const trick = globalThis.Clotr.commandTrick(copied, messageAround(source));
    if (!trick || noted.has(copied)) return;
    if (noted.size > 50) noted.clear();
    noted.add(copied);
    // The shape only, never the command.
    console.info(LOG, "a copied command looks like a paste-a-command trick", trick.shape);
    ui.tellCommandCopied(trick.shape, {
      // Clearing the clipboard uses this click's user gesture (no permission). Returns whether it worked, for
      // the note.
      clear: () =>
        navigator.clipboard.writeText("").then(
          () => true,
          () => false,
        ),
    });
  }

  window.addEventListener(
    "copy",
    safely((event) => {
      const target = realTarget(event);
      if (inEditable(target)) return; // the person's own text, not a copied command
      const selection = window.getSelection?.();
      const copied = selection ? selection.toString() : "";
      const source = selection?.anchorNode || target;
      checkCopiedCommand(copied, source);
    }),
    true,
  );

  window.addEventListener(
    "click",
    safely((event) => {
      const button = copyButton(realTarget(event));
      if (!button) return;
      const code = codeNear(button);
      if (code) checkCopiedCommand(code.innerText || code.textContent || "", code);
    }),
    true,
  );

  // ---------- Bandage step 2: hover a label in the AI's answer to see the real detail ----------

  // The AI's page itself never gets changed, since rewriting a reply's text under a site's own framework,
  // React and the like, can break the chat outright. Instead, content.js finds each known label with a live
  // Range, and on-websites/warning-ui.js lays its own invisible, focusable hotspot over it, with a small
  // bubble that shows the real detail on hover. The label-to-detail map is just the in-memory one built in step 1,
  // bandageChat().byLabel, so nothing new gets stored here.
  const LABEL_RE = /\[[^[\]]{1,60}\]/g;

  function bandageMarkLabels(nodes, chat) {
    if (retired || !chat.byLabel.size) return;
    for (const root of nodes) {
      try {
        bandageFindLabels(root, chat);
      } catch (err) {
        console.warn(LOG, "Bandage couldn't look for labels in a reply", err);
      }
    }
    if (ui.hasSpots()) ui.placeSpots();
  }

  // Text nobody actually sees, like a screen-reader-only copy of a message in a 1-pixel clipped box, or
  // anything else hidden outright. A hotspot placed there would just draw an underline over empty page.
  function unseenText(elm) {
    let element = elm;
    for (let level = 0; element && element !== document.body && level < 6; level++) {
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || style.opacity === "0") return true;
      if ((style.clip && style.clip !== "auto") || /inset\(50%/.test(style.clipPath || "")) return true;
      const box = element.getBoundingClientRect();
      if ((box.width <= 1 || box.height <= 1) && style.overflow !== "visible") return true;
      element = element.parentElement;
    }
    return false;
  }

  function bandageFindLabels(root, chat) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let textNode = walker.nextNode(); textNode; textNode = walker.nextNode()) {
      const text = textNode.nodeValue;
      if (!text || !text.includes("[")) continue;
      if (unseenText(textNode.parentElement)) continue;
      LABEL_RE.lastIndex = 0;
      for (let found = LABEL_RE.exec(text); found; found = LABEL_RE.exec(text)) {
        if (!chat.byLabel.has(found[0]) || ui.hasSpot(textNode, found.index)) continue;
        ui.addSpot(textNode, found.index, found[0], root, chat);
      }
    }
  }

  // Returns the answer's text with every label's real detail swapped back in, using the chat the answer
  // belongs to. This is only for the clipboard, never written back to the page.
  function bandageRealText(root, chat) {
    return (root.textContent || "").replace(LABEL_RE, (label) => chat?.byLabel.get(label) ?? label);
  }

  // ---------- Attached files ----------

  // on-websites/attached-files.js reads text files, PDFs and Office documents, with hard caps (hostile files).

  // Several files dropped at once get one notice that names each file with something in it. If someone
  // drops hundreds of files, only the first MAX_FILES get read, each one capped, and the rest pass through
  // unchecked.
  const MAX_FILES = 50;

  // Results for the same kind of data, from different files, as one entry per kind.
  function mergeResults(a, b) {
    const out = a.map((result) => ({ ...result, matches: [...result.matches] }));
    for (const result of b) {
      const same = out.find((kept) => kept.id === result.id);
      if (!same) {
        out.push({ ...result, matches: [...result.matches] });
        continue;
      }
      for (const match of result.matches) same.matches.push(match);
    }
    return out;
  }

  // Clotr can't read the words inside a picture. The first time someone attaches a picture on an AI site
  // and nothing else in the drop triggered a warning, a short note says so, once per site. It waits for a
  // better time, leaving the site unmarked, if a warning, a dialog, or another note is already open, if
  // this frame doesn't know its settings yet, or if this is an orphaned copy left behind by an update. It
  // never runs on email and chat apps, since people there can already see the picture themselves, or while
  // Clotr is paused. Only the site's name gets kept, and only by the background, taken from this frame's
  // own address.
  function notePictures() {
    if (pictureNoted || everyday || !settingsLoaded || isPaused() || retired || orphaned()) return;
    if (ui.isDialogOpen() || ui.isNoticeOpen()) return;
    pictureNoted = true;
    message({ type: "clotr:pictureNoted" }).catch(() => {});
    ui.tellCantReadPictures();
  }

  // Reads what an attached file holds, in detect()'s shape, plus its length in lines: either a document's
  // actual text, or just a picture's name when there's nothing else to go on. The `picture` field is
  // "photo" for an actual picture, or "scan" for a PDF with no readable text, usually one with a picture
  // scanned into it, where the file name is all there is to check. Returns null when there's nothing Clotr
  // can read in the file at all. A document that can't be read, or doesn't finish in time, gets added to
  // `unchecked` by readChecked instead.
  async function readFindings(file, unchecked) {
    if (isPicture(file)) return { all: await readPicture(file), lines: 0, picture: "photo" };
    // null: not a kind Clotr reads, unreadable or too slow (fail open).
    const text = await readChecked(file, unchecked);
    if (!text?.trim()) {
      const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
      if (!isPdf) return null;
      return { all: namedDocument(file), lines: 0, picture: "scan" };
    }
    // splitOwnIds builds a new array, which doesn't carry detect()'s truncated flag along, so that's read
    // here.
    const raw = detect(text);
    const all = splitOwnIds(raw);
    if (raw.truncated) all.truncated = true;
    return { all, lines: text.split("\n").length, picture: false };
  }

  // Checks files the person attached, and warns about what's in them.
  async function scanFiles(files) {
    if (isPaused()) return;
    const list = [...(files || [])];
    if (list.length > MAX_FILES) {
      console.info(LOG, "checking the first", MAX_FILES, "of", list.length, "attached files");
    }
    // While these are read, a send that they could hold waits for them (waitForFiles).
    const reading = { names: list.slice(0, MAX_FILES).map((file) => file.name), late: false };
    fileReads.add(reading);
    const drop = newDropFindings();
    try {
      for (const file of list.slice(0, MAX_FILES)) {
        if (isPicture(file)) drop.pictures++; // its words can't be read
        const read = await readFindings(file, drop.unchecked);
        if (read) addFileFindings(file, read, drop, reading);
      }
      if (!drop.found.length) {
        noteNothingFound(drop);
        return;
      }
      warnAboutFiles(drop);
    } finally {
      fileReads.delete(reading);
      fileReadEnded();
    }
  }

  // What one drop of files holds, as scanFiles reads them in turn.
  function newDropFindings() {
    return {
      names: [],
      unchecked: [],
      found: [],
      lines: 0,
      pictures: 0,
      picture: false, // "photo" or "scan": a picture is among the files with something found
      truncated: false, // a file's own text was too long for detect() to check all the way through
      held: false, // a file waits for an answer at send, so the drop isn't "nothing found"
      placeFile: null, // the one picture file, kept only when it alone carries a found place
    };
  }

  // Adds what one file holds to the drop: counted quietly, held for an answer at send, or warned about.
  function addFileFindings(file, read, drop, reading) {
    const { all } = read;
    if (all.truncated) drop.truncated = true;
    const silenced = filterMatches(all, (result, match) => respFor(result, match) === "log");
    if (silenced.length) report(silenced, "suppressed");
    const hits = filterMatches(all, (result, match) => respFor(result, match) !== "log" && !allowedValues.has(match));
    if (!hits.length) return;
    // Only the file's extension, since a file name can be personal.
    const extension = (file.name.match(/\.\w+$/) || [""])[0];
    console.info(
      LOG,
      "attached file",
      extension,
      "contains",
      hits.map((result) => result.id),
    );
    // Something inside it is set to Ask before sending, so the whole file waits for an answer at the next
    // send attempt. A picture gets its own separate note instead, since whatever's found in a picture never
    // gets shown, not even masked.
    if (holdsSend(hits) && !read.picture && !reading.late && !orphaned()) {
      holdFile(file.name, hits);
      drop.held = true;
      return;
    }
    drop.names.push(file.name);
    drop.lines += read.lines;
    drop.picture ||= read.picture;
    drop.found = mergeResults(drop.found, hits);
    if (read.picture === "photo" && hits.some((result) => result.id === "photo_location")) drop.placeFile = file;
  }

  // One note at most, for the whole drop, and only into an empty corner. A file that couldn't be read comes
  // first, then a check cut short, then the picture note, which waits for another time. A held file gets its
  // question at send instead.
  function noteNothingFound(drop) {
    if (drop.unchecked.length) tellUnchecked(drop.unchecked);
    if (drop.truncated && !drop.held) tellFileTruncated();
    if (drop.pictures) notePictures();
  }

  function warnAboutFiles(drop) {
    const { found, names, lines, picture, truncated } = drop;
    fileWarnings = mergeResults(fileWarnings, found); // an earlier file not yet acknowledged stays counted
    if (ui.isDialogOpen()) return;
    // "Remove the place" only ever applies to exactly one attached file. With more than one, names.length is
    // past 1 and placeFile is dropped below regardless of which file it was found in.
    const single = names.length === 1;
    const file = single
      ? { name: names[0], lines, picture }
      : { name: quoted(names), lines, count: names.length, picture };
    warn(found, file, truncated, single ? drop.placeFile : null);
  }

  // ---------- Files held for Ask before sending ----------

  // An attached file holding a kind set to Ask before sending waits for the person's answer at the next
  // send attempt, the same as a typed detail would. Most sites upload a file as soon as it's attached,
  // though, so holding the message can't actually take the file back. The dialog explains that and asks
  // the person to remove it themselves. What was found and the files' names stay only in this page's
  // memory, until the person answers or the message goes out. Events still get recorded as kind and
  // fingerprint, just like for typed text.
  const SCAN_WAIT_MS = 3000; // a send made while a file is still being read waits this long for it
  const READ_CEILING_MS = 20000; // a read that takes longer counts as not checked
  let fileHold = null; // { results, names, asked }: what attached files hold that waits for an answer
  // Files being read: { names, late } (late: the message went without waiting for them).
  const fileReads = new Set();
  let fileWait = null; // a send waiting for files still being read: { via, reading, timer, asking }
  // An organization's policy can ask before sending for some kind. In that case, a held file's question
  // says the organization is the one asking, and a file still being read after SCAN_WAIT_MS turns into a
  // question too, never a silent send.
  let teamHold = false;
  // A policy can also widen the file hold itself, past kinds set to Ask before sending. With holdFiles on,
  // any finding in a file (short of Just count, already filtered out of hits) holds it the same way.
  let holdFiles = false;

  // Something is set to Ask before sending here, so a file could hold a message. holdFiles widens this past
  // that: with it on, anything a file holds (hits already excludes Just count) could end up holding the
  // send.
  function couldHoldFiles() {
    if (holdFiles) return true;
    return siteMode ? siteMode === "block" : Object.values(responses).includes("block");
  }

  function holdsSend(hits) {
    if (holdFiles) return true;
    return hits.some((result) => result.matches.some((match) => respFor(result, match) === "block"));
  }

  // “a.pdf”, “b.txt”, “c.csv” and 2 more
  function quoted(names) {
    const shown = names
      .slice(0, 3)
      .map((name) => `“${name}”`)
      .join(", ");
    if (names.length <= 3) return shown;
    return `${shown} ${msg("andMore", "and $1 more", names.length - 3)}`;
  }

  // Returns the text of one attached file, or null. A read that throws, takes longer than READ_CEILING_MS,
  // or can't read a file of a kind Clotr reads (locked, damaged or past its size limit) gets listed in
  // `unchecked` and counts as nothing found, so a message never gets held waiting for it. A PDF with no text
  // layer isn't one of those: its name is still checked (readFindings).
  async function readChecked(file, unchecked) {
    let timer = 0;
    try {
      const tooSlow = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("too slow")), READ_CEILING_MS);
      });
      // Looked up at each read, so a test can stand in a slow or broken reader.
      const read = await Promise.race([globalThis.Clotr.readAttachmentDetailed(file), tooSlow]);
      if ((read.reason && read.reason !== "scan") || globalThis.Clotr.overReadLimit(file)) {
        throw new Error("not readable");
      }
      return read.text;
    } catch {
      const kind = (file.name.match(/\.\w+$/) || [""])[0];
      console.info(LOG, "couldn't check an attached file", kind); // the kind of file only, never its name
      unchecked.push(file.name);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // A file holding something set to Ask before sending joins the set of held files, with the same file
  // added twice still only counting once. Adding a new one brings the first question back up again.
  function holdFile(name, hits) {
    const results = mergeResults(fileHold?.results || [], hits).map((result) => ({
      ...result,
      matches: [...new Set(result.matches)],
    }));
    const names = (fileHold?.names || []).filter((held) => held !== name).concat(name);
    fileHold = { results, names, asked: false };
  }

  // The message went out, so whatever was held went out with it. A file still being read just gets noted
  // once it finishes.
  function filesWentOut() {
    fileHold = null;
    for (const read of fileReads) read.late = true;
  }

  function dropFileHold() {
    filesWentOut();
    if (fileWait) endFileWait(fileWait);
  }

  // Holds a send that has files attached, either because a file is already waiting for an answer, or
  // because one is still being read and could end up holding it. This never applies to a button that might
  // not even be a send, to an orphaned copy, or anywhere the page has removed Clotr's dialog.
  function holdForFiles(via, unsure = false) {
    if (unsure || orphaned() || isPaused() || health.uiRemoved) return false;
    if (fileWait) {
      fileWait.via = via || fileWait.via; // pressed again while waiting: the same message
      return true;
    }
    if (fileHold) {
      askAboutFiles(via);
      return true;
    }
    const reading = [...fileReads].filter((read) => !read.late);
    if (!reading.length || !(couldHoldFiles() || reading.some((read) => read.place))) return false;
    waitForFiles(via, reading);
    return true;
  }

  // Waits up to SCAN_WAIT_MS for the files still being read, showing a small note in the corner meanwhile.
  // After that, it asks the question if one of them holds something, or lets the message go the way it
  // was originally sent.
  function waitForFiles(via, reading) {
    const wait = { via, reading, timer: 0 };
    fileWait = wait;
    const names = reading.flatMap((read) => read.names);
    ui.showChecking(quoted(names), names.length);
    console.info(LOG, "a send waits for an attached file being checked");
    wait.timer = setTimeout(
      safely(() => fileWaitTimedOut(wait)),
      SCAN_WAIT_MS,
    );
  }

  function endFileWait(wait) {
    clearTimeout(wait.timer);
    if (fileWait === wait) fileWait = null;
    ui.closeChecking();
    if (wait.asking && ui.isDialogOpen() && ui.dialogKind() === "wait") ui.closeDialog();
    // A turn later, so a question opened as the wait ends is already up and the owed notice stays off.
    if (truncatedOwed) {
      truncatedOwed = false;
      setTimeout(safely(tellFileTruncated), 0);
    }
  }

  // A file just finished reading. If a send was waiting only on files that are now read, it goes on.
  function fileReadEnded() {
    const wait = fileWait;
    if (!wait || wait.reading.some((read) => fileReads.has(read))) return;
    endFileWait(wait);
    if (fileHold && !orphaned() && !health.uiRemoved) askAboutFiles(wait.via);
    else if (wait.via) {
      setTimeout(
        safely(() => sendAgain(wait.via)),
        0,
      );
    }
  }

  // The files took too long to check. The message goes anyway, and whatever they find later just gets
  // noted.
  function fileWaitTimedOut(wait) {
    if (fileWait !== wait) return;
    if ((teamHold || holdFiles) && !orphaned() && !health.uiRemoved) {
      askStillChecking(wait);
      return;
    }
    for (const read of wait.reading) read.late = true;
    endFileWait(wait);
    console.info(LOG, "an attached file took too long to check; the message goes");
    if (wait.via) sendAgain(wait.via);
  }

  // Under an organization's policy, a file still being read after SCAN_WAIT_MS turns into a question
  // instead of just a wait. Wait for the check (Enter) keeps waiting, with the corner note still up. Send
  // now sends without waiting, and whatever the file turns out to hold just gets noted afterward. Esc goes
  // back to the message, and the next send attempt asks the same question again. If the read finishes
  // while this question is still open, the file's own question takes over, or the message just goes if
  // nothing turned up, through fileReadEnded. A read never takes longer than READ_CEILING_MS, so the wait
  // always ends one way or another.
  function askStillChecking(wait) {
    wait.asking = true;
    ui.closeChecking();
    const names = wait.reading.flatMap((read) => read.names);
    ui.showFileWait(quoted(names), names.length, {
      wait: () => {
        ui.closeDialog();
        wait.asking = false;
        if (fileWait === wait) ui.showChecking(quoted(names), names.length);
      },
      now: () => {
        for (const read of wait.reading) read.late = true;
        endFileWait(wait);
        ui.closeDialog();
        console.info(LOG, "user sent without waiting for an attached file's check");
        if (wait.via) {
          setTimeout(
            safely(() => sendAgain(wait.via)),
            0,
          );
        }
      },
      back: () => {
        endFileWait(wait);
        ui.closeDialog();
        focusChatBox();
      },
    });
  }

  // Asks about the held files. The first time, it says "This file looks private" with a Go back to remove
  // it option; a later send instead asks "Is the file off?".
  function askAboutFiles(via) {
    const hold = fileHold;
    ui.showFileHold(
      hold.results,
      {
        name: quoted(hold.names),
        names: hold.names,
        count: hold.names.length,
        second: hold.asked,
        team: teamHold || holdFiles,
      },
      {
        send: () => answerFiles(hold, false, via),
        off: () => answerFiles(hold, true, via),
        back: () => {
          ui.closeDialog();
          hold.asked = true;
          focusChatBox();
        },
      },
    );
  }

  // Either Send with the file, counted as allowed, or It's off, send, counted as taken out by hand. Either
  // way, the message goes out the same way it was originally sent.
  function answerFiles(hold, off, via) {
    ui.closeDialog();
    if (fileHold === hold) fileHold = null;
    report(hold.results, off ? "redacted" : "allowed");
    if (!off) {
      allowEach(hold.results);
      noteIgnored(hold.results);
    }
    console.info(
      LOG,
      off ? "user took the file off" : "user sent the file",
      hold.results.map((result) => result.id),
    );
    if (via) {
      setTimeout(
        safely(() => sendAgain(via)),
        0,
      );
    } else focusChatBox();
  }

  // Back to writing: the chat box Clotr last saw, or the one on the page (a file can be sent before
  // anything's typed).
  function focusChatBox() {
    const box = activeEditor?.isConnected ? activeEditor : findChatBox();
    box?.focus();
  }

  // A file's check gave up partway with nothing found: silence would read as "all clear", so the
  // typed-text notice says so, unless something else already holds the corner. Clotr's own "Checking your
  // file" note closes in a moment, so the notice waits for it (endFileWait) instead of being dropped.
  let truncatedOwed = false;
  function tellFileTruncated() {
    if (ui.noticeKind() === "checking") {
      truncatedOwed = true;
      return;
    }
    if (orphaned() || ui.isDialogOpen() || ui.isNoticeOpen()) return;
    ui.tellTruncated();
  }

  // A file Clotr couldn't read: said plainly where a file could have held the message.
  function tellUnchecked(names) {
    if (orphaned() || !couldHoldFiles()) return;
    ui.tellFileUnchecked(quoted(names), names.length);
  }

  // ---------- Files picked, dropped or pasted ----------

  // A page can't fake `isTrusted`, so that's enough to know a person really picked, dropped or pasted the
  // file. Nothing here runs for files a page added on its own.
  // A real pick is read when the browser's own input event fires, before change. Clotr's listener runs
  // before any the page adds, so a page can't swap its own guess files into the person's pick in between.
  // Without that input event (a browser that skips it), the input's files at change are what gets checked,
  // as before.
  // Pictures Clotr can take a place out of stop here (holdForPlaces) and reach the page a moment later. The
  // input event is held with its change, so the page sees both together, the way a pick arrives.
  const pickedFiles = new WeakMap();
  const heldInputs = new WeakSet();
  const scanned = (files) => scanFiles(files).catch((err) => console.warn(LOG, "file scan failed", err));
  const isFileInput = (target) => target instanceof HTMLInputElement && target.type === "file";
  window.addEventListener(
    "input",
    safely((event) => {
      const target = realTarget(event);
      if (!event.isTrusted || !isFileInput(target)) return;
      const files = [...(target.files || [])];
      pickedFiles.set(target, files);
      if (holdsPictures(files, "input")) {
        heldInputs.add(target);
        event.stopImmediatePropagation();
      }
    }),
    true,
  );
  window.addEventListener(
    "change",
    safely((event) => {
      const target = realTarget(event);
      if (!event.isTrusted || !isFileInput(target)) return;
      const files = pickedFiles.get(target) || [...(target.files || [])];
      pickedFiles.delete(target);
      const inputHeld = heldInputs.delete(target);
      if (inputHeld || holdsPictures(files, "input")) {
        event.stopImmediatePropagation();
        holdForPlaces(files, "input", (given) => handBackToInput(target, given, inputHeld));
      } else scanned(files);
    }),
    true,
  );
  // A drop or paste is read while it's still being dispatched (its data can't be read afterwards), and only
  // stops once that copy is safely made. A drop is only held where the page itself took the drag (it
  // cancelled the last dragover). Anywhere else the browser's own handling of the drop is what the person
  // would get.
  let lastDragover = null;
  window.addEventListener(
    "dragover",
    (event) => {
      if (event.isTrusted) lastDragover = event;
    },
    true,
  );
  function onFileEvent(type, dataOf) {
    return safely((event) => {
      const data = dataOf(event);
      if (!event.isTrusted || !data?.files?.length) return;
      const files = [...data.files];
      const pageTakes = type !== "drop" || lastDragover?.defaultPrevented === true;
      let copy = null;
      if (pageTakes && holdsPictures(files, type)) {
        try {
          copy = eventCopy(event, data);
        } catch (err) {
          console.warn(LOG, `couldn't hold a ${type}`, err);
        }
      }
      if (!copy) {
        scanned(files);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      let first = true; // the paste's own text goes back once, with the first hand-back
      holdForPlaces(files, type, (given) => {
        const got = handBackAsEvent(type, copy, given, first);
        first = false;
        return got;
      });
    });
  }
  window.addEventListener(
    "drop",
    onFileEvent("drop", (event) => event.dataTransfer),
    true,
  );
  window.addEventListener(
    "paste",
    onFileEvent("paste", (event) => event.clipboardData),
    true,
  );

  // ---------- Messages from the background ----------

  // The background asks before an update reload. Only a frame currently showing a dialog or a warning
  // answers back. If none does, the reload goes ahead.
  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request?.type === "clotr:busy?" && busyHere()) sendResponse(true);
    if (request?.type === "clotr:focusNotice" && IS_TOP) ui.focusNotice();
    if (request?.type === "clotr:settingsChanged" && !retired) loadSettings();
    if (request?.type === "clotr:showChatBox" && IS_TOP && !retired) {
      try {
        sendResponse(showChatBox());
      } catch (err) {
        console.warn(LOG, "couldn't show the chat box", err);
        sendResponse({ found: false });
      }
    }
    // Still here after an in-page navigation: tell the background again.
    if (request?.type === "clotr:ping" && IS_TOP && !retired) {
      sendResponse({ alive: true, paused: isPaused(), ...health });
    }
    return false;
  });

  // A dialog, or a warning other than an offer, is open: an update waits for it.
  function busyHere() {
    if (ui.isDialogOpen()) return true;
    return ui.isNoticeOpen() && ui.noticeKind() !== "offer";
  }

  // ---------- A form's submit ----------

  // How long a real Enter or send-button click counts as "just before" a submit.
  const TRUSTED_SUBMIT_WINDOW_MS = 1000;

  // The browser marks a `submit` event trusted even when a page script starts it with form.requestSubmit(),
  // so isTrusted alone can't prove a person sent this one. A real Enter or a real click on a send-like
  // button fires in the same turn as the native submit that follows it, so requiring one close enough closes
  // that gap without holding up a genuine send. The box must also still hold what it held at that moment. A
  // page could otherwise swap its own guesses in right after a real key or click, submit, and put the text
  // back, testing them against the vault. When the text changed in between, or nobody acted at all, the
  // submit goes through unchecked. That's intended: the text is the page's own by then, and the person's
  // was already checked at their Enter or click.
  function trustedSubmit() {
    if (Date.now() - armedAt >= TRUSTED_SUBMIT_WINDOW_MS) return false;
    const box = activeEditor?.isConnected ? activeEditor : null;
    return box === armedBox && (box ? getText(box) === armedText : true);
  }

  window.addEventListener(
    "submit",
    safely((event) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (trustedSubmit() && shouldBlock({ via: form })) block(event, "form submit");
    }),
    true,
  );
})();
