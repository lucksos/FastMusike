import { CapacitorHttp, registerPlugin } from "@capacitor/core";
import { makeDrive } from "../lib/driveRest";

/** Google sign-in on Android: native (MusikeGooglePlugin.java, scope drive.appdata only). */
const Google = registerPlugin<{ authorize(o: { interactive: boolean }): Promise<{ token: string }> }>("MusikeGoogle");

export const androidDrive = makeDrive({
  token: async (interactive) => (await Google.authorize({ interactive })).token,
  signOut: async (current) => {
    if (!current) return;
    // Withdraws the app's access to the account (the backups stay in Drive).
    await CapacitorHttp.post({ url: `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(current)}` });
  },
});
