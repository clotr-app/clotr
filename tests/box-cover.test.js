// Cover it in an email or chat box, run on the real code of on-websites/content.js in a small fake page
// (tests/fake-email-box.js says what it fakes). Every value here is made up.
// Run from the repo root: npm test -- --alone tests/box-cover.test.js
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { h, Text, contentScript, onFakePage, innerTextOf } = require("./fake-email-box.js");

const PIN = "4821";
const CVV = "937";
const PASSWORD = "Plum7Tree9Walk";
const AWS_KEY = "AKIA2TEST7MADE5UPQRS";
const LINK = `postgres://admin:${PASSWORD}@db.example.com/app?apiKey=${AWS_KEY}`;
const KEY_LINES = [
  "-----BEGIN RSA PRIVATE KEY-----",
  "MIIEowIBAAKCAQEAm4dEf1aKe2nOtReAl3KeyJuStTeStInGdAtAaBcDeF",
  "Zm9yIHRlc3Rpbmcgb25seSB0aGlzIGlzIG5vdCBhIHJlYWwga2V5IGF0IGFsbA",
  "-----END RSA PRIVATE KEY-----",
];

const kindsIn = (results) => results.map((result) => result.id).sort();
const detectKinds = (text) => kindsIn(globalThis.Clotr.detect(text));

// ---------- Pages ----------

// A box sits in a page, like any editor.
function onBody(editor) {
  h("body", {}, editor);
  return editor;
}

// A Gmail reply: the person's line, then the quoted message, one <div> per line.
function replyBox(quoteLines) {
  const lines = quoteLines.map((line) => (line ? h("div", {}, line) : h("div", {}, h("br"))));
  const quote = h("blockquote", { class: "gmail_quote" }, ...lines);
  const editor = h(
    "div",
    { contenteditable: true },
    h("div", {}, "Hi,"),
    h("div", { class: "gmail_quote" }, h("div", { class: "gmail_attr" }, "On Monday, Sam Example wrote:"), quote),
    h("div", {}, h("br")),
  );
  return { editor: onBody(editor), lines };
}

// Types at the end of a quoted line, the way a person clicks into it.
function typeInto(line, typed) {
  const last = line.childNodes[line.childNodes.length - 1];
  if (last.nodeType === 3) {
    last.nodeValue += typed;
    return;
  }
  line.childNodes = [];
  line.appendChild(new Text(typed));
}

// A Gmail forward: the person's line, then the forwarded message under its header.
function forwardBox(forwardedLines) {
  return onBody(
    h(
      "div",
      { contenteditable: true },
      h("div", {}, "See the note below."),
      h("div", {}, "---------- Forwarded message ---------"),
      ...forwardedLines.map((line) => h("div", {}, line)),
    ),
  );
}

// A compose or chat box with one <p> (or <div>) per line.
function lineBox(lines, tag = "p") {
  return onBody(h("div", { contenteditable: true }, ...lines.map((line) => h(tag, {}, line))));
}

// What a scan shows, then Cover it, then what's left: the box's text, what the log calls covered, what the
// person was told wasn't, and what a scan of the box finds now.
async function scanAndCover(editor, { before, script = contentScript() } = {}) {
  return onFakePage(script, async () => {
    let shown = script.scanNow(editor);
    if (before) {
      before(editor);
      if (before.scanned) shown = script.scanNow(editor);
    }
    await script.coverIn(editor, shown);
    const after = script.emailParts(editor, editor.innerText);
    const logged = script.page.log.filter((entry) => entry.action === "redacted").flatMap((entry) => entry.kinds);
    return {
      shown: kindsIn(shown),
      text: innerTextOf(editor).replace(/\n{2,}/g, "\n"),
      logged: logged.sort(),
      told: script.page.told.sort(),
      foundAfter: detectKinds(`${after.text}\n${after.forwarded}`),
    };
  });
}

// ---------- A value typed after a quoted label ----------

test("a PIN or card code typed under a quoted label is found, as a scan of the whole box finds it", async () => {
  const cases = [
    { quote: ["See below.", "PIN:", "", "Thanks,", "Sam"], at: 2, typed: PIN, kind: "password" },
    { quote: ["See below.", "CVV:", "", "Thanks,", "Sam"], at: 2, typed: CVV, kind: "card_code" },
    { quote: ["See below.", "Security code:", ""], at: 2, typed: CVV, kind: "card_code" },
    { quote: ["See below.", "Security code: "], at: 1, typed: CVV, kind: "card_code" },
    { quote: ["See below.", "ATM PIN:"], at: 1, typed: ` ${PIN}`, kind: "password" },
  ];
  for (const { quote, at, typed, kind } of cases) {
    const script = contentScript();
    const { editor, lines } = replyBox(quote);
    await onFakePage(script, () => {
      script.scanNow(editor);
      typeInto(lines[at], typed);
      assert.ok(detectKinds(editor.innerText).includes(kind), `the whole box finds ${kind}`);
      assert.deepEqual(kindsIn(script.scanNow(editor)), [kind], JSON.stringify({ quote, typed }));
    });
  }
});

