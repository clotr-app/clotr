// CamelCase and PascalCase setting names should use the same readers as snake_case names.
// Values and names in this file are made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("./load-engine.js")("rules", "detect");

const { detect } = globalThis.Clotr;

const HEX_KEY = ["a9f2d7c4", "b1e8065a", "3c9d2f7b", "4e1a8c6d"].join("");
const LETTER_KEY = "qRmVxKsJpWfTnYh";
const SHORT_KEY = "qR7mK2v";
const PASSWORD = "Maple7!river";
const ANGLE_PASSWORD = `<${PASSWORD}`;

function covers(text, value) {
  return detect(text).some((finding) => (finding.matches || []).some((match) => match.includes(value)));
}

function coversKind(text, value, kind) {
  return detect(text).some(
    (finding) => finding.id === kind && (finding.matches || []).some((match) => match.includes(value)),
  );
}

function missing(rows) {
  return rows.filter((row) => !covers(row.text, row.value)).map((row) => row.name);
}

const SECRET_CASES = [
  {
    name: "an angle-starting YAML password",
    text: `dbPassword: ${ANGLE_PASSWORD}`,
    value: ANGLE_PASSWORD,
  },
  {
    name: "an angle-starting quoted YAML password",
    text: `auth:\n  dbPassword: "${ANGLE_PASSWORD}"`,
    value: ANGLE_PASSWORD,
  },
  {
    name: "an angle-starting JSON password",
    text: `{"dbPassword": "${ANGLE_PASSWORD}"}`,
    value: ANGLE_PASSWORD,
  },
  {
    name: "a password in a camelCase XML element",
    text: `<adminPassword>${PASSWORD}</adminPassword>`,
    value: PASSWORD,
  },
  {
    name: "a password in a rootPassword XML element",
    text: `<rootPassword>${PASSWORD}</rootPassword>`,
    value: PASSWORD,
  },
  {
    name: "a random key in a secretKey XML element",
    text: `<secretKey>${HEX_KEY}</secretKey>`,
    value: HEX_KEY,
  },
  {
    name: "a password in a YAML flow mapping",
    text: `{ adminPassword: "${PASSWORD}" }`,
    value: PASSWORD,
  },
  {
    name: "a password in a comment after a setting",
    text: `dbPassword: # ${PASSWORD}`,
    value: PASSWORD,
  },
  {
    name: "a digit password in JSON",
    text: '{"dbPassword": "Maple4821"}',
    value: "Maple4821",
  },
  {
    name: "a digit password in YAML",
    text: "dbPassword: Maple4821",
    value: "Maple4821",
  },
  {
    name: "a short random password in JSON",
    text: `{"dbPassword": "${SHORT_KEY}"}`,
    value: SHORT_KEY,
  },
  {
    name: "a short random password in YAML",
    text: `dbPassword: ${SHORT_KEY}`,
    value: SHORT_KEY,
  },
  {
    name: "a password in a PascalCase XML element",
    text: `<DbPassword>${PASSWORD}</DbPassword>`,
    value: PASSWORD,
  },
  {
    name: "a hex key in an ApiKey XML element",
    text: `<ApiKey>${HEX_KEY}</ApiKey>`,
    value: HEX_KEY,
  },
  {
    name: "a hex key in an apiKey XML element",
    text: `<apiKey>${HEX_KEY}</apiKey>`,
    value: HEX_KEY,
  },
  {
    name: "a password on its own line in XML",
    text: `<dbPassword>\n  ${PASSWORD}\n</dbPassword>`,
    value: PASSWORD,
  },
  {
    name: "a password indented under a camelCase name",
    text: `config:\n  dbPassword:\n    ${PASSWORD}`,
    value: PASSWORD,
  },
  {
    name: "a password indented under a PascalCase name",
    text: `config:\n  DbPassword:\n    ${PASSWORD}`,
    value: PASSWORD,
  },
  {
    name: "a joined-word passphrase under a camelCase name",
    text: "dbPassword: velvet-canyon-otter-drum",
    value: "velvet-canyon-otter-drum",
  },
  {
    name: "a password with no symbol under a camelCase name",
    text: "dbPassword: Summer2024",
    value: "Summer2024",
  },
  {
    name: "a digit-free password under a camelCase name",
    text: "dbPassword: Maple!river",
    value: "Maple!river",
  },
  {
    name: "a password whose only symbol is @ under a camelCase name",
    text: "dbPassword: Tq7@vLp4wZn",
    value: "Tq7@vLp4wZn",
  },
  {
    name: "a letter-and-digit password in a CloudFormation Default",
    text: "Parameters:\n  DbPassword:\n    Type: String\n    Default: Maple4821\n",
    value: "Maple4821",
  },
  {
    name: "a word-and-number value one level under a camelCase name",
    text: "config:\n  dbPassword:\n    value: maple-4821\n",
    value: "maple-4821",
  },
  {
    name: "a passphrase under dbPassword",
    text: "dbPassword: correct horse battery staple",
    value: "correct horse battery staple",
  },
  {
    name: "a passphrase under dbPasswordRef",
    text: "dbPasswordRef: correct horse battery staple",
    value: "correct horse battery staple",
  },
  {
    name: "a letter-only key under apiKey",
    text: `apiKey: ${LETTER_KEY}`,
    value: LETTER_KEY,
  },
  {
    name: "a short random key under apiKey",
    text: `apiKey: ${SHORT_KEY}`,
    value: SHORT_KEY,
  },
];

