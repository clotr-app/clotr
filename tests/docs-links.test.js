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

test("every relative link and picture in the docs leads to a file", () => {
  const dead = [];
  for (const page of PAGES) {
    const text = read(page);
    const targets = [
      ...text.matchAll(/\]\(([^)\s]{1,300})\)/g),
      ...text.matchAll(/\b(?:src|srcset|href)="([^"\s]{1,300})"/g),
    ].map((match) => match[1].split("#")[0]);
    for (const target of targets) {
      if (!target || /^[a-z]+:/i.test(target)) continue;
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
