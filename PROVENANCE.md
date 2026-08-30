# Provenance

Every file in this repository is one of three kinds:

- **`ours`** — original Glass work, MIT licensed.
- **`upstream`** — forked from Agentation and retained as upstream-derived source. PolyForm Shield 1.0.0.
- **`upstream-modified`** — forked from Agentation and changed by us. PolyForm
  Shield 1.0.0, because the licence travels with the code. The exact current
  changes are in the Git diff rather than embedded marker comments.

Upstream: <https://github.com/benjitaylor/agentation>, © 2026 Benji Taylor,
pinned at `8158a97c10c37e577b0a6e2d3175d143918216cd` (see `.upstream-pinned`).

---

## Root

| Path | Kind | Licence |
| --- | --- | --- |
| `LICENSE` | ours | — (dual notice) |
| `NOTICE` | ours | — (attribution) |
| `PROVENANCE.md` | ours | MIT |
| `pnpm-workspace.yaml` | ours | MIT |
| `package.json` | ours | MIT |
| `README.md` | ours | MIT |
| `.upstream-pinned` | ours | — (records the forked SHA) |

## `packages/server/` — ours (MIT)

The Glass daemon. Contains **no** upstream code. This is where all of the new
product value lives: voice handling, the agent launcher, the job queue, git
safety, the file watcher, and verification.

## `apps/demo/` — ours (MIT)

Demo fixtures written from scratch. See §"Why not the old demo" below.

## `apps/cloud-run/` — ours (MIT)

The optional Cloud Run service and its deployment script use Google ADK and
Gemini to produce an advisory plan before the local agent edits the workspace.

## `skills/` — ours (MIT)

---

## `packages/annotate/` — upstream-derived (PolyForm Shield 1.0.0)

Forked from `agentation/package`. `packages/annotate/LICENSE` is upstream's
licence, verbatim.

### `packages/annotate/src/glass/` — **ours (MIT)**

All Glass-authored browser code lives here and nowhere else inside the fork.
It imports nothing from outside `src/glass/` except through `src/index.ts`,
which is what keeps the MIT half liftable.

| File | What it is |
| --- | --- |
| `api.ts` | daemon client: sessions, annotations, voice upload, jobs, SSE |
| `types.ts` | wire types, duplicated from `@glass/server` on purpose |
| `use-glass-voice.ts` | the voice state machine and the undo window |
| `transcript-chip.tsx` | editable transcript chip, corrections, countdown |
| `voice/recorder.ts` | MediaRecorder wrapper, MIME negotiation, duration guards |
| `voice/hotkey.ts` | Alt+Space push-to-talk / toggle |
| `voice/types.ts` | shared voice types |

### Upstream source, file by file

| File | Kind | Notes |
| --- | --- | --- |
| `src/components/annotation-popup-css/` | upstream | annotation composer |
| `src/components/checkbox/` | upstream | |
| `src/components/design-mode/` | upstream | layout / wireframe mode |
| `src/components/help-tooltip/` | upstream | |
| `src/components/icon-transitions.module.scss` | upstream | |
| `src/components/icons.tsx` | upstream | icon set |
| `src/components/index.ts` | upstream | |
| `src/components/page-toolbar-css/` | upstream | **the toolbar and picker** |
| `src/components/switch/` | upstream | |
| `src/components/tooltip/` | upstream | |
| `src/globals.d.ts`, `src/scss.d.ts` | upstream | |
| `src/index.ts` | upstream-modified | Glass additions re-exported flat and under a `Glass` namespace |
| `src/types.ts` | upstream | `Annotation` shape, untouched |
| `src/utils/element-identification.ts` | upstream | selector + path ID, shadow-DOM crossing |
| `src/utils/freeze-animations.ts` | upstream | |
| `src/utils/generate-output.ts` | upstream | AFS markdown output |
| `src/utils/index.ts` | upstream | |
| `src/utils/react-detection.ts` | upstream | fiber walking, component names |
| `src/utils/react-detection.test.ts` | upstream | **inherited test — must stay green** |
| `src/utils/screenshot.ts` | upstream | element screenshot → our verification "before" |
| `src/utils/source-location.ts` | upstream | fiber `_debugSource` + stack-trace prober |
| `src/utils/source-location.test.ts` | upstream | **inherited test — must stay green** |
| `src/utils/storage.ts` | upstream | localStorage persistence |
| `src/utils/sync.ts` | upstream-modified | HTTP client; Glass adds audio upload + job routes |
| `src/components/page-toolbar-css/index.test.tsx` | upstream | **inherited test — must stay green** |

