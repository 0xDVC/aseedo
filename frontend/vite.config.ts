import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

function backendPort(mode: string): string {
  const env = loadEnv(mode, process.cwd(), "");
  return env.ASEEDO_PORT || env.ARCH_PORT || "3210";
}

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    // AudioWorklet must load via separate URL; inline data: URLs get wrong MIME in some browsers.
    assetsInlineLimit: 0
  },
  server: {
    proxy: {
      "/ws": {
        target: `http://127.0.0.1:${backendPort(mode)}`,
        ws: true
      },
      "/api": {
        target: `http://127.0.0.1:${backendPort(mode)}`
      }
    }
  }
}));
