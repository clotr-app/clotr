// Checks what Guard's tool hook does with an add-on tool call that mentions a password. A call with a password in it is
// stopped, and so is one that could have one. Every value here is made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

// Guard loads the engine from its own bundle, which npm's prepack builds; build it here when it's missing.
const GUARD_DIR = path.join(__dirname, "..", "apps", "guard");
if (!fs.existsSync(path.join(GUARD_DIR, "dist", "clotr-engine.js"))) {
  const built = spawnSync(process.execPath, ["../../tools/engine-bundle.js", "--out", "dist/clotr-engine.js"], {
    cwd: GUARD_DIR,
    encoding: "utf8",
  });
  assert.strictEqual(built.status, 0, built.stderr);
}
const guard = require("../apps/guard/bin/clotr-guard.js");

const PASSWORD = ["Xk29", "vQpL", "7mRt"].join("");
const KEY = `${PASSWORD}Zw4YbN8c`;
const BASIC = Buffer.from(`made:${PASSWORD}`).toString("base64");
const CARD = ["4539", "5787", "6362", "1486"].join("");

// The answer both assistants' tool hooks give; Cursor sends the arguments as text.
function answers(t, input) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "clotr-tool-calls-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const options = { cwd, dataDir: path.join(cwd, "data") };
  return ["claude", "cursor"].map((tool) => {
    const args = tool === "cursor" ? JSON.stringify(input) : input;
    return guard.inspectTool(tool, { tool_name: "mcp__made__up", tool_input: args, cwd }, options);
  });
}

function allStopped(t, inputs) {
  for (const input of inputs) {
    for (const outcome of answers(t, input)) {
      assert.equal(outcome.action, "block", JSON.stringify(input));
      assert.ok(outcome.findings?.length, `found, not failed: ${JSON.stringify(input)}`);
    }
  }
}

test("a password or key under its own name in a tool call is stopped", (t) => {
  allStopped(t, [
    { password: PASSWORD },
    { config: { db: { password: PASSWORD } } },
    { a: [{ password: PASSWORD }] },
    { password: [PASSWORD] },
    { client_secret: `${PASSWORD}Zw4Y` },
    { apiKey: KEY },
    { Authorization: `Bearer ${KEY}${PASSWORD}` },
    { headers: { Authorization: `Basic ${BASIC}` } },
    { fileKey: "aB3dE5gH7jK9mN1pQ3sT5v", token: KEY },
    { username: "admin", password: "hunter2" },
    { card_pin: "4821" },
    { card_pin: 4821 },
    { password: "correct horse battery staple" },
    { password: 'a"b\\c9Xk29' },
    { title: "Add password reset", password: PASSWORD, body: "Adds the page" },
  ]);
});

test("a password written inside a tool call's text is stopped", (t) => {
  allStopped(t, [
    { env: [`DB_PASSWORD=${PASSWORD}`] },
    { text: `password: ${PASSWORD}` },
    { args: ["--password", PASSWORD] },
    { [`password: ${PASSWORD}`]: true },
  ]);
});

test("a secret that's only one with its parts together is stopped", (t) => {
  const seed = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
  const jwk = { kty: "EC", crv: "P-256", x: "f83OJ3D2xF1Bg8vub9tLe1gH", d: "jpsQnnGQmL-YBIffH1136cspYG6" };
  allStopped(t, [{ seed }, { wallet: { words: seed } }, { jwk }, { keys: [{ ...jwk, key_ops: ["sign"] }] }]);
});

test("a card number sent as a number is stopped, alone or in a list", (t) => {
  allStopped(t, [{ number: Number(CARD) }, { numbers: [1, Number(CARD)] }, [Number(CARD)]]);
});

test("a password typed into a login field is stopped", (t) => {
  allStopped(t, [
    { element: "Password field", ref: "e5", text: PASSWORD },
    { element: "Password input", ref: "e5", text: "hunter2", submit: true },
    { element: "Confirm password textbox", ref: "e5", text: "correct horse battery staple" },
    { element: "Password field", text: PASSWORD, ref: "e5" },
    { element: "Password element", ref: "e5", text: PASSWORD },
    { target: "Password field", text: PASSWORD },
    { selector: "password input", text: PASSWORD },
    { name: "2FA code", value: "839201" },
  ]);
});

