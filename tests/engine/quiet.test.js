// Developer text that isn't a secret or a personal detail stays quiet, next to the real thing in the same shape.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const { COUNTED, meter, assertCounted } = require("../work-child.js");
const work = meter(); // before the engine, so the meter counts its steps
const test = require("node:test");
const assert = require("node:assert/strict");

// ---------- Settings, code, logs and versions ----------
{
  require("../load-engine.js")("rules", "detect");

  function detect(text) {
    return Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
  }

  function expectQuiet(lines) {
    const loud = [];
    for (const line of lines) {
      const found = detect(line);
      if (Object.keys(found).length) loud.push(`${JSON.stringify(line)} → ${JSON.stringify(found)}`);
    }
    assert.deepEqual(loud, [], "these should stay quiet");
  }

  function expectKinds(cases) {
    const missed = [];
    for (const [line, kind] of cases) {
      const found = detect(line);
      if (!found[kind]) missed.push(`${JSON.stringify(line)} should be ${kind}, got ${JSON.stringify(found)}`);
    }
    assert.deepEqual(missed, [], "these should still fire");
  }

  // A random-looking body made of obviously-fake parts.
  const body = "Qm7vX2pL" + "9tR4wK8n";
  // A cloud storage key's shape: 40 base64 characters.
  const cloudKey = body + "Zq3Hb6Yc1Ld5" + "Nf0Jg8PsTw4E";

  test("a setting named after a password or token that holds a number, flag, type or name is quiet", () => {
    expectQuiet([
      "pin_memory=True",
      "DataLoader(train_ds, batch_size=64, shuffle=True, pin_memory=True)",
      "token_count = 1523",
      "token_limit: 4096",
      "token_budget = 8000",
      "token_expiry = 3600",
      "TOKEN_TTL=3600",
      "token_type: Bearer",
      "pass_rate: 0.9734",
      "pass_fail: Pass",
      "PASSWORD_RESET_TIMEOUT=259200",
      "password_hash_algorithm: Argon2id",
      "secret_type: Opaque",
      "api_key_header: X-Api-Key",
      "api_key_required: True",
      "access_token_lifetime: 3600s",
      "password_field: Password1",
      "eos_token_id: 50256",
      "token_type_ids = None",
      "secret_name: db-credentials",
      "password_policy: Strict",
      "SESSION_TOKEN_TIMEOUT=30m",
      "password: None",
      "password: null",
      "PASSWORD_HASHERS = DEFAULT_HASHERS",
      "password: !vault |",
      "db_password: !Ref DbPasswordParam",
      "secret: kubernetes.io/service-account-token",
    ]);
  });

  test("code that names or computes a secret rather than holding one is quiet", () => {
    expectQuiet([
      "pad_token = tokenizer.eos_token",
      "tokenizer.pad_token = tokenizer.eos_token",
      "secret = Secret.from_name('openai')",
      'export const API_KEY_HEADER = "x-api-key";',
      'self.api_key = api_key or os.getenv("SERVICE_API_KEY")',
      'private static final String TOKEN_PREFIX = "Bearer ";',
      "let session_token = generate_token(32);",
      "UPDATE users SET password = crypt($1, gen_salt('bf')) WHERE id = $2;",
      "token = generateToken(user)",
      'token = response.json()["access_token"]',
      "token: state.auth.token,",
      "password: hashedPassword,",
      "token = jwt.encode(payload, key)",
      "password = user.password",
      "access_token = tokens['access_token']",
      "password = sys.argv[1]",
      'rules:{pass:"Element has sufficient color contrast",fail:"Element does not"}',
      'password: "Enter your Password here"',
      "Truth pass: clotr.app",
    ]);
  });

  test("a real password after the same labels still fires", () => {
    expectKinds([
      ["password: Summer2024!", "password"],
      ["password: Fluffy12", "password"],
      ["pw: Mx7!kq", "password"],
      ["password=hunter2", "password"],
      ["password: 739204", "password"],
      ["pin: 4821", "password"],
      ["pin = 482193", "password"],
      ["DB_PASSWORD=Tr0ub4dor3x", "password"],
      ["password_prod=Hunter22x", "password"],
      ["password_db: Hunter22x", "password"],
      ["PASSWORD_ADMIN=Sw0rdfish!", "password"],
      ["PASSWORD_ROOT=Sw0rdfish!", "password"],
      ["password_user: Sw0rdfish!", "password"],
      ["root_password: Sw0rdfish!", "password"],
      ["confirm_password: Sw0rdfish!", "password"],
      ["admin_password = 'Sw0rdfish!'", "password"],
      ['token = "' + body + '"', "password"],
      ["password: True2024", "password"],
      ["password: Bearer9!", "password"],
      ["password: !Summer2024", "password"],
      ["password: sunflower.blue", "password"],
      ["password: Password123", "password"],
      ["password: Hello(123)", "password"],
      ['password = "correct horse battery staple"', "password"],
      ["user: alex pass: Fluffy12", "password"],
      ["DB_PASS=Fluffy12", "password"],
      ["my password is Summer2024!", "password"],
      ["secret_key = '" + body + "'", "service_token"],
      ["api_key: " + body + "Zq3", "service_token"],
    ]);
  });

  // A token after an auth scheme word, unquoted ("token: Bearer …"), is the secret; the scheme word alone isn't.
  test("a labelled token after Bearer or Basic is caught, and the token itself is what's covered", () => {
    const token = body + "Zq3";
    const basic = "YWRtaW46" + "S3AzdlQ5" + "eFEybQ==";
    const cases = [
      ["token: Bearer " + token, token],
      ["access_token: Bearer " + token, token],
      ["AUTH_TOKEN=Bearer " + token, token],
      ["api_key: Bearer " + token, token],
      ["secret: Bearer " + token, token],
      ["token: Basic " + basic, basic],
      ["Here is my config:\ntoken: Bearer " + token + "\n", token],
      ["token: bearer " + token + ", expires in an hour", token],
    ];
    const wrong = [];
    for (const [line, value] of cases) {
      const found = detect(line);
      const all = Object.values(found).flat();
      if (!all.includes(value) || all.some((m) => /^(?:bearer|basic)$/i.test(m))) {
        wrong.push(`${JSON.stringify(line)} → ${JSON.stringify(found)}`);
      }
    }
    assert.deepEqual(wrong, [], "the token after the scheme word should be the match");
    expectQuiet([
      "token_type: Bearer",
      "token_type: Bearer\nexpires_in: 3600",
      "token: Bearer <your-token>",
      "token: Bearer ${ACCESS_TOKEN}",
      "auth_token: Bearer YOUR_TOKEN_HERE",
      "secret: Basic Authentication",
      "token: Bearer tokens are sent in the header",
    ]);
  });

  // Human passwords can look like code: dotted words, camelCase with "secret" in it, brackets.
  test("a password that only looks like code still fires", () => {
    expectKinds([
      ["password: Correct.Horse.Battery", "password"],
      ["wifi password: Blue.Sky.Rain", "password"],
      ["PASSWORD=Summer.Autumn.Winter", "password"],
      ["password: Blue.Sky.Rain7", "password"],
      ["password: Correct.Horse.Battery.Staple9", "password"],
      ["password: superSecret", "password"],
      ["password: mySecret", "password"],
      ["wifi password: myPassword", "password"],
      ["password: TopSecret_Pass", "password"],
      ["password: purple_monkey_secret", "password"],
      ["API_KEY=my_secret_token", "password"],
      ["password: Fluffy(cat)9", "password"],
      // A word around a word is the shape of Field(alias), Some(pw) or Inject(Config), so it needs an INI file around
      // it, where a value is never code. A sentence can describe code, so it isn't enough.
      ["[home]\npassword: Fluffy(cat)", "password"],
      ["[home]\npassword: Kitty[Paw]", "password"],
      ["pin: 2024s", "password"],
    ]);
    // The same shapes in real code stay quiet.
    expectQuiet([
      "password: hashedPassword;",
      "const creds = { password: mySecret, user };",
      "login(user, password: mySecret)",
      "password = hashed_password",
      "password = hashedPassword",
      "token = accessToken",
      "password: passwordHash",
      "token = get_token()",
      "token = Token(user)",
      "password = crypt(pw)",
      "password = hash(pw, salt)",
      "secret = Secret.from_name('openai')",
      "token: ctx.request.token,",
      "password: this.form.password",
      "token_ttl: 30s",
      "SESSION_TOKEN_TIMEOUT=30m",
      'session_secret_env = "SESSION_SECRET"',
    ]);
    // A quoted value is a string, never code.
    expectKinds([
      ['"password": "superSecret"', "password"],
      ['password = "Correct.Horse.Battery"', "password"],
    ]);
  });

  // What a match covers, for checking the whole credential is in it.
  function matchesOf(line) {
    return Object.values(detect(line)).flat();
  }

  // After a scheme word, the whole run is the credential whatever marks are in it or after it: a missed character
  // must not turn the warning off.
  test("a token after Bearer is caught whatever marks are in it or after it", () => {
    const token = "Xk29fQa7" + "LmP0zR3tVb8Nw";
    const cases = [
      "token: Bearer " + token + "!",
      "Here's my token: Bearer " + token + "?",
      "token: Bearer " + token + ":",
      "token: Bearer " + token + ".",
      "token: Bearer " + token.slice(0, 8) + "%2B" + token.slice(8),
      "token: Bearer " + token.slice(0, 8) + "$" + token.slice(8),
      "token: Bearer " + token.slice(0, 8) + "!" + token.slice(8),
      "token: Bearer " + token + "&next=1",
      "token: Bearer " + token + "#frag",
      "token: Bearer " + token + "@host",
      "token: Bearer " + token + "|next",
    ];
    const missed = [];
    for (const line of cases) {
      const all = matchesOf(line);
      const head = token.slice(0, 8);
      if (!all.some((m) => m.startsWith(head) && m.length >= token.length)) {
        missed.push(`${JSON.stringify(line)} → ${JSON.stringify(detect(line))}`);
      }
    }
    assert.deepEqual(missed, [], "the run after Bearer should be caught");
  });

  test("a key or token label with Bearer before its value is a service token too", () => {
    const token = "Xk29fQa7" + "LmP0zR3tVb8Nw";
    const missed = [];
    for (const line of [
      "stripe key: Bearer " + token,
      "service_key: Bearer " + token,
      "github key: Bearer " + token,
      "stripe key: bearer " + token + ".",
    ]) {
      const found = detect(line);
      if (!(found.service_token || []).includes(token)) {
        missed.push(`${JSON.stringify(line)} → ${JSON.stringify(found)}`);
      }
    }
    assert.deepEqual(missed, [], "the token after Bearer should be the service token");
    expectQuiet(["stripe key: Bearer <your-key>", "service_key: Bearer ${SERVICE_KEY}", "auth key: Bearer tokens"]);
  });

  test("a Basic credential is caught when it decodes to a name and a password", () => {
    const basic = "dXNlcjpw" + "YXNz";
    const all = matchesOf("token: Basic " + basic);
    assert.ok(all.includes(basic), JSON.stringify(detect("token: Basic " + basic)));
    expectQuiet([
      "secret: Basic Authentication",
      "token: Basic auth",
      // The standard's own example, "Aladdin:open sesame".
      "token: Basic " + "QWxhZGRpbjpvcGVuIHNlc2FtZQ==",
    ]);
  });

  // A comma, a bracket, "and" or a spaced " = " is ordinary writing too. Code needs more than that: a call or an
  // object it sits in, a declaration at the start of the line, or an operator only code uses.
  test("a password that looks like code fires in a sentence or a settings file", () => {
    expectKinds([
      ["password: superSecret, thanks!", "password"],
      ["Wi-Fi: HomeNet, password: superSecret, enjoy!", "password"],
      ["my wifi password: superSecret, and the guest one is open", "password"],
      ["password: superSecret and username: bob", "password"],
      ["password: superSecret or ask me", "password"],
      ["password: superSecret if you need it", "password"],
      ["(password: superSecret)", "password"],
      ["Login details (password: mySecret)", "password"],
      ["user: bob, password: mySecret, host: x", "password"],
      ["password: Fluffy(cat)9, thanks", "password"],
      ["[home]\npassword: Kitty[Paw], thanks", "password"],
      ["[home]\npassword: Kitty[Paw];", "password"],
      ["the final password: superSecret", "password"],
      ["Our public password: mySecret", "password"],
      ["[database]\npassword = superSecret\n", "password"],
      ["[wifi]\npassword = mySecret", "password"],
      ["PASSWORD = superSecret", "password"],
      ["WIFI_PASSWORD = mySecret", "password"],
      ["[wifi]\npassword = Kitty[Paw]", "password"],
      ["[wifi]\npassword = Fluffy(cat)", "password"],
      ["password: adminPassword", "password"],
      ["password: defaultPassword", "password"],
      ["password: tempPassword", "password"],
      ["password: newPassword", "password"],
      ["password: userPassword", "password"],
      ["password: dbPassword", "password"],
      // The same shape as the weak ones above, so it can't be told from one: a password is picked by hand.
      ["password: rootPassword", "password"],
      ["password: SUPER_SECRET", "password"],
      ["password: HUNTER_TWO", "password"],
      ['password: "MY_SECRET_PASS"', "password"],
    ]);
    // Code shapes stay quiet: a name holding the label's own word after a token, secret or key label, a call to a
    // function named for the secret or for hashing, and a member chain with a short part.
    expectQuiet([
      "token: githubToken",
      "token: npmToken",
      "secret: webhookSecret",
      "secret: cookieSecret",
      "secret: clientSecret",
      "api_key: openaiApiKey",
      "api_key: openai_api_key",
      "secret: Secret(name)",
      "password: Hash(pw)",
      "password: Crypt(pw)",
      "password: Decrypt(cfg)",
      "secret: vault.kv.read",
      "password: Settings.Db.Pw",
      "password = superSecret;",
      "const password = superSecret",
      "  private String password = mySecret",
      "password = pw or default_password",
      "password: DB_PASSWORD",
      "token: GITHUB_TOKEN",
      "PASSWORD = DEFAULT_PASSWORD",
      "password: Optional[str] = None",
      "password: CHANGE_ME",
      "password: TODO_FIXME",
      "password: Field(...)",
      "  user: dbUser,\n  password: userPassword,\n  host: dbHost,\n}",
      "const cfg = {\n  user: dbUser,\n  password: userPassword,\n};",
    ]);
  });

  test("a bracketed password is covered to its closing bracket", () => {
    const wrong = [];
    for (const [line, value] of [
      ["[home]\npassword = Hello(World)", "Hello(World)"],
      ["[home]\npassword = Kitty[Paw]", "Kitty[Paw]"],
      ["[home]\npassword = Pass[word]", "Pass[word]"],
      ["[home]\npassword: Pass[word].", "Pass[word]"],
      ["password: Fluffy(cat)9", "Fluffy(cat)9"],
    ]) {
      const all = matchesOf(line);
      if (!all.includes(value)) wrong.push(`${JSON.stringify(line)} → ${JSON.stringify(detect(line))}`);
    }
    assert.deepEqual(wrong, [], "the match should run to the closing bracket");
  });

  // Python and TypeScript fields name a type or call a helper after the label; that's code, not a password.
  test("a type annotation or a call after a secret's label stays quiet", () => {
    expectQuiet([
      "password: Optional[str]",
      "token: Optional[str]",
      "api_key: Optional[str]",
      "password: List[str]",
      "secret: Dict[str, str]",
      "password: Union[str, None]",
      "password: Annotated[str, Form()]",
      "secret: Optional[SecretStr]",
      "    token: str\n    password: Optional[str]\n",
      "password: Optional[Password]",
      "token: Some(Token)",
      "password: Field(alias)",
      "password: Field(default)",
      "password: Settings[key]",
      "secret: Secrets(name)",
      "token: Tokens(user)",
      "password: Prompt(msg)",
      "password: Input(prompt)",
      "password: Getpass(prompt)",
      "password: Vault(path)",
      "secret: Fetch(name)",
      "password: Config(key)",
      "password: Lookup(name)",
      "password: Pbkdf2(pw)",
      "token: Ref(x)",
      "password: Some(pw)",
      "password: Box(pw)",
      "password: String(pw)",
      "password: Buffer(pw)",
      "password: Bytes(pw)",
      "password: Read(pw)",
      "password: Load(pw)",
      "secret: Secret(name).value",
      "password: get(pw)[0]",
      "password: App.Settings.Value",
      "password: DB_PASS",
      "password: SECRET_KEY",
      "password: ADMIN_PASS",
      "password: CLIENT_SECRET",
      "token = DEFAULT_VALUE",
      "secret = EMPTY_STRING",
      "private password: String",
      "  public token: Optional[str]",
      "readonly token: Token",
      "static password: SecretStr",
      "password: Field(Alias)",
      "password: Inject(Config)",
      "token: Depends(Auth)",
      "password: Depends(get_password)",
      "password: Field(..., min_length=8)",
      "password: Secret[str]",
      "password: Query(None)",
      "token: Cookie(alias)",
      "password: Fluffy(cat)",
      "secret: Config.Db.Url",
      "password: System.Text.Encoding",
      "password: superSecret,\n",
      "password: Optional[Token]",
      "password: Type[Password]",
      "token: Annotated[str, Header()]",
      "password: Mapped[str]",
      "password: Column(String)",
      "password: Column(Text)",
      "token: Header(None)",
      "password: Depends(Login)",
      "password: Fernet(key)",
      "secret: Secret(Name)",
      "[auth]\npassword = Optional[str]",
      "password: Field(alias) or None",
      "    password: str\n    token: Optional[str] = None\n",
      "class User(BaseModel):\n    password: Optional[str]\n    token: SecretStr\n",
      "interface Creds {\n  password: string;\n  token: Token;\n}",
      "type Login = {\n  password: Password,\n  token: Token,\n}",
      "final password: String",
      "private password: Secret",
      "public token: AccessToken",
      "let password: string | undefined",
      "password: superSecret,\n  token: accessToken,\n}",
      "login({\n  password: superSecret,\n  remember: true,\n})",
      "password = superSecret;  // set",
      "password = DEFAULT_PASS",
      "password = ADMIN_PASSWORD",
      "token = SESSION_TOKEN",
      "secret = API_SECRET",
      "PASSWORD = ENV_PASSWORD",
      "password = MY_VALUE",
      "password: os.path.join",
      "password: io.read.all",
      "password: my.config.pw",
      "password: user.pw.hash",
      "password: currentUser.password",
      "password: resetPasswordToken",
      "password: sessionPasswordHash",
      "token: Bearer",
      "token: Bearer tokens",
      "token: JWT",
      "token: Bot",
      "secret: Opaque\ndata:\n  username: x",
      "token: Digest realm",
      "token_type: Token",
      "auth_scheme: Basic",
      "token: Basic auth\nuser: bob",
      "token: Basic YWJj",
      // A sentence describing code is still code.
      "Set the password: Input(prompt)",
      "your password: Field(alias)",
      "password: Field(alias), see docs",
      "password: Fluffy(cat) and username: bob",
      "my password: Some(pw)",
      "x = 1;\npassword = superSecret ; y = 2",
      "let password: superSecret;",
      "export password: superSecret",
      "  password: superSecret;",
    ]);
  });

  test("a token after any scheme word, or after punctuation or a line break, is caught and covered", () => {
    const token = "Xk29fQa7" + "LmP0zR3tVb8Nw";
    const letters = "XkfQaLmP" + "zRtVbNw";
    const basic = "dXNlcjpw" + "YXNzMQ";
    const cases = [
      ["token: Bearer: " + token, token],
      ["API key: Bearer: " + token, token],
      ["token: Bearer, " + token, token],
      ["token: Bearer - " + token, token],
      ["token: Bearer\n" + token, token],
      ["api key: Bearer\n" + token, token],
      ["token: OAuth " + token, token],
      ["token: OAuth2 " + token, token],
      ["token: Digest " + token, token],
      ["token: JWT " + token, token],
      ["token: Opaque " + token, token],
      ["token: Bot " + token, token],
      ["token: Token " + token, token],
      ["stripe key: Token " + token, token],
      ["stripe key: 'Bearer " + token + "'", token],
      ["token: Bearer " + letters, letters],
      ["token: Basic " + basic, basic],
    ];
    const wrong = [];
    for (const [line, value] of cases) {
      const all = matchesOf(line);
      if (!all.includes(value) || all.some((m) => /^(?:bearer|basic|token|bot|oauth2?|digest|jwt|opaque)$/i.test(m))) {
        wrong.push(`${JSON.stringify(line)} → ${JSON.stringify(detect(line))}`);
      }
    }
    assert.deepEqual(wrong, [], "the credential after the scheme word should be the match");
    expectQuiet([
      "token_type: Bearer\nexpires_in: 3600",
      "token: Bearer:",
      "token: Bearer\n\nthanks",
      "token: Token expired",
      "token: Bot tokens are listed in the portal",
      "secret_type: Opaque",
      "token: OAuth flow",
      "stripe key: Token <your-key>",
      "token: Bearer\nexpires_in: 3600",
    ]);
  });

  test("a token after a scheme word in quotes, brackets or after other marks is caught without its marks", () => {
    const token = "Xk29fQa7" + "LmP0zR3tVb8Nw";
    const cases = [
      ["token: Bearer `" + token + "`", token],
      ["token: Bearer; " + token, token],
      ["token: Bearer = " + token, token],
      ["token: Bearer => " + token, token],
      ["token: Bearer -> " + token, token],
      ["token: (Bearer " + token + ")", token],
      ["token: [Bearer " + token + "]", token],
      ['token: "Bearer" ' + token, token],
      // Only the standard's own example is quiet, not every Aladdin.
      ["token: Basic " + "YWxhZGRpbjpvcGVuc2VzYW1l", "YWxhZGRpbjpvcGVuc2VzYW1l"],
    ];
    const wrong = [];
    for (const [line, value] of cases) {
      const all = matchesOf(line);
      if (!all.includes(value)) wrong.push(`${JSON.stringify(line)} → ${JSON.stringify(detect(line))}`);
    }
    assert.deepEqual(wrong, [], "the credential alone should be the match");
    expectQuiet([
      "token: (Bearer tokens)",
      'token_type: "Bearer" expires_in',
      "token: Bearer = required",
      'token: "Bearer" expires_in3600',
      "token: [Bearer]",
      "token: Basic " + "QWxhZGRpbjpvcGVuIHNlc2FtZQ==",
    ]);
  });

  test("a password told in a sentence, a letter or an INI file fires even when it looks like code", () => {
    expectKinds([
      ["final password: superSecret", "password"],
      ["public password: mySecret", "password"],
      ["private password: superSecret", "password"],
      ["password: superSecret,\nthanks", "password"],
      ["Hi Bob,\nwifi password: superSecret,\nsee you", "password"],
      ["[db]\npassword = superSecret ; set by admin", "password"],
      ["[db]\npassword = HUNTER_TWO", "password"],
      ["password=HUNTER_TWO", "password"],
      ["WIFI_PASSWORD=SUPER_SECRET", "password"],
      ["PASSWORD = SUPER_SECRET", "password"],
      ["password: I.love.my.dog", "password"],
      ["password: go.team.go", "password"],
      ["password: me.and.you", "password"],
      ["password: oldPassword", "password"],
      ["password: currentPassword", "password"],
      ["password: resetPassword", "password"],
      ["password: authPassword", "password"],
      ["password: sessionPassword", "password"],
      ["[wifi]\npassword = Hello(World)", "password"],
    ]);
    // The code these were told apart from stays quiet.
    expectQuiet([
      "  password: userPassword,\n  host: dbHost,",
      "  password: userPassword,\n  // the host\n",
      "password = superSecret;",
      "password = superSecret ;\n",
      "const password: superSecret = x",
      "password: sessionToken",
      "token: sessionToken",
      "secret: os.environ.get",
      "password: req.body.pw",
      "const cfg = { password: oldPassword };",
    ]);
  });

  // A constant in capitals after a password label is an enum, a setting or a placeholder far more often than a
  // password, so only the shapes a person types fire: a stressed "secret" (SUPER_SECRET) or a word and a number word
  // (HUNTER_TWO).
  test("a placeholder, enum or constant in capitals after a password or token label stays quiet", () => {
    expectQuiet([
      "password=SET_ME",
      "password=TO_BE_SET",
      "password=LEAVE_BLANK",
      "password=SEE_BELOW",
      "password=NOT_SET",
      "PASSWORD=NOT_REQUIRED",
      "token=NOT_NEEDED",
      "password=AUTO_GENERATED",
      "password=AUTO_DETECT",
      "PASSWORD=USE_SSO",
      "password=USE_KEYRING",
      "PASSWORD=FROM_KEYCHAIN",
      "PASSWORD=ON_DEMAND",
      "password=LOGIN_FORM",
      "password=MYSQL_ROOT",
      "password=SOME_CONSTANT",
      "PASSWORD_STORAGE=PLAIN_TEXT",
      "REDIS_PASSWORD=NOT_SET",
      "SMTP_PASSWORD=NOT_REQUIRED\nSMTP_USER=bob",
      "[db]\npassword = SOME_CONSTANT",
      "    password = SOME_CONSTANT",
      "password: SET_ME",
      "password: NOT_SET",
      "password: NONE_GIVEN",
      "password: LEAVE_BLANK",
      "password: SOME_CONSTANT",
      "password: MYSQL_ROOT",
      "password: PHASE_TWO",
      "password: LEVEL_ONE",
      'password: "SET_ME"',
      '"password": "NOT_SET"',
      "password: 'SOME_CONSTANT'",
      'token: "NOT_NEEDED"',
      'token: "MY_API_KEY"',
      'password = "LEAVE_BLANK"',
      "password=GENERATE_ONE",
      "password=PICK_ONE",
      "password: CHOOSE_ONE",
      "password: ANY_ONE",
      "password=USE_ONE",
      "password: PICK_TWO",
      "password: OPTION_TWO",
      "token=PHASE_ONE",
      'password: "MY_SECRET"',
      "password: MY_SECRET_PASS",
    ]);
    expectKinds([
      ["password=HUNTER_TWO", "password"],
      ["WIFI_PASSWORD=SUPER_SECRET", "password"],
      ["password: HUNTER_TWO", "password"],
      ["password: SUPER_SECRET", "password"],
      ["[db]\npassword = HUNTER_TWO", "password"],
      ["password: TOP_SECRET", "password"],
      ['password: "SUPER_SECRET"', "password"],
      ['password: "HUNTER_TWO"', "password"],
      ['password: "MY_SECRET_PASS"', "password"],
    ]);
  });

  // A name like newPassword or dbPassword is a variable in code and a weak password in a note alike. Any sign of code
  // around it (a closing bracket, a semicolon, a comment, a quoted key, an "=" setting, an indented member) makes it the
  // variable; only a bare "password: myPassword" line reads as a password.
  test("a password variable's name after a password label in code or settings stays quiet", () => {
    expectQuiet([
      "  password: newPassword });",
      "  password: newPassword }",
      "password: newPassword)",
      "password: newPassword;",
      "password: newPassword // from form",
      "password: newPassword # from form",
      '"password": newPassword',
      "'password': newPassword",
      "password = newPassword",
      "password=newPassword",
      "  password: newPassword\n\n}",
      "  email: email,\n  password: newPassword\n  // trailing\n}",
      "  password: tmpPassword,\n  email\n",
      "DB_PASSWORD=dbPassword",
      "PASSWORD=adminPassword",
      "mysql -u root --password=dbPassword",
      "$ curl -d password=newPassword",
      "data:\n  password: dbPassword\n",
      "password: userPassword)",
      "password: dbPassword;",
      "password: adminPassword }",
      "password: tempPassword // temp",
      "password: myPassword);",
      '"password": userPassword,',
      "password = adminPassword",
      "PASSWORD=tempPassword",
      "password=myPassword",
      "  password: userPassword\n",
      "login(\n  password: newPassword\n)",
      "password: newPassword\n}",
      "password: newPassword\n  // note\n}",
      "password:newPassword",
      "password: my_password",
      "password: pass_word",
      "password: My_Password",
      "password: db_password;",
      // A variable without the label's word in the same code shapes.
      "password: superSecret;",
      "password: superSecret }",
      '"password": superSecret',
      "'password': mySecret,",
      "password: mySecret // from env",
      "password: superSecret\n\n}",
    ]);
    expectKinds([
      ["wifi password: myPassword", "password"],
      ["password: adminPassword", "password"],
      ["password: dbPassword", "password"],
      ["password: newPassword", "password"],
      ["password: userPassword", "password"],
      ["password: rootPassword", "password"],
      ["my wifi password: myPassword thanks", "password"],
      ["password: myPassword.", "password"],
      ["Hi Bob,\nwifi password: myPassword\nsee you", "password"],
      // A different word from the label's still reads as a password when set with "=".
      ["WIFI_PASSWORD = mySecret", "password"],
      ["PASSWORD = superSecret", "password"],
    ]);
  });

  // A parameter after a scheme word ("Bearer, expires_in=3600") or a protocol's version isn't the credential.
  test("a parameter or a protocol after a scheme word stays quiet, and a token after it still fires", () => {
    expectQuiet([
      "token: Bearer, expires_in=3600",
      "token: Bearer; expires_in=3600",
      "access_token: Bearer, expires_in=3600",
      "token: Bearer, version=2",
      "token: Bearer; charset=UTF-8",
      "token: Basic; charset=UTF-8",
      "token: Bearer; ttl=3600",
      "token: Bearer; max_age=3600",
      "token: Bearer; expires=3600",
      "token: Bearer, expires=1h",
      "token: Bearer, kid=abc123",
      "token: Bearer, alg=HS256",
      "token: Bearer, nonce=n0nce42",
      "token: Bearer; HTTP/1.1",
      "token: Bearer expires_in=3600",
      "token: Bearer, expires_in:3600",
      "token: Bearer, nonce:n0nce42",
      'token: Digest realm="api2"',
      "stripe key: Bearer, expires_in=3600",
      "token: Basic " + "dXNlcm5hbWU6cGFzc3dvcmQ=",
    ]);
    const token = "Xk9vQ2mL" + "pR7tW3zY8nB4cF6h";
    expectKinds([
      ["token: Bearer " + token, "password"],
      ["token: Bearer " + token + "&next=1", "password"],
      ["token: Bearer abc123==", "password"],
      ["token: Basic " + "Ym9iOmh1bnRlcjI=", "password"],
    ]);
    const oauth = detect('token: OAuth oauth_consumer_key="' + token + '"');
    assert.equal(oauth.password, undefined, JSON.stringify(oauth));
  });

  // More of an object or a call after a password variable's name, on its line or on indented lines down to the
  // closing bracket, is code too.
  test("a password variable's name with more of an object or a call after it stays quiet", () => {
    expectQuiet([
      "password: newPassword, email })",
      "password: newPassword, email }",
      "password: newPassword, ...rest })",
      "password: newPassword, ...rest",
      "password: newPassword, remember: true",
      "password: newPassword, email: email",
      "password: newPassword, // from form",
      "password: newPassword, /* from form */",
      "password: newPassword, # from form",
      "password: newPassword as string",
      "password: newPassword as string,",
      "password: newPassword satisfies string",
      "password: newPassword + salt",
      "password: newPassword ? hash(newPassword) : null",
      "password: superSecret, email })",
      "password: superSecret as string",
      "password: superSecret, // from form",
      "password: newPassword\n  email: email\n}",
      "password: newPassword\n    email: email,\n  });",
      "password: newPassword\n  remember: true\n})",
      "password: dbPassword\n  host: dbHost\n}",
      "password: newPassword\n  ,email\n}",
      "password: superSecret\n  email: email\n}",
    ]);
    expectKinds([
      ["password: dbPassword", "password"],
      ["wifi password: myPassword", "password"],
      ["(password: superSecret)", "password"],
      ["password: superSecret, thanks", "password"],
      ["password: superSecret, thanks!", "password"],
      ["Wi-Fi: HomeNet, password: superSecret, enjoy!", "password"],
      ["password: superSecret and username: bob", "password"],
      ["password: superSecret,\nthanks", "password"],
      ["Hi Bob,\nwifi password: superSecret,\nsee you", "password"],
    ]);
  });

  // A variable's name after a secret's label reads as a password only on a bare line: nothing after it on its line is
  // a code character, and the next line isn't indented or a closing bracket. Every code shape is quiet at once,
  // whatever the label.
  test("a variable's name after any secret label stays quiet in every code shape and fires on a bare line", () => {
    const shapes = [
      ", email\n})",
      ", email\n  })",
      ", email\n}\n",
      ", email: user.email\n});",
      ", username: user })",
      ', callbackUrl: "/" })',
      ", callbackUrl: '/'",
      ", 'x')",
      ", 10)",
      ", 10, true)",
      ", { expiresIn: 3600 })",
      ", () => {})",
      ", function () {})",
      " === confirm",
      " === confirmPassword ? ok : fail",
      " !== ''",
      " == null",
      " + '!'",
      " && x",
      " || ''",
      "\n  ...rest\n}",
      ", email: req.body.email",
      ", email: values.email",
      ", email: emailInput",
      ", email: String(email)",
      ", confirm: confirmPassword",
      ", 'remember': true",
      ", remember: !!remember",
      ", email, remember })",
      ", email\n\n})",
    ];
    const pairs = [
      ["password", "newPassword"],
      ["password", "dbPassword"],
      ["password", "superSecret"],
      ["password", "userPassword"],
      ["password", "myPassword"],
      ["password", "adminPassword"],
      ["password", "tempPassword"],
      ["password", "plainPassword"],
      ["PASSWORD", "newPassword"],
      ["Password", "superSecret"],
      ["pwd", "newPwd"],
      ["pass", "userPass"],
      ["passphrase", "myPassphrase"],
      ["passcode", "newPasscode"],
      ["pin", "newPin"],
      ["wifi password", "myPassword"],
      ["token", "newPassword"],
      ["token", "superSecret"],
      ["secret", "myPassword"],
      ["api_key", "userPassword"],
    ];
    const quiet = [];
    for (const [label, name] of pairs) for (const shape of shapes) quiet.push(`${label}: ${name}${shape}`);
    expectQuiet(quiet);
    expectKinds([
      ["password: dbPassword", "password"],
      ["wifi password: myPassword", "password"],
      ["(password: superSecret)", "password"],
      ["password: superSecret, thanks", "password"],
      ["user: bob, password: mySecret, host: x", "password"],
      ["pwd: newPwd", "password"],
      ["pin: newPin", "password"],
      ["token: superSecret", "password"],
      ["secret: myPassword", "password"],
      ["API_KEY=my_secret_token", "password"],
      ["[db]\npassword = superSecret ; set by admin", "password"],
    ]);
  });

  // A Bearer token and Basic's base64 never hold a ":", so a name and a value after the scheme word is a parameter.
  test("a name:value parameter after a scheme word stays quiet", () => {
    expectQuiet([
      "token: Bearer, client_id:app42",
      "token: Bearer, jti:a1b2c3",
      "token: Bearer; client_id:app42",
      "token: Bearer; jti:a1b2c3",
      "token: Bearer jti:a1b2c3",
      "token: Bearer: jti:a1b2c3",
      "token: Bearer - jti:a1b2c3",
      "token: Bearer, client_id: app42",
      "token: Bearer, scope:read",
      "token: Basic, client_id:app42",
      "stripe key: Bearer, client_id:app42",
    ]);
    const token = "Xk9vQ2mL" + "pR7tW3zY8nB4cF6h";
    expectKinds([
      ["token: Bearer, " + token, "password"],
      ["token: Bearer " + token + ":", "password"],
    ]);
  });

  test("a test or account constant, or a classification, in capitals stays quiet", () => {
    expectQuiet([
      "password=DEMO_TWO",
      "password=MOCK_TWO",
      "password=FIXTURE_TWO",
      "password=ADMIN_TWO",
      "password=WPA_TWO",
      "token: OAUTH_TWO",
      "TOKEN_CLASSIFICATION=TOP_SECRET",
      "PASSWORD_LEVEL=TOP_SECRET",
      "token_scope=TOP_SECRET",
    ]);
    expectKinds([
      ["password=HUNTER_TWO", "password"],
      ["password: TOP_SECRET", "password"],
      ["PASSWORD_LEVEL=hunter2", "password"],
    ]);
  });

  test("a key or token label naming a lookup, page, message or file is not a service token", () => {
    expectQuiet([
      "Redis key: user:12345:session:v2",
      "translation key: home.hero.title_2024",
      "i18n_key = 'checkout.summary.total_v2'",
      "registry key: HKEY_LOCAL_MACHINE\\SOFTWARE\\Vendor2\\App",
      "hash key: user#2024-03-14#A1",
      "s3 key: uploads/2024/03/a1b2c3d4.png",
      "React key: item-9f8e7d6c5b4a",
      "storage key: user_settings_v3_2024",
      "message key: ERR_TOKEN_EXPIRED_401",
      "env key: NEXT_PUBLIC_API_URL2",
      "feature flag key: new-checkout-flow-2024Q1",
      "next token: 7f3a9c2e-1b4d-4e8a-9f0c-2d6b8a1e3c57",
      "CSRF token: Xy7pQ2rT9vB4nM8kL3wZ6cF1",
      "page_token=AHWqTUlx3Q7nY2bS8kZr1vD4",
      "continuation_token: 1ZkL9pQ3rT7vB2nM8xW4cY6",
      "next_page_token: AHWqTUlx3Q7nY2bS8kZr1vD4",
    ]);
    expectKinds([
      ["service key: " + body + "Zq3", "service_token"],
      ["license key: 7Q2K9-PL4XM-88RTW-B3NVZ", "service_token"],
      ["access key: " + body + "Zq3", "service_token"],
      ["Heroku API key: 7f3a9c2e-1b4d-4e8a-9f0c-2d6b8a1e3c57", "service_token"],
      ["s3 key: " + cloudKey, "service_token"],
      ["storage key: " + cloudKey + "Ab1/Cd2+", "service_token"],
      ["STORAGE_KEY=" + cloudKey, "service_token"],
      ["refresh token: " + body + "Zq3", "service_token"],
    ]);
  });

  test("git dates, versions, log counters and machine constants are not phone numbers", () => {
    expectQuiet([
      "commit 9f2c4e1a7b3d5f6e8a0c2b4d6f8e0a1c3b5d7f9e\nAuthor: Jane Dev\nDate:   Mon Oct 21 21:24:38 2026 +0000\n\n    Fix parser",
      "Date:   Tue Oct 6 09:15:02 2026 -0700",
      "AuthorDate: Mon Oct 21 21:24:38 2026 +0000\nCommitDate: Mon Oct 21 21:30:11 2026 +0530",
      "Chrome/131.0.6778.205 Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.6421.112 Safari/537.36",
      "[12345.678901] eth0: link up, 1000Mbps, full-duplex",
      "[ 4815.162342] usb 1-1: new high-speed USB device",
      "Process exited after 4815162342 ns",
      "took 4815162342 ns",
      "INT_MAX is 2147483647",
      "maxInt = 2147483647",
      "UINT_MAX 4294967295",
      "values = [4815162342, 2718281828, 3141592653]",
      "card 5452 74......0708 was declined",
      "Date:   Mon Jan 1 00:00:00 2020 +0000",
      "values = [0050023932, 0192092317, 0739643308]",
      "uploads/fixture-0044/264107a3.png",
      "uploads/fixture-0125/337909e6.png",
      "25/02/2026 11:52",
      "deployed 20.05.2026 17:01 by ops",
      'GET /api/v1/items/16237?page=11 HTTP/1.1" 200 2537 "-" "Mozilla/5.0"',
      '203.0.113.5 - - [27/Oct/2026:13:28:53 +0000] "POST /login HTTP/2" 302 5796 "-"',
      "commit 9f2c4e1a7b3d5f6e8a0c2b4d6f8e0a1c3b5d7f9e\nMerge: 7e07413 9341826\nAuthor: Jane Dev",
    ]);
  });

  test("a real phone number still fires next to the same machine text", () => {
    expectKinds([
      ["Call me at 415-829-3746 tomorrow", "phone_number"],
      ["my number is (415) 829-3746", "phone_number"],
      ["phone: +44 7911 123456", "phone_number"],
      ["text me on 07911 123456", "phone_number"],
      ["reach me at 415.829.3746", "phone_number"],
      ["Mon Oct 21, call 415 829 3746", "phone_number"],
      ["4158293746", "phone_number"],
      ["Date:   Mon Oct 21 21:24:38 2026 +0000\n\n    Call Jane at 415-829-3746", "phone_number"],
      ["call 4158293746 after 5", "phone_number"],
      ["numbers: [415-829-3746, 212-555-7834]", "phone_number"],
      ['"phones": [4158293746, 2125557834]', "phone_number"],
      ["my cell is (214) 748-3647", "phone_number"],
      ["ring me on 0044 20 7946 0958", "phone_number"],
      ["call 01253 379094", "phone_number"],
      ["25/02/2026 11:52 call 415 829 3746", "phone_number"],
      ['GET /callback?phone=4158293746 HTTP/1.1" 200 2537', "phone_number"],
      ["Merge: 7e07413 9341826\n\n    Ask Jane on 415 829 3746", "phone_number"],
    ]);
  });

  test("version and firmware numbers are not internal IP addresses", () => {
    expectQuiet([
      "Firmware 10.5.14.31",
      "Firmware 10.5.14.31 build 48213",
      "upgrade from 10.2.3.4",
      "Version: 10.2.1.4",
      "version 10.4.0.12 released",
      "v10.1.2.3",
      "Microsoft Windows [Version 10.0.19045.4651]",
      "Bumped chalk from 10.2.3.4 to 10.2.3.5",
    ]);
    expectKinds([
      ["ssh admin@10.2.3.4", "internal_ip"],
      ["server at 10.2.3.4", "internal_ip"],
      ["DB_HOST=10.20.30.40", "internal_ip"],
      ["the new version is up on 10.2.3.4", "internal_ip"],
      ["curl http://10.2.3.4:8080/version", "internal_ip"],
      ["build server at 10.2.3.4", "internal_ip"],
      ["connection from 10.2.3.4 refused", "internal_ip"],
      ["Firmware 10.5.14.31 on gateway 10.2.3.4", "internal_ip"],
    ]);
  });

  test("AWS account IDs and product codes are not bank accounts or SSNs", () => {
    expectQuiet([
      "arn:aws:lambda:us-east-1:482019375564:function:api-handler (account 482019375564)",
      "AWS account 482019375564",
      "account: 482019375564 region: us-east-1",
      "SKU 460-12-3447 qty 39",
      "Part no. 460-12-3447, rev B",
      "item 512-44-8723 restocked",
    ]);
    expectKinds([
      ["bank account 482019375564", "bank_account"],
      ["account number: 482019375564", "bank_account"],
      ["My SSN is 512-44-8723", "us_ssn"],
      ["ssn 512-44-8723", "us_ssn"],
      ["512-44-8723", "us_ssn"],
      ["SKU 460-12-3447 for ssn 512-44-8723", "us_ssn"],
      ["the AWS bill is paid from bank account 482019375564", "bank_account"],
      ["checking account 482019375564 in us-east-1", "bank_account"],
    ]);
  });

  // A bare Canadian SIN is reported as a US SSN for now: the national ID rule only takes one after a SIN label,
  // so dropping it here would leave it unflagged. It must keep firing as something.
  test("a SIN-shaped number keeps firing, and SSN labels still win", () => {
    const silent = [];
    for (const line of ["046 454 286", "046-454-286", "130 692 544", "SIN 046 454 286"]) {
      if (!Object.keys(detect(line)).length) silent.push(line);
    }
    assert.deepEqual(silent, [], "these should not be silent");
    expectKinds([
      ["SIN 046 454 286", "national_id"],
      ["ssn 046 454 286", "us_ssn"],
      ["social security number: 046-454-286", "us_ssn"],
      ["512 448 723", "us_ssn"],
      ["512448723", "us_ssn"],
      ["512-44-8723", "us_ssn"],
    ]);
  });

  test("code namespaces, member access and container names are not internal hostnames", () => {
    expectQuiet([
      "import kotlinx.coroutines.internal",
      "at com.acme.billing.internal.Invoice.run(Invoice.java:42)",
      "using Microsoft.AspNetCore.Internal;",
      "from .settings.local import *",
      "cp settings.local settings.py",
      "DB_HOST=host.docker.internal",
      "redis.default.svc.cluster.local",
      "if(spec.local)return t.internal",
      "node.local = true",
      "this.internal = {}",
    ]);
    expectKinds([
      ["DB_HOST=db01.corp.internal", "internal_host"],
      ["ssh build-01.local", "internal_host"],
      ["printer at printer3.office.local", "internal_host"],
      ["jira.acme.corp is down", "internal_host"],
      ["connect to api.internal", "internal_host"],
      ["export DB_HOST=db01.corp.internal", "internal_host"],
      ["ping node.local", "internal_host"],
      ["DC01.CORP.local", "internal_host"],
    ]);
  });

  test("hosts that look like a .env file or a storage area are still found", () => {
    const hosts = [
      ["ssh env.acme.corp", "env.acme.corp"],
      ["ping env.local", "env.local"],
      ["*.env.acme.corp", "env.acme.corp"],
      ["Domain=.env.acme.corp", "env.acme.corp"],
      ["<stage>.env.corp", "env.corp"],
      ["Connecting to...env.corp", "env.corp"],
      ["nas.storage.local", "nas.storage.local"],
      ["Connecting to...db01.corp", "db01.corp"],
      ["NO_PROXY=localhost,.acme.corp", "acme.corp"],
      ["no_proxy=.corp.local", "corp.local"],
      ["Domain=.acme.corp", "acme.corp"],
      ["*.apps.acme.corp", "apps.acme.corp"],
      ["_ldap._tcp.dc.corp", "dc.corp"],
      ["db_master.corp.internal", "corp.internal"],
      ["my_server.build-01.corp", "build-01.corp"],
    ];
    const bareHosts = [
      "build-01.corp",
      "build-01.local",
      "printer.local",
      "raspberrypi.local",
      "homeassistant.local",
      "storage.local",
      "db01.corp.internal",
      "grafana.internal",
      "DC01.CORP.local",
    ];
    for (const host of bareHosts) hosts.push([host, host]);
    for (const [text, host] of hosts) assert.deepEqual(detect(text), { internal_host: [host] }, text);
  });

  test("a .env file or a storage area in code is not an internal hostname", () => {
    expectQuiet([
      "cp .env.example .env.local",
      "add .env.local to .gitignore",
      "edit .env.development.local",
      "node_modules\n.env.local\n.env.development.local\n.env.test.local\n.env.production.local",
      "packages/web/.env.local",
      "packages\\web\\.env.local",
      "require('dotenv').config({ path: '.env.local' })",
      "+.env.local\n!.env.local",
      "cp .env.internal .env",
      "chrome.storage.local",
      "data = threading.local()",
      "chrome.storage.local.get('k')",
      "browser.storage.local.set({a:1})",
      "const area = browser.storage.local;",
    ]);
  });

  test("a git SSH remote is not an email address", () => {
    expectQuiet([
      "git clone git@github.com:acme/app.git",
      "origin  git@gitlab.com:acme/app.git (fetch)\norigin  git@gitlab.com:acme/app.git (push)",
      "remote: git@bitbucket.org:team/repo.git",
    ]);
    expectKinds([
      ["email me at jane@acme-mail.com", "email"],
      ["git@acme-mail.com wrote:", "email"],
      ["contact: git@acme-mail.com: see above", "email"],
    ]);
  });

  test("a Slack token needs a random tail", () => {
    expectQuiet(["SLACK_BOT_TOKEN=xox" + "b-not-a-real-token", "xox" + "p-1234-5678-abcd"]);
    expectKinds([
      ["SLACK_BOT_TOKEN=xoxb-" + "736158204937-4829105736284-" + "aB3dE5fG7hJ9" + "kL1mN3pQ5rS7", "slack_token"],
      ["xoxp-" + "736158204937-4829105736284-7361582049375-" + "9f2c4e1a7b3d5f6e" + "8a0c2b4d6f8e0a1c", "slack_token"],
      ["xoxb-" + "736158204937-4829105736284-" + "aBcdEfGhJkLmNpQrStUvWxYz", "slack_token"],
    ]);
  });
}

