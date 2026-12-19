"use strict";

// A camelCase setting name that means a secret, with plain words under it, is a translation file's line, not a secret:
// "newPassword": "Nueva contraseña". 1.6.5 left these alone; 76f86c30a warned on 83 of the 112 pairs below.
// The rule is the camelCase reader's only. The snake_case reader is unchanged. Every value here is made up or is UI text.

const test = require("node:test");
const assert = require("node:assert/strict");

const { detect } = require("../load-engine.js")("rules", "detect");

function found(text) {
  detect.forget();
  return detect(text).flatMap((result) => result.matches);
}

// ---------- Translation pairs ----------

// 16 pairs per language: [key, UI text]. Some are two words, some one capitalised word, some already quiet on 76f86c30a.
const PAIRS = {
  Spanish: [
    ["newPassword", "Nueva contraseña"],
    ["confirmPassword", "Confirmar contraseña"],
    ["forgotPassword", "¿Olvidaste tu contraseña?"],
    ["resetPassword", "Restablecer contraseña"],
    ["currentPassword", "Contraseña actual"],
    ["repeatPassword", "Repite la contraseña"],
    ["changePassword", "Cambiar contraseña"],
    ["showPassword", "Mostrar contraseña"],
    ["hidePassword", "Ocultar"],
    ["generatePassword", "Generar"],
    ["enterPassword", "Introduce la contraseña"],
    ["secretKey", "Clave secreta"],
    ["accessToken", "Token de acceso"],
    ["passwordHint", "Pista de contraseña"],
    ["apiKeyLabel", "Clave de API"],
    ["secretKeyHelp", "Guarda tu clave secreta"],
  ],
  German: [
    ["newPassword", "Neues Passwort"],
    ["confirmPassword", "Passwort bestätigen"],
    ["forgotPassword", "Passwort vergessen?"],
    ["resetPassword", "Passwort zurücksetzen"],
    ["currentPassword", "Aktuelles Passwort"],
    ["repeatPassword", "Passwort wiederholen"],
    ["changePassword", "Passwort ändern"],
    ["showPassword", "Anzeigen"],
    ["hidePassword", "Verbergen"],
    ["copyPassword", "Kopieren"],
    ["secretKey", "Geheimer Schlüssel"],
    ["accessToken", "Zugriffstoken"],
    ["apiSecret", "API-Schlüssel"],
    ["passwordHint", "Passwort-Hinweis"],
    ["apiKeyLabel", "API-Schlüssel"],
    ["secretKeyHelp", "Bewahre deinen geheimen Schlüssel sicher auf"],
  ],
  Portuguese: [
    ["newPassword", "Nova senha"],
    ["confirmPassword", "Confirmar senha"],
    ["forgotPassword", "Esqueceu a senha?"],
    ["resetPassword", "Redefinir senha"],
    ["currentPassword", "Senha atual"],
    ["repeatPassword", "Repita a senha"],
    ["changePassword", "Alterar senha"],
    ["showPassword", "Exibir"],
    ["hidePassword", "Ocultar"],
    ["generatePassword", "Gerar"],
    ["wrongPassword", "Senha incorreta"],
    ["secretKey", "Chave secreta"],
    ["accessToken", "Token de acesso"],
    ["passwordHint", "Dica de senha"],
    ["apiKeyLabel", "Chave de API"],
    ["secretKeyHelp", "Guarde sua chave secreta"],
  ],
  Dutch: [
    ["newPassword", "Nieuw wachtwoord"],
    ["confirmPassword", "Bevestig wachtwoord"],
    ["forgotPassword", "Wachtwoord vergeten?"],
    ["resetPassword", "Wachtwoord opnieuw instellen"],
    ["currentPassword", "Huidig wachtwoord"],
    ["repeatPassword", "Herhaal wachtwoord"],
    ["changePassword", "Wachtwoord wijzigen"],
    ["showPassword", "Tonen"],
    ["hidePassword", "Verbergen"],
    ["generatePassword", "Genereren"],
    ["wrongPassword", "Onjuist wachtwoord"],
    ["secretKey", "Geheime sleutel"],
    ["accessToken", "Toegangstoken"],
    ["passwordHint", "Wachtwoordhint"],
    ["apiKeyLabel", "API-sleutel"],
    ["secretKeyHelp", "Bewaar je geheime sleutel veilig"],
  ],
  French: [
    ["newPassword", "Nouveau mot de passe"],
    ["confirmPassword", "Confirmer"],
    ["forgotPassword", "Mot de passe oublié ?"],
    ["resetPassword", "Réinitialiser"],
    ["changePassword", "Modifier"],
    ["showPassword", "Afficher"],
    ["hidePassword", "Masquer"],
    ["generatePassword", "Générer"],
    ["copyPassword", "Copier"],
    ["savePassword", "Enregistrer"],
    ["secretKey", "Clé secrète"],
    ["accessToken", "Jeton d'accès"],
    ["refreshToken", "Jeton d'actualisation"],
    ["passwordHint", "Indice de mot de passe"],
    ["apiKeyLabel", "Clé d'API"],
    ["secretKeyHelp", "Gardez votre clé secrète en lieu sûr"],
  ],
  Italian: [
    ["newPassword", "Nuova password"],
    ["confirmPassword", "Conferma"],
    ["forgotPassword", "Dimenticata?"],
    ["resetPassword", "Reimposta"],
    ["changePassword", "Cambia"],
    ["showPassword", "Mostra"],
    ["hidePassword", "Nascondi"],
    ["generatePassword", "Genera"],
    ["copyPassword", "Copia"],
    ["savePassword", "Salva"],
    ["secretKey", "Chiave segreta"],
    ["clientSecret", "Segreto client"],
    ["apiSecret", "Segreto API"],
    ["passwordHint", "Suggerimento password"],
    ["apiKeyLabel", "Chiave API"],
    ["secretKeyHelp", "Conserva la tua chiave segreta"],
  ],
  English: [
    ["newPassword", "New password"],
    ["confirmPassword", "Confirm"],
    ["forgotPassword", "Forgot?"],
    ["resetPassword", "Reset"],
    ["changePassword", "Change"],
    ["showPassword", "Show"],
    ["hidePassword", "Hide"],
    ["generatePassword", "Generate"],
    ["copyPassword", "Copy"],
    ["savePassword", "Save"],
    ["updatePassword", "Update"],
    ["enterPassword", "Enter"],
    ["accessToken", "Token"],
    ["passwordHint", "Password hint"],
    ["apiKeyLabel", "API key"],
    ["secretKeyHelp", "Keep your secret key safe"],
  ],
};

