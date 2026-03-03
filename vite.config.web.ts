import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  root: ".",
  build: {
    outDir: "dist-web",
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, "web.html"),
    },
  },
});
