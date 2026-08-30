#!/usr/bin/env node

import { existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { createDaemon } from "./daemon.js";
import { glassHome, readOrCreateToken, tokenPath, dbPath } from "./config.js";
import { availableProviders } from "./transcribe/index.js";
import { listRunners } from "./agents/runner.js";
import { HELP, parseArgs, type Flags } from "./cli-args.js";

function out(s: string): void {
  process.stdout.write(s + "\n");
}

function isGitRepo(path: string): boolean {
  try {
    const st = statSync(path);
    return st.isDirectory() && existsSync(`${path}/.git`);
  } catch {
    return false;
  }
}

function which(cmd: string): string | null {
  try {
    return execFileSync("which", [cmd], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

async function doctor(): Promise<void> {
  const cwd = process.cwd();
  const ok = (b: boolean) => (b ? "ok  " : "FAIL");
  const lines: string[] = ["", "Glass doctor", ""];

  lines.push(`${ok(true)}       node ${process.version}`);
  lines.push(`${ok(true)}       home ${glassHome()}`);

  const repo = isGitRepo(cwd);
  lines.push(
    `${ok(repo)}       workspace ${cwd}${repo ? "" : "  (not a git repo — Glass refuses to edit it)"}`
  );

  const providers = availableProviders();
  lines.push(
    `${ok(providers.length > 0)}       transcription ${
      providers.length > 0
        ? providers.join(", ")
        : "none. Set ELEVENLABS_API_KEY / GROQ_API_KEY / OPENAI_API_KEY / DEEPGRAM_API_KEY, or GLASS_TRANSCRIBE=none to type instead."
    }`
  );

  const runners = listRunners();
  if (runners.length === 0) {
    lines.push("FAIL       agent runners: none registered");
  } else {
    for (const r of runners) {
      let available = false;
      try {
        available = await r.isAvailable();
      } catch {
        available = false;
      }
      lines.push(`${ok(available)}       agent ${r.id} (${r.label})`);
    }
  }

  for (const cmd of ["git"]) {
    const p = which(cmd);
    lines.push(`${ok(!!p)}       ${cmd} ${p ?? "not on PATH"}`);
  }

  lines.push("");
  out(lines.join("\n"));
  if (!repo || providers.length === 0) process.exitCode = 1;
}

async function serve(flags: Flags): Promise<void> {
  const workspace = resolve(
    typeof flags["workspace"] === "string"
      ? flags["workspace"]
      : (process.env.GLASS_WORKSPACE ?? process.cwd())
  );

  if (!isGitRepo(workspace)) {
    out(
      `\nRefusing to start: ${workspace} is not a git repository.\n` +
        `Glass edits files and offers one-key revert, which requires git.\n` +
        `Run \`git init\` there, or pass --workspace <a git repo>.\n`
    );
    process.exitCode = 1;
    return;
  }

  const daemon = createDaemon({
    port: typeof flags["port"] === "string" ? Number(flags["port"]) : undefined,
    workspace,
    agent: typeof flags["agent"] === "string" ? flags["agent"] : undefined,
    transcribe: typeof flags["transcribe"] === "string" ? flags["transcribe"] : undefined,
    token: typeof flags["token"] === "string" ? flags["token"] : undefined,
    dbPath: typeof flags["db"] === "string" ? flags["db"] : undefined,
    quiet: flags["quiet"] === true,
    watch: flags["no-watch"] !== true,
    verify: flags["no-verify"] !== true,
  });

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    out("\nStopping Glass.");
    daemon.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    await daemon.start();
  } catch (err) {
    const message = (err as NodeJS.ErrnoException).message ?? String(err);
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      out(`\nPort ${daemon.config.port} is already in use.`);
      out(`Is a Glass daemon already running? Try --port <something else>.\n`);
    } else {
      out(`\nFailed to start: ${message}\n`);
    }
    process.exitCode = 1;
    daemon.stop();
  }
}

async function main(): Promise<void> {
  const { command, flags, unknown } = parseArgs(process.argv.slice(2));

  if (unknown.length > 0) {
    out(
      `\nUnknown flag(s): ${unknown.map((f) => `--${f}`).join(", ")}\n` +
        `Glass refuses to start rather than ignore them — a flag that does\n` +
        `nothing is how you end up believing you set something you did not.\n` +
        `${HELP}`
    );
    process.exitCode = 1;
    return;
  }

  switch (command) {
    case "serve":
      return serve(flags);
    case "doctor":
      return doctor();
    case "token":
      out(readOrCreateToken());
      return;
    case "help":
    case "--help":
    case "-h":
      out(HELP);
      return;
    default:
      out(`Unknown command: ${command}\n${HELP}`);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  out(`\n${(err as Error).stack ?? String(err)}\n`);
  process.exitCode = 1;
});

export { HELP, parseArgs, doctor };
export { dbPath, tokenPath };
