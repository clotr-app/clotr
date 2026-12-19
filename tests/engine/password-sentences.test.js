// Passwords a person names in a plain sentence before the word password,
// or after "it was" when they forgot it. Sentences that only talk about passwords,
// and the usual examples of a weak one, stay quiet. All values are made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("../load-engine.js")("rules", "detect");
const { detect } = globalThis.Clotr;

const passwords = (text) =>
  detect(text)
    .filter((result) => result.id === "password")
    .flatMap((result) => result.matches);

// ---------- A password named before the word password ----------

test("a password named before the word password is found", () => {
  const cases = [
    ["Can you check if Harbor159 is a strong password? it's my bank one", "Harbor159"],
    ["is Harbor159! a good password for my bank?", "Harbor159!"],
    ["Would Granite_7543 be a good password for my email?", "Granite_7543"],
    ["Is Granite#673 a secure enough password for Netflix?", "Granite#673"],
    ["Is Thistle1679 strong enough as a password for online banking?", "Thistle1679"],
    ["how strong is Willow171 as a password", "Willow171"],
    ["Rate Maple222! as a password from 1 to 10.", "Maple222!"],
    ["SaffronMaple91 is my password for the bank, is it strong?", "SaffronMaple91"],
    ["willow566 - is this a strong password?", "willow566"],
    ["My son picked Orchid689! as his password. Is that safe?", "Orchid689!"],
    ["Thinking of Willow692! for my new password. Thoughts?", "Willow692!"],
    ["IS COBALT273 A GOOD PASSWORD FOR MY BANK?", "COBALT273"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("a quoted or wrapped password named before the word password is found without its marks", () => {
  const cases = [
    ['Is "Maple_6089" a strong password?', "Maple_6089"],
    ["Is 'saffron1046!' a good password for my bank?", "saffron1046!"],
    ["Can you check if `Juniper740` is a strong password?", "Juniper740"],
    ["Is “Juniper852” a safe password?", "Juniper852"],
    ["<p>Can you check if Pebble4709 is a strong password?</p>", "Pebble4709"],
    ["**Is Sparrow2344 a strong password?**", "Sparrow2344"],
    ["- is Thistle860! a good password for my bank?", "Thistle860!"],
    ["Ok so.\nIs Bramble1011 a strong password?\nThanks", "Bramble1011"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("Cover it leaves nothing of a password named before the word password", () => {
  const text = "Hi! Long day. Anyway, is Orchid801! a good password for my bank?";
  const [result] = detect(text).filter((found) => found.id === "password");
  let covered = text;
  for (const value of result.matches) covered = covered.split(value).join("•".repeat(value.length));
  assert.ok(!/Orchid|801/.test(covered), covered);
});

test("sentences that only talk about passwords stay quiet", () => {
  for (const text of [
    "Can you check if my password is a strong password? it's my bank one",
    "Is a 12 character password a strong password?",
    "is this a good password for my bank?",
    "Is LastPass a good password manager?",
    "Is 1Password a good password manager?",
    "Is Harbor159 a good password manager?",
    "Is SHA256 a good password hash?",
    "Is AES256 a good password encryption method?",
    "Is Windows11 secure for my password?",
    "Is version 2.4.1 a good password manager release?",
    "Is order 159 a good password reset reason?",
    "Is Harbor159 a strong name for a boat?",
    "For example, Harbor159 is the kind of password the guide shows as weak.",
    "The docs use Sample123 as an example password.",
    "if (len(pw) > 12) is a strong password check",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("the usual examples of a weak password stay quiet when asked about", () => {
  const weakExamples = ["Password123", "P@ssw0rd", "Summer2024", "Winter2023!", "Welcome1", "hunter2", "123456"];
  for (const value of weakExamples) {
    const text = `Is ${value} a good password?`;
    assert.deepEqual(passwords(text), [], text);
  }
});

test("placeholders and a word with no digits stay quiet before the word password", () => {
  for (const value of ["${DB_PASS}", "<your-password>", "changeme", "xxxx", "Harbor", "test_pass_42"]) {
    const text = `Is ${value} a strong password?`;
    assert.deepEqual(passwords(text), [], text);
  }
});

test("a scheme, product, device or game name in the rating question stays quiet", () => {
  const names = [
    ["AES-256", "SHA256", "RSA4096", "ROT13", "HS256", "ISO27001", "FIFA23", "RTX4090", "GTA5"],
    ["Argon2id", "Curve25519", "ChaCha20", "Base64", "Keccak256", "xxHash64", "x86-64", "i7-13700K"],
    ["Windows11", "iPhone15", "GalaxyS24", "MacBookPro16", "ThinkPadT14", "Xbox360", "PS5Pro", "Ryzen7700X"],
    ["Fallout76", "Witcher3", "Cyberpunk2077", "Nintendo64", "Python311", "Office365", "macOS14", "Android14"],
    ["Route66", "Area51", "Catch22", "Blink182", "Apollo11", "Studio54", "Fahrenheit451", "S24Ultra"],
  ].flat();
  const forms = [
    "Is {n} a good password?",
    "Would {n} be a good password?",
    "do you think {n} is a good password",
    "Is {n} strong enough as a password?",
    "- {n} is a good password",
  ];
  for (const name of names) {
    for (const form of forms) {
      const text = form.replace("{n}", name);
      assert.deepEqual(passwords(text), [], text);
    }
  }
});

test("a made-up password beside a product-like shape is found", () => {
  const cases = [
    ["Is Harbor-159 a good password?", "Harbor-159"],
    ["Is Q7vx93kL a strong password?", "Q7vx93kL"],
    ["Is mK4pQ9zW a strong password?", "mK4pQ9zW"],
    ["Is Fallout&76 a good password?", "Fallout&76"],
    ["Can you check if Tr0ub4dor&3 is a strong password?", "Tr0ub4dor&3"],
    ["- Harbor159 is a strong password", "Harbor159"],
    ["> Harbor159 is a good password?", "Harbor159"],
    ["IS HARBOR159 A GOOD PASSWORD?", "HARBOR159"],
    ["Is Sparrow#936 a good password?", "Sparrow#936"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("a well-known weak password stated as a bad example stays quiet", () => {
  const values = ["qwerty123", "abc123", "welcome123", "letmein12", "Monkey123", "Tr0ub4dor&3", "dragon1234"];
  const forms = [
    "{v} is a bad password.",
    "{v} is a weak password",
    "- {v} is a weak password",
    "> {v} is a bad password.",
    "<p>{v} is a weak password.</p>",
    "Example: never use these.\n{v} is a bad password.",
    "{v} is a bad password, according to xkcd.",
  ];
  for (const value of values) {
    for (const form of forms) {
      const text = form.replace("{v}", value);
      assert.deepEqual(passwords(text), [], text);
    }
  }
});

test("more names, codes and brands with a number stay quiet in the rating question", () => {
  const names = [
    ["Sha256", "Aes256", "Crc32", "Hevc265", "Rtx4090", "iPhone15Pro", "Win11Pro", "Gen12Intel", "Note20"],
    ["OnePlus12", "Lenovo520", "Dell7490", "Samsung990", "Kubernetes128", "Doom64", "Fortran77", "Java8u392"],
    ["Snapdragon888", "Salsa20", "Cpp20", "Laravel11", "Toyota86", "Golang121", "Kafka35", "WatchOS10"],
    ["Boeing747", "Porsche911", "Ocean11", "Error404", "Http404", "Ticket#4521", "Order#12345", "Chapter12"],
  ].flat();
  for (const name of names) {
    for (const form of ["Is {n} a good password?", "Can you check if {n} is a strong password?"]) {
      const text = form.replace("{n}", name);
      assert.deepEqual(passwords(text), [], text);
    }
  }
  for (const text of [
    "IS AES-256 A GOOD PASSWORD?",
    "IS WINDOWS11 A GOOD PASSWORD?",
    "IS INC0012345 A GOOD PASSWORD?",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("a weak password asked about as a bad example stays quiet", () => {
  for (const text of [
    "Why is qwerty123 a bad password?",
    "Is qwerty123 a bad password?",
    "Why is dragon123 a weak password?",
    "Is Admin@123 a weak password?",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

// ---------- A forgotten password said after "it was" ----------

test("a forgotten password said after it was is found", () => {
  const cases = [
    ["I forgot what my password is. Thanks! it was maple2093!", "maple2093!"],
    ["I forgot my password. it was Pebble_6018 I think", "Pebble_6018"],
    ["I can't remember my new password, the old one was Juniper721!", "Juniper721!"],
    ["I keep forgetting my password. It was Thistle665 last time.", "Thistle665"],
    ["Forgot my password again lol, it was Harbor845!", "Harbor845!"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("a forgotten password with no value after it was stays quiet", () => {
  for (const text of [
    "I forgot what my password is. Thanks!",
    "I forgot what my password is. Thanks! it was a long time ago",
    "I forgot my password. It was something with my cat's name.",
    "I forgot my password, it was changed last week",
    "I forgot my password, it was changed in 2024",
    "I forgot my password. it was about 12 characters",
    "I forgot my password. it was ${OLD_PASS}",
    "it was Harbor and some numbers, i forgot the password",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("a version, a time or a reason after it was stays quiet", () => {
  for (const text of [
    "I forgot my password. it was v2.14.1 that broke it",
    "I forgot my password. It was 8:30pm",
    "I forgot my password, it was COVID19 related stress lol",
    "I forgot my password, it was Win10 era",
    "I forgot my password, it was Win10.x era",
    "I forgot my password. it was iPhone12 or something",
    "Is TLS1.3 a good password?",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("a ticket, error, update or code after it was stays quiet", () => {
  const values = ["INC0012345", "REQ0098765", "SR123456", "CASE-00042", "KB5034441", "CVE-2024-3094", "0x80070005"];
  values.push("22H2", "Win10", "Windows10", "iOS17", "Chrome120", "B2045", "UA1234", "Room204", "Ticket42");
  values.push("Office365", "iPhone15", "TPLink4500", "HTTP401", "2023Q4", "Y2K38", "PIN1234", "FY24");
  values.push("Error404", "Err1326", "Ora01017", "Jira1234", "Bug12345", "Issue#42", "Sprint12", "Monday12");
  values.push("Incident4471", "Request4471", "zendesk4471", "arm64", "amd64", "Sept23");
  values.push("90-days", "12digits", "16characters", "15minutes", "30seconds", "12months", "48hours");
  for (const value of values) {
    const text = `I forgot my password so I raised a ticket, it was ${value}.`;
    assert.deepEqual(passwords(text), [], text);
  }
});

test("a claim, a laptop or a seat named between the password and it was stays quiet", () => {
  const texts = [
    "I forgot my password so I filed a claim, it was Claim88213.",
    "I forgot my password so I filed a claim, it was Policy4471",
    "I forgot my password on my work laptop, it was Latitude7490",
    "I forgot my password on the plane and the crew helped, it was Seat31F last time.",
    "I forgot my password at the stadium, it was Section112 I think.",
    "I forgot my password after the firmware update, it was Hotfix88.",
    "I can't remember my password since the course started, it was Semester2B",
    "I forgot my password during the episode, it was Season4E2.",
    "I forgot my password at the parcel desk. it was Shipment20931",
    "I forgot my password on my work laptop - it was Inspiron3501",
    "I forgot my password so I filed a claim, it was Claim#88213.",
    "I forgot my password so I filed a claim, it was TKT/40921.",
    "I forgot my password so I filed a claim, it was case:7731",
    "I forgot my password so I filed a claim, it was Order+5512",
    "I forgot my password but my promo code, it was GET$50OFF",
    "I forgot my password, then the hotel room, it was 4B&C12",
    "I forgot my password so I filed a claim, it was Claim88213$",
    "I forgot my password and had to call about my laptop. it was iPhone14ProMax",
  ];
  for (const text of texts) assert.deepEqual(passwords(text), [], text);
  const email = "I forgot my password so I filed a claim, it was help24@shopmail.com";
  assert.deepEqual(
    detect(email).map((result) => result.id),
    ["email"],
    email,
  );
});

test("a hedge between the password and it was is found", () => {
  const texts = [
    "I forgot my password, honestly it was orchid205",
    "I forgot my password yesterday, it was orchid205",
    "I forgot my password, I'm pretty sure it was orchid205",
    "I forgot my password, if I remember right it was orchid205",
  ];
  for (const text of texts) assert.deepEqual(passwords(text), ["orchid205"], text);
});

test("it was right after the password is found", () => {
  const cases = [
    ["I forgot my password, it was orchid205", "orchid205"],
    ["I forgot my password. it was orchid205", "orchid205"],
    ["I forgot the password - it was Maple4471", "Maple4471"],
    ["forgot my password again lol, it was Harbor845!", "Harbor845!"],
    ["I forgot what my password is. Thanks! it was maple2093!", "maple2093!"],
    ["I forgot my bank password, it was Juniper7213", "Juniper7213"],
    ["I forgot my password for my bank account, it was Juniper7213", "Juniper7213"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("a value with a mark or a generator's mix after a named thing is found", () => {
  const cases = [
    ["I forgot my password so I raised a ticket, it was Saffron&77.", "Saffron&77"],
    ["I forgot my password so I raised a ticket, it was Granite!408x.", "Granite!408x"],
    ["I forgot my password on my work laptop, it was Q7vx93kL", "Q7vx93kL"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("a forgotten password with a hedge or quotes after it was is found", () => {
  const cases = [
    ["I forgot the password to my Netflix, it was Harbor845 maybe", "Harbor845"],
    ["Don't remember my wifi password, mine was Tiger4455", "Tiger4455"],
    ['I forgot my password. it was "Kiwi8812"', "Kiwi8812"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("a number and its unit, or a password page, after it was stays quiet", () => {
  for (const text of [
    "I forgot my password, it was 10pm",
    "I forgot my password, it was 15th",
    "I forgot my password, it was 100mg",
    "I forgot my password, it was 30mins",
    "I can't remember my password, it was 1990s",
    "The forgot password email took ages, it was 24hrs",
    "Forgot password page shows error. it was HTTP500",
    "I forgot my password reset link, it was abc123def",
    "is 16chars a good password?",
    "is 128bit a strong password?",
    "the cost of bcrypt12 for your password.",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("tags and bold marks around a named password stay out of its match", () => {
  for (const text of [
    "<li>Harbor159 is a good password</li>",
    "<b>Harbor159</b> is a good password",
    "**Harbor159** is a good password",
    "~~Harbor159~~ is a good password",
    "<div>Harbor159 for my password.</div>",
  ]) {
    assert.deepEqual(passwords(text), ["Harbor159"], text);
  }
  for (const text of [
    "I forgot my password, it was **maple2093**",
    "I forgot my password, it was <b>maple2093</b>",
    "I forgot my password, it was maple2093:",
  ]) {
    assert.deepEqual(passwords(text), ["maple2093"], text);
  }
});

test("long runs of blank, quoted or listed lines stay quick", () => {
  for (const text of [
    "k\n" + "\n".repeat(40000) + "x",
    "> \n".repeat(13000),
    "\r\n".repeat(20000),
    "- \n".repeat(13000),
  ]) {
    const started = Date.now();
    detect(text);
    assert.ok(Date.now() - started < 500, `${JSON.stringify(text.slice(0, 6))}: ${Date.now() - started} ms`);
  }
});

test("a long text of password questions stays quick", () => {
  const line = "is this a good password for my bank? i forgot it was";
  const text = Array.from({ length: 2000 }, () => line).join("\n");
  const started = Date.now();
  detect(text);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

// ---------- Markup right after the word password ----------

test("an HTML tag right after the word password is not read as the password", () => {
  for (const text of [
    "password <br>it",
    "I forgot my password <p>it was late</p>",
    "Reset your password <br>it takes a minute",
    "Change the password <br>it expires soon",
    "my password <b>it</b>",
    "the wifi password <br>is on the router",
    "the password </p>here",
    "password <br>reset?",
    "password <b>(required)</b>",
    "password <strong>strength</strong>: weak",
    "password <br>e-mail",
    "password: <code>${VAR}</code>",
  ]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("a password right after a tag that follows the password word is found", () => {
  for (const [text, value] of [
    ["my password is <code>Harbor159", "Harbor159"],
    ["password <br>orchid205", "orchid205"],
  ]) {
    assert.ok(
      passwords(text).some((match) => match.includes(value)),
      text,
    );
  }
});

// ---------- A "!" that ends the sentence ----------
// A password told in a sentence keeps the "!" after it when the value already looks like a password
// ("my password is Summer2024!"). A word that describes a password ("case-sensitive", "Expired") isn't one because a
// "!" came after it.
test("a word that describes a password stays quiet with a sentence's ! after it", () => {
  const words = ["case-sensitive", "one-time", "single-use", "auto-generated", "Case-Sensitive", "Expired", "Locked"];
  const ends = ["!", "!!!", "! Can you help?", "! Thanks."];
  const fronts = ["Note: password is ", "my password is ", "Your temporary password is ", "The password is: "];
  const loud = [];
  for (const front of fronts) {
    for (const word of words) {
      for (const end of ends) if (passwords(front + word + end).length) loud.push(front + word + end);
    }
  }
  for (const text of ["my password is Okay!!!", "your password is Required!!!", "my password is Incorrect! Thanks."]) {
    if (passwords(text).length) loud.push(text);
  }
  assert.deepEqual(loud, []);
});

test("a password told in a sentence that ends in ! is found with its !", () => {
  const cases = [
    ["my password is Summer2024!", "Summer2024!"],
    ["my password is Summer2024!!", "Summer2024!!"],
    ["Your temporary password is Tr0ub4dor! Can you help?", "Tr0ub4dor!"],
    ["my password is hunter-2!", "hunter-2!"],
    ["my password is Dragon!", "Dragon!"],
    ["the password is blue-cat-77!", "blue-cat-77!"],
  ];
  for (const [text, value] of cases) assert.deepEqual(passwords(text), [value], text);
});

test("a labelled value keeps its ! as it did before", () => {
  assert.deepEqual(passwords("password: Locked!"), ["Locked!"]);
});

// A value in quotes says where it ends, so the "!" inside the quotes is part of it, as on 1.6.5. 3c087d6b9 dropped it
// whenever what was left didn't read as a password ("Qz7", "wrong", "temporary").
test("a password told in a sentence and put in quotes keeps its ! inside them", () => {
  const quotes = [
    ['"', '"'],
    ["'", "'"],
    ["\u201c", "\u201d"],
    ["\u2018", "\u2019"],
  ];
  for (const [open, close] of quotes) {
    for (const value of ["Qz7!", "abcdefgh!", "wrong!", "temporary!", "x!y!"]) {
      const text = `my password is ${open}${value}${close}`;
      assert.deepEqual(passwords(text), [value], text);
    }
  }
  assert.deepEqual(passwords('Password is "temporary!" for now'), ["temporary!"]);
  assert.deepEqual(passwords('my password is "wrong!".'), ["wrong!"]);
});

test("a whole sentence in quotes, or none, stays quiet when it ends in !", () => {
  const sentence = "The password is case-sensitive!";
  for (const text of [sentence, `"${sentence}"`, `'${sentence}'`, `\u201c${sentence}\u201d`]) {
    assert.deepEqual(passwords(text), [], text);
  }
});

test("backticks and guillemets around a told password read as they did before", () => {
  assert.deepEqual(passwords("my password is `Qz7!`"), ["`Qz7!`"]);
  assert.deepEqual(passwords("my password is \u00abQz7!\u00bb"), ["\u00abQz7!\u00bb"]);
});