const BLOCKING = SECRET_CASES.slice(0, 18);
const CAN_WAIT_FIXED = [SECRET_CASES[22], SECRET_CASES[24], SECRET_CASES[25], SECRET_CASES[26]];
// A passphrase, a digit-free password and a password whose only mark is @ are found like their
// snake_case twin (db_password: ...), by the step that reads a camelCase name as snake_case.
const FOUND_LIKE_TWIN = [SECRET_CASES[18], SECRET_CASES[20], SECRET_CASES[21]];
const CAN_WAIT_OPEN = [SECRET_CASES[19], SECRET_CASES[23]];

test("the camelCase and PascalCase secrets that must be caught are found", () => {
  assert.deepEqual(missing(BLOCKING), []);
});

test("the other supported camelCase examples are found", () => {
  assert.deepEqual(missing(CAN_WAIT_FIXED), []);
});

test("a password its snake_case twin finds is found under a camelCase name too", () => {
  assert.deepEqual(missing(FOUND_LIKE_TWIN), []);
});

test("ambiguous camelCase values stay quiet", () => {
  assert.deepEqual(
    CAN_WAIT_OPEN.filter((row) => detect(row.text).some((finding) => finding.group === "credentials")),
    [],
  );
});

test("a random letter-only key under a camelCase name is a service token", () => {
  const row = SECRET_CASES.find((entry) => entry.name === "a letter-only key under apiKey");
  assert.equal(coversKind(row.text, row.value, "service_token"), true);
});

test("hex keys under camelCase and PascalCase XML names are service tokens", () => {
  const rows = [SECRET_CASES[5], SECRET_CASES[13], SECRET_CASES[14]];
  const wrongKind = rows.filter((row) => !coversKind(row.text, row.value, "service_token")).map((row) => row.name);
  assert.deepEqual(wrongKind, []);
});

test("placeholders, empty XML, prose and code that reads a setting stay quiet", () => {
  const quiet = [
    "dbPassword: ${DB_PASSWORD}",
    "dbPassword: <password>",
    "dbPassword: ^2.3.1",
    "dbPassword: orders-db-2024",
    "dbPassword: myapp2024production",
    "<dbPassword></dbPassword>",
    "adminPassword: changeme",
    'const dbPassword = config.get("dbPassword");',
    "const secret = config.dbPassword;",
    // Prose and code under a camelCase name, so the passphrase catch stays on real passphrases.
    "dbPassword: must be at least eight characters",
    "dbPassword: the one in the team vault",
    "adminPassword: see the setup guide",
    "dbPassword: ask the team lead",
    "passwordField.focus();",
    "const value = getPassword();",
  ];
  const loud = quiet.filter((text) => detect(text).some((finding) => finding.group === "credentials"));
  assert.deepEqual(loud, []);
});
