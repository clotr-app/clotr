// Passwords in settings, inline code and links, and backup, recovery and login codes.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

// ---------- Typed passwords judged by their whole value ----------
// A typed password is judged by its whole value, so one that only sounds fake ("example123!") is found, while a
// test login in a curl command stays quiet. A password in inline code stops before the closing backtick. Words after
// any secret's label read as a passphrase, under a password's ref name too, unless they name where it's kept. All
// values are made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwords = (text) =>
    detect(text)
      .filter((result) => result.id === "password")
      .flatMap((result) => result.matches);

  test("a typed password that only sounds fake is found", () => {
    for (const value of ["example123!", "aaaaaa1!", "xxxxxx99"]) {
      assert.deepEqual(passwords(`password: ${value}`), [value], value);
    }
  });

  test("a test login in a curl command stays quiet", () => {
    for (const value of ["test_pass_42", "demo-Secret-7"]) {
      assert.deepEqual(passwords("`curl -u admin:" + value + "`"), [], value);
    }
  });

  test("a setting that names what its secret is for is read, and so is one that ends like a message", () => {
    const random = "q7Rm2VxKs9JpWfTn3YhB";
    for (const name of [
      "WEBHOOK_SECRET_CANCEL_SUBSCRIPTION",
      "API_KEY_CANCEL_SERVICE",
      "webhookSecretCancelOrder",
      "SECRET_OK_SERVICE",
      "TOKEN_INVALID_ORDERS",
    ]) {
      assert.deepEqual(passwords(`${name}=${random}`), [random], name);
    }
    for (const name of [
      "WEBHOOK_SECRET_CANCEL",
      "API_KEY_CANCEL",
      "API_KEY_OK",
      "TOKEN_INVALID",
      "webhookSecretCancel",
    ]) {
      assert.deepEqual(passwords(`${name}=${random}`), [random], name);
    }
    // A dash or an underscore splits a random key into short runs.
    const split = `${random.slice(0, 5)}_${random.slice(5, 11)}-${random.slice(11)}`;
    assert.deepEqual(passwords(`WEBHOOK_SECRET_CANCEL=${split}`), [split]);
    for (const [name, value] of [
      ["password_invalid=", "Velvet-Kayak-22"],
      ["PASSWORD_CANCEL=", "Maple-Stop-4"],
    ]) {
      assert.deepEqual(passwords(name + value), [value], name);
    }
  });

  test("the word password typed as a password is found", () => {
    assert.deepEqual(passwords("my password is password"), ["password"]);
    assert.deepEqual(passwords("DB_PASSWORD=Password"), ["Password"]);
  });

  test("a password in inline code stops before the closing backtick", () => {
    for (const value of ["abcdef12", "your_password1"]) {
      assert.deepEqual(passwords("`curl -u admin:" + value + "`"), [value], value);
    }
  });

  test("words after a secret's label read as a passphrase", () => {
    const phrase = ["purple", "monkey", "dishwasher", "sunset"].join(" ");
    for (const label of ["secret: ", "client_secret: ", "SECRET=", "api_key: ", "token: ", "password: "]) {
      assert.deepEqual(passwords(label + phrase), [phrase], label);
    }
  });

  // A name ending in ref, reference or arn says where a password is kept, so a pointer there stays quiet. Separate
  // words are still a passphrase, as on 1.6.3.
  test("separate words under a password's ref name read as a passphrase", () => {
    const phrase = ["correct", "horse", "battery", "staple"].join(" ");
    for (const label of [
      "db_password_ref: ",
      "password_ref: ",
      "db_password_ref = ",
      "DB_PASSWORD_REF=",
      "  password_ref: ",
      "db_password_arn: ",
      "db_password_reference: ",
    ]) {
      assert.deepEqual(passwords(label + phrase), [phrase], label);
    }
  });

  // A sign-in note can leave "Password:" bare and put its email setting on the next line. That
  // setting is the email, so it's found as one and not as the password. A real password on the
  // next line is still the password.
  test("an email setting on the line under a bare password label is the email, not the password", () => {
    const found = (text, id) =>
      detect(text)
        .filter((result) => result.id === id)
        .flatMap((result) => result.matches);
    for (const [label, setting, email] of [
      ["Password:", "Email=sam@example.com", "sam@example.com"],
      ["password:", "email=sam.lee@example.org", "sam.lee@example.org"],
      ["Password", "EMAIL=jo@example.net", "jo@example.net"],
      ["Password:", "login_email=sam@example.com", "sam@example.com"],
      ["Password:\r", "Email=sam@example.com", "sam@example.com"],
    ]) {
      const text = `${label}\n${setting}`;
      assert.deepEqual(passwords(text), [], text);
      assert.deepEqual(found(text, "email"), [email], text);
    }
    assert.deepEqual(passwords("Password:\nHunter2!x9"), ["Hunter2!x9"]);
    assert.deepEqual(passwords("Password:\nsam@example.com!9"), ["sam@example.com!9"]);
  });

  // Only a value the email rule takes whole is an email. A setting with an "@" that the email rule
  // won't take, or takes only the tail of, is still the password, and Cover hides all of it.
  test("a password-shaped setting with an @ under a bare password label is still the password", () => {
    const cover = (text) => globalThis.Clotr.redact(text, detect(text));
    for (const setting of [
      "Wifi=Pa$$w0rd!@Home.Net",
      "pass=hunter2!@x.io",
      "key=Lucky7#@Ab.cd",
      "Email=sam@exam!ple.com",
      "x=Tr0ub4dor&3@x.io",
      "pass=Zq9!x@Lp3.Vt",
      'pass=a"b@c.io',
      "pass=.a@c.io",
    ]) {
      for (const label of ["Password:", "Password"]) {
        const text = `${label}\n${setting}`;
        assert.ok(passwords(text).includes(setting), text);
        assert.equal(cover(text), `${label}\n[REDACTED PASSWORD OR SECRET]`, text);
      }
    }
  });

  test("a pointer or a named place under a password's ref name stays quiet", () => {
    for (const text of [
      "db_password_ref: arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbCdEf",
      "db_password_ref: ${DB_PASSWORD}",
      "DbPasswordRef: !Ref DbPass",
      "password_ref: prod_db_password",
      "db_password_ref: the prod database password",
      "password_ref: prod database password",
      "password_ref: main postgres password",
      "password_ref: payments service secret",
      "password_ref: orders vault entry",
    ]) {
      assert.deepEqual(passwords(text), [], text);
    }
  });
}

// ---------- camelCase settings that name something ----------
// A camelCase setting whose value names something (a Secret's key, an env reference, a service, an id or another
// setting's name) stays quiet, as on 1.6.1. A real-looking password under the same names is still found.
// Every value here is made up.
{
  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;

  const HELM_NAMES = [
    ["adminPasswordKey", "admin-password"],
    ["userPasswordKey", "user-password"],
    ["replicationPasswordKey", "replication-password"],
    ["rootPasswordKey", "mariadb-root-password"],
    ["passwordKey", "redis-password"],
    ["postgresPasswordKey", "postgres-password"],
    ["existingSecretPasswordKey", "db-password"],
    ["secretKey", "client-secret"],
    ["tokenKey", "api-token"],
    ["apiKeyKey", "api-key"],
    ["existingSecretKey", "client-secret"],
    ["rootPasswordSecretKey", "mongodb-root-password"],
  ];

  function helmSet() {
    const rows = [];
    for (const [name, value] of HELM_NAMES) {
      rows.push({ text: `${name}: ${value}`, values: [value] });
      rows.push({ text: `auth:\n  secretKeys:\n    ${name}: ${value}`, values: [value] });
      rows.push({ text: `auth:\n  ${name}: "${value}"`, values: [value] });
    }
    const block = [
      "global:",
      "  postgresql:",
      "    auth:",
      "      existingSecret: pg-creds",
      "      secretKeys:",
      "        adminPasswordKey: postgres-password",
      "        userPasswordKey: password",
      "        replicationPasswordKey: replication-password",
    ].join("\n");
    rows.push({ text: block, values: ["postgres-password", "replication-password", "password"] });
    return rows;
  }

  const CAMEL_NAMES = [
    "accessToken",
    "clientSecret",
    "passwordRef",
    "apiKey",
    "secretKey",
    "authToken",
    "dbPassword",
    "refreshToken",
  ];
  const CAMEL_VALUES = [
    "user_id",
    "ProdKey2024",
    "OrdersDb2024",
    "my-app-secret",
    "true",
    "session",
    "Bearer",
    "none",
    "env:TOKEN",
    "oauth2",
    "accessToken",
    "SecretsManager",
  ];

  function camelSet() {
    const rows = [];
    for (const name of CAMEL_NAMES) {
      for (const value of CAMEL_VALUES) {
        rows.push({ name, text: `${name}: ${value}`, values: [value] });
        rows.push({ name, text: `config:\n  ${name}: "${value}"`, values: [value] });
      }
    }
    return rows;
  }

  // Two made-up passwords, built in parts.
  const PASSWORDS = ["Xk9#" + "mQ2!vR7z", "Maple7!" + "river"];

  function passwordSet() {
    return CAMEL_NAMES.flatMap((name) => PASSWORDS.map((pw) => ({ name, text: `${name}: ${pw}`, values: [pw] })));
  }

  // A row is flagged when a finding's match holds one of its values.
  function flagged(clotr, row) {
    return clotr.detect(row.text).some((f) => (f.matches || []).some((m) => row.values.some((v) => m.includes(v))));
  }

  const loud = (rows) => rows.filter((row) => flagged(Clotr, row)).map((row) => row.text);

  test("a Helm chart's Secret key name under its key setting is quiet", () => {
    const rows = helmSet();
    assert.equal(rows.length, 37);
    assert.deepEqual(loud(rows), []);
  });

  test("a camelCase setting's value that names something is quiet, apart from apiKey", () => {
    const rows = camelSet();
    assert.equal(rows.length, 192);
    assert.deepEqual(loud(rows.filter((row) => row.name !== "apiKey")), []);
  });

  // apiKey's label reader takes a field's or a Secret's short name, a store's reference or a code path as a
  // name. Joined words, a capitalised word with a number and another setting's name in quotes read like a
  // weak password or one that looks like code, so they're found.
  test("apiKey's values that name something are quiet, apart from words that read like a password", () => {
    const rows = camelSet().filter((row) => row.name === "apiKey");
    const expected = [
      "apiKey: ProdKey2024",
      'config:\n  apiKey: "ProdKey2024"',
      "apiKey: OrdersDb2024",
      'config:\n  apiKey: "OrdersDb2024"',
      "apiKey: my-app-secret",
      'config:\n  apiKey: "my-app-secret"',
      'config:\n  apiKey: "accessToken"',
      "apiKey: SecretsManager",
      'config:\n  apiKey: "SecretsManager"',
    ];
    assert.deepEqual(loud(rows), expected);
  });

  test("a real-looking password under a camelCase name is still found", () => {
    const found = passwordSet().filter((row) => flagged(Clotr, row));
    const names = [...new Set(found.map((row) => row.name))].sort();
    assert.deepEqual(names, [
      "accessToken",
      "apiKey",
      "authToken",
      "clientSecret",
      "dbPassword",
      "passwordRef",
      "refreshToken",
      "secretKey",
    ]);
    assert.equal(found.length, 16);
  });

  // A setting named for where a secret is kept (a Ref, Key or SecretName setting) holds a name: a key inside a Secret,
  // a Secret's own name or a path in a vault.
  const KEPT_IN_NAMES = [
    "adminPasswordKey",
    "rootPasswordSecretKey",
    "passwordKey",
    "userPasswordKey",
    "clientSecretKey",
    "passwordRef",
    "clientSecretRef",
    "passwordSecretName",
  ];
  const KEPT_IN_VALUES = [
    "adminPassword",
    "rootPassword",
    "clientSecret",
    "mysqlRootPassword",
    "pg-creds",
    "my-release-postgresql",
    "vault:" + "secret/data/db",
    "secretsmanager:" + "prod/db",
    "ref+vault:" + "//secret/db#pass",
    "vault:" + "//kv/app/db",
  ];
  // A password, secret or token setting over a Secret's name, another setting's name or an id.
  const SECRET_NAMES = ["dbPassword", "adminPassword", "clientSecret", "accessToken", "redisPassword"];
  const NAMED_VALUES = [
    "pg-creds",
    "mysql-auth",
    "app-env",
    "db-credentials",
    "orders-db",
    "oauthClient",
    "userService",
    "configMap",
    "DefaultConnection",
    "tenantId",
    "userId",
    "vault:" + "secret/data/db",
    "ref+vault:" + "//secret/db#pass",
  ];

  // One line, one level down, quoted and in JSON.
  const fourWays = (name, value) => [
    `${name}: ${value}`,
    `config:\n  ${name}: ${value}`,
    `auth:\n  ${name}: "${value}"`,
    `{"app": {"${name}": "${value}"}}`,
  ];
  const crossed = (names, values) =>
    names.flatMap((name) =>
      values.flatMap((value) => fourWays(name, value).map((text) => ({ text, values: [value] }))),
    );

  test("a Ref, Key or SecretName setting over a name or a path is quiet", () => {
    const rows = crossed(KEPT_IN_NAMES, KEPT_IN_VALUES);
    assert.equal(rows.length, 320);
    assert.deepEqual(loud(rows), []);
  });

  test("a password, secret or token setting over a Secret's name, a setting's name or an id is quiet", () => {
    const rows = crossed(SECRET_NAMES, NAMED_VALUES);
    assert.equal(rows.length, 260);
    assert.deepEqual(loud(rows), []);
  });

  // A long random key, built in parts.
  const RANDOM_KEY = "Rt4w" + "Kp9zLm2Xq7" + "Vn5Bc8Jd3Hf6Ys";

  test("a real-looking password or a random key under a Ref or Key setting is still found", () => {
    const rows = crossed(["passwordRef", "adminPasswordKey", "clientSecretRef"], [...PASSWORDS, RANDOM_KEY]);
    assert.equal(rows.length, 36);
    assert.deepEqual(
      rows.filter((row) => !flagged(Clotr, row)).map((row) => row.text),
      [],
    );
  });

  // Under a password setting a word with a year stays quiet, as on 1.6.1, since it's often a resource's name. A
  // passphrase and a password whose only mark is "@" read like a password, so they're found like their snake_case
  // twin. Built in parts.
  const UNSHAPED = ["Raven" + "2023", "velvet-" + "canyon-" + "otter-" + "drum", "1qaz" + "@WSX" + "3edc"];

  test("a word with a year is quiet under a password setting, and a passphrase or an @ as the only mark is found", () => {
    const rows = crossed(["dbPassword", "adminPassword"], UNSHAPED);
    assert.equal(rows.length, 24);
    const found = rows.filter((row) => !row.values.includes(UNSHAPED[0])).map((row) => row.text);
    assert.deepEqual(loud(rows), found);
  });

  // Names with a digit in them: a Secret's or a release's name with its version, a vault or Secrets Manager path, a
  // year or an id. Under a password, secret or token setting they stay quiet, as on 1.6.1. Built in parts.
  const DIGIT_SETTINGS = [
    "passwordRef",
    "adminPasswordKey",
    "rootPasswordSecretKey",
    "clientSecretRef",
    "userPasswordKey",
    "dbPassword",
    "clientSecret",
    "accessToken",
    "redisPassword",
  ];
  const DIGIT_NAMES = [
    "pg-creds-" + "v2",
    "postgres-db-" + "1",
    "my-release-postgresql-" + "0",
    "vault:" + "secret/data/db1",
    "secretsmanager:" + "prod/db-2024",
    "redis-auth-" + "v3",
    "orders-db-" + "2024",
    "kv-prod-" + "01",
    "keycloak-admin-" + "1",
    "app1-" + "creds",
    "ref+awssecrets:" + "//prod/db1#password",
  ];

  test("a name with a digit under a password, secret or token setting is quiet", () => {
    const rows = crossed(DIGIT_SETTINGS, DIGIT_NAMES);
    assert.equal(rows.length, 396);
    assert.deepEqual(loud(rows), []);
  });

  // The marks a name, path, link or template doesn't join with. A made-up password with a digit and one of them.
  const REAL_MARKS = ["!", "#", "%", "^", "&", "*", "?", "~"];
  const markPasswords = () => REAL_MARKS.map((mark) => "Tq7" + mark + "vLp4" + "wZn");

  test("a password with a digit and a real mark under a password, secret or token setting is still found", () => {
    const rows = crossed(DIGIT_SETTINGS, markPasswords());
    assert.equal(rows.length, 288);
    assert.deepEqual(
      rows.filter((row) => !flagged(Clotr, row)).map((row) => row.text),
      [],
    );
  });

  test("a random key under a password, secret or token setting is still found", () => {
    const rows = crossed(DIGIT_SETTINGS, [RANDOM_KEY]);
    assert.deepEqual(
      rows.filter((row) => !flagged(Clotr, row)).map((row) => row.text),
      [],
    );
  });
}

