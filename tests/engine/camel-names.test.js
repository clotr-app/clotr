"use strict";

// A secret under a camelCase or PascalCase setting name is found the way its snake_case twin is,
// by a last step that reads the line again with the name in snake_case. It only adds to what detect() found.
// Every value here is made up.

const test = require("node:test");
const assert = require("node:assert/strict");

const { detect, redact } = require("../load-engine.js")("rules", "detect");
const { readCamelNamesAsSnake } = globalThis.ClotrInternal;
const { bestOfPair } = require("../timing.js");

function found(text) {
  detect.forget();
  return detect(text).flatMap((result) => result.matches);
}

function withStepOff(read) {
  readCamelNamesAsSnake.off = true;
  try {
    detect.forget();
    return read();
  } finally {
    readCamelNamesAsSnake.off = false;
    detect.forget();
  }
}

// ---------- Found under camelCase and PascalCase ----------

const SETTINGS = [
  ["SETTINGS = {'clientSecret': 'Wq7Rz2Kd9Lm4Tx8Bv3Np'}", "Wq7Rz2Kd9Lm4Tx8Bv3Np"],
  ["ClientSecret = Wq7Rz2Kd9Lm4Tx8Bv3Np", "Wq7Rz2Kd9Lm4Tx8Bv3Np"],
  ['{"ClientSecret": "qTzRkWmvHbLsPd"}', "qTzRkWmvHbLsPd"],
  ['[app]\nclientSecret = "qTzRkWmvHbLsPd"', "qTzRkWmvHbLsPd"],
  ["dbPassword = Blue@Kite_2291", "Blue@Kite_2291"],
  ["const config = {\n  authToken: 'Gr8$unR1se!x',\n  port: 8080,\n};", "Gr8$unR1se!x"],
];

test("a secret under a camelCase or PascalCase setting is found like its snake_case twin", () => {
  for (const [text, value] of SETTINGS) {
    const twin = text.replace(/[A-Za-z]+(?:Secret|Password|Token)\b/, (name) =>
      name.replace(/(?<=[a-z])(?=[A-Z])/g, "_").toLowerCase(),
    );
    assert.ok(found(twin).includes(value), `the snake_case twin finds it: ${twin}`);
    assert.ok(found(text).includes(value), `found: ${text}`);
  }
});

test("Cover it hides a value the step found", () => {
  for (const [text, value] of SETTINGS) {
    detect.forget();
    const covered = redact(text, detect(text));
    assert.ok(!covered.includes(value), `covered: ${text}`);
  }
});

// ---------- Left alone ----------

const LEFT_ALONE = [
  // Code: a declaration, a statement, a member chain, a type, a comment.
  'const dbPassword = "Summer2024!";',
  "this.clientSecret = options.clientSecret;",
  "clientSecret: props.clientSecret,",
  "accessToken: AccessToken",
  '// clientSecret: "Wq7Rz2Kd9Lm4Tx8Bv3Np"',
  // A value that points somewhere or repeats the name.
  "dbPassword: ${DB_PASSWORD}",
  "clientSecret = /run/secrets/client-secret",
  'apiKey: "api-key"',
  // Pointer and public names.
  "dbPasswordRef: Blue@Kite_2291",
  "existingSecret: Gr8$unR1se!x",
  "secretName: Wq7Rz2Kd9Lm4Tx8Bv3Np",
  "publicKey: Wq7Rz2Kd9Lm4Tx8Bv3Np",
  "siteKey: Wq7Rz2Kd9Lm4Tx8Bv3Np",
];

test("code, pointers and public names get nothing added", () => {
  for (const text of LEFT_ALONE) {
    const off = withStepOff(() => found(text));
    assert.deepEqual(found(text), off, text);
  }
});

// A YAML tag in front doesn't change what the value is: a reference or a number stays one.
// The snake_case twin finds these (a known false alarm), so the step mustn't copy it.
const TAGGED_VALUES = [
  '{"dbPassword": "!ENV ${API_KEY}"}',
  '{"sessionToken": "!ENV ${API_KEY}"}',
  '{"apiSecret": "!!str 12345"}',
  '{"tokenKey": "!!str 12345"}',
];

test("a YAML tag before a reference or a number gets nothing added", () => {
  for (const text of TAGGED_VALUES) {
    const off = withStepOff(() => found(text));
    assert.deepEqual(found(text), off, text);
  }
});

// ---------- Only ever adds ----------

const MIXED = [
  ...SETTINGS.map(([text]) => text),
  ...LEFT_ALONE,
  "email me at sam@example.com\nclientSecret = Wq7Rz2Kd9Lm4Tx8Bv3Np",
  "db_password=Summer2024!\ndbPassword=Blue@Kite_2291\nAKIA4HPQ7XZ2R6TWLJ3N",
  '{"apiKey": "Gr8$unR1se!x", "client_secret": "qTzRkWmvHbLsPd", "phone": "+1 415 555 0134"}',
  "my password is Summer2024! and the clientSecret = Wq7Rz2Kd9Lm4Tx8Bv3Np",
];

