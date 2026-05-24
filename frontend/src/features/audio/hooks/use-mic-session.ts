import { useCallback, useRef, useState } from "react";
import type { RefObject } from "react";
import { isLoopbackDeviceName, resolveVoiceSidecarDevice } from "../services/audio-input";

export type MicSession = { readonly kind: "sidecar"; readonly id: string };

export function releaseMicSession(_prev: MicSession): void {}

export interface UseMicSessionOptions {
  readonly wsRef: RefObject<WebSocket | null>;
  readonly connection: "connecting" | "connected" | "reconnecting";
  readonly sidecarDevice: string;
  readonly sidecarCaptureDevices: readonly string[];
  readonly sidecarAvailableRef: RefObject<boolean>;
}

export interface UseMicSessionResult {
  readonly micOn: boolean;
  readonly toggleMic: () => void;
  readonly clearMicLocal: () => void;
}

export function useMicSession(opts: UseMicSessionOptions): UseMicSessionResult {
  const { wsRef, connection, sidecarDevice, sidecarCaptureDevices, sidecarAvailableRef } = opts;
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

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || connection !== "connected") {
      console.warn("[aseedo] WebSocket not ready; start the server for voice.");
      return;
    }
    if (!sidecarAvailableRef.current) {
      console.warn("[aseedo] sidecar not available — rebuild aseedo from ./cmd/aseedo");
      return;
    }

    const audioSessionId = crypto.randomUUID();
      const named = sidecarDevice.trim();
      const deviceId =
        named || resolveVoiceSidecarDevice("", sidecarCaptureDevices) || sidecarCaptureDevices[0] || "";
      if (!deviceId) {
        console.warn("[aseedo] no capture device — open audio settings and pick a microphone");
        return;
      }
      if (isLoopbackDeviceName(deviceId)) {
        console.warn(
          "[aseedo] loopback device — STT only works if system audio is routed to BlackHole; use MacBook mic for your voice"
        );
      }

    ws.send(
      JSON.stringify({
        type: "audio:start",
        sessionId: audioSessionId,
        captureMode: "sidecar",
        deviceId: deviceId || undefined
      })
    );
    micSessionRef.current = { kind: "sidecar", id: audioSessionId };
    setMicOn(true);
    console.info("[aseedo] listening (sidecar)", { sessionId: audioSessionId, device: deviceId || undefined });
  }, [micOn, connection, sidecarDevice, sidecarCaptureDevices, sidecarAvailableRef, wsRef]);

  return { micOn, toggleMic, clearMicLocal };
}
