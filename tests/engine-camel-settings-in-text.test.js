// A camelCase setting written inside a sentence, in inline code or as a .env line reads as its snake_case twin does.
// Values and names in this file are made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("./load-engine.js")("rules", "detect");

const { detect } = globalThis.Clotr;

const PASSWORD = "Qr23xUSb!cef*kS4";
const CLIENT_SECRET = "CBG3vLYiUAend7NJvQeKT4ZzhSatSns9";
const BASE64_PASSWORD = "VHQyekFqa1YrOWlxM1hpLQ==";

function kinds(text) {
  return [...new Set(detect(text).map((finding) => finding.id))].sort();
}

function coversKind(text, value, kind) {
  return detect(text).some(
    (finding) => finding.id === kind && (finding.matches || []).some((match) => match.includes(value)),
  );
}

// ---------- Found ----------

const PASSWORD_CASES = [
  `Set \`dbPassword: ${PASSWORD}\` in the config`,
  `Please set dbPassword: ${PASSWORD} before the deploy`,
  `Use \`adminPassword=${PASSWORD}\` for staging`,
  `Set \`smtpPassword: "${PASSWORD}"\` in the yaml`,
  `dbPassword=${PASSWORD}`,
  `PORT=3000\nNODE_ENV=production\nredisPassword=${PASSWORD}\nLOG_LEVEL=info`,
  `export dbPassword=${PASSWORD}`,
  `app.dbPassword=${PASSWORD}`,
  `DbPassword=${PASSWORD}`,
  `Set dbPassword='${PASSWORD}' in your .env`,
  `ok so dbPassword:${PASSWORD} works now`,
  `The config needs dbPassword: ${PASSWORD}.`,
  `[10:42] riley: dbPassword=${PASSWORD}\n[10:43] sam: thx`,
  `<p>Set <code>dbPassword: ${PASSWORD}</code> in the config.</p>`,
  `Bitte setze dbPassword: ${PASSWORD} in der Konfiguration`,
  `In prod we use dbPassword = ${PASSWORD} and it works`,
];

test("a password under a camelCase setting in a sentence, inline code or a .env line is found", () => {
  const missed = PASSWORD_CASES.filter((text) => !coversKind(text, PASSWORD, "password"));
  assert.deepEqual(missed, []);
});

test("a client secret under a camelCase setting in a sentence or a .env line is a service token", () => {
  const texts = [
    `Set \`clientSecret: ${CLIENT_SECRET}\` in the config`,
    `Por favor pon clientSecret=${CLIENT_SECRET} en el .env`,
    `ClientSecret=${CLIENT_SECRET}`,
  ];
  const missed = texts.filter((text) => !coversKind(text, CLIENT_SECRET, "service_token"));
  assert.deepEqual(missed, []);
});

test("the base64 of a password told after a camelCase password name is found, as after the word password", () => {
  const texts = [
    `our dbPassword is ${BASE64_PASSWORD}`,
    `Our redisPassword is ${BASE64_PASSWORD}, base64 encoded`,
    `mysqlRootPassword is ${BASE64_PASSWORD} in base64`,
  ];
  const missed = texts.filter((text) => !kinds(text).includes("password"));
  assert.deepEqual(missed, []);
});

// ---------- Quiet ----------

test("placeholders, references and names under a camelCase setting in a sentence stay quiet", () => {
  const texts = [
    "Set `dbPassword: ${DB_PASSWORD}` in the config",
    "dbPassword=$DB_PASSWORD",
    "Set `dbPassword: process.env.DB_PASSWORD` in the config",
    "clientSecret=<your-password>",
    "Set `dbPassword: changeme` in the config",
    "clientSecret=xxxxxxxxxxxxxxxx",
    "Set `dbPassword: orders-db-password` in the config",
    "dbPasswordFile=/run/secrets/db_password",
    "passwordMinLength=12",
    "Set `isPasswordSet: true` in the config",
    "Where is dbPassword set? I can't find it",
    "dbPassword is required",
    "the clientSecret field is empty",
    "note: the dbPassword: field is required",
    "it printed `dbPassword: [REDACTED]` in the log",
    "our dbPassword is hashed with bcrypt",
    "the userPassword is None until login",
    "note: dbPassword: 100% of calls failed",
    "it printed `dbPassword: ****1a2b` in the log",
    "set `dbPassword: postgres#password2` in the config",
    "set `dbPassword=k8s-secret#db_password2`",
  ];
  const noisy = texts.filter((text) => kinds(text).length > 0);
  assert.deepEqual(noisy, []);
});

