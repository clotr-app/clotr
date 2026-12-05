// A camelCase secret setting whose value names or points at the secret (a variable's name, a file path, a
// time, the base64 of a name) stays quiet, while a real secret under the same name is found. Values and
// names in this file are made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("./load-engine.js")("rules", "detect");

const { detect } = globalThis.Clotr;

function kinds(text) {
  return [...new Set(detect(text).map((finding) => finding.id))].sort();
}

function b64(text) {
  return Buffer.from(text, "utf8").toString("base64");
}

function flaggedTexts(texts) {
  return texts.filter((text) => kinds(text).length > 0);
}

// ---------- Names and pointers under apiKey ----------

const POINTERS = [
  "user_id",
  "env:TOKEN",
  "pg-creds",
  "/run/secrets/db_password",
  "~/.ssh/id_ed25519",
  "/home/deploy/.ssh/id_rsa",
  "./certs/server.pem",
  "ssm:/prod/orders/db_password",
  "2026-11-17T10:22:31Z",
  "config.auth.apiKey",
  "process.settings.openaiApiKeyV2x",
];

test("a name or a pointer under apiKey is quiet, alone and with a line after it", () => {
  const texts = POINTERS.flatMap((value) => [
    `apiKey: ${value}`,
    `apiKey: ${value}\nport: 5432`,
    `apiKey: ${value}\ntimeout: 30\n`,
    `Set \`apiKey: ${value}\` in config.yml before you deploy.`,
    `In the staging file we use apiKey: ${value}`,
  ]);
  assert.deepEqual(flaggedTexts(texts), []);
});

test("a path under a camelCase token, secret or password setting is quiet", () => {
  const names = ["authToken", "accessToken", "jwtSecret", "clientSecret", "dbPassword", "mongoAuthToken"];
  const paths = ["/run/secrets/db_password", "~/.ssh/id_ed25519", "/home/deploy/.ssh/id_rsa", "./certs/server.pem"];
  const texts = names.flatMap((name) =>
    paths.flatMap((path) => [
      `${name}: ${path}`,
      `${name}=${path}`,
      `${name}: "${path}"`,
      `{"${name}": "${path}", "port": 5432}`,
      `database:\n  name: orders\n  ${name}: ${path}\n`,
      `[10:42] jo: try this\n[10:42] jo: ${name}: ${path}`,
      `2026-11-17 10:22:31 INFO config loaded ${name}: ${path}`,
      `app.name=orders\n${name}=${path}\napp.port=8080`,
      `Unsere Konfiguration:\n${name}: ${path}\nDas ist nur der Name, nicht das Passwort.`,
    ]),
  );
  assert.deepEqual(flaggedTexts(texts), []);
});

test("a timestamp under a camelCase secret setting is quiet", () => {
  const names = ["authToken", "jwtSecret", "apiSecret", "clientSecret", "accessToken"];
  const texts = names.flatMap((name) => [
    `${name}: 2026-11-17T10:22:31Z`,
    `${name}: "2026-11-17T10:22:31Z"`,
    `{"${name}": "2026-11-17T10:22:31Z", "port": 5432}`,
  ]);
  assert.deepEqual(flaggedTexts(texts), []);
});

test("a path joined to the next line's setting is quiet and leaves the next key found", () => {
  const awsKey = "AKIA" + "QX7RT2MZ4NBV6WPL";
  assert.deepEqual(kinds(`apiKey: ./certs/server.pem\nawsKey: ${awsKey}\n`), ["aws_access_key"]);
  assert.deepEqual(kinds(`apiKey: /run/secrets/db_password\nawsKey: ${awsKey}\n`), ["aws_access_key"]);
  assert.deepEqual(kinds(`apiKey: ~/.ssh/id_ed25519\nawsKey: ${awsKey}\n`), ["aws_access_key"]);
});

// ---------- The base64 of a name ----------

const NAMES_IN_BASE64 = [
  "/run/secrets/" + "db_password",
  "arn:aws:secretsmanager:us-east-1:123456789012:secret:" + "prod/db",
  "vault/db/" + "password-3",
].map(b64);
const BASE64_NAMES = ["apiKey", "dbPassword", "jwtSecret", "authToken", "clientSecret", "accessToken"];