// ---------- Names and paths under a camelCase password setting ----------
// A name, path, link or version under a camelCase password setting stays quiet, as on 1.6.1, even with a digit and
// one of a password's marks in it: a version range, a link with a query, an encoded path, a home path, a bare YAML
// alias and an image digest. A real-looking password with a digit and
// a mark is still found under the same settings. Every value here is made up and built in parts.
{
  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;

  const SETTINGS = [
    "dbPassword",
    "adminPassword",
    "passwordRef",
    "passwordFile",
    "rootPassword",
    "redisPassword",
    "clientSecret",
    "accessToken",
  ];

  // One line, one level down, quoted, JSON and XML.
  const fiveWays = (name, value) => [
    `${name}: ${value}`,
    `config:\n  ${name}: ${value}`,
    `auth:\n  ${name}: "${value}"`,
    `{"app": {"${name}": "${value}"}}`,
    `<config>\n  <${name}>${value}</${name}>\n</config>`,
  ];
  const crossed = (values) =>
    SETTINGS.flatMap((name) => values.flatMap((value) => fiveWays(name, value).map((text) => ({ text, value }))));

  // A row is flagged when a finding's match holds its value.
  const flagged = (row) => Clotr.detect(row.text).some((f) => (f.matches || []).some((m) => m.includes(row.value)));
  // <passwordRef> in XML is read by the element reader, not the camelCase reader, and is left as it was.
  const loud = (values) =>
    crossed(values)
      .filter((row) => !row.text.includes("<passwordRef>"))
      .filter(flagged)
      .map((row) => row.text);

  const hex = (n, seed) => Array.from({ length: n }, (_, i) => "0123456789abcdef"[(i * 7 + seed) % 16]).join("");
  const b64 = (s) => Buffer.from(s).toString("base64");

  const QUIET = {
    "a version range": ["^2" + ".3.1", "~1" + ".4.0", "^0" + ".9.2 || ^1.0.0"],
    "a link with a query": [
      "https" + "://vault.internal:8200/v1/secret/data/db?version=2",
      "vault" + "://kv/db?version=3",
      "https" + "://secrets.example.test/v1/db?rev=4&env=prod",
    ],
    "an encoded path": ["secret" + "%2Fdb-2", "kv%2F" + "prod%2Fdb-3"],
    "a home path": ["~" + "/secrets/client2.json", "~" + "/.pgpass2", "~" + "/.config/app/db-3.key"],
    "an image digest": [
      "sha" + "256:" + hex(64, 3),
      "sha" + "512:" + hex(128, 5),
      "registry.example.test/app@" + "sha256:" + hex(64, 11),
    ],
  };

  for (const [shape, values] of Object.entries(QUIET)) {
    test(`${shape} under a camelCase password setting is quiet, as on 1.6.1`, () => {
      assert.deepEqual(loud(values), []);
    });
  }

  // Each row has a group per setting, with a 1 for each of the five ways it's flagged. Words and numbers in
  // base64 are flagged on a config's own line, since a weak password has that shape too, and read as a name
  // in XML. A path in base64 is quiet. The fifth way under passwordRef is read by the XML reader for a
  // reference's name.
  const BASE64_OF_A_NAME = [
    [b64("admin-user-" + "2024"), "11110 11110 11111 00000 11110 11110 11110 11110"],
    [b64("pg-creds-v2-" + "2024"), "00000 00000 00001 00000 00000 00000 00000 00000"],
    [b64("vault/db/" + "password-3"), "00000 00000 00001 00000 00000 00000 00000 00000"],
  ];

  test("the base64 of a name under a camelCase password setting is read by its shape", () => {
    for (const [value, expected] of BASE64_OF_A_NAME) {
      const row = SETTINGS.map((name) =>
        fiveWays(name, value)
          .map((text) => (flagged({ text, value }) ? 1 : 0))
          .join(""),
      ).join(" ");
      assert.equal(row, expected);
    }
  });

  // Bare in YAML, any alias is an alias. In quotes it's a plain value, so *defaults_2 there reads like *hunter_22, and
  // *db_password_1 there is found, as on 1.6.2.
  test("a bare YAML alias under a camelCase password setting is quiet, as on 1.6.1", () => {
    const values = [
      "*" + "defaults_2",
      "*" + "Base-Config-3",
      "*" + "db_password_1",
      "*" + "shared-db-pw-3",
      "*" + "redis_secret_2",
    ];
    const rows = SETTINGS.flatMap((name) =>
      values.flatMap((value) =>
        fiveWays(name, value)
          .slice(0, 2)
          .map((text) => ({ text, value })),
      ),
    );
    assert.deepEqual(
      rows.filter(flagged).map((row) => row.text),
      [],
    );
  });

  // Real-looking passwords with a digit and a mark, some with a "/", "#", "~", "." or "%" in them, or starting the
  // way a home path, an alias or an encoded path does.
  const PASSWORDS = [
    "Fern" + "~42!x",
    "river/" + "Stone#9",
    "pine." + "Cone#58",
    "~/Fern" + "42!",
    "*Fern" + "42!",
    "Moss%" + "41x!",
    "Tq7" + "?vLp4wZn",
    "^Tq7" + "vLp4wZn",
  ];

  test("a password with a digit and a mark under a camelCase password setting is still found", () => {
    // passwordFile holds a file's path, and the XML reader reads only <dbPassword>.
    const rows = crossed(PASSWORDS).filter((row) => !/passwordFile|<config>/.test(row.text));
    assert.deepEqual(
      rows.filter((row) => !flagged(row)).map((row) => row.text),
      [],
    );
  });

  test("a password in a link's query under a camelCase password setting is still found", () => {
    const values = PASSWORDS.slice(0, 3).map((pw) => "jdbc:postgresql" + "://db:5432/app?user=app&password=" + pw);
    const rows = SETTINGS.filter((name) => name !== "passwordFile").flatMap((name) =>
      values.flatMap((value) =>
        fiveWays(name, value)
          .slice(0, 4)
          .map((text) => ({ text, value })),
      ),
    );
    assert.deepEqual(
      rows.filter((row) => !flagged(row)).map((row) => row.text),
      [],
    );
  });

  test("a password beside a name of each shape in the same text is still found", () => {
    const names = Object.values(QUIET).map((values) => values[0]);
    const lines = names.map((value, i) => `  ${SETTINGS[i % SETTINGS.length]}: "${value}"`);
    for (const pw of PASSWORDS) {
      const text = ["app:", ...lines, `  dbPassword: "${pw}"`].join("\n");
      const found = Clotr.detect(text).flatMap((f) => f.matches || []);
      assert.ok(
        found.some((m) => m.includes(pw)),
        `the password is found among names (${pw.length} characters)`,
      );
      assert.deepEqual(
        names.filter((n) => found.some((m) => m.includes(n))),
        [],
      );
    }
  });

  // Real passwords that look a little like the names above, found as on 1.6.2. Each is built in parts.
  const FOUND_SETTINGS = SETTINGS.filter((name) => name !== "passwordFile");
  const lineDownQuotedJson = (values) =>
    FOUND_SETTINGS.flatMap((name) =>
      values.flatMap((value) =>
        fiveWays(name, value)
          .slice(0, 4)
          .map((text) => ({ text, value })),
      ),
    );
  const missed = (rows) => rows.filter((row) => !flagged(row)).map((row) => row.text);

  test("the base64 of a generated password under a camelCase password setting is found", () => {
    const generated = ["kqzm" + "tp-rTvx" + "wq-lbnc9d", "hW3k" + "Qz8L.pR2m" + "Xv7n", "ab4Xyq" + "Tn_e7Hp" + "Lm2v"];
    const values = generated.map(b64);
    const secret = (value) =>
      `apiVersion: v1\nkind: Secret\nmetadata:\n  name: orders-db\ndata:\n  dbPassword: ${value}\n`;
    const rows = [...lineDownQuotedJson(values), ...values.map((value) => ({ text: secret(value), value }))];
    assert.deepEqual(missed(rows), []);
  });

  test("a quoted password starting with * under a camelCase password setting is found", () => {
    // Quoted or in JSON, a * can't start a YAML alias, so the value is the password itself.
    const values = ["*Falcon" + "-2024", "*hunter" + "_22", "*Pass" + ".word1", "*monkey" + "_123"];
    const rows = lineDownQuotedJson(values).filter((row) => /"\*/.test(row.text));
    assert.equal(rows.length, FOUND_SETTINGS.length * values.length * 2);
    assert.deepEqual(missed(rows), []);
  });

  test("a password in a link's query under any parameter under a camelCase password setting is found", () => {
    const passwords = ["Maple" + "47!qz", "hunter" + "22#x"];
    const values = ["p", "credential", "sig", "access"].flatMap((param) =>
      passwords.map((pw) => "https" + "://cfg.internal/app?" + param + "=" + pw),
    );
    const rows = lineDownQuotedJson(values).map((row) => ({ ...row, value: row.value.split("=")[1] }));
    assert.deepEqual(missed(rows), []);
  });

  test("a quoted lowercase password starting with * and holding a secret word is found", () => {
    // In quotes YAML reads no alias and JSON has none, so *secret-123 there is the password itself.
    const values = [
      "*secret" + "-123",
      "*password" + "_1",
      "*my_" + "password1",
      "*pass" + "-word1",
      "*token" + ".2024",
    ];
    const rows = lineDownQuotedJson(values).filter((row) => /"\*/.test(row.text));
    assert.equal(rows.length, FOUND_SETTINGS.length * values.length * 2);
    assert.deepEqual(missed(rows), []);
  });

  test("a word and a number joined by - _ or . in a login link's query is found", () => {
    const passwords = ["hunter" + "-42", "summer" + "_2024", "dragon" + ".99", "Summer" + "-2024", "letmein" + ".1"];
    const values = ["p", "credential", "access", "sig"].flatMap((param) =>
      passwords.map((pw) => "https" + "://legacy.internal/login?u=admin&" + param + "=" + pw),
    );
    const rows = lineDownQuotedJson(values).map((row) => ({ ...row, value: row.value.split("&").pop().split("=")[1] }));
    assert.deepEqual(missed(rows), []);
  });

  test("a quoted lowercase password of three parts starting with * and holding a secret word is found", () => {
    // In quotes or JSON a * never starts an alias, so the whole value is the password, as on 1.6.2.
    const values = [
      "*super" + "_secret" + "_1",
      "*my" + "_db" + "_pass1",
      "*admin" + "-pass" + "-word2",
      "*root" + "_password" + "_99",
      "*my" + "_token" + "_2024",
      "*db" + "_password" + "_1",
    ];
    const rows = lineDownQuotedJson(values).filter((row) => /"\*/.test(row.text));
    assert.equal(rows.length, FOUND_SETTINGS.length * values.length * 2);
    assert.deepEqual(missed(rows), []);
  });

  test("a word and a number in a link's query under a version or place parameter is found", () => {
    // tag=hunter-42 reads like p=hunter-42, as on 1.6.2. A number, a version or plain words there stay quiet.
    const params = ["v", "ver", "version", "rev", "revision", "release", "tag", "env", "environment", "stage"];
    const passwords = ["hunter" + "-42", "summer" + "_2024", "dragon" + ".99"];
    const values = [...params, "region", "zone"].flatMap((param) =>
      passwords.map((pw) => "https" + "://cfg.internal/app?" + param + "=" + pw),
    );
    const rows = lineDownQuotedJson(values).map((row) => ({ ...row, value: row.value.split("=")[1] }));
    assert.deepEqual(missed(rows), []);
  });

  test("a password starting with * between XML tags under a camelCase password setting is found", () => {
    // XML has no aliases, so after a tag's ">" a "*" is part of the password, as on 1.6.2.
    const values = [
      "*hunter" + "_22",
      "*secret" + "-123",
      "*super" + "_secret_1",
      "*my_db" + "_pass1",
      "*Fern" + "42!",
    ];
    const rows = values.flatMap((value) => [
      { text: `<config>\n  <dbPassword>${value}</dbPassword>\n</config>`, value },
      { text: `<dbPassword>${value}</dbPassword>`, value },
    ]);
    assert.deepEqual(
      rows.filter((row) => !flagged(row)).map((row) => row.text),
      [],
    );
  });

  // A one-word head before "#" with a one-word key after it reads as a password (welcome#pass1), as on 1.6.2.
  test("a password with a secret word after # under a camelCase password setting is found", () => {
    const values = [
      "welcome" + "#pass1",
      "letmein" + "#pw22",
      "iloveyou" + "#Pass1",
      "summer" + "#key2024",
      "qwerty" + "#secret1",
    ];
    assert.deepEqual(missed(lineDownQuotedJson(values)), []);
  });

  // A Secret's name and key after "#" have a weak password's shape (dogs-rule#password1, welcome#pass_1), so they're
  // found too, as on 1.6.2.
  test("a Secret's name and key after # under a camelCase password setting are found, as on 1.6.2", () => {
    const values = [
      "db-" + "secret#password2",
      "mysql-" + "auth#root_password3",
      "pg-creds-" + "v2#adminPassword",
      "redis" + "#auth-token3",
      "mysql" + "#root_password3",
      "vault" + "#adminPassword2",
    ];
    assert.deepEqual(missed(lineDownQuotedJson(values)), []);
  });

  // The price of finding welcome#pass1: a one-word Secret name with a one-word key is flagged, as on 1.6.2.
  test("a one-word Secret name with a one-word key after # under a camelCase password setting is found", () => {
    const values = ["postgres" + "#password2", "redis" + "#password1", "vault" + "#token2", "mongo" + "#pass3"];
    assert.deepEqual(missed(lineDownQuotedJson(values)), []);
  });
}

// ---------- Base64 passwords under a camelCase setting ----------
// The base64 of a word-and-number password (welcome-1234, monkey.1234, letmein-cookie-1234) under a camelCase password
// setting is found, as on 1.6.2: in a Kubernetes Secret's data:, at a line's start and in JSON. That holds when the
// password has a word a stored name is made of too (root, db, admin, secret). Every value here is made up and built in
// parts.
{
  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;
  const b64 = (s) => Buffer.from(s).toString("base64");

  const NAMES = ["dbPassword", "adminPassword", "rootPassword", "postgresPassword", "userPassword"];
  const PASSWORDS = [
    "welcome" + "-" + "1234",
    "Welcome" + "-" + "1234",
    "sunshine" + "_" + "9876",
    "monkey" + "." + "1234",
    "letmein" + "-cookie-" + "1234",
    "qwerty" + "_" + "9876",
  ];

  const secret = (name, value) =>
    ["apiVersion: v1", "kind: Secret", "metadata:", "  name: db", "type: Opaque", "data:", `  ${name}: ${value}`].join(
      "\n",
    );
  const threeWays = (name, value) => [secret(name, value), `${name}: ${value}`, `{ "${name}": "${value}" }`];
  const flagged = (text, value) => Clotr.detect(text).some((f) => (f.matches || []).some((m) => m.includes(value)));

  test("the base64 of a word-and-number password under a camelCase password setting is found", () => {
    const missed = [];
    for (const name of NAMES) {
      for (const value of PASSWORDS.map(b64)) {
        for (const text of threeWays(name, value)) if (!flagged(text, value)) missed.push(text);
      }
    }
    assert.deepEqual(missed, []);
  });

  // Passwords that hold a store word (root, app, db, user, prod, admin, release) or a secret's word (pass, secret).
  const STORE_WORD_PASSWORDS = [
    "user" + "_hockey_" + "5604",
    "root" + ".cookie" + "1",
    "jordan" + "_db_" + "518",
    "autumn" + ".secret." + "6848",
    "app" + "-tiger-" + "4410",
    "prod" + "_maple_" + "7731",
    "admin" + ".river" + "22",
    "release" + "-falcon-" + "903",
    "pass" + "_otter_" + "2650",
  ];

  test("the base64 of a password holding a store word or a secret's word is found", () => {
    const missed = [];
    for (const name of [...NAMES, "masterPassword", "redisPassword", "mysqlRootPassword", "apiPassword"]) {
      for (const value of STORE_WORD_PASSWORDS.map(b64)) {
        for (const text of threeWays(name, value)) if (!flagged(text, value)) missed.push(text);
      }
    }
    assert.deepEqual(missed, []);
  });
}

// ---------- Passwords with a # in them ----------
// A weak password with "#" and a secret word after it, under a camelCase password setting, is found as on 1.6.2
// when the part before "#" has two parts (dogs-rule#password1) or the key after it has two words (welcome#pass_1).
// Every value here is made up and built in parts.
{
  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;

  const SETTINGS = ["dbPassword", "adminPassword", "rootPassword", "redisPassword", "clientSecret", "accessToken"];

  // One line, one level down, quoted and JSON.
  const fourWays = (name, value) => [
    `${name}: ${value}`,
    `config:\n  ${name}: ${value}`,
    `auth:\n  ${name}: "${value}"`,
    `{"app": {"${name}": "${value}"}}`,
  ];

  // The texts whose value no finding holds, or whose value Hide it leaves behind.
  function missed(values) {
    const out = [];
    for (const name of SETTINGS) {
      for (const value of values) {
        for (const text of fourWays(name, value)) {
          const found = Clotr.detect(text);
          const held = found.some((f) => (f.matches || []).some((m) => m.includes(value)));
          if (!held || Clotr.redact(text, found).includes(value)) out.push(text);
        }
      }
    }
    return out;
  }

  test("a password with a two-part head before # under a camelCase password setting is found", () => {
    const values = ["dogs-" + "rule#password1", "my_" + "dog#pw1", "blue." + "sky#pass1", "mary-" + "jane#Pass1"];
    assert.deepEqual(missed(values), []);
  });

  test("a password with a two-word key after # under a camelCase password setting is found", () => {
    const values = ["welcome" + "#pass_1", "hello" + "#passWord1", "summer" + "#Pass-2024", "iloveyou" + "#my-pass2"];
    assert.deepEqual(missed(values), []);
  });
}

// ---------- Settings in inline code ----------
// A setting written in inline code in a sentence, like "Set `secret: true` on it", names a setting and its
// value, not a password. A real password in backticks is still caught, with the closing backticks left out.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwordFinding = (text) => detect(text).find((result) => result.id === "password");

  // Made-up code sentences where the label's value is a setting word.
  const SETTINGS = [
    "Set `secret: true` on the input so the form hides it.",
    "The job gets `id-token: write` so it can sign in.",
    "Mark the field `password: required` in the schema.",
    "Use `token: auto` when the runner should pick one.",
    "Set `secret: false` on the input.",
    "Set `password: optional` in the schema.",
    "Use `token: none` here.",
    "Mark it `api_key: required` in the form.",
    "Give the job `id-token: read` too.",
    "Use `passwd: auto` for now.",
    "Set ``secret: true`` on it.",
    "Set ```secret: true``` on it.",
    '`"secret": true` hides it.',
    "Set `app.secret: true` on it.",
    "The step needs `contents: read` and `id-token: write` to run.",
    "Set `secret=true` on the input.",
    "Use `token: auto`, then run it.",
    "Use `token: auto`.",
    "Is it `token: auto`?",
    'Set `password: "required"` in it.',
    "Set `secret: 'true'` in it.",
    'Set `"secret": "true"` in it.',
    "Set `client_secret: auto` here.",
    "Use `GITHUB_TOKEN: write` in the job.",
    "> Set `secret: true` on the input.",
  ];

  for (const text of SETTINGS) {
    test(`a setting in backticks is not a password: ${text}`, () => {
      assert.equal(passwordFinding(text), undefined);
    });
  }

  // Made-up passwords in backticks, each caught with the kind and severity it had before, and the value as found.
  const PASSWORDS = [
    ["`password: Plum7!Kettle9`", "password", "Plum7!Kettle9"],
    ["Set `secret: Qx7vB2mN9pLr4tW` in the env file.", "password", "Qx7vB2mN9pLr4tW"],
    ["Use `token: hT4kP9wQ2zR7xL1m` for the runner.", "password", "hT4kP9wQ2zR7xL1m"],
    ["`api_key: Zr8Kq2Lw9Vx4Np7T` goes in the header.", "service_token", "Zr8Kq2Lw9Vx4Np7T"],
    ["The config has `passwd: Fern!Otter58` on line 3.", "password", "Fern!Otter58"],
    ["Put `DB_PASSWORD=Gl4ss#Harbor7` in your .env.", "password", "Gl4ss#Harbor7"],
    ["`db_password: Brisk*Maple306`", "password", "Brisk*Maple306"],
    ["```password: Moss9!Cinder4```", "password", "Moss9!Cinder4"],
    ["``secret: Vb6Np3Xq8Rw2Lk5``", "password", "Vb6Np3Xq8Rw2Lk5"],
    ["`app.secret: Jt5Rm8Yq2Ws7Nb4`", "password", "Jt5Rm8Yq2Ws7Nb4"],
    ["```\nsecret: Hx3Lv8Qn2Pz6Wr9\n```", "password", "Hx3Lv8Qn2Pz6Wr9"],
    ['In YAML, `password: "Quill#Ember73"` is the field.', "password", "Quill#Ember73"],
    ['`"password": "Wren&Slate918"`', "password", "Wren&Slate918"],
    ["`password: Plum7!Kettle9`!", "password", "Plum7!Kettle9"],
    ["Set `pin: 4821` on the lock.", "password", "4821"],
    ["Set `secret: true` and `password: Plum7!Kettle9` in it.", "password", "Plum7!Kettle9"],
    ["my password is `Kz8#rWq2vLp`", "password", null],
    ["My password is `Tangerine$Lamp42`.", "password", null],
  ];

  for (const [text, id, value] of PASSWORDS) {
    test(`a password in backticks is still caught: ${text}`, () => {
      const result = detect(text).find((r) => r.id === id);
      assert.ok(result, `no ${id} finding`);
      assert.equal(result.severity, "high");
      if (value) assert.deepEqual(result.matches, [value]);
    });
  }

  test("a backtick inside a password, not closing inline code, stays in the value", () => {
    const result = passwordFinding("password: Rv8`Lq3`Wn5");
    assert.ok(result);
    assert.ok(result.matches.some((match) => match.includes("`")));
  });

  // A 13 to 15 character key under a key label, written in inline code. The closing backticks still count toward
  // the 16 characters the key reader asks for, as before inline code was read, but the key is found without them.
  // Without backticks the same keys stay too short to read. Each value is made up and built from pieces.
  const KEY_LABELS = [
    "private_key",
    "access_key",
    "signing_key",
    "encryption_key",
    "master_key",
    "client_key",
    "app_key",
    "license_key",
    "service_key",
  ];
  const KEY_SOURCES = [
    ["Rq", "7v", "Lm", "2x", "Pz", "9k", "Wn", "4t", "Hb"].join(""),
    ["Plo", "ver#", "Tide", "83", "Kq", "7m"].join(""),
  ];

  for (const label of KEY_LABELS) {
    for (const source of KEY_SOURCES) {
      for (let length = 13; length <= 15; length++) {
        const key = source.slice(0, length);
        for (let ticks = 0; ticks <= 3; ticks++) {
          const fence = "`".repeat(ticks);
          const text = `Set ${fence}${label}: ${key}${fence} here.`;
          const caught = length + ticks >= 16;
          test(`a ${length} character key under ${label} in ${ticks} backticks is ${caught ? "caught" : "quiet"}`, () => {
            const result = detect(text).find((r) => r.id === "service_token");
            if (!caught) {
              assert.equal(result, undefined);
              return;
            }
            assert.ok(result, "no service_token finding");
            assert.equal(result.severity, "high");
            assert.deepEqual(result.matches, [key]);
          });
        }
      }
    }
  }

  // A question mark after the inline code counts toward the key's length too, as it did before inline code was read.
  // A full stop never did. Either way the key is found alone.
  for (const [end, counts] of [
    ["?", 1],
    [".", 0],
  ]) {
    for (let length = 12; length <= 15; length++) {
      for (let ticks = 1; ticks <= 3; ticks++) {
        const key = KEY_SOURCES[0].slice(0, length);
        const fence = "`".repeat(ticks);
        const text = `Is it ${fence}signing_key: ${key}${fence}${end}`;
        const caught = length + ticks + counts >= 16;
        test(`a ${length} character key in ${ticks} backticks before "${end}" is ${caught ? "caught" : "quiet"}`, () => {
          const result = detect(text).find((r) => r.id === "service_token");
          if (!caught) {
            assert.equal(result, undefined);
            return;
          }
          assert.ok(result, "no service_token finding");
          assert.equal(result.severity, "high");
          assert.deepEqual(result.matches, [key]);
        });
      }
    }
  }
}

// ---------- Code words in inline code ----------
// A setting in inline code whose value is a short code word with a number ("md5", "kv2"), a camelCase name that ends
// in Secret under a secret's or a token's name ("jwtSecret"), or a code name under a .value name ("token.value: useState") stays quiet, as the same
// setting does when it is read without a second look at its closing backticks.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const credentials = (text) => detect(text).filter((result) => result.group === "credentials");

  // Made-up words, joined from pieces at run time.
  const join = (...parts) => parts.join("");
  const SHORT_WORDS = [join("md", "5"), join("kv", "2"), join("oauth", "2"), join("ec", "2"), join("rc", "1")];
  const SECRET_NAMES = [join("client", "Secret"), join("jwt", "Secret"), join("app", "Secret")];
  const DOT_VALUE_NAMES = [join("use", "State"), join("config", "Map"), join("staging", "2"), join("release-", "2026")];
  const NAMES = ["password", "secret", "token", "db_password", "client_secret"];
  const WRAPPERS = [
    (name, value) => "Then run it with `" + name + "=" + value + "` set.",
    (name, value) => "Set `" + name + ": " + value + "` in the config and restart.",
    (name, value) => "Repro: with `" + name + "=" + value + "` the login page 500s.",
  ];

  // Under a password's own name a camelCase value ending in Secret is read as the password, so those names are
  // checked with the short words only.
  const PASSWORD_NAMES = new Set(["password", "db_password"]);
  for (const value of [...SHORT_WORDS, ...SECRET_NAMES]) {
    for (const name of NAMES) {
      if (SECRET_NAMES.includes(value) && PASSWORD_NAMES.has(name)) continue;
      test(`a code word under ${name} in inline code stays quiet: ${value}`, () => {
        for (const wrap of WRAPPERS) assert.deepEqual(credentials(wrap(name, value)), [], wrap(name, value));
      });
    }
  }

  for (const value of DOT_VALUE_NAMES) {
    test(`a code name under token.value in inline code stays quiet: ${value}`, () => {
      for (const wrap of WRAPPERS) {
        assert.deepEqual(credentials(wrap("token.value", value)), [], wrap("token.value", value));
      }
    });
  }

  test("real config lines with a short code word in inline code stay quiet", () => {
    for (const text of [
      "In postgresql.conf, set `password_encryption = " + join("md", "5") + "` for the old clients.",
      "Vault mounts it with `secret_engine: " + join("kv", "2") + "`.",
      "We use `auth_token: " + join("oauth", "2") + "` in the gateway config.",
      "Set `secret_backend: " + join("ec", "2") + "` on the role.",
      "Pass `secret: " + join("jwt", "Secret") + "` into the middleware.",
      "Set `token.value: " + join("use", "State") + "` there.",
    ]) {
      assert.deepEqual(credentials(text), [], text);
    }
  });

  // Under .ref or .arn the value names where the secret is kept, so a code name there stays quiet too.
  for (const name of ["password.ref", "db.password.arn"]) {
    test(`a code name under ${name} in inline code stays quiet`, () => {
      for (const wrap of WRAPPERS) {
        const text = wrap(name, join("use", "Memo"));
        assert.deepEqual(credentials(text), [], text);
      }
    });
  }
}

// ---------- Passwords in inline code ----------
// A password setting written in inline code in a sentence, like "Set `db.password.value=…` first", is still read
// when its value is a word and a number or two words in camelCase. The value is found without the closing backticks.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwordValues = (text) =>
    detect(text)
      .filter((result) => result.group === "credentials")
      .flatMap((result) => result.matches);

  // Made-up values, joined from pieces at run time.
  const VALUES = [
    ["word and number", ["jordan", "-", "4417"].join("")],
    ["word and number", ["maple", "_", "2093"].join("")],
    ["word and number", ["falcon", "-", "6188"].join("")],
    ["camelCase words", ["my", "Monkey"].join("")],
    ["camelCase words", ["top", "Secret"].join("")],
    ["camelCase words", ["big", "Shadow"].join("")],
  ];
  const NAMES = ["db.password.value", "password", "db_pin_ref", "admin.password.value"];
  const WRAPPERS = [
    ["=", (name, value) => "Then run it with `" + name + "=" + value + "` set."],
    [":", (name, value) => "Set `" + name + ": " + value + "` in the config and restart."],
  ];

  for (const [shape, value] of VALUES) {
    for (const name of NAMES) {
      for (const [sign, wrap] of WRAPPERS) {
        test(`${shape} under ${name} with ${sign} in inline code is found without its backtick`, () => {
          const found = passwordValues(wrap(name, value));
          assert.ok(found.includes(value), `found ${found.length} value(s), none the password`);
          assert.ok(!found.some((match) => match.includes("`")), "a backtick was kept on the value");
        });
      }
    }
  }

  // The same settings with a setting word stay quiet.
  for (const word of ["true", "required", "auto", "write", "none", "optional"]) {
    for (const name of NAMES) {
      test(`a setting word under ${name} in inline code stays quiet: ${word}`, () => {
        assert.deepEqual(passwordValues("Set `" + name + ": " + word + "` in the config."), []);
      });
    }
  }

  // A name in code or a type in the same place stays quiet, as it does without the backticks.
  for (const value of ["secretKeyRef", "hashedPassword", "passwordInput", "SecretStr", "getPassword()"]) {
    for (const name of ["pw_value", "secret_arn", "token_ref", "access_token.value", "PASSWD_ARN"]) {
      test(`a code name under ${name} in inline code stays quiet: ${value}`, () => {
        assert.deepEqual(passwordValues("Set `" + name + ": " + value + "` in the config and restart."), []);
        assert.deepEqual(passwordValues("Then run it with `" + name + "=" + value + "` set."), []);
      });
    }
  }
}

// ---------- Passwords under a .ref or .arn name ----------
// A password setting in inline code is read by its name. Under a password's name, a camelCase phrase that ends in
// Secret ("ourSecret") is the password, and under a password's .ref or .arn name a word and a year is too. The value
// is found without the closing backticks. A code name under .ref stays quiet.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwordValues = (text) =>
    detect(text)
      .filter((result) => result.group === "credentials")
      .flatMap((result) => result.matches);

  // Made-up values, joined from pieces at run time.
  const join = (...parts) => parts.join("");
  const WRAPPERS = [
    ["=", (name, value) => "Then run it with `" + name + "=" + value + "` set."],
    [":", (name, value) => "Set `" + name + ": " + value + "` in the config and restart."],
  ];
  const CASES = [
    [
      join("our", "Se", "cret"),
      ["password", "db_password", "DB_PASSWORD", "pwd", "db.password.value", "db.clave.value"],
    ],
    [join("sweet", "Se", "cret"), ["passwd", "admin.pass.value", "db.password.ref", "db.password.arn"]],
    [join("nana", "Se", "cret"), ["password", "admin.pass.ref", "password_ref", "DB_PASS_ARN"]],
    [join("maple", "19", "90"), ["db.password.ref", "admin.pass.ref", "db.password.arn", "db.clave.ref"]],
    [join("jordan", "-", "20", "11"), ["db.password.ref", "db.pwd.arn"]],
  ];

  for (const [value, names] of CASES) {
    for (const name of names) {
      for (const [sign, wrap] of WRAPPERS) {
        test(`a password under ${name} with ${sign} in inline code is found: ${value.slice(0, 3)}..`, () => {
          const found = passwordValues(wrap(name, value));
          assert.ok(found.includes(value), `found ${found.length} value(s), none the password`);
          assert.ok(!found.some((match) => match.includes("`")), "a backtick was kept on the value");
        });
      }
    }
  }

  // A value that says where the secret is kept stays quiet under .ref and .arn, as do a code name and a setting word.
  const QUIET = [
    join("use", "Memo"),
    join("config", "Map"),
    "vault/prod/db",
    "op://vault/db/password",
    "${DB_PASS}",
    "true",
    "required",
    "auto",
  ];
  for (const value of QUIET) {
    for (const name of ["db.password.ref", "admin.pass.arn"]) {
      test(`a reference or code name under ${name} in inline code stays quiet: ${value}`, () => {
        for (const [, wrap] of WRAPPERS) assert.deepEqual(passwordValues(wrap(name, value)), [], wrap(name, value));
      });
    }
  }

  // Under a secret's or a token's name, a camelCase name ending in Secret still names one.
  for (const name of ["secret", "client_secret", "token", "api_token"]) {
    test(`a Secret name under ${name} in inline code stays quiet`, () => {
      for (const [, wrap] of WRAPPERS) {
        for (const value of [join("client", "Secret"), join("jwt", "Secret")]) {
          assert.deepEqual(passwordValues(wrap(name, value)), [], wrap(name, value));
        }
      }
    });
  }
}

// ---------- Passwords under dotted names ----------
// Under a password's dotted .ref, .arn or .reference name in inline code, a password written as two camelCase words
// or as a word and one digit is found, as it is under the password's own name. The value is found without the
// closing backticks.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwordValues = (text) =>
    detect(text)
      .filter((result) => result.group === "credentials")
      .flatMap((result) => result.matches);

  // Made-up values, joined from pieces at run time.
  const join = (...parts) => parts.join("");
  const WRAPPERS = [
    ["=", (name, value) => "Then run it with `" + name + "=" + value + "` set."],
    [":", (name, value) => "Set `" + name + ": " + value + "` in the config and restart."],
  ];
  const VALUES = [
    join("purple", "Mon", "key"),
    join("gato", "Ne", "gro"),
    join("sunny", "Bea", "ch"),
    join("sun", "shine", "1"),
    join("dragon", "5"),
    join("jordan", "-", "4"),
  ];
  const NAMES = ["db.password.ref", "db.password.arn", "db.password.reference", "admin.pass.ref", "db.clave.ref"];

  for (const value of VALUES) {
    for (const name of NAMES) {
      for (const [sign, wrap] of WRAPPERS) {
        test(`a password under ${name} with ${sign} in inline code is found: ${value.slice(0, 3)}..`, () => {
          const found = passwordValues(wrap(name, value));
          assert.ok(found.includes(value), `found ${found.length} value(s), none the password`);
          assert.ok(!found.some((match) => match.includes("`")), "a backtick was kept on the value");
        });
      }
    }
  }
}

// ---------- Quoted or digit-first passwords under dotted names ----------
// In inline code, a password in quotes under a password's own .value, or one that starts with digits, is found
// the way the same password is found unquoted or under the password's own name. In quotes under .ref or .arn it is
// a name for where the password is kept, and stays quiet as in 1.6.4. Placeholders, code names and code that only
// reads a setting stay quiet. Every value is made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwordValues = (text) =>
    detect(text)
      .filter((result) => result.group === "credentials")
      .flatMap((result) => result.matches);

  // Made-up values, joined from pieces at run time.
  const join = (...parts) => parts.join("");
  const inCode = (setting) => "Set `" + setting + "` in the config.";
  const NAMES = ["db.password.value", "db.password.ref", "db.password.arn", "admin.pass.ref", "db.pwd.reference"];
  const POINTS = NAMES.filter((name) => !name.endsWith(".value"));
  const VALUES = ["db.password.value", "admin.pass.value", "db.pwd.value"];
  const SIGNS = ["=", ": "];
  const QUOTES = ["'", '"'];

  const QUOTED = [
    join("my", "Mon", "key"),
    join("maple", "_", "2093"),
    join("dragon", "5"),
    join("jordan", "-", "2011"),
  ];
  for (const value of QUOTED) {
    test(`a quoted password under a password's .value in inline code is found: ${value.slice(0, 3)}..`, () => {
      for (const name of VALUES) {
        for (const sign of SIGNS) {
          for (const quote of QUOTES) {
            const text = inCode(name + sign + quote + value + quote);
            assert.deepEqual(passwordValues(text), [value], text);
          }
        }
      }
    });
  }

  const DIGIT_FIRST = [join("3638", "tiger"), join("2024", "dragon"), join("12", "tiger"), join("1990", "_", "maple")];
  for (const value of DIGIT_FIRST) {
    test(`a digit-first password under a password's dotted name in inline code is found: ${value.slice(0, 3)}..`, () => {
      for (const name of NAMES) {
        for (const sign of SIGNS) {
          for (const quote of POINTS.includes(name) ? [""] : ["", ...QUOTES]) {
            const text = inCode(name + sign + quote + value + quote);
            assert.deepEqual(passwordValues(text), [value], text);
          }
        }
      }
    });
  }

  // A quoted name under .ref or .arn says where the password is kept ('mainDb'), and a quoted password has the
  // same shape there, so both stay quiet, as in 1.6.4.
  test("a quoted name under a password's .ref or .arn in inline code stays quiet", () => {
    const loud = [];
    const owners = ["db", "app", "mysql", "spring.datasource", "admin"];
    const firsts = ["main", "prod", "user", "orders", "billing"];
    const seconds = ["Db", "Creds", "Vault", "Replica", "Login"];
    const assigns = ["='%'", '="%"', ": '%'", " = '%'"];
    for (const owner of owners) {
      for (const role of ["ref", "arn"]) {
        for (const [index, first] of firsts.entries()) {
          const name = first + seconds[index];
          for (const assign of assigns) {
            const text = inCode(owner + ".password." + role + assign.replace("%", name));
            if (passwordValues(text).length) loud.push(text);
          }
        }
      }
    }
    for (const value of [...QUOTED, join("app", "Secret"), join("db", "01"), join("vault", "2"), join("Prod", "Db")]) {
      for (const name of POINTS) {
        for (const quote of QUOTES) {
          const text = inCode(name + "=" + quote + value + quote);
          if (passwordValues(text).length) loud.push(text);
        }
      }
    }
    assert.deepEqual(loud, []);
  });

  // Capitals joined by "_" and ending in digits name an environment variable, quoted or not, under any dotted name.
  test("an environment variable's name with a number under a password's dotted name in inline code stays quiet", () => {
    const loud = [];
    const heads = ["DB", "PG", "PROD_DB", "MYSQL", "REDIS"];
    const words = ["PASSWORD", "PASS", "PWD", "SECRET"];
    // "DB_PASSWORD2" under .value warns in 1.6.4 too, through another reading, so it isn't in this list.
    const ends = ["_1", "_2", "_V2", "_2024", "_PRIMARY_1"];
    for (const head of heads) {
      for (const word of words) {
        for (const end of ends) {
          const value = head + "_" + word + end;
          for (const name of NAMES) {
            for (const quote of ["", ...QUOTES]) {
              const text = inCode(name + "=" + quote + value + quote);
              if (passwordValues(text).length) loud.push(text);
            }
          }
        }
      }
    }
    for (const value of [join("SECRET", "_V2"), join("PG", "_PASS_1"), join("TOKEN", "_2024")]) {
      const text = inCode("api.token.value: '" + value + "'");
      if (passwordValues(text).length) loud.push(text);
    }
    assert.deepEqual(loud, []);
  });

  // Capitals and digits with no "_" between words are a password, not a variable's name.
  test("a quoted password with capitals and digits under a password's .value in inline code is found", () => {
    for (const value of [join("Dragon", "2026"), join("Maple", "_", "2093"), join("TIGER", "3638")]) {
      for (const name of VALUES) {
        const text = inCode(name + "='" + value + "'");
        assert.deepEqual(passwordValues(text), [value], text);
      }
    }
  });

  test("placeholders, code names and units under a password's dotted name in inline code stay quiet", () => {
    const values = [
      "${DB_PASS}",
      "<code>",
      "changeme",
      "xxxx",
      "",
      "2fa",
      "3des",
      "64bit",
      "12chars",
      "30days",
      "90days",
      "100ms",
      "8digits",
      "5xx",
    ];
    const loud = [];
    for (const value of values) {
      for (const name of NAMES) {
        for (const quote of ["", ...QUOTES]) {
          const text = inCode(name + "=" + quote + value + quote);
          if (passwordValues(text).length) loud.push(text);
        }
      }
    }
    // A code name says where the password is kept under .ref or .arn.
    for (const value of [join("use", "Memo"), join("config", "Map")]) {
      for (const name of POINTS) {
        for (const quote of ["", ...QUOTES]) {
          const text = inCode(name + "=" + quote + value + quote);
          if (passwordValues(text).length) loud.push(text);
        }
      }
    }
    assert.deepEqual(loud, []);
  });

  test("code that only reads a password setting in inline code stays quiet", () => {
    for (const code of [
      "config.password.length",
      "user.password = hash(input)",
      'secret.value ?? ""',
      "db.password.ref = vault.get('db')",
      "const ref = db.password.ref;",
      "if (db.password.value === '') return;",
    ]) {
      assert.deepEqual(passwordValues(inCode(code)), [], code);
    }
  });
}

// ---------- A word and a year under a token's or secret's own .value ----------
// In inline code, a token's or a secret's own .value holds it, so a word and a year reads there as it does under the
// name without .value (`api.token: summer2024`). Code names and versions stay quiet. Every value is made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwordValues = (text) =>
    detect(text)
      .filter((result) => result.group === "credentials")
      .flatMap((result) => result.matches);

  const join = (...parts) => parts.join("");
  const inCode = (setting) => "Set `" + setting + "` in the config.";
  const NAMES = ["api.token.value", "app.secret.value", "auth.token.value", "client.secret.value"];

  test("a word and a year under a token's or secret's .value in inline code is found", () => {
    for (const value of [join("maple", "2093"), join("summer", "2024"), join("jordan", "1990")]) {
      for (const name of NAMES) {
        for (const sign of ["=", ": "]) {
          const text = inCode(name + sign + value);
          assert.deepEqual(passwordValues(text), [value], text);
        }
      }
    }
  });

  test("code names and versions under a token's or secret's .value in inline code stay quiet", () => {
    const loud = [];
    const values = ["staging2", "replica2", "useState", "v2024", "rc2024", "oauth2", "sha256", "${TOKEN}"];
    for (const value of [...values, "release-2026", "release_2026", "build.2025"]) {
      for (const name of NAMES) {
        const text = inCode(name + "=" + value);
        if (passwordValues(text).length) loud.push(text);
      }
    }
    assert.deepEqual(loud, []);
  });

  // The name alone, or code that only reads the setting, is quiet too.
  test("a token's or secret's .value read in inline code stays quiet", () => {
    for (const code of [
      'secret.value ?? ""',
      "api.token.value",
      "const t = api.token.value;",
      "api.token.value.length",
    ]) {
      assert.deepEqual(passwordValues(inCode(code)), [], code);
    }
  });
}

// ---------- A capitalised word under client_secret_ref ----------
// In inline code, a capitalised word under a client secret's _ref name is found, as a lowercase one with a digit is.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  test("a capitalised word under client_secret_ref in inline code is found", () => {
    const value = "Pine" + "apple";
    for (const sign of ["=", ": "]) {
      const text = "Set `client_secret_ref" + sign + value + "` there.";
      const found = detect(text).flatMap((result) => result.matches);
      assert.deepEqual(found, [value], text);
    }
  });
}

// ---------- A password's own .value ----------
// A password's own .value (db.password.value=…) is the password, so it's read like db.password=… The values are
// made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwords = (text) =>
    detect(text)
      .filter((result) => result.id === "password")
      .flatMap((result) => result.matches);

  test("a password under .value is found", () => {
    for (const [text, value] of [
      ["db.password.value=abcdef12", "abcdef12"],
      ["db.password.value=changeme123", "changeme123"],
      ["db.password.value=3638tiger", "3638tiger"],
      ["`db.password.value=3638tiger`", "3638tiger"],
      ['Set `db.password.value: "maple_2093"` in the config.', "maple_2093"],
      ["db.passwd.value=river_7781", "river_7781"],
    ]) {
      assert.deepEqual(passwords(text), [value], text);
    }
  });
}

