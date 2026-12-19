// Developer credentials found by their provider's own shape, and the stand-ins after a key's prefix that stay quiet.
// Each topic has its own block below, so its helpers keep their short names.
"use strict";

const { COUNTED, meter, assertCounted } = require("../work-child.js");
const work = meter(); // before the engine, so the meter counts its steps
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");

// ---------- Provider tokens ----------
// Developer credentials found by their provider's own shape, with no label in front: bare, inside a sentence and
// after a label. Every value is built here from a seeded generator, so none is a working credential.
{
  const { bestOfPair, grewMoreThan } = require("../timing.js");
  const { MARKERS, contextUnits } = require("../service-token-units.js");

  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;

  // { kind: [matches] }
  function detect(text) {
    return Object.fromEntries(Clotr.detect(text).map((r) => [r.id, r.matches]));
  }

  let seed = 20261101;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const UP = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const LOW = "abcdefghijklmnopqrstuvwxyz";
  const DIG = "0123456789";
  const HEX = "0123456789abcdef";
  const ALNUM = UP + LOW + DIG;
  const URLSAFE = `${ALNUM}-_`;
  // A random string; the first and last characters come from the letters and digits of the set, so a value never
  // starts or ends on a separator.
  function random(set, n) {
    const ends = set.replace(/[^A-Za-z0-9]/g, "") || set;
    let s = "";
    for (let i = 0; i < n; i++) {
      const from = i === 0 || i === n - 1 ? ends : set;
      s += from[Math.floor(rnd() * from.length)];
    }
    return s;
  }
  // The same length and characters as a real body, but spelled out of words, the way a doc or a variable name is.
  function wordy(set, n) {
    let word = "TokenValueGoesHere";
    if (set === HEX) word = "deadbeefcafe";
    else if (set === DIG) word = "20261101";
    else if (!/[A-Z]/.test(set)) word = "tokenvaluegoeshere";
    else if (!/[a-z]/.test(set)) word = "TOKENVALUEGOESHERE";
    return word.repeat(Math.ceil(n / word.length)).slice(0, n);
  }
  const uuid = (g) => [8, 4, 4, 4, 12].map((n) => g(HEX, n)).join("-");

  // Where Cover it leaves a 12-character run of the token in the text, as an offset into the token, so a failure
  // never prints the value.
  function leftover(token, text) {
    const out = Clotr.redact(text, Clotr.detect(text));
    for (let i = 0; i + 12 <= token.length; i++) if (out.includes(token.slice(i, i + 12))) return `from ${i}`;
    return "";
  }

  const credentialKinds = (text) =>
    Clotr.detect(text)
      .filter((r) => r.group === "credentials")
      .map((r) => r.id);

  // [provider, make(gen) → token, placeholder written the way a doc or a template writes it]
  const PROVIDERS = [
    ["Google OAuth client secret", (g) => `GOCSPX-${g(URLSAFE, 28)}`, "GOCSPX-your_client_secret_here"],
    ["Google OAuth access token", (g) => `ya29.${g(URLSAFE, 160)}`, "ya29.your_access_token_here"],
    ["Google OAuth refresh token", (g) => `1//0${g(URLSAFE, 99)}`, "1//0your_refresh_token_here"],
    [
      "Microsoft Entra client secret",
      (g) => `${g(ALNUM, 3)}8Q~${g(`${ALNUM}_~.-`, 34)}`,
      "abc8Q~your_client_secret_value_goes_here",
    ],
    [
      "Azure DevOps token",
      (g) => `${g(ALNUM, 76)}AZDO${g(ALNUM, 4)}`,
      `your_azure_devops_token_here${"x".repeat(48)}AZDOxxxx`,
    ],
    [
      "Azure Container Registry password",
      (g) => `${g(ALNUM, 42)}+ACR${g(ALNUM, 6)}`,
      `your_registry_password+ACRxxxxxx`,
    ],
    ["Supabase access token", (g) => `sbp_${g(HEX, 40)}`, "sbp_your_access_token_here"],
    ["LangSmith key", (g) => `lsv2_pt_${g(HEX, 32)}_${g(HEX, 10)}`, "lsv2_pt_your_api_key_here"],
    ["Langfuse secret key", (g) => `sk-lf-${uuid(g)}`, ["sk", "lf", "your", "secret", "key", "here"].join("-")],
    ["Pinecone key", (g) => `pcsk_${g(ALNUM, 6)}_${g(ALNUM, 63)}`, "pcsk_your_api_key_here"],
    ["Docker Hub token", (g) => `dckr_pat_${g(URLSAFE, 27)}`, "dckr_pat_your_token_here"],
    ["Docker Hub organization token", (g) => `dckr_oat_${g(URLSAFE, 32)}`, "dckr_oat_your_token_here"],
    ["Notion token", (g) => `ntn_${g(DIG, 11)}${g(ALNUM, 35)}`, "ntn_your_integration_token_here"],
    ["Notion legacy token", (g) => `secret_${g(ALNUM, 43)}`, "secret_your_integration_token_here"],
    ["Airtable token", (g) => `pat${g(ALNUM, 14)}.${g(HEX, 64)}`, "patYourTokenHere.your_token_here"],
    ["Bitbucket app password", (g) => `ATBB${g(ALNUM, 32)}`, "ATBByour_app_password_here"],
    ["Bitbucket Data Center token", (g) => `BBDC-${g(`${ALNUM}+`, 44)}`, "BBDC-your-token-here"],
    [
      "Terraform Cloud token",
      (g) => `${g(ALNUM, 14)}.atlasv1.${g(ALNUM, 67)}`,
      "xxxxxxxxxxxxxx.atlasv1.your_token_here",
    ],
    ["Doppler personal token", (g) => `dp.pt.${g(ALNUM, 43)}`, "dp.pt.your_token_here"],
    ["Doppler service token", (g) => `dp.st.prd.${g(ALNUM, 40)}`, "dp.st.prd.your_token_here"],
    ["TestPyPI token", (g) => `pypi-AgENdGVzdC5weXBpLm9yZw${g(URLSAFE, 120)}`, "pypi-your_api_token_here"],
    [
      "Discord bot token for a newer bot",
      (g) => `OT${g(ALNUM, 24)}.${g(URLSAFE, 6)}.${g(URLSAFE, 38)}`,
      "OTyour_bot_token_here.xxxxxx.yyyyyy",
    ],
    ["Fireworks key", (g) => `fw_${g(ALNUM, 24)}`, "fw_your_api_key_here"],
    ["Square access token", (g) => `EAAA${g(URLSAFE, 60)}`, "EAAAyour_access_token_here"],
    ["Square application secret", (g) => `sq0csp-${g(URLSAFE, 43)}`, "sq0csp-your_application_secret_here"],
    ["Square legacy access token", (g) => `sq0atp-${g(URLSAFE, 22)}`, "sq0atp-your_access_token"],
    [
      "Braintree access token",
      (g) => `access_token$production$${g(LOW + DIG, 16)}$${g(HEX, 32)}`,
      "access_token$production$your_merchant_id$your_token",
    ],
    ["Facebook access token", (g) => `EAAG${g(ALNUM, 180)}`, "EAAGyour_access_token_here"],
    ["Dropbox token", (g) => `sl.${g(URLSAFE, 135)}`, "sl.your_access_token_here"],
    ["Mapbox secret token", (g) => `sk.eyJ1Ijoi${g(ALNUM, 60)}.${g(URLSAFE, 22)}`, "sk.your_secret_token_here"],
    ["Contentful token", (g) => `CFPAT-${g(URLSAFE, 43)}`, "CFPAT-your_token_here"],
    ["New Relic user key", (g) => `NRAK-${g(UP + DIG, 27)}`, "NRAK-YOUR_API_KEY_HERE"],
    ["Neon key", (g) => `napi_${g(LOW + DIG, 64)}`, "napi_your_api_key_here"],
    ["PlanetScale token", (g) => `pscale_tkn_${g(`${ALNUM}_`, 43)}`, "pscale_tkn_your_service_token_here"],
    ["Figma token", (g) => `figd_${g(URLSAFE, 40)}`, "figd_your_personal_token_here"],
    ["Buildkite token", (g) => `bkua_${g(LOW + DIG, 40)}`, "bkua_your_api_token_here"],
    ["Typeform token", (g) => `tfp_${g(ALNUM, 44)}_${g(ALNUM, 14)}`, "tfp_your_personal_token_here"],
    ["Prefect key", (g) => `pnu_${g(ALNUM, 36)}`, "pnu_your_api_key_here"],
    ["ReadMe key", (g) => `rdme_${g(LOW + DIG, 70)}`, "rdme_your_api_key_here"],
    ["Dynatrace token", (g) => `dt0c01.${g(UP + DIG, 24)}.${g(UP + DIG, 64)}`, "dt0c01.YOUR_TOKEN_ID.YOUR_SECRET"],
    ["EasyPost key", (g) => `EZAK${g(ALNUM, 54)}`, "EZAKyour_api_key_here"],
    ["Frame.io token", (g) => `fio-u-${g(URLSAFE, 64)}`, "fio-u-your_developer_token_here"],
    ["Infracost key", (g) => `ico-${g(ALNUM, 32)}`, "ico-your_api_key_here"],
    ["Brevo key", (g) => `xkeysib-${g(HEX, 64)}-${g(ALNUM, 16)}`, "xkeysib-your_api_key_here"],
    ["Shippo token", (g) => `shippo_live_${g(HEX, 40)}`, "shippo_live_your_api_token_here"],
    ["Duffel token", (g) => `duffel_live_${g(URLSAFE, 43)}`, "duffel_live_your_access_token_here"],
    ["Artifactory key", (g) => `AKCp${g(ALNUM, 69)}`, "AKCpyour_api_key_here"],
    ["Artifactory reference token", (g) => `cmVmd${g(ALNUM, 59)}`, "cmVmdyour_reference_token"],
    ["Alibaba Cloud key ID", (g) => `LTAI${g(ALNUM, 20)}`, "LTAIyour_access_key_id"],
    ["ClickHouse Cloud key", (g) => `4b1d${g(ALNUM, 38)}`, "4b1dyour_api_secret_here"],
    ["Adobe client secret", (g) => `p8e-${g(ALNUM, 32)}`, "p8e-your_client_secret_here"],
    ["OpenShift token", (g) => `sha256~${g(URLSAFE, 43)}`, "sha256~your_token_here"],
    ["Scalingo token", (g) => `tk-us-${g(URLSAFE, 48)}`, "tk-us-your_api_token_here"],
    [
      "Harness key",
      (g) => `pat.${g(ALNUM, 22)}.${g(ALNUM, 24)}.${g(ALNUM, 20)}`,
      "pat.your_account_id.your_token_id.your_secret",
    ],
    ["Sourcegraph token", (g) => `sgp_${g(HEX, 16)}_${g(HEX, 40)}`, "sgp_your_access_token_here"],
    ["Octopus Deploy key", (g) => `API-${g(UP + DIG, 26)}`, "API-YOUR_API_KEY_HERE"],
    ["Flutterwave secret key", (g) => `FLWSECK-${g(HEX, 32)}-X`, "FLWSECK-your_secret_key-X"],
    ["MaxMind licence key", (g) => `${g(ALNUM, 6)}_${g(ALNUM, 29)}_mmk`, "your_license_key_mmk"],
    ["42 Intra secret", (g) => `s-s4t2ud-${g(HEX, 64)}`, "s-s4t2ud-your_client_secret"],
    ["Ramp secret", (g) => `ramp_sec_${g(ALNUM, 48)}`, "ramp_sec_your_client_secret"],
    ["SettleMint token", (g) => `sm_pat_${g(ALNUM, 16)}`, "sm_pat_your_token"],
    ["NVIDIA key", (g) => `nvapi-${g(URLSAFE, 64)}`, "nvapi-your_api_key_here"],
    ["ElevenLabs key", (g) => `sk_${g(HEX, 48)}`, "sk_your_api_key_here"],
    [
      "Microsoft Entra refresh token",
      (g) => `0.A${g(URLSAFE, 60)}.Ag${g(URLSAFE, 300)}`,
      "0.Ayour_refresh_token_here.Agyour_refresh_token_here",
    ],
  ];

  for (const [provider, make, placeholder] of PROVIDERS) {
    test(`${provider}: a service token bare, in a sentence and after a label, and Cover it hides all of it`, () => {
      const token = make(random);
      for (const [shape, text] of [
        ["bare", token],
        ["sentence", `Can you see why my script fails when I set it to ${token} before the request?`],
        ["label", `token: ${token}`],
      ]) {
        const found = detect(text);
        assert.ok(found.service_token?.includes(token), `${provider} ${shape}: ${JSON.stringify(Object.keys(found))}`);
        assert.equal(found.password, undefined, `${provider} ${shape} was also read as a password`);
        assert.equal(leftover(token, text), "", `${provider} ${shape}: Cover it left part of the token`);
      }
    });

    test(`${provider}: quiet on a placeholder and on a body made of words`, () => {
      assert.deepEqual(credentialKinds(placeholder), [], `${provider} placeholder ${placeholder}`);
      const words = make(wordy);
      assert.deepEqual(credentialKinds(words), [], `${provider} word body ${words}`);
    });

    test(`${provider}: a service token between Markdown's emphasis underscores is covered`, () => {
      const token = make(random);
      const text = `the key is _${token}_ now`;
      assert.ok(
        Clotr.detect(text).some((r) => r.id === "service_token"),
        `${provider}: the token was not found`,
      );
      assert.equal(leftover(token, text), "", `${provider}: Cover it left part of the token`);
    });
  }

  test("an Azure shared access signature URL: the signature is covered, a sig= without sv= stays quiet", () => {
    // 32 bytes in base64 is 43 characters and "=", here with its "+" and "=" percent-encoded the way a link carries them.
    const sig = `${random(ALNUM, 39)}%2B${random(ALNUM, 3)}%3D`;
    const url =
      "https://acmefiles.blob.core.windows.net/reports/q3.pdf?sp=r&st=2026-10-01T10:00:00Z&se=2026-11-01T18:00:00Z" +
      `&spr=https&sv=2022-11-02&sr=b&sig=${sig}`;
    for (const [shape, text] of [
      ["bare", url],
      ["sentence", `the download link ${url} gives 403 since this morning`],
      ["JSON", `"blobUrl": "${url}"`],
    ]) {
      assert.ok(detect(text).service_token?.includes(sig), `${shape}: the signature was not found`);
      assert.ok(!Clotr.redact(text, Clotr.detect(text)).includes(sig.slice(0, 20)), `${shape}: the signature was left`);
    }
    // A connection string's SharedAccessSignature carries the same query with no "?" in front.
    const conn = `BlobEndpoint=https://acmefiles.blob.core.windows.net/;SharedAccessSignature=sv=2022-11-02&ss=b&srt=co&sp=rl&se=2026-12-01T00:00:00Z&sig=${sig}`;
    assert.ok(detect(conn).service_token?.includes(sig), "connection string: the signature was not found");
    // A sig= that is not an Azure signature: no sv= version, or a value that is not a 32-byte HMAC.
    assert.equal(detect(`https://example.org/api/download?id=42&sig=${sig}`).service_token, undefined);
    assert.equal(detect("https://acmefiles.blob.core.windows.net/a?sv=2022-11-02&sig=short").service_token, undefined);
  });

  test("an Azure DevOps token in the older 52-character form is caught next to Azure words only", () => {
    const pat = random(LOW + "234567", 52);
    for (const [shape, text] of [
      ["sentence", `my azure devops PAT is ${pat} and git push still asks for a password`],
      ["clone link", `git clone https://${pat}@dev.azure.com/contoso/web/_git/site`],
    ]) {
      assert.ok(detect(text).service_token?.includes(pat), `${shape}: the token was not found`);
    }
    assert.equal(detect(`the build id was ${pat} and it passed`).service_token, undefined);
  });

  test("a Microsoft Entra secret's Q~ inside ordinary text stays quiet", () => {
    for (const text of [
      "Q~ is the shortcut I mapped to quit",
      "see section 4Q~ for the details on quarterly numbers",
      "abc1Q~short",
    ]) {
      assert.deepEqual(credentialKinds(text), [], text);
    }
  });

  test("a Microsoft Entra secret at the end of a sentence is covered to its last character", () => {
    const secret = `${random(ALNUM, 3)}8Q~${random(`${ALNUM}_~-`, 33)}A`;
    const text = `The client secret is ${secret}.`;
    assert.deepEqual(detect(text).service_token, [secret]);
  });

  test("an Okta API token after its SSWS scheme is a service token", () => {
    const token = `00${random(URLSAFE, 40)}`;
    for (const [shape, text] of [
      ["header", `Authorization: SSWS ${token}`],
      ["curl", `curl -H "Authorization: SSWS ${token}" https://acme.okta.com/api/v1/users`],
    ]) {
      assert.ok(detect(text).service_token?.includes(token), `${shape}: the token was not found`);
      assert.equal(leftover(token, text), "", `${shape}: part of the token was left`);
    }
    assert.deepEqual(credentialKinds("Authorization: SSWS ${OKTA_API_TOKEN}"), []);
  });

  test("a token whose dashes and underscores happen to break it into short runs is still caught", () => {
    const chunk = () => `${random(UP, 2)}${random(DIG, 1)}${random(LOW, 2)}`;
    const token = `dckr_pat_${chunk()}-${chunk()}_${chunk()}-${chunk()}_${random(ALNUM, 3)}`;
    assert.ok(detect(`login with ${token} fails`).service_token?.includes(token));
    // A slug in one case stays quiet, digits or not.
    assert.deepEqual(credentialKinds(["dckr_pat_", "ci-deploy-token-2026-prod-a"].join("")), []);
  });

  test("an Okta API token next to the word Okta is a service token, and the same shape elsewhere stays quiet", () => {
    const token = `00${random(URLSAFE, 40)}`;
    for (const [shape, text] of [
      ["sentence", `the okta token ${token} stopped working after the org moved`],
      ["setting", `OKTA_ORG_URL=https://acme.okta.com\nOKTA_CLIENT_TOKEN=${token}`],
    ]) {
      assert.ok(detect(text).service_token?.includes(token), `${shape}: the token was not found`);
    }
    assert.equal(detect(`build ${token} passed`).service_token, undefined);
    assert.deepEqual(credentialKinds(`okta token 00${wordy(URLSAFE, 40)}`), []);
  });

  test("a key wrapped after a short first line is joined when its prefix names the provider", () => {
    for (const token of [`GOCSPX-${random(ALNUM, 28)}`, `dckr_pat_${random(ALNUM, 27)}`, `sbp_${random(HEX, 40)}`]) {
      const prefix = token.slice(0, 5);
      const text = `here it is:\n${token.slice(0, 10)}\n${token.slice(10)}\n`;
      assert.equal(leftover(token.slice(10), text), "", `${prefix}: part of the wrapped key was left`);
      assert.ok(
        Clotr.detect(text).some((r) => r.id === "service_token"),
        `${prefix}: the wrapped key was not found`,
      );
    }
  });

  // The GitLab and Grafana kinds keep their own names for the token types those providers added.
  test("newer GitLab tokens are GitLab tokens", () => {
    for (const token of [
      `glptt-${random(HEX, 40)}`,
      `glffct-${random(URLSAFE, 20)}`,
      `glimt-${random(URLSAFE, 25)}`,
      `GR1348941${random(URLSAFE, 20)}`,
    ]) {
      assert.ok(detect(`set it to ${token} please`).gitlab_token?.includes(token), token);
    }
    assert.deepEqual(credentialKinds(`glptt-${wordy(HEX, 40)}`), []);
  });

  test("a Grafana API key is a Grafana token", () => {
    const token = `eyJrIjoi${random(ALNUM, 80)}`;
    assert.ok(detect(`GF key ${token} stopped working`).grafana_token?.includes(token));
    assert.deepEqual(credentialKinds(`eyJrIjoi${wordy(ALNUM, 80)}`), []);
  });

  test("bare Stripe test secrets are found and covered as Stripe Secret Keys", () => {
    const prefix = "sk_" + "test_";
    for (const length of [24, 40]) {
      const key = prefix + random(ALNUM, length);
      for (const [text, covered] of [
        [key, "[REDACTED STRIPE SECRET KEY]"],
        [`Will ${key} work?`, "Will [REDACTED STRIPE SECRET KEY] work?"],
      ]) {
        assert.deepEqual(detect(text).stripe_secret_key, [key]);
        assert.equal(Clotr.redact(text, Clotr.detect(text)), covered);
      }
    }
  });

  // Credential kinds that had few direct tests: a positive in the documented shape and a near miss for each.
  test("thinly tested credential kinds: one positive and one near miss each", () => {
    const cases = [
      ["stripe_secret_key", `sk_live_${random(ALNUM, 24)}`, `sk_live_${random(ALNUM, 12)}`],
      ["stripe_secret_key", `whsec_${random(ALNUM, 32)}`, `whsec_${random(ALNUM, 20)}`],
      [
        "atlassian_token",
        `ATATT3${random(`${ALNUM}_-`, 180)}=${random(ALNUM, 8)}`,
        `ATATT3${random(`${ALNUM}_-`, 180)}`,
      ],
      ["gitlab_token", `glpat-${random(URLSAFE, 20)}`, `glpat-${random(URLSAFE, 12)}`],
      ["perplexity_key", `pplx-${random(ALNUM, 48)}`, `pplx-${wordy(ALNUM, 48)}`],
      ["digitalocean_token", `dop_v1_${random(HEX, 64)}`, `dop_v1_${random(HEX, 63)}`],
      ["huggingface_token", `hf_${random(UP + LOW, 34)}`, `hf_${random(UP + LOW, 33)}`],
      ["heroku_token", `HRKU-${random(URLSAFE, 60)}`, `HRKU-${random(URLSAFE, 59)}`],
      ["onepassword_token", `ops_eyJ${random(`${ALNUM}+/`, 300)}`, `ops_eyJ${random(ALNUM, 100)}`],
      [
        "cloudflare_origin_ca_key",
        `v1.0-${random(HEX, 24)}-${random(HEX, 146)}`,
        `v1.0-${random(HEX, 24)}-${random(HEX, 145)}`,
      ],
      ["netlify_token", `nfp_${random(`${ALNUM}_`, 36)}`, `nfp_${random(`${ALNUM}_`, 35)}`],
      ["pulumi_token", `pul-${random(LOW + DIG, 40)}`, `pul-${random(LOW + DIG, 39)}`],
    ];
    for (const [kind, positive, nearMiss] of cases) {
      const text = `my key is ${positive} and it fails`;
      assert.deepEqual(detect(text)[kind], [positive], `${kind} positive`);
      assert.equal(leftover(positive, text), "", `${kind} positive was not fully covered`);
      assert.equal(detect(nearMiss)[kind], undefined, `${kind} near miss ${nearMiss}`);
    }
  });

  // ---------- Hostile text ----------

  // Checks that a scan grows linearly: 4 times the input should take about 4 times as long, not 16 times
  // (quadratic). The timing helper warms both sizes and takes the best of three in alternating order.
  function assertLinear(fn, makeInput, units, n = 6000, runs = 3, limit = 12) {
    for (const unit of units) {
      const smallInput = makeInput(unit, n);
      const bigInput = makeInput(unit, n * 4);
      const [small, big] = bestOfPair(
        () => fn(smallInput),
        () => fn(bigInput),
        4,
        runs,
      );
      assert.ok(!grewMoreThan(small, big, limit), `${JSON.stringify(unit)}: time grew too much for 4× the input`);
    }
  }
  const serviceTokens = Clotr.PATTERNS.find((p) => p.id === "service_token").find;
  // About n characters of the unit repeated.
  const fill = (unit, n) => unit.repeat(Math.ceil(n / unit.length));

  test("a provider rule's marker repeated over and over is scanned in linear time", () => {
    assertLinear(serviceTokens, fill, MARKERS);
  });

  test("the context-checked provider rules are scanned in linear time", () => {
    assertLinear(serviceTokens, fill, contextUnits(random));
  });

  // ---------- Shapes a pasted token arrives in ----------

  test("an Azure shared access signature in HTML or in Go's escaped JSON is covered", () => {
    const sig = `${random(ALNUM, 39)}%2B${random(ALNUM, 3)}%3D`;
    const host = "https://acmefiles.blob.core.windows.net/r/q3.pdf";
    for (const [shape, text] of [
      ["HTML", `<a href="${host}?sv=2022-11-02&amp;sr=b&amp;sp=r&amp;sig=${sig}">q3</a>`],
      ["HTML, signature first", `<a href="${host}?sig=${sig}&amp;sv=2022-11-02&amp;sr=b">q3</a>`],
      // Go's encoding/json writes "&" as &, which is how a link looks in terraform.tfstate.
      ["Go JSON", `{"sas_url":"${host}?sv=2022-11-02\\u0026sr=b\\u0026sp=r\\u0026sig=${sig}"}`],
    ]) {
      assert.ok(detect(text).service_token?.includes(sig), `${shape}: the signature was not found`);
      assert.ok(!Clotr.redact(text, Clotr.detect(text)).includes(sig.slice(0, 20)), `${shape}: the signature was left`);
    }
    assert.equal(detect(`<a href="https://example.org/d?id=42&amp;sig=${sig}">x</a>`).service_token, undefined);
  });

  test("a Mailgun key in its newer form is caught next to Mailgun words only", () => {
    const key = `${random(HEX, 32)}-${random(HEX, 8)}-${random(HEX, 8)}`;
    for (const [shape, text] of [
      ["setting", `MAILGUN_API_KEY=${key}`],
      ["sentence", `my mailgun key ${key} returns 401`],
      ["curl", `curl -s --user 'api:${key}' https://api.mailgun.net/v3/mg.example.com/messages`],
      ["code", `const mg = mailgun.client({ username: "api", key: "${key}" });`],
    ]) {
      assert.ok(detect(text).service_token?.includes(key), `${shape}: the key was not found`);
      assert.equal(leftover(key, text), "", `${shape}: part of the key was left`);
    }
    // The same shape anywhere else is more likely a cache key or an ID.
    assert.equal(detect(`WARN cache key ${key} miss`).service_token, undefined);
    assert.equal(detect(key).service_token, undefined);
    assert.equal(detect(`mailgun key ${wordy(HEX, 32)}-${wordy(HEX, 8)}-${wordy(HEX, 8)}`).service_token, undefined);
  });

  test("a token with no digit in it is caught when its prefix belongs to one provider", () => {
    const LETTERS = UP + LOW;
    for (const token of [
      `dckr_pat_${random(LETTERS, 10)}-${random(LETTERS, 9)}_${random(LETTERS, 6)}`,
      `dckr_oat_${random(LETTERS, 32)}`,
      `GOCSPX-${random(LETTERS, 11)}-${random(LETTERS, 16)}`,
      `LTAI${random(LETTERS, 20)}`,
      `sk.eyJ1Ijoi${random(ALNUM, 60)}.${random(LETTERS, 22)}`,
      `${random(ALNUM, 3)}8Q~${random(LETTERS, 20)}.${random(LETTERS, 13)}`,
    ]) {
      const text = `the key ${token} fails`;
      assert.ok(detect(text).service_token?.includes(token), `${token.slice(0, 6)}: the token was not found`);
    }
    // The same lengths spelled out of words, the way a doc or a test fixture writes them, stay quiet.
    for (const text of [
      ["dckr_pat_", "DockerHubPersonalTokenForCI"].join(""),
      ["dckr_oat_", "OrganizationAccessTokenForDeploy"].join(""),
      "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",
      "LTAIProductionAccessKeyAb",
    ]) {
      assert.deepEqual(credentialKinds(text), [], text);
    }
  });

  test("a token in a link that is percent-encoded inside another link's parameter is covered", () => {
    for (const token of [`ghp_${random(ALNUM, 36)}`, `sbp_${random(HEX, 40)}`, `dckr_pat_${random(ALNUM, 27)}`]) {
      const encoded = encodeURIComponent(token);
      const text = `redirect=https%3A%2F%2Fapi.example.com%2Fcb%3Ftoken%3D${encoded}%26x%3D1`;
      assert.ok(Clotr.detect(text).length > 0, `${token.slice(0, 4)}: the token was not found`);
      assert.equal(leftover(encoded, text), "", `${token.slice(0, 4)}: part of the token was left`);
    }
  });

  test("a token in Markdown emphasis, between underscores, is caught", () => {
    for (const token of [`sbp_${random(HEX, 40)}`, `dckr_pat_${random(ALNUM, 27)}`, `GOCSPX-${random(ALNUM, 28)}`]) {
      const text = `the key is _${token}_ now`;
      assert.ok(detect(text).service_token?.includes(token), `${token.slice(0, 4)}: the token was not found`);
      assert.equal(leftover(token, text), "", `${token.slice(0, 4)}: part of the token was left`);
    }
    // A prefix inside a longer identifier is still not a token.
    assert.equal(detect(`const my_sbp_${random(HEX, 40)} = 1;`).service_token, undefined);
    assert.equal(detect(`sbp_${random(HEX, 40)}_backup_copy`).service_token, undefined);
  });
}

