import { CapacitorHttp, registerPlugin } from "@capacitor/core";
import type { DriveBackend, DriveBackup } from "../lib/apiTypes";

/**
 * Backups in the hidden "app data" folder of the user's Google Drive: only FastMusike can see or change them, and
 * they don't appear (or count as clutter) in Drive itself. Sign-in is native (MusikeGooglePlugin.java, scope
 * drive.appdata only); the Drive calls are plain REST with the short-lived token it returns.
 */
const Google = registerPlugin<{ authorize(o: { interactive: boolean }): Promise<{ token: string }> }>("MusikeGoogle");

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

let token: string | null = null;

async function auth(interactive = false): Promise<string> {
  token = (await Google.authorize({ interactive })).token;
  return token;
}

/** A Drive call with the current token, renewed once if it expired. */
async function call(url: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const bearer = token ?? (await auth());
    const res = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${bearer}` } });
    if (res.status === 401 && attempt === 0) {
      token = null;
      continue;
    }
    if (!res.ok) throw new Error(`Google Drive answered ${res.status}`);
    return res;
  }
}

const FIELDS = "id,name,modifiedTime,size";
const BACKUP_PREFIX = "fastmusike-backup-";
const toBackup = (f: { id: string; name: string; modifiedTime: string; size?: string }): DriveBackup => ({
  id: f.id,
  name: f.name,
  modifiedTime: f.modifiedTime,
  size: Number(f.size) || 0,
});

export const androidDrive: DriveBackend = {
  async connect(interactive) {
    await auth(interactive);
  },

  async disconnect() {
    const current = token;
    token = null;
    if (!current) return;
    // Withdraws the app's access to the account (the backups stay in Drive).
    await CapacitorHttp.post({ url: `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(current)}` }).catch(() => {});
  },

  /** The backups only: the folder also holds the sync file and the "continue listening" files. */
  async list() {
    return androidDrive.files(BACKUP_PREFIX);
  },

  async files(prefix) {
    const q = new URLSearchParams({
      spaces: "appDataFolder",
      // A whole file name ("fastmusike-sync.json") is looked up exactly; anything else as the start of names.
      q: `name ${prefix.endsWith(".json") ? "=" : "contains"} '${prefix.replace(/'/g, "")}' and trashed = false`,
      fields: `files(${FIELDS})`,
      orderBy: "modifiedTime desc",
      pageSize: "100",
    });
    const res = await call(`${API}?${q}`);
    const { files = [] } = (await res.json()) as { files?: { id: string; name: string; modifiedTime: string; size?: string }[] };
    // "contains" matches words anywhere in the name: keep only names that really start with the prefix.
    return files.filter((f) => f.name.startsWith(prefix)).map(toBackup);
  },

  async update(id, json) {
    const res = await call(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=media&fields=${FIELDS}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: json,
    });
    return toBackup((await res.json()) as { id: string; name: string; modifiedTime: string; size?: string });
  },

  async upload(name, json) {
    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify({ name, parents: ["appDataFolder"] })], { type: "application/json" }));
    form.append("file", new Blob([json], { type: "application/json" }));
    const res = await call(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, { method: "POST", body: form });
    return toBackup((await res.json()) as { id: string; name: string; modifiedTime: string; size?: string });
  },

  async download(id) {
    const res = await call(`${API}/${encodeURIComponent(id)}?alt=media`);
    return res.text();
  },

  async remove(id) {
    await call(`${API}/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
};
