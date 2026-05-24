/** Sidecar capture device preferences (ffmpeg/avfoundation device names). */

const SIDECAR_DEVICE_KEY = "aseedo.audio.sidecarDevice";

/** ffmpeg/avfoundation device name (e.g. BlackHole 2ch, MacBook Pro Microphone). */
export function loadSidecarDevice(): string | null {
  try {
    return localStorage.getItem(SIDECAR_DEVICE_KEY);
  } catch {
    return null;
  }
}

export function saveSidecarDevice(device: string): void {
  try {
    localStorage.setItem(SIDECAR_DEVICE_KEY, device);
  } catch {
    /* ignore */
  }
}

export function isLoopbackDeviceName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return n.includes("blackhole") || n.includes("aseedo audio") || n.includes("aseedo loopback");
}

export function partitionSidecarDevices(devices: readonly string[]): {
  readonly voice: string[];
  readonly loopback: string[];
} {
  const voice: string[] = [];
  const loopback: string[] = [];
  for (const name of devices) {
    if (isLoopbackDeviceName(name)) {
      loopback.push(name);
    } else {
      voice.push(name);
    }
  }
  return { voice, loopback };
}

/** Keep an explicit device (including loopback) when it is still available. */
export function resolveSidecarDeviceSelection(
  preferred: string,
  devices: readonly string[],
  recommendedVoice?: string
): string {
  const pref = preferred.trim();
  if (pref && devices.includes(pref)) {
    return pref;
  }
  const saved = loadSidecarDevice()?.trim() ?? "";
  if (saved && devices.includes(saved)) {
    return saved;
  }
  return resolveVoiceSidecarDevice("", devices, recommendedVoice);
}

/** Pick a physical mic for voice STT (never loopback unless it is the only device). */
export function resolveVoiceSidecarDevice(
  current: string,
  devices: readonly string[],
  recommendedVoice?: string
): string {
  const { voice } = partitionSidecarDevices(devices);
  if (voice.length === 0) {
    return current.trim();
  }
  const cur = current.trim();
  if (cur && !isLoopbackDeviceName(cur) && voice.includes(cur)) {
    return cur;
  }
  const rec = recommendedVoice?.trim();
  if (rec && voice.includes(rec)) {
    return rec;
  }
  const saved = loadSidecarDevice();
  if (saved && !isLoopbackDeviceName(saved) && voice.includes(saved)) {
    return saved;
  }
  return voice[0] ?? "";
}
