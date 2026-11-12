import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// Démo publique (`npm run build:demo`) : site statique dans dist-demo/, chemins
// relatifs pour être servi depuis n'importe quel dossier (GitHub Pages…).
const demoTitle = {
  name: "scrat-demo-title",
  transformIndexHtml: (html: string) => html.replace("<title>Scrat</title>", "<title>Scrat · démo</title>"),
};

// https://vite.dev/config/
export default defineConfig(async ({ mode }) => ({
  plugins: [react(), ...(mode === "demo" ? [demoTitle] : [])],
  base: mode === "demo" ? "./" : "/",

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
    outDir: mode === "demo" ? "dist-demo" : "dist",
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
