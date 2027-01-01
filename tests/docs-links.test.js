// The docs point at files, commands and each other. Moving a file or renaming a script leaves a dead pointer that
// nobody notices until a reader follows it, so every pointer has to lead somewhere.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

const SKIPPED = new Set(["node_modules", "dist", "build", "tests", "extension", ".git"]);

// Every Markdown page a person reads about the project, as paths from the root.
function pages(dir = "") {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : pages(file);
    return entry.name.endsWith(".md") ? [file] : [];
  });
}

const PAGES = [...pages(), "extension/README.md", "extension/engine/README.md"];

// Where a page's relative links and pictures lead: [text](file), src="file", and "[name]: file" on its own line.
function relativeTargets(text) {
  return [
    ...text.matchAll(/\]\(([^)\s]{1,300})\)/g),
    ...text.matchAll(/\b(?:src|srcset|href)="([^"\s]{1,300})"/g),
    ...text.matchAll(/^ {0,3}\[[^\]^][^\]]{0,100}\]: (\S{1,300})/gm),
  ]
    .map((match) => match[1].split("#")[0])
    .filter((target) => target && !/^[a-z]+:/i.test(target));
}

test("a relative link is found in each way Markdown writes one", () => {
  const text = 'See [a](a.md#part), [b][b] and <img src="c.png">, not [d](https://example.com/d).\n\n[b]: ./b.md\n';
  assert.deepEqual(relativeTargets(text).sort(), ["./b.md", "a.md", "c.png"]);
});

test("every relative link and picture in the docs leads to a file", () => {
  const dead = [];
  for (const page of PAGES) {
    for (const target of relativeTargets(read(page))) {
      if (!fs.existsSync(path.join(ROOT, path.dirname(page), target))) dead.push(`${page}: ${target}`);
    }
  }
  assert.deepEqual(dead, []);
});

test("every npm script the docs name is in package.json", () => {
  const { scripts } = JSON.parse(read("package.json"));
  const missing = [];
  for (const page of PAGES) {
    // A changelog or a details page describes its own version, and keeps the names of that day.
    if (/CHANGELOG|-details\.md$/.test(page)) continue;
    for (const [, name] of read(page).matchAll(/npm run ([a-z][\w:-]{0,60})/g)) {
      if (!Object.hasOwn(scripts, name)) missing.push(`${page}: npm run ${name}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("the README and docs/how-clotr-is-built.md draw the same engine diagram", () => {
  const diagram = (page) => /```mermaid\n([\s\S]*?)```/.exec(read(page))?.[1];
  assert.ok(diagram("README.md"));
  assert.equal(diagram("README.md"), diagram("docs/how-clotr-is-built.md"));
});

// Every link into this repo on GitHub from a page or a store listing, as the file or folder it names.
// HEAD is GitHub's other name for the main branch.
const PAGE_ON_GITHUB = String.raw`github\.com/clotr-app/clotr/(?:blob|tree|raw)`;
const RAW_FILE = String.raw`raw\.githubusercontent\.com/clotr-app/clotr`;
const REPO_LINK = new RegExp(
  String.raw`https://(?:${PAGE_ON_GITHUB}|${RAW_FILE})/(?:main|HEAD)/([^\s)"'<>\x60#?]{1,300})`,
  "g",
);

function repoLinks(text) {
  return [...text.matchAll(REPO_LINK)].map((match) => match[1]);
}

test("a link to a file in the repo is found in each way GitHub writes one", () => {
  for (const start of [
    "https://github.com/clotr-app/clotr/blob/main/",
    "https://github.com/clotr-app/clotr/tree/HEAD/",
    "https://github.com/clotr-app/clotr/raw/HEAD/",
    "https://raw.githubusercontent.com/clotr-app/clotr/main/",
  ]) {
    assert.deepEqual(repoLinks(`![a](${start}docs/a.png?raw=true)`), ["docs/a.png"], start);
  }
});

const isThere = (file) => fs.existsSync(path.join(ROOT, file));

function deadRepoLinks(exists = isThere) {
  return PAGES.flatMap((page) =>
    repoLinks(read(page))
      .filter((file) => !exists(file))
      .map((file) => `${page}: ${file}`),
  );
}

test("every link to a file in the repo on GitHub leads to a file", () => {
  assert.deepEqual(deadRepoLinks(), []);
});

// A status is only worth reading if the tests behind it are real, so every row has to link a test file that exists.
// The VS Code page is an Open VSX store listing and its feature claims are checked in tests/vscode.test.js.
// It's here and not with Guard's tests because this file runs on every pull request, and moving a JetBrains or a rule
// test wouldn't run Guard's.
function checkStatusTable(app, exists = isThere) {
  const base = "https://github.com/clotr-app/clotr/blob/main/";
  const readme = read(`apps/${app}/README.md`);
  const section = /^## Stable and preview\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(readme)?.[1];
  assert.ok(section, `${app}'s README has a Stable and preview section`);
  const targets = new Map([...section.matchAll(/^\[([\w-]+)\]: (\S+)$/gm)].map((m) => [m[1], m[2]]));
  const rows = section.split("\n").filter((line) => line.startsWith("| ") && !/^\| (Feature|---) /.test(line));
  assert.ok(rows.length >= 5, `${app} lists its features`);
  const linked = new Set();
  for (const row of rows) {
    const [feature, status, tests] = row.split(" | ").map((cell) => cell.replace(/^\| | \|$/g, ""));
    assert.ok(["Stable", "Preview"].includes(status), `${app}: "${feature}" is ${status}`);
    const links = [...tests.matchAll(/\[([^\]]+)\]\[([\w-]+)\]/g)];
    assert.ok(links.length, `${app}: "${feature}" links its tests`);
    for (const [, text, id] of links) {
      const url = targets.get(id);
      assert.ok(url?.startsWith(base), `${app}: [${id}] points into the public repo`);
      const file = url.slice(base.length);
      assert.ok(/^tests\/|\/src\/test\//.test(file), `${app}: ${file} is a test`);
      assert.ok(exists(file), `${app}: ${file} exists`);
      assert.equal(text, path.basename(file));
      linked.add(file);
    }
  }
  if (rows.some((row) => row.includes("| Preview |"))) {
    const after = section.slice(section.lastIndexOf("\n|") + 1);
    assert.match(after, /\bpreview\b/, `${app} says why its preview features are previews`);
  }
  return [...linked];
}

test("Guard and JetBrains READMEs mark each feature stable or preview and link tests that exist", () => {
  for (const app of ["guard", "jetbrains"]) checkStatusTable(app);
});

test("renaming or deleting a test those READMEs link to fails here", () => {
  for (const app of ["guard", "jetbrains"]) {
    for (const file of checkStatusTable(app)) {
      const without = (name) => name !== file && isThere(name);
      assert.throws(() => checkStatusTable(app, without), new RegExp(`${path.basename(file)} exists`), file);
      assert.ok(
        deadRepoLinks(without).some((line) => line.endsWith(`: ${file}`)),
        file,
      );
    }
  }
});
