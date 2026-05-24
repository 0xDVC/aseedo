import {
  isLoopbackDeviceName,
  partitionSidecarDevices,
  resolveVoiceSidecarDevice,
  saveSidecarDevice
} from "../services/audio-input";

export interface AudioControlsProps {
  readonly micOn: boolean;
  readonly connection: "connecting" | "connected" | "reconnecting";
  readonly audioPanelOpen: boolean;
  readonly onTogglePanel: () => void;
  readonly sidecarDevice: string;
  readonly onSidecarDeviceChange: (name: string) => void;
  readonly sidecarCaptureDevices: readonly string[];
  readonly sidecarAvailable: boolean;
  readonly onToggleMic: () => void;
}

export function AudioControls({
  micOn,
  connection,
  audioPanelOpen,
  onTogglePanel,
  sidecarDevice,
  onSidecarDeviceChange,
  sidecarCaptureDevices,
  sidecarAvailable,
  onToggleMic
}: AudioControlsProps) {
  const { voice, loopback } = partitionSidecarDevices(sidecarCaptureDevices);
  const onLoopback = isLoopbackDeviceName(sidecarDevice);
  const defaultVoice = resolveVoiceSidecarDevice("", sidecarCaptureDevices);

  const selectDevice = (name: string): void => {
    onSidecarDeviceChange(name);
    saveSidecarDevice(name);
  };

  return (
    <>
      {!micOn && audioPanelOpen ? (
        <div className="audio-panel" role="region" aria-label="Audio input">
          <p className="audio-panel-title">Microphone (sidecar)</p>
          <label className="audio-panel-field">
            <span>Input device</span>
            {sidecarCaptureDevices.length > 0 ? (
              <select
                value={sidecarDevice}
                disabled={!sidecarAvailable}
                onChange={(e) => selectDevice(e.target.value)}
              >
                {voice.length > 0 ? (
                  <optgroup label="Your voice">
                    {voice.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {loopback.length > 0 ? (
                  <optgroup label="System audio (advanced)">
                    {loopback.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            ) : (
              <input
                value={sidecarDevice}
                disabled={!sidecarAvailable}
                onChange={(e) => selectDevice(e.target.value)}
                placeholder="MacBook Pro Microphone"
              />
            )}
          </label>
          {!sidecarAvailable ? (
            <p className="audio-panel-hint audio-panel-hint--warn">
              Sidecar unavailable — rebuild with <code>go build -o aseedo ./cmd/aseedo</code>
            </p>
          ) : onLoopback ? (
            <p className="audio-panel-hint audio-panel-hint--warn">
              <strong>{sidecarDevice}</strong> captures what your Mac plays, not your voice. You
              will see no transcript while speaking unless <strong>Sound → Output</strong> is set to
              BlackHole and something is playing.
              {defaultVoice ? (
                <>
                  {" "}
                  <button
                    type="button"
                    className="audio-panel-link"
                    onClick={() => selectDevice(defaultVoice)}
                  >
                    Use {defaultVoice}
                  </button>
                </>
              ) : null}
            </p>
          ) : (
            <p className="audio-panel-hint">Speak normally; sidecar captures this device for STT.</p>
          )}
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
              ? "Listening (sidecar)"
              : "Listen (sidecar)"
        }
      />
    </>
  );
}
