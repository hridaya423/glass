
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(REPO, "packages/mcp/dist/cli.js");

if (!existsSync(CLI)) {
  console.error(`Missing ${CLI}.\nRun \`pnpm build\` first.`);
  process.exit(1);
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  ok ? passed++ : failed++;
}

const child = spawn("node", [CLI, "server", "--mcp-only"], {
  stdio: ["pipe", "pipe", "inherit"],
});

let out = "";
child.stdout.on("data", (d) => (out += d));

const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "glass-check-mcp", version: "1.0.0" },
  },
});

setTimeout(() => {
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
}, 600);

setTimeout(() => {
  child.kill();

  const messages = out
    .split("\n")
    .filter((l) => l.trim().startsWith("{"))
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  const list = messages.find((m) => m.id === 2);
  if (!list?.result?.tools) {
    console.log("FAIL  no tools/list response");
    console.log(out.slice(0, 2000));
    process.exit(1);
  }

  const tools = list.result.tools;
  const names = tools.map((t) => t.name);
  console.log(`advertised ${names.length} tools: ${names.join(", ")}\n`);

  for (const name of ["glass_run_job", "glass_job_status", "glass_revert_job"]) {
    const tool = tools.find((t) => t.name === name);
    check(`${name} is advertised`, !!tool);
    check(
      `${name} has a real description`,
      !!tool?.description && tool.description.length > 40,
    );
    check(
      `${name} declares required args`,
      Array.isArray(tool?.inputSchema?.required) && tool.inputSchema.required.length > 0,
    );
  }

  
  for (const upstream of [
    "glass_list_sessions",
    "glass_get_session",
    "glass_get_pending",
    "glass_get_all_pending",
    "glass_acknowledge",
    "glass_resolve",
    "glass_dismiss",
    "glass_reply",
    "glass_watch_annotations",
  ]) {
    check(`upstream ${upstream} still advertised`, names.includes(upstream));
  }

  
  const status = tools.find((t) => t.name === "glass_job_status");
  check(
    "glass_job_status explains the terminal phases",
    /verification-failed/.test(status?.description ?? ""),
  );
  const run = tools.find((t) => t.name === "glass_run_job");
  check(
    "glass_run_job says the agent runs in the background",
    /background|asynchronous|poll/i.test(run?.description ?? ""),
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}, 2500);
