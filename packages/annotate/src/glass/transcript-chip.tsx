
import { useEffect, useRef, useState } from "react";
import { GLASS_VOICE_ATTR } from "./voice/hotkey.js";
import { UNDO_WINDOW_MS } from "./use-glass-voice.js";
import type { VoicePhase } from "./voice/types.js";

export type TranscriptChipProps = {
  phase: VoicePhase;
  transcript: string;
  corrections: { from: string; to: string }[];
  error?: string;
  canUndo: boolean;
  undoMsRemaining: number;
  elapsedMs: number;
  onChange: (text: string) => void;
  onSend: () => void;
  onCancel: () => void;
  onUndo: () => void;
};

const COLORS = {
  bg: "#12141a",
  border: "#2a2f3a",
  text: "#e6e8ee",
  muted: "#8b93a7",
  accent: "#4c8dff",
  danger: "#ff6b6b",
  ok: "#37d67a",
};

function formatMs(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `0:${String(s).padStart(2, "0")}`;
}

export function TranscriptChip(props: TranscriptChipProps) {
  const {
    phase,
    transcript,
    corrections,
    error,
    canUndo,
    undoMsRemaining,
    elapsedMs,
    onChange,
    onSend,
    onCancel,
    onUndo,
  } = props;

  const [tick, setTick] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (phase !== "recording") return;
    const id = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase === "review") textareaRef.current?.focus();
  }, [phase]);

  if (phase === "idle") return null;

  const undoFraction = canUndo ? Math.max(0, Math.min(1, undoMsRemaining / UNDO_WINDOW_MS)) : 0;

  const shell: React.CSSProperties = {
    position: "fixed",
    left: "50%",
    bottom: 24,
    transform: "translateX(-50%)",
    zIndex: 2147483000,
    width: "min(560px, calc(100vw - 32px))",
    background: COLORS.bg,
    border: `1px solid ${COLORS.border}`,
    borderRadius: 12,
    padding: 14,
    boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
    font: "13px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    color: COLORS.text,
  };

  return (
    <div style={shell} {...{ [GLASS_VOICE_ATTR]: "" }} data-glass-phase={phase}>
      {(phase === "requesting-mic" || phase === "recording") && (
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            aria-hidden
            style={{
              width: 10,
              height: 10,
              borderRadius: "50%",
              background: phase === "recording" ? COLORS.danger : COLORS.muted,
              animation: phase === "recording" ? "glass-pulse 1s infinite" : undefined,
            }}
          />
          <strong style={{ fontSize: 13 }}>
            {phase === "recording" ? "Listening" : "Opening microphone"}
          </strong>
          {phase === "recording" && (
            <span style={{ color: COLORS.muted, fontVariantNumeric: "tabular-nums" }}>
              {formatMs(elapsedMs)}
              <span hidden>{tick}</span>
            </span>
          )}
          <span style={{ marginLeft: "auto", color: COLORS.muted, fontSize: 12 }}>
            Release to review
          </span>
          <button
            type="button"
            onClick={onCancel}
            style={ghostButton}
            aria-label="Discard this recording"
          >
            Discard
          </button>
        </div>
      )}

      {phase === "transcribing" && (
        <div style={{ color: COLORS.muted }}>
          Transcribing<span aria-hidden>…</span>
        </div>
      )}

      {phase === "review" && (
        <div>
          <textarea
            ref={textareaRef}
            value={transcript}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                onCancel();
              }
            }}
            rows={3}
            placeholder="What is wrong with this element?"
            aria-label="Transcript, editable"
            style={{
              width: "100%",
              boxSizing: "border-box",
              background: "#0b0d12",
              color: COLORS.text,
              border: `1px solid ${COLORS.border}`,
              borderRadius: 8,
              padding: "10px 12px",
              font: "inherit",
              resize: "vertical",
            }}
          />

          {corrections.length > 0 && (
            <div style={{ marginTop: 8, color: COLORS.muted, fontSize: 12 }}>
              Corrected:{" "}
              {corrections.map((c, i) => (
                <span key={`${c.from}-${c.to}-${i}`}>
                  {i > 0 && ", "}
                  <s style={{ opacity: 0.7 }}>{c.from}</s> → {c.to}
                </span>
              ))}
            </div>
          )}

          <div style={{ display: "flex", gap: 8, marginTop: 10, alignItems: "center" }}>
            <button type="button" onClick={onSend} style={primaryButton}>
              Send to agent
            </button>
            <button type="button" onClick={onCancel} style={ghostButton}>
              Discard
            </button>
            <span style={{ marginLeft: "auto", color: COLORS.muted, fontSize: 12 }}>
              Enter to send · Esc to discard
            </span>
          </div>
        </div>
      )}

      {phase === "sending" && <div style={{ color: COLORS.muted }}>Sending to the agent…</div>}

      {phase === "sent" && (
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ color: COLORS.ok }}>Sent.</span>
          {canUndo ? (
            <>
              <button type="button" onClick={onUndo} style={ghostButton}>
                Undo
              </button>
              <span
                style={{
                  flex: 1,
                  height: 3,
                  background: COLORS.border,
                  borderRadius: 2,
                  overflow: "hidden",
                }}
              >
                <span
                  style={{
                    display: "block",
                    height: "100%",
                    width: `${undoFraction * 100}%`,
                    background: COLORS.accent,
                  }}
                />
              </span>
              <span style={{ color: COLORS.muted, fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                {(undoMsRemaining / 1000).toFixed(1)}s
              </span>
            </>
          ) : (
            <span style={{ color: COLORS.muted, fontSize: 12 }}>
              The agent has picked it up.
            </span>
          )}
        </div>
      )}

      {phase === "error" && (
        <div>
          <div style={{ color: COLORS.danger }}>{error ?? "Something went wrong."}</div>
          <div style={{ marginTop: 8 }}>
            <button type="button" onClick={onCancel} style={ghostButton}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      <style>{`@keyframes glass-pulse { 0%,100%{opacity:1} 50%{opacity:.3} }`}</style>
    </div>
  );
}

const primaryButton: React.CSSProperties = {
  background: COLORS.accent,
  color: "#fff",
  border: "none",
  borderRadius: 7,
  padding: "7px 14px",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};

const ghostButton: React.CSSProperties = {
  background: "transparent",
  color: COLORS.muted,
  border: `1px solid ${COLORS.border}`,
  borderRadius: 7,
  padding: "6px 12px",
  fontSize: 12,
  cursor: "pointer",
};