test("the base64 of a path or an ARN under a camelCase secret setting is quiet", () => {
  const texts = BASE64_NAMES.flatMap((name) =>
    NAMES_IN_BASE64.flatMap((value) => [
      `${name}: ${value}`,
      `${name}: ${value}\nport: 5432`,
      `${name}: '${value}'`,
      `{"${name}": "${value}", "port": 5432}`,
      `<config>\n  <${name}>${value}</${name}>\n</config>`,
      `Set \`${name}: ${value}\` in config.yml before you deploy.`,
      `Voici notre configuration :\n${name}: ${value}\nC'est seulement le nom, pas le mot de passe.`,
    ]),
  );
  assert.deepEqual(flaggedTexts(texts), []);
});

// apiKey set with "=" is read by its key label as code is, so this list leaves it out.
test("the base64 of a path on a properties line is quiet", () => {
  const names = BASE64_NAMES.filter((name) => name !== "apiKey");
  const texts = names.flatMap((name) =>
    NAMES_IN_BASE64.map((value) => `app.name=orders\n${name}=${value}\napp.port=8080`),
  );
  assert.deepEqual(flaggedTexts(texts), []);
});

// A weak password (user_hockey_5604) or a signing phrase (my-jwt-signing-secret) has the shape of joined
// words too, so on a config's own line it's read. apiKey's label is read the same way wherever it sits, so
// it isn't in this list.
test("the base64 of joined words under a camelCase secret setting is quiet inside a line", () => {
  const adminUser = b64("admin-user-" + "2024");
  const names = BASE64_NAMES.filter((name) => name !== "apiKey");
  const values = [adminUser, b64("svc-orders-" + "token")];
  const texts = names.flatMap((name) =>
    values.flatMap((value) => [
      `<config>\n  <${name}>${value}</${name}>\n</config>`,
      `Set \`${name}: ${value}\` in config.yml before you deploy.`,
    ]),
  );
  assert.deepEqual(flaggedTexts(texts), []);
  assert.deepEqual(kinds(`dbPassword: ${adminUser}`), ["password"]);
});

test("the base64 of a password under a camelCase password setting is found", () => {
  const passwords = [
    "Qr23xUSb!cef*kS4",
    "Welcome#" + "2026!x",
    "Zx8vQ/" + "Lm2wP7",
    "r00t/" + "Pa55w0rd",
    "deploy/" + "Fz8qLm2w9",
  ].map(b64);
  const missed = passwords.filter((value) => !kinds(`dbPassword: ${value}`).includes("password"));
  assert.deepEqual(missed, []);
});

// ---------- Ids inside a line ----------

test("a commit hash or a UUID under a camelCase setting in a tag or a sentence is quiet", () => {
  const hash = "4a52bd7879280e3197a0665bf7232bdd07e53022";
  const uuid = "3263b0d9-2eaa-465f-a65a-544383f13d17";
  const texts = [hash, uuid].flatMap((value) => [
    `<config>\n  <smtpApiKey>${value}</smtpApiKey>\n</config>`,
    `Set \`authToken: ${value}\` in config.yml before you deploy.`,
  ]);
  assert.deepEqual(flaggedTexts(texts), []);
});

// ---------- A Bitnami secretKeys block ----------