// The keys 1.6.5 itself warned on, per language (the same texts, run on the published 1.6.5). A warning on any other
// pair is new.
const WARNED_ON_1_6_5 = {
  German: ["secretKey"],
  Dutch: ["resetPassword"],
  French: ["refreshToken"],
};

for (const [language, rows] of Object.entries(PAIRS)) {
  test("translations in " + language + " under camelCase names warn no more than 1.6.5", () => {
    const allowed = WARNED_ON_1_6_5[language] || [];
    const warned = rows.filter(([key, text]) => found(`{ "${key}": "${text}" }`).length > 0).map(([key]) => key);
    const extra = warned.filter((key) => !allowed.includes(key));
    assert.deepEqual(extra, [], language + " pairs that warn");
    assert.ok(warned.length <= allowed.length, language + ": at or below 1.6.5's " + allowed.length);
  });
}

test("the same words under a snake_case name are still read as before", () => {
  assert.deepEqual(found('new_password: "Nueva contraseña"'), ["Nueva contraseña"]);
  assert.deepEqual(found('secret_key = "Clave secreta"'), ["Clave secreta"]);
});

// ---------- Names and people ----------

test("a name or a note under a storage password is left alone", () => {
  for (const value of ["John Smith", "Team Alpha", "ask Sam"]) {
    assert.deepEqual(found(`storagePassword = "${value}"`), [], value);
  }
});

// ---------- Still found ----------

const ROUTING = "9f2c4e7a1b8d3056ae94c7d12f3b8a60";

const MUST_FIND = [
  ['dbPassword: "Maple268"', "Maple268"],
  ['dbPassword: "Summer2024!"', "Summer2024!"],
  ['vaultPassword: "harbor.river.lantern.Canyon"', "harbor.river.lantern.Canyon"],
  ['dbPassword: "velvet canyon harbor"', "velvet canyon harbor"],
  ['adminPassword: "correct horse battery staple"', "correct horse battery staple"],
  ['authToken: "purple monkey dishwasher"', "purple monkey dishwasher"],
  ["routing_key: " + ROUTING, ROUTING],
  ["routingKey: " + ROUTING, ROUTING],
  ["PAGERDUTY_ROUTING_KEY=" + ROUTING, ROUTING],
  ["pagerdutyRoutingKey: " + ROUTING, ROUTING],
  [
    'curl -X POST https://events.pagerduty.com/v2/enqueue -d \'{"routing_key":"' +
      ROUTING +
      '","event_action":"trigger"}\'',
    ROUTING,
  ],
];

