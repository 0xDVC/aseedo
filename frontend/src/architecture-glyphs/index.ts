import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import manifest from "./manifest.json";
import prepared from "./glyphs.prepared.json";

export type GlyphId = string;

export interface AseedoNodeCustomData {
  readonly aseedo: {
    readonly kind: "domain-node";
    readonly domainId: string;
    readonly glyphId: GlyphId;
  };
}

interface PreparedGlyph {
  readonly elements: readonly Record<string, unknown>[];
  readonly width: number;
  readonly height: number;
  readonly label?: string;
}

interface PreparedCatalog {
  readonly glyphs: Record<string, PreparedGlyph>;
  readonly labelIndex?: readonly (readonly [string, string])[];
}

interface ManifestGlyphSpec {
  readonly builtin?: string;
  readonly defaultSize?: { readonly width: number; readonly height: number };
}

interface ManifestFile {
  readonly glyphs: Record<string, ManifestGlyphSpec>;
  readonly resolve: {
    readonly fallback: GlyphId;
    readonly byNodeType: Record<string, GlyphId>;
    readonly byKeyword: readonly { readonly match: readonly string[]; readonly glyph: GlyphId }[];
    readonly labelAliases?: readonly { readonly match: readonly string[]; readonly glyph: GlyphId }[];
  };
}

const PREPARED = prepared as unknown as PreparedCatalog;

const GLYPH_BY_ID = new Map<string, PreparedGlyph>(Object.entries(PREPARED.glyphs));

const LABEL_INDEX: readonly (readonly [string, string])[] = PREPARED.labelIndex ?? [];

const MANIFEST = manifest as ManifestFile;

const LABEL_GAP = 6;
const LABEL_BLOCK_H = 36;
const MIN_LABEL_W = 120;

/** Resolve which catalog glyph to use for a domain node. */
export function resolveGlyph(
  nodeType: string,
  label: string,
  explicitGlyph?: string
): GlyphId {
  if (explicitGlyph && GLYPH_BY_ID.has(explicitGlyph)) return explicitGlyph;

  const hay = `${label} ${nodeType}`.toLowerCase();

  for (const rule of MANIFEST.resolve.byKeyword) {
    if (rule.match.some((w) => hay.includes(w))) {
      if (GLYPH_BY_ID.has(rule.glyph)) return rule.glyph;
    }
  }

  for (const [needle, glyphId] of LABEL_INDEX) {
    if (hay.includes(needle) && GLYPH_BY_ID.has(glyphId)) return glyphId;
  }

  const fromType = MANIFEST.resolve.byNodeType[nodeType];
  if (fromType && GLYPH_BY_ID.has(fromType)) return fromType;

  const fallback = MANIFEST.resolve.fallback;
  return GLYPH_BY_ID.has(fallback) ? fallback : "generic.box";
}

/** Layout footprint including label under the icon. */
export function glyphFootprint(glyphId: GlyphId): { readonly w: number; readonly h: number } {
  const g = GLYPH_BY_ID.get(glyphId);
  if (!g) return { w: 200, h: 88 };
  return {
    w: Math.max(g.width, MIN_LABEL_W),
    h: g.height + LABEL_GAP + LABEL_BLOCK_H
  };
}

const managedNodeMeta = (domainId: string, glyphId: GlyphId): { customData: AseedoNodeCustomData } => ({
  customData: {
    aseedo: { kind: "domain-node", domainId, glyphId }
  }
});

/** Clone prepared glyph elements into Excalidraw skeletons at (x, y). */
export function glyphSkeletonsForNode(
  domainId: string,
  glyphId: GlyphId,
  x: number,
  y: number,
  title: string,
  label: string
): ExcalidrawElementSkeleton[] {
  const g = GLYPH_BY_ID.get(glyphId);
  if (!g?.elements.length) {
    return genericBoxSkeleton(domainId, glyphId, x, y, title, label);
  }

  const meta = managedNodeMeta(domainId, glyphId);
  const skeletons: ExcalidrawElementSkeleton[] = [];

  g.elements.forEach((raw, i) => {
    const el = structuredClone(raw) as Record<string, unknown>;
    const id = i === 0 ? domainId : `${domainId}__g${i}`;
    const ex = (el.x as number | undefined) ?? 0;
    const ey = (el.y as number | undefined) ?? 0;
    skeletons.push({
      ...el,
      id,
      x: x + ex,
      y: y + ey,
      locked: true,
      ...meta
    } as unknown as ExcalidrawElementSkeleton);
  });

  const labelText = label;
  skeletons.push({
    type: "text",
    id: `${domainId}__label`,
    x,
    y: y + g.height + LABEL_GAP,
    text: labelText,
    fontSize: 12,
    locked: true,
    ...meta
  } as ExcalidrawElementSkeleton);

  return skeletons;
}

function genericBoxSkeleton(
  domainId: string,
  glyphId: GlyphId,
  x: number,
  y: number,
  title: string,
  label: string
): ExcalidrawElementSkeleton[] {
  const builtin = GLYPH_BY_ID.get("generic.box");
  if (builtin?.elements.length) {
    return glyphSkeletonsForNode(domainId, "generic.box", x, y, title, label);
  }
  const meta = managedNodeMeta(domainId, glyphId);
  const titleText = label;
  return [
    {
      type: "rectangle",
      id: domainId,
      x,
      y,
      width: 200,
      height: 88,
      strokeColor: "#94a3b8",
      backgroundColor: "#f1f5f9",
      strokeStyle: "dashed",
      locked: true,
      label: { text: titleText, fontSize: 12 },
      ...meta
    } as ExcalidrawElementSkeleton
  ];
}

export function domainNodeIdFromCustomData(customData: unknown): string | null {
  const cd = customData as { aseedo?: { kind?: string; domainId?: string } } | null;
  if (cd?.aseedo?.kind !== "domain-node") return null;
  return cd.aseedo.domainId ?? null;
}

export function isGlyphCatalogLoaded(): boolean {
  return GLYPH_BY_ID.size > 0;
}
