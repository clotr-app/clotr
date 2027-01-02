// Hiding a long list of phones, each with its own call link, on a count of work (tests/work.js) instead of the clock.
"use strict";

const { assertWorkLinear } = require("../work.js");
const test = require("node:test");

require("../load-engine.js")("rules", "detect", "decide");

const { redact } = globalThis.Clotr;

test("hiding many phones, each with its own link, makes work in step with the text", () => {
  const list = (unit, count) =>
    Array.from({ length: count }, (_, i) => ({ phone: `+44 7700 ${900000 + i}`, link: `${unit}447700${900000 + i}` }));
  const hide = (rows) => {
    const text = rows.map(({ phone, link }) => `${phone} ${link}`).join("\n");
    redact(text, [{ id: "phone_number", name: "Phone number", matches: rows.map(({ phone }) => phone) }]);
  };
  assertWorkLinear(hide, list, ["https://wa.me/"], 1000);
});
