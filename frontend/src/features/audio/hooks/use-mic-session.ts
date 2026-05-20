import { useCallback, useRef, useState } from "react";
import type { RefObject } from "react";
import { createAudioStreamer, type AudioStreamer } from "../services/audio-stream";
import {
  acquireCaptureStream,
  attachStreamEndHandlers,
  ackBrowserMicWarning,
  BROWSER_MIC_WARNING,
  loadDeviceId,
  shouldWarnBrowserMic
} from "../services/audio-input";
import type { CaptureMode } from "../services/audio-input";

export type MicSession =
  | { readonly kind: "sidecar"; readonly id: string; readonly mode: "sidecar" }
  | {
      readonly kind: "browser-capture";
      readonly id: string;
      readonly mode: "browser" | "tab";
      readonly media: MediaStream;
      readonly streamer: AudioStreamer;
      readonly audioContext: AudioContext;
      readonly detachStreamHandlers: () => void;
    };

export function releaseMicSession(prev: MicSession): void {
  if (prev.kind === "sidecar") return;
  prev.detachStreamHandlers();
  prev.media.getTracks().forEach((t) => t.stop());
  void prev.streamer.close();
  void prev.audioContext.close();
}

export interface UseMicSessionOptions {
  readonly wsRef: RefObject<WebSocket | null>;
  readonly connection: "connecting" | "connected" | "reconnecting";
  readonly captureMode: CaptureMode;
  readonly audioDeviceId: string;
  readonly sidecarAvailableRef: RefObject<boolean>;
}

export interface UseMicSessionResult {
  readonly micOn: boolean;
  readonly toggleMic: () => void;
  readonly clearMicLocal: () => void;
}

export function useMicSession(opts: UseMicSessionOptions): UseMicSessionResult {
  const { wsRef, connection, captureMode, audioDeviceId, sidecarAvailableRef } = opts;
  const micSessionRef = useRef<MicSession | null>(null);
  const [micOn, setMicOn] = useState(false);

  const clearMicLocal = useCallback((): void => {
    const prev = micSessionRef.current;
    if (!prev) return;
    micSessionRef.current = null;
    setMicOn(false);
    releaseMicSession(prev);
  }, []);

  const toggleMic = useCallback((): void => {
    if (micOn) {
      const prev = micSessionRef.current;
      micSessionRef.current = null;
      setMicOn(false);
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN && prev) {
        ws.send(JSON.stringify({ type: "stop", sessionId: prev.id }));
      }
      if (prev) releaseMicSession(prev);
      console.info("[aseedo] mic off");
      return;
    }

    const run = async (): Promise<void> => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || connection !== "connected") {
        console.warn("[aseedo] WebSocket not ready; start the server for voice.");
        return;
      }
      const mode = captureMode;
      if (mode === "browser" && shouldWarnBrowserMic()) {
        const ok = window.confirm(`${BROWSER_MIC_WARNING}\n\nUse browser mic anyway?`);
        if (!ok) return;
        ackBrowserMicWarning();
      }
      if (mode === "sidecar" && !sidecarAvailableRef.current) {
        console.warn("[aseedo] sidecar not available — rebuild aseedo from ./cmd/aseedo");
        return;
      }
      const audioSessionId = crypto.randomUUID();
      const deviceId = audioDeviceId.trim() || loadDeviceId() || "";
      ws.send(
        JSON.stringify({
          type: "audio:start",
          sessionId: audioSessionId,
          captureMode: mode,
          deviceId: deviceId || undefined
        })
      );

      if (mode === "sidecar") {
        micSessionRef.current = { kind: "sidecar", id: audioSessionId, mode: "sidecar" };
        setMicOn(true);
        console.info("[aseedo] listening (sidecar)", { sessionId: audioSessionId });
        return;
      }

      const capture = await acquireCaptureStream(mode, deviceId || null);
      if (!capture.ok) {
        console.warn("[aseedo] audio capture:", capture.error);
        return;
      }
      const media = capture.value;
      if (media === null) {
        console.warn("[aseedo] audio capture: expected MediaStream for", mode);
        return;
      }

      const audioContext = new AudioContext();
      const streamer = await createAudioStreamer(audioContext, media, (audioBase64) => {
        const w = wsRef.current;
        if (w?.readyState === WebSocket.OPEN) {
          w.send(JSON.stringify({ type: "audio", sessionId: audioSessionId, audio: audioBase64 }));
        }
      });
      const detachStreamHandlers = attachStreamEndHandlers(media, () => {
        const active = micSessionRef.current;
        if (!active || active.id !== audioSessionId || active.kind !== "browser-capture") return;
        console.info("[aseedo] capture ended (user revoked share)");
        micSessionRef.current = null;
        setMicOn(false);
        releaseMicSession(active);
        const w = wsRef.current;
        if (w?.readyState === WebSocket.OPEN) {
          w.send(JSON.stringify({ type: "stop", sessionId: audioSessionId }));
        }
      });
      micSessionRef.current = {
        kind: "browser-capture",
        id: audioSessionId,
        mode,
        media,
        streamer,
        audioContext,
        detachStreamHandlers
      };
      setMicOn(true);
      console.info("[aseedo] listening", { sessionId: audioSessionId, captureMode: mode });
    };
    void run();
  }, [micOn, connection, captureMode, audioDeviceId, sidecarAvailableRef, wsRef]);

  return { micOn, toggleMic, clearMicLocal };
}