// A label only helps read what's typed after it. A phone number is found on its own, so it's still
// found when typed on the line of a quoted number label.
test("a phone number typed after a quoted number label still warns as a phone number", async () => {
  // A page can drop the label's last space, so the number is typed right after the colon.
  const labels = ["Order number: ", "Case number: ", "Tracking number: ", "Reference:", "Ticket:"];
  for (const label of labels) {
    const script = contentScript();
    const { editor, lines } = replyBox(["Could you fill these in?", label, "", "Thanks, Sam"]);
    await onFakePage(script, () => {
      script.scanNow(editor);
      typeInto(lines[1], "07700 900123 is my mobile");
      assert.deepEqual(kindsIn(script.scanNow(editor)), ["phone_number"], label);
    });
  }
  // Under a quoted "PIN:", a bank number typed there is one find, a bank number, as the word reads alone.
  const script = contentScript();
  const pinBox = replyBox(["Could you fill these in?", "PIN: ", "", "Thanks, Sam"]);
  await onFakePage(script, () => {
    script.scanNow(pinBox.editor);
    typeInto(pinBox.lines[1], "GB82WEST12345698765432");
    assert.deepEqual(kindsIn(script.scanNow(pinBox.editor)), ["bank_account"]);
  });
  const { editor, lines } = replyBox(["Could you fill these in?", "Order number: ", "", "Thanks, Sam"]);
  const result = await scanAndCover(editor, {
    before: Object.assign(() => typeInto(lines[1], "07700 900123 is my mobile"), { scanned: true }),
  });
  assert.deepEqual(result.logged, ["phone_number"]);
  assert.ok(!result.text.includes("900123"), "Cover it hides the number");
  assert.ok(result.text.includes("Order number: "), "the quoted label stays");
});

test("a value typed under a quoted label is warned about and logged as one kind", async () => {
  // Read with the label, the number is an account or a phone; read alone, a phone or a US SSN. One value is
  // one find, and the word it's typed in decides the kind. With the label's space dropped, the label is part
  // of that word.
  const boxes = [
    { label: "Account: ", typed: "07700 900123", kind: "phone_number" },
    { label: "Account:", typed: "07700 900123", kind: "bank_account" },
    { label: "Phone: ", typed: "078-05-1120", kind: "us_ssn" },
    { label: "Phone:", typed: "078-05-1120", kind: "phone_number" },
  ];
  for (const { label, typed, kind } of boxes) {
    const { editor, lines } = replyBox(["Could you fill these in?", label, "", "Thanks, Sam"]);
    const result = await scanAndCover(editor, {
      before: Object.assign(() => typeInto(lines[1], typed), { scanned: true }),
    });
    assert.deepEqual(result.shown, [kind], `warned: ${label}`);
    assert.deepEqual(result.logged, [kind], `logged: ${label}`);
    assert.ok(!result.text.includes(typed.slice(-4)), `covered: ${label}`);
  }
  // On the line under the label, the account number is still one find.
  const { editor, lines } = replyBox(["Could you fill these in?", "Account:", "", "Thanks, Sam"]);
  const result = await scanAndCover(editor, {
    before: Object.assign(() => typeInto(lines[2], "07700 900123"), { scanned: true }),
  });
  assert.equal(result.shown.length, 1, "warned once on the line below");
  assert.equal(result.logged.length, 1, "logged once on the line below");
});

// The person's own line gives the value a kind. The same value typed again under a quoted label can add a
// kind, but never takes away the one the reply gives it.
test("a value in the reply keeps the reply's kind when it's typed again under a quoted label", async () => {
  const value = "555-555-0123";
  for (const at of [1, 2]) {
    const { editor, lines } = replyBox(["Could you fill these in?", "Order number: ", "", "Thanks, Sam"]);
    editor.childNodes[0].childNodes[0].nodeValue = `Hi, my password is ${value}`;
    const result = await scanAndCover(editor, {
      before: Object.assign(() => typeInto(lines[at], value), { scanned: true }),
    });
    assert.ok(result.shown.includes("password"), `warned as a password, line ${at}: ${result.shown}`);
    assert.ok(result.logged.includes("password"), `logged as a password, line ${at}: ${result.logged}`);
    assert.ok(!result.text.includes("0123"), `covered, line ${at}: ${result.text}`);
  }
});

test("quoted reply history the person didn't touch is still left alone", async () => {
  const cases = [
    // The sender's own PIN and password, with the person typing elsewhere.
    { quote: ["Here you go.", `PIN: ${PIN}`, "Password: Tr0ub4dor&3x"], at: "reply", typed: " thanks!" },
    // A note typed on the line under the sender's labelled value.
    { quote: ["Here you go.", `PIN: ${PIN}`, ""], at: 2, typed: "got it, thanks" },
    // Ordinary words and numbers under quoted lines.
    { quote: ["Which room?", ""], at: 1, typed: "204" },
    { quote: ["Notes:", ""], at: 1, typed: "see you then" },
  ];
  for (const { quote, at, typed } of cases) {
    const script = contentScript();
    const { editor, lines } = replyBox(quote);
    await onFakePage(script, () => {
      script.scanNow(editor);
      typeInto(at === "reply" ? editor.childNodes[0] : lines[at], typed);
      assert.deepEqual(kindsIn(script.scanNow(editor)), [], JSON.stringify({ quote, typed }));
    });
  }
});