// ---------- Names that end in a role word ----------
// A secret under a name that ends in a role word: Value, Ref, Reference or Arn, written camelCase, PascalCase, with
// a dot or an underscore. The value is found whole, and a plain value under such a name stays as it was.
// Every value here is made up.
{
  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;

  // A made-up key, in two parts so this line isn't key-shaped to a secret scanner.
  const KEY = "Zq7fAkE9mAdE4" + "uP2xK8vN3tR6wB1";
  const PW = "Maple7!river";
  const PHRASE = "copper-meadow-falcon";

  // Each password and service_token finding as "kind=[matches]", or "quiet".
  function read(text) {
    return (
      Clotr.detect(text)
        .filter((f) => f.id === "password" || f.id === "service_token")
        .map((f) => `${f.id}=${JSON.stringify(f.matches)}`)
        .join(" ") || "quiet"
    );
  }

  // The matches of every password and service_token finding, in one list.
  function matches(text) {
    return Clotr.detect(text)
      .filter((f) => f.id === "password" || f.id === "service_token")
      .flatMap((f) => f.matches);
  }

  test("a secret under a name ending in Value, Ref, Reference or Arn is found whole", () => {
    const rows = [
      [`<SecretValue>${PW}</SecretValue>`, PW],
      [`<passwordValue>${PW}</passwordValue>`, PW],
      [`apiKeyRef: ${KEY}`, KEY],
      [`const apiKeyRef = '${KEY}';`, KEY],
      [`stripe_key_ref: ${KEY}`, KEY],
      [`<PasswordRef>${PW}</PasswordRef>`, PW],
      [`<passwordReference>${PW}</passwordReference>`, PW],
      [`<secretArn>${KEY}</secretArn>`, KEY],
      [`db.password.value=${PHRASE}`, PHRASE],
      [`db.password.ref=${PW}`, PW],
      [`app.secret.arn=${KEY}`, KEY],
    ];
    for (const [text, value] of rows) {
      const found = matches(text);
      assert.ok(found.length > 0, `not found: ${text}`);
      for (const m of found) assert.equal(m, value, `found more or less than the value: ${text}`);
      const covered = Clotr.redact(text, Clotr.detect(text));
      assert.ok(
        !covered.includes(value.slice(0, 6)) && !covered.includes(value.slice(-6)),
        `Cover it left part: ${text}`,
      );
    }
  });

  test("a plain value of joined words under a role-word name stays as it was", () => {
    for (const text of [
      "apiKeyRef: stripe-live-key",
      `<password_ref>${PHRASE}</password_ref>`,
      `<db-password-ref>${PHRASE}</db-password-ref>`,
      `<passwordRef>${PHRASE}</passwordRef>`,
      `<secretValue>${PHRASE}</secretValue>`,
      `stripe_key_ref: ${PHRASE}`,
    ]) {
      assert.equal(read(text), "quiet", text);
    }
  });

  test("a role-word name holding a pointer, code or nothing stays as it was", () => {
    const rows = [
      ["const passwordRef = useRef(null);", "quiet"],
      ["const passwordRef = useRef<HTMLInputElement>(null);", "quiet"],
      ['<input type="password" ref={passwordRef} />', "quiet"],
      ["passwordRef.current.focus();", "quiet"],
      ["const tokenRef = React.createRef();", "quiet"],
      // A Secrets Manager ARN's "secret:" is its resource type, so the ARN is quiet.
      ["secretArn: arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbCdEf", "quiet"],
      ["const passwordValue = event.target.value;", "quiet"],
      ["passwordValue: string;", "quiet"],
      ["apiKeyRef: process.env.API_KEY_REF,", "quiet"],
      ["tokenValue = getToken()", "quiet"],
      ["secretValue: ${SECRET_VALUE}", "quiet"],
      ["secretKeyRef:\n  name: db-credentials\n  key: password", "quiet"],
      ["passwordRef: passwordInput,", "quiet"],
      ["secretKeyRef: db-credentials", "quiet"],
      ["<passwordRef>prod-db-login</passwordRef>", "quiet"],
      ["tokenValue: undefined,", "quiet"],
      ['const secretValue = "";', "quiet"],
      ["keyRef: mainKey", "quiet"],
      ["secretArn: !GetAtt DbSecret.Arn", "quiet"],
      ["<secretArn>arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbCdEf</secretArn>", "quiet"],
      // The "secret:" inside the ARN is its resource type, so nothing in it is read.
      ["app.secret.arn=arn:aws:secretsmanager:us-east-1:123456789012:secret:prod-AbCdEf", "quiet"],
      ["db.password.ref=prod-db-password", "quiet"],
      ["spring.datasource.password.value=${DB_PASSWORD}", "quiet"],
      ["apiKeyRef: vault/prod/db", "quiet"],
      ["<passwordRef>vault/prod/db</passwordRef>", "quiet"],
      ["<secretArn>arn:aws:secretsmanager:us-east-1:123456789012:secret:prod</secretArn>", "quiet"],
    ];
    for (const [text, want] of rows) assert.equal(read(text), want, text);
  });

  test("joined words under a dotted ref, reference or arn name stay quiet, as under <password_ref>", () => {
    for (const text of [`db.password.ref=${PHRASE}`, `app.secret.reference=${PHRASE}`, `app.secret.arn=${PHRASE}`]) {
      assert.equal(read(text), "quiet", text);
    }
  });

  test("the name of a database, service or vault under a dotted ref or arn name stays quiet", () => {
    const values = [
      "prod-db-login",
      "orders-db",
      "main-database",
      "payments-service",
      "postgres-main",
      "stripe-api",
      "github-app",
      "keyvault.prod",
      "user-service.db",
    ];
    const names = ["db.password.ref", "app.secret.ref", "app.secret.arn", "app.token.ref"];
    const texts = values.flatMap((v) => names.map((n) => `${n}=${v}`));
    texts.push(
      "spring.datasource.password.ref=main-database",
      "db.password.ref=mysql_prod",
      "db.password.ref=keyvault-prod-eastus",
      "spring.datasource.password.ref=datasource-credentials",
    );
    assert.deepEqual(
      texts.filter((text) => read(text) !== "quiet"),
      [],
    );
  });

  test("a capitalised name with a number under a ref or arn name stays quiet", () => {
    const values = [
      "StripeLiveKey2024",
      "KeyVaultSecret01",
      "OrdersDb2024",
      "PaymentsService1",
      "DbPassword2024",
      "GithubToken2",
    ];
    const shapes = [
      (v) => `apiKeyRef: ${v}`,
      (v) => `<PasswordRef>${v}</PasswordRef>`,
      (v) => `<SecretRef>${v}</SecretRef>`,
      (v) => `secretArn: ${v}`,
      (v) => `<password_ref>${v}</password_ref>`,
    ];
    const texts = values.flatMap((v) => shapes.map((shape) => shape(v)));
    assert.deepEqual(
      texts.filter((text) => read(text) !== "quiet"),
      [],
    );
  });
}

// ---------- A secret one level under its name ----------
// A secret one level under its name in YAML: a CloudFormation parameter's Default:, a value: or text: under the name,
// or a list item under it. The value is read whole, and nothing around it is. Keys that only describe the secret,
// a parameter with no Default:, and a value that's a reference, a variable or a placeholder stay quiet.
// Every value is made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const KINDS = new Set(["password", "service_token"]);
  const secretFindings = (text) => detect(text).filter((f) => KINDS.has(f.id));

  // [text, kind, the value as found]
  const FOUND = [
    ["Parameters:\n  DbPassword:\n    Type: String\n    Default: Maple7!river\n", "password", "Maple7!river"],
    ["auth:\n  password:\n    value: Maple7!river\n", "password", "Maple7!river"],
    ["auth:\n  existingSecret: my-release-auth\n  password:\n    - Maple7!river\n", "password", "Maple7!river"],
    ["api_key:\n  text: Zq7fAkE9mAdE4uP2xK8vN3tR6wB1\n", "service_token", "Zq7fAkE9mAdE4uP2xK8vN3tR6wB1"],
  ];

  for (const [text, kind, value] of FOUND) {
    test(`a secret one level under its name is found whole: ${JSON.stringify(text)}`, () => {
      const findings = secretFindings(text);
      assert.deepEqual(
        findings.map((f) => [f.id, f.matches]),
        [[kind, [value]]],
      );
    });
  }

  test("a CloudFormation ApiKey's Default: is found", () => {
    const text = "Parameters:\n  ApiKey:\n    Type: String\n    Default: Zq7fAkE9mAdE4uP2xK8vN3tR6wB1\n";
    const matches = secretFindings(text).flatMap((f) => f.matches);
    assert.ok(matches.includes("Zq7fAkE9mAdE4uP2xK8vN3tR6wB1"), JSON.stringify(matches));
  });

  const QUIET = [
    "Parameters:\n  DbPassword:\n    Type: String\n    NoEcho: true\n",
    "secretKeyRef:\n  name: db-creds\n  key: password\n",
    "password:\n  description: The admin password\n  type: string\n  required: true\n",
    "password:\n  enabled: true\n",
    "api_key:\n  required: false\n  type: string\n",
    "Parameters:\n  DbPassword:\n    Type: String\n    Default: ${DB_PASSWORD}\n",
    "Parameters:\n  DbPassword:\n    Type: String\n    Default: !Ref DbPassword\n",
    "Parameters:\n  DbPassword:\n    Type: String\n    Default: changeme\n",
    "auth:\n  password:\n    value: <password>\n",
    "auth:\n  password:\n    value: $DB_PASSWORD\n",
    "auth:\n  password:\n    value: YOUR_PASSWORD_HERE\n",
    "api_key:\n  text: <your-api-key>\n",
    // A key at the name's own depth isn't under it.
    "password:\nvalue: Maple7!river\n",
    "settings:\n  password:\n  value: Maple7!river\n",
  ];

  for (const text of QUIET) {
    test(`stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(secretFindings(text), []);
    });
  }

  // The engine already reads the capitalised key under these names (secretKeyRef:, valueFrom:) as the password. That
  // stays as it is, and nothing under the key is read.
  const POINTERS = [
    "password:\n  secretKeyRef:\n    name: db-creds\n    key: password\n",
    "db_secret:\n  secretKeyRef:\n    name: db-creds\n    key: password\n",
    "db_password:\n  valueFrom:\n    secretKeyRef:\n      name: db-creds\n      key: password\n",
  ];

  for (const text of POINTERS) {
    test(`a secretKeyRef's name and key aren't read: ${JSON.stringify(text)}`, () => {
      const matches = secretFindings(text).flatMap((f) => f.matches);
      assert.ok(!matches.some((m) => /db-creds|^password$/.test(m)), JSON.stringify(matches));
    });
  }

  // A value one level under a name is judged by its snake_case twin's own line, so a lookup name (nextToken, s3_key)
  // stays a lookup. Under a name that points at a secret (PasswordRef, ExistingSecret, password_ref) a capitalised name
  // with a number is the name of a thing. The values are built from pieces so none reads as a real one.
  const UUID = ["3f2a9c1e", "4b7d", "4e2a", "9f1c", "8d3e5a7b2c4f"].join("-");
  const PAGE = Buffer.from(["page", "-cursor", "-after-", "42"].join("")).toString("base64");
  const REF = ["Orders", "Db", "2024"].join("");
  const cfn = (name, value) => `Parameters:\n  ${name}:\n    Type: String\n    Default: ${value}\n`;
  const nested = (name, value) => `config:\n  ${name}:\n    value: ${value}\n`;

  // [nested text, the same name and value on one line]
  const QUIET_BOTH_WAYS = [
    [cfn("S3Key", ["Handler", "v2", "Build17"].join("_")), `S3Key: ${["Handler", "v2", "Build17"].join("_")}\n`],
    [nested("nextToken", PAGE), `nextToken: ${PAGE}\n`],
    [`upload:\n  s3_key:\n    default: ${UUID}\n`, `s3_key: ${UUID}\n`],
    [`upload:\n  page_token:\n    - ${UUID}\n`, `page_token: ${UUID}\n`],
    [cfn("PasswordRef", REF), `PasswordRef: ${REF}\n`],
    [nested("ExistingSecret", REF), `ExistingSecret: ${REF}\n`],
  ];

  for (const [text, line] of QUIET_BOTH_WAYS) {
    test(`stays quiet one level down as on its own line: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(secretFindings(line), [], "on its own line");
      assert.deepEqual(secretFindings(text), []);
    });
  }

  // A reference name under a name that points at a secret stays quiet one level down.
  for (const text of [
    nested("passwordRef", REF),
    cfn("PasswordRef", REF),
    nested("password_ref", REF),
    nested("existing_secret", REF),
  ]) {
    test(`a reference under a pointing name stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(secretFindings(text), []);
    });
  }

  // A password one level under a camelCase name is still found, and Hide it covers only the value.
  const PW = ["Maple", "7!", "river"].join("");
  for (const text of [nested("dbPassword", PW), cfn("DbPassword", PW), nested("passwordRef", PW)]) {
    test(`a password under a camelCase name is found whole: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(
        secretFindings(text).map((f) => [f.id, f.matches]),
        [["password", [PW]]],
      );
    });
  }

  // A camelCase or PascalCase name's value one level down is judged as the camelCase reader judges that name's own
  // line: a KMS key id, a commit hash, a tier name or a resource name with a number stays quiet under every key that's
  // read (Default:, value:, text: or a list item), as it does on one line.
  const SHA = ["9c1f3e7a", "2b4d6f80", "1a3c5e7b", "9d0f2a4c", "6e8b0d1f"].join("");
  const TIER = ["Standard", "Tier", "2"].join("");
  const NAMED = [
    UUID,
    ["Users", "v2", "Index"].join("_"),
    ["Prod", "Key", "2024"].join(""),
    ["Ab", "12", "Cd", "34"].join(""),
  ];
  const under = {
    value: (name, v) => `config:\n  ${name}:\n    value: ${v}\n`,
    default: (name, v) => `config:\n  ${name}:\n    default: ${v}\n`,
    text: (name, v) => `config:\n  ${name}:\n    text: ${v}\n`,
    item: (name, v) => `config:\n  ${name}:\n    - ${v}\n`,
    cfn,
  };
  const CAMEL_QUIET = [
    ["SecretKmsKey", UUID],
    ["SourceToken", SHA],
    ["accessToken", UUID],
    ["PasswordRef", ["Prod", "Api", "Key", "V3"].join("")],
    ["PasswordRef", ["DbPass", "v2", "Prod"].join("_")],
    ["ExistingSecret", ["Prod", "Api", "Key", "V3"].join("")],
    ["ExistingSecret", ["DbPass", "v2", "Prod"].join("_")],
    ...[TIER, ...NAMED].map((v) => ["clientSecret", v]),
    ...[TIER, ...NAMED.slice(1)].map((v) => ["secretKey", v]),
  ];

  // A 40-character hex value is found on its own line, as under source_token. One level down it stays quiet.
  const FOUND_ON_OWN_LINE = new Set(["SourceToken"]);

  for (const [name, value] of CAMEL_QUIET) {
    test(`a value under ${name} stays quiet as on its own line: ${value}`, () => {
      const ownLine = secretFindings(`${name}: ${value}\n`).length > 0;
      assert.equal(ownLine, FOUND_ON_OWN_LINE.has(name), "on its own line");
      for (const [key, build] of Object.entries(under)) {
        assert.deepEqual(secretFindings(build(name, value)), [], key);
      }
    });
  }

  // A real-looking password stays found one level under the same names, and only the value is taken.
  for (const name of ["dbPassword", "DbPassword", "ApiSecret", "SecretArn", "clientSecret", "PasswordRef"]) {
    test(`a password under ${name} is still found whole`, () => {
      for (const [key, build] of Object.entries(under)) {
        assert.deepEqual(
          secretFindings(build(name, PW)).map((f) => [f.id, f.matches]),
          [["password", [PW]]],
          key,
        );
      }
    });
  }
}

