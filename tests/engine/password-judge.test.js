// The last look at a found password (isPassword): one row a line, with the value and what the line is.
// To add one, put a row in CAUGHT or QUIET. All values are made up.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

require("../load-engine.js")("rules", "detect");
const { detect } = globalThis.Clotr;

const passwords = (text) =>
  detect(text)
    .filter((result) => result.id === "password")
    .flatMap((result) => result.matches);

// ---------- Lines that hold a password ----------

const CAUGHT = [
  // Notes and chats
  ["Password: Mapleriver", "Mapleriver", "a label and a word"],
  ["Password: maple_river", "maple_river", "words joined with _"],
  ["Password:\nRiverStone", "RiverStone", "on the line under its label"],
  ["WiFi = Guest, password:\n@BlueRiver!", "@BlueRiver!", "starting with @, under a line with an ="],
  ["WiFi = Guest, password:\n@BlueRiver", "@BlueRiver", "written like a decorator, under a line that asks for it"],
  ["Please import the new password:\n@BlueRiver!", "@BlueRiver!", 'starting with @, under a line that says "import"'],
  ["Password:\nRiverStone (changed in May)", "RiverStone", "under its label, with a note after it"],
  ["Password:\nRiverStone : wrong password", "RiverStone", "under its label, with a colon after it"],
  ["Password:\nRiverStone Changed in May", "RiverStone", "under its label, with words after it"],
  ["Password:\n`RiverStone`", "RiverStone", "under its label, in backticks"],
  ["Password:\nRiverStone:", "RiverStone:", "under its label, with a colon at its end"],
  ["Password:\nRiverStone = the new one", "RiverStone", "under its label, with = and a note after it"],
  ["Password:\nMapleriver = wifi", "Mapleriver", "under its label, with = and one word after it"],
  ["Password:\nMapleriver: guest", "Mapleriver", "under its label, with a colon and one word"],
  ["Password:\nMapleriver: Do not share", "Mapleriver", "under its label, with a colon and a sentence"],
  ["Password:\nMapleriver = Tom's phone", "Mapleriver", "under its label, with = and whose it is"],
  ["Password:\n  Mapleriver: guest", "Mapleriver", "indented under its label, with a note after it"],
  ["Password:\n  Mapleriver = wi-fi", "Mapleriver", "indented under its label, with = and a note"],
  ["Password:\n  Mapleriver: Büro", "Mapleriver", "indented, with a note that has an accent"],
  ["Password:\n  Mapleriver = José", "Mapleriver", "indented, with = and a name that has an accent"],
  ["Password:\n  Mapleriver   = guest", "Mapleriver", "indented, with spaces before the ="],
  ["Password:\n\tMapleriver:\tguest network", "Mapleriver", "indented with tabs"],
  ["Password:\n  Mapleriver: 2nd floor", "Mapleriver", "indented, with a note that starts with a number"],
  ["Password:\n  Mapleriver: Tom: laptop", "Mapleriver", "indented, with a colon in the note"],
  ['Password:\n  Mapleriver: "guest" network', "Mapleriver", "indented, with quotes in the note"],
  ["Password:\n  Mapleriver: true love", "Mapleriver", "indented, with a note that starts with true"],
  ["> Password:\n> Mapleriver:", "Mapleriver", "in a quoted reply, with a colon at its end"],
  ["wifi password\n@Mapleriver", "@Mapleriver", "under its label, with an @ in front"],
  ["please return the wifi password\n@Mapleriver", "@Mapleriver", "an @ under a sentence"],
  ["password: @password", "@password", "the word password with an @ in front"],
  ["password: :password", ":password", "the word password with a colon in front"],
  ["password::Maple!river", "Maple!river", "a colon typed twice"],
  ["contraseña::Maple!river", "Maple!river", "a colon typed twice, in Spanish"],
  ["senha::Maple!river", "Maple!river", "a colon typed twice, in Portuguese"],
  ["password: 7741f8", "7741f8", "a short code of digits and letters"],
  ["password: g(9U4^2mD5", "g(9U4^2mD5", "a bracket inside it"],
  ["password: R1ver(stone)9 (router fe80::1)", "R1ver(stone)9", "an address after it"],
  ["VPN (work) -> password: Mapleriver", "Mapleriver", "an arrow before its label"],
  ["the password is Mapleriver", "Mapleriver", "a sentence"],
  ["join the pub wifi password: Mapleriver", "Mapleriver", "a word that code uses too"],
  ["I pinned std::vector, password: Mapleriver", "Mapleriver", "a path in the words before it"],
  ["=== Staging === password: Mapleriver", "Mapleriver", "a heading made of ==="],
  // Tables
  ["user,password,(notes)\nsam,Mapleriver,home", "Mapleriver", "a column named in brackets"],
  ['["user", "password", "role"],\n["sam", "Mapleriver", "admin"],', "Mapleriver", "a table written as JSON"],
  // Logs
  ["DEBUG app::auth: login user=sam password=Copper_kettle12", "Copper_kettle12", "a log with :: in it"],
  ["router fe80::1 user admin password: Mapleriver", "Mapleriver", "a log with an address in it"],
  ["MyApp::Login() failed for sam, password: Mapleriver", "Mapleriver", "a call and then words"],
  ["TypeError: () => {} login failed password: Mapleriver", "Mapleriver", "an arrow and then words"],
  // Code
  ['const password = "Mapleriver";', "Mapleriver", "a string set in code"],
  ["const go = () => run(); // password: Mapleriver", "Mapleriver", "a note after code"],
  ["// password: Mapleriver", "Mapleriver", "a note in a comment"],
  [`${"use app::Mapleriver;\n".repeat(30)}password: Mapleriver`, "Mapleriver", "a word used as a name 30 times first"],
  ['let hash = Password::new("sunshine");', "sunshine", "a string in a call"],
  ["const password = `summer$House!`;", "summer$House!", "in backticks with a $ in it"],
  ['auth(token::Token::new("sunshine"))', "sunshine", "a string in a token's call"],
  ['os.environ.setdefault(\n    "PASSWORD",\n    "Mapleriver",\n)', "Mapleriver", "a call written over several lines"],
  ['Token::Str("sunshine7")', "sunshine7", "a string with a digit in a token's call"],
  ["fn login() {\n    password: hunter2,\n}", "hunter2", "a digit, in the middle of code"],
  ['if(password==="Mapleriver"){ open(); }', "Mapleriver", "a password the code checks for"],
  ["const password = Mapleriver;", "Mapleriver", "set in code with its quotes left out"],
  ["password VARCHAR(20) DEFAULT 'Mapleriver'", "VARCHAR(20)", "a column's type with a password after it"],
  ["run(); # password: Mapleriver", "Mapleriver", "a note after a command"],
  ["const go = () => run(); /* password: Mapleriver */", "Mapleriver", "a note after code, closed at both ends"],
  // Made by a password generator, with brackets that never close
  ["password: Kkj8((CVGavV", "Kkj8((CVGavV", "two brackets in a row"],
  ["password: Cq!(8Zl2", "Cq!(8Zl2", "a ! and a bracket"],
  ["DB_PASSWORD=S((wGjS5", "S((wGjS5", "two brackets in a settings file"],
  ["Password:\nIVi!{m<=", "IVi!{m<=", "a ! and a brace, with no digit"],
  ["DB_PASSWORD=&m{PYlF[}hSn", "&m{PYlF[}hSn", "an & and a brace"],
  ["password: M<'?;7S#!tAv", "M<'?;7S#!tAv", "a < and a quote"],
  ["Password:\n`hZih:Ku", "hZih:Ku", "a backtick at its start"],
  ["password: Team!(Go)", "Team!(Go)", "a word in brackets after a !"],
  // Small letters, then a ! and a bracket
  ["password: summer!(2024)", "summer!(2024)", "a year in brackets after a !"],
  ["password: sunshine!(1)", "sunshine!(1)", "a number in brackets after a !"],
  ["password: chelsea![7]", "chelsea![7]", "a number in square brackets after a !"],
  ["password: sunshine!(the old one)", "sunshine!(the", "words in brackets after a !"],
  ["password: summer!('24)", "summer!('24", "a short year in brackets after a !"],
  ["DB_PASSWORD=summer!(2024)", "summer!(2024)", "a ! and a bracket in a settings file"],
  ["my password is summer!(2024)", "summer!(2024", "a ! and a bracket in a sentence"],
  // Capitals that end like a column's type
  ["password: BIGTEXT22", "BIGTEXT22", "capitals that end in TEXT and a number"],
  ["password: TEXT1234", "TEXT1234", "TEXT and a number"],
  ["password: SUPERCHAR7", "SUPERCHAR7", "capitals that end in CHAR and a number"],
  ["Password:\n``U(hTgb/TLwWz", "``U(hTgb/TLwWz", "two backticks at its start"],
  // The password's word is a name somewhere else too
  ["upstream acmeshop {\n}\n\nthe admin password for it is acmeshop", "acmeshop", "a server's name, then a sentence"],
  ["services:\n  acmeshop:\n\nmysql -u acmeshop -pacmeshop acmeshop", "acmeshop", "a service's name, then a command"],
  ["public class BlueHeron {\n}\n\ndocker login -u sam -p BlueHeron hub.example", "BlueHeron", "a class, then a login"],
  ["services:\n  Tulipgarden:\n\ncurl -u admin:Tulipgarden https://shop.example", "Tulipgarden", "a name, then curl"],
  ["| user | password |\n|---|---|\n| sam | Mapleriver |\n\nMapleriver:\n", "Mapleriver", "a table, then a name"],
  ["password,\nMapleriver,\nhunter2,", "hunter2", "a list saved from a spreadsheet"],
  // A longer string in code
  ['const db = "Server=db1;User Id=sam;Password=Mapleriver;";', "Mapleriver", "a connection string"],
  ['let url = "https://intra.example/login?password=Mapleriver";', "Mapleriver", "a link"],
  ['const cmd = "mysql -u sam --password=Mapleriver";', "Mapleriver", "a command"],
  ['println!("password: Mapleriver");', "Mapleriver", "a line the program prints"],
  ['if (ready) { console.log("password: Mapleriver"); }', "Mapleriver", "a line it logs"],
  ["const note = `user ${name} password: Mapleriver`;", "Mapleriver", "a string with a slot in it"],
  // Passwords spelled like a name in code
  ["password: superSecret", "superSecret", "a capital in the middle"],
  ["our public password: Mapleriver", "Mapleriver", "a sentence with public in it"],
  ["secret_generator_password=Mapleriver", "Mapleriver", "a generator's own password"],
  ["password: SUPER_SECRET", "SUPER_SECRET", "all capitals"],
  ["password: Fluffy(cat)9", "Fluffy(cat)9", "a word in brackets"],
  ["password: Correct.Horse.Battery", "Correct.Horse.Battery", "words joined with dots"],
  ["password: Purple.Monkey.Dish", "Purple.Monkey.Dish", "words joined with dots, one that ends in key"],
  ["pw: Blue.Upwind", "Blue.Upwind", "a pw inside a longer word"],
  ["pw: river_upward", "river_upward", "a pw inside a longer word, joined with _"],
  ["pin = my_pin", "my_pin", "the label's own word in it, joined with _"],
  ["password: Moon::River", "Moon::River", "words joined with ::"],
  ["password: Team::Go(Now)", "Team::Go(Now)", "words joined with :: and a bracket"],
  ["Password: Moon::River<br>", "Moon::River", "words joined with :: on a web page"],
  ["Password: superSecret, same as last time", "superSecret", 'a note with "as" in it'],
  ["Password: superSecret #1 choice", "superSecret", "a note with a # in it"],
  ["password: superSecret,\n\nthanks", "superSecret", "a comma, a blank line and a word"],
  ["password: OurPassword,\nthanks", "OurPassword", "a comma and a word on the next line"],
  ["password: superSecret remember: true", "superSecret", "another setting after it"],
  ["Password:\nMapleriver: do not share", "Mapleriver", "under its label, with a colon and a note"],
  // Where code puts a type or a name
  ["fn login(password: Mapleriver)", "Mapleriver", "a word in a function's list"],
  ["password: Mapleriver {", "Mapleriver", "a word with a { after it"],
  ["pub password: Mapleriver,", "Mapleriver", "a word after pub"],
  ["public password: maple_river,", "maple_river", "joined words after public, which a note can say too"],
  ["our pub password: maple_river, cafe closed", "maple_river", "joined words in a note about a pub"],
  ['const password = "velvetKayak";', "velvetKayak", "joined words in quotes"],
  ["wifi(password: velvetKayak)", "velvetKayak", "joined words in a note's brackets"],
  ["smtp {\n  password: velvetKayak;\n}", "velvetKayak", "joined words in a settings file with braces"],
  ["  password: velvetKayak;", "velvetKayak", "joined words with only an indent before the label"],
  ["  pin: velvetKayak;", "velvetKayak", "joined words with only an indent before a pin"],
  ["password = velvetKayak = wifi", "velvetKayak", "joined words with = and a note after them"],
  ["sam, password = velvetKayak", "velvetKayak", "joined words after a name and a comma"],
  ["const password = maple_river_9;", "maple_river_9", "joined words with a digit, in code"],
  ["pub password: _maple_9,", "_maple_9", "a word that starts with _"],
  ["DB_PASSWORD=acmeshop\n\n.acmeshop {\n}", "acmeshop", "a word that's also a page's style"],
];

