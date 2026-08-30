import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TranscriptChip } from "./transcript-chip.js";
import type { VoicePhase } from "./voice/types.js";

const NOOP = vi.fn();

function renderChip(overrides: Partial<React.ComponentProps<typeof TranscriptChip>> = {}) {
  const props = {
    phase: "review" as VoicePhase,
    transcript: "the tooltip is clipped",
    corrections: [],
    canUndo: false,
    undoMsRemaining: 0,
    elapsedMs: 0,
    onChange: NOOP,
    onSend: NOOP,
    onCancel: NOOP,
    onUndo: NOOP,
    ...overrides,
  };
  return { props, ...render(<TranscriptChip {...props} />) };
}

beforeEach(() => vi.clearAllMocks());

describe("TranscriptChip", () => {
  it("renders nothing when idle", () => {
    const { container } = renderChip({ phase: "idle" });
    expect(container.firstChild).toBeNull();
  });

  it("opens the microphone without a transcript", () => {
    renderChip({ phase: "requesting-mic" });
    expect(screen.getByText(/Opening microphone/i)).toBeTruthy();
  });

  it("shows a live duration while recording", () => {
    renderChip({ phase: "recording", elapsedMs: 4_500 });
    expect(screen.getByText(/Listening/i)).toBeTruthy();
    expect(screen.getByText("0:04")).toBeTruthy();
  });

  it("formats durations over a minute", () => {
    renderChip({ phase: "recording", elapsedMs: 83_000 });
    expect(screen.getByText("1:23")).toBeTruthy();
  });

  it("edits the transcript", () => {
    renderChip({ phase: "review" });
    const box = screen.getByLabelText(/Transcript, editable/i) as HTMLTextAreaElement;
    expect(box.value).toBe("the tooltip is clipped");
    fireEvent.change(box, { target: { value: "the tooltip is cut off" } });
    expect(NOOP).toHaveBeenCalledWith("the tooltip is cut off");
  });

  it("sends on Enter", () => {
    renderChip({ phase: "review", onSend: NOOP });
    fireEvent.keyDown(screen.getByLabelText(/Transcript/i), { key: "Enter" });
    expect(NOOP).toHaveBeenCalledTimes(1);
  });

  it("does not send on Shift+Enter, so multi-line notes are possible", () => {
    renderChip({ phase: "review", onSend: NOOP });
    fireEvent.keyDown(screen.getByLabelText(/Transcript/i), {
      key: "Enter",
      shiftKey: true,
    });
    expect(NOOP).not.toHaveBeenCalled();
  });

  it("discards on Escape", () => {
    renderChip({ phase: "review", onCancel: NOOP });
    fireEvent.keyDown(screen.getByLabelText(/Transcript/i), { key: "Escape" });
    expect(NOOP).toHaveBeenCalledTimes(1);
  });

  it("shows what the normaliser corrected", () => {
    renderChip({
      phase: "review",
      corrections: [
        { from: "z index", to: "z-index" },
        { from: "hiden", to: "hidden" },
      ],
    });
    const row = screen.getByText(/Corrected:/).parentElement!;
    expect(row.textContent).toContain("z index");
    expect(row.textContent).toContain("z-index");
    expect(row.textContent).toContain("hiden");
    expect(row.textContent).toContain("hidden");
  });

  it("hides the corrections row when there were none", () => {
    renderChip({ phase: "review", corrections: [] });
    expect(screen.queryByText(/Corrected:/)).toBeNull();
  });

  it("offers undo with a countdown after sending", () => {
    renderChip({ phase: "sent", canUndo: true, undoMsRemaining: 2_400 });
    expect(screen.getByText(/Undo/)).toBeTruthy();
    expect(screen.getByText("2.4s")).toBeTruthy();
  });

  it("calls onUndo when the undo button is pressed", () => {
    renderChip({ phase: "sent", canUndo: true, undoMsRemaining: 2_000, onUndo: NOOP });
    fireEvent.click(screen.getByText(/Undo/));
    expect(NOOP).toHaveBeenCalledTimes(1);
  });

  it("stops offering undo once the agent has picked the job up", () => {
    renderChip({ phase: "sent", canUndo: false });
    expect(screen.queryByText(/Undo/)).toBeNull();
    expect(screen.getByText(/agent has picked it up/i)).toBeTruthy();
  });

  it("shows the error and a dismiss action", () => {
    renderChip({ phase: "error", error: "Microphone was denied" });
    expect(screen.getByText("Microphone was denied")).toBeTruthy();
    fireEvent.click(screen.getByText(/Dismiss/));
    expect(NOOP).toHaveBeenCalledTimes(1);
  });

  it("falls back to a generic error message", () => {
    renderChip({ phase: "error" });
    expect(screen.getByText(/Something went wrong/)).toBeTruthy();
  });

  it("marks itself so the hotkey stays live while it has focus", () => {
    const { container } = renderChip({ phase: "review" });
    expect(container.querySelector("[data-glass-voice]")).not.toBeNull();
  });
});
