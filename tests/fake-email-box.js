// A small fake page for running the real Cover it of on-websites/content.js in Node. It cuts the named
// functions out of content.js's source and runs them with the real engine and on-websites/chat-box.js.
// Not a browser:
// - nodes are plain objects: text, elements with an id, a class and a type, and nothing else;
// - selectors answer only the shapes content.js asks for (".a", "tag[attr='v']", '[attr*="v" i]');
// - innerText follows the HTML spec's line breaks (two around a <p>, one around other blocks, one for <br>);
// - insertText deletes the selected text, across nodes if need be, and types the new text at its start;
// - the warning, the log and the scan after a cover are stand-ins that only record what they were given.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

require("./load-engine.js")("rules", "detect");
require("../extension/on-websites/chat-box.js");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "extension", "on-websites", "content.js"), "utf8");

// ---------- Nodes ----------

const BLOCKS = new Set(["ADDRESS", "ARTICLE", "BLOCKQUOTE", "DIV", "LI", "OL", "P", "PRE", "SECTION", "TABLE", "TR"]);

class Text {
  constructor(value) {
    this.nodeType = 3;
    this.nodeName = "#text";
    this.nodeValue = value;
    this.parentNode = null;
  }
  get textContent() {
    return this.nodeValue;
  }
  get nextSibling() {
    return sibling(this, 1);
  }
  get previousSibling() {
    return sibling(this, -1);
  }
}

