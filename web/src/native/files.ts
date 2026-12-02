import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/** MusikeFilesPlugin.java: "Save as" and the offline songs' files. */
export interface FilesPlugin {
  saveAs(options: { name: string; text: string; mime?: string }): Promise<{ saved: boolean }>;
  volumes(): Promise<{ volumes: { index: number; path: string; removable: boolean; free: number; total: number }[] }>;
  download(options: { id: string; url: string; ext: "fmka" | "fmkw"; volume: number; userAgent?: string }): Promise<{
    path: string;
    size: number;
  }>;
  cancel(options: { id: string }): Promise<void>;
  remove(options: { path: string }): Promise<void>;
  exists(options: { paths: string[] }): Promise<{ exists: boolean[] }>;
  move(options: { path: string; volume: number }): Promise<{ path: string }>;
  addListener(
    event: "progress",
    fn: (e: { id: string; received: number; total: number }) => void,
  ): Promise<PluginListenerHandle>;
}

export const Files = registerPlugin<FilesPlugin>("MusikeFiles");

/** Where the player fetches an offline song: served by OfflineWebViewClient.java, with byte ranges. */
export const offlineUrl = (path: string) => `${location.origin}/_fastmusike_offline_/${encodeURIComponent(path)}`;
