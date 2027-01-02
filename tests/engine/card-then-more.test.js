// A payment card with its expiry date or security code right after it. The numbers are published test numbers or made up.
"use strict";

const { assertWorkLinear } = require("../work.js");
const test = require("node:test");
const assert = require("node:assert/strict");

require("../load-engine.js")("rules", "detect", "decide");

const { detect, redact } = globalThis.Clotr;
const found = (text) => detect(text).flatMap(({ id, matches }) => matches.map((match) => `${id} ${match}`));
const repeat = (unit, length) => unit.repeat(Math.ceil(length / unit.length));

for (const [text, value] of [
  ["my card is 4111 1111 1111 1111 12/28 123", "4111 1111 1111 1111"],
  ["4111 1111 1111 1111 12/28", "4111 1111 1111 1111"],
  ["Amex 3782 822463 10005 12/28", "3782 822463 10005"],
  ["Visa: 4539148803436467 12/28", "4539148803436467"],
  ["Order number 1042, card 4539148803436467 12/28", "4539148803436467"],
  ["Visa 4539-1488-0343-6467 482", "4539-1488-0343-6467"],
  ["card number is 4539148803436467 482", "4539148803436467"],
]) {
  test(`found and hidden with a number beside it: ${JSON.stringify(text)}`, () => {
    assert.deepEqual(found(text), [`credit_card ${value}`]);
    assert.equal(redact(text, detect(text)).includes(value), false);
  });
}

test("ordinary numbers beside each other stay quiet", () => {
  const texts = [
    "Order 4111 1111 1111 1111 20 items", // no expiry and no card word
    "4539148803436467 11/12", // could be a reference and a date
    "Invoice number 4539148803436467 12/28",
    "Order number 4539148803436467 11/12 shipped 11/14",
    "Invoices:\n- 4539148803436467 11/12\n- 4111111111111111 11/14",
    "Invoice numbers: 4539148803436467 11/12, 4111111111111111 11/14",
    "Paid by card. Invoice # 4539148803436467 11/12",
    "Invoice # 4539148803436467 11/12 250 paid by Visa",
    "Bestellnummer 4539148803436467 12/2027",
    "Invoice # 4539 1488 0343 6467 11/12",
    "Invoices:\n- 4539 1488 0343 6467 11/12\n- 4111 1111 1111 1111 11/14",
    "Factura 4539-1488-0343-6467 11/12",
    "Rechnungen: 4539 1488 0343 6467 11/12",
    "card 1234 5678 9012 3456 12/28", // fails the card check
  ];
  assert.deepEqual(
    texts.filter((text) => found(text).length > 0),
    [],
  );
});

test("the work grows in step with the text", () => {
  assertWorkLinear(detect, repeat, ["4111 1111 1111 1111 12/28 ", "card 4539148803436467 482, "], 4000);
});