// ---------- Placeholders, hashes, digests and build numbers ----------
{
  // before the engine, so the meter counts its steps
  require("../load-engine.js")("rules", "detect");
  const { bestOfPair, grewMoreThan, grewEveryTime } = require("../timing.js");

  function detect(text) {
    return Object.fromEntries(globalThis.Clotr.detect(text).map((r) => [r.id, r.matches]));
  }

  function expectQuiet(text) {
    assert.deepEqual(detect(text), {}, JSON.stringify(text));
  }

  function expectKind(text, kind, value) {
    const found = detect(text);
    assert.ok(found[kind], `${JSON.stringify(text)}: no ${kind} finding → ${JSON.stringify(found)}`);
    if (value !== undefined) {
      assert.ok(found[kind].includes(value), `${JSON.stringify(text)}: ${kind} is ${JSON.stringify(found[kind])}`);
    }
  }

  // Hex made from a seed, so every value is different and none is typed whole.
  function hexOf(seed, length) {
    let out = "";
    let x = seed >>> 0 || 1;
    while (out.length < length) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      out += x.toString(16).padStart(8, "0");
    }
    return out.slice(0, length);
  }

  const sk = "s" + "k";
  const gh = "gh" + "p_";

  test("a doc's placeholder or elided key after a key's label stays quiet", () => {
    for (const text of [
      `export STRIPE_SECRET_KEY="${sk}_test_..."`,
      `STRIPE_SECRET_KEY=${sk}_live_…`,
      `OPENAI_API_KEY=${sk}-...\nexport MODEL=gpt-4o`,
      `client = Anthropic(api_key="${sk}-ant-...")`,
      `token: ${gh}abc...xyz`,
      "password = pypi-AgEIcHlwaS5vcmc...",
      "OPENAI_API_KEY=your-openai-api-key",
      "OPENAI_API_KEY=your_openai_key_here",
      "ANTHROPIC_API_KEY=your-anthropic-key-here",
      "Authorization: Bearer YOUR_ACCESS_TOKEN",
      "password: your-password-here",
      "password: YOUR_PASSWORD_HERE",
      "JWT_SECRET=your-jwt-secret",
      "api_key: xxxx-xxxx-xxxx-xxxx",
      `"apiKey": "XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"`,
      "SECRET_KEY = 'django-insecure-change-me'",
      "API_KEY=fake-api-key-for-tests",
      "TOKEN=test-token",
      "SECRET=test_secret_123",
      `api_key = "sample_key_abc123XYZ"`,
      "const apiKey = 'mock-api-key-12345';",
      "APP_KEY=base64:your-app-key-here",
      "data:\n  api-key: BASE64_ENCODED_KEY",
      "redis://:yourpassword@localhost:6379/0",
    ]) {
      expectQuiet(text);
    }
  });

  test("a real value in the same places is still found", () => {
    expectKind("password: Hunter2abc!", "password", "Hunter2abc!");
    // Dots that end a sentence aren't an elided key.
    expectKind("my password is Summer2024...", "password", "Summer2024");
    expectKind("password: pass-word2024...", "password", "pass-word2024");
    expectKind("password: Mockingbird#1", "password", "Mockingbird#1");
    expectKind("password: changeme123", "password", "changeme123");
    expectKind("password: change_me_2024", "password", "change_me_2024");
    expectKind(`api_key = "test_9fK2LmQ8xZ7pR4vT1wY6"`, "service_token", "test_9fK2LmQ8xZ7pR4vT1wY6");
    const stripe = `${sk}_live_` + "51Hx9QkLmZ2vR8tY4wP7nB3cD6fG0jK5sA1eU";
    expectKind(`STRIPE_SECRET_KEY=${stripe}`, "stripe_secret_key", stripe);
    const github = gh + "7Rk2QwZ9LmX4vB8nT1cY6pJ3sH5dF0gA2eUi";
    expectKind(`token: ${github}`, "github_token", github);
    expectKind("postgres://postgres:S3cr3t!x@localhost:5432/app", "connection_string");
  });

  // Only a provider's prefix makes the dots an elided key; a person's word-dash-word password trailing off is still one.
  test("a password with a dash or underscore followed by dots is still found", () => {
    for (const [text, value] of [
      ["The wifi password is Fluffy-99...", "Fluffy-99"],
      ["password: Summer_24...", "Summer_24"],
      ["PASSWORD=Hunter_22...", "Hunter_22"],
      ["login pw = Rocky_7...", "Rocky_7"],
      ["my password is Tiger-2024... don't share it", "Tiger-2024"],
      ["password: Fluffy-99…", "Fluffy-99"],
      [`"password": "Fluffy-99..."`, "Fluffy-99"],
    ]) {
      expectKind(text, "password", value);
    }
  });

  // A build, commit or version number is one unbroken string; a phone written with spaces or dashes, or one with a phone
  // word close by, is still a phone.
  test("a phone number after build, commit or rev is still found", () => {
    for (const [text, value] of [
      ["call me about the build: 415-555-0134", "415-555-0134"],
      ["Phone for the build 415 555 0134", "415 555 0134"],
      ["Call Rev 415-555-0134", "415-555-0134"],
      ["Rev 415-555-0134 is my number", "415-555-0134"],
      ["My phone for the commit: 4155550134", "4155550134"],
      ["Site manager for the build: 0412 345 678", "0412 345 678"],
    ]) {
      expectKind(text, "phone_number", value);
    }
  });

  // A setting's name used as a blank is letters only; a chosen password with digits in a word isn't one.
  test("an all-caps password ending in _KEY, _TOKEN, _SECRET or _PASSWORD is still found", () => {
    for (const [text, value] of [
      ["password: ACME2024_KEY", "ACME2024_KEY"],
      ["pass: TIGER99_TOKEN", "TIGER99_TOKEN"],
      ["the password is HUNTER2_PASSWORD", "HUNTER2_PASSWORD"],
      ["password: SUMMER2024_SECRET", "SUMMER2024_SECRET"],
    ]) {
      expectKind(text, "password", value);
    }
    expectKind("API_KEY=MYAPP2024_SECRET", "service_token", "MYAPP2024_SECRET");
  });

  // "change-me" is a stand-in only when the words before it are a few plain lowercase words.
  test("a real value that merely ends in changeme or replaceme is still found", () => {
    for (const [text, value] of [
      ["password: Bluebird7-changeme", "Bluebird7-changeme"],
      ["password: Xq9vL2mR8pT4.changeme", "Xq9vL2mR8pT4.changeme"],
      ["password: My-dog-Rex.replaceme", "My-dog-Rex.replaceme"],
    ]) {
      expectKind(text, "password", value);
    }
    const django = "django-insecure-a8f$k2!m9x@q7z#w3p-change-me";
    expectKind(`DJANGO_SECRET_KEY=${django}`, "service_token", django);
  });

  // Docs write their stand-ins in lowercase; a capitalized password built from the same words is a person's choice.
  test("a capitalized password made of test or demo words is still found", () => {
    expectKind("password: Test-Pass-99", "password", "Test-Pass-99");
    expectKind("password: Test_Pwd_42", "password", "Test_Pwd_42");
  });

  test("a WebSocket handshake key is a nonce, not an API key", () => {
    const nonce = "B7XCy2q3/v12PfAo1akqfQ==";
    expectQuiet(`GET /chat HTTP/1.1\nUpgrade: websocket\nSec-WebSocket-Key: ${nonce}\nSec-WebSocket-Version: 13`);
    expectKind(`X-Api-Key: ${nonce}`, "service_token", nonce);
  });

  test("a hex public key or fingerprint under a public key's label stays quiet", () => {
    const hex64 = hexOf(7, 64);
    for (const text of [
      `PUBLIC_KEY=${hex64}`,
      `public_key: ${hexOf(8, 40).toUpperCase()}`,
      `{"publishable_key": "${hexOf(9, 64)}"}`,
      `public_key: sha256:${hexOf(10, 64)}`,
    ]) {
      expectQuiet(text);
    }
    expectKind(`SECRET_KEY=${hex64}`, "service_token", hex64);
  });

  test("build numbers, versions and git output aren't phone numbers", () => {
    for (const text of [
      "Build 20240130.10 succeeded",
      "Run 20241010.10",
      "Google Chrome 131.0.6778.205",
      "Microsoft Edge 120.0.2210.91 (Official build) (64-bit)",
      'versionCode 2024010100\nversionName "3.1.4"',
      `android:versionCode="2024010100"`,
      "https://github.com/acme/app/actions/runs/7002003507/job/20026496437",
      "diff --git a/src/app.js b/src/app.js\nindex 0e85c78..af00502 100644\n--- a/src/app.js",
      "To github.com:acme/app.git\n   2147a04..1355673  main -> main",
      " + 2147a04...1355673 topic -> topic (forced update)",
      "commit 7475674945",
      "Epoch 3/10 - loss: 0.8912116821 - accuracy: 0.1902",
      "Cookie: _ga=GA1.1.8912116821.1700000000",
      'http_requests_total{code="200",method="get"} 8912116821',
      "process_resident_memory_bytes 4155550134",
      "      A5B8 2ED9 5976 FEE9 EAC9  8063 C073 6090 3720 E475",
    ]) {
      expectQuiet(text);
    }
  });

  test("a phone number near the same words is still found", () => {
    expectKind("Build failed, call 415 555 0134", "phone_number", "415 555 0134");
    expectKind("commit to call 4155550134 tomorrow", "phone_number", "4155550134");
    expectKind("https://wa.me/14155550134", "phone_number", "14155550134");
    expectKind("my number is 4155550134", "phone_number", "4155550134");
    expectKind("2024-03-01 10:00:00 INFO callback number 415-555-0134", "phone_number", "415-555-0134");
    expectKind("release notes: call 415.555.0134", "phone_number", "415.555.0134");
    // A phone word makes a stray dot a typo, and a WHOIS record writes a phone as +1.NNNNNNNNNN.
    expectKind("phone: 0.4155550134", "phone_number", "0.4155550134");
    expectKind("Registrant Phone: +1.4155550134", "phone_number", "+1.4155550134");
    expectKind("phone_number 4155550134", "phone_number", "4155550134");
    expectKind("my fingerprint A5B8 2ED9 5976 FEE9 EAC9 and call 415 555 0134", "phone_number", "415 555 0134");
    expectKind("PPS number 6860073F", "national_id", "6860073F");
  });

  test("a hash, UUID or fingerprint isn't a national ID or a bank routing number", () => {
    for (const text of [
      "MD5: D9D770BCA9ADB38E88728063CC849338",
      "MD5: 0C4C8CF172181E753AE9CC2896181222",
      "checksum 1B94E157EEC6EC1632A7E82E6472D263CC318189",
      "2E4B 5CAA F30D 800A 8394 ABBD 7772 6860 073F C904",
      "id 55e4af5b-f438-4be6-aba8-42258489f948",
      "{55E4AF5B-F438-4BE6-ABA8-42258489F948}",
    ]) {
      expectQuiet(text);
    }
    expectKind("cédula CC 1234567890", "national_id", "1234567890");
    expectKind("routing number 021000021", "bank_account", "021000021");
    expectKind("ABA 021000021", "bank_account", "021000021");
  });

  test("an uppercase SHA-256 isn't a Square token", () => {
    const hash = "EAAA" + hexOf(11, 60).toUpperCase();
    expectQuiet(`SHA256: ${hash}`);
    expectQuiet(`Algorithm       Hash\n---------       ----\nSHA256          ${hash}       C:\\setup.zip`);
    const square = "EAAA" + "Ek9mZ2xQ7rT4wY1uI8oP3aS6dF0gH5jK2lZ9xC4vB7nM1qW8eR3tY6uI0oP5";
    expectKind(`here it is: ${square}`, "service_token", square);
  });

  test("a private key block with no key in it stays quiet, and a header or a real body still warns", () => {
    // The markers are built from pieces so no whole block sits in the source.
    const dashes = "-".repeat(5);
    const marker = (edge, type = "") => `${dashes}${edge} ${type}PRIVATE ${"KEY"}${dashes}`;
    const block = (type, body) => `${marker("BEGIN", type)}\n${body}\n${marker("END", type)}`;
    expectQuiet(block("", "..."));
    expectQuiet(block("RSA ", "<your private key here>"));
    expectQuiet(`PRIVATE_KEY="${marker("BEGIN")}\\n...\\n${marker("END")}\\n"`);
    expectKind(marker("BEGIN", "RSA "), "private_key");
    const key = block("RSA ", "MIIEowIBAAKCAQEA0YpABC123+/=\nanotherLineOf" + "SecretBase64==");
    expectKind(key, "private_key", key);
  });

  test("SSH public keys, PuTTY public parts and private-key format prose stay quiet", () => {
    const edge = "-".repeat(4);
    const publicBody = "AAAAB3NzaC1yc2EAAAADAQAB" + "AAABAQDXpeJm0v5/rD2p";
    const puttyPublic = (version) =>
      [`PuTTY-User-Key-File-${version}: ssh-rsa`, "Encryption: none", "Public-Lines: 1", publicBody].join("\n");
    const prefix = "sk_" + "test_";
    expectQuiet(
      `ssh-rsa ${publicBody}`,
      `${edge} BEGIN SSH2 PUBLIC KEY ${edge}\n${publicBody}\n${edge} END SSH2 PUBLIC KEY ${edge}`,
      puttyPublic(2),
      puttyPublic(3),
      `${puttyPublic(3)}\nPrivate-Lines: 0\nPrivate-MAC: ${"a42f9c37".repeat(8)}`,
      `${edge} BEGIN SSH2 PRIVATE KEY ${edge}\n<your private key here>\n${edge} END SSH2 PRIVATE KEY ${edge}`,
      `${edge} BEGIN SSH2 PRIVATE KEY ${edge}\n${publicBody}\n${edge} END SSH2 ENCRYPTED PRIVATE KEY ${edge}`,
      "Export it as a .ppk file.",
      `A key that starts with ${prefix} is used in testing.`,
      prefix + "Qm7vX2pL9tR4wK8nZq3Hb6Y",
      prefix + "yourStripeSecretKeyGoesHere",
    );
  });

  test("a local database's default login is quiet, and the same login on a real host is not", () => {
    for (const text of [
      "DATABASE_URL=postgres://postgres:postgres@localhost:5432/test",
      "AMQP_URL=amqp://guest:guest@localhost:5672/",
      "mysql://root:root@127.0.0.1:3306/app",
    ]) {
      expectQuiet(text);
    }
    expectKind("postgres://admin:admin@db.internal:5432/x", "connection_string");
    expectKind("postgres://app:app@10.0.0.5:5432/x", "connection_string");
  });

  // jwt.io's sample token is in every tutorial, but secret scanners' own test cases use it as the token to find, and
  // a token is signed with whatever key its service uses, so it is still reported.
  test("jwt.io's sample token and another token are both found", () => {
    const sample =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" +
      ".eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ" +
      ".SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    expectKind(`const token = "${sample}";`, "jwt", sample);
    const other =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" +
      ".eyJzdWIiOiJ1c3ItODgxMiIsInJvbGUiOiJhZG1pbiIsImV4cCI6MTc5MDAwMDAwMH0" +
      ".Qm9vX2xLc3Z4dFp3WmRkY3lSbE5vTjJKcWV2Rk1Y";
    expectKind(`Authorization: Bearer ${other}`, "jwt", other);
  });

  test("a git host's no-reply address is quiet, and a real address is not", () => {
    expectQuiet("Author: Sam Lee <sam@users.noreply.github.com>");
    expectQuiet("Signed-off-by: Priya <1234567+priya@users.noreply.github.com>");
    expectQuiet("Author: Kim <kim@users.noreply.gitlab.com>");
    expectKind("Author: Sam Lee <sam.lee@acme-mail.com>", "email", "sam.lee@acme-mail.com");
    expectKind("sam@users.noreply.example.com", "email");
  });

  // Each reader is timed on its own, on the whole input: detect() reads a long paste in windows, which would hide a
  // reader that slows down on one long run.
  test("the new developer-text readers stay linear on hostile text", () => {
    const find = (id) => globalThis.Clotr.PATTERNS.find((p) => p.id === id).find;
    const repeat = (unit) => (n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
    const cases = [
      ["phone_number", repeat("A5B8 ")],
      ["phone_number", repeat("A5B8 4155550134 ")],
      ["national_id", repeat("2E4B 6860 073F ")],
      ["phone_number", repeat("abcdef1..")],
      ["phone_number", (n) => "0e85c78.." + "a".repeat(n)],
      ["phone_number", repeat("0.1234567")],
      ["phone_number", (n) => "1." + "2".repeat(n) + "."],
      ["phone_number", (n) => "x" + "_a".repeat(n / 2) + " 4155550134"],
      ["phone_number", repeat('m_total{a="b"} 4155550134\n')],
      ["phone_number", (n) => "GA1.1." + "1".repeat(n)],
      ["phone_number", repeat("/runs/4155550134 build 4155550134 ")],
      ["password", repeat("password: your_")],
      ["password", repeat("password: sk-a-b-...")],
      ["password", repeat("secret=test_key_ ")],
      ["password", repeat("password: a-b.c_changeme ")],
      ["password", repeat("password: AB_BASE64_")],
      ["service_token", repeat("public_key: ")],
      ["service_token", repeat("EAAA")],
      ["private_key", repeat("-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n")],
      ["private_key", (n) => "-----BEGIN PRIVATE KEY-----\n" + "A.".repeat(n / 2) + "\n-----END PRIVATE KEY-----"],
      ["connection_string", repeat("postgres://a:a@localhost ")],
      ["email", repeat("a@users.noreply.github.com ")],
      ["bank_account", repeat("aba8-42258489 ")],
      ["bank_account", repeat("ABA021000021 RTN")],
      ["phone_number", repeat("4155550134..")],
      ["phone_number", (n) => "1234567.." + "1".repeat(n)],
      ["phone_number", repeat("1.4155550134 ")],
      ["phone_number", (n) => "1." + "1".repeat(n)],
      ["phone_number", repeat('contact_tel_info{a="cell"} 4155550134\n')],
      ["phone_number", (n) => "x_info{" + "tel ".repeat(n / 4)],
      ["phone_number", repeat("number contact build 4155550134 ")],
      ["password", repeat("passphrase: tango xxx lima ")],
    ];
    for (const [id, make] of cases) {
      if (work) {
        work.assertWorkLinear(find(id), (_id, n) => make(n), [id], 75 * 1024, undefined, [__filename]);
        continue;
      }
      const small = make(75 * 1024);
      const big = make(300 * 1024);
      const slow = grewEveryTime(
        () =>
          bestOfPair(
            () => find(id)(small),
            () => find(id)(big),
          ),
        (s, b) => grewMoreThan(s, b, 10),
      );
      assert.ok(!slow, `${id} on ${JSON.stringify(small.slice(0, 30))}: time grew too much for 4× the input`);
    }
  });

  // Several of these readers are regexes that could backtrack inside one run, which only the clock sees, so the clock
  // check stays and the same cases run counted too (CLOTR_WORK=1), which sees a pass or a loop too many.
  test("the new developer-text readers also make linear work, counted", { skip: COUNTED }, () => {
    assertCounted(__filename, ["the new developer-text readers stay linear on hostile text"]);
  });

  // Only the handshake's own header names a nonce; a setting or a label named for a websocket can hold the real key.
  test("a websocket setting's key is still found, and the handshake header stays quiet", () => {
    const value = "Zk3pQ9vL2mR8" + "xT4wY7nB6cD1";
    expectKind(`WEBSOCKET_KEY=${value}`, "service_token", value);
    expectKind(`websocket_key: "${value}aa"`, "service_token", `${value}aa`);
    expectKind(`PUSHER websocket key: a${value.slice(0, 20)}`, "service_token", `a${value.slice(0, 20)}`);
    expectQuiet("Sec-WebSocket-Key: B7XCy2q3/v12PfAo1akqfQ==");
    expectQuiet("sec_websocket_key=B7XCy2q3/v12PfAo1akqfQ==");
  });

  // A git range always has a hex letter in it somewhere; two plain numbers joined by dots can be two phones.
  test("phones joined by two or three dots are still found, and a git range stays quiet", () => {
    expectKind("Call 4155550134..4155550135", "phone_number", "4155550134");
    expectKind("Call 4155550134..4155550135", "phone_number", "4155550135");
    expectKind("My numbers are 4155550134...4155550199", "phone_number", "4155550134");
    expectKind("My numbers are 4155550134...4155550199", "phone_number", "4155550199");
    for (const text of ["2147a04..1355673", "index 0e85c78..af00502 100644", "1234567..abcdef0", "abcdef0...1234567"]) {
      expectQuiet(text);
    }
  });

  // "rtn" is never hex, and a UUID group is "aba", one hex digit and a dash, so a label glued to its number still counts.
  test("a routing label glued to its number is still found, and a UUID's aba group stays quiet", () => {
    expectKind("ABA021000021", "bank_account", "021000021");
    expectKind("RTN021000021", "bank_account", "021000021");
    expectKind("rtn: 021000021", "bank_account", "021000021");
    expectQuiet("3f2b1c9e-4be6-aba8-4225-8489abcd1234");
    expectQuiet("3f2b1c9e-4be6-aba8-42258489abcd");
    expectQuiet("{55E4AF5B-F438-4BE6-ABAF-42258489F948}");
  });

  // A metric named for a phone or a contact holds one; a metric that merely starts with "tel" (telemetry) doesn't.
  test("a phone on a metric-shaped line named for a phone is still found", () => {
    expectKind("emergency_contact_info 4155550134", "phone_number", "4155550134");
    expectKind('phone_number{type="cell"} 4155550134', "phone_number", "4155550134");
    expectKind("Mobile_info 4155550134", "phone_number", "4155550134");
    expectKind("sms_sender_info 4155550134", "phone_number", "4155550134");
    for (const text of [
      "telemetry_events_total 4155550134",
      "cellular_bytes_total 4155550134",
      'http_requests_total{method="post"} 1027 1395066363000',
      'telephony_calls_total{code="200"} 8912116821',
    ]) {
      expectQuiet(text);
    }
  });

  // Country code 1 and ten digits is a North American phone in a WHOIS record's form, with or without its plus, so a
  // long decimal of that shape is never quieted, so "lr: 1.2345678901" warns.
  test("a North American phone written as 1. and ten digits is still found", () => {
    for (const text of ["contact: 1.4155550134", "reach me on 1.4155550134", "My number: 1.4155550134"]) {
      expectKind(text, "phone_number", "1.4155550134");
    }
    expectQuiet("loss: 1.41555501345");
    expectQuiet("Epoch 3/10 - loss: 0.8912116821");
    // "contact" or "number" close by can mean a phone typed with a stray dot, so these warn. A missed phone costs
    // more than a stray warning.
    expectKind("Contact loss: 0.8912116821", "phone_number", "8912116821");
    expectKind("Best number so far: 0.8912116821", "phone_number", "8912116821");
  });

  // "contact", "number", "reach" and "sms" name a phone as surely as "call" does, so a build or version word nearby,
  // or a long decimal after them, doesn't make the phone a build number or a measurement.
  test("a phone after contact, number, reach or sms is still found next to build words and as a long decimal", () => {
    for (const text of [
      "Contact for the build: 4155550134",
      "Emergency contact, build 4155550134",
      "reach me after the commit: 4155550134",
      "my number for the build: 4155550134",
      "SMS build 4155550134",
    ]) {
      expectKind(text, "phone_number", "4155550134");
    }
    for (const text of ["my number is 0.4155550134", "contact: 0.4155550134", "sms: 0.4155550134"]) {
      expectKind(text, "phone_number", "4155550134");
    }
    for (const text of ["versionCode 2024010100", "version number 2024010100", "commit 7475674945"]) {
      expectQuiet(text);
    }
    expectQuiet("Epoch 3/10 - loss: 0.8912116821 - accuracy: 0.1902");
  });

  // Only a mask that is all X's stands in for a key; one X word inside a passphrase is part of it.
  test("a passphrase with one word of x's in it is found whole", () => {
    expectKind("my passphrase is tango xxx lima delta", "password", "tango xxx lima delta");
    expectQuiet("api_key: xxxx-xxxx-xxxx-xxxx");
    expectQuiet("password: xxxx-xxxx-xxxx");
  });

  // A numbered list typed without a space after the dot ("1.4155550134, 2.6505550199") is a list of phones, not long
  // decimals, however far the list runs past its heading.
  test("phones in a numbered list with no space after the dot are all found", () => {
    const cases = [
      ["Phones: 1.4155550134, 2.6505550199, 3.2125550147", ["6505550199", "2125550147"]],
      ["Numbers:\n1.4155550134\n2.6505550199", ["6505550199"]],
      ["Contacts:\n1.4155550134\n2.6505550199", ["6505550199"]],
      ["Telefonos\n1.5512345678\n2.5598765432", ["5598765432"]],
      [
        "Ring these:\n1.4155550134\n2.6505550199\n3.2125550147\n4.3105550111\n5.7185550123",
        ["3105550111", "7185550123"],
      ],
    ];
    for (const [text, phones] of cases) for (const phone of phones) expectKind(text, "phone_number", phone);
    expectQuiet("loss: 0.8912116821");
    expectQuiet("loss: 2.3025850930");
    expectQuiet("pi 2.3025850930");
  });
}