// A password set in a config line or an object's entry is found like its snake_case twin
// (db_password = "..."), by the step that reads a camelCase name as snake_case.
test("a password set under a camelCase name in a config line or an object is found like its twin", () => {
  const texts = [`dbPassword = "${PASSWORD}"`, `const config = { dbPassword: "${PASSWORD}" };`];
  const missed = texts.filter((text) => !kinds(text).includes("password"));
  assert.deepEqual(missed, []);
});

test("code that sets a camelCase name reads the same as before", () => {
  const texts = [
    `const dbPassword = "${PASSWORD}";`,
    "const dbPassword = process.env.DB_PASSWORD;",
    `dbPassword := "${PASSWORD}"`,
    `- dbPassword: ${PASSWORD}`,
    "interface Opts { host: string; dbPassword: string }",
  ];
  const noisy = texts.filter((text) => kinds(text).length > 0);
  assert.deepEqual(noisy, []);
});

test("a camelCase password name talked about with is stays quiet, as its snake_case twin does", () => {
  const texts = [
    "assert dbPassword is SENTINEL_1",
    "while newPassword is pw2:",
    "return oldPassword is newPassword2",
    "the newPassword is user2.password",
    "userPassword is varchar(255)",
    "the newPassword is VARCHAR(64) NOT NULL",
    "newPassword is Option<String>",
    "the resetPassword is /api/v1/reset-password",
    "confirmPassword is #confirm-pw",
    "the newPassword is 8-16 characters",
    "userPassword is 100% required",
    "adminPassword was 2024-05-01",
    "the hashedPassword is sha256:9f86d081884c7d65",
    "the newPassword is AES-256",
    "dbPassword is ****1a2b",
    "dbPassword is Kd8#mQ2vZx!pL7wR",
    "our dbPassword is c3ZjLW9yZGVycy10b2tlbg==",
    "Unser newPassword ist SHA-256",
    "Il newPassword è UTF-8",
  ];
  const noisy = texts.filter((text) => kinds(text).length > 0);
  assert.deepEqual(noisy, []);
});

test("a second camelCase setting later on the same line is read too", () => {
  const texts = [
    `Set \`tokenTtl: 3600\` and \`dbPassword: ${PASSWORD}\` in the config`,
    `Set \`passwordMinLength: 12\` and \`adminPassword: ${PASSWORD}\` in the config`,
  ];
  const missed = texts.filter((text) => !coversKind(text, PASSWORD, "password"));
  assert.deepEqual(missed, []);
});

test("a key's name made of words and numbers joined by colons stays quiet under a camelCase key name", () => {
  const texts = ["Set `sessionKey: orders:2026:list` in redis", "Set `sessionKey: user:1234:profile` in redis"];
  const noisy = texts.filter((text) => kinds(text).length > 0);
  assert.deepEqual(noisy, []);
});

test("a long line of spaced settings in a sentence is read in time that grows with the line", () => {
  // Each text is new, since a text seen before is answered from a cache.
  const line = (words, run) => `we ${run} ${"aPassword = b ".repeat(words)}`;
  const time = (text) => {
    const start = process.hrtime.bigint();
    detect(text);
    return Number(process.hrtime.bigint() - start) / 1e6;
  };
  time(line(2000, "warm"));
  const shortMs = time(line(2000, "short"));
  const longMs = time(line(16000, "long"));
  assert.ok(longMs < shortMs * 8 * 3 + 50, `8x the text took ${longMs} ms against ${shortMs} ms`);
});

