// Timings from one full run, seconds/shard: 01-protection=93.1/3 02-toolbar=16.1/3 03-popup-dashboard=56.7/2
// 04-scope=55.6/1 05-chat-styles=34.7/3 06-disguised-details=47.6/1 07-responses=530.8/2 08-vault=219.8/2
// 09-updates=39.8/2 10-privacy-health=188.1/2 11-report-and-map=558.6/1 12-first-time-tips=43.5/3
// 13-accessibility=81.4/1 14-fail-open=52.7/3 15-performance=59.1/3 18-bandage=294.8/3 19-report-button=46.9/3
// 20-everyday-sites=715.9/1 21-tourniquet=281.2/3 22-who-asks=192.3/3 23-command-check=48.3/3 24-scam-check=44.4/3
// 25-practice=57.7/2 26-scam-shield=141.5/2 28-truncated-warning=38.8/2 30-feature-gates=10.0/1 34-big-look=17.3/2
// 35-clean-link=33.8/1 36-email-quotes=53.0/2 42-search-support-sites=219.7/3 43-everywhere=67.4/2
// Totals: 1502.9s, 1410.9s and 1426.8s; spread 92.0s.
"use strict";

const SHARDS = {
  1: [
    "04-scope",
    "06-disguised-details",
    "11-report-and-map",
    "13-accessibility",
    "20-everyday-sites",
    "30-feature-gates",
    "35-clean-link",
  ],
  2: [
    "03-popup-dashboard",
    "07-responses",
    "08-vault",
    "09-updates",
    "10-privacy-health",
    "34-big-look",
    "26-scam-shield",
    "28-truncated-warning",
    "36-email-quotes",
    "43-everywhere",
    "25-practice",
  ],
  3: [
    "01-protection",
    "02-toolbar",
    "05-chat-styles",
    "14-fail-open",
    "15-performance",
    "18-bandage",
    "19-report-button",
    "12-first-time-tips",
    "22-who-asks",
    "21-tourniquet",
    "23-command-check",
    "24-scam-check",
    "42-search-support-sites",
  ],
};

// Shard "quick" is for a change to the engine alone (tools/browser-checks.js): the warning shows and its choices work,
// disguised details are caught in a real chat box, a broken engine never holds a message, and a big paste stays fast.
// Each of these sections is also in one of the shards above.
const QUICK = ["01-protection", "06-disguised-details", "14-fail-open", "15-performance"];

// Throw on unknown shard keys so a typo in CI fails loudly instead of skipping the suite.
function sectionsForShard(key) {
  if (key === "quick") return QUICK;
  const names = SHARDS[key];
  if (!names) throw new Error(`unknown shard "${key}" (known: ${Object.keys(SHARDS).join(", ")}, quick)`);
  return names;
}

module.exports = { SHARDS, QUICK, sectionsForShard };
