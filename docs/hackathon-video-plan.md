# Hackathon video plan

This is the recording script and edit plan for a short Cap.so demo of Glass. The cut should feel technical, quick, and human: one real bug, one spoken request, one visible repository change. Record in 16:9 at the highest readable resolution and aim for 75 to 90 seconds.

## What the film proves

The viewer should see one unbroken path:

    point at the broken UI -> speak -> review -> send -> agent edits -> page updates

The Cloud Run moment proves that the hosted Google service is part of the path without confusing its role. Cloud Run plans the change with Google ADK and Gemini 3.5 Flash. The local daemon still owns the Git checkpoint, the AGY edit, verification, and the revert path.

## Preflight

Use a clean disposable Git workspace for the recording so a failed take can be reverted without touching unrelated work. Keep API keys, bearer tokens, private URLs, and terminal environment output outside the capture area.

Run these checks before recording:

    pnpm build
    pnpm typecheck
    pnpm check:fixtures
    curl https://<service-url>/health

Start the daemon against the disposable workspace. Include the Cloud Run URL if the hosted planner is part of the take:

    GLASS_CLOUD_RUN_URL=https://<service-url> \
      node packages/server/dist/cli.js serve --workspace /path/to/the/recording/repo

Start the demo in a second terminal:

    pnpm --filter @glass/demo dev

Confirm that the demo is at http://127.0.0.1:5173, the daemon is healthy on port 4747, the AGY executable is on PATH, and one voice path works. Use browser speech recognition or configure one transcription provider. Close unrelated windows and hide tokens before starting Cap.so.

## Script blocks

The working script uses the clipped-tooltip fixture because the defect is visible immediately and the fix is one safe CSS change.

| Time | Screen and interaction | Spoken line | Edit note |
| --- | --- | --- | --- |
| 0:00 to 0:05 | Hold on the broken card and the tooltip sliver. Keep the pointer still. | “This tooltip is cut off by the card.” | Open on the problem, not the setup. |
| 0:05 to 0:12 | Select the tooltip with the Glass toolbar. Let the annotation context remain visible for a beat. | “I can point at the exact element.” | Add the annotation before starting voice capture. |
| 0:12 to 0:25 | Hold Alt+Space, speak, release, and show the transcript chip. | “The tooltip is clipped by the card, it gets cut off at the bottom edge.” | Keep the transcript readable. Do not replace it with a title card or typed overlay. |
| 0:25 to 0:33 | Press Send to agent. Show the task accepted state and the first planning phase. | “Glass sends the complaint with the selected element and its browser context.” | Cut only after the job id or planning state is visible. |
| 0:33 to 0:48 | Show the daemon terminal or a split view while the job reports planning, running, and the file being touched. | “The background agent finds the responsible file and makes the smallest change.” | Keep the file name and phase readable. Trim waiting, not evidence. |
| 0:48 to 0:59 | Return to the browser. Show the changed-file narration, then the tooltip fully visible. | “The page updates live, so I can see the result without losing the page.” | Hold the fixed state for at least two seconds. |
| 0:59 to 1:09 | Show the verification phase or the final job status. If the agent is wrong, show the revert control only if it is part of the take. | “The job reports what it could verify, and the change stays reversible.” | Never call the result verified unless the UI says verified. |
| 1:09 to 1:18 | Show the verified Cloud Run health response or the Cloud Console service page, then return to Glass. | “Cloud Run supplies the ADK and Gemini plan; the local agent remains the safe editor.” | Use a current health response. Do not show credentials or a fake log. |
| 1:18 to 1:25 | Hold on the fixed tooltip and Glass branding. | “Point, speak, verify, and keep working.” | End on the product outcome, not the terminal. |

If the live Cloud Run request is slow, record the health check as a separate short shot and place it over the line at 1:09. If the planner is unavailable, remove that line from the cut instead of implying that the service ran.

## Capture rules

Record the browser and daemon terminal in separate takes when that makes the text larger. Keep the browser full-bleed in the Cap.so canvas, use a visible pointer, and zoom toward the selected tooltip only when the pointer has stopped. The first frame should contain the broken state. Every click that matters should remain on screen long enough to understand what caused the next state.

Keep the voice recording natural. Do one take with the exact spoken sentence above, then make a second take only if the transcript is hard to read. The transcript review is part of the product, so do not hide it behind captions.

Use the same fixture and workspace for every take. The broken source should contain overflow: hidden on the card, and the expected change should make it overflow: visible or remove the clipping. Do not change the fixture before the first take, and do not commit a recording-only change.

## Cap.so edit plan

Trim dead setup, terminal startup, microphone permissions, and long agent silence. Keep the causal beats: selection, voice capture, transcript review, submit, agent progress, changed file, live result, and verification.

Use these edit choices:

- Start with a two-second hold on the broken tooltip so the audience knows what is wrong.
- Cut from the transcript review to task submission on the button press.
- Use a modest zoom on the daemon log only when a phase or file name is readable.
- Add short captions for planning, editing, live update, and verification. Match the words to the actual UI state.
- Keep the final fixed tooltip on screen long enough to compare it with the opening frame.
- Use one short title card only if the opening needs context. The opening line can be Glass turns a visual bug report into a code change.
- Avoid stock music, heavy transitions, fake typing, and overlays that cover the selected element.
- Blur or crop any token, API key, private project id, filesystem path, or personal browser content before export.

The final cut should have no unexplained jump from complaint to success. If a beat was not captured, shorten the claim or remove the claim.

## Final take checklist

Before exporting, confirm that:

- the first frame shows the broken tooltip;
- the pointer selects the tooltip and the voice sentence is audible;
- the transcript is visible and matches the spoken request;
- task submission and background phases are visible;
- a real changed-file event appears;
- the tooltip is fully readable after the edit;
- verification wording matches the actual job status;
- the Cloud Run shot shows a current service response if the script keeps that line;
- no secret or private workspace data is visible;
- the exported video is 16:9, readable at normal playback size, and between 75 and 90 seconds.