// ---------- Settings about a secret ----------

const ABOUT_THE_SECRET_CASES = [
  "We use passwordEncoder: BCrypt12 for prod",
  "set `jwtSecretEncoding: Base64`",
  "Set `dbPassword: Base64` in the config",
  "the config has dbPassword: HmacSHA256 for now",
  "We use jwtSecret: UTF8 for prod",
  "the adminPassword: PKCS12 one is older",
  "Set `smtpPassword: PBKDF2WithHmacSHA512` in the config",
  "jwtSecret=PBKDF2WithHmacSHA512",
  "dbPassword=Utf16",
  "passwordEncoder=SHA512",
  "the tokenIssuer: UTF8 one is older",
  "We sign with jwtSecretAlgorithm: HS256.",
  "Set `encryptionKey: AES256` in the config",
  "the signingKey: RS256 one is older",
  "In review, passwordEncoder: SHA256 should be stronger",
  "In review, clientSecret: SHA512 should be stronger",
  "We use tokenIssuer: Auth0 for prod",
  "Set `passwordHashType: Argon2id` in the config",
  "keystoreFormat with keystorePassword: PKCS12 works",
  "set `dbPassword: Blake3` in the yaml",
  "we use passwordEncoder: BCrypt12 for prod",
  "we use dbPassword: BCrypt31 for prod",
  "we use dbPassword: Cp1252 for prod",
  "we use dbPassword: Cp850 for prod",
  "we use dbPassword: Iso885915 for prod",
  "we use dbPassword: Secp256k1 for prod",
  "Set `jwtSecretEncoding: Base64` in the config",
  "we use passwordHashing: Argon2id for prod",
  "we use passwordEncoder: SHA256.",
  "we use passwordEncoder: SHA256, then Base64",
  "we use dbPassword: SHA256; it is old",
  "we use dbPassword: SHA256: it is old",
  "(we use dbPassword: SHA256) for now",
  "[we use dbPassword: SHA256] for now",
  "Set `passwordEncoder: SHA256.` in the config",
  'Set `dbPassword: "BCrypt10."` now',
  "we use dbPassword: SHA256.\nnext line",
  "we use dbPassword: Cp437 for prod",
  "we use dbPassword: Windows-1252 for prod",
  "we use dbPassword: ISO-8859-15 for prod",
  "Set `secretEncoding: ${SECRET}` in the config",
  "we use secretEncoding: changeme for prod",
  "we use dbPasswordHashing: <hashing> for prod",
  "we use dbPassword: Curve25519 for prod",
  "we use dbPassword: Windows1252 for prod",
  "we use jwtSecret: RsaOaep256 for prod",
];

// A word and a year names something under a name that isn't a password's, and a sample's word is a placeholder.
const WORD_AND_YEAR_QUIET_CASES = [
  "we use tokenAudience: Api2024 for prod",
  "we use secretRef: Orders2024 for prod",
  "set `secretRef: Orders2024`",
  "we use tokenCache: Redis2024 for prod",
  "we use dbPassword: Example2024 for prod",
  "we use dbPassword: Placeholder2024 for prod",
];

test("a word and a year in a sentence stays quiet under a name that isn't a password's or as a sample", () => {
  for (const text of WORD_AND_YEAR_QUIET_CASES) assert.deepEqual(kinds(text), [], text);
});

test("a camelCase setting about a secret, or set to an algorithm's name, in a sentence stays quiet", () => {
  for (const text of ABOUT_THE_SECRET_CASES) assert.deepEqual(kinds(text), [], text);
});

