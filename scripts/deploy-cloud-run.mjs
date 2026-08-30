#!/usr/bin/env node

import { spawnSync } from "node:child_process";

const project = process.env.GOOGLE_CLOUD_PROJECT;
const region = process.env.CLOUD_RUN_REGION ?? "europe-west1";
const service = process.env.CLOUD_RUN_SERVICE ?? "glass-agent-planner";
const location = process.env.GOOGLE_CLOUD_LOCATION ?? "global";
const model = process.env.GLASS_CLOUD_MODEL ?? "gemini-3.5-flash";

if (!project) {
  process.stderr.write("Set GOOGLE_CLOUD_PROJECT before deploying the Glass Cloud Run service.\n");
  process.exit(1);
}

const result = spawnSync(
  "gcloud",
  [
    "run",
    "deploy",
    service,
    "--source",
    "apps/cloud-run",
    "--project",
    project,
    "--region",
    region,
    "--allow-unauthenticated",
    "--quiet",
    "--set-env-vars",
    [
      "GOOGLE_GENAI_USE_VERTEXAI=TRUE",
      `GOOGLE_CLOUD_PROJECT=${project}`,
      `GOOGLE_CLOUD_LOCATION=${location}`,
      `GLASS_CLOUD_MODEL=${model}`,
    ].join(","),
  ],
  { stdio: "inherit" }
);

if (result.error) {
  process.stderr.write(`${result.error.message}\n`);
  process.exit(1);
}
process.exit(result.status ?? 1);
