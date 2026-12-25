// Developer secrets with a fixed format: connection strings with a password, tokens in reset and
// sign-in links, private IP addresses, internal hostnames and AWS access keys.
(() => {
  "use strict";

  const {
    trimTrail,
    isPlaceholder,
    linkPasswordBlank,
    linkPasswordStandIn,
    looksRandom,
    looksRandomLetters,
    entropy,
    lastItem,
  } = globalThis.ClotrInternal;

  // ---------- Developer secrets: connection strings, JWTs, internal addresses ----------
  // ── Connection strings ────────────────────────────
  // scheme://user:password@host for any scheme (ssh://, smb://, ldap://, …), matched only when the
  // password looks real. A driver can follow the scheme (SQLAlchemy's postgresql+psycopg2://), and the
  // user name can hold an "@", as in Azure's user@server, typed as is or as user%40server.

  // A scheme is read back from its "://", so a scheme of any length is found and each run is read once.
  // The scheme is a letter, then letters, digits, "+", "." or "-". Its driver (+psycopg2) can hold "_".
  const SCHEME_DRIVER = /\+([a-z][a-z0-9_]{0,23})$/i;
  // A file link or an extension's page names a place on this computer, never a login.
  const NOT_LOGIN_SCHEMES = new Set(["file", "chrome-extension", "moz-extension"]);
  // The database, web, file-transfer and mail schemes the rule began with.
  const FIRST_SCHEMES = new Set([
    "postgres",
    "postgresql",
    "mysql",
    "mariadb",
    "mongodb",
    "redis",
    "rediss",
    "amqp",
    "amqps",
    "mssql",
    "sqlserver",
    "oracle",
    "ftp",
    "sftp",
    "smtp",
    "http",
    "https",
  ]);
  const CONNECTION_USER_END = /[\s:/]/;
  const CONNECTION_PASSWORD_END = /[\s@]/;
  const CONNECTION_HOST_END = /[\s"'<>]/;
  const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|host\.docker\.internal)(?![\w.-])/i;

  // Plain character tests without a regex, since a scheme is read back one character at a time.
  function isAsciiLetter(code) {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  }

  function isWordCharacter(code) {
    return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 95;
  }

  // A letter, a digit or one of + . - _ ("_" only in a driver).
  const SCHEME_MARKS = new Set(["+".charCodeAt(0), ".".charCodeAt(0), "-".charCodeAt(0)]);
  function isSchemeOrDriverCharacter(code) {
    return isWordCharacter(code) || SCHEME_MARKS.has(code);
  }

  // The scheme before the "://" at `slashes`, or null. Like a word boundary, it starts at a letter with no
  // letter, digit or "_" before it, the earliest one in the run and after any "_".
  function schemeBefore(text, slashes) {
    let runStart = slashes;
    while (runStart > 0 && isSchemeOrDriverCharacter(text.charCodeAt(runStart - 1))) runStart--;
    const driver = SCHEME_DRIVER.exec(text.slice(runStart, slashes));
    const nameEnd = driver ? runStart + driver.index : slashes;
    // A "_" belongs only in the driver, so the name starts after the last one.
    let start = nameEnd;
    while (start > runStart && text[start - 1] !== "_") start--;
    for (; start < nameEnd; start++) {
      if (!isAsciiLetter(text.charCodeAt(start))) continue;
      if (start > 0 && isWordCharacter(text.charCodeAt(start - 1))) continue;
      return { index: start, end: slashes + 3, name: text.slice(start, nameEnd) };
    }
    return null;
  }

  // Each scheme in the text, with where it starts, where its "://" ends, and its name without the driver.
  function* connectionSchemes(text) {
    for (let slashes = text.indexOf("://"); slashes >= 0; slashes = text.indexOf("://", slashes + 3)) {
      const scheme = schemeBefore(text, slashes);
      if (scheme) yield scheme;
    }
  }

  // A password typed by hand can hold a space, as in sftp://sam:my pass@files.example.com. Past a space it
  // runs on to the "@" only where it can't be prose: a few words one space apart on one line, none of a
  // link's or a quote's marks, no sentence going on, no port first, and a real host after the "@".
  const SPACED_PASSWORD_LONGEST = 40;
  const SPACED_PASSWORD_WORDS = 4;
  const SPACED_PASSWORD = /^[^\s/?#"'`<>()[\]{}\\@]+(?: [^\s/?#"'`<>()[\]{}\\@]+)+$/;
  const SENTENCE_GOES_ON = /[.,;:!] /;
  const PORT_FIRST = /^\d{1,5}(?!\w)/;
  // A dotted name or address, localhost, an IPv6 address, or one name with a port or path after it.
  // "@sam" alone is someone's handle.
  const SPACED_PASSWORD_HOST = /(?:[a-z\d-]+(?:\.[a-z\d-]+)+|localhost|\[[\da-f:.]+\]|[a-z\d-]+(?=:\d|\/))/iy;

  // For every position, where the next "@" or space is. Passwords can hold slashes, so a failed candidate finds
  // its next "@" here instead of rescanning the text.
  function passwordEndAt(text) {
    const nextEnd = new Int32Array(text.length + 1);
    let end = text.length;
    for (let i = text.length - 1; i >= 0; i--) {
      // Plain ASCII without a regex: "@", or a space, tab or line break (\s's ASCII members, 9 to 13 and 32).
      const code = text.charCodeAt(i);
      const isEnd =
        code < 128 ? code === 64 || code === 32 || (code >= 9 && code <= 13) : CONNECTION_PASSWORD_END.test(text[i]);
      if (isEnd) end = i;
      nextEnd[i] = end;
    }
    nextEnd[text.length] = text.length;
    return nextEnd;
  }

  // Past 4 words or 40 characters, a password is read only as a passphrase, the way one is read after
  // a password label: 3 to 6 words of 3 to 12 letters, no everyday word, at most one describing word.
  const PASSPHRASE_LONGEST = 6 * 12 + 5;
  const PASSPHRASE_WORDS = /^\p{L}{3,12}(?: \p{L}{3,12}){2,5}$/u;

  function linkPassphrase(password) {
    if (!PASSPHRASE_WORDS.test(password)) return false;
    // The passphrase reader's word lists load after this file, so they're looked up here, not at load.
    const everydayWords = globalThis.ClotrInternal.EVERYDAY_WORDS;
    const describingWords = globalThis.ClotrInternal.NOT_A_SECRET;
    const words = password.toLowerCase().split(" ");
    if (words.some((word) => everydayWords.has(word))) return false;
    return words.filter((word) => describingWords.has(word)).length <= 1;
  }

  // Where a password with a space ends: the "@" after it, or -1 when the run isn't a password.
  function spacedPasswordEnd(text, passwordStart) {
    const nearby = text.slice(passwordStart, passwordStart + PASSPHRASE_LONGEST + 1);
    const at = nearby.indexOf("@");
    if (at < 0) return -1;
    const password = nearby.slice(0, at);
    if (!SPACED_PASSWORD.test(password)) return -1;
    const fewWords = at <= SPACED_PASSWORD_LONGEST && password.split(" ").length <= SPACED_PASSWORD_WORDS;
    if (!fewWords && !linkPassphrase(password)) return -1;
    if (SENTENCE_GOES_ON.test(password) || PORT_FIRST.test(password)) return -1;
    SPACED_PASSWORD_HOST.lastIndex = passwordStart + at + 1;
    if (!SPACED_PASSWORD_HOST.test(text)) return -1;
    return passwordStart + at;
  }

  // A user name is read up to its first colon, so in http://[::1]:5173/@vite/client it's "[", the start of
  // the address.
  const IPV6_START = /^\[[\da-f]{0,4}$/i;
  const IPV6_REST = /^[\da-f:.]+(?:%[\w.-]+)?\]/i;
  // http://localhost:5173/@vite/client is a host, its port and a path. The host is localhost, or a name or
  // address with a dot. A path, a query, a fragment or the link's closing quote comes right after the port.
  // A letter or digit after the quote makes it part of a password: jane.smith:2026'Summer!@files.example.org.
  const WEB_SCHEMES = new Set(["http", "https"]);
  const WEB_HOST = /^(?:localhost|[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+)$/iu;
  const WEB_PORT = /^\d{1,5}(?:[/?#]|\\?["'](?![\p{L}\p{N}]))/u;

  function isWebHostAndPort(scheme, user, password) {
    return WEB_SCHEMES.has(scheme) && WEB_PORT.test(password) && WEB_HOST.test(user);
  }

  // Whether the part between the colon and the "@" is a password at all.
  function isLogin(scheme, user, password) {
    // With an "@" in the user name, "https://me@host:8080/a@b" is a host and port, not a password.
    if (user.includes("@") && /^\d{1,5}(?:\/|$)/.test(password)) return false;
    if (IPV6_START.test(user) && IPV6_REST.test(password)) return false;
    if (isWebHostAndPort(scheme, user, password)) return false;
    if (FIRST_SCHEMES.has(scheme)) return true;
    // Past the first schemes, a port or a path can sit there instead. "svn://host:3690/trunk@1234" is
    // a revision, "ssh://deploy@host:/srv/@acme/ui" a folder, "git+ssh://git@host:acme/app.git@v1" a tag.
    if (/^\d{0,5}\//.test(password)) return false;
    return !/^(?:git|hg)@/i.test(user);
  }

  function connectionLooksReal(user, password, host) {
    // A database's out-of-the-box login on this machine, like postgres:postgres@localhost in a docker-compose file,
    // opens nothing anyone else can reach. The same login on another host does.
    const sameAsUser = user.length > 0 && user.toLowerCase() === password.toLowerCase();
    if (sameAsUser && LOOPBACK_HOST.test(host)) return false;
    return !linkPasswordStandIn(password);
  }

  // Every scheme://user:password@host in the text that is a login, a stand-in password's too: where it
  // starts and ends, the "@" that ends its password, and whether it looks real.
  function linkLogins(text) {
    const schemes = connectionSchemes(text);
    const firstScheme = schemes.next();
    if (firstScheme.done || text.indexOf("@") < 0) return [];
    const nextPasswordEnd = passwordEndAt(text);
    const logins = [];
    // Only a real login skips the links inside it, since its match covers them.
    // A link that isn't a login, like ws://host:8080/ws, or a stand-in login, like
    // postgres://user:password@localhost, leaves the rest of its run to be read,
    // so a database link right after it in compact JSON or a comma list is found.
    let afterMatch = 0;
    // Where the last host scan began and stopped. Every start inside that run ends at the same place, so links
    // that aren't logins, side by side, don't each rescan the rest of a long run.
    let hostRunStart = -1;
    let hostRunEnd = -1;
    for (let current = firstScheme; !current.done; current = schemes.next()) {
      const scheme = current.value;
      if (scheme.index < afterMatch) continue;
      const schemeName = scheme.name.toLowerCase();
      if (NOT_LOGIN_SCHEMES.has(schemeName)) continue;
      const userStart = scheme.end;
      let colon = userStart;
      while (colon < text.length && !CONNECTION_USER_END.test(text[colon])) colon++;
      if (text[colon] !== ":") continue;

      const passwordStart = colon + 1;
      let at = nextPasswordEnd[passwordStart];
      if (at === passwordStart) continue;
      if (text[at] === " ") at = spacedPasswordEnd(text, passwordStart);
      if (at < 0 || text[at] !== "@") continue;
      const hostStart = at + 1;
      if (hostStart === text.length || CONNECTION_HOST_END.test(text[hostStart])) continue;
      if (hostStart < hostRunStart || hostStart >= hostRunEnd) {
        hostRunStart = hostStart;
        hostRunEnd = hostStart + 1;
        while (hostRunEnd < text.length && !CONNECTION_HOST_END.test(text[hostRunEnd])) hostRunEnd++;
      }
      const end = hostRunEnd;

      const user = text.slice(userStart, colon);
      const password = text.slice(passwordStart, at);
      if (!isLogin(schemeName, user, password)) continue;
      const host = text.slice(hostStart, end);
      const real = connectionLooksReal(user, password, host);
      if (real) afterMatch = end;
      logins.push({ start: scheme.index, end, at, user, password, host, real });
    }
    return logins;
  }

  function findConnectionStrings(text) {
    const found = [];
    for (const login of linkLogins(text)) {
      if (!login.real) continue;
      found.push(trimTrail(text.slice(login.start, login.end), /[.,;)\]]/));
    }
    return found;
  }

  // Where each link login's password ends. The email reading skips an address whose "@" is one of these:
  // "sunshine9@server.example.com" in ssh://sam:sunshine9@server.example.com is a password and a host.
  // A blank like $DB_PASS isn't read as a password at all, so its "@" is left to the email reading.
  function linkPasswordEnds(text) {
    const readAsPasswords = linkLogins(text).filter((login) => !linkPasswordBlank(login.password));
    return new Set(readAsPasswords.map((login) => login.at));
  }

  // ── JWTs ──────────────────────────────────────────
  // header.payload.signature, where both JSON parts are base64url and start with "eyJ".
  const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/g;

  // ── Private IP addresses ──────────────────────────
  // The private ranges 10/8, 172.16/12 and 192.168/16, but not inside a longer dotted number.
  const IP_RE = /(?<![\d.])(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}(?![\d.]*\d)/g;
  // A version, firmware or build number is dotted the same way: "Firmware 10.5.14.31", "upgrade from 10.2.3.4",
  // "v10.1.2.3". The version word has to be right before the number, or an upgrade word and "from" or "to" a
  // package name back. "the new version is up on 10.2.3.4" and "build server at 10.2.3.4" are still servers.
  const VERSION_WORDS = String.raw`version|ver|firmware|fw|build|release[ds]?|rev|revision|kernel|sdk`;
  const UPGRADE_WORDS = String.raw`upgrade[ds]?|upgrading|downgrade[ds]?|bump(?:ed|s|ing)?`;
  const VERSION_BEFORE_RE = new RegExp(
    String.raw`(?:(?<![\p{L}])(?:${VERSION_WORDS})(?:\s+(?:is|was|number|no\.?))?` +
      // "upgrade from", "bumped openssl to"
      String.raw`|(?<![\p{L}])(?:${UPGRADE_WORDS})(?:\s+[^\s\d]\S{0,40})?\s+(?:from|to))[\s:=#[(]*v?$`,
    "iu",
  );

  function findInternalIPs(text) {
    const found = [];
    let versionEnd = -1;
    for (const match of text.matchAll(IP_RE)) {
      if (!match[0].split(".").every((octet) => Number(octet) <= 255)) continue;
      const before = text.slice(Math.max(0, match.index - 60), match.index);
      // The "to" side of "from 10.2.3.4 to 10.2.3.5" is a version too.
      const versionTo = versionEnd >= 0 && /^\s*(?:to|->|→|=>)\s*v?$/i.test(text.slice(versionEnd, match.index));
      const versionLike = /(?<![\p{L}])v$/iu.test(before) || VERSION_BEFORE_RE.test(before) || versionTo;
      if (versionLike) {
        versionEnd = match.index + match[0].length;
        continue;
      }
      found.push(match[0]);
    }
    return found;
  }

  // ── Internal hostnames ────────────────────────────
  // Hostnames on internal-only domains, like build-01.corp, printer.local or api.internal.
  const HOST_LABEL = String.raw`[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?`;
  const INTERNAL_ENDINGS = String.raw`internal|corp|local|lan|intranet|localdomain|home\.arpa`;
  const HOST_RE = new RegExp(String.raw`\b(?:${HOST_LABEL}\.){1,8}(?:${INTERNAL_ENDINGS})\b(?![.-]?\w)`, "gi");
  // Code reads like an internal hostname too. These aren't hosts: an import or namespace
  // (kotlinx.coroutines.internal, Microsoft.AspNetCore.Internal), a member in code (this.internal, node.local = true),
  // a Django settings.local module, and the names Docker and Kubernetes give every install
  // (host.docker.internal, redis.default.svc.cluster.local).
  const PLATFORM_HOST =
    /^(?:(?:host|gateway|kubernetes)\.docker\.internal|.*\.cluster\.local|(?:\w+\.)?settings\.local)$/i;
  // An extension's storage area and Python's threading.local. Spelled out, since nas.storage.local is a host.
  const CODE_STORAGE = /^(?:(?:chrome|browser)\.storage|threading)\.local$/i;
  const CODE_LINE = /(?:^|\n)\s*(?:import|from|using|package|namespace|@import|#include)\s[^\n]*$/;
  const REVERSE_DNS_START = /^(?:com|org|net|io|dev|co|me|uk|de|kotlinx|kotlin|java|javax|android|androidx|jakarta)$/i;
  const MEMBER_OWNER =
    /^(?:this|self|spec|node|t|e|n|r|o|s|ctx|props|state|module|exports|window|document|opts|options|cfg|config)$/;
  const MEMBER_ALWAYS = /^(?:this|self)$/;

  // "spec.local" read or set in code: `if(spec.local)`, `node.local = true`, `return opts.local;`.
  function memberUseInCode(owner, before, after) {
    if (MEMBER_ALWAYS.test(owner)) return true;
    if (/^\s*(?:=(?!=)|[);?,}\]&|])/.test(after)) return true;
    return /(?:[(!]|\b(?:return|if|typeof))\s*$/.test(before);
  }

  // A settings file, like .env.local, .env.development.local or .env.internal. Its dot starts the file name,
  // where the dot in *.env.acme.corp goes on with a host. A longer name that doesn't end in .local is a
  // domain, as in a cookie's Domain=.env.acme.corp.
  const ENV_FILE_NAME = /^env\.(?:[a-z\d-]+|.+\.local)$/i;
  const BEFORE_FILE_NAME = /[\s"'`“‘/\\([{=:,;|!+-]/;

  function isEnvFile(text, at, name) {
    if (text[at - 1] !== "." || !ENV_FILE_NAME.test(name)) return false;
    return at === 1 || BEFORE_FILE_NAME.test(text[at - 2]);
  }

  function isCodeHostname(text, at, host) {
    if (PLATFORM_HOST.test(host) || CODE_STORAGE.test(host)) return true;
    if (isEnvFile(text, at, host)) return true;
    const labels = host.split(".");
    // camelCase or a capitalised last part, as in Microsoft.AspNetCore.Internal.
    if (labels.some((part) => /[a-z][A-Z]/.test(part))) return true;
    if (/^[A-Z][a-z]+$/.test(lastItem(labels))) return true;
    if (labels.length >= 3 && REVERSE_DNS_START.test(labels[0])) return true;
    const before = text.slice(Math.max(0, at - 200), at);
    if (CODE_LINE.test(before)) return true;
    if (labels.length !== 2 || !MEMBER_OWNER.test(labels[0])) return false;
    const after = text.slice(at + host.length, at + host.length + 3);
    return memberUseInCode(labels[0], before, after);
  }

  function findInternalHosts(text) {
    return [...text.matchAll(HOST_RE)]
      .filter((match) => !isCodeHostname(text, match.index, match[0]))
      .map((match) => match[0]);
  }

  // ── AWS access keys ───────────────────────────────
  // An AWS secret access key only has a recognisable shape beside its access key ID.
  const AWS_PAIR_DISTANCE = 200;
  const AWS_ACCESS_ID_RE = /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g;
  const AWS_PAIRED_ID_RE = /\bAWS_ACCESS_KEY_ID\s*=\s*((?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16})\b/g;
  const AWS_SECRET_LABELLED_RE = /\bAWS_SECRET_ACCESS_KEY\s*=\s*["']?([A-Za-z0-9/+=]{40})["']?(?![A-Za-z0-9/+=])/g;
  const AWS_SECRET_SHAPE_RE = /(?<![A-Za-z0-9/+=])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/g;

  function findAwsAccessKeys(text) {
    const readable = text.replace(/\\(["\\])/g, "$1");
    const accessIds = [...readable.matchAll(AWS_ACCESS_ID_RE)];
    const pairedIds = [...readable.matchAll(AWS_PAIRED_ID_RE)];
    const found = accessIds.map((match) => match[0]);

    // Both come in the order they're written, so the first ID close enough before a secret only moves forward.
    let nextPaired = 0;
    for (const secret of readable.matchAll(AWS_SECRET_LABELLED_RE)) {
      const from = secret.index - AWS_PAIR_DISTANCE;
      while (nextPaired < pairedIds.length && pairedIds[nextPaired].index < from) nextPaired++;
      const near = pairedIds[nextPaired]?.index <= secret.index + AWS_PAIR_DISTANCE;
      if (near && !isPlaceholder(secret[1]) && looksRandom(secret[1])) found.push(secret[1]);
    }

    // People paste both halves together, and the secret often has no label: "access key AKIA… and secret key" with
    // the secret on the next line, the two side by side, or a table row under the ID. A 40-character value of mixed
    // case and digits a few lines from an access key ID is that secret. One that's all hex is a commit or a
    // checksum, and looksRandom leaves those out.
    if (accessIds.length) {
      let nextId = 0;
      for (const secret of readable.matchAll(AWS_SECRET_SHAPE_RE)) {
        const from = secret.index - AWS_PAIR_DISTANCE;
        while (nextId < accessIds.length && accessIds[nextId].index < from) nextId++;
        const near = accessIds[nextId]?.index <= secret.index + AWS_PAIR_DISTANCE;
        if (near && looksRandom(secret[0]) && !isPlaceholder(secret[0])) found.push(secret[0]);
      }
    }
    return [...new Set(found)];
  }

  // ── Tokens in reset and sign-in links ─────────────
  // Anyone holding a reset, verify or sign-in link can use it, so its token is a secret wherever the
  // link sits: in brackets, quotes, Markdown or JSON, on its own line, or long. A value is a token only
  // where such a link keeps one: right after a path part that names the link's job, or under a token's
  // or a code's name in the query.

  // A plain, bounded class, so a long link costs one pass.
  const ACCOUNT_LINK = /\bhttps?:\/\/[^\s"'<>`]+/gi;
  // Words that name a one-time link's job: reset, verify, confirm, activate, a magic link.
  const ONE_TIME_WORD =
    /^(?:reset|password|passwd|pwd|recover|recovery|forgot|verify|verification|confirm|confirmation|activate|activation|magic|unlock|magiclink)$/;
  // Words that name a sign-in page. A bare log is one only before in or on, as in log-in or /log/in/,
  // so a /log/ page of commits or builds names no job.
  const SIGN_IN_WORD = /^(?:login|logon|signin|sign|in|auth|sso)$/;
  const LOG_WORD = /^log$/i;
  const LOG_END = /^(?:in|on)$/i;
  // Words that only fill out a job's name, like email in verify-email or php in wp-login.php.
  const FILLER_WORD = /^(?:email|account|accounts|user|users|link|new|set|change|edit|wp|php|aspx|html?|action)$/;
  // Words that name an invite, an order, a shop page or a public certificate or badge. Those links are
  // meant to be shared.
  const NOT_ACCOUNT_WORDS = [
    "invite|invites|invitation|invitations|shared|order|orders|checkout|cart",
    "certificate|certificates|cert|certs|credential|badge|badges|accomplishment|accomplishments|diploma",
  ];
  const NOT_ACCOUNT_WORD = new RegExp(`^(?:${NOT_ACCOUNT_WORDS.join("|")})$`);
  // A verify page's printed code: capitals and digits, short enough to type, like a certificate's id.
  // An emailed token is longer or has lower case.
  const VERIFY_PART = /^(?:verify|verification)$/i;
  const PRINTED_CODE = /^[A-Z\d]{12,16}$/;
  // The query names a token or a one-time code goes under. These count on any link.
  const CODE_NAME = /^(?:\w*token|otp|oob_?code|(?:auth|verification|verify|reset|login)_?code)$/i;
  // A bare code or ticket is a sign-in code only on a sign-in, callback or one-time page.
  // On a shop, referral, join or tracking link it's a promo or join code people share on purpose.
  const BARE_CODE_NAME = /^(?:code|ticket)$/i;
  // Path words that name where an OAuth, OpenID or CAS sign-in hands back its code or ticket.
  const CODE_PAGE_WORD = /^(?:oauth2?|callback|authorize|authorization|oidc|openid|cas|saml)$/;
  // Short names that count only on a reset, verify or sign-in link. t and k only on a one-time link, since a
  // login page's t= is often a cache-buster.
  const SHORT_NAME = /^(?:key|signature)$/i;
  const LETTER_NAME = /^(?:k|t)$/i;
  // Page and sync cursors: pageToken, nextPageToken, syncToken. They name the next page of a list.
  const CURSOR_NAME = /page|next|prev|sync|continu|cursor|pagination|marker|offset|scroll/i;
  // A short link's part for a reset, as in /r/<token>, and a sign-in word in the line before it. Share
  // links' /s/ and /t/ aren't sign-in links.
  const SHORT_LINK_PART = /^(?:r|rp|pr|pw)$/i;
  // Reddit's own hosts, where /r/<name> is a subreddit.
  const SUBREDDIT_HOST = /(?:^|\.)reddit\.com$|^redd\.it$/i;
  const SUBREDDIT_PART = /^r$/i;
  const SIGN_IN_BEFORE = /(?:passw(?:or)?d|reset|verify|confirm|sign(?:-| )?in|log(?:-| )?in)[^\n]{0,80}$/i;
  // A hash's name, as in /verify/sha256/<hash>. The value after it is a checksum.
  const HASH_NAME = /^(?:sha\d*|md\d|blake\d*\w*|crc\d*)$/i;
  // A cheap first look: a part with none of these holds no job word.
  const JOB_HINT =
    /reset|passw|pwd|recover|forgot|verif|confirm|activat|magic|unlock|log|sign|auth|sso|invit|order|shared|checkout|cart|cert|credential|badge|accomplish|diploma/i;
  // An id or a token in a path: a long part with a digit, or a run of digits.
  const ID_LIKE = /^(?=[^/]*\d)[^/]{8,}$|^\d{5,}$/;
  // A file name's end, like .js or .png. A value with one is a file.
  const FILE_END = /\.[a-z][a-z\d]{1,4}$/;
  // A word in a slug, like reset or How in 3600-How-to-reset.
  const SLUG_WORD = /^[A-Z]?[a-z]{3,}$/;
  // A blank for a template, or the doc's own stand-in, like {code}, <token>, ${TOKEN} or %s.
  const TEMPLATE_MARK = /[<>{}$%[\]]/;

  // Whether a value reads as a made token: long and mixed, not words, ids or a template's blank.
  function looksLikeLinkToken(value) {
    const body = value.replace(/%[0-9a-f]{2}/gi, "").replace(/=+$/, "");
    if (body.length < 8 || body.length > 512) return false;
    if (TEMPLATE_MARK.test(value.replace(/%[0-9a-f]{2}/gi, "")) || isPlaceholder(value)) return false;
    const parts = body.split(/[-_.~+/]/);
    if (parts.some((part) => SLUG_WORD.test(part))) return false;
    // Letters alone are a token only when long and mixed, so YOUR_CODE and AUTHORIZATION_CODE stay blanks.
    const mixedCase = /[a-z]/.test(body) && /[A-Z]/.test(body);
    if (!/\d/.test(body)) {
      return body.length >= 16 && mixedCase && looksRandomLetters(body);
    }
    if (!/[a-z]/i.test(body)) return false;
    const longestPart = Math.max(...parts.map((part) => part.length));
    if (longestPart >= 12) return entropy(body.replace(/[-_.~+/]/g, "")) >= 3;
    // A short token needs both cases and a digit, so a date or ios_v5_12 stays an id.
    return mixedCase;
  }

  // The words of a path part: split on - _ . and camelCase, in lower case.
  function partWords(part) {
    return part
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[-_. ]+/)
      .filter(Boolean);
  }

  // What job a path part names: "one-time", "sign-in", "not-account" or "". The whole part has to be job
  // words, so a user called magicmonkey or a file called Login-Flow names no job.
  function partJob(part) {
    if (!JOB_HINT.test(part)) return "";
    const words = partWords(part);
    if (words.some((word) => NOT_ACCOUNT_WORD.test(word))) return "not-account";
    let job = "";
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      if (ONE_TIME_WORD.test(word)) job = "one-time";
      else if (SIGN_IN_WORD.test(word)) job = job || "sign-in";
      else if (LOG_WORD.test(word) && LOG_END.test(words[i + 1] || "")) {
        job = job || "sign-in";
        i++;
      } else if (!FILLER_WORD.test(word)) return "";
    }
    return job;
  }

  // The jobs of a link's path parts. A part after an id or a token is a title, like a file's name after
  // its id, so it names no job.
  function pathJobs(parts) {
    const jobs = [];
    let afterId = false;
    for (let i = 0; i < parts.length; i++) {
      if (afterId) jobs.push("");
      else if (logInPart(parts, i)) jobs.push("sign-in");
      else jobs.push(partJob(parts[i]));
      if (ID_LIKE.test(parts[i])) afterId = true;
    }
    return jobs;
  }

  // Whether a path part is half of /log/in/ or /log/on/, which name a sign-in page together.
  function logInPart(parts, i) {
    if (LOG_WORD.test(parts[i])) return LOG_END.test(parts[i + 1] || "");
    return LOG_END.test(parts[i]) && LOG_WORD.test(parts[i - 1] || "");
  }

  // A path part between the job's name and the token, like MQ in /reset/MQ/<token>. It's an id,
  // never a plain word or a hash's name.
  function idBetween(part) {
    return part.length > 0 && !/^[a-z]+$/.test(part) && !HASH_NAME.test(part);
  }

  // The token in a link's path: its last part, right after a part that names the job, or one id after it.
  function pathTokens(parts, jobs) {
    const last = parts.length - 1;
    if (last < 1) return [];
    const value = parts[last];
    if (FILE_END.test(value)) return [];
    const afterJob = jobs[last - 1] === "one-time" || jobs[last - 1] === "sign-in";
    const afterId = last >= 2 && (jobs[last - 2] === "one-time" || jobs[last - 2] === "sign-in");
    if (!afterJob && !(afterId && idBetween(parts[last - 1]))) return [];
    // A certificate's verify page, like /verify/<code>, shows a public record.
    const jobPart = afterJob ? parts[last - 1] : parts[last - 2];
    if (VERIFY_PART.test(jobPart) && PRINTED_CODE.test(value)) return [];
    return looksLikeLinkToken(value) ? [value] : [];
  }

  // Whether a two-part link is a subreddit, like reddit.com/r/1Password.
  function isSubreddit(parts, host) {
    return SUBREDDIT_PART.test(parts[0]) && SUBREDDIT_HOST.test(host);
  }

  // The token in a short link like /r/<token>, when the line before the link talks about signing in.
  function shortLinkToken(parts, host, text, linkStart) {
    if (parts.length !== 2 || !SHORT_LINK_PART.test(parts[0])) return [];
    if (isSubreddit(parts, host)) return [];
    const lineBefore = text.slice(Math.max(0, linkStart - 100), linkStart);
    if (!SIGN_IN_BEFORE.test(lineBefore)) return [];
    return looksLikeLinkToken(parts[1]) ? [parts[1]] : [];
  }

  // Whether a path part is a page an OAuth, OpenID or CAS sign-in returns to, like /oauth2/callback.
  function namesCodePage(part) {
    return partWords(part).some((word) => CODE_PAGE_WORD.test(word));
  }

  // Whether a host's first name is a sign-in service's, like login.example.com or sso.example.com.
  function signInHost(host) {
    const first = host.slice(0, host.indexOf(".")).toLowerCase();
    return SIGN_IN_WORD.test(first) || CODE_PAGE_WORD.test(first);
  }

  // The strongest job a link's path names: a one-time link over a sign-in page.
  function strongestJob(jobs) {
    if (jobs.includes("one-time")) return "one-time";
    if (jobs.includes("sign-in")) return "sign-in";
    return "";
  }

  // Whether a query name can hold a token, given the strongest job the link's path names.
  function tokenName(name, job, codePage) {
    if (CURSOR_NAME.test(name)) return false;
    if (CODE_NAME.test(name)) return true;
    if (BARE_CODE_NAME.test(name)) return job !== "" || codePage;
    if (SHORT_NAME.test(name)) return job !== "";
    if (LETTER_NAME.test(name)) return job === "one-time";
    return false;
  }

  // The tokens under a token's or a code's name in a link's query or its #fragment.
  function queryTokens(pairs, job, codePage) {
    const found = [];
    for (const pair of pairs) {
      const equals = pair.indexOf("=");
      if (equals <= 0) continue;
      const name = pair.slice(0, equals);
      const value = pair.slice(equals + 1);
      if (tokenName(name, job, codePage) && looksLikeLinkToken(value)) found.push(value);
    }
    return found;
  }

  function findLinkTokens(text) {
    if (text.indexOf("://") < 0) return [];
    const found = [];
    for (const match of text.matchAll(ACCOUNT_LINK)) {
      const link = trimTrail(match[0], /[).,;:!?\]}*_]/);
      const pathStart = link.indexOf("/", link.indexOf("//") + 2);
      if (pathStart < 0) continue;
      const host = link.slice(link.indexOf("//") + 2, pathStart);
      const rest = link.slice(pathStart + 1);
      const queryStart = rest.search(/[?#]/);
      const path = queryStart < 0 ? rest : rest.slice(0, queryStart);
      const query = queryStart < 0 ? "" : rest.slice(queryStart + 1);
      // A #/route/ in a single-page app's link is part of its path.
      const routeParts = query.startsWith("/") ? query.split(/[/?&]/) : [];
      const parts = path.split("/").concat(routeParts).filter(Boolean);
      const jobs = pathJobs(parts);
      // An invite or an order page is meant to be shared, so it holds no sign-in token.
      if (jobs.includes("not-account")) continue;
      // Appended one at a time, since a spread list of any length could overflow the stack.
      const tokens = pathTokens(parts, jobs).concat(shortLinkToken(parts, host, text, match.index));
      for (const token of tokens) found.push(token);
      if (!query) continue;
      const codePage = parts.some(namesCodePage) || signInHost(host);
      for (const token of queryTokens(query.split(/[&#?;]/), strongestJob(jobs), codePage)) found.push(token);
    }
    return [...new Set(found)];
  }

  globalThis.ClotrInternal = {
    ...globalThis.ClotrInternal,
    findConnectionStrings,
    findLinkTokens,
    linkPasswordEnds,
    JWT_RE,
    findInternalIPs,
    findInternalHosts,
    findAwsAccessKeys,
  };
})();
