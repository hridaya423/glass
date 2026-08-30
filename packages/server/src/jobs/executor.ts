
import { getRunner, missingRunner } from "../agents/runner.js";
import { createCheckpoint, hashFiles, type Checkpoint } from "../git/checkpoint.js";
import { headSha } from "../git/status.js";
import type { Store } from "../store.js";
import type { SSEHub } from "../bridge/sse.js";
import {
  isTerminal,
  type Job,
  type JobPhase,
  type VerificationResult,
} from "../types.js";

export type ExecutorDeps = {
  store: Store;
  hub: SSEHub;
  verify?: (job: Job, changed: string[]) => Promise<VerificationResult>;
  onSettled?: (job: Job) => void;
};

export class JobExecutor {
  private queue: string[] = [];
  private running = false;
  private drainPromise: Promise<void> | null = null;
  private closed = false;
  private activeJobId: string | null = null;
  private cancelled = new Set<string>();
  private runningControllers = new Map<string, AbortController>();

  constructor(private deps: ExecutorDeps) {}

  get pending(): number {
    return this.queue.length;
  }

  isCancelled(jobId: string): boolean {
    return this.cancelled.has(jobId);
  }

  enqueue(job: Job): void {
    if (this.closed || isTerminal(job.phase)) return;
    this.queue.push(job.id);
    this.startDrain();
  }

  async close(): Promise<void> {
    this.closed = true;
    const active = this.activeJobId ? [this.activeJobId] : [];
    for (const jobId of new Set([...this.queue, ...this.runningControllers.keys(), ...active])) {
      this.cancel(jobId);
    }
    await this.drainPromise;
  }

  cancel(jobId: string): Job | undefined {
    const job = this.deps.store.getJob(jobId);
    if (!job) return undefined;
    if (isTerminal(job.phase)) return job;

    this.cancelled.add(jobId);
    this.queue = this.queue.filter((id) => id !== jobId);
    this.runningControllers.get(jobId)?.abort();

    const updated = this.deps.store.updateJob(jobId, {
      phase: "cancelled",
      detail: "Cancelled by user",
    });
    if (updated) this.publishDone(updated);
    if (!this.runningControllers.has(jobId)) this.cancelled.delete(jobId);
    return updated;
  }

  private publishDone(job: Job): void {
    const event = { type: "job.done", job } as const;
    const sequence = this.deps.store.recordEvent(event, job.sessionId || undefined);
    this.deps.hub.publish(event, job.sessionId || undefined, sequence);
    this.deps.onSettled?.(job);
  }