// ---------- Bare SecretString values ----------
// An unquoted password after SecretString= or SecretString: is read the way an unquoted password after password= or
// password: is, in a log line, YAML, a .properties or .env line and a shell export. Values that aren't a password stay
// quiet. Every value here is made up and joined at run time.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const pw = ["Tr0ub4", "dor&3x"].join("");
  const pw2 = ["Winter", "2025!Qx"].join("");
  const pw3 = ["hX7", "kq2", "Lp9zB"].join("");
  const arn = ["arn:aws:secrets", "manager:us-east-1:", "123456789012", ":secret:prod/db-AbCdEf"].join("");
  const passwords = (results) => results.filter((r) => r.id === "password").flatMap((r) => r.matches);

  const FOUND = [
    [`PutSecretValue request: SecretId=${arn}, SecretString=${pw}`, pw],
    [`PutSecretValue request: SecretId=${arn} SecretString=${pw2}`, pw2],
    [`PutSecretValue request: SecretId=prod/db, SecretString=${pw3}`, pw3],
    [`SecretString=${pw}`, pw],
    [`2026-11-18T10:22:31Z INFO PutSecretValue SecretString=${pw2} ok`, pw2],
    [`SecretString: ${pw2}`, pw2],
    [`Resources:\n  DbSecret:\n    Type: AWS::SecretsManager::Secret\n    Properties:\n      SecretString: ${pw}`, pw],
    [`Resources:\n  DbSecret:\n    Properties:\n      SecretString:\n        ${pw3}`, pw3],
    [`Resources:\n  AppSecret:\n    Properties:\n      ExistingSecret: ${arn}\n      SecretString: ${pw}`, pw],
    [`aws.secretsmanager.SecretString=${pw3}`, pw3],
    [`SecretString = ${pw}`, pw],
    [`AWS_REGION=us-east-1\nSecretString=${pw2}\nLOG_LEVEL=info`, pw2],
    [`SECRETSTRING=${pw3}`, pw3],
    [`export SecretString=${pw}`, pw],
  ];

  for (const [text, value] of FOUND) {
    test(`an unquoted SecretString password is found and hidden: ${JSON.stringify(text.replace(value, "<value>"))}`, () => {
      const results = detect(text);
      assert.deepEqual(passwords(results), [value]);
      assert.ok(!redact(text, results).includes(value.slice(0, 5)), "Hide it left the password");
    });
  }

  // The log line with an ARN before the password: Hide it covers the password and leaves the ARN, which names the secret.
  test("Hide it on a PutSecretValue log line covers the password and leaves the ARN", () => {
    const text = `PutSecretValue request: SecretId=${arn}, SecretString=${pw}`;
    const hidden = redact(text, detect(text));
    assert.ok(!hidden.includes(pw.slice(0, 5)), "Hide it left the password");
    assert.ok(hidden.includes(arn), "Hide it changed the ARN");
  });

  const QUIET = [
    "SecretString=file://secret.json",
    "PutSecretValue request: SecretId=prod/db, SecretString=fileb://secret.bin",
    "SecretString=$DB_PW",
    "SecretString=${DB_PW}",
    "SecretString: {{ .Values.dbPassword }}",
    "SecretString: <placeholder>",
    "SecretString: !Sub '${DbPass}'",
    "SecretString: !Ref DbPasswordParam",
    `SecretString: ${arn}`,
    'SecretString={"username":"admin"}',
    "SecretString:\n  Ref: DbSecretParam",
    "Password: !Sub '{{resolve:secretsmanager:${DbSecret}:SecretString:password}}'",
    "client.put_secret_value(SecretId=arn, SecretString=creds_json)",
    "client.put_secret_value(\n    SecretId=arn,\n    SecretString=new_secret,\n)",
    "the SecretString field holds the JSON",
    "Set SecretString: to your JSON blob",
    "SecretString: string (optional)",
    "SecretString: 2026-11-18",
    "rotated at SecretString=10:22:31",
  ];

  for (const text of QUIET) {
    test(`a SecretString with no password stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(passwords(detect(text)), []);
    });
  }
}

// ---------- Secrets Manager output and SDK calls ----------
// A password set through AWS Secrets Manager is read the way the same value after password= is: in the output of
// get-secret-value, escaped JSON, a <SecretString> element, Go's aws.String, Java's .secretString, the CLI's
// --secret-string, right after "SecretString:" and in a query string before the secret's ARN. Placeholders, a file the
// CLI reads, variables, the secret's name and docs naming the field stay quiet. Every value is made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;
  const { makeTexts } = require("../fixtures/secrets-manager-texts.js");

  const pw = ["Qv7rL", "m2xTp9w"].join("");
  const letters = ["XkPqz", "RmWvTbn"].join("");
  const phrase = "velvet canyon pickle orbit";
  const name = "prod/orders/db";
  const arn = ["arn:aws:secrets", "manager:us-east-1:", "730284519366", ":secret:prod/orders/db-AbCdEf"].join("");
  const exampleArn = ["arn:aws:secrets", "manager:us-east-1:", "123456789012", ":secret:prod/orders/db-AbCdEf"].join(
    "",
  );
  const found = (text, value) => detect(text).some((result) => result.matches.includes(value));

  const getSecretValue =
    `{\n    "ARN": "${arn}",\n    "Name": "${name}",\n    "VersionId": "a1b2c3d4-5e6f",\n` +
    `    "SecretString": "{\\"username\\":\\"admin\\",\\"password\\":\\"${pw}\\"}",\n` +
    `    "VersionStages": [\n        "AWSCURRENT"\n    ],\n    "CreatedDate": "2026-11-18T10:22:31.123000-08:00"\n}`;

  const FOUND = [
    ["get-secret-value output", getSecretValue, pw],
    ["escaped JSON", `{\\"SecretString\\":\\"${pw}\\"}`, pw],
    [
      "XML",
      `<PutSecretValueRequest><SecretId>${name}</SecretId><SecretString>${pw}</SecretString></PutSecretValueRequest>`,
      pw,
    ],
    ["XML passphrase", `<SecretString>${phrase}</SecretString>`, phrase],
    [
      "Go raw string",
      "input := &secretsmanager.PutSecretValueInput{\n\tSecretString: aws.String(`" + pw + "`),\n}",
      pw,
    ],
    ["Go string", `\tSecretString: aws.String("${pw}"),`, pw],
    ["Java", `PutSecretValueRequest.builder().secretId("${name}").secretString("${pw}").build();`, pw],
    ["CLI", `aws secretsmanager put-secret-value --secret-id ${name} --secret-string ${pw}`, pw],
    ["CLI quoted", `aws secretsmanager create-secret --name ${name} --secret-string '${pw}'`, pw],
    ["CLI with =", `aws secretsmanager update-secret --secret-id ${name} --secret-string=${pw}`, pw],
    ["CLI over lines", `aws secretsmanager put-secret-value \\\n  --secret-id ${name} \\\n  --secret-string ${pw}`, pw],
    ["random letters after =", `SecretString=${letters}`, letters],
    ["random letters in YAML", `SecretString: ${letters}`, letters],
    ["passphrase after =", `SecretString=${phrase}`, phrase],
    ["no space after the colon", `SecretString:${pw}`, pw],
    ["query before an example ARN", `?SecretString=${pw}&SecretId=${exampleArn}`, pw],
    [
      "query before the other example ARN",
      `?SecretString=${pw}&SecretId=${exampleArn.replace("123456789012", "412345678901")}`,
      pw,
    ],
  ];

  for (const [shape, text, value] of FOUND) {
    test(`a Secrets Manager password is found and hidden: ${shape}`, () => {
      const results = detect(text);
      assert.ok(
        results.some((result) => result.matches.includes(value)),
        JSON.stringify(results),
      );
      assert.ok(!redact(text, results).includes(value.slice(0, 6)), "Hide it left the password");
    });
  }

  test("Hide it on get-secret-value output leaves the ARN and the secret's name", () => {
    const hidden = redact(getSecretValue, detect(getSecretValue));
    assert.ok(hidden.includes(arn), "Hide it changed the ARN");
    assert.ok(hidden.includes(`"Name": "${name}"`), "Hide it changed the name");
  });

  const QUIET = [
    "SecretString: ${DB_PASSWORD}",
    `aws secretsmanager put-secret-value --secret-id ${name} --secret-string file://secret.json`,
    `aws secretsmanager put-secret-value --secret-id ${name} --secret-string fileb://secret.bin`,
    `aws secretsmanager put-secret-value --secret-id ${name} --secret-string "$DB_SECRET"`,
    '"SecretString": "{{resolve:secretsmanager:prod/orders/db:SecretString:password}}"',
    "<SecretString>CHANGE_ME</SecretString>",
    "<SecretString>changeme</SecretString>",
    "<SecretString></SecretString>",
    "<SecretString>${DB_PASSWORD}</SecretString>",
    '{\\"SecretString\\":\\"<your-password>\\"}',
    '{\\"SecretString\\":\\"\\"}',
    "SecretString=test_pass_42",
    "<SecretString>test_pass_42</SecretString>",
    "\tSecretString: aws.String(secretValue),",
    "\tSecretString: aws.String(string(payload)),",
    "Password: aws.String(dbPassword),",
    ".secretString(secretJson)",
    '.secretString("CHANGE_ME")',
    "SecretString=secretStringValue",
    "sm.update_secret(SecretId=arn, SecretString=newSecretPayload)",
    arn,
    "The SecretString field holds the secret as text.",
  ];

  for (const text of QUIET) {
    test(`a Secrets Manager text with no password stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  test("seeded Secrets Manager texts: every password found, every quiet text quiet", () => {
    const { loud, quiet } = makeTexts(20261201, 240);
    const missed = loud.filter(({ text, value }) => !found(text, value)).map(({ shape }) => shape);
    assert.deepEqual(missed, []);
    const flagged = quiet.filter(({ text }) => detect(text).length > 0).map(({ shape }) => shape);
    assert.deepEqual(flagged, []);
  });

  // A backslash is part of the password at its start or end. Only \" closes a value that opened with \".
  const slashFirst = ["\\", "UZXcmi", "-993azh"].join("");
  const slashLast = ["UZXcmi", "-993azh", "\\"].join("");
  const BACKSLASH = [
    ["double quotes", `DB_PASSWORD="${slashFirst}"`, slashFirst],
    ["single quotes", `DB_PASSWORD='${slashFirst}'`, slashFirst],
    ["YAML", `password: "${slashFirst}"`, slashFirst],
    ["export", `export PGPASSWORD='${slashFirst}'`, slashFirst],
    ["JSON", `{"password":"\\${slashFirst}"}`, `\\${slashFirst}`],
    ["unquoted", `password=${slashFirst}`, slashFirst],
    ["last in double quotes", `DB_PASSWORD="${slashLast}"`, slashLast],
    ["last in single quotes", `PW='${slashLast}'`, slashLast],
  ];

  for (const [shape, text, value] of BACKSLASH) {
    test(`a password with a backslash at its start or end is hidden whole: ${shape}`, () => {
      const results = detect(text);
      assert.ok(
        results.some((result) => result.matches.includes(value)),
        JSON.stringify(results),
      );
      assert.ok(!redact(text, results).includes("UZXcmi"), "Hide it left the password");
    });
  }

  // Escaped JSON quotes every string, so a bare value after an escaped label is a flag, null or a number.
  const ESCAPED_SCALAR = [
    '"{\\"access_token\\":null,\\"error\\":\\"invalid_grant\\"}"',
    '{\\"username\\":\\"app_user\\",\\"password\\":null,\\"engine\\":\\"postgres\\"}',
    '{\\"pin\\":483920,\\"engine\\":\\"postgres\\"}',
    '{\\"password_set\\":false,\\"user\\":\\"u_829\\"}',
    '{\\"apiKey\\":undefined,\\"region\\":\\"us-east-1\\"}',
    '{\\"token_expires_in\\":3600,\\"scope\\":\\"read\\"}',
  ];

  for (const text of ESCAPED_SCALAR) {
    test(`a bare value after an escaped label stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  // In escaped JSON only a name for the secret itself reads a value. A name that holds something about it
  // (secret_id, password_last_changed) or a short word like pass stays quiet there.
  const ESCAPED_OTHER_NAMES = [
    '{\\"id\\":\\"u_829\\",\\"secret_id\\":\\"MyTestSecret\\",\\"status\\":\\"ok\\"}',
    '{\\"id\\":\\"u_829\\",\\"password_last_changed\\":\\"2026-10-01\\",\\"status\\":\\"ok\\"}',
    '{\\"id\\":\\"u_829\\",\\"pass\\":\\"1/1 checks\\",\\"status\\":\\"ok\\"}',
  ];

  for (const text of ESCAPED_OTHER_NAMES) {
    test(`an escaped name that doesn't hold the secret stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  for (const label of [
    "password",
    "db_password",
    "apiKey",
    "api_key",
    "SecretString",
    "client_secret",
    "access_token",
  ]) {
    test(`an escaped name for the secret itself still reads its value: ${label}`, () => {
      assert.ok(found(`{\\"user\\":\\"app\\",\\"${label}\\":\\"${pw}\\",\\"port\\":5432}`, pw));
    });
  }
}

// ---------- Passwords inside XML ----------
// A password inside an XML element is found without the element's closing tag, and the "secret:" inside a Secrets
// Manager ARN isn't read as a label. Every value here is made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const PW = "Maple7!river";
  const ARN = "arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbCdEf";
  const secretFindings = (text) => detect(text).filter((r) => r.id === "password" || r.id === "service_token");

  // The label sits inside the element, so the element's closing tag isn't part of the value.
  const INSIDE = [
    [`<note>password: ${PW}</note>`, "password", PW],
    [`<note lang="en">password: ${PW}</note>`, "password", PW],
    [`<root><note>password: ${PW}</note></root>`, "password", PW],
    [`<note>\n  password: ${PW}</note>`, "password", PW],
    [`<x:note>password: ${PW}</x:note>`, "password", PW],
    ["<cfg>api_key: Zr8Kq2Lw9Vx4Np7T</cfg>", "service_token", "Zr8Kq2Lw9Vx4Np7T"],
    [`<p>Use secret=${PW}</p> today.`, "password", PW],
  ];

  for (const [text, id, value] of INSIDE) {
    test(`a value inside an element is found without its closing tag: ${text}`, () => {
      const result = detect(text).find((r) => r.id === id);
      assert.ok(result, `no ${id} finding`);
      assert.equal(result.severity, "high");
      assert.deepEqual(result.matches, [value]);
    });
  }

  // The label isn't inside an element of that name, so nothing is dropped and the value reads as it did.
  const OUTSIDE = [
    [`password: ${PW}</note>`, `${PW}</note>`],
    [`<a>password: ${PW}</note>`, `${PW}</note>`],
    [`<note></note>password: ${PW}</note>`, `${PW}</note>`],
    [`<notes>password: ${PW}</note>`, `${PW}</note>`],
  ];

  for (const [text, value] of OUTSIDE) {
    test(`a closing tag stays when the label isn't inside that element: ${text}`, () => {
      const result = detect(text).find((r) => r.id === "password");
      assert.ok(result, "no password finding");
      assert.deepEqual(result.matches, [value]);
    });
  }

  // A Secrets Manager ARN names where a secret is kept. Its "secret:" is the resource type, not a label.
  const ARNS = [
    ARN,
    `<secretArn>${ARN}</secretArn>`,
    `secretArn: ${ARN}`,
    `secret_arn: ${ARN}`,
    `"SecretId": "${ARN}"`,
    `aws secretsmanager get-secret-value --secret-id ${ARN}`,
    "arn:aws-us-gov:secretsmanager:us-gov-west-1:123456789012:secret:prod/db-AbCdEf",
    "arn:aws-cn:secretsmanager:cn-north-1:123456789012:secret:app-key-Xy12Zq",
    // A secret's name can hold "=", so a label word inside the name is still the name.
    "arn:aws:secretsmanager:us-east-1:123456789012:secret:app/api_key=v2-AbCdEf",
    "arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/password=rotated-AbCdEf",
    `${ARN}?versionStage=AWSCURRENT`,
  ];

  for (const text of ARNS) {
    test(`a Secrets Manager ARN is quiet: ${text}`, () => {
      assert.deepEqual(secretFindings(text), []);
    });
  }

  // A real secret next to an ARN, or after a "secret:" that isn't an ARN's, is still found.
  const STILL = [
    [`${ARN}\npassword: ${PW}`, "password", PW],
    [`secret: ${PW}`, "password", PW],
    [`app:secret: ${PW}`, "password", PW],
    [`arn:secret: ${PW}`, "password", PW],
    // Inside an ARN the resource follows its type with no space, so a "secret: …" after one is a label.
    [`arn:aws:s3:::secret: ${PW}`, "password", PW],
    [`arn:aws:secretsmanager:us-east-1:123456789012:secret: ${PW}`, "password", PW],
  ];

  for (const [text, id, value] of STILL) {
    test(`a secret beside an ARN is still found: ${text}`, () => {
      const result = detect(text).find((r) => r.id === id);
      assert.ok(result, `no ${id} finding`);
      assert.deepEqual(result.matches, [value]);
    });
  }

  test("a setting in backticks stays quiet", () => {
    assert.deepEqual(secretFindings("The job gets `id-token: write` and then runs."), []);
  });

  test("a password in backticks is still found without them", () => {
    const result = detect(`Set \`password: ${PW}\` in the file.`).find((r) => r.id === "password");
    assert.ok(result);
    assert.deepEqual(result.matches, [PW]);
  });

  // A value that reads as a secret only with its tag on is still found, tag and all, as it was before.
  const ONLY_WITH_TAG = [
    ["<note>pin: 12</note>", "password", "12</note>"],
    ["<note>password: abc</note>", "password", "abc</note>"],
    ["<li>api_key: Zr8Kq2Lw9Vx4</li>", "service_token", "Zr8Kq2Lw9Vx4</li>"],
  ];

  for (const [text, id, value] of ONLY_WITH_TAG) {
    test(`a value found only with its tag is still found: ${text}`, () => {
      const results = secretFindings(text);
      assert.deepEqual(
        results.map((r) => [r.id, r.matches]),
        [[id, [value]]],
      );
    });
  }

  test("a key inside an element is one service token, not a password too", () => {
    const results = secretFindings("<cfg>api_key: Zr8Kq2Lw9Vx4Np7T</cfg>");
    assert.deepEqual(
      results.map((r) => [r.id, r.matches]),
      [["service_token", ["Zr8Kq2Lw9Vx4Np7T"]]],
    );
  });

  // A password or token written right after an ARN's name is found, whatever joins it to the name, and Hide it
  // covers it. The values are made up and joined here, at run time.
  const pw = ["Tz4#", "quill", "Rov3r"].join("");
  const pw2 = ["Brk9$", "lantern", "22"].join("");
  const tok = ["hG7pQ", "2vXm", "Lw8sN4"].join("");
  const smArn = ["arn:aws:secretsmanager:us-east-1:", "123456789012", ":secret:prod-AbCdEf"].join("");
  const AFTER_NAME = [
    [`${smArn}password=${pw}`, pw],
    [`https://example.test/cb?arn=${smArn}&password=${pw}`, pw],
    [`${smArn}|password=${pw}`, pw],
    [`${smArn}&token=${tok}`, tok],
    [`${smArn}/password=${pw}`, pw],
    [`${smArn}?password=${pw}`, pw],
    [`SecretId=${smArn}&Password=${pw2}&Action=Rotate`, pw2],
    [`jdbc:secretsmanager:mysql://db:3306/app?user=${smArn}&password=${pw2}`, pw2],
  ];

  for (const [text, value] of AFTER_NAME) {
    test(`a password right after an ARN's name is found and hidden: ${text.replace(value, "<value>")}`, () => {
      const results = detect(text);
      const found = results.filter((r) => r.id === "password").flatMap((r) => r.matches);
      assert.ok(
        found.some((match) => match.includes(value)),
        "no password finding",
      );
      assert.ok(!globalThis.Clotr.redact(text, results).includes(value.slice(0, 5)), "Hide it left the value");
      assert.ok(!found.some((match) => match.includes("prod-AbCdEf")), "the ARN's name was read as the password");
    });
  }

  // A Secrets Manager call with the secret under SecretString right after the ARN, as an SDK body, a log line or a
  // query, is found and Hide it covers it. The values are made up and joined here, at run time.
  const pw3 = ["Fen", "!ix", "88", "dove"].join("");
  const dbArn = ["arn:aws:secretsmanager:us-east-1:", "123456789012", ":secret:prod/db-AbCdEf"].join("");
  const SECRET_STRING = [
    [`{"SecretId":"${dbArn}","SecretString":"${pw}"}`, pw, true],
    [`[DEBUG] PutSecretValue request: SecretId=${dbArn}&SecretString=${tok}`, tok, true],
    [`Action=PutSecretValue&SecretId=${smArn}&SecretString=${pw2}`, pw2, true],
    // An escaped JSON secret inside SecretString is found as the ARN's run, the way it was read before.
    [`{"SecretId":"${smArn}","SecretString":"{\\"password\\":\\"${pw}\\"}"}`, pw, false],
    [`{"SecretId":"${dbArn}","SecretString":"{\\"password\\":\\"${pw3}\\"}"}`, pw3, false],
  ];

  for (const [text, value, alone] of SECRET_STRING) {
    test(`a secret under SecretString after an ARN is found and hidden: ${text.replace(value, "<value>")}`, () => {
      const results = detect(text);
      const found = results.filter((r) => r.id === "password").flatMap((r) => r.matches);
      assert.ok(
        found.some((match) => match.includes(value)),
        "no password finding",
      );
      assert.ok(!globalThis.Clotr.redact(text, results).includes(value.slice(0, 5)), "Hide it left the value");
      if (alone) assert.deepEqual(found, [value]);
    });
  }

  // The same calls with no secret in them stay quiet.
  const NO_SECRET_STRING = [
    `{"SecretId":"${dbArn}","VersionStage":"AWSCURRENT"}`,
    `{"SecretId":"${dbArn}","SecretString":""}`,
    `Action=GetSecretValue&SecretId=${smArn}&VersionStage=AWSCURRENT`,
    // A label word inside another JSON key after the ARN isn't a label.
    `{"SecretId":"${dbArn}","oldpwd":"/srv/app"}`,
    `{"SecretId":"${dbArn}","spin":"4821"}`,
    `{"SecretId":"${dbArn}","csrftoken":"abc123"}`,
    `{"SecretId":"arn:aws:secretsmanager:us-east-1:123456789012:secret:app/api_key=v2-AbCdEf","VersionStage":"AWSCURRENT"}`,
  ];

  for (const text of NO_SECRET_STRING) {
    test(`an ARN in a call with no secret stays quiet: ${text}`, () => {
      assert.deepEqual(secretFindings(text), []);
    });
  }

  // A CloudFormation SecretString whose value is a function on the next line, or a variable passed to an SDK call,
  // isn't a secret, so it stays quiet.
  const SECRET_STRING_NOT_A_VALUE = [
    'SecretString:\n  Fn::Sub: \'{"username":"admin"}\'',
    "SecretString:\n  Fn::Join:\n    - ''\n    - - '{\"username\":\"admin\"}'",
    "SecretString:\n  Ref: DbSecretParam",
    'Resources:\n  DbSecret:\n    Type: AWS::SecretsManager::Secret\n    Properties:\n      SecretString:\n        Fn::Sub: \'{"username":"${User}"}\'',
    "sm.update_secret(SecretId=arn, SecretString=creds_json)",
    "client.put_secret_value(SecretId=secret_arn, SecretString=payload_json)",
    "sm.create_secret(Name='prod/db', SecretString=db_creds)",
  ];

  for (const text of SECRET_STRING_NOT_A_VALUE) {
    test(`a SecretString with no value written in stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(secretFindings(text), []);
    });
  }

  // A quoted SecretString value, or one after ? or & in a query, is still found and hidden.
  const SECRET_STRING_VALUE = [
    `{"SecretString":"${pw3}"}`,
    `SecretString: '${pw3}'`,
    `sm.put_secret_value(SecretId=arn, SecretString="${pw3}")`,
    `Action=PutSecretValue&SecretString=${pw3}&VersionStages=AWSCURRENT`,
    `https://example.com/?SecretString=${pw3}`,
  ];

  for (const text of SECRET_STRING_VALUE) {
    test(`a written-in SecretString value is found and hidden: ${text.replace(pw3, "<value>")}`, () => {
      const results = detect(text);
      const found = results.filter((r) => r.id === "password").flatMap((r) => r.matches);
      assert.ok(
        found.some((match) => match.includes(pw3)),
        "no password finding",
      );
      assert.ok(!globalThis.Clotr.redact(text, results).includes(pw3.slice(0, 5)), "Hide it left the value");
    });
  }
}

// ---------- Sign-offs after a password question ----------
// After "what … my password is.", a sign-off like "Thanks!" ends the message; it isn't the password. Any other word
// there ("Sunshine!") still is.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwords = (text) =>
    detect(text)
      .filter((result) => result.id === "password")
      .flatMap((result) => result.matches);

  test("a sign-off after a question about a password is quiet", () => {
    for (const text of [
      "I forgot what my password is. Thanks!",
      "I forgot what my password was. Thanks!",
      "Do you know what the wifi password is. Cheers!",
    ]) {
      assert.deepEqual(passwords(text), [], text);
    }
  });

  test("any other word after the question is still the password", () => {
    for (const [text, value] of [
      ["remind me what my password is. Sunshine!", "Sunshine!"],
      ["Do you know what the wifi password is. Xyzzy!!", "Xyzzy!!"],
    ]) {
      assert.deepEqual(passwords(text), [value], text);
    }
  });
}

// ---------- Passwords in links ----------
// A password in any scheme://user:password@host link is found as a connection string and covered whole, not only
// in the database and web links. Text that only looks like a link login stays quiet.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  function matchesOf(text, id) {
    return detect(text)
      .filter((result) => result.id === id)
      .flatMap((result) => result.matches);
  }

  // ---------- Real passwords ----------

  test("a real password in any link is found as a connection string, whole", () => {
    for (const link of [
      "smb://alex:hunter2!@nas.example.com/share",
      "ssh://alex:sunshine9@server.example.com",
      "ssh://alex:Tr0ub&dor3@server.example.com",
      "ssh://alex:p#ssw0rd@server.example.com",
      "ssh://alex:Pa@ss99@server.example.com",
      "ldap://alex:hunter2!@ldap.example.com/dc=example,dc=com",
      "svn+ssh://alex:Tr0ub&dor3@svn.example.com/repo",
      "rtsp://admin:wibblefrogpond@192.168.1.64:554/stream1",
    ]) {
      assert.deepEqual(matchesOf(`mount it with ${link} please`, "connection_string"), [link], link);
    }
  });

  test("a password in a link with a scheme name over 32 letters is found", () => {
    for (const link of [
      "verylongcustomauthenticationprotocolidentifier://svc:hunter2!@vault.example.test",
      "wibblecorp-internal-replication-service-protocol://sam:Fr0g!pond77@db.example.test/app",
      "wibblecorpinternalreplicationserviceprotocol+psycopg_driver://sam:Fr0g!pond77@db.example.test",
    ]) {
      assert.deepEqual(matchesOf(`connect with ${link} please`, "connection_string"), [link], link);
      const covered = globalThis.Clotr.redact(link, detect(link));
      assert.ok(!covered.includes("hunter2") && !covered.includes("Fr0g"), covered);
    }
  });

  test("a long scheme name with a blank or a stand-in password stays quiet", () => {
    for (const link of [
      "verylongcustomauthenticationprotocolidentifier://svc:${PASS}@vault.example.test",
      "verylongcustomauthenticationprotocolidentifier://svc:password@vault.example.test",
      "verylongcustomauthenticationprotocolidentifier://vault.example.test:8443/path",
    ]) {
      assert.deepEqual(detect(link), [], link);
    }
  });

  test("letters and dots before :// in one long run stay linear", () => {
    const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");
    const findLogins = globalThis.Clotr.PATTERNS.find((p) => p.id === "connection_string").find;
    const repeat = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
    for (const unit of ["a.", "ab-", "abc", "a://", "a.b://u:p"]) {
      const small = repeat(unit, 4 * 1024);
      const big = repeat(unit, 64 * 1024);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => findLogins(small),
            () => findLogins(big),
          ),
        (s, b) => grewMoreThan(s, b, 32),
      );
      const ratio = slow ? (slow[1].wall / slow[0].wall).toFixed(1) : "";
      assert.ok(!slow, `connection_string on ${JSON.stringify(unit)} repeated: time grew ${ratio}× for 16× the input`);
    }
  });

  test("the driver suffix and the database links still read as before", () => {
    for (const link of [
      "postgresql+psycopg2://alex:Tr0ub&dor3@db.example.com/app",
      "oracle+cx_oracle://alex:hunter2!@ora.example.com:1521/orcl",
      "redis://:Tr0ub4dor3@cache.example.com:6379",
    ]) {
      assert.deepEqual(matchesOf(link, "connection_string"), [link], link);
    }
  });

  test("the email reading leaves a link's password to the connection rule", () => {
    for (const link of ["ssh://alex:sunshine9@server.example.com", "ssh://alex:p%40ss123@server.example.com"]) {
      assert.deepEqual(matchesOf(link, "email"), [], link);
    }
  });

  // ---------- Stand-ins and local logins ----------

  test("a stand-in password stays quiet in any link", () => {
    for (const link of [
      "ssh://alex:password@server.example.com",
      "smb://alex:changeme@nas.example.com/share",
      "mqtt://alex:changeme@broker.example.com:1883",
    ]) {
      assert.deepEqual(detect(link), [], link);
    }
  });

  test("a database's default login on this machine stays quiet, as an email too", () => {
    const link = "postgres://postgres:postgres@host.docker.internal:5432/app";
    assert.deepEqual(matchesOf(link, "connection_string"), []);
    assert.deepEqual(matchesOf(link, "email"), []);
  });

  // ---------- Link-shaped text that isn't a login ----------

  test("a file link isn't a login", () => {
    const link = "file://C:/Users/alex/Pictures/icon@2x.png";
    assert.deepEqual(matchesOf(link, "connection_string"), []);
  });

  test("an extension's page isn't a login", () => {
    for (const link of [
      "chrome-extension://kbfnbcaeplbcioakkpcpgfkobkghlhen/popup.html#tab:share@team.example.com",
      "moz-extension://4b2f9c1e-7d3a-4e8b-9f21-a6c5d0e8b713/options.html#tab:share@team.example.com",
    ]) {
      assert.deepEqual(matchesOf(link, "connection_string"), [], link);
    }
  });

  test("a scheme without // isn't a login", () => {
    for (const text of [
      "INFO:root:alex.rivera@example.com signed in",
      "mailto:alex.rivera@example.com",
      "about:config?filter=alex:sunshine9@server.example.com",
    ]) {
      assert.deepEqual(matchesOf(text, "connection_string"), [], text);
    }
    assert.deepEqual(matchesOf("INFO:root:alex.rivera@example.com signed in", "email"), ["alex.rivera@example.com"]);
  });

  test("a port and a path, or a repo and a tag, isn't a login", () => {
    for (const text of [
      "svn://svn.example.com:3690/repo/trunk@1234",
      "pip install git+ssh://git@github.com:acme/tools.git@v1.2.0",
      "ssh://deploy@build.example.com:/srv/app/node_modules/@acme/ui",
    ]) {
      assert.deepEqual(matchesOf(text, "connection_string"), [], text);
    }
  });

  // ---------- A web link's port isn't a password ----------

  test("a login whose password starts with digits is still found, whole", () => {
    for (const link of [
      "postgres://admin:2024/summer@db.wibblecorp.io:5432/app",
      "postgres://first.last:2024/x9Kq@db.wibblecorp.io/app",
      "https://user:12345678@files.wibblecorp.io/",
      "https://sam:4410@files.wibblecorp.io/",
      "https://first.last:4410@files.wibblecorp.io/",
      "http://admin:2024/Maple7@files.wibblecorp.io/",
      "https://first.last:202412/x9Kq@files.wibblecorp.io/",
      "https://first.last+ops:2024/x9Kq@files.wibblecorp.io/",
      "ftp://sam:4410/maple@ftp.wibblecorp.io",
    ]) {
      assert.deepEqual(matchesOf(link, "connection_string"), [link], link);
    }
  });

  test("a web login on this machine, or with a bracketed user name, is still found, whole", () => {
    for (const link of [
      "https://deploy:Maple7!river@example.com/",
      "https://first.last:Maple7!river@files.wibblecorp.io/",
      "https://first.last:2026'Maple!@files.wibblecorp.io/",
      "http://admin:Maple7!river@localhost:8080/",
      "http://admin:Maple7!river@[::1]:8080/",
      "https://[team]:Maple7!river@files.wibblecorp.io/",
      "redis://:Fr0g!pond77@cache.wibblecorp.io:6379",
    ]) {
      assert.deepEqual(matchesOf(link, "connection_string"), [link], link);
    }
  });

  test("a web link with a port, then an @ later on, isn't a login", () => {
    for (const text of [
      "GET http://localhost:5173/@vite/client 404",
      "http://localhost:5173/@fs/C:/work/app/node_modules/vite/dist/client/env.mjs",
      "http://127.0.0.1:5173/@react-refresh",
      "HTTP://LOCALHOST:5173/@vite/client",
      "http://my_app.example.com:3000/@vite/client",
      "http://localhost:3000#/users/@me",
      '"resolved": "http://localhost:4873/@babel/core/-/core-7.24.0.tgz"',
      '"resolved": "https://nexus.example.com:8081/repository/npm/@babel/core/-/core-7.24.0.tgz"',
      "at App (http://localhost:5173/node_modules/.vite/deps/@mui_material.js?v=1a2b3c4d:5123:17)",
      "http://athens.example.com:3000/github.com/gin-gonic/gin/@v/list",
    ]) {
      assert.deepEqual(detect(text), [], text);
    }
  });

  test("a link to an IPv6 address isn't a login", () => {
    for (const text of [
      "http://[::1]:5173/@vite/client",
      "http://[2001:db8::7]/@vite/client",
      "http://[fe80::1%25eth0]:8080/@vite/client",
    ]) {
      assert.deepEqual(detect(text), [], text);
    }
  });

  test("an email after a web link's port is only an email", () => {
    for (const [text, email] of [
      ["http://localhost:8080?email=bob@example.com", "bob@example.com"],
      ['{"homepage":"http://localhost:3000","author":"me@example.com"}', "me@example.com"],
      ['"{\\"homepage\\":\\"http://localhost:3000\\",\\"author\\":\\"me@example.com\\"}"', "me@example.com"],
    ]) {
      assert.deepEqual(matchesOf(text, "connection_string"), [], text);
      assert.deepEqual(matchesOf(text, "email"), [email], text);
    }
  });

  test("a login in a web link's query is found on its own", () => {
    const login = "https://bob:Maple7!river@files.wibblecorp.io/";
    const link = `http://localhost:3000/login?next=${login}`;
    assert.deepEqual(matchesOf(link, "connection_string"), [login]);
  });

  // Known losses. A real login writes the "/" in its password as %2F, so these are rare.
  test("a web login that reads like a host and its port isn't found", () => {
    for (const link of [
      "https://first.last:2024/x9Kq@files.wibblecorp.io",
      "http://localhost:8080/?u=bob:Maple7!river@x",
    ]) {
      assert.deepEqual(matchesOf(link, "connection_string"), [], link);
    }
  });

  // ---------- A link that isn't a login, right before one ----------
  // Compact JSON and comma lists put links side by side with no space, so a link that isn't a login can't hide the
  // login after it.

  test("a link that isn't a login doesn't hide a login right after it", () => {
    for (const [text, login] of [
      [
        '{"WS_URL":"ws://localhost:8080/ws","DATABASE_URL":"postgres://admin:hunter2!zz@db.wibblecorp.io:5432/app"}',
        "postgres://admin:hunter2!zz@db.wibblecorp.io:5432/app",
      ],
      [
        '{"WS_URL":"ws://localhost:8080/ws","DATABASE_URL":"postgres://admin:maple2093otter@10.2.3.4:5432/app"}',
        "postgres://admin:maple2093otter@10.2.3.4:5432/app",
      ],
      [
        '{"repo":"ssh://git@github.com:acme/app.git","db":"postgres://admin:hunter2!zz@db.wibblecorp.io/app"}',
        "postgres://admin:hunter2!zz@db.wibblecorp.io/app",
      ],
      [
        '{"files":"rsync://backup@nas:/vol1/","db":"mysql://root:Wibble#Frog9@mysql.wibblecorp.io/shop"}',
        "mysql://root:Wibble#Frog9@mysql.wibblecorp.io/shop",
      ],
      [
        "SERVICES=tcp://broker:9092/,redis://:Fr0g!pond77@cache.wibblecorp.io:6379",
        "redis://:Fr0g!pond77@cache.wibblecorp.io:6379",
      ],
    ]) {
      assert.deepEqual(matchesOf(text, "connection_string"), [login], text);
      assert.deepEqual(matchesOf(text, "email"), [], text);
    }
  });

  test("Cover it leaves nothing of a login after a link that isn't one", () => {
    const text =
      '{"WS_URL":"ws://localhost:8080/ws","DATABASE_URL":"postgres://admin:hunter2!zz@db.wibblecorp.io/app"}';
    const covered = globalThis.Clotr.redact(text, detect(text));
    assert.ok(!covered.includes("hunter2"), covered);
  });

  // One crafted run of links that aren't logins, with no space, mustn't make each one rescan the rest of the run.
  test("links that aren't logins, side by side in one long run, stay linear", () => {
    const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");
    const findLogins = globalThis.Clotr.PATTERNS.find((p) => p.id === "connection_string").find;
    const repeat = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
    for (const unit of ["ws://a:1/@b", "ssh://git@h:a/b@c;"]) {
      const small = repeat(unit, 4 * 1024);
      const big = repeat(unit, 64 * 1024);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => findLogins(small),
            () => findLogins(big),
          ),
        (s, b) => grewMoreThan(s, b, 32),
      );
      const ratio = slow ? (slow[1].wall / slow[0].wall).toFixed(1) : "";
      assert.ok(!slow, `connection_string on ${JSON.stringify(unit)} repeated: time grew ${ratio}× for 16× the input`);
    }
  });

  // ---------- A stand-in login, right before a real one ----------
  // A login with a stand-in password isn't reported, so it can't hide a real login later in the same run.

  test("a stand-in login doesn't hide a real login right after it", () => {
    for (const [text, login] of [
      [
        "SERVICES=postgres://user:password@localhost:5432/db,amqp://admin:fennel4274^@localhost/app",
        "amqp://admin:fennel4274^@localhost/app",
      ],
      [
        "DBS=redis://:secret@cache:6379;postgres://admin:hunter2!zz@db.wibblecorp.io/app",
        "postgres://admin:hunter2!zz@db.wibblecorp.io/app",
      ],
      [
        "?primary=postgres://sam:pass@db/app&replica=mysql://root:maple2093otter@10.2.3.4/shop",
        "mysql://root:maple2093otter@10.2.3.4/shop",
      ],
      [
        '{"example":"postgres://app:%s@db/app","db":"mysql://root:Wibble#Frog9@mysql.wibblecorp.io/shop"}',
        "mysql://root:Wibble#Frog9@mysql.wibblecorp.io/shop",
      ],
      [
        "postgres://app:$(DB_PASSWORD)@db/app|sftp://deploy:Fr0g!pond77@files.wibblecorp.io",
        "sftp://deploy:Fr0g!pond77@files.wibblecorp.io",
      ],
      [
        "postgres://postgres:postgres@localhost:5432/dev,postgres://admin:hunter2!zz@db.wibblecorp.io/app",
        "postgres://admin:hunter2!zz@db.wibblecorp.io/app",
      ],
    ]) {
      assert.deepEqual(matchesOf(text, "connection_string"), [login], text);
      assert.deepEqual(matchesOf(text, "email"), [], text);
    }
  });

  test("Cover it leaves nothing of a real login after a stand-in one", () => {
    const text = "SERVICES=postgres://user:password@localhost:5432/db,amqp://admin:fennel4274^@localhost/app";
    const covered = globalThis.Clotr.redact(text, detect(text));
    assert.ok(!covered.includes("fennel"), covered);
  });

  // A real login first still covers the whole run, the stand-in after it too.
  test("a real login before a stand-in one is covered to the end of the run", () => {
    const text = "SERVICES=amqp://admin:fennel4274^@localhost/app,postgres://user:password@localhost:5432/db";
    assert.deepEqual(matchesOf(text, "connection_string"), [text.slice("SERVICES=".length)]);
  });

  test("stand-in logins, side by side in one long run, stay linear", () => {
    const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");
    const findLogins = globalThis.Clotr.PATTERNS.find((p) => p.id === "connection_string").find;
    const repeat = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
    for (const unit of ["postgres://u:password@h/d,", "redis://:%s@h;"]) {
      const small = repeat(unit, 4 * 1024);
      const big = repeat(unit, 64 * 1024);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => findLogins(small),
            () => findLogins(big),
          ),
        (s, b) => grewMoreThan(s, b, 32),
      );
      const ratio = slow ? (slow[1].wall / slow[0].wall).toFixed(1) : "";
      assert.ok(!slow, `connection_string on ${JSON.stringify(unit)} repeated: time grew ${ratio}× for 16× the input`);
    }
  });

  // ---------- Passwords with a space ----------

  test("a password with a space in a link is found as a connection string, whole", () => {
    for (const link of [
      "sftp://alex:my pass@files.example.com",
      "ssh://alex:correct horse battery@server.example.com",
      "smb://alex:Tr0ub dor3!@nas.example.com/share",
      "postgres://alex:my pass@db.example.com:5432/app",
      "rtsp://admin:my pass@192.168.1.64:554/stream1",
      "smb://alex:my pass@nas/share",
    ]) {
      assert.deepEqual(matchesOf(`mount it with ${link} please`, "connection_string"), [link], link);
    }
  });

  test("Cover it leaves no word of a spaced password", () => {
    for (const [link, password] of [
      ["sftp://alex:my pass@files.example.com", "my pass"],
      ["ssh://alex:correct horse battery@server.example.com", "correct horse battery"],
      ["smb://alex:Tr0ub dor3!@nas.example.com/share", "Tr0ub dor3!"],
    ]) {
      const covered = globalThis.Clotr.redact(link, detect(link));
      for (const word of password.split(" ")) assert.ok(!covered.includes(word), `${word} survives in ${covered}`);
    }
  });

  test("the email reading leaves a spaced password to the connection rule", () => {
    for (const link of [
      "sftp://alex:my pass@files.example.com",
      "ssh://alex:correct horse battery@server.example.com",
    ]) {
      assert.deepEqual(matchesOf(link, "email"), [], link);
    }
  });

  test("a link and then an email on the same line stays an email", () => {
    const text = "see ftp://files.example.com and mail sam@example.com";
    assert.deepEqual(matchesOf(text, "connection_string"), []);
    assert.deepEqual(matchesOf(text, "email"), ["sam@example.com"]);
  });

  test("a link with no login, then words and an @ handle, stays quiet", () => {
    for (const text of ["https://example.com thanks @sam", "https://example.com:8443 thanks @sam"]) {
      assert.deepEqual(detect(text), [], text);
    }
  });

  test("'my password' with a space isn't a stand-in, so it warns as it did before", () => {
    // The stand-in check only knows single words. Before, this warned as the email password@server.example.com.
    const link = "ssh://alex:my password@server.example.com";
    assert.deepEqual(matchesOf(link, "connection_string"), [link]);
    // A one-word host with nothing after it isn't read as a host, so this stays quiet, as before.
    assert.deepEqual(detect("ssh://alex:my password@host"), []);
  });

  // ---------- Where a spaced run isn't a password ----------

  function staysAnEmail(text) {
    assert.deepEqual(matchesOf(text, "connection_string"), [], text);
    assert.deepEqual(matchesOf(text, "email"), ["sam@example.com"], text);
  }

  test("a spaced password stays on one line", () => {
    staysAnEmail("ssh://deploy:in the vault\nsam@example.com wrote");
    staysAnEmail("ssh://deploy:in the\tvault sam@example.com");
  });

  test("a spaced password holds no link or quote marks", () => {
    staysAnEmail("ssh://alex:notes/today and sam@example.com");
    staysAnEmail("ssh://alex:what?ask sam@example.com");
    staysAnEmail("ssh://alex:see #ops or sam@example.com");
    staysAnEmail('{"url": "ssh://alex:x", "email": "sam@example.com"}');
  });

  test("past 4 words or 40 characters, a spaced password is read only as a passphrase", () => {
    staysAnEmail("ssh://alex:the key is with sam@example.com");
    staysAnEmail("ssh://alex:averyveryverylongfirstword anotherlongword sam@example.com");
    staysAnEmail("ssh://alex:please send the files to sam@example.com");
    staysAnEmail("ssh://alex:maple otter harbor violet canyon ember fennel sam@example.com");
  });

  test("a passphrase of 5 or 6 words in a link is found and covered whole", () => {
    for (const [link, password] of [
      ["sftp://svc:correct horse battery staple meadow@files.example.test", "correct horse battery staple meadow"],
      ["ssh://alex:maple otter harbor violet canyon ember@nas.example.test", "maple otter harbor violet canyon ember"],
      [
        "smb://alex:purple monkey dishwasher lantern thistle@nas.example.test/share",
        "purple monkey dishwasher lantern thistle",
      ],
    ]) {
      assert.deepEqual(matchesOf(`mount it with ${link} please`, "connection_string"), [link], link);
      const covered = globalThis.Clotr.redact(link, detect(link));
      for (const word of password.split(" ")) assert.ok(!covered.includes(word), `${word} survives in ${covered}`);
    }
  });

  test("a sentence that goes on isn't a password", () => {
    staysAnEmail("ssh://alex:hunter2. Then ask sam@example.com");
    staysAnEmail("ssh://alex:hi, ask sam@example.com");
  });

  test("a port isn't a spaced password", () => {
    staysAnEmail("see https://example.com:8443 and mail sam@example.com");
    staysAnEmail("open http://localhost:3000 then ping sam@example.com");
  });

  test("an @ handle isn't a host", () => {
    for (const text of ["ssh://alex:ping me@sam thanks", "ssh://alex:ping me@sam"]) {
      assert.deepEqual(matchesOf(text, "connection_string"), [], text);
    }
  });
}

