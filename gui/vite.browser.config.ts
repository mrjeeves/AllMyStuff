import { defineConfig } from "vite";
import { sandboxBuild } from "./sandbox-build";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  // Resolve the shared package worker beside the deployed /app/runtime/ JS.
  base: "./",
  plugins: [svelte(),sandboxBuild()],
  define: { "import.meta.env.AMS_WALLPAPERS": JSON.stringify("/app/runtime/wallpapers") },
  resolve: { conditions: ["browser", "module", "import", "default"] },
  build: {
    target: "es2022",
    outDir: "dist-browser/app/runtime",
    lib: {
      entry: {
        "ams-app": "src/browser-app.svelte.ts",
        "ams-browser": "src/browser/index.mjs",
      },
      formats: ["es"],
      fileName: (_format, name) => name + ".js",
      cssFileName: "ams-app",
    },
  },
});
