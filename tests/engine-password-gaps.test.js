// A password told in an ordinary sentence, with everyday words between it and the words that give it away.
// A sentence that names something else, a manager or a claim number, stays quiet. All values are made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("./load-engine.js")("rules", "detect");
const { detect } = globalThis.Clotr;

const passwords = (text) =>
  detect(text)
    .filter((result) => result.id === "password")
    .flatMap((result) => result.matches);

// ---------- A named password followed by "to" stays quiet ----------

for (const text of [
  "is Ember4410 a good password to use for work?",
  "Can you check if Maple268 is a strong password to use on my laptop?",
  "Is Sample1234 a good password to show in the docs?",
  "Would Demo4471 be a fine password to use in the test fixtures?",
  "Is Hunter22 a good password to use as the example in my security slides?",
  "Would Test1234 be an ok password to seed the demo database with?",
  "Would Fake3310 be a good password to put in sample docs?",
  "Would Mock6612 be a good password to use in the README?",
  "Would Tiger2291 be a good password to include in a tutorial?",
  "Would Acme1234 be an okay password to include in the documentation?",
  "Would Welcome99 be a good password to seed the test database with?",
  "Would Foobar42 be an okay password to use in example code?",
  "Is Sample1234 a good password to stop using?",
  "Is Demo4471 an ok password to warn people about?",
  "is Tiger2291 a good password to ban in our policy?",
  "Is Dragon4471 a good password to block on the signup form?",
  "Is Monkey8812 a good password to put on the deny list?",
  "Is Shadow7731 a good password to test the strength meter with?",
  "Is Sample1234 a good password to crack for practice?",
]) {
  test(`quiet: ${text}`, () => {
    assert.deepEqual(passwords(text), [], text);
  });
}

// ---------- A forgotten password, with a time, a place or a person before "it was" ----------

for (const [text, value] of [
  ["I forgot my password this morning, it was orchid205", "orchid205"],
  ["I forgot my password at work, it was orchid205", "orchid205"],
  ["I forgot my password, my brother says it was orchid205", "orchid205"],
  ["I forgot my password at work, it was Maple4471", "Maple4471"],
]) {
  test(`found: ${text}`, () => {
    assert.deepEqual(passwords(text), [value]);
  });
}

// ---------- Sentences that stay quiet ----------

test("a weak example, or a value that's only a word, a year or a day, stays quiet", () => {
  for (const text of [
    "qwerty123 is a bad password.",
    '"password123" is a terrible password',
    "I forgot my password this morning, it was annoying",
    "I forgot my password yesterday, it was 2019 when I set it",
    "I forgot my password at work, it was a Monday",
    "qwerty123 is a password to avoid.",
    "dragon1234 is a password to never use",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("a password manager, length or hash after the word password stays quiet", () => {
  for (const text of [
    "is Bitwarden2 a good password manager to use for work?",
    "is 12chars a good password length to use?",
    "Is SHA256 too weak a password hash for my site?",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("another thing named before it was keeps its own number quiet", () => {
  for (const text of [
    "I forgot my password while tracking my parcels this morning, it was Parcel88213",
    "I forgot my password before our cruise, it was Cabin4410",
    "I forgot my password and my router died yesterday, it was Archer2300",
    "I forgot my password at work after the flights were moved, it was Delta4471",
    "I forgot my password at the gym, so they checked my locker, it was PromoSpring25",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

// A place, a call or a desk with a or the before it has numbers of its own: a bed, a queue, a booth.
for (const text of [
  "I forgot my password at the hospital, it was Bed47.",
  "I forgot my password at the hospital, it was Bed12.",
  "I forgot my password at the hospital, it was Theatre21 I think.",
  "I forgot my password and the call got dropped, it was Queue37",
  "I forgot my password and the call got dropped, it was Ext2210 last time.",
  "I forgot my password and the call got dropped, it was Line14 I think.",
  "I forgot my password at the conference, it was Booth214.",
  "I forgot my password in the exam hall, it was Hall12B I think.",
  "I forgot my password while I was on hold with support, it was Queue37.",
  "I forgot my password and my wifi went down, it was Archer2300.",
  "I forgot my password during the fire drill, it was Zone12.",
  "I forgot my password on the day of my exam, it was Chem1011.",
  "I forgot my password at the DMV, it was Window12.",
]) {
  test(`quiet: ${text}`, () => {
    assert.deepEqual(passwords(text), []);
  });
}

// A gap that says "it" is still about the password, and so is the person who remembers it.
for (const [text, value] of [
  ["I forgot my password last night, it was maple4471", "maple4471"],
  ["I forgot my password while travelling, it was orchid205", "orchid205"],
  ["I forgot my password two days ago, it was maple4471", "maple4471"],
  ["I forgot my password after my mom changed it, it was Sparrow9034", "Sparrow9034"],
  ["I forgot my password and the help desk reset it, it was orchid205", "orchid205"],
  ["I forgot my password and the help desk reset it, it was Maple4471", "Maple4471"],
  ["I forgot my password and the help desk reset it, it was Canary5622", "Canary5622"],
  ["forgot my password earlier today lol, pretty sure it was Juniper7213", "Juniper7213"],
  ["I forgot my password at work, my sister said it was orchid205", "orchid205"],
]) {
  test(`found: ${text}`, () => {
    assert.deepEqual(passwords(text), [value]);
  });
}

// A thing named after the last "it" keeps its own label quiet.
for (const text of [
  "I forgot my password and reset it from another laptop, it was Latitude7490",
  "I forgot my password and reset it on the router, it was Archer2300",
  "I forgot my password and reset it from my old phone, it was Maple4471",
  "I forgot my password and reset it on a spare laptop, it was Orchid205",
]) {
  test(`quiet: ${text}`, () => {
    assert.deepEqual(passwords(text), [], text);
  });
}

test("talk about passwords with no password in it stays quiet", () => {
  for (const text of [
    "What makes a good password to use for work?",
    "My bank asks me to pick a new password every 90 days, is that a good password policy to follow?",
    "I forgot my password this morning, it was on a sticky note at work",
    "I forgot my password at work, my brother says it was probably the dog's name",
    "Our team wants 2 password managers to compare before Friday.",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("Cover it leaves nothing of a password told after everyday words", () => {
  const text = "I forgot my password this morning, it was orchid205";
  const [result] = detect(text).filter((found) => found.id === "password");
  let covered = text;
  for (const value of result.matches) covered = covered.split(value).join("•".repeat(value.length));
  assert.ok(!/orchid|205/.test(covered), covered);
});

// Long lines of stories and questions must stay quick.
test("a long text of stories with words in the gap stays quick", () => {
  const line = "i forgot my password this morning at work so it was not good and is it a good password to";
  const text = Array.from({ length: 2000 }, () => line).join("\n");
  const started = Date.now();
  detect(text);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});