// ---------- Stand-in passwords in links ----------
// In a link, a stand-in password and the host after it ("password@db.example.com") aren't an email.
// A real password warns as a connection string, in ssh://, smb:// and every other link.
// So does one that only looks made up, like 12345678. Only clear stand-ins, doc words and blanks stay quiet, and
// a blank is any password that starts with <, {, $, [ or %.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const emails = (text) =>
    detect(text)
      .filter((result) => result.id === "email")
      .flatMap((result) => result.matches);

  const connectionMatches = (text) =>
    detect(text)
      .filter((result) => result.id === "connection_string")
      .flatMap((result) => result.matches);

  function linksWith(password) {
    return [`ssh://sam:${password}@files.example.com/x`, `smb://sam:${password}@nas.example.com/share`];
  }

  test("a link's placeholder password and host aren't read as an email", () => {
    for (const link of [
      "DATABASE_URL=postgres://alex:password@db.example.com/app",
      "mysql://root:changeme@mysql.acme-test.com:3306/shop",
    ]) {
      assert.deepEqual(emails(link), [], link);
    }
  });

  test("an email on its own is still found", () => {
    assert.deepEqual(emails("write to alex.rivera@example.com"), ["alex.rivera@example.com"]);
  });

  test("a real password in an ssh:// or smb:// link still warns", () => {
    for (const link of [
      "ssh://deploy:wibblefrogpond@files.wibblecorp.io",
      "mount with smb://sam:CorrectHorseBatteryStaple@nas.wibblecorp.io/share please",
    ]) {
      const connections = detect(link).filter((result) => result.id === "connection_string");
      assert.notDeepEqual(connections, [], link);
    }
  });

  // ---------- Passwords that only look made up ----------

  // People really use these, so in a link they warn and the whole link is covered.
  const LOOKS_MADE_UP = [
    "12345678",
    "11111111",
    "aaaaaa",
    "abcdefgh",
    "abcdefghij",
    "test_password",
    "demo_pass",
    "sample-pass",
  ];

  test("a password that only looks made up warns in a link, covered whole", () => {
    for (const password of LOOKS_MADE_UP) {
      for (const link of linksWith(password)) {
        assert.deepEqual(connectionMatches(link), [link], link);
        assert.ok(!redact(link, detect(link)).includes(password), link);
      }
    }
  });

  // A doc's word only counts as the whole password, so a longer one with the word inside still warns.
  test("a password with a doc's word inside warns in a link, covered whole", () => {
    for (const password of ["example123", "mydummy9"]) {
      for (const link of linksWith(password)) {
        assert.deepEqual(connectionMatches(link), [link], link);
        assert.ok(!redact(link, detect(link)).includes(password), link);
      }
    }
  });

  // ---------- The clearest stand-ins ----------

  const STAND_INS = [
    "password",
    "PASSWORD",
    "pass",
    "PASS",
    "passwd",
    "pwd",
    "PWD",
    "secret",
    "SECRET",
    "changeme",
    "xxx",
    "xxxx",
    "XXXXXXXX",
    "***",
    "****",
  ];

  test("the clearest stand-ins stay quiet in a link", () => {
    for (const password of STAND_INS) {
      for (const link of linksWith(password)) {
        assert.deepEqual(detect(link), [], link);
      }
    }
  });

  // What docs write in a link's password spot, in any case.
  const DOC_WORDS = [
    "example",
    "Example",
    "your_password",
    "YOUR_PASSWORD",
    "yourpassword",
    "your-password",
    "your_password_here",
    "placeholder",
    "dummy",
    "redacted",
    "REDACTED",
  ];

  test("a doc's word for a password stays quiet in a link", () => {
    for (const password of DOC_WORDS) {
      for (const link of linksWith(password)) {
        assert.deepEqual(detect(link), [], link);
      }
    }
    assert.deepEqual(detect("postgres://app:your_password@db.example.com/app"), []);
  });

  // ---------- Blanks: a password that starts with <, {, $, [ or % ----------

  // What templates, printf, shells, Make, Compose, CI files, PowerShell, PHP and Perl put in a link's password spot.
  // Every list of blank shapes left some out, so the first character decides.
  const BLANKS = [
    "<pass>",
    "<<parameters.db_password>>",
    "{pass}",
    "{}",
    "{0}",
    "{{db_password}}",
    "{{{password}}}",
    "[pass]",
    "%PASS%",
    "%s",
    "%(password)s",
    "%{password}",
    "${PASS}",
    "$DB_PASSWORD",
    "$pass",
    "$dbPassword",
    "$2",
    "$(DB_PASSWORD)",
    "$($cfg.Password)",
    "$(<secret.txt)",
    "$$(DB_PASS)",
    "${{secrets.DB_PASSWORD}}",
    "$${DB_PASSWORD}",
    "$$DB_PASS",
    "$[variables.db_password]",
    "$env:PGPASSWORD",
    "${DB_PREFIX}_password",
    "$DB_PASS_${STAGE}",
    "$this->db->password",
    "$config['password']",
    "$settings['db']['password']",
    "$cfg{password}",
    "$cfg->{password}",
    "$cfg->{db}{password}",
    "$ENV{'DB_PASSWORD'}",
  ];

  // A real password written the same way, or a blank cut off mid-word. The link reader can't tell these from a
  // blank, so it leaves them too.
  const STARTS_LIKE_A_BLANK = [
    "$uperS3cret!",
    "$uper.S3cret",
    "$ecret[99",
    "$(wibble99",
    "{{wibble99}",
    "<pass",
    "[PASSWORD",
  ];

  function blankLinks(password) {
    return [
      `postgres://app:${password}@localhost:5432/app`,
      `mysql://root:${password}@db:3306/shop`,
      `ssh://sam:${password}@files.example.com/x`,
      `nats://app:${password}@db.quillfen.io:4222`,
    ];
  }

  test("a link password that starts with <, {, $, [ or % isn't read as a login", () => {
    for (const password of [...BLANKS, ...STARTS_LIKE_A_BLANK]) {
      for (const link of blankLinks(password)) {
        assert.deepEqual(connectionMatches(link), [], link);
      }
    }
  });

  test("a blank in a link to a plain host name stays quiet", () => {
    for (const password of [...BLANKS, ...STARTS_LIKE_A_BLANK]) {
      for (const link of blankLinks(password).slice(0, 2)) {
        assert.deepEqual(detect(link), [], link);
      }
    }
  });

  // The link no longer claims the "@", so on a dotted host the email reading reads it as it would anywhere else.
  test("on a dotted host, what follows a blank's first mark is read as an email", () => {
    for (const [link, email] of [
      ["postgres://app:$Summer.WINTER24@db.quillfen.io", "Summer.WINTER24@db.quillfen.io"],
      ["ssh://sam:$ecret99@files.example.com/x", "ecret99@files.example.com"],
      ["smb://sam:<wibble99@nas.example.com/share", "wibble99@nas.example.com"],
      ["ssh://sam:$DB_PASSWORD@files.example.com/x", "DB_PASSWORD@files.example.com"],
    ]) {
      assert.deepEqual(emails(link), [email], link);
      assert.deepEqual(connectionMatches(link), [], link);
    }
  });

  // Ruby's #{…} and Swift's \(…) don't start with one of the five, so what's inside is read as a password.
  test("a password written as Ruby's #{…} or Swift's \\(…) warns in a link, covered whole", () => {
    for (const password of ["#{maple2093}", "#{maple}2093}", "#{wibble99", "\\(Larch!8812)", "#{pass}", "\\(pass)"]) {
      for (const link of [...linksWith(password), `postgres://app:${password}@localhost:5432/app`]) {
        assert.deepEqual(connectionMatches(link), [link], link);
        assert.ok(!redact(link, detect(link)).includes(password), link);
      }
    }
  });

  // Everyday config and code lines that fill a database link's password in.
  const CODE_FILL_LINES = [
    '          value: "postgresql://app:$(DB_PASSWORD)@postgres:5432/app"',
    "DATABASE_URL ?= postgres://postgres:$(POSTGRES_PASSWORD)@localhost:5432/dev",
    "postgres://app:$(DB_PASSWORD)@db.quillfen.io/app",
    "  DATABASE_URL: postgres://postgres:${{secrets.DB_PASSWORD}}@localhost:5432/test",
    "  DATABASE_URL: postgres://postgres:$${POSTGRES_PASSWORD}@db:5432/app",
    "DATABASE_URL = postgres://app:$$DB_PASS@db/app",
    '$url = "postgres://postgres:$($env:PGPASSWORD)@localhost:5432/app"',
    '$env:DATABASE_URL = "postgres://app:$env:PGPASSWORD@localhost:5432/app"',
    'DATABASE_URL="postgres://app:$(<secret.txt)@db/app"',
    '  connectionString: "postgres://app:$[variables.db_password]@db.quillfen.io/app"',
    '$dsn = "mysql://root:$this->password@localhost/shop";',
    "$dsn = \"mysql://root:$config['password']@localhost/shop\";",
    'my $dsn = "mysql://root:$cfg{password}@localhost/shop";',
    'my $dsn = "mysql://root:$cfg->{password}@localhost/shop";',
    "my $dsn = \"mysql://root:$ENV{'DB_PASSWORD'}@localhost/shop\";",
    "      DATABASE_URL: postgres://app:<<parameters.db_password>>@localhost:5432/app",
    "DATABASE_URL=postgres://app:${DB_PREFIX}_password@db:5432/app",
    'url: "postgres://{{{user}}}:{{{password}}}@{{{host}}}/app"',
    'url = "postgres://%{user}:%{password}@%{host}/app" % cfg',
  ];

  test("everyday lines that fill a link's password in stay quiet", () => {
    for (const line of CODE_FILL_LINES) {
      assert.deepEqual(detect(line), [], line);
    }
  });

  // Docs and code that build a database link from its parts.
  const TEMPLATE_LINES = [
    "postgres://user:pass@localhost:5432/db",
    'url := fmt.Sprintf("postgres://%s:%s@%s:%d/%s", user, pass, host, port, db)',
    'let url = format!("postgres://{}:{}@{}/{}", user, pw, host, db);',
    '$dsn = "mysql://$user:$pass@$host/$db";',
    'url = "postgresql://%(user)s:%(password)s@%(host)s/%(db)s" % cfg',
    'url = "redis://:{}@{}:{}".format(pw, host, port)',
    'url = "postgres://{user}:{password}@{host}/{db}".format(**cfg)',
    "Use the form postgres://USER:PASS@HOST:PORT/db in the config.",
    "amqp://guest:secret@localhost:5672/",
    "mongodb://admin:passwd@127.0.0.1:27017/app",
    "DATABASE_URL=postgres://postgres:your-password@localhost:5432/app",
    'MYSQL_URL="mysql://root:your_password_here@db:3306/shop"',
  ];

  test("everyday templates for a database link stay quiet", () => {
    for (const line of TEMPLATE_LINES) {
      assert.deepEqual(detect(line), [], line);
    }
  });
}

// ---------- Links after the word password ----------
// A link right after the word password is read as the password and covered, as 1.6.3 reads it, so a reset token
// in it is covered too. A link with no code in it warns as well. A setting's own line sets a link as the password
// the same way ("password: https://…", "password=https://…"), and so does "my password is https://…". Every host
// here is made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const passwords = (text) =>
    detect(text)
      .filter((result) => result.id === "password")
      .flatMap((result) => result.matches);

  const RESET_SENTENCES = [
    "Reset your password https://portal.wibblecorp.io/reset",
    "Reset your password: https://portal.wibblecorp.io/reset",
    "Reset password https://portal.wibblecorp.io/reset",
    "Reset your password http://portal.wibblecorp.io/reset",
    "Reset your password www.wibblecorp.io/reset",
    "reset ur password https://portal.wibblecorp.io/reset pls",
    "Here's the link to reset the password https://help.tailspin.co/reset-password",
    "Set a new password https://id.fabrikam.app/setup",
    "Create a password https://signup.example.org/start",
    "Choose a new password: https://id.fabrikam.app/new",
    "Update your password https://my.northwind.dev/settings/security",
    "Change password https://portal.wibblecorp.io/account",
    "forgot password https://www.wibblecorp.io/forgot-password",
    "Log in with your new password https://app.tailspin.co/login",
    "Reset your password\nhttps://portal.wibblecorp.io/reset",
    "Hi Sam,\n\nWe got a request to reset your password https://accounts.example.com/reset?t=x9\n\nThanks",
    "Hi Sam,\n\nReset your password: https://login.contoso-mail.net/reset/7f3a\n\nThe link works for an hour.",
  ];

  // What of a link 1.6.3 reads as the password: after "password:" the whole link up to 128 characters, and in a
  // sentence ("Reset your password https://…") its first 64.
  function linkRead(text, link) {
    if (text.includes("password: ")) return link.length <= 128 ? link : "";
    return link.slice(0, 64);
  }

  // A value under a token's own name in the query is found on its own, wherever the link is.
  const TOKEN_NAMED = /[?#&]\w*token=/;

  // Whether 1.6.3 finds the token: in the part of the link it reads, or under a token's name. A token past that
  // part of a long link is a todo below.
  function tokenRead(text, link, token) {
    return linkRead(text, link).includes(token) || TOKEN_NAMED.test(link);
  }

  function linkIn(text) {
    return /(?:https?:\/\/|www\.)\S+/.exec(text)[0];
  }

  test("a link right after the word password in a sentence is covered, as 1.6.3 covers it", () => {
    for (const text of RESET_SENTENCES) assert.deepEqual(passwords(text), [linkIn(text)], text);
  });

  test("a link after more words or a question mark stays quiet, as on 1.6.3", () => {
    for (const text of [
      "To reset your password, go to https://accounts.example.com/recover",
      "Forgot your password? https://login.contoso-mail.net/forgot",
      "Password reset https://bank.example.co.uk/reset",
    ]) {
      assert.deepEqual(passwords(text), [], text);
    }
  });

  test("a link set as the password on a setting's line is still found", () => {
    const link = "https://portal.wibblecorp.io/reset";
    for (const text of [
      `password: ${link}`,
      `password=${link}`,
      `PASSWORD=${link}`,
      `password = ${link}`,
      `db_password: ${link}`,
      `"password": "${link}"`,
      `  password: ${link}`,
      `- password: ${link}`,
      `my password is ${link}`,
      `the password is ${link}`,
    ]) {
      assert.deepEqual(passwords(text), [link], text);
    }
  });

  test("a reset sentence still warns on a password or a login link next to it", () => {
    const told = "Reset your password. Your temporary password is Fluffy123!";
    assert.deepEqual(passwords(told), ["Fluffy123!"]);
    const login = "Reset your password https://sam:Fluffy123@portal.wibblecorp.io/reset";
    assert.ok(
      detect(login).some((result) => result.id === "connection_string"),
      login,
    );
    assert.ok(!redact(login, detect(login)).includes("Fluffy123"), login);
    // A token named in the link's query is found on its own too, and covered with the link.
    const token = "Click here to reset your password https://id.fabrikam.app/forgot?token=abc123";
    assert.ok(passwords(token).includes("abc123"), token);
    assert.equal(redact(token, detect(token)), "Click here to reset your password [REDACTED PASSWORD OR SECRET]");
  });

  // ---------- A token inside the link ----------

  // A token in a reset or sign-in link is the secret: anyone holding the link can set the password. Made-up
  // tokens in the shapes reset links use: 40 hex, 32 letters and digits, a Django token, a UUID, and 64 hex, long
  // enough to run past the 64 characters 1.6.3 reads of a link in a sentence.
  const TOKENS = [
    "7c2e9a41f05b3d68e1a7c94f2b06d58e3a19c7f4",
    "Hq7XkR2mWv9TzLp4NcB6sYd3FgJ8aEu5",
    "c9v0z3-4be1a7d92f6c08e35a1d7b4c9e2f60a8",
    "3f9c1e7a-52d4-4b8e-a6f1-0d93c27e5b84",
    "e4b1c8f27a9d03e65f1b7c2a94d8e06f3b5a1c79d2e8f04a6b3c7e91d5f2a08b",
  ];
  // Where the token sits in the link.
  const PLACES = {
    "the path": (host, token) => `https://${host}/reset/${token}`,
    "a two-part path": (host, token) => `https://${host}/reset/MQ/${token}/`,
    "a short path": (host, token) => `https://${host}/r/${token}`,
    "?code=": (host, token) => `https://${host}/reset?code=${token}`,
    "?key= and &login=": (host, token) => `https://${host}/wp-login.php?action=rp&key=${token}&login=sam`,
    "?t=": (host, token) => `https://${host}/magic?t=${token}`,
    "oobCode=": (host, token) => `https://${host}/__/auth/action?mode=resetPassword&oobCode=${token}`,
    "?token=": (host, token) => `https://${host}/reset?token=${token}`,
    "#token=": (host, token) => `https://${host}/reset#token=${token}`,
    "?reset_token=": (host, token) => `https://${host}/reset?reset_token=${token}`,
  };
  const HOSTS = ["portal.wibblecorp.io", "id.fabrikam.app", "login.otterbank.co"];
  // The link right after the word password, with and without a colon.
  const AFTER_PASSWORD = [
    (link) => `Reset your password ${link}`,
    (link) => `Choose a new password: ${link}`,
    (link) => `is this legit? it says click to reset your password ${link}`,
    (link) => `Reset your password: ${link}`,
    (link) => `Hi Sam,\n\nReset your password: ${link}\n\nThe link works for an hour.`,
  ];

  // What of the token Cover it leaves: any 6 characters of it in a row.
  function leftOfToken(token, hidden) {
    for (let i = 0; i + 6 <= token.length; i++) {
      if (hidden.includes(token.slice(i, i + 6))) return token.slice(i, i + 6);
    }
    return "";
  }

  // Every link and its sentence, with whether 1.6.3 finds the token.
  function tokenLinks() {
    const links = [];
    let n = 0;
    for (const [place, makeLink] of Object.entries(PLACES)) {
      for (const token of TOKENS) {
        const link = makeLink(HOSTS[n % HOSTS.length], token);
        const text = AFTER_PASSWORD[n % AFTER_PASSWORD.length](link);
        n++;
        links.push({ place, token, text, read: tokenRead(text, link, token) });
      }
    }
    return links;
  }

  test("a token in a reset or sign-in link right after the word password is found and covered whole", () => {
    for (const { place, token, text, read } of tokenLinks()) {
      if (!read) continue;
      const found = detect(text);
      assert.ok(found.length > 0, `${place}: ${text}`);
      assert.equal(leftOfToken(token, redact(text, found)), "", `${place}: ${text}`);
    }
  });

  test("a token past what 1.6.3 reads of a long link is covered whole", () => {
    for (const { place, token, text, read } of tokenLinks()) {
      if (read) continue;
      assert.equal(leftOfToken(token, redact(text, detect(text))), "", `${place}: ${text}`);
    }
  });

  test("every sentence shape finds the token, in the path and in the query", () => {
    for (const say of AFTER_PASSWORD) {
      for (const makeLink of [PLACES["the path"], PLACES["?code="]]) {
        const text = say(makeLink("id.fabrikam.app", TOKENS[1]));
        assert.equal(leftOfToken(TOKENS[1], redact(text, detect(text))), "", text);
      }
    }
  });

  // The link a few words after the word password, or on the next line of an email. A token named in the query
  // is still found there.
  const LATER_IN_THE_SENTENCE = [
    (link) => `Sign in to change your password at ${link}`,
    (link) => `Hi Sam,\nWe got a request to reset your password.\n${link}\nThis link expires in 1 hour.`,
  ];

  test("a token named in the query is found when the link isn't right after the word password", () => {
    for (const say of LATER_IN_THE_SENTENCE) {
      for (const place of ["?token=", "#token=", "?reset_token="]) {
        const text = say(PLACES[place]("portal.wibblecorp.io", TOKENS[0]));
        assert.equal(leftOfToken(TOKENS[0], redact(text, detect(text))), "", text);
      }
    }
  });

  test("a token in the path is found when the link isn't right after the word password", () => {
    for (const say of LATER_IN_THE_SENTENCE) {
      const text = say(PLACES["the path"]("portal.wibblecorp.io", TOKENS[0]));
      assert.equal(leftOfToken(TOKENS[0], redact(text, detect(text))), "", text);
    }
  });

  // Where a link sits in a message: in brackets, quotes, Markdown or JSON, on its own line, or after other words.
  const LINK_SETTINGS = [
    (link) => `Set your password <${link}>`,
    (link) => `Set your password "${link}"`,
    (link) => `[Reset your password](${link})`,
    (link) => `{"reset_url":"${link}","expires":3600}`,
    (link) => `Hi Sam,\n\nClick the link below to choose a new password.\n\n${link}\n\nThanks`,
    (link) => `Your account is ready. Open ${link} to finish.`,
  ];

  test("a token in a reset link's path is found wherever the link sits", () => {
    const link = "https://login.fennmarsh.net/app#/reset-password/1TA5G5CGCV2JF0YB3MZRWZZXKR";
    for (const say of LINK_SETTINGS) {
      for (const place of [link, PLACES["the path"]("id.fabrikam.app", TOKENS[3])]) {
        const text = say(place);
        const token = place === link ? "1TA5G5CGCV2JF0YB3MZRWZZXKR" : TOKENS[3];
        assert.equal(leftOfToken(token, redact(text, detect(text))), "", text);
      }
    }
  });

  test("a code under ?code= in a sign-in or verify link is found", () => {
    for (const [text, code] of [
      [
        "Confirm your email address https://id.oxbowlane.io/auth/verify?code=p5Z3NLw8HZ98f0RF&lang=en",
        "p5Z3NLw8HZ98f0RF",
      ],
      ["Sign in with this link: https://app.oxbowlane.io/login/magic?code=Tz8qLm4vXw2Rk7Pc", "Tz8qLm4vXw2Rk7Pc"],
      [
        "here's the callback https://app.oxbowlane.io/oauth/callback?code=4bE9xQ2mK7rT1wZ5&state=af0ifjsldkj",
        "4bE9xQ2mK7rT1wZ5",
      ],
      [
        "Verify: https://oxbowlane.io/verify-email?oobCode=Hq7XkR2mWv9TzLp4NcB6sYd3FgJ8aEu5",
        "Hq7XkR2mWv9TzLp4NcB6sYd3FgJ8aEu5",
      ],
      [
        'is this legit? i got this: "https://login.fennmarsh.net/auth/verify?code=rVUhUPHQSbjSCUkEPZN&lang=en"',
        "rVUhUPHQSbjSCUkEPZN",
      ],
    ]) {
      assert.ok(passwords(text).includes(code), text);
      assert.equal(leftOfToken(code, redact(text, detect(text))), "", text);
    }
  });

  test("a sign-in link with a blank, a doc's stand-in or no code stays quiet", () => {
    for (const text of [
      "Redirect to https://app.example.com/callback?code=YOUR_CODE&state=xyz",
      "GET https://app.example.com/oauth/callback?code={code}&state={state}",
      "GET https://app.example.com/oauth/callback?code=<authorization_code>",
      "Then call https://app.example.com/auth/verify?code=${CODE}",
      "https://app.example.com/auth/verify?code=AUTHORIZATION_CODE",
      "https://app.example.com/reset?code=xxxxxxxxxxxx",
      "https://app.example.com/reset?code=changeme",
      "https://app.example.com/reset?code=",
      "https://app.example.com/reset-password/:token",
      "https://app.example.com/reset-password/{token}",
      "https://app.example.com/reset-password/<token>",
      "https://app.example.com/verify/12345678",
      "https://app.example.com/login?next=/dashboard&page=2",
      "https://app.example.com/login/sso?redirect_uri=https%3A%2F%2Fapp.example.com%2Fhome",
      "https://shop.example.com/checkout?code=SUMMER2024",
      "https://shop.example.com/orders/1234567890?page=2&id=AB12CD34EF",
      "https://help.example.com/articles/360001234567-How-to-reset-your-password",
      "https://help.example.com/kb/KB0012345-reset-password-self-service",
      "https://github.com/acme/auth-service/blob/7c2e9a41f05b3d68e1a7c94f2b06d58e3a19c7f4/README.md",
      "https://github.com/acme/password-reset/commit/7c2e9a41f05b3d68e1a7c94f2b06d58e3a19c7f4",
      "https://docs.example.com/v2/auth/verify-email-2024-11-25",
      "https://login.example.com/forgot?source=ios_app_v5_12_0&device=iPhone15",
    ]) {
      assert.deepEqual(detect(text), [], text);
    }
  });

  test("long text full of links stays linear", () => {
    const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");
    const findPasswords = globalThis.Clotr.PATTERNS.find((p) => p.id === "password").find;
    const repeat = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
    for (const unit of [
      "https://a.example.com/reset/",
      "https://a.example.com/reset?code=",
      "https://a.example.com/r/x ",
      "/reset/reset/reset",
      "?code=&code=&",
      "https://",
    ]) {
      const small = repeat(unit, 4 * 1024);
      const big = repeat(unit, 64 * 1024);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => findPasswords(small),
            () => findPasswords(big),
          ),
        (s, b) => grewMoreThan(s, b, 32),
      );
      const ratio = slow ? (slow[1].wall / slow[0].wall).toFixed(1) : "";
      assert.ok(!slow, `password on ${JSON.stringify(unit)} repeated: time grew ${ratio}× for 16× the input`);
    }
  });

  // Short made-up tokens of mixed-case letters, which a looser word check read as words.
  const MIXED_CASE_TOKENS = [
    "vrjoNbHmaxcJvDv1",
    "hSgYzpwCOwqnilO7",
    "Z0_OuRqJygDBfQJS",
    "vSHjt3-GZDnmbUoU",
    "qu8_j-jyPHWvwtTv",
    "jVAWHEVgyIbJBqH4",
    "UMCyLOpejKZUfPO4",
  ];

  test("a short token of mixed-case letters is found, not read as words", () => {
    for (const token of MIXED_CASE_TOKENS) {
      for (const makeLink of [PLACES["the path"], PLACES["?code="]]) {
        const text = `Reset your password ${makeLink("id.fabrikam.app", token)}`;
        assert.equal(leftOfToken(token, redact(text, detect(text))), "", text);
      }
    }
  });

  test("a reset link of words, numbers, ids and tracking values is covered too, as 1.6.3 covers it", () => {
    for (const link of [
      "https://help.wibblecorp.io/kb/OAuth2-Password-Reset-Guide",
      "https://help.wibblecorp.io/WiFi-Password-Reset-Steps",
      "https://help.wibblecorp.io/iPhone-Password-Reset-Instructions",
      "https://www.wibblecorp.io/MyAccount/ChangePasswordAndSecurityQuestions",
      "https://wibblecorp.b2clogin.com/wibblecorp.onmicrosoft.com/B2C_1_SignUpSignIn2/oauth2/v2.0/authorize",
      "https://help.wibblecorp.io/articles/360001234567-How-to-reset-your-password",
      "https://portal.wibblecorp.io/help/kb/KB0012345-reset-password-self-service",
      "https://accounts.example.com/recover?utm_source=newsletter_2024_11_25&utm_medium=email",
      "https://store.example.org/customer/account/forgotpassword/?utm_campaign=PasswordReset_Q4_2024",
      "https://id.fabrikam.app/u/reset-password/request/Username-Password-Authentication",
      "https://wibblecorp.b2clogin.com/wibblecorp.onmicrosoft.com/B2C_1_signupsignin1/oauth2/v2.0/authorize",
      "https://login.contoso-lab.net/common/oauth2/v2.0/authorize?client_id=6731de76-14a6-49ae-97bc-6eba6914391e",
      "https://login.otterbank.co/forgot?source=ios_app_v5_12_0&device=iPhone15",
    ]) {
      for (const text of [`Reset your password ${link}`, `Choose a new password: ${link}`]) {
        assert.deepEqual(passwords(text), [linkRead(text, link)], text);
      }
    }
  });

  test("the link is covered with the token in it, as 1.6.3 covers it", () => {
    const link = `https://id.fabrikam.app/reset/${TOKENS[1]}`;
    const text = `Reset your password ${link}`;
    assert.deepEqual(passwords(text), [link]);
    assert.equal(redact(text, detect(text)), "Reset your password [REDACTED PASSWORD OR SECRET]");
  });

  // ---------- Short, padded and plain tokens ----------

  // Tokens a reset link uses that aren't 16 letters and digits: short codes, base64 with its + / and = (raw or
  // URL-escaped), dotted and tilde codes, and tokens of only digits or only letters. Every one is made up.
  const SHORT_TOKENS = ["4hTq9w", "Rk2PzW7n", "VQ3MXK", "t7z4kq", "B5D19E", "Xp8vLm2Rq4Tz"];
  const PADDED_TOKENS = [
    "Lq3V+8pZn/Kd7RwT2yHc4u==",
    "Hm4R+Tw/9Qz2Lp7Kx6Vb3Nc8Fd5Gs1Jy=",
    "Wd7Kp2%2BQx9Tz4Lm8Rv%2F3Nc6Hb5Jy1Fs%3D%3D",
    "M.C412_BAY.2.U.7d3e91a4-5b2c-48f6-a0e9-3c7d1b5f9a26",
    "Rv9QzT4LpX2K.Wm7Hc3Nb8Fd~5Gs1Jy6Ta",
  ];
  const PLAIN_TOKENS = ["604913", "48207156", "93061847205168342957", "qwzvhd", "kplmrtxa", "ZQWHKD", "hqTzWvPk"];

  // Where a token sits in a reset link, from the shapes services send.
  const TOKEN_PLACES = {
    "?token=": (token) => `https://id.fabrikam.app/self-service/recovery?flow=7e2d&token=${token}`,
    "?code= and &email=": (token) =>
      `https://id.fabrikam.app/confirm-forgot-password?code=${token}&email=sam%40example.com`,
    "?key= and &login=": (token) => `https://id.fabrikam.app/wp-login.php?action=rp&key=${token}&login=sam`,
    "#access_token=": (token) => `https://id.fabrikam.app/update-password#access_token=${token}&type=recovery`,
    "?ticket=": (token) => `https://id.fabrikam.app/lo/reset?ticket=${token}`,
    "after /reset-password/": (token) => `https://id.fabrikam.app/signin/reset-password/${token}`,
    "after /password/reset/, then &email=": (token) =>
      `https://id.fabrikam.app/password/reset/${token}?email=sam%40example.com`,
    "after a short id": (token) => `https://id.fabrikam.app/accounts/reset/MTIz/${token}/`,
    "after a one-letter path": (token) => `https://id.fabrikam.app/r/${token}`,
  };
  const SENTENCES = [
    (link) => `Reset your password ${link}`,
    (link) => `Choose a new password: ${link}`,
    (link) => `can you check this one for me, reset password ${link}`,
    (link) => `Hi Sam,\n\nReset your password: ${link}\n\nThe link works for an hour.`,
  ];

  // Whether Cover it hides the whole token: none of it in a row, and no run of 4 letters or digits from it.
  function coveredWhole(token, text) {
    const hidden = redact(text, detect(text));
    if (hidden.includes(token)) return false;
    return token
      .split(/[^A-Za-z\d]+/)
      .filter((piece) => piece.length >= 4)
      .every((piece) => !hidden.includes(piece));
  }

  // Every token in every place, with its sentence and whether 1.6.3 reads the whole link.
  function placedTokens(tokens) {
    const placed = [];
    let n = 0;
    for (const token of tokens) {
      for (const [place, makeLink] of Object.entries(TOKEN_PLACES)) {
        const link = makeLink(token);
        const text = SENTENCES[n++ % SENTENCES.length](link);
        placed.push({ place, token, text, read: tokenRead(text, link, token) });
      }
    }
    return placed;
  }

  function assertCoveredEverywhere(tokens) {
    for (const { place, token, text, read } of placedTokens(tokens)) {
      if (read) assert.ok(coveredWhole(token, text), `${place}: ${text}`);
    }
  }

  test("a token under 16 characters in a reset link is covered whole", () => {
    assertCoveredEverywhere(SHORT_TOKENS);
  });

  test("a token with base64's + / =, URL escapes, dots or tildes is covered whole", () => {
    assertCoveredEverywhere(PADDED_TOKENS);
  });

  test("a token of only digits or only letters in a reset link is covered whole", () => {
    assertCoveredEverywhere(PLAIN_TOKENS);
  });

  test("a short, padded or plain token past what 1.6.3 reads of a long link is covered whole", () => {
    for (const { place, token, text, read } of placedTokens([...SHORT_TOKENS, ...PADDED_TOKENS, ...PLAIN_TOKENS])) {
      if (!read) assert.ok(coveredWhole(token, text), `${place}: ${text}`);
    }
  });

  // A setting's line takes the link as the password ("Choose a new password: https://…"), so a token named in its
  // query is covered with it.
  test("after a password's colon, a token named in the link's query is covered whole", () => {
    for (const token of ["93061847205168342957", "Rk2PzW7n", "4hTq9w", "Lq3V+8pZn/Kd7RwT2yHc4u==", PADDED_TOKENS[2]]) {
      for (const link of [
        `https://id.fabrikam.app/reset?token=${token}`,
        `https://id.fabrikam.app/login?code=${token}`,
        `https://id.fabrikam.app/Account/ResetPassword?userId=3c9e1f2a-7b4d-4e8a-9c0f-1a2b3c4d5e6f&code=${token}`,
      ]) {
        for (const text of [`Choose a new password: ${link}`, `Reset your password: ${link}`, `password: ${link}`]) {
          assert.ok(coveredWhole(token, text), text);
        }
      }
    }
  });

  // The reset's own pages, help pages and article ids that sit where a token would, all made up.
  test("a reset page, a help slug or an article id where a token would sit is covered too, as 1.6.3 covers it", () => {
    for (const link of [
      "https://id.fabrikam.app/password/reset/confirm",
      "https://id.fabrikam.app/reset/ChangePassword",
      "https://id.fabrikam.app/reset-password/request",
      "https://accounts.fabrikam.app/ResetPasswordConfirmation",
      "https://portal.wibblecorp.io/HRPortal/ESSPasswordResetHelp",
      "https://support.wibblecorp.io/en-us/102656",
      "https://help.wibblecorp.io/questions/12345678/how-do-i-reset-a-forgotten-mysql-root-password",
      "https://docs.fabrikam.app/account/passwords/resetting-a-forgotten-password",
    ]) {
      for (const text of [`Reset your password ${link}`, `Choose a new password: ${link}`]) {
        assert.deepEqual(passwords(text), [linkRead(text, link)], text);
      }
    }
  });
}