test("passwords, passphrases of three words and routing keys are still found", () => {
  for (const [text, value] of MUST_FIND) {
    assert.ok(found(text).includes(value), "found: " + text);
  }
});

// ---------- Hyphenated words and random letters ----------

// Hyphens and apostrophes join the parts of one word (palavra-passe, Wi-Fi, E-Mail-Passwort), so a two-word line
// with one is still two words. 1.6.5 left these alone; f08f626df warned on most of them.
test("hyphenated words in a translation stay quiet", () => {
  for (const [key, text] of [
    ["newPassword", "Nova palavra-passe"],
    ["resetPassword", "Passwort-Reset anfordern"],
    ["changePassword", "E-Mail-Passwort ändern"],
    ["wifiPassword", "Wi-Fi Passwort"],
    ["newPassword", "Nouveau mot-de-passe"],
  ]) {
    assert.deepEqual(found(`{ "${key}": "${text}" }`), [], text);
  }
});

test("Korean and a word with an article stay quiet", () => {
  assert.deepEqual(found('{ "newPassword": "새 비밀번호" }'), []);
  assert.deepEqual(found('{ "oldPassword": "A senha antiga" }'), []);
});

// A value with a space under a camelCase name is left to the first reading, which answers as 1.6.5 did. So 1.6.5 is
// quiet on these too: they are a known miss, not a find lost.
test("spaced words under a camelCase password name are as quiet as on 1.6.5", () => {
  assert.deepEqual(found('dbPassword: "QpWoEiRuTy ZmXnCbVa"'), []);
  assert.deepEqual(found('dbPassword = "amber falcon river"'), []);
});

// ---------- Lines an app shows ----------

// A translation file also holds lines with a number, a placeholder or a mark: "3 attempts left", "Code {0} sent",
// "Password:". 1.6.5 left every one alone. 3c087d6b9 warned on them because only plain words were quiet.
const APP_LINES = [
  ["wrongPassword", "3 attempts left"],
  ["requiredPassword", "Password*"],
  ["newPassword", "Password:"],
  ["errorPassword", "Error 403"],
  ["lengthPassword", "8-64"],
  ["hintPassword", "Hint: 8+ chars"],
  ["hintPassword", "8+ characters, 1 number"],
  ["rulePassword", "Use 8-64 characters."],
  ["tooShortPassword", "Mindestens 8 Zeichen"],
  ["strengthPassword", "Strength: 3/5"],
  ["savePassword", "Save & continue"],
  ["examplePassword", "e.g. correct-horse-battery"],
  ["resetToken", "Code {0} sent"],
  ["welcomeToken", "Welcome, %s!"],
  ["refreshToken", "Refreshing\u2026"],
  ["refreshToken", "Refreshing..."],
  ["expiredToken", "Expires in {{minutes}} min"],
  ["resetToken", "Link sent to ${email}"],
];

test("lines an app shows stay quiet under a camelCase name, as on 1.6.5", () => {
  for (const [key, text] of APP_LINES) {
    assert.deepEqual(found(`{ "${key}": "${text}" }`), [], `${key}: ${text}`);
  }
});

test("the same lines under a snake_case name are read as before", () => {
  assert.deepEqual(found('wrong_password: "3 attempts left"'), ["3 attempts left"]);
});

// Any language: a line with a space or a letter outside English is left to the first reading, so it warns only where
// 1.6.5 did. A translation file holds these in every script, so no word list could name them all.
const OTHER_LANGUAGE_LINES = [
  ["wrongPassword", "パスワード*"],
  ["newPassword", "パスワード:"],
  ["newPassword", "API キー:"],
  ["confirmPassword", "コード {0} を送信しました"],
  ["hintPassword", "トークンの期限切れ (401)"],
  ["newPassword", "비밀번호 *"],
  ["newPassword", "Mật khẩu *"],
  ["newPassword", "รหัสผ่าน*"],
  ["newPassword", "كلمة المرور *"],
  ["newPassword", "पासवर्ड *"],
  ["newPassword", "Keys: {used}/{max}"],
  ["refreshToken", "v1.2 key format"],
  ["newPassword", "v2.0.1 tokens"],
  ["newPassword", "Error: E1042"],
];

