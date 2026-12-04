import { contextBridge, ipcRenderer } from "electron";

// The only bridge between the web app and the desktop shell.
contextBridge.exposeInMainWorld("musikeDesktop", {
  platform: process.platform,
  setTheme: (theme: "dark" | "light") => ipcRenderer.send("musike:theme", theme),
  setLanguage: (lang: string) => ipcRenderer.send("musike:lang", lang),
  retry: () => ipcRenderer.send("musike:retry"),
});

// FastMusike: Drive sign-in, self-update, this computer's name and the Identify song shortcut.
contextBridge.exposeInMainWorld("fastmusikeDesktop", {
  /** Built with the Google client (GitHub secrets GOOGLE_DESKTOP_CLIENT_*): Drive is offered only then. */
  googleReady: process.env.FASTMUSIKE_GOOGLE_READY === "1",
  googleConfigured: () => ipcRenderer.invoke("fastmusike:google-configured"),
  googleToken: (interactive: boolean) => ipcRenderer.invoke("fastmusike:google-token", interactive),
  googleSignOut: () => ipcRenderer.invoke("fastmusike:google-sign-out"),
  deviceName: () => ipcRenderer.invoke("fastmusike:device-name"),
  updateInstalled: () => ipcRenderer.invoke("fastmusike:update-installed"),
  updateCheck: () => ipcRenderer.invoke("fastmusike:update-check"),
  updateDownload: (info: unknown, onProgress: (fraction: number) => void) => {
    const listener = (_e: unknown, fraction: number) => onProgress(fraction);
    ipcRenderer.on("fastmusike:update-progress", listener);
    return ipcRenderer.invoke("fastmusike:update-download", info).finally(() => ipcRenderer.off("fastmusike:update-progress", listener));
  },
  updateInstall: (file: string) => ipcRenderer.invoke("fastmusike:update-install", file),
  updateInBrowser: (url: string) => ipcRenderer.invoke("fastmusike:update-browser", url),
  onIdentifyShortcut: (fn: () => void) => {
    ipcRenderer.on("fastmusike:identify", () => fn());
  },
});