// ---------- Two login codes in one message ----------
// A message with two login codes in it, like "482913 is my verification code: 551234", has both codes found,
// each as the code alone. Numbers that aren't codes, like an order number or a price, stay quiet.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwordFinding = (text) => detect(text).find((result) => result.id === "password");
  const sorted = (list) => [...list].sort();

  // Made-up messages, each with two made-up login codes.
  const TWO_CODES = [
    ["482913 is my verification code: 551234", ["482913", "551234"]],
    ["729104 is the login code: 640318", ["729104", "640318"]],
    ["send 318274, my verification code is 905162", ["318274", "905162"]],
    ["first code 274615, second verification code: 813490", ["274615", "813490"]],
    ["the old one was 561902 but the new login code: 447215", ["561902", "447215"]],
    ["two-factor code 902731, backup code: 158364", ["902731", "158364"]],
    // A code on each side of its name.
    ["630518 was the login code, the new one is 274906", ["630518", "274906"]],
    ["the verification code was 4829, now it's 7351", ["4829", "7351"]],
    // Two codes after one name.
    ["my verification code is 482913 or maybe 551234", ["482913", "551234"]],
    ["my WhatsApp code is 482-913, the next one was 551-234", ["482-913", "551-234"]],
  ];

  for (const [text, codes] of TWO_CODES) {
    test(`both login codes are found, each alone: ${text}`, () => {
      const finding = passwordFinding(text);
      assert.ok(finding, "a finding");
      assert.equal(finding.severity, "high");
      assert.deepEqual(sorted(finding.matches), sorted(codes));
    });
  }

  // Hide it covers both codes, and the words around them stay.
  for (const [text, codes] of TWO_CODES) {
    test(`Hide it leaves neither code in the message: ${text}`, () => {
      const out = globalThis.Clotr.redact(text, detect(text));
      for (const code of codes) assert.ok(!out.includes(code), `${code} is covered`);
      assert.equal(out.match(/\[REDACTED [^\]]*\]/g).length, codes.length);
    });
  }

  // A number after "then" with other words after it isn't read as a second code, since "then 1430 when the shop
  // opens" is as likely a plain number. The login code is found and covered, as on 1.6.1.
  const THEN_WITH_WORDS = [
    ["login code: {A}, then {B} when that one expired", { A: ["309", "417"], B: ["862", "035"] }],
  ];
  for (const [template, pieces] of THEN_WITH_WORDS) {
    test(`the login code is found and covered, as on 1.6.1: ${template}`, () => {
      const text = template.replace(/\{(\w)\}/g, (_, key) => pieces[key].join(""));
      const code = pieces.A.join("");
      assert.deepEqual(passwordFinding(text).matches, [code]);
      assert.ok(!globalThis.Clotr.redact(text, detect(text)).includes(code));
    });
  }

  // One code, as before: the other number in the sentence isn't a code.
  const ONE_CODE = [
    ["my verification code: 551234", ["551234"]],
    ["my verification code is 482913, order 551234 shipped", ["482913"]],
    ["my verification code is 482913 and my account number is 551234", ["482913"]],
    ["my login code is 4829, it expires at 1130", ["4829"]],
    ["my login code was 4829 in 2026", ["4829"]],
    ["the verification code is 4829 and rent is $1250", ["4829"]],
    ["the verification code is 4829 and it cost 1250 dollars", ["4829"]],
    ["my verification code: 4829, phone 555 1234", ["4829"]],
    ["my login code is 482913, room 551234 is booked", ["482913"]],
    ["my verification code is 482913, tracking number 551234", ["482913"]],
    ["my login code is 482913, the zip is 551234", ["482913"]],
    ["my verification code is 482913, it's 5512 steps away", ["482913"]],
    ["my verification code is 482913 and 551234 is my zip", ["482913"]],
    ["the verification code is 4829, the price is 1250", ["4829"]],
    ["my verification code is 482913, the score was 551234", ["482913"]],
  ];

  for (const [text, codes] of ONE_CODE) {
    test(`one login code, the other number stays quiet: ${text}`, () => {
      const finding = passwordFinding(text);
      assert.ok(finding, "a finding");
      assert.equal(finding.severity, "high");
      assert.deepEqual(sorted(finding.matches), sorted(codes));
    });
  }

  // No login code at all.
  const QUIET = [
    "order 482913 shipped, tracking code: 551234",
    "room 4829 is booked",
    "order 482913 and order 551234 both shipped",
    "the invoice 482913 was paid on 05/11/2026 for $551234",
    "call 555 1234 or 555 4321 after 1130",
    "in 2025 and 2026 we sold 4829 and 5512 units",
  ];

  for (const text of QUIET) {
    test(`no login code, nothing found: ${text}`, () => {
      assert.equal(passwordFinding(text), undefined);
    });
  }

  // A word with "code" or "key" after it starts another label, so a backup code list ends before it.
  const LISTS = [
    ["the two-factor code: 482913, backup codes: 1234 5678, 2345 6789", ["482913", "1234 5678, 2345 6789"]],
    ["my 2fa code 482913 recovery key 9f8e7d6c", ["482913", "9f8e7d6c"]],
  ];

  for (const [text, codes] of LISTS) {
    test(`a backup code list ends before the next label: ${text}`, () => {
      assert.deepEqual(sorted(passwordFinding(text).matches), sorted(codes));
    });
  }

  // A backup code list still reads as before.
  test("a list of backup codes is still one finding", () => {
    const finding = passwordFinding("my backup codes are 4829 1736, 5512 9043, 6620 1185");
    assert.ok(finding);
    assert.deepEqual(finding.matches, ["4829 1736, 5512 9043, 6620 1185"]);
  });

  // A login code with an everyday labelled number beside it, like a customer number, a price or a postcode. Only the
  // login code is found, and Hide it leaves the other number. Values are joined from pieces so no code sits whole here.
  const six = { C: ["482", "913"], N: ["551", "234"] };
  const four = { C: ["48", "29"], N: ["12", "50"] };
  const five = { C: ["482", "91"], N: ["902", "10"] };
  const dashed = { C: ["482-", "913"], N: ["555-", "123"] };
  const EVERYDAY = [
    ["my verification code is {C}, receipt: {N}", six],
    ["my verification code is {C}, transaction: {N}", six],
    ["my verification code is {C}, customer: {N}", six],
    ["my verification code is {C}, policy: {N}", six],
    ["my verification code is {C}, claim: {N}", six],
    ["my verification code is {C}, parcel: {N}", six],
    ["my verification code is {C}, patient: {N}", six],
    ["my verification code is {C}, employee: {N}", six],
    ["receipt: {N}, my verification code is {C}", six],
    ["Hi, my login code is {C}, my membership: {N}", six],
    ["my verification code is {C}, total: {N}.", four],
    ["my verification code is {C}, price: {N}", four],
    ["my verification code is {C}, balance: {N}", four],
    ["my verification code is {C}, score: {N}", four],
    ["my verification code is {C}, points: {N}", four],
    ["my verification code is {C}, steps today: {N}", four],
    ["my verification code is {C}, km: {N}", four],
    ["my verification code is {C}, and it's {N}", four],
    ["my verification code is {C}, it's {N} now", four],
    ["my verification code is {C}, the time: {N}", four],
    ["my verification code is {C}, people: {N}", four],
    ["my verification code is {C}, paid: {N}", four],
    ["my verification code is {C}, rent: {N}", four],
    ["my verification code is {C}, last four of my card: {N}", four],
    ["my verification code is {C}, the last 4 digits: {N}", four],
    ["my verification code is {C}, I live in Beverly Hills, {N}", five],
    ["my verification code is {C}, Beverly Hills CA, {N}", five],
    ["my verification code is {C}, postcode: {N}", five],
    ["my verification code is {C}, mobile: {N}", dashed],
    ["my verification code is {C}, my cell: {N}", dashed],
    ["my verification code is {C}, date: {N}", { C: ["4829", "1307"], N: ["2026", "1117"] }],
    ["my verification code is {C}, license: {N}", { C: ["4829", "1307"], N: ["5512", "3409"] }],
    ["Hi, I can't log in. Customer: {N}, verification code: {C}", six],
    ["Patient: {N}, the login code they sent me is {C}", six],
    ["Employee: {N}, my verification code is {C}, can you reset my access?", six],
    ["My verification code is {C}, my receipt: {N}, what do I do next?", six],
    ["{C} is my verification code, amount: {N}, is this a scam?", four],
  ];
  const fill = (template, pieces) => {
    const values = Object.fromEntries(Object.entries(pieces).map(([key, parts]) => [key, parts.join("")]));
    return { text: template.replace(/\{(\w)\}/g, (_, key) => values[key]), values };
  };

  for (const [template, pieces] of EVERYDAY) {
    test(`only the login code is found, not the labelled number: ${template}`, () => {
      const { text, values } = fill(template, pieces);
      const results = detect(text);
      assert.deepEqual(passwordFinding(text).matches, [values.C]);
      for (const result of results) for (const m of result.matches) assert.ok(!m.includes(values.N), `${result.id}`);
      assert.ok(globalThis.Clotr.redact(text, results).includes(values.N), "the number stays");
    });
  }

  // Short backup or recovery codes after a second label are covered by Hide it, as a long list is.
  const shortDigits = { A: ["48", "29"], B: ["55", "12"], C: ["73", "51"], D: ["90", "38"] };
  const sixChars = { A: ["ab12", "cd"], B: ["ef56", "gh"], C: ["jk90", "mn"] };
  const SHORT_LISTS = [
    ["recovery codes: {A} {B} {C} backup codes {D}", shortDigits],
    ["recovery code {A} and backup code {B}", shortDigits],
    ["recovery code {A} and backup code {B}", sixChars],
    ["backup codes: {A} {B} recovery key {C}", sixChars],
    ["backup codes: {A} {B} and recovery codes {C}", shortDigits],
    ["recovery code {A}, backup code {B}", sixChars],
    ["backup codes: none yet, recovery key {A}", sixChars],
    ["my recovery key is lost, backup code {A}", sixChars],
  ];

  for (const [template, pieces] of SHORT_LISTS) {
    test(`Hide it covers every short backup code: ${template}`, () => {
      const { text, values } = fill(template, pieces);
      const out = globalThis.Clotr.redact(text, detect(text));
      for (const [key, code] of Object.entries(values)) {
        if (template.includes(`{${key}}`)) assert.ok(!out.includes(code), `${key} is covered`);
      }
    });
  }

  // A login code with plain numbers after it, as in "code 482913, 551234 and 640318 are the invoice numbers". Only the
  // login code is found, and Hide it leaves the plain numbers, as on 1.6.1. The last field lists what is found: the
  // login code, and in one text a number named as a pin.
  const fourList = { C: ["73", "16"], N: ["36", "42"], P: ["58", "17"] };
  const sixList = { C: ["374", "816"], N: ["620", "419"], P: ["815", "302"] };
  const times = { C: ["73", "16"], N: ["14", "30"], P: ["16", "00"] };
  const AFTER_THE_CODE = [
    ["my login code is {C}, {N} and counting", fourList, ["C"]],
    ["my verification code is {C}, {N} or so in rent", fourList, ["C"]],
    ["my verification code is {C}, {N}.", fourList, ["C"]],
    ["the verification code is {C}, {N}, {P}", sixList, ["C"]],
    ["my verification code is {C}, {N} too", fourList, ["C"]],
    ["my verification code is {C}, {N} then", fourList, ["C"]],
    ["the login code is {C}, {N} by Friday", fourList, ["C"]],
    ["login code {C}, {N} and {P} are my case numbers", sixList, ["C"]],
    ["my verification code is {C}, {N}", fourList, ["C"]],
    ["my verification code is {C}, {N}", sixList, ["C"]],
    ["my verification code is {C}, {N} also", fourList, ["C"]],
    ["my verification code is {C}, {N}", { C: ["1711", "2026"], N: ["1811", "2026"] }, ["C"]],
    ["my verification code is {C}, {N}", { C: ["374", " 816"], N: ["555", " 019"] }, ["C"]],
    ["Customer gave verification code {C}, {N} and {P} are the order numbers they asked about", sixList, ["C"]],
    ["my login code is {C}, {N} and {P} are free for the call", times, ["C"]],
    ["Hi, verification code {C}, {N} and {P} are the tickets from last week", sixList, ["C"]],
    ["my verification code is {C}, {N} and {P} are the invoice numbers", sixList, ["C"]],
    ["my verification code is {C}; {N} and {P} are the case numbers", sixList, ["C"]],
    ["verification code {C}, {N} then {P} for parking", times, ["C"]],
    ["verification code {C}, {N}, that's my extension", times, ["C"]],
    ["the sms code is {C}, {N} and the pin is {P}", times, ["C", "P"]],
  ];

  for (const [template, pieces, keys] of AFTER_THE_CODE) {
    test(`a plain number after the login code stays quiet: ${template}`, () => {
      const { text, values } = fill(template, pieces);
      const results = detect(text);
      assert.deepEqual(sorted(passwordFinding(text).matches), sorted(keys.map((key) => values[key])));
      const out = globalThis.Clotr.redact(text, results);
      for (const key of Object.keys(values)) {
        if (keys.includes(key) || !template.includes(`{${key}}`)) continue;
        for (const result of results) for (const m of result.matches) assert.ok(!m.includes(values[key]), result.id);
        assert.ok(out.includes(values[key]), `${key} stays`);
      }
    });
  }

  // A list of codes with nothing after it naming them reads as on 1.6.1: the login code is found and covered.
  test("a bare list after a login code keeps the login code found and covered", () => {
    const { text, values } = fill("my verification code is {A}, {B}, {D}", {
      A: sixList.C,
      B: sixList.N,
      D: sixList.P,
    });
    assert.ok(passwordFinding(text).matches.includes(values.A));
    assert.ok(!globalThis.Clotr.redact(text, detect(text)).includes(values.A));
  });

  // A plain number after "and", "or", "then" or "send" next to a login code, in a support paste like "code 482913 and
  // 551234 and 640318 are the case numbers". Only the login code is found, and Hide it leaves the plain numbers, as on
  // 1.6.1.
  const sixAnd = { C: ["518", "273"], N: ["402", "817"], P: ["639", "105"], Q: ["771", "348"] };
  const fourAnd = { C: ["84", "61"], N: ["12", "00"], P: ["14", "30"], Q: ["25", "00"] };
  const AFTER_A_JOINING_WORD = [
    ["Hi, my verification code is {C} and {N} and {P} are the case numbers you asked for", sixAnd],
    ["verification code {C} and {N} and {P} are the order numbers", sixAnd],
    ["verification code is {C}, and {N} and {P} are the meeting times", fourAnd],
    ["my verification code is {C} and {N} or {P} are the order numbers", sixAnd],
    ["verification code is {C} and {N}, {P} are the ticket numbers", sixAnd],
    ["verification code is {C}, then {P} when the shop opens", fourAnd],
    ["my verification code is {C}, send {Q} by Friday for the rent", fourAnd],
    ["the login code is {C} and {N} too, for the parking", fourAnd],
    ["verification code is {C} or {N}, either way the total is {Q}", fourAnd],
  ];

  for (const [template, pieces] of AFTER_A_JOINING_WORD) {
    test(`a plain number after a joining word stays quiet: ${template}`, () => {
      const { text, values } = fill(template, pieces);
      const results = detect(text);
      assert.deepEqual(passwordFinding(text).matches, [values.C]);
      const out = globalThis.Clotr.redact(text, results);
      assert.ok(!out.includes(values.C), "the login code is covered");
      for (const key of ["N", "P", "Q"]) {
        if (!template.includes(`{${key}}`)) continue;
        for (const result of results) for (const m of result.matches) assert.ok(!m.includes(values[key]), result.id);
        assert.ok(out.includes(values[key]), `${key} stays`);
      }
    });
  }

  // "the login code is 8461 and 1200." could be two codes, since no words after the second number name it. The login
  // code is found and covered either way.
  test("a login code with a bare number after it is still covered", () => {
    const { text, values } = fill("the login code is {C} and {N}.", fourAnd);
    assert.ok(passwordFinding(text).matches.includes(values.C));
    assert.ok(!globalThis.Clotr.redact(text, detect(text)).includes(values.C));
  });
}

// ---------- Login codes in inline code, and a second code with its own name ----------
// A login code in backticks or a <code> tag before its name, like "`482913` is my verification code",
// or quoted before its name in Spanish, is found and covered. A second code inside an HTML element is
// found on its own too.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const passwordMatches = (text) => detect(text).find((result) => result.id === "password")?.matches || [];
  const sorted = (list) => [...list].sort();
  // Made-up codes, built from pieces so no whole code sits in this file.
  const firstCode = ["482", "913"].join("");
  const secondCode = ["551", "234"].join("");
  const fill = (template) => template.replaceAll("{A}", firstCode).replaceAll("{B}", secondCode);

  const FOUND = [
    ["`{A}` is my verification code", [firstCode]],
    ["`{A}` is the code they sent me", [firstCode]],
    ["<code>{A}</code> is my verification code", [firstCode]],
    ["<CODE>{A}</CODE> was my login code", [firstCode]],
    ["'{A}' es mi código de verificación", [firstCode]],
    ["“{A}” es el código que me mandaron", [firstCode]],
    ["`{A}` es mi código", [firstCode]],
    ["<note>{A} is my verification code: {B}</note>", [firstCode, secondCode]],
    ["<p>{A} is my verification code:</p><p>{B}</p>", [firstCode, secondCode]],
    ["`{A}` is my verification code, `{B}` is the backup code", [firstCode, secondCode]],
  ];

  for (const [template, codes] of FOUND) {
    test(`every login code is found and covered: ${template}`, () => {
      const text = fill(template);
      assert.deepEqual(sorted(passwordMatches(text)), sorted(codes));
      const out = redact(text, detect(text));
      for (const code of codes) assert.ok(!out.includes(code), `${code} is covered`);
    });
  }

  // Numbers that aren't login codes stay quiet, in backticks, tags or beside a login code.
  const QUIET = [
    "`404` is the error code",
    "error `{A}` is the code",
    "port `8080` is my code",
    "`2024` is my verification code",
    "<code>${VAR}</code> is my verification code",
    "`xxxxxx` is my verification code",
    "`changeme` is my verification code",
    "'{A}' es mi código postal",
    "`{A}` es el código de la puerta",
    "order `{A}` is the code",
  ];
  for (const template of QUIET) {
    test(`no login code, nothing found: ${template}`, () => {
      assert.deepEqual(passwordMatches(fill(template)), []);
    });
  }

  // Beside a login code, a number named as another kind of code stays showing.
  const ONE_CODE = [
    "{A} is my login code, {B} is the zip code",
    "{A} is my login code, {B} is the error code",
    "{A} is my verification code and {B} is the order code",
    "{A} is my verification code, {B} is the code for the gate",
    "{A} is my login code, {B} is the promo code",
    "my login code is {A}, order {B} is the code on the box",
  ];
  for (const template of ONE_CODE) {
    test(`only the login code is found: ${template}`, () => {
      const text = fill(template);
      assert.deepEqual(passwordMatches(text), [firstCode]);
      assert.ok(redact(text, detect(text)).includes(secondCode), "the other number stays");
    });
  }

  // A long run of spaces or tabs before the words that name a plain number doesn't hide those words, so
  // "{A} and {B}" followed by 70 spaces and "are the order numbers" finds only the login code.
  const SPACES = " ".repeat(70);
  const TABS = "\t".repeat(70);
  for (const template of [
    `the login code is {A} and {B}${SPACES}are the order numbers.`,
    `my verification code is {A} or {B}${TABS}are the case numbers`,
    `the login code is {A} and {B}${SPACES}${SPACES}are the ticket numbers`,
  ]) {
    test(`words after a long run of spaces still name the number: ${template.replace(/\s{10,}/, " … ")}`, () => {
      const text = fill(template);
      assert.deepEqual(passwordMatches(text), [firstCode]);
      assert.ok(redact(text, detect(text)).includes(secondCode), "the other number stays");
    });
  }
}

// ---------- Tag lists about backup codes ----------
// A tag list or a sentence about backup codes, with plain words and at most one year, holds no codes. A list with a
// code, digits or letters, is still found. The codes are made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const codes = (text) => detect(text).flatMap((result) => result.matches);

  test("a tag list or a dated sentence about backup codes is quiet", () => {
    for (const text of [
      "Tags: backup codes, recovery codes, 2fa, tutorial",
      "Security checklist: backup codes, recovery codes, 2024 audit",
      "Keywords: 2fa codes; backup codes; 2015; guide",
      "backup codes and recovery codes are not working since 2024",
    ]) {
      assert.deepEqual(codes(text), [], text);
    }
  });

  test("a list with codes is still found", () => {
    for (const [text, list] of [
      ["backup codes es 2024 audit or backup codes are 4829 1736, 9052 8810", "4829 1736, 9052 8810"],
      ["recovery codes: bxqyrwta lmnvkcpe 2021", "bxqyrwta lmnvkcpe 2021"],
      ["recovery codes: kaxomute ribelona 2021", "kaxomute ribelona 2021"],
    ]) {
      assert.ok(codes(text).includes(list), `${text}: ${codes(text).join(" | ") || "quiet"}`);
    }
  });
}

// ---------- Error codes and pages after a backup label ----------
// A sentence about the backup codes page that names an error, a status, a page or a time holds no codes. A real code
// after the label, or beside the error, is found. The codes are made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const codes = (text) => detect(text).flatMap((result) => result.matches);

  test("an error code or a page number after a backup label is quiet", () => {
    for (const text of [
      "backup codes page shows error code 404",
      "backup codes page shows error code 404.",
      "Why does the backup codes page show error code 404?",
      "Help! The backup codes page shows error code 500 and I can't sign in.",
      "recovery codes page returned status 500",
      "backup codes link gives HTTP 404",
      "recovery key screen says error 503",
      "Recovery Codes settings page shows exit code 401",
      "recovery key page keeps loading then shows code 1020",
      "I can't find my backup codes and the site shows error code 30007",
      "my recovery codes and the backup code see page 16773 again",
      "the recovery key rotation job runs every 365 minutes and logs code 5012",
      "códigos de respaldo page shows error code 404",
    ]) {
      assert.deepEqual(codes(text), [], text);
    }
  });

  test("a real backup code is found beside an error code", () => {
    for (const [text, list] of [
      ["backup codes: 4829 1736 and the page shows error code 404", "4829 1736"],
      ["backup codes page shows error code 404, code 7731-2290", "7731-2290"],
      ["recovery key error 404 a7k2m9x4", "a7k2m9x4"],
      ["backup codes page shows error 4829173", "4829173"],
      ["backup codes page shows error code 404 but code 482913 works", "482913"],
      ["backup code 4821 minutes", "4821"],
      ["backup codes: abcd 4821 minutes", "4821"],
      ["backup codes and recovery codes are: 9779", "9779"],
      ["backup code QWRT-ZPXK fails with error 401", "QWRT-ZPXK"],
      ["recovery key: XKQP-TRWZ-MBNV-CLDS status 200", "XKQP-TRWZ-MBNV-CLDS"],
      ["backup code QWRTZPXK shows code 401", "QWRTZPXK"],
      ["backup codes: bxqyrwta kaxomute and the page shows error code 500", "bxqyrwta kaxomute"],
      ["recovery key: bxqyrwta, logs code 5012", "bxqyrwta"],
      ["recovery codes: the site gave code 48213 to use", "48213"],
      ["my recovery code shows code 48213", "48213"],
      ["recovery code BANANA error 404", "BANANA"],
      ["backup codes: kaxomute ribelona error 404", "kaxomute ribelona"],
      ["backup codes: kaxomute, error 404", "kaxomute"],
      ["recovery key: Kaxomute error 404", "Kaxomute"],
      ["backup codes: TOPAZ RIVER error 404", "TOPAZ RIVER"],
      ["recovery key: correct horse battery staple error 500", "correct horse battery staple"],
      ["recovery key is lemon garden river, page shows error 500", "lemon garden river"],
      ["backup codes: tiger maple 4821 minutes", "tiger maple 4821"],
    ]) {
      const found = codes(text).join(" | ");
      assert.ok(found.includes(list), `${text}: ${found || "quiet"}`);
    }
  });
}

// ---------- Backup code lists with words inside ----------
// A backup code list where a plain word comes before "code", "codes" or "key" inside the list, as in
// "backup codes: first code A, second code B", has every code found and covered. Only another backup or
// recovery label ends the list early.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  // Made-up codes, built from pieces so no whole code sits in this file.
  const CODES = {
    A: ["kq7m", "-", "x4rt"],
    B: ["5821", " ", "0937"],
    C: ["HW3PN", "-", "8KD2Q"],
    // A code with no digit in it.
    D: ["ycgh", "-", "swdt"],
  };
  const fill = (template) => template.replace(/\{([ABCD])\}/g, (_, key) => CODES[key].join(""));
  const used = (template) => [...template.matchAll(/\{([ABCD])\}/g)].map((m) => CODES[m[1]].join(""));

  const LISTS = [
    "backup codes: first code {A}, second code {B}",
    "backup codes are {A}, {B}, new codes {C}",
    "recovery codes: {A}, {B} and the master key {C}",
    "backup codes {A} {B}, spare codes {C}",
    "backup codes: {A}, {B}, extra code {C}",
    "recovery codes are {A} {B} last code {C}",
    "backup codes: old codes {A}, {B}",
    "2fa codes: {A} {B} the code {C}",
    "backup codes are {A}, {B}, other codes {C}",
    "recovery key: {A}, device key {B}",
    "backup codes: {A}, {B}, unused codes {C}",
    "my backup codes:\nold code {A}\nspare code {B}\nlast code {C}",
    "códigos de respaldo: primer codigo {A}, otro codigo {B}",
    // Another label still starts its own list, and both are covered.
    "backup codes are {A}, {B} and recovery code {C}",
    // A code with no digit is covered too when a list beside it holds one.
    "two-factor codes: {D} and recovery code {B}",
    "recovery codes: {A}; {D} and recovery code {B} thanks",
  ];

  for (const template of LISTS) {
    test(`every code in the list is covered: ${template}`, () => {
      const text = fill(template);
      const results = detect(text);
      assert.ok(results.length > 0, "a warning");
      const out = redact(text, results);
      for (const code of used(template)) assert.ok(!out.includes(code), "each code is covered");
    });
  }
}

