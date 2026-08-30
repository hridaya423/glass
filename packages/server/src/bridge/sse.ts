
import type { ServerResponse } from "node:http";
import type { GlassEvent } from "../types.js";

type Subscriber = {
  id: number;
  res: ServerResponse;
  sessionId?: string;
};

export class SSEHub {
  private subscribers = new Map<number, Subscriber>();
  private nextId = 1;
  private nextEventId = 1;
  private heartbeat: NodeJS.Timeout | null = null;

  start(): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      for (const sub of this.subscribers.values()) {
        try {
          sub.res.write(": ping\n\n");
        } catch {
          this.remove(sub.id);
        }
      }
    }, 15_000);
    this.heartbeat.unref?.();
  }

  stop(): void {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
    for (const sub of this.subscribers.values()) {
      try {
        sub.res.end();
      } catch {
      }
    }
    this.subscribers.clear();
  }

  add(res: ServerResponse, sessionId?: string): number {
    const id = this.nextId++;
    this.subscribers.set(id, { id, res, sessionId });
    res.on("close", () => this.remove(id));
    return id;
  }

  remove(id: number): void {
    this.subscribers.delete(id);
  }

  get count(): number {
    return this.subscribers.size;
  }

  countFor(sessionId?: string): number {
    if (!sessionId) return this.count;
    let n = 0;
    for (const sub of this.subscribers.values()) {
      if (!sub.sessionId || sub.sessionId === sessionId) n++;
    }
    return n;
  }

  publish(event: GlassEvent, sessionId?: string, sequence?: number): void {
    const id = sequence ?? this.nextEventId++;
    this.nextEventId = Math.max(this.nextEventId, id + 1);
    const payload = `id: ${id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const sub of this.subscribers.values()) {

      if (sessionId && sub.sessionId && sub.sessionId !== sessionId) continue;
      try {
        sub.res.write(payload);
      } catch {
        this.remove(sub.id);
      }
    }
  }
}

export function writeSSEHeaders(res: ServerResponse, origin?: string): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
    ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
  });
  res.write(": stream open\n\n");
}
