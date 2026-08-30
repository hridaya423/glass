
import type { AFSEvent, AFSEventType, Annotation, Session, ThreadMessage, ActionRequest } from "../types.js";

type EventHandler = (event: AFSEvent) => void;

let globalSequence = 0;

class EventBus {
  private handlers = new Set<EventHandler>();
  private sessionHandlers = new Map<string, Set<EventHandler>>();

  subscribe(handler: EventHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  subscribeToSession(sessionId: string, handler: EventHandler): () => void {
    if (!this.sessionHandlers.has(sessionId)) {
      this.sessionHandlers.set(sessionId, new Set());
    }
    this.sessionHandlers.get(sessionId)!.add(handler);

    return () => {
      const handlers = this.sessionHandlers.get(sessionId);
      if (handlers) {
        handlers.delete(handler);
        if (handlers.size === 0) {
          this.sessionHandlers.delete(sessionId);
        }
      }
    };
  }

  emit(
    type: AFSEventType,
    sessionId: string,
    payload: Annotation | Session | ThreadMessage | ActionRequest
  ): AFSEvent {
    const event: AFSEvent = {
      type,
      timestamp: new Date().toISOString(),
      sessionId,
      sequence: ++globalSequence,
      payload,
    };

    for (const handler of this.handlers) {
      try {
        handler(event);
      } catch (err) {
        console.error("[EventBus] Handler error:", err);
      }
    }

    const sessionHandlers = this.sessionHandlers.get(sessionId);
    if (sessionHandlers) {
      for (const handler of sessionHandlers) {
        try {
          handler(event);
        } catch (err) {
          console.error("[EventBus] Session handler error:", err);
        }
      }
    }

    return event;
  }

  getSequence(): number {
    return globalSequence;
  }

  setSequence(seq: number): void {
    globalSequence = seq;
  }
}

export const eventBus = new EventBus();

class UserEventBus {
  private userHandlers = new Map<string, Set<EventHandler>>();
  private userSessionHandlers = new Map<string, Map<string, Set<EventHandler>>>();

  subscribeForUser(userId: string, handler: EventHandler): () => void {
    if (!this.userHandlers.has(userId)) {
      this.userHandlers.set(userId, new Set());
    }
    this.userHandlers.get(userId)!.add(handler);

    return () => {
      const handlers = this.userHandlers.get(userId);
      if (handlers) {
        handlers.delete(handler);
        if (handlers.size === 0) {
          this.userHandlers.delete(userId);
        }
      }
    };
  }

  subscribeToSessionForUser(
    userId: string,
    sessionId: string,
    handler: EventHandler
  ): () => void {
    if (!this.userSessionHandlers.has(userId)) {
      this.userSessionHandlers.set(userId, new Map());
    }
    const userSessions = this.userSessionHandlers.get(userId)!;

    if (!userSessions.has(sessionId)) {
      userSessions.set(sessionId, new Set());
    }
    userSessions.get(sessionId)!.add(handler);

    return () => {
      const userSessions = this.userSessionHandlers.get(userId);
      if (userSessions) {
        const handlers = userSessions.get(sessionId);
        if (handlers) {
          handlers.delete(handler);
          if (handlers.size === 0) {
            userSessions.delete(sessionId);
          }
        }
        if (userSessions.size === 0) {
          this.userSessionHandlers.delete(userId);
        }
      }
    };
  }

  emitForUser(
    userId: string,
    type: AFSEventType,
    sessionId: string,
    payload: Annotation | Session | ThreadMessage | ActionRequest
  ): AFSEvent {
    const event: AFSEvent = {
      type,
      timestamp: new Date().toISOString(),
      sessionId,
      sequence: ++globalSequence,
      payload,
    };

    const userHandlers = this.userHandlers.get(userId);
    if (userHandlers) {
      for (const handler of userHandlers) {
        try {
          handler(event);
        } catch (err) {
          console.error("[UserEventBus] Handler error:", err);
        }
      }
    }

    const userSessions = this.userSessionHandlers.get(userId);
    if (userSessions) {
      const sessionHandlers = userSessions.get(sessionId);
      if (sessionHandlers) {
        for (const handler of sessionHandlers) {
          try {
            handler(event);
          } catch (err) {
            console.error("[UserEventBus] Session handler error:", err);
          }
        }
      }
    }

    return event;
  }

  hasListenersForUser(userId: string): boolean {
    const hasGlobal = this.userHandlers.has(userId) && this.userHandlers.get(userId)!.size > 0;
    const hasSessions = this.userSessionHandlers.has(userId) && this.userSessionHandlers.get(userId)!.size > 0;
    return hasGlobal || hasSessions;
  }

  getListenerCountForUser(userId: string): number {
    let count = 0;
    const handlers = this.userHandlers.get(userId);
    if (handlers) count += handlers.size;

    const sessions = this.userSessionHandlers.get(userId);
    if (sessions) {
      for (const sessionHandlers of sessions.values()) {
        count += sessionHandlers.size;
      }
    }
    return count;
  }
}

export const userEventBus = new UserEventBus();