### Dropped from the fork

| Path | Why |
| --- | --- |
| `example/` | upstream's Next.js marketing site — not ours to ship |
| `package.json.tmp`, `vercel.json`, `hooks/` | build/deploy cruft, not relevant |
| `logo.svg`, `logo-dark.svg` | upstream branding |
| `AGENTS.md`, `CLAUDE.md` | upstream's agent instructions |
| `package-lock.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` | per-package lockfiles, replaced by the root workspace |

## `packages/mcp/` — upstream-derived (PolyForm Shield 1.0.0)

Forked from `agentation/mcp`. Upstream shipped no `LICENSE` file in this
directory (only at their repo root), so we copied it from
`packages/annotate/LICENSE` verbatim — same licence, same text.

| File | Kind | Notes |
| --- | --- | --- |
| `src/server/http.ts` | upstream | see status note below |
| `src/server/events.ts` | upstream | see status note below |
| `src/server/mcp.ts` | upstream | Glass job tools added — see status note below |
| `src/server/job-tools.test.ts` | **Glass** | 100% original. Tests for the tools below. |
| `src/server/sqlite.ts` | upstream | |
| `src/server/store.ts` | upstream | |
| `src/server/tenant-store.ts` | upstream | |
| `src/server/index.ts` | upstream | |
| `src/cli.ts` | upstream | |
| `src/index.ts` | upstream | |
| `src/types.ts` | upstream | |

> **Status: modified to add Glass job tools. This supersedes the correction
> that used to be here.**
>
> An earlier draft of this file described Glass job tools
> (`glass_run_job`, `glass_job_status`, `glass_revert`) that were **not in
> the code**. That was exactly the failure this project exists to prevent — a
> document asserting success that nobody verified — so the draft was corrected
> in public rather than quietly implemented later.
>
> They now exist. `glass_run_job`, `glass_job_status` and `glass_revert_job`
> are implemented in `src/server/mcp.ts`, covered by 22 tests in
> `src/server/job-tools.test.ts`, and advertised over real MCP stdio — the
> list below is from driving the built server, not from reading the source.
>
> Note that the real tool is `glass_revert_job`, not the `glass_revert` the
> old draft claimed. The draft's name is not being matched for the sake of
> matching it; the suffix makes the object of the verb unambiguous.
>
> Everything else in this package is upstream-derived. `packages/mcp/`
> is carried as an organ donor: it is the source of the HTTP/SSE/store
> patterns that `packages/server/` was designed against, and the reason the
> daemon's route shapes look the way they do.
>
> The Glass tools are named `glass_*` rather than `agentation_*` on purpose.
> The prefix marks the provenance boundary in a diff and in an agent's tool
> list: if it says `agentation_`, upstream wrote it; if it says `glass_`, we
> did.
>
> These tools are a **client of the daemon**, not a second implementation of
> it. They hold no job state and run no agents; they call the same
> authenticated routes the browser does, so there is exactly one job pipeline
> and one answer to "did it work".

---

## Why the split is shaped this way

The upstream-derived code is confined to exactly two packages, and everything
Glass-authored that lives *inside* one of them is confined to
`packages/annotate/src/glass/`. That means the MIT-licensed work can be
separated by deleting two directories, with no archaeology.

## Why not the old demo

The OpenClicky repo's `demo-buggy-app/` cannot demonstrate this product:
`src/App.css` has only `.page` and `.card`, `src/index.css` is 11 lines of
reset, and `src/App.tsx` renders nine class names that have **no CSS rule
anywhere** — including `.tooltip`. The tooltip therefore renders as a plain
inline `<span>`, never escapes the card, and `overflow: hidden` never clips it.
The advertised bug does not exist. Its `vite.config.ts` also omits
`strictPort`, so the port can drift and silently break the session binding.
`apps/demo/` is written fresh with three fixtures that reproduce for real.