// ---------- Image names with a size mark ----------
{
  require("../load-engine.js")("rules", "detect");

  function emails(text) {
    const found = globalThis.Clotr.detect(text).find((r) => r.id === "email");
    return found ? found.matches : [];
  }

  const MARKS = ["2x", "3x", "1.5x", "2X"];
  const EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "svg", "PNG"];
  const NAMES = ["icon", "logo-dark", "btn_close", "hero.banner", "avatar2"];

  test("image names with a size mark stay quiet", () => {
    for (const name of NAMES) {
      for (const mark of MARKS) {
        for (const ext of EXTENSIONS) {
          const file = `${name}@${mark}.${ext}`;
          for (const text of [file, `background: url("img/${file}");`, `assets/${file}\nassets/${name}.${ext}`]) {
            assert.deepEqual(emails(text), [], JSON.stringify(text));
          }
        }
      }
    }
  });

  test("a srcset with size-mark names stays quiet", () => {
    assert.deepEqual(emails('<img src="logo.png" srcset="logo@2x.png 2x, logo@3x.png 3x">'), []);
  });

  test("real-shaped emails are still found", () => {
    const cases = [
      "jane.doe@example.com",
      "sam2@example.org",
      "kim.lee7@mail-host.net",
      "pat99@2x.com",
      "dev3@png.example.io",
      "ops42@img.example.co.uk",
    ];
    for (const address of cases) {
      assert.deepEqual(emails(`write to ${address} today`), [address], address);
    }
  });

  test("an email next to a size-mark image name is still found", () => {
    assert.deepEqual(emails("icon@2x.png was sent by robin5@example.com"), ["robin5@example.com"]);
  });
}