test("a password sent beside any words for its field is stopped", (t) => {
  const places = [
    "prompt",
    "dialog",
    "modal",
    "popup",
    "widget",
    "editor",
    "value",
    "cell",
    "line",
    "section",
    "label",
  ];
  places.push("placeholder", "combobox", "searchbox");
  allStopped(
    t,
    places.map((place) => ({ element: `Password ${place}`, ref: "s1e4", text: PASSWORD })),
  );
  allStopped(t, [
    { element: "Password dialog", ref: "e5", text: "correct horse battery staple" },
    { title: "Password note", content: `admin / ${PASSWORD}` },
    { title: "Password note", content: `admin\n${PASSWORD}` },
    { action_summary: `Types ${PASSWORD} into the password field`, ref: "e5", text: PASSWORD },
  ]);
});

test("a password is stopped whatever the setting that names its field is called", (t) => {
  const names = ["description", "instruction", "action", "action_summary", "field", "fieldName", "field_name"];
  names.push("elementDescription", "placeholder", "ariaLabel", "title", "query");
  allStopped(
    t,
    names.map((name) => ({ [name]: "Fills in the password field", ref: "s1e4", text: PASSWORD })),
  );
});

test("a password is stopped whatever the setting that holds it is called, in a list or one level away too", (t) => {
  const names = ["input", "key", "keys", "content", "inputText", "characters", "newValue", "data", "answer"];
  allStopped(
    t,
    names.map((name) => ({ element: "Password field", ref: "e5", [name]: PASSWORD })),
  );
  allStopped(t, [
    { target: { element: "Password field", ref: "e5" }, text: PASSWORD },
    { element: "Password field", ref: "e5", text: [PASSWORD] },
    { element: "Password field", ref: "e5", text: { value: PASSWORD } },
  ]);
});

test("a password or key sent beside its database query is stopped", (t) => {
  allStopped(t, [
    { sql: "SELECT id FROM users WHERE name = ? AND password = ?", params: ["admin", PASSWORD] },
    { sql: "UPDATE users SET password = ?", params: ["Dana Quill", PASSWORD] },
    { sql: "SELECT id FROM apps WHERE api_key = ?", params: [PASSWORD] },
    { sql: "UPDATE users SET password = :v", params: { v: PASSWORD } },
  ]);
});

test("a sign-in code beside the words that name it is stopped", (t) => {
  allStopped(t, [
    { message: "Your verification code is", code: "839201" },
    { title: "Verification code", code: "839201" },
    { otp: { value: "839201" } },
    { otp: { value: 839201 } },
  ]);
});

// Under any name for the text, at any length an email has, and wherever the password stands in it.
test("a password given inside a message about it is stopped", (t) => {
  const texts = [
    `${PASSWORD} is the new one`,
    `Hi,\n\n${PASSWORD}\n\nThanks`,
    `Hi Dana, the new one is ${PASSWORD}. Please change it.`,
    `Changed to ${PASSWORD} on staging`,
    `admin / ${PASSWORD}`,
    `Use "${PASSWORD}", not the old one`,
    `Hi Dana, use ${PASSWORD}. ${"Please change it after you sign in the first time. ".repeat(4)}`,
    `${"The old one stopped working this morning. ".repeat(30)}The new one is ${PASSWORD}.`,
  ];
  const names = ["body", "description", "message", "comment", "summary", "text", "content"];
  allStopped(
    t,
    names.flatMap((name) => texts.map((text) => ({ to: "dana", subject: "Password reset", [name]: text }))),
  );
  allStopped(t, [
    { summary: "Password expired", comment: `Set it to ${PASSWORD}` },
    { title: "Wifi password changed", message: `The new one is ${PASSWORD}` },
    { element: "Password field", description: `Type ${PASSWORD}` },
  ]);
});

test("a simpler password given inside a message about it is stopped", (t) => {
  allStopped(
    t,
    [
      "hunter2 is the new one",
      "Hi,\n\nhunter2024\n\nThanks",
      "The new one is hunter2024",
      "It's now k7f9x2mq4w.",
      "Summer2024! is the new one",
      "tiger-lily-42 is the new one",
      "Logins:\nadmin: hunter2024",
      "Sign in with k7f9x2mq4w until Friday",
      "The new one is PkRgrTradHmV",
      "Set it to gFdc@fBrqWn.",
      "PkRgrTradHmV",
      `${PASSWORD.toUpperCase()} is the new one`,
    ].flatMap((text) => [
      { subject: "Password change", body: text },
      { subject: "Password change", text },
    ]),
  );
});

