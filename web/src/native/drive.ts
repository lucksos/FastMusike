import { CapacitorHttp, registerPlugin } from "@capacitor/core";
import { makeDrive } from "../lib/driveRest";

/**
 * Google sign-in on the phone, native: MusikeGooglePlugin.java on Android (Google Play services), MusikeGoogle.swift
 * on the iPhone (Google's page in a secure browser sheet). Scope drive.appdata only.
 */
const Google = registerPlugin<{
  authorize(o: { interactive: boolean }): Promise<{ token: string }>;
  /** iPhone: forgets the saved sign-in (Android's comes from the system account). */
  signOut(): Promise<void>;
}>("MusikeGoogle");

export const androidDrive = makeDrive({
  token: async (interactive) => (await Google.authorize({ interactive })).token,
  signOut: async (current) => {
    await Google.signOut().catch(() => {});
    if (!current) return;
    // Withdraws the app's access to the account (the backups stay in Drive).
    await CapacitorHttp.post({ url: `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(current)}` });
  },
});
