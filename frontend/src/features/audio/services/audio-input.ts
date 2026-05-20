/** Track C — capture mode preferences and MediaStream acquisition. */

import type { Result } from "../../../shared/types/result";

export type CaptureMode = "sidecar" | "browser" | "tab";

const MODE_KEY = "aseedo.audio.captureMode";
const DEVICE_KEY = "aseedo.audio.deviceId";
const BROWSER_WARN_KEY = "aseedo.audio.browserWarnOk";

const NO_TAB_AUDIO = "No tab audio — pick a tab/window and enable “Share tab audio”.";

export function loadCaptureMode(): CaptureMode | null {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === "sidecar" || v === "browser" || v === "tab") return v;
  } catch {
    /* ignore */
  }
  return null;
}

export function saveCaptureMode(mode: CaptureMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export function loadDeviceId(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
}

export function saveDeviceId(deviceId: string): void {
  try {
    localStorage.setItem(DEVICE_KEY, deviceId);
  } catch {
    /* ignore */
  }
}

export function resolveDefaultMode(
  sidecarAvailable: boolean,
  recommended: string | undefined
): CaptureMode {
  const saved = loadCaptureMode();
  if (saved) {
    if (saved === "sidecar" && !sidecarAvailable) return "tab";
    return saved;
  }
  if (recommended === "sidecar" && sidecarAvailable) return "sidecar";
  if (recommended === "tab") return "tab";
  return sidecarAvailable ? "sidecar" : "tab";
}

export function shouldWarnBrowserMic(): boolean {
  try {
    return localStorage.getItem(BROWSER_WARN_KEY) !== "1";
  } catch {
    return true;
  }
}

export function ackBrowserMicWarning(): void {
  try {
    localStorage.setItem(BROWSER_WARN_KEY, "1");
  } catch {
    /* ignore */
  }
}

export const BROWSER_MIC_WARNING =
  "Browser microphone can interrupt Zoom/Teams/Meet in the same browser. Prefer Tab audio or Sidecar (native capture via aseedo) during calls.";

export async function enumerateAudioInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === "audioinput");
}

function toError(caught: unknown): Error {
  return caught instanceof Error ? caught : new Error(String(caught));
}

/**
 * Opens mic, tab, or nothing (sidecar — server captures).
 * `value: null` only when `mode === "sidecar"`.
 */
export async function acquireCaptureStream(
  mode: CaptureMode,
  deviceId: string | null
): Promise<Result<MediaStream | null, Error>> {
  if (mode === "sidecar") {
    return { ok: true, value: null };
  }
  if (mode === "tab") {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: 1, height: 1, frameRate: 1 },
        audio: true
      });
      for (const track of stream.getVideoTracks()) {
        track.stop();
      }
      if (stream.getAudioTracks().length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        return { ok: false, error: new Error(NO_TAB_AUDIO) };
      }
      return { ok: true, value: stream };
    } catch (caught) {
      return { ok: false, error: toError(caught) };
    }
  }
  const audio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  };
  if (deviceId) {
    audio.deviceId = { exact: deviceId };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    return { ok: true, value: stream };
  } catch (caught) {
    return { ok: false, error: toError(caught) };
  }
}

/** When the user revokes tab/window share, sync UI state (mic FAB off). */
export function attachStreamEndHandlers(stream: MediaStream, onEnded: () => void): () => void {
  const cleanups: Array<() => void> = [];
  for (const track of stream.getTracks()) {
    const handler = (): void => onEnded();
    track.addEventListener("ended", handler);
    cleanups.push(() => track.removeEventListener("ended", handler));
  }
  return (): void => {
    for (const off of cleanups) off();
  };
}