test("the key names in a Bitnami secretKeys block are quiet", () => {
  const texts = [
    "secretKeys:\n  userPasswordKey: password\n  replicationPasswordKey: replication-password",
    "auth:\n  existingSecret: pg-creds\n  secretKeys:\n    adminPasswordKey: postgres-password\n" +
      "    userPasswordKey: password\n    replicationPasswordKey: replication-password\n",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// ---------- Real secrets under the same names ----------

test("a real secret under a camelCase setting is found", () => {
  const cases = [
    ["<dbPassword>" + "4a52bd7879280e3197a0665bf7232bdd07e53022" + "</dbPassword>", "password"],
    ["jwtSecret: " + b64("my-jwt-signing-" + "secret"), "service_token"],
    ["clientSecret: " + b64("prod/orders/" + "s3cret"), "password"],
    ["apiKey: " + b64("admin/" + "Hunter2x"), "service_token"],
    ["apiKey: " + "OrdersSecret2024", "password"],
    ["apiKey: " + "PurpleMonkey42", "password"],
    ["apiKey: " + "purple_monkey", "password"],
    ["apiKey: " + "root:Toor", "password"],
    ["apiKey: " + "yvbUklgC.vmmPuNCO.u91Z9x5a", "service_token"],
    ["apiKey: " + "/GDmcaRwPMHqI/G1ZhmTRY/W", "service_token"],
    ["dbPassword: " + "/ooSchxA8Oz/u/QojKv5", "password"],
    ["adminPassword: " + "~/Tiger42", "password"],
    ["jwtSecret: " + b64("/etc/app/" + "Pa55word"), "service_token"],
    ["apiKey: " + "hunter_kqzm", "password"],
    ["apiKey: " + "pass:Hunter", "password"],
    ["apiKey: " + "ZzVmq#ueYo74", "password"],
    ["dbPassword: " + "sj5n8&BKrA54", "password"],
    ["dbPassword: " + "welcome#pass1", "password"],
    ["dbPassword: " + "Winter#2025", "password"],
    ["dbPassword: " + "Summer2024!", "password"],
    ['dbPassword: "' + "*maple-47" + '"', "password"],
    ["dbPassword: " + "Welcome1", "password"],
    ["apiKey: " + "3263b0d9-2eaa-465f-a65a-544383f13d17", "service_token"],
    ["apiKey: " + "4a52bd7879280e3197a0665bf7232bdd07e53022", "service_token"],
    ["Set `dbPassword: " + "Qr23xUSb!cef*kS4" + "` in the config", "password"],
    ["dbPassword=" + "Qr23xUSb!cef*kS4" + "\napp.port=8080", "password"],
  ];
  const missed = cases.filter(([text, kind]) => !kinds(text).includes(kind)).map(([text]) => text);
  assert.deepEqual(missed, []);
});

// ---------- Weak passwords that look like a home path ----------

test("a word and digits after ~/ under a camelCase password or secret setting is found as a password", () => {
  const values = ["~/qwerty" + "123", "~/tiger" + "66", "~/tiger_" + "66", "~/maple-" + "2024", "~/sunshine" + "7"];
  const settings = ["dbPassword: ", "clientSecret: ", "userPassword: "];
  const texts = [];
  for (const setting of settings) {
    for (const value of values) {
      texts.push(setting + value, setting + '"' + value + '"', `{"${setting.slice(0, -2)}": "${value}"}`);
    }
  }
  const missed = texts.filter((text) => !kinds(text).includes("password"));
  assert.deepEqual(missed, []);
});

test("a home path with a dot, a file name or two parts under a password setting is quiet", () => {
  const texts = [
    "dbPassword: ~/.ssh/id_ed25519",
    "dbPassword: ~/certs/server.pem",
    "clientSecret: ~/secrets/db_password",
    "dbPassword: ~/db_password",
    "dbPassword: ~/secrets",
    "dbPassword: ~/pass.txt",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// ---------- Keys shaped like names under a key setting ----------

test("a words-and-number key, a UUID or a dotted token under a camelCase key setting is found", () => {
  const texts = [
    'secretKey: "winter-silver-' + '79"',
    "secretKey: thunder-tiger-" + "86",
    '{"authToken": "copper-winter-' + '19"}',
    '{\n  "host": "localhost",\n  "authToken": "meadow_rocket_' + '26",\n  "port": 8080\n}',
    'masterKey: "d9b61bb8-514a-9230-' + 'd965-fa2cb61e40e3"',
    "authToken: 19f3e868-671c-530a-" + "9e26-e74661347de8",
    '{"privateKey": "wCLlE3Cf.8VpggjRc.' + 'CbykoJTW"}',
    "secretKey: aB3dE5fG.HiJkLmNo." + "pQ7rS9tU",
  ];
  const missed = texts.filter((text) => !kinds(text).includes("service_token"));
  assert.deepEqual(missed, []);
});

test("a resource's name or a UUID in inline code under a camelCase key setting is quiet", () => {
  const texts = [
    "authToken: orders-db-2024",
    "secretKey: pg-creds-v2",
    "clientSecret: orders-api-key",
    "accessToken: my-app-token",
    "Set `masterKey: d9b61bb8-514a-9230-d965-fa2cb61e40e3` in the tag",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// ---------- Links and Windows paths ----------

test("a link or a Windows path under a camelCase secret setting is quiet", () => {
  const texts = [
    "secretKey=http://localhost:8200/v1/secret/data/app",
    "app.secretKey=http://localhost:8200/v1/secret/data/app\napp.port=8080",
    "Can you check why accessToken: http://localhost:8200/v1/secret/data/app gets rejected?",
    '{\n  "host": "localhost",\n  "AuthToken": "http://localhost:8200/v1/secret/data/app",\n  "port": 8080\n}',
    "I put `clientSecret: C:\\secrets\\api_key.txt` in the config, is that right?",
    "clientSecret: C:\\secrets\\api_key.txt",
    "secretKey: https://vault.example.com/v1/secret/data/app",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

test("a link that carries a password under a camelCase secret setting is found", () => {
  const texts = [
    "dbPassword: https://user:" + "Hunter2x99" + "@db.example.com/app",
    "secretKey=https://admin:" + "Tr0ub4dor77" + "@host.example.com/x",
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

test("a link with a token in its query under a camelCase secret setting is found as a token", () => {
  const text = "secretKey: http://localhost:8200/v1/x?token=" + "Qk3pZ9wLm2Xr7Tb8";
  assert.ok(kinds(text).includes("service_token"));
});

test("a capitalised name with a version under a camelCase key setting is quiet", () => {
  assert.deepEqual(flaggedTexts(["secretKey: Users_v2_Index", "authToken: Orders_v3_Table"]), []);
});

test("a dotted PascalCase setting name under a camelCase secret setting is quiet", () => {
  const texts = [
    '{"apiToken": "Contoso.Auth.Token"}',
    '{"jwtSecret": "AppConfig.JwtOptions"}',
    '{"secretKey": "MyApp.Signing.Key"}',
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

test("a link with a random key in its path under a camelCase password setting is found", () => {
  const texts = [
    "dbPassword: https://example.com/k/" + "aZ9kQ2xLmP7rT4vW8yN3bC5d",
    '{"dbPassword": "https://example.com/k/' + 'aZ9kQ2xLmP7rT4vW8yN3bC5d"}',
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

test("a webhook link under apiKey is found whole", () => {
  const link = "https://hooks.zapier.com/hooks/catch/" + "7290418/3kq9xz/";
  const matches = detect(`"apiKey": "${link}"`).flatMap((finding) => finding.matches);
  assert.ok(matches.includes(link));
});

test("a random key after a drive letter under a camelCase secret setting is found", () => {
  const texts = [
    "authToken: D:\\" + "xqU5ku8yHC92_K2ub6oZ",
    'apiKey: "D:\\' + 'ab9XCyP7.MJ8Ds9S"',
    "Set `apiKey: Z:\\" + "Qa7JYiCd-Nd7` in config.yml before you deploy.",
    '{"jwtSecret": "Z:\\' + "Q7TFYvN7sWKJ\\" + 'UX9Xs0gO"}',
    "authToken: q:\\" + "BCOlDjbour6LU0J\\" + "2ElK2bWH",
    "authToken: C:\\" + "Tz8_Lp3-Qw9.Rm2",
    "apiKey: C:\\" + "Hq7_Lw2_Px9_Kz4",
    "webhookSecret: C:\\" + "Mx3.Qz7-Lp9_Wr4",
    "apiKey: C:\\" + "Mn7-Rq2",
    "apiKey: D:\\" + "Xy9\\Pq4\\Lm2",
    "apiKey: C:\\" + "QWErty12",
    "apiKey: D:\\" + "hunter2",
    "apiKey: C:\\" + "Welcome1",
    "secretKey: E:\\" + "wcjsmnda137388",
    "apiKey: D:\\" + "htg49 glg90 ioa09",
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

test("a Windows path of words and file names under a camelCase secret setting is quiet", () => {
  const texts = [
    "clientSecret: C:\\secrets\\api_key.txt",
    "authToken: D:\\keys\\reports\\token.json",
    "I set apiKey: D:\\keys\\reports\\token.json in the config and it still fails",
    "secretKey: C:\\Users\\deploy\\.aws\\credentials",
    "authToken: C:\\Users\\Default\\NTUSER.DAT",
    "clientSecret: D:\\OneDrive\\Documents\\Python311\\backup2024.txt",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// ---------- A UUID one level under a setting ----------

test("a UUID one level under a camelCase key or token setting is found", () => {
  const texts = [
    "apiKey:\n  value: 3b3db573-0d12-" + "7a2d-76e1-f5c997f7834c",
    "herokuApiKey:\n  value: 982a7c98-5614-" + "17d1-3e79-fcd4d977f0a7",
    "authToken:\n  value: 5174e51e-b49d-" + "8fce-1971-38c2e04d20de",
    "secretKey:\n  value: b3008dc6-6626-" + "9989-ed88-33a93c81253b",
    "apiKey:\n  value: 7C3F9A2E-4B1D-" + "4E8A-9F6C-2D5B8E1A7C40",
    'authToken:\n  value: "7C3F9A2E-4B1D-' + '4E8A-9F6C-2D5B8E1A7C40"',
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

// Helm and Kubernetes configs keep a webhook's or an API's secret one level down (apiSecret: then value:).
test("a UUID one level under a camelCase secret setting is found", () => {
  const texts = [
    "apiSecret:\n  value: a02e139e-6e38-" + "4d7a-a0fa-75d09e325fa2\n",
    "webhookSecret:\n  value: 33A11F90-F5ED-" + "4A9A-DFBB-6102EEB7E961",
    "apiSecret:\n  value: 669B6802-359A-" + "E21F-A2E9-05CB82D98204",
    "webhookSecret:\n  value: a20a39f9-34a0-" + "9284-1772-6b9cc5921eb5",
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

// clientSecret reads as a password's name, where a UUID is an id.
test("a UUID one level under clientSecret, a password setting or an id setting is quiet", () => {
  const texts = [
    "clientSecret:\n  value: 7e6f8a58-55f8-" + "2c80-3f06-9e5de76e6d85",
    "dbPassword:\n  value: 7EB6ACCF-C329-" + "EA6D-5825-672A2236B016",
    "clientId:\n  value: 7EB6ACCF-C329-" + "EA6D-5825-672A2236B016",
    "kmsKeyId:\n  value: a02e139e-6e38-" + "4d7a-a0fa-75d09e325fa2",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// ---------- A capital UUID and a letters-only key under a camelCase setting ----------

// A UUID whose last character is a capital letter is read whole, not cut where a next line could start.
test("a capital UUID ending in a letter under a camelCase key or token setting is found", () => {
  const texts = [
    "refreshToken: 687FEBFF-25A2-" + "729D-50F3-D06052C629CE",
    "authToken: FEF8AFA7-02C0-" + "CE12-1D52-0D020D4EFADD",
    "licenseKey: 732E6331-E939-" + "9B67-55A9-652B647BD45B",
    '{"subscriptionKey": "930E5FF5-6583-' + '7A0B-C074-8A4EBA5882FA"}',
    "authToken:\n  value: 75954BBF-373E-" + "BE13-608A-80CA3026060D",
    "refreshToken:\n  value: 95DAB6FD-2FAF-" + "9EFD-1214-49B370829F4E",
    "apiKey:\n  value: DEADBEEF-CAFE-" + "4ACE-BEEF-71F3956C89AB",
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

test("a capital UUID ending in a letter under a camelCase secret or id setting is quiet", () => {
  const texts = [
    "clientSecret:\n  value: 7E6F8A58-55F8-" + "2C80-3F06-9E5DE76E6D8F",
    "Set `masterKey: D9B61BB8-514A-" + "9230-C965-FA2CB61E40EB` in the tag",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// ---------- A UUID with a short number on the end ----------

// Some keys are a UUID with a version or an index after it (…29CE-01), read as a UUID is under a key's name.
test("a UUID with a short number on the end under a camelCase key or token setting is found", () => {
  const texts = [
    "secretKey:\n  value: 06DEC4F0-F38D-" + "6ABD-7446-6BD61B6AC2E0-44",
    "authToken:\n  value: B36A081E-C658-" + "DF5C-1CBB-4891E1946D81-20",
    "apiKey:\n  value: 63DB28FA-F8D7-" + "387B-13C5-F1275A572065-16",
    "sessionToken: 7EB6ACCF-C329-" + "EA6D-5825-672A2236B016-7",
    '{"apiKey": "63DB28FA-F8D7-' + '387B-13C5-F1275A572065-123"}',
    'licenseKey: "9B311985-E7D8-' + '9D2E-0D50-D9914521BE8C-66"',
    "apiSecret: 7EB6ACCF-C329-" + "EA6D-5825-672A2236B016-01",
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

test("a UUID with a short number on the end under a camelCase id or password setting is quiet", () => {
  const texts = [
    "clientId: 63DB28FA-F8D7-" + "387B-13C5-F1275A572065-16",
    "tenantId:\n  value: 63DB28FA-F8D7-" + "387B-13C5-F1275A572065-16",
    '{"kmsKeyId": "06DEC4F0-F38D-' + '6ABD-7446-6BD61B6AC2E0-44"}',
    "requestId: b36a081e-c658-" + "df5c-1cbb-4891e1946d81-20",
    "deploymentGuid: 7EB6ACCF-C329-" + "EA6D-5825-672A2236B016-01",
    "orderRef: 7EB6ACCF-C329-" + "EA6D-5825-672A2236B016-01",
    "dbPassword: 7EB6ACCF-C329-" + "EA6D-5825-672A2236B016-01",
    "dbPassword:\n  value: 7eb6accf-c329-" + "ea6d-5825-672a2236b016-01",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// Twelve or more small letters in one part after the drive is as long as a generated key of letters.
test("a key of small letters only after a drive letter under a camelCase secret setting is found", () => {
  const texts = [
    'authToken: "C:\\' + 'ohsbwdszvczwfkhzdndq"',
    "apiKey: D:\\" + "ozrnwxbzffzbja",
    "jwtSecret: x:\\" + "msthmrjhczriyc",
    '{"jwtSecret": "Z:\\' + 'rjxaagsziimtn"}',
    'apiKey: "x:\\' + 'deebwhumzgks"',
    '{"apiKey": "x:\\' + 'pnwuxqwpjvqt"}',
    "apiKey: C:\\" + "qwrtzpkx_mvbnlkjh",
    "authToken: D:\\" + "vbqxkw-trzmpd-hjkq",
  ];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});

test("a Windows folder of small letters under a camelCase secret setting is quiet", () => {
  const texts = [
    "apiKey: D:\\projects",
    "authToken: C:\\inetpub",
    "clientSecret: D:\\workspace",
    "apiKey: C:\\Users",
    "authToken: D:\\keys",
    "jwtSecret: E:\\vault",
    "apiKey: C:\\inetpub\\wwwroot\\web.config",
    "authToken: D:\\projects\\orders-api\\appsettings.json",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// A PascalCase name's own line is read only through its labels, so a letters-only drive value stays a folder there.
test("a letters-only value after a drive letter under a PascalCase secret setting is quiet", () => {
  const texts = [
    "AuthToken: C:\\documentation",
    'JwtSecret: "C:\\machinelearning"',
    '{"AuthToken": "C:\\visualstudiocode"}',
    "AccessToken=C:\\" + "sbjuoaqgkpvgzwirnf",
    "ClientSecret=C:\\" + "dspjgtyeizkomzw",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

// Inside a sentence, inline code or a chat line, a folder is often talked about, so only random letters are a key.
test("a long folder name after a drive letter in a sentence or a chat line is quiet", () => {
  const texts = [
    "Set authToken: C:\\documentation first",
    "My authToken: C:\\documentation folder has the docs",
    "Use `authToken: C:\\configuration`",
    "[09:14] amy: authToken: C:\\pythonscripts",
    "Set authToken: C:\\replacewithtoken first",
    "[09:14] amy: authToken: C:\\temporaryfiles",
  ];
  assert.deepEqual(flaggedTexts(texts), []);
});

test("a random key of small letters after a drive letter in a sentence is found", () => {
  const texts = ["Set authToken: C:\\" + "ohsbwdszvczwfkhzqrma now"];
  assert.deepEqual(
    texts.filter((text) => kinds(text).length === 0),
    [],
  );
});