// ---------- Newer provider formats ----------
// Credential formats that providers added in 2024-2026, each found by its documented, prefix-anchored shape with no
// label in front. Every value is built here from a seeded generator out of obviously synthetic parts, so none is a
// working credential. Each format has near misses beside it: a placeholder, a body spelled out of words, and a body
// one character short, which all stay quiet.
{
  const { bestOfPair, grewMoreThan } = require("../timing.js");

  require("../load-engine.js")("rules", "detect");

  const Clotr = globalThis.Clotr;

  // { kind: [matches] }
  function detect(text) {
    return Object.fromEntries(Clotr.detect(text).map((r) => [r.id, r.matches]));
  }

  let seed = 20261102;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const UP = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const LOW = "abcdefghijklmnopqrstuvwxyz";
  const DIG = "0123456789";
  const HEX = "0123456789abcdef";
  const ALNUM = UP + LOW + DIG;
  const URLSAFE = `${ALNUM}-_`;
  const BASE64 = `${ALNUM}+/`;
  // A random string; the first and last characters come from the letters and digits of the set.
  function random(set, n) {
    const ends = set.replace(/[^A-Za-z0-9]/g, "") || set;
    let s = "";
    for (let i = 0; i < n; i++) {
      const from = i === 0 || i === n - 1 ? ends : set;
      s += from[Math.floor(rnd() * from.length)];
    }
    return s;
  }
  // The same length and characters as a real body, but spelled out of words, the way a doc or a variable name is.
  function wordy(set, n) {
    let word = "TokenValueGoesHere";
    if (set === HEX) word = "deadbeefcafe";
    else if (set === DIG) word = "20261101";
    else if (!/[A-Z]/.test(set)) word = "tokenvaluegoeshere";
    else if (!/[a-z]/.test(set)) word = "TOKENVALUEGOESHERE";
    return word.repeat(Math.ceil(n / word.length)).slice(0, n);
  }
  const uuid = (g) => [8, 4, 4, 4, 12].map((n) => g(HEX, n)).join("-");
  const b64 = (s) => Buffer.from(s).toString("base64");

  // Where Cover it leaves a 12-character run of the token in the text, as an offset into the token, so a failure
  // never prints the value.
  function leftover(token, text) {
    const out = Clotr.redact(text, Clotr.detect(text));
    for (let i = 0; i + 12 <= token.length; i++) if (out.includes(token.slice(i, i + 12))) return `from ${i}`;
    return "";
  }

  const credentialKinds = (text) =>
    Clotr.detect(text)
      .filter((r) => r.group === "credentials")
      .map((r) => r.id);

  // An Azure key in Microsoft's common annotated format: 52 random characters, the fixed "JQQJ9" signature, a version
  // and a date, the provider's four-letter signature at a fixed place and four more.
  const azureKey = (g, provider = "ACOG") =>
    `${g(ALNUM, 52)}JQQJ99${g(UP, 1)}${g("ABCDEFGHIJKL", 1)}${g(ALNUM, 16)}${provider}${g(ALNUM, 4)}`;
  // An AWS Bedrock short-term key: "bedrock-api-key-" and a presigned request to Bedrock in base64.
  const bedrockShortTerm = (g) =>
    `bedrock-api-key-${b64(
      "bedrock.amazonaws.com/?Action=CallWithBearerToken&X-Amz-Algorithm=AWS4-HMAC-SHA256" +
        `&X-Amz-Credential=ASIA${g(UP + DIG, 16)}%2F20261102%2Fus-east-1%2Fbedrock%2Faws4_request` +
        `&X-Amz-Date=20261102T101500Z&X-Amz-Expires=43200&X-Amz-Security-Token=${g(BASE64, 400)}` +
        `&X-Amz-Signature=${g(HEX, 64)}&X-Amz-SignedHeaders=host&Version=1`,
    )}`;

  // [provider, make(gen) → token, placeholder written the way a doc or a template writes it, whether a body spelled out
  // of words stays quiet (a short-term Bedrock key is base64 of a link, so words in the link don't show in it)]
  const PROVIDERS = [
    ["Azure AI services key", (g) => azureKey(g), `${"x".repeat(52)}JQQJ99BAAAAAAAAAAAAAAAAAAACOGxxxx`],
    ["Azure Event Grid key", (g) => azureKey(g, "AZEG"), "your_event_grid_key_here_JQQJ99BAAZEG"],
    [
      "AWS Bedrock long-term key",
      (g) => `ABSKQmVkcm9ja0FQSUtleS${g(BASE64, 110)}`,
      "ABSKQmVkcm9ja0FQSUtleS-your-bedrock-api-key",
    ],
    ["AWS Bedrock short-term key", bedrockShortTerm, "bedrock-api-key-YmVkcm9jay5hbWF6b25hd3MuY29t...", false],
    ["Brevo SMTP key", (g) => `xsmtpsib-${g(HEX, 64)}-${g(ALNUM, 16)}`, "xsmtpsib-your_smtp_key_here"],
    ["SonarQube user token", (g) => `squ_${g(HEX, 40)}`, "squ_your_token_here"],
    ["SonarQube project token", (g) => `sqp_${g(HEX, 40)}`, "sqp_your_project_token"],
    ["SonarQube analysis token", (g) => `sqa_${g(HEX, 40)}`, "sqa_your_analysis_token"],
    ["CircleCI personal token", (g) => `CCIPAT_${g(ALNUM, 22)}_${g(HEX, 40)}`, "CCIPAT_your_personal_token"],
    ["CircleCI project token", (g) => `CCIPRJ_${g(ALNUM, 22)}_${g(HEX, 40)}`, "CCIPRJ_your_project_token"],
    ["Clojars deploy token", (g) => `CLOJARS_${g(LOW + DIG, 60)}`, "CLOJARS_your_deploy_token_here"],
    ["Plaid access token", (g) => `access-production-${uuid(g)}`, "access-production-your-access-token"],
    [
      "Bitwarden machine account token",
      (g) => `0.${uuid(g)}.${g(ALNUM, 30)}:${g(BASE64, 22)}==`,
      `0.${"0".repeat(8)}-0000-0000-0000-${"0".repeat(12)}.${"x".repeat(30)}:${"x".repeat(22)}==`,
    ],
    [
      "Standard Webhooks secret",
      (g) => `whsec_${g(ALNUM, 12)}+${g(BASE64, 18)}/${g(ALNUM, 12)}=`,
      "whsec_your/webhook+secret=",
    ],
    ["Resend key", (g) => `re_${g(ALNUM, 8)}_${g(ALNUM, 24)}`, "re_your_api_key_here"],
    ["Tavily key", (g) => `tvly-dev-${g(ALNUM, 32)}`, "tvly-YOUR_API_KEY"],
    ["Firecrawl key", (g) => `fc-${g(HEX, 32)}`, "fc-YOUR_API_KEY"],
    ["Deno Deploy token", (g) => `ddp_${g(ALNUM, 36)}`, "ddp_your_deploy_token_here"],
    ["PostHog personal key", (g) => `phx_${g(ALNUM, 43)}`, "phx_your_personal_api_key"],
    ["Together AI key", (g) => `tgp_v1_${g(URLSAFE, 43)}`, "tgp_v1_your_api_key_here"],
    ["Cerebras key", (g) => `csk-${g(LOW + DIG, 48)}`, "csk-your-api-key-here"],
    ["Tencent Cloud secret ID", (g) => `AKID${g(ALNUM, 32)}`, "AKIDyour_secret_id_here"],
    ["Yandex Cloud API key", (g) => `AQVN${g(URLSAFE, 36)}`, "AQVNyour_api_key_here"],
  ];

  for (const [provider, make, placeholder, wordsQuiet = true] of PROVIDERS) {
    test(`${provider}: a service token bare, in a sentence and after a label, and Cover it hides all of it`, () => {
      const token = make(random);
      for (const [shape, text] of [
        ["bare", token],
        ["sentence", `Can you see why my script fails when I set it to ${token} before the request?`],
        ["label", `token: ${token}`],
        ["setting", `PROVIDER_KEY="${token}"`],
      ]) {
        const found = detect(text);
        assert.ok(found.service_token?.includes(token), `${provider} ${shape}: ${JSON.stringify(Object.keys(found))}`);
        assert.equal(found.password, undefined, `${provider} ${shape} was also read as a password`);
        assert.equal(leftover(token, text), "", `${provider} ${shape}: Cover it left part of the token`);
      }
    });

    test(`${provider}: quiet on a placeholder and on a body made of words`, () => {
      assert.deepEqual(credentialKinds(placeholder), [], `${provider} placeholder ${placeholder}`);
      if (!wordsQuiet) return;
      const words = make(wordy);
      assert.deepEqual(credentialKinds(words), [], `${provider} word body ${words}`);
    });

    test(`${provider}: a service token between Markdown's emphasis underscores is covered`, () => {
      const token = make(random);
      const text = `the key is _${token}_ now`;
      assert.ok(detect(text).service_token?.includes(token), `${provider}: the token was not found`);
      assert.equal(leftover(token, text), "", `${provider}: Cover it left part of the token`);
    });
  }

  test("each new format one character short, or with a character it never uses, stays quiet", () => {
    for (const text of [
      `${random(ALNUM, 51)}JQQJ99BA${random(ALNUM, 16)}ACOG${random(ALNUM, 4)}`,
      // The fixed signature carries a version digit, 9, D or H.
      `${random(ALNUM, 52)}JQQJ97BA${random(ALNUM, 16)}ACOG${random(ALNUM, 4)}`,
      `ABSKQmVkcm9ja0FQSUtleS${random(BASE64, 20)}`,
      `xsmtpsib-${random(HEX, 63)}-${random(ALNUM, 16)}`,
      `squ_${random(HEX, 39)}`,
      `sqx_${random(HEX, 40)}`,
      `CCIPAT_${random(ALNUM, 21)}_${random(HEX, 40)}`,
      `CLOJARS_${random(LOW + DIG, 59)}`,
      `access-staging-${uuid(random)}`,
      `access-sandbox-${uuid(random)}`,
      `0.${uuid(random)}.${random(ALNUM, 29)}:${random(BASE64, 22)}==`,
      `re_${random(ALNUM, 7)}_${random(ALNUM, 24)}`,
      `fc-${random(HEX, 31)}`,
      `ddp_${random(ALNUM, 35)}`,
      `tgp_v2_${random(URLSAFE, 43)}`,
      `AKID${random(ALNUM, 31)}`,
      `AQVN${random(URLSAFE, 20)}`,
    ]) {
      assert.deepEqual(credentialKinds(`see ${text} here`), [], text.slice(0, 12));
    }
  });

  test("everyday words and code that share a new format's prefix stay quiet", () => {
    for (const text of [
      "The usual dose is 2 tablets; ask the pharmacist about access-production-ready servers too.",
      "We play fc-barcelona fans on Saturday, then fc-porto.",
      "import re; re_compile_pattern_for_email = re.compile(r'[a-z]+')",
      "Use squ_ for user tokens and sqp_ for project tokens in SonarQube.",
      "Our Plaid sandbox uses access-sandbox-tokens for tests.",
      "set TAVILY_API_KEY=tvly-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx in .env",
      "The CircleCI docs say personal tokens start with CCIPAT_ and project tokens with CCIPRJ_.",
      "Zapier hook example: https://hooks.zapier.com/hooks/catch/123456/abcdef/",
      "ACOG guidelines changed in 2026; JQQJ9 is just a string in this sentence.",
    ]) {
      assert.deepEqual(credentialKinds(text), [], text);
    }
  });

  test("an existing Stripe signing secret keeps its own kind", () => {
    const secret = `whsec_${random(ALNUM, 32)}`;
    const found = detect(`STRIPE_WEBHOOK_SECRET=${secret}`);
    assert.deepEqual(found.stripe_secret_key, [secret]);
    assert.equal(found.service_token, undefined);
    // A Standard Webhooks secret whose first "+" or "/" comes late is one secret of one kind, not a Stripe one inside it.
    const svix = `whsec_${random(ALNUM, 36)}+${random(ALNUM, 6)}=`;
    const svixFound = detect(`SVIX_WEBHOOK_SECRET=${svix}`);
    assert.deepEqual(svixFound.service_token, [svix]);
    assert.equal(svixFound.stripe_secret_key, undefined);
  });

  test("a Stripe signing secret followed by a path, a second secret or a long tail is still covered", () => {
    const W = "whsec" + "_";
    const a = `${W}${random(ALNUM, 32)}`;
    const b = `${W}${random(ALNUM, 32)}`;
    const long40 = `${W}${random(ALNUM, 40)}`;
    const long89 = `${W}${random(ALNUM, 89)}`;
    for (const [shape, text, secrets] of [
      ["a path after it", `Stripe ${a}/my-endpoint`, [a]],
      ["a second secret after a slash", `rotated ${a}/${b}`, [a, b]],
      ["a second secret after a plus", `${a}+${b}`, [a, b]],
      ["a long tail after a slash", `${a}/${random(ALNUM, 60)}`, [a]],
      ["a long run, then a slash and more", `${long40}/${random(ALNUM, 50)}`, [long40]],
      ["a run too long for Standard Webhooks, then =", `${long89}=`, [long89]],
    ]) {
      const found = detect(text).stripe_secret_key || [];
      for (const secret of secrets) {
        assert.ok(found.includes(secret), `${shape}: the Stripe secret was not found`);
        assert.equal(leftover(secret, text), "", `${shape}: Cover it left part of the secret`);
      }
    }
    // Where the Standard Webhooks shape fits but its tail is not random, the Stripe-shaped run at its start is still a
    // secret, under either kind.
    for (const tail of [`/${"a".repeat(48)}`, `/${"0".repeat(46)}`, "+" + "x".repeat(20) + "==", "/example"]) {
      const text = `secret ${a}${tail} here`;
      assert.ok(credentialKinds(text).length, `${tail.slice(0, 4)}: the secret was not found`);
      assert.equal(leftover(a, text), "", `${tail.slice(0, 4)}: Cover it left part of the secret`);
    }
  });

  test("a developer's camelCase name that starts with re_ is not a Resend key", () => {
    for (const text of [
      "const re_username_validCharactersAllowed2x = 1;",
      "var re_isoDates_YYYYMMDDThhmmssWithZone2 = 1",
      // Its words start with capitals, so as typed they read short of vowels.
      "re_patterns_matchingEmailAddressList = re.compile(r'x')",
    ]) {
      assert.deepEqual(credentialKinds(text), [], text);
    }
  });

  test("a Linear OAuth access token is a Linear key", () => {
    const token = `lin_oauth_${random(HEX, 64)}`;
    const text = `curl -H "Authorization: Bearer ${token}" https://api.linear.app/graphql`;
    assert.ok(detect(text).linear_key?.includes(token), "the token was not found");
    assert.equal(leftover(token, text), "", "Cover it left part of the token");
    assert.deepEqual(credentialKinds(`lin_oauth_${wordy(HEX, 64)}`), []);
    assert.deepEqual(credentialKinds(`lin_oauth_${random(HEX, 63)}`), []);
  });

  // ---------- Webhook links whose secret is in the link itself ----------

  test("a Teams or Power Automate workflow link: its signature is covered, the rest of the link stays", () => {
    const sig = random(URLSAFE, 43);
    const flow = random(HEX, 32);
    const query = `?api-version=2016-06-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=${sig}`;
    for (const [shape, text] of [
      [
        "Logic Apps",
        `https://prod-27.westus.logic.azure.com:443/workflows/${flow}/triggers/manual/paths/invoke${query}`,
      ],
      [
        "Power Platform",
        `POST https://default${random(HEX, 30)}.0a.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/${flow}/triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=${sig}`,
      ],
      [
        "HTML",
        `<a href="https://prod-27.westus.logic.azure.com/workflows/${flow}/triggers/manual/paths/invoke?api-version=2016-06-01&amp;sv=1.0&amp;sig=${sig}">run</a>`,
      ],
      [
        "signature first",
        `https://prod-27.westus.logic.azure.com/workflows/${flow}/triggers/When_a_Teams_webhook_request_is_received/paths/invoke?sig=${sig}&sv=1.0`,
      ],
    ]) {
      assert.ok(detect(text).service_token?.includes(sig), `${shape}: the signature was not found`);
      assert.equal(leftover(sig, text), "", `${shape}: Cover it left the signature`);
    }
    // A sig= in some other link, a workflow link with no signature, or one too short stays quiet.
    for (const text of [
      `https://example.org/download?id=42&sig=${sig}`,
      `https://prod-27.westus.logic.azure.com/workflows/${flow}/triggers/manual/paths/invoke?api-version=2016-06-01`,
      `https://prod-27.westus.logic.azure.com/workflows/${flow}/triggers/manual/paths/invoke?sv=1.0&sig=${sig.slice(1)}`,
      `https://prod-27.westus.logic.azure.com/workflows/${flow}/triggers/manual/paths/invoke?sv=1.0&sig=${wordy(URLSAFE, 43)}`,
    ]) {
      assert.deepEqual(credentialKinds(text), [], text.slice(-60));
    }
  });

  test("an Office 365 connector webhook link is covered whole", () => {
    const url = `https://contoso.webhook.office.com/webhookb2/${uuid(random)}@${uuid(random)}/IncomingWebhook/${random(HEX, 32)}/${uuid(random)}`;
    const withV2 = `${url}/V2${random(URLSAFE, 44)}`;
    for (const [shape, text] of [
      ["bare", url],
      ["sentence", `the Teams channel hook ${url} returns 400 now`],
      ["V2", `TEAMS_WEBHOOK_URL=${withV2}`],
    ]) {
      assert.ok(detect(text).service_token?.length, `${shape}: the link was not found`);
      const out = Clotr.redact(text, Clotr.detect(text));
      assert.ok(!out.includes("IncomingWebhook/"), `${shape}: Cover it left the link's secret part`);
    }
    // The documentation's own shape, with placeholders in it, stays quiet.
    assert.deepEqual(
      credentialKinds(
        "https://contoso.webhook.office.com/webhookb2/<group-id>@<tenant-id>/IncomingWebhook/<id>/<owner>",
      ),
      [],
    );
  });

  test("a Zapier catch hook link is covered, a docs example stays quiet", () => {
    const url = `https://hooks.zapier.com/hooks/catch/${random(DIG, 7)}/${random(LOW + DIG, 6)}7/`;
    for (const text of [url, `zap trigger: ${url} (POST json)`]) {
      assert.ok(detect(text).service_token?.length, "the hook was not found");
      assert.equal(leftover(url.slice(-20), text), "", "Cover it left the hook");
    }
    for (const text of [
      "https://hooks.zapier.com/hooks/catch/123456/abcdef/",
      "https://hooks.zapier.com/hooks/catch/000000/xxxxxx/",
      "https://hooks.zapier.com/hooks/catch/",
    ]) {
      assert.deepEqual(credentialKinds(text), [], text);
    }
  });

  test("a Zapier hook link whose account is counted down is a docs example", () => {
    for (const text of [
      "https://hooks.zapier.com/hooks/catch/9876543/zapid/",
      "https://hooks.zapier.com/hooks/catch/654321/fedcba/",
    ]) {
      assert.deepEqual(credentialKinds(text), [], text);
    }
  });

  test("a Google Chat webhook's token is covered, not only its shared key", () => {
    const token = random(URLSAFE, 43);
    const url = `https://chat.googleapis.com/v1/spaces/AAAA${random(ALNUM, 7)}/messages?key=AIza${random(URLSAFE, 35)}&token=${token}%3D`;
    for (const [shape, text] of [
      ["bare", url],
      ["JSON", `{"webhook": "${url}"}`],
      ["token first", `https://chat.googleapis.com/v1/spaces/AAAA${random(ALNUM, 7)}/messages?token=${token}`],
    ]) {
      assert.ok(
        detect(text).service_token?.some((m) => m.includes(token)),
        `${shape}: the token was not found`,
      );
      assert.equal(leftover(token, text), "", `${shape}: Cover it left the token`);
    }
    assert.deepEqual(
      credentialKinds("https://chat.googleapis.com/v1/spaces/SPACE_ID/messages?key=KEY&token=TOKEN"),
      [],
    );
  });

  test("an IFTTT webhooks key in a trigger link is covered", () => {
    const key = random(URLSAFE, 22);
    for (const text of [
      `https://maker.ifttt.com/trigger/door_open/with/key/${key}`,
      `curl -X POST https://maker.ifttt.com/trigger/door_open/json/with/key/${key}`,
      `https://maker.ifttt.com/use/${key}`,
    ]) {
      assert.ok(detect(text).service_token?.includes(key), `${text.slice(0, 40)}: the key was not found`);
      assert.equal(leftover(key, text), "", "Cover it left the key");
    }
    assert.deepEqual(credentialKinds("https://maker.ifttt.com/trigger/{event}/with/key/{your_key}"), []);
  });

  // ---------- Hostile text ----------

  function assertLinear(fn, makeInput, units, n = 6000, runs = 3, limit = 12) {
    if (work) {
      work.assertWorkLinear(fn, makeInput, units, n, undefined, [__filename]);
      return;
    }
    for (const unit of units) {
      const smallInput = makeInput(unit, n);
      const bigInput = makeInput(unit, n * 4);
      const [small, big] = bestOfPair(
        () => fn(smallInput),
        () => fn(bigInput),
        4,
        runs,
      );
      assert.ok(!grewMoreThan(small, big, limit), `${JSON.stringify(unit)}: time grew too much for 4× the input`);
    }
  }
  const serviceTokens = Clotr.PATTERNS.find((p) => p.id === "service_token").find;
  const fill = (unit, n) => unit.repeat(Math.ceil(n / unit.length));

  test("the new formats' markers repeated over and over are scanned in linear time", () => {
    assertLinear(serviceTokens, fill, [
      "JQQJ9",
      `${random(ALNUM, 52)}JQQJ99BA`,
      "ABSKQmVkcm9ja0FQSUtleS",
      "bedrock-api-key-YmVkcm9jay5hbWF6b25hd3MuY29t",
      "xsmtpsib-",
      "squ_",
      "CCIPAT_",
      "CLOJARS_",
      "access-production-",
      `0.${uuid(random)}.`,
      "whsec_+",
      "re_",
      "tvly-",
      "fc-",
      "ddp_",
      "phx_",
      "tgp_v1_",
      "csk-",
      "AKID",
      "AQVN",
      `/workflows/${random(HEX, 32)}/triggers/manual/paths/invoke?sv=1.0&`,
      "/paths/invoke?&sig=",
      "chat.googleapis.com/v1/spaces/AAAA/messages?key=1&",
      "maker.ifttt.com/trigger/a/with/key/",
      "https://hooks.zapier.com/hooks/catch/1/",
      "https://x.webhook.office.com/webhookb2/",
    ]);
  });

  // The service-token rule is one regex, so its clock check stays for backtracking inside it, and the same units run
  // counted too (CLOTR_WORK=1), which sees a pass or a loop too many that hides under the clock's limit.
  test("the new formats' markers also make linear work, counted", { skip: COUNTED }, () => {
    assertCounted(__filename, ["the new formats' markers repeated over and over are scanned in linear time"]);
  });

  // One regex run on the whole text: only the clock sees how much it backtracks.
  test("Stripe's signing-secret rule reads runs that end in base64 in linear time", () => {
    const stripe = Clotr.PATTERNS.find((p) => p.id === "stripe_secret_key").regex;
    const W = "whsec" + "_";
    assertLinear((text) => text.match(stripe), fill, [
      `${W}${random(ALNUM, 88)}+`,
      `${W}${random(ALNUM, 32)}/`,
      `${W}${random(ALNUM, 32)}/${random(BASE64, 56)}`,
      `${W}${random(ALNUM, 200)}=`,
      `${W}${W}+`,
    ]);
  });
}

