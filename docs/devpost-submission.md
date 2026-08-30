# Glass

## Tagline

Point at a UI bug. Speak the fix. Watch the code change.

## Track

The Taskmaster

## Inspiration

Visual bug reports lose their most useful context as soon as they become tickets. A reviewer sees the broken element, but the coding agent receives a screenshot, a vague sentence, and no reliable path back to the responsible source. Glass keeps that context intact and turns the report into a safe background task.

## What it does

Glass adds an annotation and voice layer to a running web application. The user selects the broken element, saves an annotation, and speaks the desired correction. Glass captures the transcript together with the element selector, geometry, nearby text, accessibility information, computed styles, React component ancestry, and a source-file hint.

The local daemon creates a Git checkpoint and launches an AGY coding agent against the selected repository. Job phases stream to the browser over server-sent events while the user continues reviewing the page. When the edit lands, Vite updates the interface in place. Glass reports the changed files and verification result, and the checkpoint can restore the repository if the result is wrong.

For complex instructions, the daemon can call a planner deployed on Google Cloud Run. That service uses Google ADK and Gemini 3.5 Flash through Vertex AI to turn the complaint and browser evidence into an implementation plan. The cloud service never receives repository contents or write access; the local agent remains the only component allowed to edit code.

## How we built it

The browser surface is a React and TypeScript annotation toolbar. A local Node.js daemon owns job scheduling, Git safety, transcription, verification, file watching, and the SSE event stream. AGY performs the background code edit. The hosted planner is a separate Cloud Run service built with Google ADK and Gemini 3.5 Flash on Vertex AI.

The boundary is deliberate: multimodal intent planning can scale in Google Cloud, while source code and credentials stay on the developer's machine. The Cloud Run planner returns advice, not side effects. The daemon validates the request, checkpoints the repository, runs one job at a time, verifies the changed files, and exposes an idempotent revert operation.

## Challenges

The hardest part was making agent success mean something. A coding process can exit successfully without changing a file, and an existing repository can already have failing checks. Glass trusts Git state rather than an agent status flag, compares verification failures with the changed-file set, and distinguishes a verified change, a proven regression, and a change that could not be checked.

Voice input also needed a visible, recoverable flow. Glass supports push-to-talk with Alt+Space and an explicit Speak button, shows a recording state, stops into transcript review, and sends only after the user confirms the text.

## Accomplishments

Glass completes the full path from visual selection to a reversible repository edit. The implementation includes a real background queue, persisted job events, authenticated mutation routes, loopback-only CORS, source-context capture, speech fallback, live page updates, verification, and safe revert behavior. The automated suite covers 363 unit and integration tests plus a 24-step end-to-end run that starts a real daemon, opens the built demo, creates an annotation, launches an agent, observes SSE events, and confirms the fixture changed.

## What we learned

Autonomy is mostly boundary design. The model is only one part of the system; the useful product comes from preserving context, making progress observable, defining who may edit the repository, and refusing to claim verification when no reliable check ran. Separating cloud planning from local execution produced a cleaner security story and a simpler deployment model.

## What's next

The next step is visual verification against the original selected region, followed by durable queue storage for jobs that should survive a daemon restart. The same context pipeline can also support design-system migrations and accessibility remediation across multiple selected elements.

## Technologies

Gemini 3.5 Flash, Vertex AI, Google ADK, Google Cloud Run, TypeScript, React, Node.js, Vite, AGY, SQLite, Server-Sent Events, Git, Vitest, and ElevenLabs.

## Links

- Source code: https://github.com/hridaya423/glass
- Cloud Run service: https://glass-agent-planner-358673208762.europe-west1.run.app
- Demo video: https://youtu.be/Yqz0CTFGrZg
- Architecture diagram: `docs/glass-architecture-handdrawn/glass-architecture.png`

## YouTube description

Glass turns a visual UI complaint into a verified, reversible code change. Select the broken element, speak the correction, review the transcript, and send the combined browser context to a background coding agent. A Cloud Run planner built with Google ADK and Gemini 3.5 Flash handles complex intent planning through Vertex AI while repository access stays local.

I created this video for the purposes of entering Google's All Things Agentic Hackathon.

#AllThingsAgenticHackathon
