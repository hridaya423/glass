#!/usr/bin/env node

import { startHttpServer } from "./http.js";
import { startMcpServer, setApiKey } from "./mcp.js";

export { startHttpServer, setCloudApiKey } from "./http.js";
export { startMcpServer, setApiKey } from "./mcp.js";
export * from "./store.js";

function parseArgs(): { port: number; mcpOnly: boolean; httpUrl: string } {
  const args = process.argv.slice(2);
  let port = 4747;
  let mcpOnly = false;
  let httpUrl = "http://localhost:4747";

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && args[i + 1]) {
      const parsed = parseInt(args[i + 1], 10);
      if (!isNaN(parsed) && parsed > 0 && parsed < 65536) {
        port = parsed;
        if (!args.includes("--http-url")) {
          httpUrl = `http://localhost:${port}`;
        }
      }
      i++;
    }
    if (args[i] === "--mcp-only") {
      mcpOnly = true;
    }
    if (args[i] === "--http-url" && args[i + 1]) {
      httpUrl = args[i + 1];
      i++;
    }
  }

  return { port, mcpOnly, httpUrl };
}

async function main(): Promise<void> {
  const { port, mcpOnly, httpUrl } = parseArgs();

  if (!mcpOnly) {
    startHttpServer(port);
  }

  await startMcpServer(httpUrl);
}
