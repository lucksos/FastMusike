import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The page party guests open (src/party): a small site of its own, published to Firebase Hosting (firebase.json). */
export default defineConfig({
  root: path.join(here, "party-page"),
  build: { outDir: path.join(here, "dist-party"), emptyOutDir: true },
  plugins: [react(), tailwindcss()],
  server: { fs: { allow: [path.join(here, "..")] } },
});
