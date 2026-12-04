import { spawn } from "node:child_process";
import { createWriteStream, rmSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { app, shell } from "electron";

/**
 * FastMusike for Windows updates itself from the same GitHub Releases as the Android app: each build publishes one
 * release (fast-1.5.1-fast.N) with the APK and the Windows installer (FastMusike-Setup-1.5.1-fast.N.exe).
 * The installer runs silently over the installed copy and opens the app again (electron-builder's NSIS: /S and
 * --force-run); the library lives in the user's profile and is kept (and copied aside first, see backup.ts).
 */

const REPO = "lucksos/FastMusike";
const INSTALLER = /^FastMusike-Setup-.+\.exe$/;

export interface UpdateInfo {
  version: string;
  code: number;
  notes: string;
  url: string;
  size: number;
}

/** "1.5.1-fast.17" → 17: the build number decides what is newer. */
export const buildOf = (version: string) => Number(/-fast\.(\d+)$/.exec(version)?.[1] ?? 0);

export function installed() {
  const version = app.getVersion();
  return { version, code: buildOf(version) };
}

export async function check(): Promise<UpdateInfo | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=15`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "FastMusike" },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const releases = (await res.json()) as {
    tag_name?: string;
    draft?: boolean;
    prerelease?: boolean;
    body?: string;
    assets?: { name?: string; browser_download_url?: string; size?: number }[];
  }[];
  const mine = installed().code;
  for (const r of releases) {
    if (r.draft || r.prerelease || !r.tag_name?.startsWith("fast-")) continue;
    const exe = r.assets?.find((a) => INSTALLER.test(a.name ?? "") && a.browser_download_url);
    if (!exe) continue; // a build whose Windows part failed: look at the one before
    const version = r.tag_name.slice("fast-".length);
    const code = buildOf(version);
    return code > mine ? { version, code, notes: r.body ?? "", url: exe.browser_download_url!, size: exe.size ?? 0 } : null;
  }
  return null;
}

/** Downloads the installer to the temp folder; returns its path. */
export async function download(info: UpdateInfo, onProgress: (fraction: number) => void): Promise<string> {
  if (!info.url.startsWith("https://github.com/")) throw new Error("Invalid address");
  const target = path.join(app.getPath("temp"), `FastMusike-Setup-${info.version}.exe`);
  const res = await fetch(info.url, { headers: { "User-Agent": "FastMusike" } });
  if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status}`);
  const total = Number(res.headers.get("content-length")) || info.size || 0;
  let done = 0;
  let last = 0;
  const body = Readable.fromWeb(res.body as never);
  body.on("data", (chunk: Buffer) => {
    done += chunk.length;
    const now = Date.now();
    if (total && now - last > 200) {
      last = now;
      onProgress(Math.min(1, done / total));
    }
  });
  try {
    await pipeline(body, createWriteStream(target));
  } catch (e) {
    rmSync(target, { force: true });
    throw e;
  }
  onProgress(1);
  return target;
}

/** Runs the installer silently over this copy and quits; the installer opens the new version when done. */
export function install(file: string) {
  if (!INSTALLER.test(path.basename(file))) throw new Error("Not an installer");
  spawn(file, ["/S", "--force-run"], { detached: true, stdio: "ignore" }).unref();
  setTimeout(() => app.quit(), 400);
  return { needsPermission: false };
}

export async function openInBrowser(url: string) {
  if (!url.startsWith("https://github.com/")) throw new Error("Invalid address");
  await shell.openExternal(url);
}
