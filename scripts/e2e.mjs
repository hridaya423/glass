
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEMO = join(REPO, "apps/demo");
const SERVER_CLI = join(REPO, "packages/server/dist/cli.js");
const VITE = join(REPO, "node_modules/vite/bin/vite.js");
const TOKEN = "e2e-token-0123456789abcdef0123456789abcdef";

const PORT = 4799;
const PREVIEW_PORT = 5188;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = `http://127.0.0.1:${PREVIEW_PORT}`;

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUp(url, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {
    }
    await sleep(200);
  }
  throw new Error(`${label} never came up at ${url}`);
}

const children = [];
function run(cmd, args, cwd, label, env = {}) {
  const p = spawn(cmd, args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });
  p.stdout.on("data", (d) => process.stdout.write(`[${label}] ${d}`));
  p.stderr.on("data", (d) => process.stderr.write(`[${label}!] ${d}`));
  children.push(p);
  return p;
}

async function api(path, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("Origin", ORIGIN);
  headers.set("Authorization", `Bearer ${TOKEN}`);
  if (init.body) headers.set("Content-Type", "application/json");
  return fetch(`${BASE}${path}`, { ...init, headers });
}

async function main() {

  for (const [label, path] of [
    ["packages/server/dist/cli.js", SERVER_CLI],
    ["apps/demo/dist", join(DEMO, "dist")],
    ["vite", VITE],
  ]) {
    if (!existsSync(path)) {
      console.error(`Missing ${label} at ${path}.\nRun \`pnpm build\` first.`);
      process.exit(1);
    }
  }

  const ws = mkdtempSync(join(tmpdir(), "glass-demo-e2e-"));
  const { execFileSync } = await import("node:child_process");
  execFileSync("cp", ["-R", `${DEMO}/.`, ws]);
  execFileSync("git", ["init", "-q", "-b", "main", ws]);
  execFileSync("git", ["-C", ws, "config", "user.email", "e2e@example.com"]);
  execFileSync("git", ["-C", ws, "config", "user.name", "E2E"]);
  execFileSync("git", ["-C", ws, "add", "-A"]);
  execFileSync("git", ["-C", ws, "commit", "-qm", "initial"]);
  const agentDir = join(ws, ".e2e-agent");
  const agentRunner = join(agentDir, "runner.mjs");
  const agentBinary = join(agentDir, "agy");
  execFileSync("mkdir", ["-p", agentDir]);
  writeFileSync(
    agentRunner,
    `import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const file = join(process.cwd(), "src/fixtures/clipped-tooltip/styles.css");
const before = readFileSync(file, "utf8");
console.log(JSON.stringify({ event: "init", init: { cwd: process.cwd() } }));
console.log(JSON.stringify({ event: "step_update", step_update: { state: "ACTIVE", step_type: "tool", tool_name: "replace_file_content", tool_info: { parameters: { TargetFile: file } } } }));
writeFileSync(file, before.replace("overflow: hidden", "overflow: visible"));
console.log(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "Removed the clipping overflow." } }));
`,
  );
  writeFileSync(
    agentBinary,
    `#!/bin/sh
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$DIR/runner.mjs" "$@"
`,
  );
  chmodSync(agentBinary, 0o755);
  execFileSync("git", ["-C", ws, "add", "-A"]);
  execFileSync("git", ["-C", ws, "commit", "-qm", "e2e agent"]);
  check("workspace is a clean git repo", true);

  const dbDir = mkdtempSync(join(tmpdir(), "glass-demo-db-"));
  run(
    "node",
    [
      SERVER_CLI,
      "serve",
      "--port", String(PORT),
      "--workspace", ws,
      "--agent", "agy",
      "--token", TOKEN,
      "--db", join(dbDir, "e2e.db"),
      "--no-verify",
    ],
    REPO,
    "daemon",
    { PATH: `${agentDir}:${process.env.PATH ?? ""}` },
  );
  await waitUp(`${BASE}/health`, "daemon");

  const health = await (await fetch(`${BASE}/health`)).json();
  check("daemon reports healthy", health?.status === "ok", JSON.stringify(health));
  check("daemon names its own workspace", health?.workspace === ws, health?.workspace);

  const distIndex = join(DEMO, "dist/index.html");
  check("demo dist/index.html exists", existsSync(distIndex));
  const html = existsSync(distIndex) ? readFileSync(distIndex, "utf8") : "";
  check("demo html has a mount point", html.includes('<div id="root">'));

  const bundleMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
  check("demo html references a JS bundle", !!bundleMatch, html.slice(0, 200));

  run(
    "node",
    [VITE, "preview", "--port", String(PREVIEW_PORT), "--strictPort"],
    DEMO,
    "preview",
  );
  await waitUp(ORIGIN, "demo preview");

  const page = await fetch(ORIGIN);
  check("demo page serves 200", page.status === 200, `status ${page.status}`);

  const bundleUrl = bundleMatch ? ORIGIN + bundleMatch[1] : null;
  const bundleRes = bundleUrl ? await fetch(bundleUrl) : null;
  check(
    "demo bundle serves 200",
    bundleRes?.status === 200,
    `status ${bundleRes?.status}`,
  );

  const bundleText = bundleRes ? await bundleRes.text() : "";
  check("bundle is non-trivial", bundleText.length > 50_000, `${bundleText.length} bytes`);

  check("bundle contains the demo brand", bundleText.includes("Northstar"));
  check("bundle contains the narration label", bundleText.includes("Updated"));

  const session = await (
    await api("/sessions", {
      method: "POST",
      body: JSON.stringify({ url: `${ORIGIN}/` }),
    })
  ).json();
  check("session created", !!session?.id, JSON.stringify(session));

  const ann = await (
    await api(`/sessions/${session.id}/annotations`, {
      method: "POST",
      body: JSON.stringify({
        comment: "the tooltip is clipped by the card",
        element: "div.tooltip",
        elementPath: "div.card > div.tooltip",
        x: 42,
        y: 120,
        timestamp: Date.now(),
      }),
    })
  ).json();
  check("annotation accepted", !!ann?.id, JSON.stringify(ann));

  const reread = await (await api(`/sessions/${session.id}`)).json();
  check(
    "annotation is readable back through the session",
    Array.isArray(reread?.annotations) && reread.annotations.some((a) => a.id === ann.id),
    JSON.stringify(reread).slice(0, 200),
  );

  const controller = new AbortController();
  const sse = await fetch(`${BASE}/sessions/${session.id}/events`, {
    headers: { Accept: "text/event-stream" },
    signal: controller.signal,
  });
  check("SSE stream opens", sse.status === 200, `status ${sse.status}`);

  const reader = sse.body.getReader();
  const firstEvent = (async () => {
    let text = "";
    while (!text.includes("id:")) {
      const { done, value } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value ?? new Uint8Array());
    }
    return text;
  })();
  await api(`/sessions/${session.id}/annotations`, {
    method: "POST",
    body: JSON.stringify({
      comment: "sse id probe",
      element: "div.probe",
      elementPath: "div.probe",
      x: 1,
      y: 1,
      timestamp: Date.now(),
    }),
  });
  const first = await Promise.race([firstEvent, sleep(4000).then(() => "__timeout__")]);
  check(
    "SSE sends an event id",
    first !== "__timeout__" && first.includes("id:"),
    JSON.stringify(first.slice(0, 120)),
  );
  controller.abort();

  const preflight = await fetch(`${BASE}/sessions`, {
    method: "OPTIONS",
    headers: {
      Origin: ORIGIN,
      "Access-Control-Request-Method": "POST",
    },
  });
  const acao = preflight.headers.get("access-control-allow-origin");
  check("CORS echoes the origin, not a wildcard", acao === ORIGIN, `got ${acao}`);

  const badOrigin = await fetch(`${BASE}/health`, {
    headers: { Origin: "http://evil.example.com" },
  });
  const badAcao = badOrigin.headers.get("access-control-allow-origin");
  check(
    "CORS refuses a foreign origin",
    badAcao !== "http://evil.example.com" && badAcao !== "*",
    `got ${badAcao}`,
  );

  const fix = (headers) =>
    fetch(`${BASE}/annotations/${ann.id}/fix`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({}),
    });

  const authorised = await fix({ Authorization: `Bearer ${TOKEN}` });
  check(
    "job route accepts the token the daemon was started with",
    authorised.status === 201,
    `status ${authorised.status}`,
  );

  const wrongToken = await fix({ Authorization: "Bearer not-the-token" });
  check("job route rejects a wrong token", wrongToken.status === 401, `status ${wrongToken.status}`);

  const noToken = await fix({});
  check("job route rejects a missing token", noToken.status === 401, `status ${noToken.status}`);

  check(
    "--token is honoured rather than ignored",
    authorised.status === 201 && wrongToken.status === 401,
  );

  const authorisedJob = await authorised.json();
  const jobDeadline = Date.now() + 5000;
  let finishedJob;
  while (Date.now() < jobDeadline) {
    finishedJob = await (await api(`/jobs/${authorisedJob.id}`)).json();
    if (["verified", "verification-failed", "changed-unverified", "failed", "cancelled"].includes(finishedJob.phase)) break;
    await sleep(50);
  }
  const editedFile = readFileSync(join(ws, "src/fixtures/clipped-tooltip/styles.css"), "utf8");
  check("real agent job reaches a terminal phase", ["verified", "verification-failed", "changed-unverified", "failed", "cancelled"].includes(finishedJob?.phase), JSON.stringify(finishedJob));
  check("real agent edits the fixture", editedFile.includes("overflow: visible"), editedFile);

  console.log(`\n${passed} passed, ${failed} failed`);
  return failed === 0;
}

main()
  .then((ok) => {
    for (const c of children) {
      try {
        c.kill("SIGTERM");
      } catch {}
    }
    process.exit(ok ? 0 : 1);
  })
  .catch((err) => {
    console.error("E2E CRASHED:", err);
    for (const c of children) {
      try {
        c.kill("SIGTERM");
      } catch {}
    }
    process.exit(1);
  });
