import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const daemon = { "/api": { target: "http://127.0.0.1:4317", changeOrigin: false } };

export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: { host: "127.0.0.1", port: 5317, proxy: daemon },
  preview: { host: "127.0.0.1", proxy: daemon },
});
