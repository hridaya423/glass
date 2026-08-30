import { defineConfig, type HttpProxy } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function daemonToken(): string | undefined {
  if (process.env.GLASS_TOKEN) return process.env.GLASS_TOKEN;
  try {
    return readFileSync(join(homedir(), ".glass", "token"), "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

const glassProxy = {
  target: process.env.GLASS_URL ?? "http://127.0.0.1:4747",
  rewrite: (path: string) => path.replace(/^\/glass/, ""),
  configure: (proxy: HttpProxy.Server) => {
    proxy.on("proxyReq", (request) => {
      const token = daemonToken();
      if (token) request.setHeader("Authorization", `Bearer ${token}`);
    });
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    host: "127.0.0.1",
    proxy: { "/glass": glassProxy },
  },
  preview: { proxy: { "/glass": glassProxy } },
});