// ---------- Two values, one inside the other ----------

test("a database link with a password and a key in it is covered whole, in an email, a forward and a chat", async () => {
  const boxes = {
    email: () => replyBox([]).editor,
    forward: () => forwardBox(["From: Sam Example", "Use this one:", LINK]),
    chat: () => lineBox([`try ${LINK} please`]),
  };
  for (const [name, makeBox] of Object.entries(boxes)) {
    const editor = makeBox();
    if (name === "email") editor.childNodes[0].childNodes[0].nodeValue = `the link is ${LINK}`;
    const result = await scanAndCover(editor);
    assert.deepEqual(result.shown, ["aws_access_key", "connection_string"], name);
    assert.ok(!result.text.includes(PASSWORD), `${name}: the password is still in the box: ${result.text}`);
    assert.ok(!result.text.includes(AWS_KEY), `${name}: the key is still in the box`);
    assert.deepEqual(result.foundAfter, [], `${name}: a scan still finds something`);
    assert.deepEqual(result.logged, ["aws_access_key", "connection_string"], name);
    assert.deepEqual(result.told, [], name);
  }
});

// ---------- A value over several lines, typed after the last scan ----------

test("a private key added to a <p>-per-line box after the last scan is covered at once", async () => {
  for (const tag of ["p", "div"]) {
    const editor = lineBox(["call me at 555-555-0123"], tag);
    function addKey(box) {
      for (const line of KEY_LINES) box.appendChild(h(tag, {}, line));
    }
    if (tag === "p") assert.ok(innerTextOf(lineBox(["a", "b"])).includes("a\n\nb"), "<p> lines read with a blank line");
    const result = await scanAndCover(editor, { before: addKey });
    for (const line of KEY_LINES.slice(1, -1)) {
      assert.ok(!result.text.includes(line), `${tag}: a line of the key is still in the box`);
    }
    assert.deepEqual(result.logged, ["phone_number", "private_key"], tag);
    assert.deepEqual(result.foundAfter, [], tag);
  }
});

// ---------- What the log says ----------

test("a value only partly covered is never logged as covered, and the person is told", async () => {
  // An editor that won't delete across lines: only the key's first line goes.
  const script = contentScript();
  script.fake.editsOneNodeOnly = true;
  const editor = lineBox(["here it is", ...KEY_LINES]);
  const result = await scanAndCover(editor, { script });
  assert.ok(result.text.includes(KEY_LINES[1]), "the fake left the key's body, as planned");
  assert.ok(!result.logged.includes("private_key"), `logged as covered: ${result.text}`);
  assert.deepEqual(result.told, ["private_key"]);
});

test("everything Cover it logs as covered is gone from the box", async () => {
  const boxes = [
    lineBox([`the link is ${LINK}`]),
    lineBox([`key ${AWS_KEY} and again ${LINK}`]),
    lineBox(["call me at 555-555-0123", ...KEY_LINES]),
    forwardBox(["From: Sam Example", LINK, `and the key ${AWS_KEY}`]),
    lineBox([`{"apiKey": "${AWS_KEY}"}`, `${LINK}`], "div"),
  ];
  for (const editor of boxes) {
    const before = innerTextOf(editor);
    const result = await scanAndCover(editor);
    assert.ok(result.logged.length, `nothing was covered in ${before}`);
    for (const kind of result.logged) {
      assert.ok(!result.foundAfter.includes(kind), `${kind} logged as covered but still found: ${result.text}`);
    }
    for (const piece of [PASSWORD, AWS_KEY, KEY_LINES[1]]) {
      assert.ok(!result.text.includes(piece), `${piece} still in ${result.text}`);
    }
  }
});

test("a link Cover it cleans keeps its own path, and that isn't called left in the box", async () => {
  const link = "https://shop.example.com/item/B07XYZ1234?utm_source=news&utm_campaign=winter2026";
  for (const editor of [lineBox([`see ${link} ok`]), replyBox([]).editor]) {
    if (!editor.childNodes[0].childNodes[0].nodeValue.includes(link)) {
      editor.childNodes[0].childNodes[0].nodeValue = `see ${link} ok`;
    }
    const result = await scanAndCover(editor);
    assert.ok(result.text.includes("https://shop.example.com/item/B07XYZ1234 ok"), result.text);
    assert.ok(!result.text.includes("utm_"), result.text);
    assert.deepEqual(result.told, []);
    assert.deepEqual(result.logged, ["share_link"]);
  }
});
