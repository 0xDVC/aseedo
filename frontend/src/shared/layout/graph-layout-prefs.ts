import type {
  DomainGraphLayoutMeta,
  LayoutDirection,
  LayoutPreferences,
  LayoutStrategy
} from "../domain/domain-graph";

export type { LayoutPreferences } from "../domain/domain-graph";

const STORAGE_KEY = "aseedo.layoutPreferences.v1";

export interface LayoutPreferenceOverride {
  readonly direction?: LayoutDirection;
  readonly strategy?: LayoutStrategy;
}

export function getSessionLayoutOverride(): LayoutPreferenceOverride | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as LayoutPreferenceOverride;
    if (!v || typeof v !== "object") return null;
    return v;
  } catch {
    return null;
  }
}

export function setSessionLayoutOverride(prefs: LayoutPreferenceOverride | null): void {
  if (prefs == null) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
}

function pickDirection(
  ...sources: Array<LayoutDirection | undefined>
): LayoutDirection | undefined {
  for (const s of sources) if (s) return s;
  return undefined;
}

function pickStrategy(
  ...sources: Array<LayoutStrategy | undefined>
): LayoutStrategy | undefined {
  for (const s of sources) if (s) return s;
  return undefined;
}

export function mergeLayoutPreferences(
  inferred: Readonly<LayoutPreferences>,
  graphMeta: DomainGraphLayoutMeta | undefined,
  session: LayoutPreferenceOverride | null
): LayoutPreferences {
  return {
    direction:
      pickDirection(session?.direction, graphMeta?.layoutDirection, inferred.direction) ??
      inferred.direction,
    strategy:
      pickStrategy(session?.strategy, graphMeta?.layoutStrategy, inferred.strategy) ??
      inferred.strategy
  };
}