// ---------- A second backup label after a list ----------
// A second backup label right after a first list, then a comma or semicolon and more codes, as in "backup codes
// {A} {B}, recovery codes, {C} {D}", has every code found and covered, as one long list did before. Two labels
// joined by "and", then a colon or "is", then a lone year or count and one word, as in "my backup codes and
// recovery codes: 2024, when I printed them", are a sentence about codes and stay quiet.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  // Numbers and made-up codes, built from pieces so no whole value sits in this file.
  const join = (...parts) => parts.join("");
  const YEAR = join("20", "24");
  const COUNT = join("3", "17");
  const CODES = {
    A: ["5821", " ", "0937"],
    B: ["kq7m", "-", "x4rt"],
    C: ["90", "27", "31"],
    D: ["wz4", "pn8", "h"],
    E: ["13", "57", "92", "46"],
    F: ["68", "25"],
  };
  const fill = (template) => template.replace(/\{([A-F])\}/g, (_, key) => CODES[key].join(""));
  const used = (template) => [...template.matchAll(/\{([A-F])\}/g)].map((m) => CODES[m[1]].join(""));

  const LISTS = [
    "backup codes {A} {B}, recovery codes, {C} {D}",
    "backup codes {A} {B}; recovery codes; {C} {D}",
    "backup codes {A} {B}, recovery codes,{C} {D}",
    "my recovery codes: {C}, {E}; backup code, {D}",
    "here are my backup code {C}, mfa codes, {E} {D}",
    "recovery code: {E}, {C} backup codes, {D}",
    "2fa codes {B} {D}\nrecovery key; {E}",
    "backup codes {C}, recovery codes, {E}, two-factor codes; {D} {B}",
    "códigos de respaldo {C} {E}, claves de recuperación, {D}",
    "recovery codes {C}, backup codes, {F}",
    "backup code two-factor codes, {E} {C}",
    "recovery codes: {D}\nbackup code ; {C}",
  ];

  for (const template of LISTS) {
    const text = fill(template);
    test(`every code after a second label and a comma or semicolon is covered: ${template}`, () => {
      const results = detect(text);
      assert.ok(results.length > 0, "a warning");
      const out = redact(text, results);
      for (const code of used(template)) {
        assert.ok(!out.includes(code), `a code survived Cover it: ${template}`);
      }
    });
  }

  const QUIET = [
    `my backup codes and recovery codes: ${YEAR}, when I printed them`,
    `the 2fa code and the backup code is ${YEAR} edition`,
    `our recovery keys and two-factor codes are: ${COUNT} unused`,
    `my two-factor codes and the backup code is: ${COUNT} left, 7 used`,
    `mfa key, 2fa code and mfa codes is: ${YEAR} model`,
    `I lost my backup codes and recovery codes: ${YEAR} unfortunately`,
    `my recovery code and the recovery key is: ${YEAR} was a bad year for them`,
    `the códigos de respaldo and the backup codes es ${YEAR} version`,
    `about my 2fa code and the two factor code is ${YEAR} maybe?`,
    `our backup codes and mfa codes are: ${YEAR}`,
    `the recovery codes, mfa codes, and backup code were ${YEAR} unfortunately`,
    `about my backup codes, recovery keys, and 2fa codes ${YEAR} maybe?`,
  ];

  for (const text of QUIET) {
    test(`joined labels before a lone number and one word stay quiet: ${text}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  test("a lone code after joined labels and a colon is still covered", () => {
    const text = join("backup code and recovery code: ", CODES.F.join(""));
    const out = redact(text, detect(text));
    assert.ok(!out.includes(CODES.F.join("")));
  });

  test("a two-factor code and a backup code still read as two codes", () => {
    const text = join("two-factor code ", CODES.C.join(""), ", backup code: ", join("158", "364"));
    const out = redact(text, detect(text));
    assert.ok(!out.includes(CODES.C.join("")));
    assert.ok(!out.includes(join("158", "364")));
  });
}

// ---------- Two joined backup labels ----------
// Two backup or recovery labels joined by "and", then "is" or a colon, then words and a number, as in
// "my backup codes and two-factor codes: not working since 2024", are a sentence about codes and stay quiet.
// The same labels with real codes after them still have every code found and covered.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  // Numbers and made-up codes, built from pieces so no whole value sits in this file.
  const join = (...parts) => parts.join("");
  const YEAR = join("20", "24");
  const STAFF = join("2", "50");
  const CODES = {
    A: ["kq7m", "-", "x4rt"],
    B: ["5821", " ", "0937"],
    C: ["HW3PN", "-", "8KD2Q"],
    D: ["ycgh", "-", "swdt"],
    E: ["7261", "3225"],
    // A code of letters only.
    F: ["kxeb", "ehur"],
    G: ["63", "18"],
  };
  const fill = (template) => template.replace(/\{([A-G])\}/g, (_, key) => CODES[key].join(""));
  const used = (template) => [...template.matchAll(/\{([A-G])\}/g)].map((m) => CODES[m[1]].join(""));

  const QUIET = [
    `my backup codes and two-factor codes: not working since ${YEAR}`,
    `my backup code and two-factor code is not working since ${YEAR}`,
    `my 2fa code and backup code is not working since ${YEAR}`,
    `Our 2fa codes and backup codes: reset for all ${STAFF} staff after the audit`,
    `my recovery keys and mfa codes: lost in ${YEAR}`,
    `the backup codes and the recovery codes: expire after ${STAFF} days`,
    // Three labels, or a Spanish second label read as words.
    `the mfa key and the two-factor codes, and recovery keys is here ${STAFF} staff`,
    `my backup codes and the claves de recuperación: not working since ${YEAR}`,
    // The number first, then words.
    `my backup codes and two-factor codes: ${YEAR} was when they stopped working`,
  ];

  for (const text of QUIET) {
    test(`two joined labels before words and a number stay quiet: ${text}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  const LISTS = [
    "my backup codes and two-factor codes: {A}, {B}",
    "backup codes and recovery codes: {B}, {C}",
    "my 2fa code and backup code is {A}",
    "backup codes and recovery codes: here {A} {C}",
    "my recovery keys and backup codes: here {B} staff",
    "my backup codes and recovery codes: new {E} staff",
    "backup codes and códigos de respaldo: here {B}",
    "recovery key and the códigos de respaldo is new {B}",
    "recovery code {A} and backup code {B}",
    "backup code {D} or backup code {B}",
    "two-factor codes: {D} and recovery code {B}",
    // A code with no digit, after labels where "2fa" holds one.
    "my mfa codes and the backup code, 2fa code were {D} after the audit",
    "backup codes {F}, backup code: {B}",
    "two-factor codes: {F}, backup code: {E}",
    "backup codes are {E}, {A}, backup code: {F}, {G}",
  ];

  for (const template of LISTS) {
    test(`codes after two joined labels are covered: ${template}`, () => {
      const text = fill(template);
      const results = detect(text);
      assert.ok(results.length > 0, "a warning");
      const out = redact(text, results);
      for (const code of used(template)) assert.ok(!out.includes(code), "each code is covered");
    });
  }

  test("a login code and a backup code still read as two codes", () => {
    const text = join("two-factor code ", "9027", "31, backup code: ", "1583", "64");
    const out = redact(text, detect(text));
    assert.ok(!out.includes(join("9027", "31")));
    assert.ok(!out.includes(join("1583", "64")));
  });

  test("a plain joining word between two lists is left in place", () => {
    const text = `I lost my backup codes and recovery codes ${YEAR} and my phone and my laptop`;
    const out = redact(text, detect(text));
    assert.ok(out.includes("my phone and my laptop"));
  });
}

// ---------- Joined labels before a year or count ----------
// Two backup or recovery labels joined by "and" or "and the", then a colon or a verb, then a lone year or count
// and a short word that starts a sentence, as in "my backup codes and recovery codes: 2024 is when I printed
// them", are a sentence about codes and stay quiet, as they do after one label. The same labels with real codes
// after them still have every code found and covered.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  // Numbers and made-up codes, built from pieces so no whole value sits in this file.
  const join = (...parts) => parts.join("");
  const YEAR = join("20", "24");
  const COUNT = join("8", "47");
  const CODES = {
    A: ["158", "364"],
    B: ["5821", " ", "0937"],
    C: ["kq7m", "-", "x4rt"],
    D: ["48", "29"],
    E: ["90", "27", "31"],
  };
  const fill = (template) => template.replace(/\{([A-E])\}/g, (_, key) => CODES[key].join(""));
  const used = (template) => [...template.matchAll(/\{([A-E])\}/g)].map((m) => CODES[m[1]].join(""));

  const QUIET = [
    `my backup codes and recovery codes: ${YEAR} is when I printed them`,
    `I lost my two-factor codes and recovery codes is: ${YEAR} is the year I printed them`,
    `the 2fa code and the claves de recuperación was ${COUNT} is the year I printed them`,
    `my 2fa codes and códigos de respaldo are ${YEAR} of them are left`,
    `mfa key and the recovery codes: ${COUNT} is the year I printed them`,
    `the backup code and mfa key is ${YEAR} of them are left`,
  ];

  for (const text of QUIET) {
    test(`two joined labels before a lone number and a short word stay quiet: ${text}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  const LISTS = [
    "backup code and recovery code: {A}",
    "backup code and recovery code: {A} is mine",
    "backup code and recovery code: {D}",
    "my backup codes and recovery codes: {B} is mine",
    "backup codes and the recovery codes: {C} is it",
    "backup code and recovery code: {D}, {E}",
    "recovery code {D} and backup code {E}",
    "backup codes {D} or recovery key {E}",
  ];

  for (const template of LISTS) {
    const text = fill(template);
    test(`every code after two joined labels is found and covered: ${template}`, () => {
      const results = detect(text);
      assert.ok(results.length > 0, "a warning");
      const out = redact(text, results);
      for (const code of used(template)) {
        assert.ok(!out.includes(code), `a code survived Cover it: ${template}`);
      }
    });
  }

  test("a two-factor code and a backup code still read as two codes", () => {
    const text = join("two-factor code ", CODES.E.join(""), ", backup code: ", CODES.A.join(""));
    const out = redact(text, detect(text));
    assert.ok(!out.includes(CODES.E.join("")));
    assert.ok(!out.includes(CODES.A.join("")));
  });
}

// ---------- Joined labels before a long word ----------
// Two backup or recovery labels joined by "and", then a colon or "is", then a year or a small number, then a comma
// or a space and a long or accented word, as in "backup codes and recovery codes: 2003, remaining" or "...: 2000
// más", are a sentence about codes and stay quiet. The same labels with real codes after them still have every
// code found and covered.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  // Numbers and made-up codes, built from pieces so no whole value sits in this file.
  const join = (...parts) => parts.join("");
  const NUMS = {
    YA: ["20", "03"],
    YB: ["20", "00"],
    YC: ["19", "99"],
    NA: ["3", "71"],
    NB: ["8", "03"],
    NC: ["1", "4"],
  };
  const CODES = {
    A: ["158", "364"],
    B: ["5821", " ", "0937"],
    C: ["kq7m", "-", "x4rt"],
    D: ["48", "29"],
    E: ["90", "27", "31"],
    F: ["7k4m", "q2x9"],
    G: ["4417", "2093", "61"],
  };
  const fill = (template, set) => template.replace(/\{([A-Z]+)\}/g, (_, key) => set[key].join(""));
  const used = (template) => [...template.matchAll(/\{([A-Z])\}/g)].map((m) => CODES[m[1]].join(""));

  const QUIET = [
    "backup codes and recovery codes: {YA}, remaining",
    "backup codes and recovery codes: {YB} más",
    "recovery codes and mfa codes is: {YA} más",
    "my backup codes and the recovery keys is {YC}, approximately",
    "backup codes and recovery codes are: {YC}, somewhere",
    "backup codes and recovery codes is {YC}, más",
    "the 2fa codes and backup codes is {YB}, también",
    "my backup codes and the recovery keys is: {NA}, somewhere",
    "my backup codes and the recovery keys: {NB} aún",
    "códigos de respaldo and claves de recuperación: {YA}, después",
    "backup codes and recovery codes: {NC}, pequeño",
    "backup codes and recovery codes: {YB} über",
  ];

  for (const template of QUIET) {
    const text = fill(template, NUMS);
    test(`joined labels before a number and a long or accented word stay quiet: ${template}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  const LISTS = [
    "backup codes and recovery codes: {A}, remaining",
    "backup codes and recovery codes: {B} más",
    "backup codes and recovery codes: {C}, también",
    "backup codes and recovery codes: {F}, approximately",
    "backup codes and recovery codes: {G} más",
    "backup code and recovery code: {D}",
    "backup code and recovery code: {D}, {E}",
    "códigos de respaldo and claves de recuperación: {A}, {E}, después",
  ];

  for (const template of LISTS) {
    const text = fill(template, CODES);
    test(`every code after joined labels and before a long word is covered: ${template}`, () => {
      const results = detect(text);
      assert.ok(results.length > 0, "a warning");
      const out = redact(text, results);
      for (const code of used(template)) {
        assert.ok(!out.includes(code), `a code survived Cover it: ${template}`);
      }
    });
  }

  test("a two-factor code and a backup code still read as two codes", () => {
    const text = join("two-factor code ", CODES.E.join(""), ", backup code: ", CODES.A.join(""));
    const out = redact(text, detect(text));
    assert.ok(!out.includes(CODES.E.join("")));
    assert.ok(!out.includes(CODES.A.join("")));
  });
}

// ---------- Joined labels with a Spanish label ----------
// A backup or recovery label, then "and" and a Spanish backup label, then a colon, "is" or "are:", then a 4-digit
// code and a short tail, as in "backup codes and códigos de recuperación: <code>, for my account". The code is
// found and covered. A year or small number after the same labels that ends in a short sentence stays quiet.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  // Made-up codes and numbers, built from pieces so no whole value sits in this file.
  const join = (...parts) => parts.join("");
  const CODES = [join("48", "21"), join("73", "09"), join("5", "638")];
  const YEAR = join("20", "03");

  const FIRST = ["backup codes", "recovery codes", "códigos de respaldo"];
  const SECOND = ["códigos de recuperación", "códigos de respaldo", "código de recuperación"];
  const JOINS = [" and ", " and the "];
  const HEADS = [": ", " is ", " are: "];
  const TAILS = [", for my account", ", for", " for me", ", ok", ""];

  const cases = [];
  for (const a of FIRST) {
    for (const b of SECOND) {
      if (a === b) continue;
      for (const j of JOINS) {
        for (const h of HEADS) for (const t of TAILS) cases.push({ head: `${a}${j}${b}${h}`, tail: t });
      }
    }
  }

  test("a 4-digit code after an English label, 'and' and a Spanish label is found and covered", () => {
    let k = 0;
    for (const { head, tail } of cases) {
      const code = CODES[k++ % CODES.length];
      const text = `${head}${code}${tail}`;
      const hits = detect(text);
      assert.ok(hits.length > 0, `no warning: ${head}<code>${tail}`);
      assert.ok(!redact(text, hits).includes(code), `code left after cover: ${head}<code>${tail}`);
    }
  });

  test("a year and a short sentence after the same labels stays quiet", () => {
    const quiet = [
      `backup codes and códigos de recuperación: ${YEAR}, remaining`,
      `recovery codes and claves de recuperación is ${YEAR}, después`,
      `backup codes and códigos de respaldo: ${YEAR} más`,
    ];
    for (const text of quiet) assert.deepEqual(detect(text), [], text);
  });

  test("a two-factor code, then a backup code, still reads as two codes", () => {
    const first = join("418", "293");
    const second = join("905", "716");
    const text = `my 2fa code is ${first}, backup code: ${second}`;
    const covered = redact(text, detect(text));
    assert.ok(!covered.includes(first) && !covered.includes(second), "both codes are covered");
  });
}

// ---------- Ordinary links stay quiet ----------
// A token is a secret only in a reset, verify or sign-in link. Page cursors, gist and post ids, share links' t=,
// invites, order pages and short share links open no account, so they stay quiet even when a user name, a file's
// title or the line around them holds an account word. The texts are made from seeded pieces, so no whole value
// is stored.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const LINK_RULES = new Set(["password", "connection_string"]);
  function linkAlarms(text) {
    return detect(text).filter((result) => LINK_RULES.has(result.id));
  }

  // ---------- Seeded pieces ----------
  function makeRandom(seed) {
    let state = seed >>> 0 || 1;
    function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = state;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    }
    function pick(list) {
      return list[Math.floor(next() * list.length)];
    }
    function chars(alphabet, length) {
      let out = "";
      for (let i = 0; i < length; i++) out += alphabet[Math.floor(next() * alphabet.length)];
      return out;
    }
    const LOWER = "abcdefghijkmnopqrstuvwxyz";
    const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const DIGIT = "23456789";
    // Both cases and a digit, every time.
    function token(length) {
      return chars(UPPER, 2) + chars(DIGIT, 2) + chars(LOWER, 2) + chars(LOWER + UPPER + DIGIT, length - 6);
    }
    function hex(length) {
      return chars("0123456789abcdef", length);
    }
    return { pick, chars, token, hex, LOWER, DIGIT };
  }

  // ---------- The five kinds ----------
  const KINDS = {
    "a page cursor": (r) => {
      const name = r.pick([
        "pageToken",
        "nextPageToken",
        "pagination_token",
        "continuationToken",
        "syncToken",
        "page_token",
        "nextToken",
      ]);
      const value = r.pick([
        () => "~!!~AI9FV7" + r.token(18),
        () => r.chars(r.LOWER + r.DIGIT, 44),
        () => "CiAK" + r.token(30),
        () => r.token(24),
      ])();
      const host = r.pick([
        "www.googleapis.com/drive/v3/files",
        "api.twitter.com/2/users/12/tweets",
        "api.example.com/v1/items",
        "youtube.googleapis.com/youtube/v3/playlistItems",
        "people.googleapis.com/v1/people/me/connections",
      ]);
      const say = r.pick([
        (link) => `the second page comes back empty: GET https://${link}`,
        (link) => `curl "https://${link}"`,
        (link) => `next page is https://${link} but it repeats the first`,
        (link) => `{"next":"https://${link}"}`,
      ]);
      return say(`${host}?${name}=${value}&pageSize=${r.pick([10, 50, 100])}`);
    },
    "an id after a name holding an account word": (r) => {
      const user = r.pick([
        "magicmonkey",
        "authorx",
        "loginov",
        "magic-sam",
        "unlockd",
        "resetera-fan",
        "authelia-dev",
        "confirmed-dev",
      ]);
      const links = [
        () => `https://gist.github.com/${user}/${r.hex(r.pick([20, 32]))}`,
        () => `https://medium.com/@${user}/${r.hex(12)}`,
        () =>
          `https://cdn.example.com/${r.pick(["auth", "login", "invite"])}/v2/` +
          `${r.hex(8)}-${r.hex(4)}-${r.hex(4)}-${r.hex(4)}-${r.hex(12)}/avatar.png`,
        () =>
          `https://app.example.com/_next/static/chunks/app/${r.pick(["login", "auth", "reset-password"])}/` +
          `${r.hex(16)}.js`,
        () => `https://www.notion.so/${user}/${r.hex(32)}`,
        () => `https://releases.example.com/${r.pick(["verify", "confirm"])}/sha256/${r.hex(64)}`,
      ];
      const say = r.pick([
        (link) => `here's the snippet ${link}`,
        (link) => `this one ${link} 404s for me`,
        (link) => `- ${link}`,
        (link) => `see (${link}) for the details`,
      ]);
      return say(r.pick(links)());
    },
    "a share link's t=": (r) => {
      const user = r.pick(["auth0", "magicleap", "loginradius", "unlockprotocol", "resetdigital"]);
      const title = r.pick(["Login-Flow", "Sign-in-screens", "Password-reset", "Auth-onboarding", "Magic-link-email"]);
      const link = r.pick([
        () => `https://x.com/${user}/status/17${r.chars(r.DIGIT, 17)}?s=${r.pick([20, 46])}&t=${r.token(22)}`,
        () =>
          `https://www.figma.com/design/${r.token(22)}/${title}` +
          `?node-id=${r.chars(r.DIGIT, 2)}-${r.chars(r.DIGIT, 3)}&t=${r.token(16)}-0`,
        () => `https://app.example.com/login?redirect=%2Fdashboard&t=${r.token(10)}`,
      ])();
      return r.pick([(text) => `look at this ${text}`, (text) => `summarize ${text}`])(link);
    },
    "an invite or order link": (r) => {
      const link = r.pick([
        () => `https://discord.com/invite/${r.token(8)}`,
        () => `https://discord.com/invite/${r.token(10)}`,
        () => `https://shop.example.com/orders/confirm/${r.token(8)}`,
        () => `https://app.example.com/invites/${r.hex(8)}-${r.hex(4)}-4${r.hex(3)}-a${r.hex(3)}-${r.hex(12)}`,
        () =>
          `https://join.slack.com/t/${r.pick(["acme", "rustlang", "devs"])}/shared_invite/` +
          `zt-${r.chars(r.LOWER + r.DIGIT, 9)}-${r.token(22)}`,
      ])();
      const say = r.pick([
        (text) => `join our server ${text}`,
        (text) => `the community is at ${text} if you want to ask there`,
        (text) => `write a short welcome message that ends with ${text}`,
      ]);
      return say(link);
    },
    "a short share link after a sign-in word": (r) => {
      const link = r.pick([
        () => `https://www.tiktok.com/t/${r.token(9)}/`,
        () => `https://www.dropbox.com/s/${r.token(12)}?dl=0`,
      ])();
      const say = r.pick([
        (text) => `can't log in to my account, here's the video ${text}`,
        (text) => `the password tips video ${text} was useful`,
        (text) => `I reset my phone and lost this ${text}`,
      ]);
      return say(link);
    },
  };

  for (const [kind, build] of Object.entries(KINDS)) {
    test(`${kind} stays quiet, 50 made from seed 1`, () => {
      const random = makeRandom(1);
      for (let i = 0; i < 50; i++) {
        const text = build(random);
        assert.deepEqual(linkAlarms(text), [], text);
      }
    });
  }

  // ---------- Hand texts ----------
  const MIXED = "Xk9pQ2" + "mZ7rT4" + "vB8nL1" + "wYqA";
  const HEX = "9f8e7d6c" + "5b4a3f2e" + "1d0c9b8a" + "7f6e5d4c";
  const HAND_TEXTS = [
    `next page: https://www.googleapis.com/drive/v3/files?pageToken=~!!~AI9FV7${MIXED}&pageSize=100`,
    `GET https://api.twitter.com/2/users/12/tweets?pagination_token=${["7140dibd", "now9c7bt", "w3w29grv", "xfcgvpb9", "n9coehpk", "7xz5i"].join("")}`,
    `GET https://api.example.com/v1/items?nextPageToken=CiAK${MIXED}${MIXED}`,
    `https://gist.github.com/magicmonkey/${HEX.slice(0, 20)}`,
    `https://gist.github.com/authorx/${HEX}`,
    `https://medium.com/@magicuser/${HEX.slice(0, 12)}`,
    `https://www.notion.so/magiclabs/${HEX}`,
    `https://cdn.example.com/auth/v2/${HEX.slice(0, 8)}-5b4a-3f2e-1d0c-${HEX.slice(20, 32)}/avatar.png`,
    `https://example.com/_next/static/chunks/app/login/${HEX.slice(0, 16)}.js`,
    `verify the download https://releases.example.com/verify/sha256/${HEX}${HEX}`,
    `https://x.com/auth0/status/1724000000000000000?s=20&t=${MIXED}`,
    `https://www.figma.com/design/AbCdEf123GhIjKl/Login-Flow?node-id=1-2&t=${MIXED.slice(0, 16)}-0`,
    `https://app.example.com/login?redirect=%2Fdashboard%3Ftab%3Dsettings&t=${MIXED.slice(0, 10)}`,
    `join our server https://discord.com/invite/${MIXED.slice(0, 8)}`,
    `https://slack.com/shared_invite/zt-1abc2def3-${MIXED}`,
    `order confirmed https://shop.example.com/orders/confirm/${MIXED.slice(0, 8)}`,
    `https://app.example.com/invites/550e8400-e29b-41d4-a716-446655440000`,
    `can't log in, here's my tiktok https://www.tiktok.com/t/ZT8k${MIXED.slice(0, 5)}/`,
    `the password protected file https://www.dropbox.com/s/AbCd12EfGh34?dl=0`,
  ];

  test("hand-written texts of ordinary links stay quiet", () => {
    for (const text of HAND_TEXTS) assert.deepEqual(linkAlarms(text), [], text);
  });

  // ---------- Still found ----------
  // The account word still counts when it's a path part of its own, or the token's own name in the query.
  test("a token after a whole reset, verify or sign-in part is still found", () => {
    for (const [text, token] of [
      [`Reset it here <https://account.example.test/reset-password/${MIXED}>`, MIXED],
      [`https://shop.example.test/account/confirm/48213/${MIXED}`, MIXED],
      [`https://id.example.test/auth/magic-link/${MIXED}`, MIXED],
      [`https://login.example.test/signin/${MIXED}`, MIXED],
      [`https://login.example.test/?startURL=%2Fhome&ticket=${MIXED}`, MIXED],
      [`https://portal.example.test/wp-login.php?action=rp&key=${MIXED}&login=sam`, MIXED],
      [`https://portal.example.test/magic?t=${MIXED}`, MIXED],
      [`https://portal.example.test/api/items?access_token=${MIXED}`, MIXED],
    ]) {
      const covered = redact(text, detect(text));
      assert.ok(!covered.includes(token.slice(0, 6)) && !covered.includes(token.slice(-6)), covered);
    }
  });
}

// ---------- Public links that look like sign-in links ----------
// A subreddit, a course certificate's public verify page and a commit after a /log/ part open no
// account, so they stay quiet. The made texts come from seed 1 of the
// random source below, and every value is built from that seed at run time.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const LINK_RULES = new Set(["password", "connection_string"]);
  function linkAlarms(text) {
    return detect(text).filter((result) => LINK_RULES.has(result.id));
  }

  // ---------- A seeded random source ----------
  const ALPHABETS = { hex: "0123456789abcdef", upper: "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" };

  function seededRandom(seed) {
    let state = seed >>> 0 || 1;
    return function next() {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
  }

  function pick(random, list) {
    return list[Math.floor(random() * list.length)];
  }

  // A value with a digit and a letter, retried until it has both.
  function madeValue(random, alphabet, length) {
    const chars = ALPHABETS[alphabet];
    for (;;) {
      let out = "";
      for (let i = 0; i < length; i++) out += chars[Math.floor(random() * chars.length)];
      if (!/\d/.test(out)) continue;
      if (alphabet === "hex" && !/[a-f]/.test(out)) continue;
      if (alphabet === "upper" && !/[A-Z]/.test(out)) continue;
      return out;
    }
  }

  // ---------- The three kinds ----------
  const SUBREDDITS = ["1Password", "Windows11", "Windows10", "GalaxyS24", "Office365", "Pixel8Pro", "Ubuntu2404"];
  const SUBREDDIT_LINES = [
    "Which password manager do you use? I like",
    "My password reset email never arrives, same problem as",
    "Can't sign in after the update, people talk about it on",
    "login loop on my laptop, see",
    "How do I verify my account? Someone asked on",
  ];
  const CERTIFICATE_LINKS = [
    "https://www.coursera.org/account/accomplishments/verify/{C}",
    "https://coursera.org/verify/{C}",
    "https://www.coursera.org/verify/{C}",
    "https://coursera.org/verify/professional-cert/{C}",
  ];
  const CERTIFICATE_LINES = ["Can you review my resume?", "Certifications:", "- Google Data Analytics", ""];
  const LOG_LINKS = [
    "https://hg.mozilla.org/mozilla-central/log/{H}",
    "https://hg.mozilla.org/integration/autoland/log/{H}",
    "https://hg.example.org/repo/log/{H}",
    "https://ci.example.org/job/build/log/{H}",
  ];
  const LOG_LINES = ["regressed after", "see the history at", "", "bisect points here:"];

  const KINDS = {
    "a subreddit link after a line about passwords": (random) => {
      const host = pick(random, ["https://www.reddit.com", "https://reddit.com", "https://old.reddit.com"]);
      return `${pick(random, SUBREDDIT_LINES)} ${host}/r/${pick(random, SUBREDDITS)}`;
    },
    "a course certificate's verify link": (random) => {
      const link = pick(random, CERTIFICATE_LINKS).replace("{C}", madeValue(random, "upper", 12));
      return `${pick(random, CERTIFICATE_LINES)} ${link}`.trim();
    },
    "a commit or build id after a /log/ part": (random) => {
      const link = pick(random, LOG_LINKS).replace("{H}", madeValue(random, "hex", pick(random, [12, 40])));
      return `${pick(random, LOG_LINES)} ${link}`.trim();
    },
  };

  for (const [kind, build] of Object.entries(KINDS)) {
    test(`${kind} stays quiet, 50 made from seed 1`, () => {
      const random = seededRandom(1);
      for (let i = 0; i < 50; i++) {
        const text = build(random);
        assert.deepEqual(linkAlarms(text), [], text);
      }
    });
  }

  // ---------- Hand texts ----------
  const CODE = "ULTEC5" + "RJYNKC";
  const NODE = "19dba5" + "653ca4";
  const HAND_TEXTS = [
    "My Windows password reset isn't working, any ideas? https://www.reddit.com/r/Windows11",
    "How do I reset my PIN? Asked here too https://reddit.com/r/Windows10",
    "Which password manager do you use? I like https://www.reddit.com/r/1Password",
    "login keeps failing on my console, see https://www.reddit.com/r/PS5Help2024",
    "forgot my password again, the sub is https://redd.it/r/Office365",
    `my cert: https://www.coursera.org/account/accomplishments/verify/${CODE}`,
    `https://coursera.org/verify/professional-cert/${CODE}`,
    `Can you review my resume? Google cert: https://www.coursera.org/verify/${CODE}`,
    `verify my badge https://www.credly.com/badges/verify/${CODE}`,
    `https://cp.certmetrics.com/amazon/en/public/verify/credential/${NODE}${NODE}`,
    `regressed after https://hg.mozilla.org/mozilla-central/log/${NODE}`,
    `https://ci.example.org/job/auth/log/${NODE.slice(0, 12)}`,
    `the login bug shows in https://ci.example.org/builds/4821/log/${NODE}${NODE}`,
  ];

  test("hand-written texts of public links stay quiet", () => {
    for (const text of HAND_TEXTS) assert.deepEqual(linkAlarms(text), [], text);
  });

  // ---------- Still found ----------
  // Sign-in, verify and short reset links with a made token are still covered whole.
  const MIXED = "Hq7XkR" + "2mWv9T" + "zLp4Nc" + "B6sYd3";
  const UPPER_HEX = "7C2E9A41" + "F05B3D68" + "E1A7C94F";
  test("tokens after log-in, an email verify part or a short reset part are still found", () => {
    for (const [text, token] of [
      [`https://id.example.test/log-in/${MIXED}`, MIXED],
      [`https://id.example.test/log_in/${MIXED}`, MIXED],
      [`https://id.example.test/log/in/${MIXED}`, MIXED],
      [`https://id.example.test/logIn/${MIXED}`, MIXED],
      [`Verify your email: https://app.example.test/verify/${MIXED}`, MIXED],
      [`https://app.example.test/verify/${UPPER_HEX}`, UPPER_HEX],
      [`https://app.example.test/verify-email/${MIXED}`, MIXED],
      [`Reset your password https://id.fabrikam.app/r/${MIXED}`, MIXED],
    ]) {
      const covered = redact(text, detect(text));
      assert.ok(!covered.includes(token.slice(0, 6)) && !covered.includes(token.slice(-6)), `${text} -> ${covered}`);
    }
  });
}

