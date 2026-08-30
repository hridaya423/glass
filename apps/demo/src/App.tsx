import { useCallback, useEffect, useMemo, useState } from "react";
import {
  GlassToolbar,
  GlassClient,
  TranscriptChip,
  useGlassUpdates,
  useGlassVoice,
} from "@glass/annotate";

import { ClippedTooltip } from "./fixtures/clipped-tooltip/index.js";
import "./app.css";

const DAEMON_URL = import.meta.env.VITE_GLASS_URL ?? "/glass";

export function App() {
  const client = useMemo(
    () => new GlassClient({ baseUrl: DAEMON_URL }),
    []
  );

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [voiceAnnotationId, setVoiceAnnotationId] = useState<string | null>(null);
  const [voiceAnnotationReady, setVoiceAnnotationReady] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    output: string;
  } | null>(null);

  const voice = useGlassVoice({
    client,
    annotationId: voiceAnnotationId ?? undefined,
    enabled: voiceAnnotationReady,
  });

  const onAnnotationAdd = useCallback((annotation: { id: string }) => {
    setVoiceAnnotationId(annotation.id);
    setVoiceAnnotationReady(false);
  }, []);

  const onAnnotationSynced = useCallback((annotation: { id: string }) => {
    setVoiceAnnotationId(annotation.id);
    setVoiceAnnotationReady(true);
  }, []);

  const onSubmit = useCallback((output: string, annotations: { id: string }[]) => {
    if (annotations.length > 0) setPendingAction({ output });
  }, []);

  useEffect(() => {
    if (!pendingAction || !sessionId) return;
    setPendingAction(null);
    void client.requestAction(sessionId, pendingAction.output).catch((error: Error) => {
      console.error("[glass] failed to launch job:", error);
    });
  }, [client, pendingAction, sessionId]);

  const updates = useGlassUpdates(client, { autoApply: false });

  return (
    <div className="shell">
      <main className="stage">
        <div className="stage-inner">
          <ClippedTooltip />
        </div>
        {updates.changedFiles.length > 0 && (
          <div className="narration">
            <strong>{updates.applying ? "Applying…" : "Updated"}</strong>
            <span>{updates.changedFiles.join(", ")}</span>
          </div>
        )}
        {(voice.phase === "idle" || voice.phase === "requesting-mic" || voice.phase === "recording") && <div className="voice-control">
          <div>
            <strong>
              {!voiceAnnotationReady
                ? "Select and save an element"
                : voice.phase === "recording"
                  ? "Glass is listening"
                  : "Describe the problem"}
            </strong>
            <span>
              {!voiceAnnotationReady
                ? "Glass needs one saved annotation first"
                : voice.phase === "recording"
                  ? "Speak normally, then stop to review"
                  : "Use the button or hold Alt+Space"}
            </span>
          </div>
          <button
            type="button"
            disabled={!voiceAnnotationReady || voice.phase === "requesting-mic"}
            onClick={voice.phase === "recording" ? voice.stop : voice.start}
          >
            {voice.phase === "recording" ? "Stop recording" : "Speak"}
          </button>
        </div>}
      </main>

      <GlassToolbar
        endpoint={DAEMON_URL}
        onSessionReady={setSessionId}
        onAnnotationAdd={onAnnotationAdd}
        onAnnotationSynced={onAnnotationSynced}
        onSubmit={onSubmit}
      />
      <TranscriptChip
        phase={voice.phase}
        transcript={voice.transcript}
        corrections={voice.corrections}
        error={voice.error}
        canUndo={voice.canUndo}
        undoMsRemaining={voice.undoMsRemaining}
        elapsedMs={voice.elapsedMs}
        onChange={voice.setTranscript}
        onSend={() => voice.send()}
        onCancel={voice.cancel}
        onUndo={voice.undo}
      />
    </div>
  );
}
