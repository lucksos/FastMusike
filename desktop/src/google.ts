import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { app, BrowserWindow, safeStorage, shell } from "electron";

/**
 * Google sign-in for the Drive backup and sync on Windows (FastMusike), the way Google prescribes for desktop
 * apps: the browser opens Google's consent page, Google sends the answer back to a one-time address on this
 * computer (127.0.0.1), and a PKCE code proves it's the same app. Scope: drive.appdata only (the hidden app
 * folder; nothing else in Drive is visible).
 *
 * The client id and "secret" come from the build (GitHub secrets GOOGLE_DESKTOP_CLIENT_ID and
 * GOOGLE_DESKTOP_CLIENT_SECRET, an OAuth client of type "Desktop app"). Google says outright that a desktop app's
 * secret can't be kept secret; it's only part of the protocol. Without them, Drive is simply not offered
 * (FastMusike's builds have them from fast.21 on).
 * The refresh token is kept encrypted with Windows' own data protection (safeStorage), in userData/google.bin.
 */

const CLIENT_ID = process.env.FASTMUSIKE_GOOGLE_CLIENT_ID ?? "";
const CLIENT_SECRET = process.env.FASTMUSIKE_GOOGLE_CLIENT_SECRET ?? "";
const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export const googleConfigured = !!CLIENT_ID && !!CLIENT_SECRET;

const file = () => path.join(app.getPath("userData"), "google.bin");
let access: { token: string; expires: number } | null = null;
let signingIn: Promise<string> | null = null;

function readRefresh(): string | null {
  try {
    if (!existsSync(file())) return null;
    const raw = readFileSync(file());
    const text = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(raw) : raw.toString("utf8");
    return (JSON.parse(text) as { refresh?: string }).refresh ?? null;
  } catch {
    return null;
  }
}

function saveRefresh(refresh: string) {
  const text = JSON.stringify({ refresh });
  writeFileSync(file(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text, "utf8"));
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...params }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    error?: string;
  };
  if (!res.ok || !body.access_token) throw Object.assign(new Error(body.error ?? `Google answered ${res.status}`), { code: body.error });
  access = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  if (body.refresh_token) saveRefresh(body.refresh_token);
  return body.access_token;
}

const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;background:#0B0C0F;color:#ECEEF2;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2>${title}</h2><p>${text}</p></div>`;

/** Opens Google's consent page in the browser and waits for its answer on a one-time local address. */
function signIn(): Promise<string> {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("hex");

  return new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/") {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get("code");
      const ok = !!code && url.searchParams.get("state") === state;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        ok
          ? page("FastMusike conectado", "Pode fechar esta aba e voltar ao FastMusike.")
          : page("Não conectado", "O Google não autorizou. Volte ao FastMusike e tente de novo."),
      );
      clearTimeout(timer);
      server.close();
      BrowserWindow.getAllWindows()[0]?.focus();
      if (!ok) return reject(new Error(url.searchParams.get("error") ?? "denied"));
      const redirect = `http://127.0.0.1:${(server.address() as AddressInfo | null)?.port ?? port}`;
      tokenRequest({ grant_type: "authorization_code", code: code!, code_verifier: verifier, redirect_uri: redirect }).then(resolve, reject);
    });
    let port = 0;
    // Five minutes to finish in the browser.
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("timeout"));
    }, 5 * 60_000);
    server.listen(0, "127.0.0.1", () => {
      port = (server.address() as AddressInfo).port;
      const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      auth.search = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: `http://127.0.0.1:${port}`,
        response_type: "code",
        scope: SCOPE,
        code_challenge: challenge,
        code_challenge_method: "S256",
        access_type: "offline",
        prompt: "consent",
        state,
      }).toString();
      void shell.openExternal(auth.toString());
    });
  });
}

/** A current access token; Google's consent page in the browser first when `interactive` and not signed in. */
export async function googleToken(interactive: boolean): Promise<string> {
  if (!googleConfigured) throw new Error("not configured");
  if (access && access.expires > Date.now() + 60_000) return access.token;
  const refresh = readRefresh();
  if (refresh) {
    try {
      return await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
    } catch (e) {
      // Access withdrawn in the Google account: start over.
      if ((e as { code?: string }).code === "invalid_grant") rmSync(file(), { force: true });
      else throw e;
    }
  }
  if (!interactive) throw new Error("not signed in");
  signingIn ??= signIn().finally(() => (signingIn = null));
  return signingIn;
}

/** Signs out: withdraws the app's access in the Google account and forgets the token (the files stay in Drive). */
export async function googleSignOut(): Promise<void> {
  const refresh = readRefresh();
  access = null;
  rmSync(file(), { force: true });
  if (refresh) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST" }).catch(() => {});
  }
}