// ---------- Backup codes in more shapes ----------
// Backup codes before a full stop, a lone 6-digit code, a last short code in a chain, a code after "the recovery key
// for the laptop is", a list after a label and a comma, and codes one per line under their label are all found and
// covered. Sentences about backup codes stay quiet.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  // Made-up codes, built from pieces so no whole code sits in this file.
  const join = (...parts) => parts.join("");
  const CODES = {
    A: ["5821", " ", "0937"],
    B: ["kq7m", "-", "x4rt"],
    C: ["482", "913"],
    D: ["90", "27"],
    E: ["HW3PN", "-", "8KD2Q"],
    F: ["5821", "-", "0937"],
    G: ["9027", "-", "3144"],
    H: ["582", "109", "37"],
    I: ["902", "731", "44"],
    // A code of letters only.
    J: ["bxqy", "rwta"],
  };
  const fill = (template) => template.replace(/\{([A-J])\}/g, (_, key) => CODES[key].join(""));
  const used = (template) => [...template.matchAll(/\{([A-J])\}/g)].map((m) => CODES[m[1]].join(""));

  const FOUND = [
    // A full stop ends the list.
    "backup codes are: {A} {B}. Then I logged in",
    "backup codes and recovery codes are: {A} {B}. Then I logged in",
    // A lone code of 6 digits.
    "backup codes: {C}",
    "códigos de respaldo y claves de recuperación: {C}",
    // A short code that ends a chain, before a short word.
    "backup code {C} or recovery code {D} is what I have",
    // Words between the label and "is".
    "the recovery key for the laptop is {B}",
    "the recovery key for my old work laptop is {E}",
    // A comma or semicolon right after the label.
    "backup codes, {A} {B}",
    "backup codes; {C} {H}",
    // One code a line under the label.
    "backup codes:\n- {H}\n- {I}",
    "backup codes:\n* {B}\n* {E}",
    "recovery codes\n\n1. {F}\n2. {G}",
    "backup codes:\n`{B}`\n`{E}`",
    "| backup codes |\n|---|\n| {H} |\n| {I} |",
    "| site | backup codes |\n|---|---|\n| one | {F} |\n| two | {G} |",
    // A short code and a word after two joined labels.
    "claves de respaldo and claves de recuperación: {D}, for",
    "backup codes and recovery codes: {D}, {J}",
  ];

  for (const template of FOUND) {
    test(`every backup code is found and covered: ${JSON.stringify(template)}`, () => {
      const text = fill(template);
      const results = detect(text);
      assert.ok(results.length > 0, "a warning");
      const out = redact(text, results);
      for (const code of used(template)) assert.ok(!out.includes(code), `a code survived Cover it: ${code}`);
    });
  }

  const YEAR = join("20", "24");
  const QUIET = [
    "my backup codes stopped working",
    "set up backup codes in settings",
    "the recovery key for the laptop is lost",
    `the recovery key for my laptop is missing since ${YEAR}`,
    "the recovery codes for my account are not working",
    `backup codes, ${YEAR} audit`,
    "backup codes, version 2.4.1",
    "backup codes, 404 error page",
    "backup codes. Then I logged in",
    `my backup codes: ${YEAR}. Then`,
    "backup codes cost $5.99. Then",
    "backup codes:\n- print them\n- keep them offline",
    "backup codes:\n1. Go to settings\n2. Click 2FA\n3. Save",
    `recovery codes:\n- 2023\n- ${YEAR}`,
    "backup codes:\n- 1.6.4\n- $5.99",
    "backup codes:\n- <code>\n- ${BACKUP_CODE}",
    "backup codes:\n- xxxx-xxxx\n- xxxx-xxxx",
    "| backup codes | notes |\n|---|---|\n| yes | printed |\n| no | lost |",
  ];

  for (const text of QUIET) {
    test(`a sentence or list about backup codes stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  test("a joining word before the next label isn't covered with the code", () => {
    const text = fill("backup codes: {B} and recovery codes are stored offline");
    assert.equal(
      redact(text, detect(text)),
      "backup codes: [REDACTED PASSWORD OR SECRET] and recovery codes are stored offline",
    );
  });

  test("a year and a word after joined labels stay quiet", () => {
    assert.deepEqual(detect(`my backup codes and recovery codes: ${YEAR}, rhythm`), []);
  });
}

// ---------- Ids and settings under a backup label ----------
// Under a backup label, a list of ids that aren't codes (issue keys, release tags, package names, short commit
// hashes, byte sizes, yyyymm numbers) and a settings table stay quiet. Codes a list of real backup codes holds (8
// digits, or groups of one length that each hold a digit, or 8 mixed letters and digits) still warn.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;
  const join = (...parts) => parts.join("");

  // The id shapes, each made from pieces.
  const IDS = {
    issue: [join("AUTH-", "1042"), join("AUTH-", "1077"), join("AUTH-", "1103")],
    tag: [join("release-", "2024"), join("build-", "5521"), join("hotfix-", "0193")],
    package: [
      join("argon2-", "browser"),
      join("scrypt2-", "node"),
      join("bcrypt5-", "wasm"),
      join("otplib12-", "node"),
    ],
    plainPackage: [join("scrypt-", "js2"), join("otplib", "12"), join("bcrypt", "5x")],
    hash: [join("abc", "1234"), join("def", "5678"), join("fed", "9012")],
    bytes: [join("10485", "76"), join("20971", "52"), join("655", "36"), join("8388", "608")],
    yyyymm: [join("2024", "01"), join("2025", "02"), join("2026", "09")],
  };
  const HEADINGS = ["## Backup codes", "### Recovery codes", "Backup codes:", "**Recovery keys**", "#### 2FA codes"];
  // Bare lines with no mark, and issue keys with mixed prefixes, are left out here: the older password reader reads
  // them as one list after the label and warns, as 1.6.4 does too.
  const MARKS = ["- ", "* ", "1. ", "- `"];

  function idList(heading, mark, ids, blank) {
    const close = mark.endsWith("`") ? "`" : "";
    const lines = ids.map((id, at) => `${mark.replace("1.", `${at + 1}.`)}${id}${close}`);
    return `${heading}\n${blank ? "\n" : ""}${lines.join("\n")}`;
  }

  const QUIET = [
    `## Backup codes\n\n- ${IDS.issue[0]}\n- ${join("AUTH-", "1077")}\n- ${join("AUTH-", "1103")}`,
    `## Changelog\n\n### 2.4.0\n#### Backup codes\n- ${IDS.issue[0]}\n- ${join("AUTH-", "1077")}`,
    "**Backup codes**\n- `" + IDS.tag[0] + "`\n- `" + join("release-", "2025") + "`",
    `Backup codes:\n- ${IDS.hash[0]}\n- ${IDS.hash[1]}`,
    `**Recovery codes:**\n1. ${IDS.yyyymm[0]}\n2. ${join("2024", "02")}`,
    `## Backup codes\n- ${IDS.bytes[0]}\n- ${IDS.bytes[1]}`,
    `## Recovery keys\n\n* ${join("argon2-", "browser")}\n* ${IDS.plainPackage[0]}`,
    `| Field | Backup codes |\n|---|---|\n| min length | ${join("0000", "08")} |\n| max length | ${join("0000", "16")} |`,
    `| Setting | Recovery codes |\n|---|---|\n| expires after (s) | ${join("2592", "000")} |\n| codes per user | ${join("0000", "10")} |`,
    `| Setting | Backup codes |\n|---|---|\n| last rotated | ${join("2025", "0314")} |\n| build | ${join("v4-", "512")} |`,
    `| Setting | 2FA codes |\n|---|---|\n| last rotated | ${join("2026", "0701")} |\n| expires after (s) | ${join("86", "400")} |`,
    `| Setting | 2FA codes |\n|---|---|\n| codes per user | ${join("2025", "0399")} |\n| min length | ${join("2025", "0183")} |`,
    // Stand-ins a help page writes in place of codes.
    `Backup codes:\n1. ${join("1234", "5678")}\n2. ${join("8765", "4321")}`,
    `Backup codes:\n- ${join("1111", "1111")}\n- ${join("2222", "2222")}`,
    `| Account | Backup codes |\n|---|---|\n| one | ${join("0000", "0000")} |\n| two | ${join("1234", "5678")} |`,
  ];
  for (const shape of Object.keys(IDS)) {
    for (const heading of HEADINGS) {
      for (const mark of MARKS) QUIET.push(idList(heading, mark, IDS[shape], mark.length % 2 === 0));
    }
  }

  for (const text of QUIET) {
    test(`ids or settings under a backup label stay quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  // Real backup-code shapes one a line, which must still be found and covered.
  const CODES = [
    [join("5821", "0937"), join("9027", "3144")],
    [join("kq7m-", "x4rt"), join("HW3PN-", "8KD2Q")],
    [join("a7k2", "m9x4"), join("3fp8", "zt2w")],
    [join("4b8e1-", "c3a07"), join("91d2f-", "0e6b5")],
    [join("1024-", "7731-", "5590"), join("8813-", "2045-", "6672")],
  ];
  for (const codes of CODES) {
    for (const heading of HEADINGS) {
      const text = idList(heading, "- ", codes, false);
      test(`backup codes one a line still warn: ${JSON.stringify(text)}`, () => {
        const results = detect(text);
        assert.ok(results.length > 0, "a warning");
        const out = redact(text, results);
        for (const code of codes) assert.ok(!out.includes(code), `a code survived Cover it: ${code}`);
      });
    }
    const table = `| Account | Backup codes |\n|---|---|\n| one | ${codes[0]} |\n| two | ${codes[1]} |`;
    test(`a table column of backup codes still warns: ${JSON.stringify(table)}`, () => {
      const out = redact(table, detect(table));
      for (const code of codes) assert.ok(!out.includes(code), `a code survived Cover it: ${code}`);
    });
  }
}

// ---------- Look-alike values under a backup label ----------
// Under a backup label, a date in any order, a rising range, a round size or a number with a unit beside it, and a
// hash's name stay quiet. Real codes in the same places still warn.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;
  const join = (...parts) => parts.join("");

  const VALUES = {
    dayFirst: [join("3011", "2024"), join("1401", "2025"), join("0703", "2026")],
    monthFirst: [join("1130", "2024"), join("0114", "2025"), join("0307", "2026")],
    ports: [join("8000-", "8080"), join("3000-", "3999"), join("1024-", "4096")],
    hours: [join("0900-", "1700"), join("0800-", "1600"), join("1000-", "1800")],
    bytes: [join("1048", "5760"), join("1677", "7216"), join("5242", "8800")],
    millis: [join("8640", "0000"), join("4320", "0000"), join("6048", "0000")],
    hashNames: [join("argon", "2id"), join("pbkdf", "2v2"), join("sha", "256x2")],
  };
  const HEADINGS = ["## Backup codes", "#### Recovery codes", "**Backup codes**", "Recovery keys:"];

  const QUIET = [];
  for (const values of Object.values(VALUES)) {
    for (const heading of HEADINGS) {
      QUIET.push(`${heading}\n${values.map((value) => `- ${value}`).join("\n")}\n`);
      QUIET.push(`${heading}\n\n${values.map((value) => `* \`${value}\``).join("\n")}\n`);
    }
    const rows = values.map((value, at) => `| Row ${at + 1} | ${value} | 20 |`).join("\n");
    QUIET.push(`| Setting | Backup codes | Passkeys |\n|---|---|---|\n${rows}\n`);
  }
  // A number with its unit in the row, or in the header row.
  const UNIT_ROWS = [join("3153", "6017"), join("2592", "0017")];
  QUIET.push(
    `| Option | Backup codes |\n|---|---|\n| TTL (ms) | ${UNIT_ROWS[0]} |\n| Max size (bytes) | ${UNIT_ROWS[1]} |\n`,
    `| Backup codes | Size |\n|---|---|\n| ${UNIT_ROWS[0]} | bytes |\n| ${UNIT_ROWS[1]} | bytes |\n`,
  );

  for (const text of QUIET) {
    test(`a look-alike value under a backup label stays quiet: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(detect(text), []);
    });
  }

  // Real codes next to the look-alikes: a falling pair, a pair from an uneven start or to an uneven end, and
  // 8 random digits.
  const CODES = [
    [join("2300-", "8321"), join("8385-", "4632")],
    [join("5590-", "4821"), join("7731-", "2045")],
    [join("4821-", "5590"), join("2045-", "7731")],
    [join("5821", "0937"), join("9027", "3144")],
    [join("a7k2", "m9x4"), join("3fp8", "zt2w")],
  ];
  // A real list with a code that reads like a date, a round number or a range, among real ones.
  CODES.push(
    [join("4392", "4310"), join("5411", "1000"), join("7637", "6895")],
    [join("2109", "1977"), join("4118", "9457")],
    [join("2907-", "5821"), join("5300-", "6430"), join("4785-", "7993")],
  );
  for (const codes of CODES) {
    const text = `## Backup codes\n${codes.map((code) => `- ${code}`).join("\n")}\n`;
    test(`backup codes beside the look-alikes still warn: ${JSON.stringify(text)}`, () => {
      const out = redact(text, detect(text));
      for (const code of codes) assert.ok(!out.includes(code), `a code survived Cover it: ${code}`);
    });
  }
}

// ---------- A number in its own HTML cell beside a login code ----------
// A login code, then a same-shaped number in its own HTML cell or tag with another label, like
// "<td>Zip code</td><td>551234</td>": only the login code is covered. The zip code is ordinary data.
// A second number counts only when its label is a login code's name, or nothing but tags sits between.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const passwordMatches = (text) => detect(text).find((result) => result.id === "password")?.matches || [];
  const digitMatches = (text) => passwordMatches(text).filter((value) => /^[\d\s-]+$/.test(value));
  const sorted = (list) => [...list].sort();
  // Made-up codes, built from pieces so no whole code sits in this file.
  const firstCode = ["482", "913"].join("");
  const secondCode = ["551", "234"].join("");
  const fill = (template) => template.replaceAll("{A}", firstCode).replaceAll("{B}", secondCode);

  const ONE_CODE = [
    "<tr><td>Login code</td><td>{A}</td></tr><tr><td>Error code</td><td>{B}</td></tr>",
    "<tr><td>Login code</td><td>{A}</td></tr><tr><td>Zip code</td><td>{B}</td></tr>",
    "<tr><td>Login code</td><td>{A}</td></tr><tr><td>Postal code</td><td>{B}</td></tr>",
    "<tr><td>Login code</td><td>{A}</td></tr><tr><td>Product code</td><td>{B}</td></tr>",
    "<td>verification code</td><td>{A}</td><td>order code</td><td>{B}</td>",
    "<div>Login code</div><div>{A}</div><div>Zip code</div><div>{B}</div>",
    "<p>Your login code is {A}</p><p>Error code</p><p>{B}</p>",
    "Your login code is {A}, discount code <code>{B}</code>",
    "Your login code is {A}, then enter <code>{B}</code> as the zip",
    "Your login code is {A} or use code <code>{B}</code> for 10% off",
    "Use code <b>{B}</b> for 20% off. Your login code is {A}.",
  ];
  for (const template of ONE_CODE) {
    test(`a number in another labelled cell stays showing: ${template}`, () => {
      const text = fill(template);
      assert.deepEqual(digitMatches(text), [firstCode]);
      assert.ok(redact(text, detect(text)).includes(secondCode), "the other number stays");
    });
  }

  // Made-up tables: a login label and an other label, each in its own cell.
  const LOGIN_LABELS = ["Login code", "Verification code", "Sign-in code", "One-time code"];
  const OTHER_LABELS = [
    "Zip code",
    "Postal code",
    "Error code",
    "Product code",
    "Order code",
    "Discount code",
    "Promo code",
  ];
  const TAGS = ["td", "div", "p", "li"];
  function makeTables(count, seed) {
    let state = seed;
    function random() {
      state = (state * 1103515245 + 12345) >>> 0;
      return state / 2 ** 32;
    }
    const pick = (list) => list[Math.floor(random() * list.length)];
    // Six digits, not starting with 19 or 20, built from two halves.
    const half = () => String(100 + Math.floor(random() * 900));
    function code() {
      let first = half();
      while (/^(19|20)/.test(first)) first = half();
      return first + half();
    }
    const tables = [];
    for (let n = 0; n < count; n++) {
      const tag = pick(TAGS);
      const cell = (inner) => `<${tag}>${inner}</${tag}>`;
      const login = code();
      let other = code();
      while (other === login) other = code();
      const text = cell(pick(LOGIN_LABELS)) + cell(login) + cell(pick(OTHER_LABELS)) + cell(other);
      tables.push({ text, login, other });
    }
    return tables;
  }
  for (const seed of [1, 2]) {
    test(`made-up tables, seed ${seed}: only the login code is found`, () => {
      for (const { text, login, other } of makeTables(50, seed)) {
        assert.deepEqual(digitMatches(text), [login], text.replace(login, "{A}").replace(other, "{B}"));
        assert.ok(redact(text, detect(text)).includes(other), "the other number stays");
      }
    });
  }

  // A second code with no label of its own right after the login code's label, or a quoted one, is found
  // too, the way 1.6.4 finds it by its own name.
  const TWO_CODES = [
    "<p>{A} is my verification code:</p><p>{B}</p>",
    "<note>{A} is my verification code: {B}</note>",
    "<code>{A}</code> is my login code and <code>{B}</code> is the backup code",
    "`{A}` is my login code and `{B}` is the backup code",
  ];
  for (const template of TWO_CODES) {
    test(`both codes are found and covered: ${template}`, () => {
      const text = fill(template);
      assert.deepEqual(sorted(digitMatches(text)), sorted([firstCode, secondCode]));
      const out = redact(text, detect(text));
      for (const code of [firstCode, secondCode]) assert.ok(!out.includes(code), "covered");
    });
  }

  // Login codes in backticks, code tags and quotes, one login code each.
  const TARGET = [
    "`{A}` is my login code",
    "`{A}` was the verification code they sent me",
    "<code>{A}</code> is my verification code",
    "<code>{A}</code> is my sign-in code",
    '"{A}" es mi código',
    '"{A}" es mi código de verificación',
    "“{A}” es el código que me mandaron",
    "`{A}` es mi código y `{B}` es mi código postal",
  ];
  for (const template of TARGET) {
    test(`the login code alone is found: ${template}`, () => {
      assert.deepEqual(digitMatches(fill(template)), [firstCode]);
    });
  }
}

// ---------- A second code beside a login code, as on 1.6.4 ----------
// A plain second code told before its own name, like "551234 is my pickup code", isn't a login code and stays
// showing, as on 1.6.4. So does a pickup code in its own HTML cell after a login code. And in "my login code is
// 482913 and 551234", a long space run, then "is my backup code", both codes are found.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  const passwordMatches = (text) => detect(text).find((result) => result.id === "password")?.matches || [];
  // Only digit-shaped values: a word between tags, like "p><p>pickup", is read as a password on 1.6.4 too.
  const digitMatches = (text) => passwordMatches(text).filter((value) => /^[\d\s-]+$/.test(value));
  const sorted = (list) => [...list].sort();
  // Made-up codes, built from pieces so no whole code sits in this file.
  const firstCode = ["482", "913"].join("");
  const secondCode = ["551", "234"].join("");
  const fill = (template) => template.replaceAll("{A}", firstCode).replaceAll("{B}", secondCode);

  // 1.6.4's answers: a second code with its name before it is found, one with its name after it stays.
  const SECOND_NAMES = ["Steam", "pickup", "garage opener"];
  const FORMS = [
    ["my login code is {A}, my {N} code is {B}", true],
    ["My login code is {A}, my {N} code is {B}.", true],
    ["my login code is {A} and my {N} code is {B}", true],
    ["my login code is {A}, {B} is my {N} code", false],
    ["{B} is my {N} code and my login code is {A}", false],
  ];
  for (const name of SECOND_NAMES) {
    for (const [form, bothFound] of FORMS) {
      const template = form.replace("{N}", name);
      test(`a second code is read as on 1.6.4: ${template}`, () => {
        const codes = bothFound ? [firstCode, secondCode] : [firstCode];
        assert.deepEqual(sorted(digitMatches(fill(template))), sorted(codes));
      });
    }
  }

  const ONE_CODE = [
    "{A} is my login code, {B} is the backup code",
    "{A} is my verification code and {B} is the backup code.",
    "{A} was the login code; {B} is the new code",
    "my login code is {A}, {B} is my backup code",
    "{A} is my login code, {B} was the old code they sent me",
    "<table><tr><td>login code</td><td>{A}</td></tr><tr><td>pickup code {B}</td></tr></table>",
    "<table><tr><td>sign-in code</td><td>{A}</td></tr><tr><td>pickup code {B}</td></tr></table>",
    "<p>my login code is {A}</p><p>pickup code {B}</p>",
    "my login code is {A}, pickup code {B}</p>",
  ];
  for (const template of ONE_CODE) {
    test(`the second number stays showing, as on 1.6.4: ${template}`, () => {
      const text = fill(template);
      assert.deepEqual(digitMatches(text), [firstCode]);
      assert.ok(redact(text, detect(text)).includes(secondCode), "the other number stays");
    });
  }

  // "and" joins two codes when only spaces follow inside the sentence's window, as on 1.6.4.
  const SPACES = " ".repeat(70);
  for (const template of [
    `my login code is {A} and {B}${SPACES}is my backup code`,
    `my login code is {A} and {B}${SPACES}${SPACES}is my backup code`,
  ]) {
    test(`both codes are found past a long space run: ${template.replace(/\s{10,}/, " … ")}`, () => {
      const text = fill(template);
      assert.deepEqual(sorted(digitMatches(text)), sorted([firstCode, secondCode]));
      const out = redact(text, detect(text));
      for (const code of [firstCode, secondCode]) assert.ok(!out.includes(code), "covered");
    });
  }
}

// ---------- A password under its ref name, in every spelling ----------
// A setting named for where a password is kept reads its value the same way however the name is written:
// password_ref, db-password-ref, dbPasswordRef, db.password.ref, any casing, as a setting, in JSON, in code or as an
// XML tag. A real password is found and a reference to where it's kept stays quiet. All values are made up.
{
  require("../load-engine.js")("rules", "detect");
  const { detect } = globalThis.Clotr;

  const passwords = (text) =>
    detect(text)
      .filter((result) => result.id === "password")
      .flatMap((result) => result.matches);

  const NAMES = [
    "password_ref",
    "db-password-ref",
    "dbPasswordRef",
    "db.password.ref",
    "DB-PASSWORD-REF",
    "DbPasswordRef",
  ];
  const SHAPES = [
    (name, value) => `${name}: ${value}`,
    (name, value) => `${name}=${value}`,
    (name, value) => `${name} = "${value}"`,
    (name, value) => `{"${name}": "${value}"}`,
    (name, value) => `<${name}>${value}</${name}>`,
    (name, value) => `<config>\n  <${name}>${value}</${name}>\n</config>`,
    (name, value) => `Put \`${name}: ${value}\` in the config.`,
  ];

  test("a password under a ref name is found in every spelling and shape", () => {
    for (const value of ["Tq7#mVr9pLx2", "aiwNqi8jyp@8NP", "KWXy5UJ$hrHZ9", "DeVpr4%Rwh9V"]) {
      for (const name of NAMES) {
        for (const shape of SHAPES) {
          const text = shape(name, value);
          assert.deepEqual(passwords(text), [value], text);
        }
      }
    }
  });

  test("a password set under a ref name in code is found", () => {
    const value = "MVsFnVKxQ$C5H9";
    for (const text of [
      `const dbPasswordRef = "${value}";`,
      `String dbPasswordRef = "${value}";`,
      `dbPasswordRef := "${value}"`,
      `db_password_ref = "${value}"`,
    ]) {
      assert.deepEqual(passwords(text), [value], text);
    }
  });

  test("a reference to where the password is kept stays quiet under every ref spelling", () => {
    const values = [
      "prod/db/main",
      "vault/staging/checkout",
      "kv://staging/checkout-sql",
      "projects/my-proj/secrets/db-pass/versions/latest",
      "payments-db",
      "arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbCdEf",
      "${DB_PASSWORD}",
      "<your-password>",
      "changeme",
    ];
    for (const value of values) {
      for (const name of NAMES) {
        for (const shape of SHAPES) {
          const text = shape(name, value);
          assert.deepEqual(passwords(text), [], text);
        }
      }
    }
  });

  test("separate words under a ref name read as a passphrase in every spelling, inside XML tags too", () => {
    const phrase = "lantern ember willow raven";
    for (const name of NAMES) {
      for (const text of [`${name}: ${phrase}`, `<${name}>${phrase}</${name}>`]) {
        assert.deepEqual(passwords(text), [phrase], text);
      }
    }
  });

  test("words that name a vault, a service or a database under a ref name read as a note", () => {
    for (const phrase of ["maple vault otter harbor", "copper service river lantern", "database falcon ember willow"]) {
      for (const name of NAMES) {
        for (const text of [`${name}: ${phrase}`, `<${name}>${phrase}</${name}>`]) {
          assert.deepEqual(passwords(text), [], text);
        }
      }
    }
  });

  test("joined words under a ref name that isn't snake_case stay quiet", () => {
    for (const name of ["db-password-ref", "dbPasswordRef", "db.password.ref"]) {
      assert.deepEqual(passwords(`${name}: raven-lantern-ember`), [], name);
    }
  });

  test("many references under ref names stay quick, so a key after them is still found", () => {
    const lines = Array.from({ length: 20000 }, () => "password_ref: prod/db/m");
    const key = ["AKIA", "4HPQ7XZ2", "R6TWLJ3N"].join("");
    const text = [...lines, key].join("\n");
    const started = Date.now();
    const kinds = detect(text).map((result) => result.id);
    assert.ok(kinds.includes("aws_access_key"), `the key after the references is missed (${Date.now() - started} ms)`);
  });

  test("code that only reads or points at a ref name stays quiet", () => {
    for (const text of [
      "const passwordRef = useRef(null);",
      'passwordRef := os.Getenv("DB_REF")',
      "db_password_ref = config.get('db_password_ref')",
      "dbPasswordRef: !Ref DbSecret",
      "<dbPasswordRef>{{ secrets.DB }}</dbPasswordRef>",
      "passwordRef: $(cat /run/secrets/db)",
    ]) {
      assert.deepEqual(passwords(text), [], text);
    }
  });
}

// ---------- Generated keys with "-" or "_" under a camelCase name ----------
// A token generator's alphabet has "-" and "_" in it, so a random token split by them is still the key, under
// authToken: or refreshToken: as under auth_token:. Names, paths and references under the same names stay quiet.
// Every value is made up.
{
  require("../load-engine.js")("rules", "detect");
  const Clotr = globalThis.Clotr;
  const detect = (text) => Clotr.detect(text);
  const redact = (text, results) => Clotr.redact(text, results);
  const hidden = (text, value) => !redact(text, detect(text)).includes(value);

  const NAMES = ["authToken", "refreshToken", "sessionToken", "secretKey", "apiSecret", "signingKey", "licenseKey"];
  const SHAPES = [
    (name, value) => `${name}: ${value}`,
    (name, value) => `{"${name}": "${value}"}`,
    (name, value) => `Here is the response: {"${name}":"${value}","expiresIn":3600}`,
    (name, value) => `auth:\n  ${name}: "${value}"\n  timeout: 30`,
  ];
  const GENERATED = [
    "mu_si_rUr5JYe5CMpm8DI2mKvqGsxgG5oDTudHZGh0Z",
    "cgzX2uP-UxKrb_kuZyvDbu",
    "Q8vZ-k2LpX9wRt_mN4bYc7HsJ1dF6gTe3aUo0iKqWzE",
    "HW3PN-8KD2Q-7MX4T-R9B6V",
    "SAJ5-NDA9-GNH4-8KQX",
    "YCM5-56SA-C643-TR73",
    "KTPHZ6-NFRUC4-YJW923",
    "7KQ2MX-4TR9B6-HW3PND",
    "aB3dE5gH-Kq9mZ2xT-pL4vN8wR",
    "Tz8qLm4vXw_2Rk7PcHq9Ns_Fg5JdYb3Wc",
  ];

  test("a generated key with - or _ under a camelCase key or token name is hidden", () => {
    for (const value of GENERATED) {
      for (const name of NAMES) {
        for (const shape of SHAPES) {
          const text = shape(name, value);
          assert.ok(hidden(text, value), text);
        }
      }
    }
  });

  test("a UUID with two capitals on the end under a camelCase key or token name is hidden", () => {
    const value = "3f2b8c1e-7d4a-4e9b-a1c2-5f6e7d8c9b0a-CB";
    for (const name of ["authToken", "refreshToken", "secretKey", "licenseKey"]) {
      for (const shape of SHAPES) {
        const text = shape(name, value);
        assert.ok(hidden(text, value), text);
      }
    }
  });

  test("names, paths and references under a camelCase key or token name stay quiet", () => {
    for (const text of [
      "apiKey: user_id",
      "authToken: /run/secrets/db_password",
      "authToken: session-token",
      "secretKey: vault/prod/db",
      "authToken: auth.accessToken",
      "secretKey: Users_v2_Index",
      "authToken: process.settings.apiKeyV2",
      "signingKey: AppConfig-Prod",
      "licenseKey: US-EAST-1",
      "authToken: ACCESS_TOKEN_KEY",
      "secretKey: MY_APP_SECRET_KEY",
    ]) {
      assert.deepEqual(detect(text), [], text);
    }
  });

  // A long run of small letters or digits before a part that doesn't fit used to be split every way, and one
  // value took 9 to 15 seconds. Each is read in well under a second now, as on 1.6.4.
  test("a long run of letters or digits in a camelCase setting's value is read inside a second", () => {
    const SLOW_BEFORE = [
      `authToken: ${"a".repeat(40)}QQQQQQ-x1`,
      `authToken: ${"1".repeat(28)}QQQQQQ-x1`,
      `{"authToken": "${"e".repeat(40)}ZZZZZZ-01"}`,
      "authToken: 6nrtfksgdtlqfiuak25qugmgjskgzscctcdtdehcnjyia2gjr65d-Token",
      "authToken: ocafqrmhauupslfhwkhfpaweavvfomxfpcruella2z-Key",
      "secretKey: thequickbrownfoxjumpsoverthelazydogandkeepsrunningHTTPSS-1",
    ];
    for (const text of SLOW_BEFORE) {
      const start = process.hrtime.bigint();
      detect(text);
      const milliseconds = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(milliseconds < 1000, `${text} took ${milliseconds.toFixed(0)} ms`);
    }
  });

  // A part made of name words (PascalCase words, a capital word, an acronym before digits, a word with a digit)
  // is a name's part, so these stay quiet as on 1.6.4.
  test("a name with a part like MyApp, iPhone, STAGING or PBKDF2 under a camelCase name stays quiet", () => {
    for (const text of [
      "authToken=MyApp-Staging-Token",
      "storageKey: PBKDF2-HMAC-SHA512",
      "secretKey=iPhone-Staging-Token",
      "clientSecret=LinkedIn_Prod_Key",
      "secretKey=McDonald-Staging-Token",
      "authToken=STAGING-Staging-Token",
      "clientSecret=team_GITHUB_token",
      "storageKey: Log4j-api-key-v2",
      "secretKey=Prod-DevOps-Key-2",
      "storageKey: Arm64-api-key-v2",
      "authToken=HTTPS-Staging-Token",
      "secretKey=Prod-OAUTH-Key-2",
    ]) {
      assert.deepEqual(detect(text), [], text);
    }
  });

  // Two shapes 1.6.4 finds that the pointer and name checks had quieted: "secret:" and one capitalised word, and
  // a licence serial whose groups are capitals then digits in different lengths. Values are made up and split so
  // they don't read as keys here.
  const SHORT_SECRET_NAMES = ["apiKey", "authToken", "secretKey", "accessToken", "api_key"];
  const BOTH_WAYS = (name, value) => [`${name}: ${value}`, `{"${name}": "${value}"}`];

  test("a short password after secret: under a key or token name is found", () => {
    for (const name of SHORT_SECRET_NAMES) {
      for (const value of ["secret:" + "Tiger", "secret:" + "Bomaru", "secret:" + "Lojiro"]) {
        for (const text of BOTH_WAYS(name, value)) assert.ok(detect(text).length > 0, text);
      }
    }
  });

  // A file's name at a drive root is a pointer to the key, not the key, even when one of its words has three
  // consonants in a row (scripts, nightly, postgres).
  test("a file name at a drive root under a key or token name stays quiet", () => {
    const fileNames = [
      "settings.old.json",
      "scripts.old.bak",
      "first.run.log",
      "nightly.build.log",
      "postgres.data.old",
    ];
    for (const name of ["apiKey", "authToken", "secretKey"]) {
      for (const fileName of fileNames) {
        const text = `${name}: C:\\${fileName}`;
        assert.deepEqual(detect(text), [], text);
      }
    }
  });

  test("a licence serial of capitals-then-digits groups in different lengths is found", () => {
    for (const value of ["SYZ" + "0033-OX8-TNF23", "KK" + "579-L5-YBZ0827", "QRKW" + "91-DX9331-FPK5398"]) {
      for (const name of ["licenseKey", "productKey", "secretKey"]) {
        for (const text of BOTH_WAYS(name, value)) assert.ok(detect(text).length > 0, text);
      }
    }
  });

  test("names, file names and store references beside those shapes stay quiet", () => {
    for (const text of [
      "apiKey: secret:prod/db",
      "apiKey: secrets:orders_db",
      "apiKey: env:TOKEN",
      "apiKey: ~/sunshine",
      "apiKey: /river/rocket",
      "apiKey: owner_id",
      "apiKey: /run/secrets/db_password",
      "apiKey: C:\\app.config.json",
      "authToken: C:\\tools.backup.data",
      "secretKey: C:\\dev.local.cfg",
      "storageKey: PBKDF2-HMAC-SHA512",
      "storageKey: SHA512-AES256-HS256",
      "licenseKey: US-EAST-1",
    ]) {
      assert.deepEqual(detect(text), [], text);
    }
  });
}

// ---------- ?code= and ?ticket= on everyday links ----------
// A bare code or ticket in a link's query is a sign-in code only on a sign-in, callback or one-time page. On a shop,
// referral, join, tracking, RSVP or classroom link it's a promo or join code that people share on purpose. A name
// that says token, or a one-time code's own name (oobCode, otp, reset_code), still counts on any link.
{
  require("../load-engine.js")("rules", "detect");
  const Clotr = globalThis.Clotr;
  const detect = (text) => Clotr.detect(text);
  const CODES = ["SPRING25OFFER9x", "Welcome10Friend", "Ab3dE5gH7jK9", "x7Kq9mZ2", "Q4vX8zB2cD4fG6hJ", "aB3dE5gH"];

  test("a code or ticket on a promo, referral, join, tracking or RSVP link stays quiet", () => {
    for (const code of CODES) {
      for (const text of [
        `Use this link for 20% off: https://shop.example.com/promo?code=${code}`,
        `https://shop.example.com/cart?code=${code}&utm_source=newsletter`,
        `Join with my referral: https://app.example.com/join?code=${code}`,
        `https://example.com/redeem?code=${code}`,
        `https://example.com/track/click?code=${code}`,
        `https://example.com/events/rsvp?ticket=${code}`,
        `https://example.com/classroom/join?code=${code}`,
        `https://example.com/meet/room?code=${code}`,
        `https://example.com/gift?code=${code}`,
        `https://example.com/tickets/view?ticket=${code}`,
      ]) {
        // A shop link with tracking can still be read as a shared link, as before; it isn't read as a password.
        assert.ok(!detect(text).some((result) => result.id === "password"), text);
      }
    }
  });

  test("a code or ticket on a sign-in, callback or one-time link is still found", () => {
    const code = "Ab3dE5gH7jK9mN1pQ4sT6vX8";
    for (const text of [
      `https://example.com/app/callback?code=${code}&state=xyz`,
      `https://example.com/oauth2/authorize?code=${code}`,
      `https://example.com/auth?code=${code}`,
      `https://example.com/login?code=${code}`,
      `https://example.com/sso?ticket=${code}`,
      `https://example.com/cas/login?ticket=${code}`,
      `https://example.com/reset?code=${code}`,
      `https://example.com/promo?token=${code}`,
      `https://example.com/join?oobCode=${code}`,
    ]) {
      assert.ok(!Clotr.redact(text, detect(text)).includes(code), text);
    }
  });
}

// ---------- Covered text checked again ----------
// Text Clotr wrote as a cover (`[REDACTED …]`) is never a value. A check run again on covered text finds nothing new
// in it, and an email setting under a bare password label is found as the email the first time.
{
  require("../load-engine.js")("rules", "detect");
  const { detect, redact } = globalThis.Clotr;

  test("covered email settings under a bare password label are quiet when checked again", () => {
    const wrong = [];
    for (const setting of ["Email", "Contact", "SMTP_FROM", "login_email"]) {
      for (const label of ["Password:", "Password", "Login\nPassword:"]) {
        const text = `${label}\n${setting}=sam@example.com`;
        const covered = redact(text, detect(text));
        if (detect(covered).length) wrong.push(`${JSON.stringify(text)} -> ${JSON.stringify(covered)}`);
        if (!covered.includes(`${setting}=[REDACTED EMAIL ADDRESS]`)) wrong.push(`not covered: ${covered}`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("a covered setting under a bare password label hides the password after it", () => {
    const text = "Password:\nEmail=[REDACTED EMAIL ADDRESS]\nPassword: Quartz8433!";
    assert.deepEqual(
      detect(text).flatMap((result) => result.matches),
      ["Quartz8433!"],
    );
  });
}