// ---------- Stand-ins after a key's prefix ----------
{
  require("../load-engine.js")("rules", "detect");

  const SOURCE = require("../load-engine.js").source("rules");

  // The table of provider prefixes in patterns.js isn't exported, so it is read from the source as data.
  function prefixedTokenSources() {
    const start = SOURCE.indexOf("const PREFIXED_TOKENS = [");
    const end = SOURCE.indexOf("].map(([markers, back, source", start);
    const before = /const BEFORE = (String\.raw`[^`]*`);/.exec(SOURCE)[1];
    const after = /const AFTER = (String\.raw`[^`]*`);/.exec(SOURCE)[1];
    const stub = () => true;
    const context = { ownPrefix: stub, machineMade: stub, strictlyRandom: stub, randomMixedCase: stub };
    const rows = vm.runInNewContext(
      `const BEFORE = ${before}; const AFTER = ${after}; ${SOURCE.slice(start + 6, end)}];`.replace(
        "PREFIXED_TOKENS = [",
        "rows = [",
      ) + " rows",
      context,
    );
    return rows.map((row) => row[2]);
  }

  // The list's named pieces (GUID, PERM_CHARACTER and the rest) sit above it, so the read starts at the first one.
  function serviceTokenSources() {
    const pieces = SOURCE.indexOf("const GUID = ");
    const start = SOURCE.indexOf("const SERVICE_TOKEN_RE = new RegExp(", pieces);
    const open = SOURCE.indexOf("[", start);
    const end = SOURCE.indexOf('].join("|")', open);
    return vm.runInNewContext(SOURCE.slice(pieces, start) + SOURCE.slice(open, end + 1));
  }

  // Splits a source at its top-level "|" so each alternative is tried on its own.
  function alternatives(source) {
    const out = [];
    let depth = 0;
    let inClass = false;
    let from = 0;
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === "\\") i++;
      else if (inClass) inClass = c !== "]";
      else if (c === "[") inClass = true;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "|" && depth === 0) {
        out.push(source.slice(from, i));
        from = i + 1;
      }
    }
    out.push(source.slice(from));
    return out;
  }

  const ALL = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
  const ESCAPES = {
    d: "0123456789".split(""),
    s: [" "],
    w: ALL.filter((c) => /\w/.test(c)),
  };

  // Reads a source into literal characters and character sets, taking the fewest repeats a fixed part allows, up to 20 in a range, the first
  // branch of each inner choice and skipping lookarounds and \b.
  function parse(source) {
    let i = 0;
    function charSet() {
      i++; // [
      const negate = source[i] === "^";
      if (negate) i++;
      const set = new Set();
      let prev = null;
      while (source[i] !== "]") {
        let chars;
        if (source[i] === "\\") {
          const e = source[i + 1];
          chars = ESCAPES[e] || [e];
          i += 2;
        } else if (source[i] === "-" && prev && source[i + 1] !== "]") {
          const to = source[i + 1] === "\\" ? source[i + 2] : source[i + 1];
          i += source[i + 1] === "\\" ? 3 : 2;
          for (let c = prev.charCodeAt(0); c <= to.charCodeAt(0); c++) set.add(String.fromCharCode(c));
          prev = null;
          continue;
        } else {
          chars = [source[i]];
          i++;
        }
        for (const c of chars) set.add(c);
        prev = chars.length === 1 ? chars[0] : null;
      }
      i++; // ]
      return negate ? ALL.filter((c) => !set.has(c)) : [...set];
    }
    function sequence() {
      const parts = [];
      while (i < source.length && source[i] !== ")" && source[i] !== "|") {
        let part;
        const c = source[i];
        if (c === "(") {
          const look = /^\(\?<?[=!]/.exec(source.slice(i));
          i += look ? look[0].length : source.startsWith("(?:", i) ? 3 : 1;
          const inner = sequence();
          while (source[i] === "|") {
            i++;
            sequence();
          }
          i++; // )
          if (look) continue;
          part = { group: inner };
        } else if (c === "[") {
          part = { set: charSet() };
        } else if (c === "\\") {
          const e = source[i + 1];
          i += 2;
          if (e === "b") continue;
          part = ESCAPES[e] ? { set: ESCAPES[e] } : { lit: e };
        } else if (c === "^" || c === "$") {
          i++;
          continue;
        } else {
          part = { lit: c === "." ? "x" : c };
          i++;
        }
        const q = /^(?:\{(\d+)(,(\d*))?\}|[?*+])\??/.exec(source.slice(i));
        part.times = 1;
        if (q) {
          i += q[0].length;
          // A range reaches 20 when it allows it, so a short minimum still leaves room for a stand-in.
          const most = q[3] ? Number(q[3]) : Infinity;
          part.times =
            q[1] === undefined
              ? q[0][0] === "+"
                ? 1
                : 0
              : q[2]
                ? Math.min(Math.max(Number(q[1]), 20), most)
                : Number(q[1]);
        }
        parts.push(part);
      }
      return parts;
    }
    return sequence();
  }

  // Fills the sets from a stream of characters the stand-in is made of; literal parts stay as they are.
  function build(parts, fill) {
    let out = "";
    for (const part of parts) {
      for (let n = 0; n < part.times; n++) {
        if (part.lit !== undefined) out += part.lit;
        else if (part.group) out += build(part.group, fill);
        else out += fill(part.set);
      }
    }
    return out;
  }

  const DOWN = "zyxwvutsrqponmlkjihgfedcba9876543210";

  // Counted down through the characters the set allows, in its own case, and round again.
  function countDown() {
    let at = 0;
    return (set) => {
      const letters = set.includes("a") ? DOWN : DOWN.toUpperCase();
      const order = letters.split("").filter((c) => set.includes(c));
      const list = order.length ? order : set;
      return list[at++ % list.length];
    };
  }

  // The same short group over and over: "a1b2c3d4" or "abc", mapped into the set when a character isn't in it.
  function repeating(group) {
    let at = 0;
    return (set) => {
      const i = at++ % group.length;
      const c = group[i];
      if (set.includes(c)) return c;
      if (set.includes(c.toUpperCase())) return c.toUpperCase();
      return set[i % set.length];
    };
  }

  // A seeded random stream, so a failure is the same on every run.
  function random(seed) {
    let s = seed >>> 0;
    return (set) => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return set[Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * set.length)];
    };
  }

  // Rules a value built from the regex alone can't stand for: the real one carries a checksum, binary fields or
  // JSON in base64, or a set word, so a random fill isn't real-shaped for it.
  const NOT_BUILT = [
    /^gh[pousr]_|^github_pat_|^ghs_/, // GitHub's tokens end in a checksum
    /^eyJ|^ops_eyJ|^sntrys_eyJ|^sk\.eyJ/, // base64 JSON
    /^ATCTT3|^ATATT3/, // Atlassian's carries a checksum
    /^FlyV1/, // Fly.io's is base64 of binary fields
    /^1\.Ax|^0\.Ax/, // Microsoft Entra refresh tokens are base64 of binary fields
    /^perm:/, // YouTrack's is base64 of a name
    /^https:|^\d+:AA|^xoxe\.xapp-/, // links and bot tokens with a set structure
    /^(?:AccountKey|SharedAccessKey)=/, // a connection string, read by its label
  ];

  function rules() {
    const sources = [
      ...prefixedTokenSources(),
      ...serviceTokenSources(),
      ...globalThis.Clotr.PATTERNS.filter((p) => p.secret && p.regex).map((p) => p.regex.source),
    ];
    const out = [];
    for (const source of sources) {
      for (const alt of alternatives(source)) {
        const parts = parse(alt);
        if (!NOT_BUILT.some((re) => re.test(build(parts, random(1))))) out.push({ source: alt, parts });
      }
    }
    return out;
  }

  const found = (value) =>
    globalThis.Clotr.detect(`here it is ${value} ok`).some((r) =>
      r.matches.some((m) => m.length >= 8 && (value.includes(m) || m.includes(value))),
    );

  const RULES = rules();

  test("the prefix rules are read from the engine's own tables", () => {
    assert.ok(RULES.length >= 100, `only ${RULES.length} prefix rules read`);
    // A sample of prefixes from several providers, as their rules write them, to show each table is read.
    for (const p of ["fc-", "sq[upa]_", "CLOJARS_", "csk-", "lin_", "xsmtpsib-", "sk_(", "napi_", "rubygems_"]) {
      assert.ok(
        RULES.some((r) => r.source.includes(p)),
        `no rule read for ${p}`,
      );
    }
  });

  test("a random value of each prefix rule's shape is still found", () => {
    const missed = [];
    for (const rule of RULES) {
      // A few seeds, since a random fill can read as words or miss a digit by chance.
      const hit = [1, 2, 3, 4, 5].some((seed) => found(build(rule.parts, random(seed))));
      if (!hit) missed.push(build(rule.parts, random(1)));
    }
    assert.deepEqual(missed, []);
  });

  for (const [name, fill] of [
    ["counted down", countDown],
    ["a1b2c3d4 repeated", () => repeating("a1b2c3d4")],
    ["abc repeated", () => repeating("abc")],
  ]) {
    test(`a stand-in ${name} after each prefix rule stays quiet`, () => {
      const loud = [];
      for (const rule of RULES) {
        const value = build(rule.parts, fill());
        if (found(value)) loud.push(value);
      }
      assert.deepEqual(loud, []);
    });
  }

  test("isPlaceholder knows counted-down runs and short repeated groups", () => {
    const { isPlaceholder } = globalThis.Clotr;
    for (const v of [
      "fc-fedcba9876543210fedcba9876543210",
      "squ_a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4",
      "CLOJARS_abcabcabcabcabcabcabcabcabcabcabcabc",
      "sk_ZYXWVUTS",
      "napi_9876543210",
    ]) {
      assert.equal(isPlaceholder(v), true, v);
    }
    // Random values, and runs too short to be more than chance.
    for (const v of [
      "fc-3e9a71c04bd2f86e5a1c97d03b4e28f6",
      "csk-k3v9q2m8x4w7r1t6y5u0p2l8n4j7h3g9f1d5s6a2",
      "sk_fedcba9q2m8x4w7r1t6y5u0p2l8n4",
      "napi_a1b2a1b2x9w8v7u6t5",
    ]) {
      assert.equal(isPlaceholder(v), false, v);
    }
  });

  // The table read above takes the first branch of a choice inside a rule, so Linear's OAuth token is tried here.
  test("Linear's OAuth token: a stand-in stays quiet and a random one is found", () => {
    const hex = (fill) => build(parse("[a-f0-9]{64}"), fill);
    assert.equal(found(`lin_oauth_${hex(countDown())}`), false);
    assert.equal(found(`lin_oauth_${hex(repeating("a1b2c3d4"))}`), false);
    assert.equal(found(`lin_oauth_${hex(random(1))}`), true);
  });
}

