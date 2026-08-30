<p align="center">
  <img src="assets/glass-cursor-mascot.png" alt="Glass cursor mascot" width="240" />
</p>

<h1 align="center">Glass</h1>

<p align="center"><strong>Point at a UI bug. Speak the fix. Watch the code change.</strong></p>

Glass turns visual feedback into a verified repository edit. Select the element that looks wrong, save the annotation, and press Speak. Glass combines your transcript with browser and source context, sends the task to a background AGY coding agent, streams progress back to the page, and keeps the result reversible through a Git checkpoint.

## Run it locally

From the repository root:

    pnpm install
    pnpm build
    node packages/server/dist/cli.js serve --workspace /path/to/a/git/repository
    pnpm --filter @glass/demo dev

Open http://127.0.0.1:5173. The daemon listens on http://127.0.0.1:4747, and the demo proxies its requests there. The workspace passed to the daemon must be a Git repository. The installed server binary exposes the same command as glass serve.

The demo opens on a realistic analytics dashboard with one deliberate defect: the revenue tooltip is clipped by its card. Select the tooltip, save the annotation, press Speak, and describe the problem. Stop recording to review the transcript, then send it to the agent. Alt+Space provides the same push-to-talk flow for keyboard users. The toolbar shows each job phase while the watcher and Vite HMR repaint the page after the edit.

![Glass architecture](docs/glass-architecture-handdrawn/glass-architecture.png)

## The local loop

The product path is:

    browser toolbar -> local daemon -> Git checkpoint -> AGY agent
          ^                 |                 |
          |                 +-- SSE events ---+
          +----------- watcher and Vite HMR

The browser captures the element selector, geometry, nearby text, accessibility data, computed styles, React component information, and a source-file hint when one can be resolved. The daemon creates the annotation, accepts recorded audio when a provider is configured, and queues one job at a time. AGY runs against the configured workspace and the daemon verifies the changed files with the repository's local typecheck and build tools.

Glass does not reload a Vite page after every write. The file watcher narrates the change and Vite repaints it, which preserves the page state. A page without HMR can reload as a fallback.

## Cloud Run planner

Cloud Run is an optional planning step before the local edit:

    browser -> local daemon -> Cloud Run /plan -> local AGY -> edit and verify

The service in apps/cloud-run uses Google ADK with a Gemini model through Vertex AI. Its /plan endpoint receives the complaint and selected browser evidence, then returns a short advisory plan. It never receives the workspace and cannot edit files. The local AGY runner remains responsible for repository access, the Git checkpoint, the edit, and verification. If the planner is unavailable, the local runner logs the failure and continues with its normal prompt.

Authenticate gcloud for the project that will host the service, then deploy it from the repository root:

    gcloud auth application-default login
    GOOGLE_CLOUD_PROJECT=your-project \
      pnpm deploy:cloud-run

The deployment script defaults to the Cloud Run region europe-west1, the Vertex AI location global, the service name glass-agent-planner, and the model gemini-3.5-flash. Set CLOUD_RUN_REGION, CLOUD_RUN_SERVICE, GOOGLE_CLOUD_LOCATION, or GLASS_CLOUD_MODEL to change those values. Check the service after deployment:

    curl https://<service-url>/health

Run the local daemon with the returned service URL:

    GLASS_CLOUD_RUN_URL=https://<service-url> \
      node packages/server/dist/cli.js serve --workspace /path/to/a/git/repository

The deployment script grants unauthenticated access so a local daemon can call the planner without a separate Google identity. That is suitable for a hackathon demo, but a production deployment should put authentication and quota controls in front of /plan because each request can consume model quota. Building and testing Glass never creates a Cloud Run resource.

The repository-backed architecture map is in [docs/glass-architecture.html](docs/glass-architecture.html). A hand-drawn publishing set, including PNG, SVG, MP4, GIF, and an editable Excalidraw source, is in [docs/glass-architecture-handdrawn](docs/glass-architecture-handdrawn).

## Voice input

Recorded audio uses the first available provider when GLASS_TRANSCRIBE is auto. Configure one of these variables:

| Provider | Environment variable |
| --- | --- |
| ElevenLabs | ELEVENLABS_API_KEY |
| Groq | GROQ_API_KEY |
| OpenAI | OPENAI_API_KEY |
| Deepgram | DEEPGRAM_API_KEY |

When no provider is available, the browser Web Speech API can supply the transcript where supported. You can also set GLASS_TRANSCRIBE=none and type the complaint instead. glass doctor reports the providers and agent runners found on the current machine.

## Safety and verification

The daemon binds to 127.0.0.1 and only accepts loopback origins for CORS. Read routes preserve legacy protocol compatibility, while voice upload and repository-changing routes require the bearer token stored at ~/.glass/token. The Vite proxy reads that token on the server side, so it does not enter the browser bundle or an SSE URL.

Glass refuses to edit a non-Git workspace. Before an agent runs, it saves a checkpoint and temporarily stashes dirty work. Revert restores the agent changes and the user's previous work. The runner trusts the resulting Git status instead of an agent success flag, so an agent that was blocked from writing cannot produce a false green result.

Verification reports three different outcomes. verified means a local check passed, verification-failed means a check ran and implicated the change, and changed-unverified means the workspace had no usable check. Missing tools, timeouts, and broken verifiers stay in the last category because they do not prove that the edit is bad.

## Demo fixtures

apps/demo is a Vite app with three deliberately broken widgets:

| Fixture | Defect | Intended fix |
| --- | --- | --- |
| clipped-tooltip | The card clips its tooltip with overflow: hidden | Remove or relax the clipping |
| flex-overflow | The filename flex item refuses to shrink | Add min-width: 0 |
| z-index-stacking | The dropdown is painted behind the sticky header | Raise the dropdown stacking order |

Each fixture has an expected.txt file describing the bug, a realistic spoken report, the smallest acceptable fix, and changes the agent must avoid. Run pnpm check:fixtures to confirm that the source defects are still present. The checker uses structural CSS assertions, so it does not depend on comments in the fixture source.

## Development checks

Run these from the repository root:

    pnpm build
    pnpm typecheck
    pnpm test
    pnpm check:fixtures
    pnpm check:mcp
    pnpm e2e

The end-to-end check builds the demo, starts a real daemon and preview server, drives the HTTP and SSE paths, verifies CORS and bearer-token behavior, and uses a deterministic fake AGY executable to edit a temporary fixture. It does not require Antigravity credentials. A real local run still requires the AGY executable to be available on PATH.

The MCP check drives the built server over a real stdio pipe and confirms that the Glass annotation and background-job tools are advertised. The server, annotate, MCP, and Cloud Run packages have separate Vitest suites under their package directories.

## Repository and licensing

packages/server, apps/cloud-run, apps/demo, and the Glass browser code in packages/annotate/src/glass are original Glass work under the MIT License. packages/annotate and packages/mcp also contain Agentation-derived code under PolyForm Shield 1.0.0. The exact boundary, upstream revision, and attribution files are recorded in [PROVENANCE.md](PROVENANCE.md).

The final Cap recording timeline and ElevenLabs narration are in [docs/final-video-script.md](docs/final-video-script.md).

## Current limits

Glass runs one repository job at a time because concurrent agents would make a shared working tree and its checkpoint ambiguous. The queue is in memory; jobs found in the database after a daemon restart are marked interrupted rather than resumed. The daemon is a local development service, and the optional Cloud Run planner is the only hosted component. A visual verification interface exists, but no visual judge is configured yet.
