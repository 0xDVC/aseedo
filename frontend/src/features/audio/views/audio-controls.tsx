import type { CaptureMode } from "../services/audio-input";
import {
  loadCaptureMode,
  resolveDefaultMode,
  saveCaptureMode,
  saveDeviceId
} from "../services/audio-input";

export interface AudioControlsProps {
  readonly micOn: boolean;
  readonly connection: "connecting" | "connected" | "reconnecting";
  readonly audioPanelOpen: boolean;
  readonly onTogglePanel: () => void;
  readonly captureMode: CaptureMode;
  readonly onCaptureModeChange: (mode: CaptureMode) => void;
  readonly audioDeviceId: string;
  readonly onAudioDeviceIdChange: (id: string) => void;
  readonly audioInputs: MediaDeviceInfo[];
  readonly sidecarAvailable: boolean;
  readonly onToggleMic: () => void;
}

export function AudioControls({
  micOn,
  connection,
  audioPanelOpen,
  onTogglePanel,
  captureMode,
  onCaptureModeChange,
  audioDeviceId,
  onAudioDeviceIdChange,
  audioInputs,
  sidecarAvailable,
  onToggleMic
}: AudioControlsProps) {
  return (
    <>
      {!micOn && audioPanelOpen ? (
        <div className="audio-panel" role="region" aria-label="Audio input">
          <p className="audio-panel-title">Audio input</p>
          <label className="audio-panel-field">
            <span>Source</span>
            <select
              value={captureMode}
              onChange={(e) => {
                const m = e.target.value as CaptureMode;
                onCaptureModeChange(m);
                saveCaptureMode(m);
              }}
            >
              <option value="tab">Tab audio (safe on calls)</option>
              <option value="sidecar" disabled={!sidecarAvailable}>
                Sidecar (server mic){sidecarAvailable ? "" : " — unavailable"}
              </option>
              <option value="browser">Browser microphone</option>
            </select>
          </label>
          {captureMode === "browser" ? (
            <label className="audio-panel-field">
              <span>Device</span>
              <select
                value={audioDeviceId}
                onChange={(e) => {
                  onAudioDeviceIdChange(e.target.value);
                  saveDeviceId(e.target.value);
                }}
              >
                <option value="">System default</option>
                {audioInputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microphone ${d.deviceId.slice(0, 8)}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <p className="audio-panel-hint">
            During Zoom/Teams/Meet use <strong>Tab</strong> or <strong>Sidecar</strong> so this tab does not grab
            the call mic. See docs/AUDIO_COEXISTENCE.md.
          </p>
        </div>
      ) : null}
      <button
        type="button"
        className="mic-settings-btn"
        onClick={onTogglePanel}
        aria-expanded={audioPanelOpen}
        aria-label="Audio input settings"
        disabled={micOn || connection !== "connected"}
        title="Audio source"
      />
      <button
        type="button"
        className={`mic-fab${micOn ? " mic-fab--on" : ""}`}
        onClick={onToggleMic}
        aria-pressed={micOn}
        aria-label={micOn ? "Turn microphone off" : "Turn microphone on"}
        disabled={!micOn && connection !== "connected"}
        title={
          connection !== "connected"
            ? "Connect server first"
            : micOn
              ? `Listening (${captureMode})`
              : `Listen (${captureMode})`
        }
      />
    </>
  );
}

export function captureModeFromConfig(
  sidecarAvailable: boolean,
  recommended: string | undefined
): CaptureMode {
  const saved = loadCaptureMode();
  if (saved === "sidecar" && !sidecarAvailable) return "tab";
  if (saved) return saved;
  return resolveDefaultMode(sidecarAvailable, recommended);
}
