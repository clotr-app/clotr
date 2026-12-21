// The Tauri command line, with the Rust tools tools/rust-toolchain.js finds. npm run dev builds Clotr for
// Windows from these files, starts it and rebuilds it as the code changes. npm run build makes
// target/release/clotr.exe with no installer, and tools/msix.ps1 packs the Store package from it.
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { env, cargo, CRATE } = require("./rust-toolchain");

function defaultFeatures() {
  const source = fs.readFileSync(path.join(CRATE, "Cargo.toml"), "utf8");
  const defaults = source.match(/^default\s*=\s*\[([^\]]*)\]/m)?.[1] || "";
  return new Set(
    defaults
      .split(",")
      .map((name) => name.trim().replace(/^"|"$/g, ""))
      .filter(Boolean),
  );
}

if (["dev", "build"].includes(process.argv[2])) {
  const features = defaultFeatures();
  const prepared = spawnSync(process.execPath, [path.join(__dirname, "prepare-ui.js")], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...env(),
      CLOTR_ONE_CLOTR_ENABLED: String(features.has("one-clotr")),
      CLOTR_SCAN_TIMES_ENABLED: String(features.has("scan-times")),
      CLOTR_CODING_EDITORS_ENABLED: String(features.has("coding-editors")),
    },
    stdio: "inherit",
  });
  if (prepared.status !== 0) process.exit(prepared.status ?? 1);

  const profileIndex = process.argv.indexOf("--profile");
  const profile = profileIndex >= 0 ? process.argv[profileIndex + 1] : null;
  if (features.has("one-clotr")) {
    const buildArgs = ["build", "--locked", "--bin", "clotr-bridge"];
    if (profile) buildArgs.push("--profile", profile);
    else if (process.argv[2] === "build") buildArgs.push("--release");
    const bridge = cargo(buildArgs);
    if (bridge.status !== 0) process.exit(bridge.status ?? 1);
  }
}

const cli = require.resolve("@tauri-apps/cli/tauri.js", { paths: [path.join(__dirname, "..")] });
const r = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
  cwd: path.join(__dirname, ".."),
  env: env(),
  stdio: "inherit",
});
if (r.status !== 0) process.exit(r.status ?? 1);
