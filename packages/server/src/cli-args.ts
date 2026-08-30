
import { DEFAULT_PORT } from "./config.js";
import { PROVIDERS } from "./transcribe/index.js";

export const HELP = `
Glass — speak at a bug, watch an agent fix it.

  glass serve [options]     Start the daemon. Ctrl-C to stop.
    --port <n>              Port to listen on (default ${DEFAULT_PORT})
    --workspace <path>      Repo the agent edits (default: cwd)
    --agent <id>            Agent runner to use (default: agy)
    --transcribe <id>       auto | ${PROVIDERS.map((p) => p.id).join(" | ")}
    --token <t>             Bearer token. Default: ~/.glass/token, or GLASS_TOKEN
    --db <path>             SQLite file. Default: ~/.glass/glass.db
    --quiet                 Suppress the startup banner
    --no-watch              Do not watch the workspace for file changes
    --no-verify             Do not run typecheck/build after a change

  Unknown flags are an error, not a no-op.

  glass doctor              Report what Glass found on this machine.
  glass token               Print the bearer token.
  glass help                This message.

Environment:
  GLASS_PORT  GLASS_AGENT  GLASS_TRANSCRIBE  GLASS_TOKEN  GLASS_WORKSPACE  GLASS_CLOUD_RUN_URL
  ELEVENLABS_API_KEY  GROQ_API_KEY  OPENAI_API_KEY  DEEPGRAM_API_KEY
`;

export const KNOWN_FLAGS = new Set([
  "port",
  "workspace",
  "agent",
  "transcribe",
  "token",
  "db",
  "quiet",
  "no-watch",
  "no-verify",
]);

export type Flags = Record<string, string | boolean>;

export type ParsedArgs = {
  command: string;
  flags: Flags;
  
  unknown: string[];
};

export function parseArgs(argv: string[]): ParsedArgs {
  const flags: Flags = {};
  const unknown: string[] = [];
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (!KNOWN_FLAGS.has(key)) {
        unknown.push(key);
      }
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { command: positional[0] ?? "serve", flags, unknown };
}
