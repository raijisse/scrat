import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// iOS builds are a thin remote client of the Mac's server: bake in the Mac's
// Tailscale URL so the app talks to it. Desktop/web builds keep same-origin ("").
// Tauri sets TAURI_ENV_PLATFORM during mobile builds; an explicit
// VITE_SCRAT_REMOTE_URL env var still wins if provided.
// @ts-expect-error process is a nodejs global
if (process.env.TAURI_ENV_PLATFORM?.toLowerCase() === "ios" && !process.env.VITE_SCRAT_REMOTE_URL) {
  // @ts-expect-error process is a nodejs global
  process.env.VITE_SCRAT_REMOTE_URL = "https://macbook-pro-de-rgis.taila47a60.ts.net";
}

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          // Split recharts into its own chunk (~430 KB) so the main app shell loads first.
          recharts: ["recharts"],
          // React + router travel together
          react: ["react", "react-dom", "react-router-dom"],
        },
      },
    },
  },
}));