test("a password in a repository form about passwords is stopped", (t) => {
  const bodies = [
    `Changed to ${PASSWORD} on staging`,
    `${PASSWORD} is the new one`,
    "Changed to marigold77 on staging",
    "Your code is 839201",
    "Changed to MARIGOLD on staging",
    "Changed to PkRgrTradHmV on staging",
    "Changed to gfdc@fbrq on staging",
    "Admin: marigold",
    "Use 'marigold' for now",
    "Use `marigold` for now",
    "Changed to correcthorsebatterystaple on staging",
    "Changed to tiger-lily-moon on staging",
    "correct horse battery staple",
    "marigold",
    "Hi all,\n\nmarigold\n\nThanks all",
  ];
  allStopped(
    t,
    bodies.flatMap((body) => [
      { owner: "acme", repo: "web", title: "Password rotation", body },
      { owner: "acme", repo: "web", title: "Password rotation", description: body, draft: true },
    ]),
  );
  allStopped(t, [
    { owner: "acme", repo: "web", title: "Password reset", head: PASSWORD, base: "main" },
    { owner: "acme", repo: "web", title: "Password reset", labels: ["staging", PASSWORD] },
    { owner: "acme", repo: "web", title: "Password reset", labels: ["marigold77"] },
    { owner: "acme", repo: "web", title: "Password reset", number: 839201 },
    { owner: "acme", repo: "web", body: "Password reset", title: "Admin: marigold" },
    { owner: "acme", repo: "web", title: "Password reset", number: Number(CARD) },
  ]);
});

// A plain word can be the password, and nothing in the form says it isn't.
test("a login in plain words in a repository form is stopped", (t) => {
  const form = { owner: "acme", repo: "web" };
  allStopped(t, [
    { ...form, title: "Cannot open the reports page", body: "Log in as admin, password changeme", draft: false },
    { ...form, body: "Log in as admin, password changeme", title: "Cannot open the reports page" },
    { ...form, title: "Staging admin password changeme", body: "Cannot open the reports page" },
    { ...form, title: "Staging admin password changeme", labels: ["bug"] },
    { ...form, title: "Password reset", body: "Changed to marigold on staging" },
    { ...form, issue_number: 48, title: "Password reset", description: "Changed to marigold on staging" },
    { ...form, title: "Password reset", head: "marigold", base: "main" },
  ]);
});

test("a message about a password is stopped with a simple code or word in it", (t) => {
  allStopped(t, [
    { to: "dana", subject: "Password reset", body: "Your code is 839201" },
    { to: "dana", subject: "Password reset", body: "New one is 84713926" },
    { to: "dana", subject: "Wifi password changed", body: "Try marigold77" },
    { to: "dana", subject: "Password reset", body: "Adds the page" },
  ]);
});

test("a click that also types something is stopped", (t) => {
  allStopped(t, [
    { element: "Password field", ref: "e5", input: PASSWORD },
    { element: "Password field", ref: "e5", text: "hello" },
    { element: "Password field", ref: "e5", button: PASSWORD },
    { element: "Password field", ref: "e5", modifiers: [PASSWORD] },
    { element: "Password field", ref: PASSWORD },
    { element: `Type ${PASSWORD} in the password field`, ref: "e5" },
  ]);
});

function allRun(t, inputs) {
  for (const input of inputs) {
    for (const outcome of answers(t, input)) {
      assert.equal(outcome.action, "allow", `${JSON.stringify(input)}: ${JSON.stringify(outcome.findings)}`);
      assert.ok(!outcome.internalError);
    }
  }
}

test("a click on a page about passwords goes through", (t) => {
  allRun(t, [
    { element: "Password input", ref: "e12" },
    { element: "Password field", ref: "s1e4", doubleClick: true },
    { element: "'Forgot password?' link", ref: "e12", button: "right", modifiers: ["Control"] },
  ]);
});

test("a click longer than Guard reads for plain words is stopped", (t) => {
  allStopped(t, [{ element: `${"Opens the page. ".repeat(700)}Password input`, ref: "e12" }]);
});
