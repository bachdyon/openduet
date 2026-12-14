import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

import { DEV_PROXIED_PATH_PREFIXES } from "@t3tools/shared/devProxy";

// Served by the openduet server at /duet/ (same origin as the API, so the session cookie applies).
// In dev, this Vite proxies the API to the backend like apps/web does.
const backend = `http://127.0.0.1:${process.env.T3CODE_PORT ?? 13773}`;

export default defineConfig({
  base: "/duet/",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.PORT ?? 5734),
    strictPort: true,
    proxy: Object.fromEntries(
      DEV_PROXIED_PATH_PREFIXES.filter((prefix) => prefix !== "/duet").map((prefix) => [
        prefix,
        { target: backend, changeOrigin: false, ...(prefix === "/ws" ? { ws: true } : {}) },
      ]),
    ),
  },
  build: { outDir: "dist", emptyOutDir: true },
});