test("the list with the step on starts with the list with it off", () => {
  for (const text of MIXED) {
    const off = withStepOff(() => detect(text));
    detect.forget();
    const on = detect(text);
    assert.ok(on.length >= off.length, text);
    off.forEach((before, index) => {
      const after = on[index];
      const { matches: beforeMatches, reasonOf: beforeReasons, ...beforeRest } = before;
      const { matches: afterMatches, reasonOf: afterReasons, ...afterRest } = after;
      assert.deepEqual(afterRest, beforeRest, text);
      assert.deepEqual(afterMatches.slice(0, beforeMatches.length), beforeMatches, text);
      for (const [match, reason] of beforeReasons || []) assert.equal(afterReasons.get(match), reason, text);
    });
  }
});

// ---------- Values that name a thing, in quotes ----------
// A quoted value is a string, so the snake_case reader takes it as the secret. The camelCase step adds it only when the
// value doesn't name something: a class with its package, the header a token travels in, or a path whose "\" is
// written twice in JSON.
test("a quoted class name, header name or escaped path under a camelCase setting gets nothing added", () => {
  const quiet = [
    'adminPassword: "com.example.auth.TokenService"',
    'accessToken = "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder"',
    '"jwtSecret": "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder",',
    'bearerToken: "Authorization"',
    '"redisPassword": "C:\\Program Files\\App\\keys\\app.key"',
    'redisPassword: "C:\\Users\\deploy\\secrets\\redis.txt"',
  ];
  assert.deepEqual(
    quiet.filter((text) => found(text).length),
    [],
  );
});

test("a quoted password under the same camelCase settings is still found", () => {
  for (const [text, value] of [
    ['adminPassword: "Granite!tundra7"', "Granite!tundra7"],
    ['bearerToken: "Tundra#6902"', "Tundra#6902"],
    ['"redisPassword": "D:\\hunter2"', "D:\\hunter2"],
    ['adminPassword: "x.y.z.Granite7!"', "x.y.z.Granite7!"],
    ['adminPassword: "Falcon-winter-ember-canary"', "Falcon-winter-ember-canary"],
  ]) {
    assert.ok(found(text).includes(value), text);
  }
});

// ---------- Class names against dotted passphrases ----------
// A dotted passphrase can end in a capitalised word (harbor.river.lantern.Canyon), so a capitalised ending alone doesn't
// make a value a class. A class starts with a usual package word (com, org, net, io, dev, java, javax, jakarta) or ends
// in a class word with a capital inside it (TokenService).
test("a dotted passphrase of four or five parts ending in a capitalised word is found under a camelCase password name", () => {
  const passphrases = [
    'vaultPassword: "harbor.river.lantern.Canyon"',
    "dbPassword = 'stone.meadow.ember.Raven'",
    '"adminPassword": "maple.copper.otter.Piano",',
    'masterPassword: "falcon.violet.garden.Rocket"',
    'userPassword: "pine.wheat.cloud.Zebra"',
    'vaultPassword = "ember.canyon.piano.Harbor"',
    '"dbPassword": "otter.lantern.river.Meadow",',
    'adminPassword: "copper.falcon.stone.Violet"',
    "masterPassword = 'wheat.maple.raven.Cloud'",
    'userPassword: "garden.pine.harbor.Otter"',
    'vaultPassword: "river.falcon.violet.ember.Garden"',
    "dbPassword = 'harbor.maple.stone.copper.Lantern'",
    '"adminPassword": "otter.piano.raven.wheat.Canyon",',
    'masterPassword: "cloud.zebra.pine.rocket.Meadow"',
    'userPassword: "ember.river.harbor.falcon.Violet"',
    'vaultPassword = "stone.garden.otter.cloud.Piano"',
    '"dbPassword": "wheat.canyon.lantern.maple.Raven",',
    'adminPassword: "pine.copper.zebra.harbor.Rocket"',
    "masterPassword = 'violet.meadow.stone.river.Falcon'",
    'userPassword: "raven.cloud.ember.otter.Garden"',
  ];
  assert.equal(passphrases.length, 20);
  assert.deepEqual(
    passphrases.filter((text) => !found(text).length),
    [],
  );
});

test("a class with its package, one word or two, under a camelCase setting gets nothing added", () => {
  const twoWordClasses = [
    'adminPassword: "com.example.auth.TokenService"',
    'accessToken = "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder"',
    '"jwtSecret": "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder",',
    'vaultPassword: "io.example.OidcClient"',
    "dbPassword = 'com.example.vault.KeyProvider'",
    '"userPassword": "io.jsonwebtoken.impl.DefaultJwtParser",',
    'masterPassword: "net.example.auth.PasswordEncoder"',
    'adminPassword: "dev.example.security.SecretResolver"',
  ];
  const oneWordClasses = [
    'adminPassword: "com.example.auth.Service"',
    'vaultPassword: "org.example.vault.Provider"',
    "dbPassword = 'io.example.store.Repository'",
    '"userPassword": "com.example.web.Controller",',
    'masterPassword: "net.example.auth.Encoder"',
    'accessToken = "dev.example.vault.Resolver"',
    '"jwtSecret": "java.example.crypto.Cipher",',
    'adminPassword: "jakarta.example.auth.Realm"',
  ];
  assert.equal(twoWordClasses.length, 8);
  assert.equal(oneWordClasses.length, 8);
  assert.deepEqual(
    [...twoWordClasses, ...oneWordClasses].filter((text) => found(text).length),
    [],
  );
});