// A weak password of a word and digits (made up) reads as its snake_case twin does.
const WEAK_PASSWORD_CASES = [
  ["We use dbPassword: Harbor2031 for prod for now", "Harbor2031"],
  ["Set `adminPassword: Orchard1987` in the config", "Orchard1987"],
  ["smtpPassword=Meadow2031", "Meadow2031"],
  ["Please change rootPassword=Lantern1987 before the demo", "Lantern1987"],
  ["Set `apiSecret: Velvet88` in the config", "Velvet88"],
  ["We use redisPassword: Falcon7 for prod for now", "Falcon7"],
  ["userPassword=Juniper2030#", "Juniper2030#"],
  ["Please change mysqlRootPassword=Copper2029! before the demo", "Copper2029!"],
  ["we use dbPassword: Camellia1985 for prod", "Camellia1985"],
  ["set `adminPassword: Scrypt2024` in the config", "Scrypt2024"],
];

test("a weak password of a word and digits after a camelCase password name in a sentence is found", () => {
  for (const [text, value] of WEAK_PASSWORD_CASES) assert.ok(coversKind(text, value, "password"), text);
});

// A word with digits that only looks like an algorithm's name, at a size the algorithm doesn't have or with a
// password's mark after it, reads as its snake_case twin does.
const ALGORITHM_LOOKALIKE_CASES = [
  ["we use dbPassword: Scrypt8 for prod", "Scrypt8"],
  ["Set `adminPassword: Bcrypt99` in the config", "Bcrypt99"],
  ["we use userPwd: Bcrypt3 for prod", "Bcrypt3"],
  ["we use userPwd: Bcrypt32 for prod", "Bcrypt32"],
  ["we use dbPassword: Iso885912 for prod", "Iso885912"],
  ["we use dbPassword: Windows1299 for prod", "Windows1299"],
  ["we use dbPassword: Iso885999 for prod", "Iso885999"],
  ["we use dbPassword: Secp999k1 for prod", "Secp999k1"],
  ["we use dbPassword: Uuid8 for prod", "Uuid8"],
  ["we use dbPassword: SHA256!", "SHA256!"],
  ["we use dbPassword: SHA256?", "SHA256?"],
  ["we use dbPassword: Md5!! for prod", "Md5!!"],
  ["we use dbPassword: Aes256? for prod", "Aes256?"],
];

test("a word with digits that only looks like an algorithm's name is found under a camelCase password name", () => {
  for (const [text, value] of ALGORITHM_LOOKALIKE_CASES) assert.ok(coversKind(text, value, "password"), text);
});

// A "?" after an algorithm's real name closes a question about the setting when the sentence asks or a closing
// word follows, so the name isn't a password there.
const ALGORITHM_QUESTION_CASES = [
  "Can I keep passwordEncoder: BCrypt12?",
  "is it dbPassword: Sha256?",
  "Is the default adminPassword: Iso88591? Asking for the docs",
  "so passwordEncoder: Cp1252? ok",
  "Why is apiSecret: secp256k1?",
  "is it secretEncoding: Base64?",
  "Should we keep dbPassword: Argon2id? It is the default",
  "wait, is it userPasswordEncoder: Utf8?",
  "Okay so, is dbPassword: Sha256?",
  "Isn't dbPassword: Sha256?",
  "Is v1.2 passwordEncoder: BCrypt12?",
  "¿Es dbPassword: Sha256?",
  "Thanks. Can I keep passwordEncoder: BCrypt12?",
  "See example.com/docs. Is dbPassword: Sha256?",
];

test("an algorithm's real name ending a question under a camelCase password or encoder name stays quiet", () => {
  for (const text of ALGORITHM_QUESTION_CASES) assert.deepEqual(kinds(text), [], text);
});

// A weak password with "?" after it is found in a question too, and an algorithm's name with "?" in a statement
// or with "!" reads as a weak password.
const QUESTION_MARK_PASSWORD_CASES = [
  ["Can I keep dbPassword: Bcrypt99?", "Bcrypt99?"],
  ["so dbPassword: Bcrypt99? ok", "Bcrypt99?"],
  ["is it adminPassword: Summer2024?", "Summer2024?"],
  ["is it dbPassword: Summer2024? ok", "Summer2024?"],
  ["Can I keep dbPassword: Cp1234?", "Cp1234?"],
  ["In review, adminPassword: Aes256? should be stronger", "Aes256?"],
  ["apiSecret=Aes256?", "Aes256?"],
  ["the smtpPass: Aes256? one is older", "Aes256?"],
  ["Finally passwordEncoder: Sha256!", "Sha256!"],
  ["Can I keep dbPassword: Sha256!", "Sha256!"],
  ["is it dbPassword: Sha256?!", "Sha256?!"],
  ["is it dbPassword: Sha256??", "Sha256??"],
  ["¿Es dbPassword: Bcrypt99?", "Bcrypt99?"],
  ["Isn't dbPassword: Summer2024?", "Summer2024?"],
  ["Hi. we use dbPassword: SHA256?", "SHA256?"],
  ["Thanks. Can I keep dbPassword: Bcrypt99?", "Bcrypt99?"],
];

