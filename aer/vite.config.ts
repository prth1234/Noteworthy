import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import preact from "@preact/preset-vite";
import { releaseNoteBackgroundPlugin } from "../scripts/release-background.mjs";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd());
  return {
    plugins: [
      preact(),
      releaseNoteBackgroundPlugin(
        env.VITE_RELEASE_NOTES,
        path.resolve(__dirname, "../src/assets/release-notes-bg"),
      ),
    ],
    clearScreen: false,
    server: {
      port: 1421,
      strictPort: true,
    },
    build: {
      target: "safari15",
      minify: "esbuild",
      cssMinify: true,
      sourcemap: false,
    },
  };
});
