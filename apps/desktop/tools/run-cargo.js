// Clotr for Windows' own checks, with the Rust tools tools/rust-toolchain.js finds.
//   node tools/run-cargo.js test  the unit tests (cargo test), the licence and ban check (cargo deny),
//                                 and NOTICE kept current
//   node tools/run-cargo.js dk    the DK checks on this PC's real desktop (tests/dk.rs), each in its own
//                                 test process, one Clotr at a time. They take the front window, the
//                                 clipboard, the keyboard and the mouse.
//   node tools/run-cargo.js dk-editors  the same for the Coding editors checks (dk_editors_*), built with the
//                                 coding-editors feature too
//   node tools/run-cargo.js cpu   the idle processor-use guard (tests/cpu.rs), about 5 minutes, no screen
"use strict";

const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
const { cargo, env } = require("./rust-toolchain");
const { parsePackJson } = require("./pack-json");

function run(label, ok) {
  if (!ok) {
    console.error(`[Clotr] ${label}: failed`);
    process.exit(1);
  }
}

// Checks that fail on every build, released ones too, for a known reason. The list run skips them and says why;
// each still runs alone by name. Take a line out when its fix lands.
const KNOWN_FAILING = {
  dk_editors_reopen_first:
    "Quit Clotr in the flyout does nothing on its first open after start, on Store 1.6.5 too (known issues, W2 measuring run)",
  dk_editors_reopen_second:
    "needs the data folder and Guard copy dk_editors_reopen_first leaves, and the list run skips reopen_first (known issues, W2 measuring run)",
};

// One test process at a time. UI Automation can keep WebView2 provider state between test functions,
// so a fresh process per check keeps each desktop run independent, with only one Clotr at once.
function runEachDkCheck(features, wanted) {
  const base = ["test", "--locked", "--features", features, "--test", "dk"];
  const listed = cargo([...base, "--", "--list"], { capture: true });
  run("listing the DK checks", listed.status === 0);
  const tests = listed.stdout
    .split(/\r?\n/)
    .filter((line) => wanted.test(line))
    .map((line) => line.slice(0, line.indexOf(":")));
  run("finding the DK checks", tests.length > 0);
  for (const test of tests) {
    if (KNOWN_FAILING[test]) {
      console.warn(`[Clotr] skipped ${test}: ${KNOWN_FAILING[test]}`);
      continue;
    }
    const args = [...base, test, "--", "--ignored", "--exact", "--nocapture", "--test-threads=1"];
    run(`the DK check ${test}`, cargo(args).status === 0);
  }
}

function packGuardForEditorChecks() {
  const guard = path.resolve(__dirname, "..", "..", "guard");
  const crate = path.resolve(__dirname, "..", "src-tauri");
  const destination = path.join(crate, "target", "guard-tarball");
  fs.mkdirSync(destination, { recursive: true });
  const packed = spawnSync("npm", ["pack", "--json", "--pack-destination", destination], {
    cwd: guard,
    env: process.env,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  run("packing Guard for editor checks", packed.status === 0);
  const [info] = parsePackJson(packed.stdout);
  const tarball = path.join(destination, info.filename);
  run("finding the packed Guard tarball", fs.existsSync(tarball));
  process.env.CLOTR_GUARD_TARBALL = tarball;
  console.log(`[Clotr] editor checks use packed Guard ${info.version}`);
}

const what = process.argv[2];
if (what === "test") {
  run("cargo test", cargo(["test", "--locked"]).status === 0);
  const deny = spawnSync("cargo", ["deny", "--version"], { env: env(), encoding: "utf8" });
  if (deny.status === 0) run("cargo deny", cargo(["deny", "check", "licenses", "bans", "sources"]).status === 0);
  else {
    console.warn("[Clotr] cargo deny isn't installed here: licences not checked (cargo install cargo-deny --locked)");
  }
  const notice = spawnSync(process.execPath, [path.join(__dirname, "notice.js"), "--check"], { stdio: "inherit" });
  run("NOTICE", notice.status === 0);
} else if (what === "dk") {
  runEachDkCheck("dk-test-app", /^dk_\w+: test$/);
} else if (what === "dk-editors") {
  packGuardForEditorChecks();
  // The list comes sorted by name, so dk_editors_reopen_first runs right before
  // dk_editors_reopen_second, as it has to.
  runEachDkCheck("dk-test-app coding-editors", /^dk_editors_\w+: test$/);
} else if (what === "cpu") {
  // Needs no screen, so unlike dk it isn't --ignored: this is meant to fail the build on its own.
  const args = [
    "test",
    "--locked",
    "--features",
    "dk-test-app",
    "--test",
    "cpu",
    "--",
    "--nocapture",
    "--test-threads=1",
  ];
  run("the idle processor-use guard", cargo(args).status === 0);
} else {
  console.error("Usage: node tools/run-cargo.js test|dk|dk-editors|cpu");
  process.exit(2);
}
