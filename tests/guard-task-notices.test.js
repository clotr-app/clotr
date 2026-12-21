"use strict";
/* global require, process, __dirname */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "../apps/guard/bin/clotr-guard.js");
const KEY = ["AKIA", "4HPQ7XZ2", "R6TWLJ3N"].join("");

function promptHook(t, flags = [], { task = false, typed = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guard-notice-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const record = path.join(dir, "prompt-repeat.json");
  const saved = () => (fs.existsSync(record) ? fs.readFileSync(record, "utf8") : null);
  return (prompt, fields, tool = "claude") => {
    const event = { cwd: dir, hook_event_name: "UserPromptSubmit", session_id: "made-up", prompt, ...fields };
    const notice =
      task || (tool === "claude" && event.hook_event_name === "UserPromptSubmit" && event.source === "system");
    const before = notice && saved();
    const run = spawnSync(process.execPath, [SCRIPT, "hook", tool, ...flags], {
      input: JSON.stringify(event),
      encoding: "utf8",
      cwd: dir,
      env: { ...process.env, HOME: dir, USERPROFILE: dir, CLOTR_GUARD_DATA_DIR: dir },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, "");
    assert.ok(!run.stdout.includes(KEY));
    if (notice) assert.equal(saved(), before);
    if (run.stdout === "") return "silent";
    const answer = JSON.parse(run.stdout);
    if (typed) {
      assert.deepEqual(answer, {
        decision: "block",
        reason: "Clotr found Password or Secret in this prompt. To send anyway, press Enter again within 2 minutes.",
        hookSpecificOutput: { hookEventName: "UserPromptSubmit", suppressOriginalPrompt: true },
      });
    }
    if (prompt.includes(KEY)) assert.match(answer.reason, /AWS Access Key/);
    if (notice) assert.doesNotMatch(answer.reason, /press Enter again/);
    if (event.source === "user") assert.match(answer.reason, /press Enter again/);
    return answer.decision;
  };
}

for (const flags of [[], ["--unattended"]]) {
  test(`a test title in a Claude finish notice passes with ${flags[0] || "default setup"}`, (t) => {
    const hook = promptHook(t, flags);
    const report = "test_api_key: fixture description only";
    const finish = "Background job finished\nok 1 - API key: detects bare credentials";
    const answers = {
      notice: hook(report, { source: "system" }),
      result: hook(finish, { source: "system" }),
      unmarkedResult: hook(finish, {}),
      typed: hook(report, { source: "user" }),
      unmarked: hook(report, { session_id: "older" }),
    };
    t.diagnostic(JSON.stringify(answers));
    assert.deepEqual(answers, {
      notice: "block",
      result: "silent",
      unmarkedResult: "silent",
      typed: "block",
      unmarked: "block",
    });
  });
}

test("Claude checks keys in notices and keeps notices out of resends", (t) => {
  const hook = promptHook(t);
  const text = `<task-notification>Finished with ${KEY}</task-notification>`;
  const answers = {
    notice: hook(text, { source: "system" }),
    typed: hook(text, { source: "user" }),
    afterTyped: hook(text, { source: "system" }),
    differentNotice: hook("test_api_key: fixture description only", { source: "system" }),
    resent: hook(text, { source: "user" }),
    sdk: hook(text, { source: "sdk", session_id: "print" }),
    unknown: hook(text, { source: "other", session_id: "unknown" }),
    quoted: hook(JSON.stringify({ source: "system", prompt: text }), { session_id: "quoted" }),
    wrongEvent: hook(text, { source: "system", hook_event_name: "PreToolUse", session_id: "other" }),
    otherTool: hook(text, { source: "system" }, "codex"),
  };
  t.diagnostic(JSON.stringify(answers));
  assert.deepEqual(answers, {
    notice: "block",
    typed: "block",
    afterTyped: "block",
    differentNotice: "block",
    resent: "silent",
    sdk: "block",
    unknown: "block",
    quoted: "block",
    wrongEvent: "block",
    otherTool: "block",
  });
});

test("Claude stops a system message when a subagent quotes a file line with a key", (t) => {
  const hook = promptHook(t);
  const result = [
    "<task-notification>",
    "<summary>Subagent finished checking the build</summary>",
    "<result>",
    "ok 1 - API key: detects bare credentials",
    `From config.ini: aws_access_key_id = ${KEY}`,
    "</result>",
    "</task-notification>",
  ].join("\n");
  assert.equal(hook(result, { source: "system" }), "block");
});

test("only the test description is set aside in system and unmarked reports", (t) => {
  const hook = promptHook(t);
  let session = 0;
  const check = (text, source) => hook(text, { source, session_id: String(++session) });
  const title = "ok 1 - API key: detects bare credentials";
  const pair = `# Subtest: API key: detects bare credentials\r\n${title}\r\n`;
  const copy = `${pair}password: detects bare credentials`;
  const answers = {
    result: check(`Job finished\n${title}`),
    failure: check("not ok 3 - GitHub token: rejects malformed values"),
    subtest: check("# Subtest: test_access_token: masks example tokens"),
    pair: check(pair),
    systemPair: check(pair, "system"),
    typed: check(title, "user"),
    plain: check("API key: detects bare credentials"),
    phrase: check("ok 1 - API key: purple monkey dishwasher sunset"),
    similar: check("ok 1 - API key: matches violet river keys"),
    key: check(`ok 1 - API key: ${KEY}`),
    beside: check(`${title}\n${KEY}`),
    copy: check(copy),
    systemCopy: check(copy, "system"),
  };
  t.diagnostic(JSON.stringify(answers));
  assert.deepEqual(answers, {
    result: "silent",
    failure: "silent",
    subtest: "silent",
    pair: "silent",
    systemPair: "silent",
    typed: "block",
    plain: "block",
    phrase: "block",
    similar: "block",
    key: "block",
    beside: "block",
    copy: "block",
    systemCopy: "block",
  });
});

// Titles from password-sentences, leaks, engine-camel-case-settings and Android's Snygg value tests.
// The first mentions a password itself. The others follow the suite's key label in the report.
const PASSWORD_TITLE = "a quoted or wrapped password named before the word password is found without its marks";
const TITLES = [
  PASSWORD_TITLE,
  "ordinary encoded links stay quiet",
  "ambiguous camelCase values stay quiet",
  "test default values",
  ...[
    "uri values",
    "padding values",
    "text align values",
    "text overflow values",
    "font style values",
    "font weight values",
    "circle shape values",
    "rectangle shape values",
  ].flatMap((what) => [`serialize ${what}`, `deserialize ${what}`]),
];

function resultLine(title) {
  return title === PASSWORD_TITLE ? `ok 1 - ${title}` : `ok 1 - API key: ${title}`;
}

function taskNotice(output) {
  return [
    "<task-notification>",
    "<task-id>b123abcde</task-id>",
    "<tool-use-id>toolu_01A23456789bcdefghijKLMn</tool-use-id>",
    "<output-file>/tmp/claude-1000/project/session/tasks/b123abcde.output</output-file>",
    "<status>completed</status>",
    '<summary>Background command "Test results',
    output,
    'Tests finished" completed (exit code 0)</summary>',
    "</task-notification>",
  ].join("\n");
}

function copiedNotices() {
  const clean = taskNotice(resultLine(TITLES[1]));
  return [
    clean.replace("Test results", KEY),
    clean.replace("Tests finished", KEY),
    clean.replace("project", KEY),
    clean.replace("ordinary encoded links stay quiet", KEY),
    clean.replace("ok 1", `password: ${KEY}\nok 1`),
  ];
}

for (const [group, fields, withKey] of [
  ["unmarked task notices", {}, false],
  ["unmarked task notices with a key on an output line", {}, true],
  ["system task notices", { source: "system" }, false],
]) {
  test(`${group} quoting real test titles`, (t) => {
    const answers = TITLES.map((title) => {
      const output = resultLine(title) + (withKey ? `\nFrom config.ini: aws_access_key_id = ${KEY}` : "");
      return promptHook(t, [], { task: true })(taskNotice(output), fields);
    });
    t.diagnostic(JSON.stringify(answers));
    assert.deepEqual(
      answers,
      TITLES.map(() => (withKey ? "block" : "silent")),
    );
  });
}

const PASSPHRASE_LINES = [
  "ok 1 - API key: parse purple monkey dishwasher values",
  "ok 1 - API key: purple monkey dishwasher keys stay quiet",
  "ok 1 - API key: test purple monkey dishwasher values",
  "✔ API key: test purple monkey dishwasher values",
  "ok 1 - API key: rejects velvet access tokens",
  "✔ API key: catches saffron secrets",
  "ok 2 - token: serialize amber orchard values",
  "✔ token: silver otter links stay quiet",
  "ok 3 - secret: test winter lantern values",
  "✔ secret: detects cobalt keys",
];

for (const line of PASSPHRASE_LINES) {
  for (const fields of [{}, { source: "system" }]) {
    test(`Claude stops a passphrase in a task notice (${fields.source || "unmarked"}) quoting ${line}`, (t) => {
      assert.equal(promptHook(t, [], { task: true })(taskNotice(line), fields), "block");
    });
  }
}

test("typing the same test titles outside a notice still gets the prompt warning", (t) => {
  for (const title of TITLES.slice(0, 10)) {
    const hook = promptHook(t, [], { typed: true });
    assert.equal(hook(resultLine(title), {}), "block", title);
    assert.equal(promptHook(t)(title, {}), title === PASSWORD_TITLE ? "block" : "silent", title);
  }
});

test("typing a whole notice with a key still stops, even when sent again", (t) => {
  for (const copy of copiedNotices()) {
    const hook = promptHook(t);
    assert.equal(hook(copy, {}), "block");
    assert.equal(hook(copy, {}), "block");
    assert.equal(hook(copy, { source: "user" }), "block");
  }
});

test("a notice neither spends nor creates a typed prompt's resend", (t) => {
  const hook = promptHook(t, ["--unattended"]);
  const line = resultLine(TITLES[1]);
  const notice = taskNotice(line + "\n" + KEY);
  assert.equal(hook(KEY, {}), "block");
  assert.equal(hook(notice, {}), "block");
  assert.equal(hook(taskNotice(line), {}), "silent");
  assert.equal(hook(KEY, {}), "silent");
});

test("only the title gets through, including both copies in a TAP report", (t) => {
  const title = "GitHub token: rejects expired access tokens";
  const pair = `# Subtest: ${title}\nnot ok 1 - ${title}`;
  assert.equal(promptHook(t)(taskNotice(pair).replace(/\n/g, "\r\n"), {}), "silent");
  for (const other of [
    "password: rejects expired access tokens",
    "password: purple monkey dishwasher sunset",
    "ok 2 - API key: purple monkey dishwasher sunset",
    "ok 2 - API key: matches violet river keys",
    "ok 2 - API key: cherryBlossom47!",
    "test_api_key: fixture description only",
  ]) {
    assert.equal(promptHook(t)(taskNotice(pair + "\n" + other), {}), "block", other);
  }
});

test("a failed task can carry test output in a result beside the summary", (t) => {
  const line = "✔ API key: catches pasted secrets";
  const text = taskNotice("Tests finished")
    .replace("<status>completed", "<status>failed")
    .replace("</summary>", `</summary>\n<result>${line}\n</result>`);
  for (const notice of [text.replace(/<output-file>.*\n/, ""), text.replace(/<tool-use-id>.*\n/, "")]) {
    assert.equal(promptHook(t, [], { task: true })(notice, {}), "silent");
    assert.equal(promptHook(t, [], { task: true })(notice.replace("</result>", `${KEY}\n</result>`), {}), "block");
  }
  assert.equal(promptHook(t)(line, {}), "block");
});

test("partial, mixed and explicitly typed prompts keep the typed answer", (t) => {
  const text = taskNotice(resultLine(TITLES[1]));
  for (const prompt of [
    "read this\n" + text,
    text + "\nplease continue",
    text + "\n" + text,
    text.replace(/<task-id>.*\n/, ""),
    text.replace(/<tool-use-id>.*\n<output-file>.*\n/, ""),
    text.replace("completed</status>", "running</status>"),
    text.replace("<summary>", "<status>completed</status>\n<summary>"),
    text.replace("</summary>", ""),
  ]) {
    assert.equal(promptHook(t)(prompt, {}), "block");
  }
  for (const source of ["user", "sdk", "other"]) assert.equal(promptHook(t)(text, { source }), "block");
  assert.equal(promptHook(t)(text, { hook_event_name: "PreToolUse" }), "block");
  assert.equal(promptHook(t)(text, {}, "codex"), "block");
});
