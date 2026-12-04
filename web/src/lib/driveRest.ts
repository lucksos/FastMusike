import type { DriveBackend, DriveBackup } from "./apiTypes";

/**
 * Backups and sync files in the hidden "app data" folder of the user's Google Drive: only FastMusike can see or
 * change them, and they don't appear (or count as clutter) in Drive itself. Plain REST with a short-lived token;
 * where the token comes from is the platform's business (Android: MusikeGooglePlugin.java; Windows: the desktop
 * shell's sign-in, desktop/src/google.ts).
 */
export interface DriveAuth {
  /** A current access token (Google's consent screen first when `interactive` and not signed in yet). */
  token(interactive: boolean): Promise<string>;
  /** Signs out and withdraws the app's access (the files stay in Drive). */
  signOut(lastToken: string | null): Promise<void>;
}

export function makeDrive(auth: DriveAuth): DriveBackend {
  const API = "https://www.googleapis.com/drive/v3/files";
  const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

  let token: string | null = null;

  async function authorize(interactive = false): Promise<string> {
    token = await auth.token(interactive);
    return token;
  }

  /** A Drive call with the current token, renewed once if it expired. */
  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const bearer = token ?? (await authorize());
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

  const drive: DriveBackend = {
    async connect(interactive) {
      await authorize(interactive);
    },

    async disconnect() {
      const current = token;
      token = null;
      await auth.signOut(current).catch(() => {});
    },

    /** The backups only: the folder also holds the sync file and the "continue listening" files. */
    async list() {
      return drive.files(BACKUP_PREFIX);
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
  return drive;
}