for (const [line, value, what] of CAUGHT) {
  test(`caught: ${what}`, () => {
    const found = passwords(line);
    assert.ok(
      found.some((each) => each.includes(value)),
      `${JSON.stringify(line)} found ${JSON.stringify(found)}`,
    );
  });
}

// ---------- Lines that only look like they do ----------

const QUIET = [
  // Types
  ["password VARCHAR(255) NOT NULL", "a column's type"],
  ["  password varchar(255) DEFAULT '',", "a column's type with nothing set"],
  ["  password: Option<String>,", "a field's type"],
  ["fn login(user: &str, password: &str) -> bool {", "a type in a function's list"],
  ["def login(username: str, password: str):", "a type in Python"],
  ["login(email: String!, password: String!): AuthPayload", "a type in GraphQL"],
  // Paths and pieces of code
  ["use std::pin::Pin;", "a path in an import"],
  ["pub brace_token: token::Brace,", "a path as a type"],
  ["pub token: __u64,", "a type of the program's own"],
  ["//! [`one_of`][crate::token::one_of]", "a path in a comment"],
  ["Token::Number(n) => n", "a path and a call"],
  ['Token::Str("name"),', "a piece of a test"],
  ["    eq_token: Token![=],", "a macro"],
  ["match_token! { b, Brace }", "a macro with a block"],
  ["Some(token) => &auth.Token{Value: token}", "a type filled in"],
  ["password = password[:72]", "a slice"],
  ["token = Token(0)", "a type made from a number"],
  ["Inner::U64(42) => Token::U64(42),", "a path and a number"],
  ["let token_info = vec![0u8; 32];", "a macro with a number"],
  ['let token = format!("{}{}", a, 1);', "a macro that makes a string"],
  ["brace_token: braced!(content in input),", "a macro that reads a block"],
  // Names in code
  ["password: hash(pw)", "a call"],
  ["password: creds[key]", "a place in a list"],
  ["password = user.password", "a part of an object"],
  ["    pin = entry.pinned,", "a part with the label's word in it"],
  ["{ id: 1, pin: note.pinned }", "a part with the label's word in it, in an object"],
  ["token = lexer.tokens", "a part named for more than one token"],
  ["token = nltk.tokenize", "a library's function"],
  ["pass = test.passed", "a test's result"],
  ["Pin = item.Pinned,", "a part with the label's word in it, in C#"],
  ["SET pin = excluded.pinned", "a part with the label's word in it, in SQL"],
  ["password: newPassword, email });", "a variable"],
  ["password: newPassword, # from form", "a variable with a comment after it"],
  ["password: DB_PASSWORD", "a constant"],
  ["  token: Token;", "a type named for its field"],
  ["class Node:\n    token: Token = ...", "a type with a value after it"],
  ["self.token = Token", "a type set on an object in Python"],
  ["this.token = Token;", "a type set on an object in JavaScript"],
  ["token: AccessToken,", "a field's type, on a line by itself"],
  ["password: PasswordField,", "a form's field"],
  ["login.password=Password", "a field's name to show"],
  ["def reset(\n    token_generator: PasswordResetTokenGenerator = ...,\n)", "what makes the tokens"],
  ["private password_generator: PasswordGenerator;", "what makes the passwords"],
  ["user.Password = NewPassword;", "a password set in C#"],
  ["session.token = UserToken", "a token set from another"],
  ["token: tokens.access,", "a token read from an object"],
  ["string password = UserPassword;", "a variable in C#"],
  ["let password = NewPassword;", "a variable in JavaScript"],
  ["const password = velvetKayak;", "a variable with any name"],
  ["this.password = velvetKayak;", "a variable with any name, set on an object"],
  ["private String password = velvetKayak;", "a variable with any name, in Java"],
  ["pub password: maple_river,", "a name after pub, in Rust"],
  ["Login(Password = NewPassword)", "an argument in C#"],
  ["user = User(password=NewPassword)", "an argument in Python"],
  ["new User { Password = NewPassword }", "a new object in C#"],
  ["    Password = NewPassword,", "a new object's line in C#"],
  ["public Password: PasswordOptions", "a type in a class"],
  ["private password: Rule;", "a type with another name"],
  ["private password: Secret", "a type named for a secret"],
  ["  static password: Rule", "a type with nothing after it"],
  ["private token: SecretString", "a type at the left edge"],
  ["private password: ElementRef", "a type with another name at the left edge"],
  ["token: AccessToken = field()", "a type with a value after it, on a line by itself"],
  // Places and slots
  ["DB_PASSWORD=op://dev/db/password", "where it's kept"],
  ["DB_PASSWORD=/run/secrets/db_password", "the file it's in"],
  ["WHERE email = :email AND password = :password", "a slot filled in later"],
  ["UPDATE users SET password = @Password", "a slot filled in later, with an @"],
  // The line under a label
  ["password:\n  minLength: 8", "a rule about it"],
  ["password:\n  minLength = 8", "a rule about it, set with ="],
  ['password:\n  existingSecret: ""', "a setting left empty"],
  ["db_password:\n  valueFrom:\n    secretKeyRef:\n      name: db-creds", "where to read it from"],
  ["return password\n\n@property\ndef x(self):", "the next function"],
  ["self.password = password\n\n@property", "the next function, after a setting"],
  ['from app import password\n\n@app.route("/login")', "the next function, after an import"],
  ["Set your token:\n\n```bash\nnpm test\n```", "a code block"],
  // Sentences
  ["the password is valid", "a state"],
  ["The password is never logged", "a rule"],
  ["TypeError: password is undefined", "an error"],
  ["login({ password: newPassword as string })", "a variable with its type after it"],
];

for (const [line, what] of QUIET) {
  test(`quiet: ${what}`, () => assert.deepEqual(passwords(line), [], JSON.stringify(line)));
}