  private emit(job: Job, phase: JobPhase, detail?: string): void {
    const updated = this.deps.store.updateJob(job.id, { phase, detail });
    if (!updated) return;
    const event = { type: "job.phase", jobId: job.id, phase, detail } as const;
    const sequence = this.deps.store.recordEvent(event, updated.sessionId || undefined);
    this.deps.hub.publish(event, updated.sessionId || undefined, sequence);
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length > 0) {
        const id = this.queue.shift()!;

        let job: Job | undefined;
        try {
          job = this.deps.store.getJob(id);
        } catch {
          return;
        }
        if (!job) continue;

        this.activeJobId = job.id;
        try {
          await this.runOne(job);
        } catch (err) {
          try {
            this.fail(job, (err as Error).message);
          } catch {
            return;
          }
        } finally {
          this.activeJobId = null;
        }
      }
    } finally {
      this.running = false;
    }
  }

  private startDrain(): void {
    if (this.drainPromise) return;
    this.drainPromise = this.drain().finally(() => {
      this.drainPromise = null;
    });
  }

  private fail(job: Job, message: string): void {
    const current = this.deps.store.getJob(job.id);
    if (!current || isTerminal(current.phase)) return;
    const updated = this.deps.store.updateJob(job.id, {
      phase: "failed",
      detail: message,
      error: message,
    });
    if (!updated) return;
    this.publishDone(updated);
    this.cancelled.delete(job.id);
  }

  private async runOne(job: Job): Promise<void> {
    const current = this.deps.store.getJob(job.id);
    if (!current || isTerminal(current.phase) || this.cancelled.has(job.id)) {
      this.cancelled.delete(job.id);
      return;
    }

    const annotation = this.deps.store.getAnnotation(job.annotationId);
    if (!annotation) {
      return this.fail(job, `Annotation ${job.annotationId} no longer exists`);
    }

    this.emit(job, "checkpoint", "Saving a restore point");
    let checkpoint: Checkpoint | null = null;
    try {
      checkpoint = await createCheckpoint(job.workspacePath, job.id);
    } catch (err) {
      return this.fail(
        job,
        `Could not create a git checkpoint: ${(err as Error).message}`
      );
    }
    if (!checkpoint) {
      return this.fail(
        job,
        `Not a git repository: ${job.workspacePath}. Glass will not let an agent edit it.`
      );
    }

    this.deps.store.updateJob(job.id, {
      checkpointStash: checkpoint.stashRef,
      treeWasClean: checkpoint.treeWasClean,
    });
    if (!checkpoint.treeWasClean) {
      this.emit(
        job,
        "checkpoint",
        `Stashed ${checkpoint.dirtyPaths.length} uncommitted change(s) to get a clean baseline`
      );
    }

    if (this.cancelled.has(job.id) || this.deps.store.getJob(job.id)?.phase === "cancelled") {
      return;
    }

    const runner = getRunner(job.agent) ?? missingRunner(job.agent);
    this.emit(job, "running", `Starting ${runner.label}`);

    const abort = new AbortController();
    this.runningControllers.set(job.id, abort);
    const cancelWatcher = setInterval(() => {
      if (this.cancelled.has(job.id)) abort.abort();
    }, 250);

    try {
      const result = await runner.run({
        job,
        annotation,
        workspace: job.workspacePath,
        onPhase: (phase, detail) => this.emit(job, phase, detail),
        onLog: (line) => {
          const event = { type: "job.log", jobId: job.id, line } as const;
          const sequence = this.deps.store.recordEvent(event, job.sessionId || undefined);
          this.deps.hub.publish(event, job.sessionId || undefined, sequence);
        },
        signal: abort.signal,
      });

      if (this.cancelled.has(job.id)) {
        return;
      }

      const currentHead = await headSha(job.workspacePath);
      if (currentHead !== checkpoint.head) {
        return this.fail(job, "The agent changed git HEAD; Glass will not continue with an unsafe job.");
      }
      if (this.deps.store.getJob(job.id)?.phase === "cancelled") return;

      if (result.error) {
        return this.fail(job, result.error);
      }

      if (result.changed.length === 0) {
        return this.fail(job, result.error || "Agent made no changes");
      }

      let agentFileHashes: Record<string, string | null>;
      try {
        agentFileHashes = await hashFiles(job.workspacePath, result.changed);
      } catch (err) {
        return this.fail(job, `Could not record the agent's changed files: ${(err as Error).message}`);
      }
      if (this.cancelled.has(job.id) || this.deps.store.getJob(job.id)?.phase === "cancelled") {
        return;
      }

      const changedJob = this.deps.store.updateJob(job.id, {
        phase: "changed",
        detail: `Changed ${result.changed.length} file(s)`,
        changed: result.changed,
        summary: result.summary,
        error: "",
        checkpointHead: checkpoint.head,
        agentFileHashes,
      });
      if (!changedJob) return;

      const event = { type: "job.changed", jobId: job.id, files: result.changed } as const;
      const sequence = this.deps.store.recordEvent(event, job.sessionId || undefined);
      this.deps.hub.publish(event, job.sessionId || undefined, sequence);

      await this.verifyAndSettle(changedJob, result.changed);
    } finally {
      clearInterval(cancelWatcher);
      this.runningControllers.delete(job.id);
      this.cancelled.delete(job.id);
    }
  }

  private async verifyAndSettle(job: Job, changed: string[]): Promise<void> {
    if (this.cancelled.has(job.id) || this.deps.store.getJob(job.id)?.phase === "cancelled") {
      return;
    }
    this.emit(job, "verifying", "Checking the change");

    let verification: VerificationResult;
    try {
      verification = this.deps.verify
        ? await this.deps.verify(job, changed)
        : {
            passed: false,
            kind: "unchecked",
            reason: "No verification is configured for this workspace.",
          };
    } catch (err) {

      verification = {
        passed: false,
        kind: "unchecked",
        reason: `Verification could not run: ${(err as Error).message}`,
      };
    }

    if (this.cancelled.has(job.id) || this.deps.store.getJob(job.id)?.phase === "cancelled") {
      return;
    }

    const phase =
      verification.kind === "verified"
        ? "verified"
        : verification.kind === "failed"
          ? "verification-failed"
          : "changed-unverified";

    const settled = this.deps.store.updateJob(job.id, {
      phase,
      detail: verification.reason,
      verification,
    });
    if (!settled) return;

    this.publishDone(settled);
  }
}
