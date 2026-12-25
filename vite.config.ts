import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { releaseNoteBackgroundPlugin } from "./scripts/release-background.mjs";

function offlineApp(): Plugin {
  return {
    name: "noteworthy-offline-app",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const publicFiles = [
          "manifest.webmanifest",
          "icons/noteworthy-32.png",
          "icons/noteworthy-180.png",
          "icons/noteworthy-192.png",
          "icons/noteworthy-512.png",
        ];
        const worker = readFileSync("scripts/web-service-worker.js", "utf8");
        const hash = createHash("sha256").update(worker);
        for (const item of Object.values(bundle)) {
          hash.update(item.fileName).update(item.type === "asset" ? item.source : item.code);
        }
        for (const file of publicFiles) hash.update(readFileSync(path.join("public", file)));
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: worker
            .replace("__NOTEWORTHY_PRECACHE__", JSON.stringify([...Object.keys(bundle), ...publicFiles]))
            .replace("__NOTEWORTHY_BUILD__", hash.digest("hex").slice(0, 16)),
        });
      },
    },
  };
}

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(({ mode }) => {
  const native = mode === "tauri";
  const env = loadEnv(mode, process.cwd());
  const base = env.VITE_WEB_BASE || "/";
  if (!native && (!base.startsWith("/") || !base.endsWith("/") || base.startsWith("//"))) {
    throw new Error("VITE_WEB_BASE must be an absolute path with leading and trailing slashes.");
  }
  return {
    base: native ? "/" : base,
    // Web builds use an explicit public allowlist. There is no VITE_ fallback.
    envPrefix: ["NOTEWORTHY_NO_AUTOMATIC_ENV_"],
    define: {
      "import.meta.env.VITE_GOOGLE_CLIENT_ID": JSON.stringify(env.VITE_GOOGLE_CLIENT_ID || ""),
      "import.meta.env.VITE_GOOGLE_IOS_CLIENT_ID": JSON.stringify(native ? env.VITE_GOOGLE_IOS_CLIENT_ID || "" : ""),
      "import.meta.env.VITE_RELEASE_NOTES": JSON.stringify(env.VITE_RELEASE_NOTES || ""),
      __NOTEWORTHY_NATIVE_BUILD__: JSON.stringify(native),
      __NOTEWORTHY_NATIVE_GOOGLE_SECRET__: JSON.stringify(native ? env.VITE_GOOGLE_CLIENT_SECRET || "" : ""),
    },
    plugins: [
      tailwindcss(),
      react(),
      releaseNoteBackgroundPlugin(
        env.VITE_RELEASE_NOTES,
        path.resolve(__dirname, "src/assets/release-notes-bg"),
      ),
      ...(native ? [] : [offlineApp()]),
    ],
    resolve: {
      alias: { "@": path.resolve(__dirname, "./src") },
    },
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
      watch: { ignored: ["**/src-tauri/**"] },
    },
  };
});
