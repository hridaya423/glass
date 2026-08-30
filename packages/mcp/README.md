# Glass MCP server

`@glass/mcp` connects Glass browser annotations to an MCP-compatible coding agent. It runs an HTTP service for the toolbar and an MCP server over standard input and output.

## Run

```bash
pnpm --filter @glass/mcp build
pnpm --filter @glass/mcp start
```

The service listens on port `4747` by default. Run `glass-mcp doctor` to check the local configuration. Set `GLASS_STORE` to choose a different SQLite file.

## Tools

The server exposes `glass_list_sessions`, `glass_get_session`, `glass_get_pending`, `glass_get_all_pending`, `glass_acknowledge`, `glass_resolve`, `glass_dismiss`, `glass_reply`, `glass_watch_annotations`, `glass_run_job`, `glass_job_status`, and `glass_revert_job`.

These tools let an agent read selected browser evidence, acknowledge work, run a background coding job, report progress, resolve the annotation, or restore the checkpoint created before the change.

## Develop

```bash
pnpm --filter @glass/mcp test
pnpm --filter @glass/mcp typecheck
pnpm --filter @glass/mcp build
```

Glass began as a fork of Agentation MCP. Licensing and attribution are recorded in the repository's `NOTICE` and `PROVENANCE.md` files.