test("a weak password ending in ? or ! under a camelCase password name is found, in a question too", () => {
  for (const [text, value] of QUESTION_MARK_PASSWORD_CASES) assert.ok(coversKind(text, value, "password"), text);
});

// The snake_case reader has no such word for hashing, encoding, cipher or encryption, so these names hold a
// password there, and their camelCase twins read the same.
const PASSWORD_ABOUT_WORD_CASES = [
  ["Set `secretEncoding: Spring2024` in the config", "Spring2024"],
  ["we use userPasswordHashing: Dragon2024 for prod", "Dragon2024"],
  ["we use rootPasswordCipher: Harbor2031 for prod", "Harbor2031"],
  ["smtpPasswordEncryption=Meadow2031", "Meadow2031"],
  ["we use passwordSerializer: Json2 for prod", "Json2"],
];

test("a weak password under a camelCase name ending in a word the snake_case list lacks is found", () => {
  for (const [text, value] of PASSWORD_ABOUT_WORD_CASES) assert.ok(coversKind(text, value, "password"), text);
});

// ---------- A key its own rule finds ----------

// An Azure key after AccountKey= or SharedAccessKey= is found by its own rule, label and all. The camelCase setting
// reader sees the same name, but the bare key alone isn't a finding, so it adds no second match.
const AZURE_KEY_START = "uWmnyCuMnoYFEaZr5JMK9+I5iP99CaaXAQhN/BNCG3V7G8j5Wr8L4";
const AZURE_KEY_END = "/siPYMuDdXnHzW8j10MQiyyUzPj==";
const AZURE_KEY_CASES = [
  [`AccountKey=${AZURE_KEY_START}\n${AZURE_KEY_END}`, `${AZURE_KEY_START}\n${AZURE_KEY_END}`],
  [`AccountKey=${AZURE_KEY_START}${AZURE_KEY_END}`, `${AZURE_KEY_START}${AZURE_KEY_END}`],
  [`SharedAccessKey=${AZURE_KEY_START}\n${AZURE_KEY_END}`, `${AZURE_KEY_START}\n${AZURE_KEY_END}`],
  [`set AccountKey=${AZURE_KEY_START}${AZURE_KEY_END} in the app`, `${AZURE_KEY_START}${AZURE_KEY_END}`],
];

test("an Azure account key gives one service token finding whose matches each stand alone", () => {
  for (const [text, key] of AZURE_KEY_CASES) {
    const findings = detect(text).filter((finding) => finding.id === "service_token");
    assert.equal(findings.length, 1, text);
    for (const match of findings[0].matches) {
      assert.ok(
        detect(match).some((other) => other.id === "service_token"),
        `${JSON.stringify(text)}: ${match.length} characters`,
      );
    }
    const covered = findings[0].matches.some((match) => match.includes(key));
    assert.ok(covered, text);
  }
});

test("a key under a camelCase name with no rule of its own is found from its name", () => {
  const key = `${AZURE_KEY_START}${AZURE_KEY_END}`;
  assert.ok(coversKind(`storageKey=${key}`, key, "service_token"));
  assert.ok(
    coversKind(
      `storageKey=${AZURE_KEY_START}\n${AZURE_KEY_END}`,
      `${AZURE_KEY_START}\n${AZURE_KEY_END}`,
      "service_token",
    ),
  );
});