test("lines an app shows in other languages and forms stay quiet under a camelCase name", () => {
  for (const [key, text] of OTHER_LANGUAGE_LINES) {
    assert.deepEqual(found(`{ "${key}": "${text}" }`), [], `${key}: ${text}`);
  }
});

// A label written with \uXXXX escapes (a built locale file) is the same label in its own letters, so it stays quiet
// too. Only a letter outside plain English counts: \u0041 is an A, and a password with one is still read.
const ESCAPED_LINES = [
  [String.raw`showPassword: "\u663E\u793A\u5BC6\u7801"`, "JS"],
  [String.raw`oie.password.hidePassword = Passwort\u00A0verbergen`, ".properties"],
  [String.raw`{ "newPassword": "\u041F\u0430\u0440\u043E\u043B\u044C" }`, "JSON, Russian"],
  [
    String.raw`{ "confirmPassword": "\u0395\u03C0\u03B9\u03B2\u03B5\u03B2\u03B1\u03AF\u03C9\u03C3\u03B7" }`,
    "JSON, Greek",
  ],
  [String.raw`newPassword: 'Contrase\u00F1a'`, "JS, Spanish"],
];

test("a label written with \\u escapes stays quiet under a camelCase name", () => {
  for (const [line, shape] of ESCAPED_LINES) {
    assert.deepEqual(found(line), [], shape + ": " + line);
  }
});

test("the same escaped label under a snake_case name is read as before", () => {
  assert.ok(found(String.raw`show_password: "\u663E\u793A\u5BC6\u7801"`).length > 0);
});

test("a camelCase secret with a \\u escape of a plain letter is still found", () => {
  assert.ok(found(String.raw`dbPassword: "Maple\u0041268x"`).length > 0);
});

// One English word or a short code with a label's mark or a number's shape is a label, not a password.
test("a one-word label and a short code stay quiet under a camelCase name", () => {
  for (const text of ["Password(s)", "API-Key*", "ERR_401", "v1.2", "10:30", "8-64", "Refreshing...", "Password:"]) {
    assert.deepEqual(found(`{ "newPassword": "${text}" }`), [], text);
  }
});

test("a camelCase secret that has a digit or a mark is still found", () => {
  for (const value of ["Maple268x", "Tr0ub4dor&3", "Zx9-kLm2-Qw7p", "P@ss\\word\\2024"]) {
    assert.ok(found(`dbPassword: "${value}"`).length > 0, value);
  }
});

// 1.6.5 found these under a token's name. 3c087d6b9 read them as words and let them go.
test("two groups of letters under a token's name are found, as on 1.6.5", () => {
  assert.deepEqual(found('authToken: "ABCD-Zxqvbnmlkjhg"'), ["ABCD-Zxqvbnmlkjhg"]);
  assert.deepEqual(found('authToken: "kdlw-mzqp xvnt-rjhs"'), ["kdlw-mzqp xvnt-rjhs"]);
});

test("a class name under a camelCase name stays quiet", () => {
  const className = "org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder";
  assert.deepEqual(found(`jwtSecret: "${className}"`), []);
});

// ---------- The first reading ----------

// The first reading of a camelCase setting (camelValueNamesSomething) answered "no" on every line of plain words on
// 1.6.5, and it still does. Only the second reading quiets words (camelValueIsPlainWords), so a rule about words
// can't hide what 1.6.5 found. These answers are 1.6.5's own, read from its published bundle.
test("the first reading gives the answers 1.6.5 gave on words", () => {
  const { camelValueNamesSomething } = globalThis.ClotrInternal;
  for (const [value, answer] of [
    ["Nueva contrase\u00f1a", false],
    ["Neues Passwort", false],
    ["Passwort vergessen?", false],
    ["Nova palavra-passe", false],
    ["API-Schl\u00fcssel", false],
    ["velvet canyon harbor", false],
    ["correct horse battery staple", false],
    ["Save & continue", false],
    ["Code {0} sent", false],
  ]) {
    assert.equal(camelValueNamesSomething(value), answer, value);
  }
});