class Element {
  constructor(tag, attrs = {}, children = []) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
    this.attrs = attrs;
    this.id = attrs.id || "";
    this.childNodes = [];
    this.parentNode = null;
    this.editable = Boolean(attrs.contenteditable);
    for (const child of children) this.appendChild(child);
  }
  appendChild(child) {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  get isContentEditable() {
    for (let node = this; node; node = node.parentNode) if (node.editable) return true;
    return false;
  }
  get isConnected() {
    return true;
  }
  get nextSibling() {
    return sibling(this, 1);
  }
  get previousSibling() {
    return sibling(this, -1);
  }
  get textContent() {
    return this.childNodes.map((child) => child.textContent).join("");
  }
  get innerText() {
    return innerTextOf(this);
  }
  focus() {}
  contains(node) {
    for (let at = node; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  querySelectorAll(selector) {
    const tests = selector.split(",").map((one) => matcher(one.trim()));
    return descendants(this).filter((node) => node.nodeType === 1 && tests.some((fits) => fits(node)));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function sibling(node, step) {
  const siblings = node.parentNode?.childNodes;
  if (!siblings) return null;
  return siblings[siblings.indexOf(node) + step] || null;
}

function descendants(root) {
  const out = [];
  for (const child of root.childNodes) {
    out.push(child);
    if (child.nodeType === 1) out.push(...descendants(child));
  }
  return out;
}

// ".a", "tag[attr='v']" and '[attr*="v" i]', the shapes content.js uses.
function matcher(selector) {
  const parts = /^([a-z]*)(?:\.([\w-]+))?(?:\[(\w+)(\*?=)["']([^"']*)["'](\s+i)?\])?$/i.exec(selector);
  if (!parts) throw new Error(`fake page can't read the selector ${selector}`);
  const [, tag, className, attr, operator, value, ignoreCase] = parts;
  return function fits(node) {
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    const classes = String(node.attrs.class || "").split(/\s+/);
    if (className && !classes.includes(className)) return false;
    if (!attr) return true;
    let have = String(node.attrs[attr] ?? "");
    let want = value;
    if (ignoreCase) [have, want] = [have.toLowerCase(), want.toLowerCase()];
    return operator === "=" ? have === want : have.includes(want);
  };
}

// The spec's innerText: text, plus required line breaks around blocks that collapse to the largest in a run.
function innerTextOf(root) {
  const items = [];
  function walk(node) {
    if (node.nodeType === 3) {
      if (node.nodeValue) items.push(node.nodeValue);
      return;
    }
    if (node.tagName === "BR") {
      items.push("\n");
      return;
    }
    const breaks = node.tagName === "P" ? 2 : BLOCKS.has(node.tagName) ? 1 : 0;
    if (breaks) items.push(breaks);
    for (const child of node.childNodes) walk(child);
    if (breaks) items.push(breaks);
  }
  for (const child of root.childNodes) walk(child);
  while (typeof items[0] === "number") items.shift();
  while (typeof items[items.length - 1] === "number") items.pop();
  let text = "";
  let run = 0;
  for (const item of items) {
    if (typeof item === "number") {
      run = Math.max(run, item);
      continue;
    }
    text += "\n".repeat(run) + item;
    run = 0;
  }
  return text;
}

function h(tag, attrs = {}, ...children) {
  const nodes = children.map((child) => (typeof child === "string" ? new Text(child) : child));
  return new Element(tag, attrs, nodes);
}

// ---------- Selection and editing ----------

function topOf(node) {
  let top = node;
  while (top.parentNode) top = top.parentNode;
  return top;
}

function textNodesIn(root) {
  return descendants(root).filter((node) => node.nodeType === 3);
}

// Deletes from the range's start to its end and types `value` at the start, as a browser's insertText does.
// With `oneNodeOnly`, it acts like an editor that won't delete across lines: only the first line's part goes.
function insertText(range, value, oneNodeOnly = false) {
  if (range.startContainer.nodeType === 1) {
    const box = range.startContainer;
    for (const child of box.childNodes) child.parentNode = null;
    box.childNodes = [];
    box.appendChild(new Text(value));
    return true;
  }
  const first = range.startContainer;
  const last = range.endContainer;
  if (last.nodeType !== 3) return false;
  const all = textNodesIn(topOf(first));
  const from = all.indexOf(first);
  const to = all.indexOf(last);
  if (from < 0 || to < from) return false;
  if (oneNodeOnly && first !== last) {
    first.nodeValue = first.nodeValue.slice(0, range.startOffset) + value;
    return true;
  }
  const tail = last.nodeValue.slice(range.endOffset);
  first.nodeValue = first.nodeValue.slice(0, range.startOffset) + value + (first === last ? "" : tail);
  if (first === last) {
    first.nodeValue += tail;
    return true;
  }
  for (const node of all.slice(from + 1, to + 1)) detachEmptying(node);
  return true;
}

// Removes a text node, then each element left empty above it, as the browser joins the blocks.
function detachEmptying(node) {
  let parent = node.parentNode;
  parent.childNodes = parent.childNodes.filter((child) => child !== node);
  node.parentNode = null;
  while (parent && !parent.editable && parent.childNodes.length === 0 && parent.parentNode) {
    const above = parent.parentNode;
    above.childNodes = above.childNodes.filter((child) => child !== parent);
    parent.parentNode = null;
    parent = above;
  }
}

function fakeDocument() {
  const fake = { editsOneNodeOnly: false };
  const listeners = new Set();
  let selected = null;
  const selection = {
    anchorNode: null,
    removeAllRanges() {
      selected = null;
    },
    addRange(range) {
      selected = range;
      this.anchorNode = range.startContainer;
      for (const listener of [...listeners]) listener();
    },
  };
  function createRange() {
    return {
      setStart(node, offset) {
        this.startContainer = node;
        this.startOffset = offset;
      },
      setEnd(node, offset) {
        this.endContainer = node;
        this.endOffset = offset;
      },
      selectNodeContents(node) {
        this.setStart(node, 0);
        this.setEnd(node, node.childNodes.length);
      },
    };
  }
  function createTreeWalker(root, _show, filter) {
    const order = [];
    function walk(node) {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        const answer = filter(child);
        if (answer === 1) order.push(child);
        if (answer !== 2) walk(child);
      }
    }
    walk(root);
    let at = 0;
    return { nextNode: () => order[at++] || null };
  }
  const document = {
    createRange,
    createTreeWalker,
    addEventListener: (type, listener) => type === "selectionchange" && listeners.add(listener),
    removeEventListener: (type, listener) => type === "selectionchange" && listeners.delete(listener),
    execCommand(command, _ui, value) {
      if (command !== "insertText" || !selected) return false;
      return insertText(selected, value, fake.editsOneNodeOnly);
    },
  };
  return Object.assign(fake, { document, window: { getSelection: () => selection } });
}

// ---------- The cut-out content script ----------

const PIECES = [
  "EMAIL_QUOTE_SELECTOR",
  "EMAIL_HISTORY_SELECTOR",
  "BLOCK_TEXT_TAGS",
  "GMAIL_FORWARD_HEADER",
  "FORWARD_WORDS",
  "filterMatches",
  "wordRule",
  "plainText",
  "editedPiece",
  "QUOTE_LABEL",
  "quoteLabelStart",
  "quoteRoots",
  "quoteHeaderOf",
  "isBlankBeforeQuote",
  "headerTextOf",
  "emailParts",
  "appendNew",
  "addFinds",
  "addForwardCredentials",
  "dropFromOtherKinds",
  "kindsInReply",
  "addEditFinds",
  "setText",
  "coverPlan",
  "coverReplacement",
  "coverOutcome",
  "coverIn",
  "VALUE_PIECE_BREAKS",
  "secretPieces",
  "copiesOf",
  "pieceLeft",
  "goneFromBox",
  "settleCover",
  "withNewFinds",
];

// One top-level piece of the content script's closure, by name, or "" if this version doesn't have it.
function cut(name) {
  const fn = new RegExp(`\\n  (?:async )?function ${name}\\([\\s\\S]*?\\n  }\\n`).exec(SOURCE);
  if (fn) return fn[0];
  const constant = new RegExp(`\\n  const ${name} =[\\s\\S]*?;\\n`).exec(SOURCE);
  return constant ? constant[0] : "";
}

const BODY = `
  const LOG = "[Clotr]";
  const { redact, generalize, wordStarts, isSavedWord } = globalThis.Clotr;
  const detect = (text) => globalThis.Clotr.detect(text);
  const { getText, replaceText, replaceMatchesInPlace } = globalThis.Clotr.editor;
  const quoteOrigins = new WeakMap();
  const allowedValues = new Set();
  const flagged = new Map();
  const health = { editFailed: false };
  const navigator = { language: "en" };
  const NodeFilter = { FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3, SHOW_ELEMENT: 1 };
  let currentScanText = "";
  let scanTimer = null;
  const everyday = true;
  const splitOwnIds = (results) => results;
  const respFor = () => "warn";
  const bandageOn = () => false;
  const coverable = () => false;
  const report = (results, action) => page.log.push({ action, kinds: results.map((result) => result.id) });
  const reportHealth = () => {};
  const ui = { tellCoverFailed: (results) => page.told.push(...results.map((result) => result.id)) };
  const scan = () => {};
  ${PIECES.map(cut).join("")}
  // What the warning shows after a scan now: the same text scanNow reads.
  function scanNow(editor) {
    const parts = emailParts(editor, getText(editor));
    currentScanText = parts.text;
    const raw = detect(parts.text);
    addEditFinds(raw, parts);
    addForwardCredentials(raw, parts.forwarded);
    return raw;
  }
  return { coverIn, scanNow, emailParts };
`;

// A fresh copy of the cut-out script for one page, with its own quote memory and records.
function contentScript() {
  const page = { log: [], told: [] };
  const script = vm.runInThisContext(`(function (page, document, window) {${BODY}})`);
  const fake = fakeDocument();
  const api = script(page, fake.document, fake.window);
  return { ...api, page, fake };
}

// Runs `fn` with the fake document and window as the globals chat-box.js reads.
async function onFakePage(script, fn) {
  const old = { Node: globalThis.Node, document: globalThis.document, window: globalThis.window };
  globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  globalThis.document = script.fake.document;
  globalThis.window = script.fake.window;
  try {
    return await fn();
  } finally {
    Object.assign(globalThis, old);
  }
}

module.exports = { h, Text, contentScript, onFakePage, innerTextOf };
