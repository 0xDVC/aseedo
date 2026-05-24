export interface SidecarDeviceList {
  readonly devices: readonly string[];
  readonly recommendedVoice: string;
  readonly recommendedLoopback: string;
}

export async function fetchSidecarDevices(): Promise<SidecarDeviceList | null> {
  try {
    const res = await fetch("/api/audio/devices");
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!body || typeof body !== "object") return null;
    const record = body as Record<string, unknown>;
    const devices = Array.isArray(record.devices)
      ? record.devices.filter((d): d is string => typeof d === "string")
      : [];
    return {
      devices,
      recommendedVoice: typeof record.recommendedVoice === "string" ? record.recommendedVoice : "",
      recommendedLoopback:
        typeof record.recommendedLoopback === "string" ? record.recommendedLoopback : ""
    };
  } catch {
    return null;
  }
}