// ---------- Link user names, code and file names that look like emails ----------
{
  require("../load-engine.js")("rules", "detect");

  function found(text) {
    return globalThis.Clotr.detect(text).map((r) => [r.id, ...r.matches]);
  }

  function assertEmailFound(text, email) {
    const emails = found(text).find(([id]) => id === "email") || [];
    assert.ok(emails.includes(email), `${JSON.stringify(text)} → ${JSON.stringify(emails)}`);
  }

  test("an email is still found next to git, link and code shapes", () => {
    const cases = [
      ["git@acme-mail.com wrote:", "git@acme-mail.com"],
      ["contact: git@acme-mail.com: see above", "git@acme-mail.com"],
      ["sam@acme-mail.com: Permission denied", "sam@acme-mail.com"],
      ["sam@github.com", "sam@github.com"],
      ["git@notgithub.com", "git@notgithub.com"],
      ["git@github.com is the user, write to sam@example.org", "sam@example.org"],
      ["sam@example.org", "sam@example.org"],
      ["return@example.org", "return@example.org"],
      ["this.person@example.org", "this.person@example.org"],
      ["sam@example.services", "sam@example.services"],
      ["sam@sentry.io", "sam@sentry.io"],
      ["https://example.com/u?email=sam@example.org", "sam@example.org"],
      ["mailto:sam@example.org", "sam@example.org"],
      ["mailto://sam@example.org", "sam@example.org"],
      ["mailto://sam@example.org/hello", "sam@example.org"],
    ];
    for (const [text, email] of cases) assertEmailFound(text, email);
  });

  test("an email used as a link's user name is still found, whatever stands in for the password", () => {
    const email = "pat.lee@widgets-mail.com";
    for (const afterEmail of [
      ":' + pw + '@smtp.gmail.com:587'",
      ":'\n  + encodeURIComponent(pw)\n  + '@smtp.gmail.com:587'",
      ':" & pw & "@smtp.gmail.com:587"',
      ':"your password"@smtp.gmail.com:587',
      ":16-digit app password@smtp.gmail.com:587",
      ":your password (16 characters)@smtp.gmail.com:587",
      ":<app-password>@smtp.gmail.com:587",
      ":<password>/<token>@smtp.gmail.com:587",
      ":12345/<token>@smtp.gmail.com:587",
      ":${SMTP_PASSWORD}@smtp.gmail.com:587",
      ":${{ secrets.SMTP_PASSWORD }}@smtp.gmail.com:587",
      ":$(cat /run/secrets/smtp)@smtp.gmail.com:587",
      ":$(cat $(dirname $0)/smtp.txt)@smtp.gmail.com:587",
      ":@smtp.gmail.com:587",
      ":password@smtp.gmail.com:587",
      "@smtp.gmail.com/inbox",
    ]) {
      assertEmailFound(`smtp://${email}${afterEmail}`, email);
    }
    assertEmailFound("https://sam%40example.org@git.example.com/x", "sam%40example.org");
    assertEmailFound("https://pat-lee%40my-shop.org@git.example.com/x", "pat-lee%40my-shop.org");
  });

  test("an email typed as a link is still found", () => {
    const email = "pat.lee@widgets-mail.com";
    for (const afterEmail of [
      "",
      "/",
      " is my address",
      ".",
      '"',
      ":",
      ": write to me",
      "?subject=hello",
      "/\nThanks",
    ]) {
      assertEmailFound(`http://${email}${afterEmail}`, email);
    }
    assertEmailFound("http://jane.doe@gmail.com/x", "jane.doe@gmail.com");
    assertEmailFound("https://jane@yahoo.co.uk/x", "jane@yahoo.co.uk");
  });

  test("a link's user name is still found when the line runs on too far to check", () => {
    const longPath = "/a".repeat(200);
    assertEmailFound(`https://pat.lee@widgets-mail.com:12345${longPath}@smtp.gmail.com`, "pat.lee@widgets-mail.com");
    assertEmailFound(`https://pat.lee@widgets-mail.com${longPath}`, "pat.lee@widgets-mail.com");
  });

  test("a token used as a link's user name is still found", () => {
    const cases = [
      ["9f2c4e1a7b3d5f6e8a0c1b2d4e6f7a83b5c7d9e1@github.com", "/acme/app.git"],
      ["9f2c4e1a7b3d5f6e8a0c1b2d4e6f7a83@git.example.com", "/x"],
      ["R8mQ2xV7pT4zK9nB6cY5dL3g@github.com", "/acme/app.git"],
      // Dashes and underscores, one case only, a UUID, and a short one.
      ["R8mQ2xV7-T4zK9nB6cY5@gitlab.com", "/acme/app.git"],
      ["xK7_pR2mWq9-Tz4LbV8s@gitlab.com", "/acme/app.git"],
      ["w9Kd3-RtX5vQz7_LmP2b@pypi.example.com", "/simple"],
      ["q7x2_mk9vr-4tz8bw3c_h6p@git.example.com", "/a.git"],
      ["7c9e6b2f-4d1a-4f83-9b05-e2a86d3c1f74@git.example.com", "/a.git"],
      ["vR4-kT9mZ2_xQ7bL@git.example.com", "/a.git"],
    ];
    for (const [email, path] of cases) {
      const text = `https://${email}${path}`;
      assert.deepEqual(found(text), [["email", email]], text);
    }
  });

  test("an email further along the line than a link's user name is still found", () => {
    for (const text of [
      "https://buildbot@git.example.com/acme/app.git is down, tell sam@example.org",
      "https://buildbot@git.example.com:8443/x,smtp://sam@example.org:${PW}@smtp.example.org",
      "ssh://git@git.example.com:2222/acme/app.git and mail sam@example.org",
    ]) {
      assertEmailFound(text, "sam@example.org");
    }
  });

  test("a git login is not an email", () => {
    for (const text of [
      "git@github.com: Permission denied (publickey).",
      "git@git.example.com: Permission denied (publickey).",
      "ssh -T git@github.com",
      "git@gitlab.com",
      "ssh -T hg@bitbucket.org",
      "ssh://git@git.example.com:2222/acme/app.git",
      "ssh://git@git.example.com",
    ]) {
      assert.deepEqual(found(text), [], text);
    }
  });

  test("an address that starts super@ or this@ is an email", () => {
    for (const address of ["super@example.org", "this@example.org"]) {
      assert.deepEqual(found(`Please email ${address}`), [["email", address]]);
    }
  });

  test("a Sentry address, a code label, a systemd unit and a package file are not emails", () => {
    for (const text of [
      "SENTRY_DSN=https://9f2c4e1a7b3d5f6e8a0c1b2d4e6f7a83@o123456.ingest.sentry.io/4501234",
      "this@MainActivity.finish",
      "this@launch.cancel()",
      "super@Outer.toString()",
      "systemctl status getty@tty1.service",
      "user@1000.service",
      "patches/react@npm-18.2.0.patch",
      "https://cdn.example.com/npm/vue@next.js",
    ]) {
      assert.deepEqual(found(text), [], text);
    }
  });

  test("a link's user name with a path after the host is not an email", () => {
    for (const text of [
      "https://acmeteam@bitbucket.org/acmeteam/app.git",
      "https://acmeorg@dev.azure.com/acmeorg/proj/_git/app",
      "git+https://buildbot@git.example.com/acme/app.git",
      "https://buildbot@git.example.com:8443/acme/app.git",
      "https://jane-smith-1984@bitbucket.org/acme/app.git",
      "https://acme-platform-engineering@dev.azure.com/acme/proj/_git/app",
      "https://AcmeCorp-Build-2024@bitbucket.org/acme/app.git",
      "https://k8s-cluster-admin@git.example.com/acme/app.git",
      "https://deploy_user_us_east_1a@git.example.com/acme/app.git",
      "git clone https://acmeteam@bitbucket.org/acmeteam/app.git\nThen ask @sam for access.",
    ]) {
      assert.deepEqual(found(text), [], text);
    }
  });
}