// A path written in JSON has each "\" twice, so the text the engine sees has "\\" between the parts. The JS strings
// below hold four backslashes in a row, so the text holds two.
test("a JSON-escaped path with doubled backslashes under a camelCase setting gets nothing added", () => {
  const escapedPaths = [
    '"redisPassword": "C:\\\\Program Files\\\\App\\\\keys\\\\app.key"',
    'redisPassword: "C:\\\\Users\\\\deploy\\\\secrets\\\\redis.txt"',
    '"dbPassword": "D:\\\\data\\\\config\\\\db.pem",',
    'adminPassword = "C:\\\\ProgramData\\\\App\\\\vault\\\\admin.key"',
  ];
  for (const text of escapedPaths) {
    assert.ok(text.includes("\\\\") && !text.includes("\\\\\\"), `two backslashes between parts: ${text}`);
  }
  assert.deepEqual(
    escapedPaths.filter((text) => found(text).length),
    [],
  );
});

// ---------- Speed on a big paste with many finds ----------

// A customer list or a user export holds thousands of different emails and phone numbers, and one camelCase token
// setting beside them. The camelCase step has to cost about what the snake_case name costs.
function customerList(rows, tokenLine) {
  const lines = ["DATABASE_URL=postgres://localhost/app", tokenLine, "", "id,name,email,phone,signup"];
  for (let i = 0; i < rows; i++) {
    const area = String(100 + (i % 900));
    const line = String(1000 + ((i * 7) % 9000));
    lines.push(`${1000 + i},User ${i},user${i}@example.com,+1 555 ${area} ${line},2026-11-0${1 + (i % 9)}`);
  }
  return lines.join("\n");
}

function userExport(rows, tokenName) {
  const hex = (n) => (Math.imul(n + 1, 2654435761) >>> 0).toString(16).padStart(8, "0");
  const users = [];
  for (let i = 0; i < rows; i++) {
    const token = hex(i) + hex(i + 7) + hex(i + 13) + hex(i + 29);
    users.push(`  {"id": ${1000 + i}, "email": "user${i}@example.com", "${tokenName}": "${token}"}`);
  }
  return `[\n${users.join(",\n")}\n]`;
}

// A slowdown a person would notice is over 1.25 times AND over 50 ms more, the project's line for speed.
function assertAsFastAsSnake(shape, camelText, snakeText) {
  const [twin, own] = bestOfPair(
    () => detect(snakeText),
    () => detect(camelText),
    1,
    3,
  );
  const slower = own.wall > 1.25 * twin.wall && own.wall - twin.wall > 50;
  assert.ok(!slower, `${shape}: camelCase ${own.wall.toFixed(0)} ms, snake_case ${twin.wall.toFixed(0)} ms`);
}

test("a customer list with one camelCase token line is read as fast as with a snake_case name", () => {
  assertAsFastAsSnake("5,000-row list", customerList(5000, "authToken=demo"), customerList(5000, "auth_token=demo"));
});

test("a user export with a camelCase token on every row is read as fast as with a snake_case name", () => {
  assertAsFastAsSnake("6,000-row export", userExport(6000, "resetToken"), userExport(6000, "reset_token"));
});

// ---------- A find at the edge of its line ----------

// The step reads a setting's line without its carriage return, so a find that ends in one has to still count as
// covering the value, the way it did when every find was searched for in the whole text.
test("a find over a setting's value counts at either end of its line, a line break included", () => {
  const value = "Zq7fAkE9" + "mAdE4uP2";
  const readLines = [];
  const read = (line) => {
    readLines.push(line);
    return [];
  };
  for (const [text, find] of [
    [`authToken=${value}\nnext`, value],
    [`authToken=${value}\r\nnext`, value],
    [`authToken=${value}\r\nnext`, `${value}\r`],
    [`authToken=${value}\r\nnext`, `${value}\r\nnext`],
    [`first\nauthToken=${value}`, `first\nauthToken=${value}`],
    [`  "authToken": "${value}", // note\n`, `authToken": "${value}`],
    [`prefix authToken=${value} # after\r\n`, `=${value} # after\r`],
  ]) {
    readLines.length = 0;
    readCamelNamesAsSnake(text, [{ id: "password", matches: [find] }], read);
    assert.deepEqual(readLines, [], `${JSON.stringify(text)} with the find ${JSON.stringify(find)}`);
  }
  // A find on another line leaves the value for the second reading.
  readLines.length = 0;
  readCamelNamesAsSnake(`authToken=${value}\nother ${value}`, [{ id: "password", matches: [`other ${value}`] }], read);
  assert.deepEqual(readLines, [`auth_token=${value}`]);
});