// ---------- Typed values that count down or repeat ----------
{
  require("../load-engine.js")("rules", "detect");

  const { detect } = globalThis.Clotr;

  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const HEAD = b64({ alg: "RS256", typ: "JWT", kid: "Zq8mT3vK0pW5nR2xY7cB4dF9gH1" });
  const SIG = "Xq3vP9kL2mW8nR4tY7bC1dF6gH0jS5aZ3eU8iO2pQ9wE4rT7yU1iO6pA3sD8fG2hJ5kL0zX4cV9bN7mQ1wE3rT6y";
  // Shaped like a Microsoft Graph access token: its audience is Graph's app id, whose zeros repeat in base64.
  const GRAPH = `${HEAD}.${b64({ aud: "00000003-0000-0000-c000-000000000000", iat: 1731567000, scp: "User.Read" })}.${SIG}`;
  // Twelve same characters in a row in the payload.
  const ZEROS = `${HEAD}.${b64({ sub: "1000000000000000000001", iat: 1731567000 })}.${SIG}`;

  const found = (text, id) => detect(text).find((r) => r.id === id)?.matches || [];

  test("a Graph-shaped JWT is found, bare and after a bearer header", () => {
    assert.deepEqual(found(GRAPH, "jwt"), [GRAPH]);
    assert.deepEqual(found(`Authorization: Bearer ${GRAPH}`, "jwt"), [GRAPH]);
  });

  test("a JWT with twelve same characters in a row in its payload is found", () => {
    assert.deepEqual(found(ZEROS, "jwt"), [ZEROS]);
  });

  test("a typed password that repeats a word or counts down is found", () => {
    for (const pw of ["Winter44Winter44", "tiger87-tiger87-tiger87", "Ocean87654321"]) {
      assert.deepEqual(found(`password=${pw}`, "password"), [pw], pw);
    }
  });

  test("a connection string's password that counts down is found", () => {
    const url = "postgres://app:Qz87654321@db.internal.example:5432/app";
    assert.deepEqual(found(url, "connection_string"), [url]);
  });

  test("a gift card's PIN that counts down is found", () => {
    const text = "my Target gift card number is 7KQ2 PMXR 4RT8 W9ZL and the PIN is 87654321";
    assert.deepEqual(found(text, "gift_card"), ["7KQ2 PMXR 4RT8 W9ZL", "87654321"]);
  });
}