// ---------- Everyday phrases that end like a street ----------
{
  function addresses(text) {
    const found = globalThis.Clotr.detect(text).find((r) => r.id === "street_address");
    return found ? found.matches : [];
  }

  function expectNoAddress(lines) {
    const loud = lines.filter((line) => addresses(line).length);
    assert.deepEqual(loud, [], "these aren't street addresses");
  }

  test("a distance to a street isn't an address", () => {
    expectNoAddress([
      "2 blocks down 5th Avenue",
      "3 city blocks down Elm Street",
      "5 doors down Elm Street",
      "1 in 50 either way",
    ]);
    assert.deepEqual(addresses("It's 2 blocks past 42 Oak Street"), ["42 Oak Street"]);
    assert.deepEqual(addresses("5 doors down 12 Elm Street"), ["12 Elm Street"]);
  });

  test("a measure right before square, circle, drive, circuit or place isn't an address", () => {
    expectNoAddress([
      "8 inch square baking dish",
      "9 inches square",
      "10 cm circle",
      "10 foot circle",
      "20 feet square",
      "a 5 meter circle",
      "300 px square",
      "500 GB drive",
      "a 2 tb drive in Denver, CO",
      "4 wheel drive",
      "Do I need 4 wheel drive in Denver, CO in winter?",
      '["4 wheel drive","Toyota","manual"]',
      "20 amp circuit",
      "350 degrees F. Place the dough",
      "Bake at 180 degrees C. Place it on a rack.",
    ]);
  });

  test("a time and what someone does then isn't an address", () => {
    expectNoAddress([
      "At 6 we drive to the airport",
      "At 9 they close",
      "At 7 I drive home",
      "at 6 we drive to tucson, az",
    ]);
  });

  test("one easy way, one main loop or two changes close together isn't an address", () => {
    expectNoAddress([
      "What is one easy way to learn Python?",
      "One easy way to learn Python is to build something.",
      "one simple way",
      "one cheap place to stay",
      "This is the one and only way",
      "This program has one main loop.",
      "This program has one main loop. It runs twice.",
      "one event loop",
      "I have one external drive",
      "Two changes close together",
    ]);
  });

  test("a top list and a Supreme Court ruling aren't addresses", () => {
    expectNoAddress(["top 10 best place", "2021 Supreme Court ruling", "9 Supreme Court justices"]);
  });

  test("next to an everyday phrase, only the real address is warned about", () => {
    assert.deepEqual(addresses("At 6 we drive to 42 Oak Street"), ["42 Oak Street"]);
    assert.deepEqual(addresses("one easy way to 42 Oak Drive"), ["42 Oak Drive"]);
    assert.deepEqual(addresses("a 500 GB drive, mailed to 12 event place"), ["12 event place"]);
  });
}
