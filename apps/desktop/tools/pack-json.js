// Reads the JSON that `npm pack --json` printed. npm runs the package's prepack first, and a prepack that prints
// puts its lines before the JSON, so the answer starts at the first line that is exactly "[". A line that only
// begins with "[" doesn't count: Clotr's own log lines begin with "[Clotr]".
"use strict";

function parsePackJson(stdout) {
  const lines = String(stdout).split("\n");
  const start = lines.findIndex((line) => line.replace(/\r$/, "") === "[");
  if (start < 0) throw new Error("npm pack printed no JSON");
  return JSON.parse(lines.slice(start).join("\n"));
}

module.exports = { parsePackJson };
