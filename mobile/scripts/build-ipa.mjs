// Builds the iOS app as an unsigned .ipa and copies it to release/Musike-Setup-<version>-iOS.ipa at the repository root,
// next to the desktop and Android downloads.
// Needs macOS with Xcode 15+ (xcodebuild). The .ipa is not signed on purpose: Sideloadly, AltStore, TrollStore and
// friends sign it with the user's own certificate when installing.
//
// MUSIKE_SERVER_URL=https://musike.example.com builds the app against that Musike server instead of the backend
// inside the app; the file is then named Musike-Setup-<version>-iOS-server.ipa.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { version: base } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
// One version for the whole app, as on Android: mobile/package.json (1.5.0 becomes build 10500).
const [major, minor, patch] = base.split(".").map((n) => parseInt(n, 10) || 0);
// FastMusike: the CI's build number (FAST_BUILD), like the APK: version "1.5.1-fast.23", build 105010023, the
// same number the in-app update check compares (web/src/native/updater.ts).
const fast = Number(process.env.FAST_BUILD) || 0;
const version = fast ? `${base}-fast.${fast}` : base;
const build = String(fast ? (major * 10000 + minor * 100 + patch) * 10000 + fast : major * 10000 + minor * 100 + patch);
// The Google "iOS" OAuth client for Drive (GitHub secret GOOGLE_IOS_CLIENT_ID), or none: Drive is then not offered.
const googleClient = (process.env.GOOGLE_IOS_CLIENT_ID ?? "").trim();
const app = join(root, "ios", "App");
const work = join(root, "ios", "build");
const archive = join(work, "Musike.xcarchive");
const staging = join(work, "ipa");

const run = (cmd, args, cwd = app) => {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// The web app with the backend running inside the app, then the copy Capacitor makes of it for the Xcode project
// (from the folder with capacitor.config.ts).
{
  const r = spawnSync("pnpm", ["--filter", "@musike/web", "build:native"], {
    cwd: join(root, ".."),
    stdio: "inherit",
    env: { ...process.env, VITE_FASTMUSIKE_IOS_DRIVE: googleClient ? "1" : "" },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
run("pnpm", ["exec", "cap", "sync", "ios"], root);
run("xcodebuild", [
  "-project", "App.xcodeproj",
  "-scheme", "App",
  "-configuration", "Release",
  "-destination", "generic/platform=iOS",
  "-archivePath", archive,
  "archive",
  "CODE_SIGNING_ALLOWED=NO",
  "CODE_SIGNING_REQUIRED=NO",
  "CODE_SIGN_IDENTITY=",
  // iOS wants x.y.z here; the full "-fast.N" version is in the file name and the build number.
  `MARKETING_VERSION=${base}`,
  `CURRENT_PROJECT_VERSION=${build}`,
  `FASTMUSIKE_GOOGLE_CLIENT_ID=${googleClient}`,
]);

// An .ipa is a zip with the app bundle inside Payload/.
const bundle = join(archive, "Products", "Applications", "App.app");
if (!existsSync(bundle)) {
  console.error(`No app bundle at ${bundle}`);
  process.exit(1);
}
rmSync(staging, { recursive: true, force: true });
mkdirSync(join(staging, "Payload"), { recursive: true });
run("cp", ["-R", bundle, join(staging, "Payload", "FastMusike.app")]);
const suffix = process.env.MUSIKE_SERVER_URL ? "-server" : "";
const target = join(root, "..", "release", `FastMusike-${version}${suffix}.ipa`);
mkdirSync(dirname(target), { recursive: true });
rmSync(target, { force: true });
run("zip", ["-qry", target, "Payload"], staging);
run("rm", ["-rf", staging]);
console.log(`\n${target}`);
