import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import { EXCALIDRAW_HAND_FONT } from "../../projection/excalidraw-fonts";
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
const MIN_LABEL_W = 120;
/** Max column width for labels; longer names wrap instead of stretching the node sideways. */
const MAX_LABEL_W = 152;
const LABEL_FONT_SIZE = 12;
const LABEL_LINE_HEIGHT = 1.25;
/** ~fontSize 12 in Excalidraw. */
const LABEL_CHAR_PX = 7.2;
const LABEL_PAD_PX = 8;
const MAX_DISPLAY_LABEL_WORDS = 3;

/** Canvas label: at most three words (graph may still resolve by full spoken name). */
export function shortDisplayLabel(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length <= MAX_DISPLAY_LABEL_WORDS) {
    return words.join(" ");
  }
  return words.slice(0, MAX_DISPLAY_LABEL_WORDS).join(" ");
}

export interface NodeLabelLayout {
  readonly text: string;
  readonly width: number;
  readonly height: number;
  readonly footprintWidth: number;
}

function wrapLabelToLines(label: string, columnWidthPx: number): string[] {
  const trimmed = label.trim();
  if (!trimmed) return [""];

  const usable = Math.max(40, columnWidthPx - LABEL_PAD_PX * 2);
  const maxChars = Math.max(6, Math.floor(usable / LABEL_CHAR_PX));
  const paragraphs = trimmed.split(/\n+/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = "";
    for (const word of words) {
      if (word.length > maxChars) {
        if (current) {
          lines.push(current);
          current = "";
        }
        for (let i = 0; i < word.length; i += maxChars) {
          lines.push(word.slice(i, i + maxChars));
        }
        continue;
      }
      const next = current ? `${current} ${word}` : word;
      if (next.length <= maxChars) {
        current = next;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

/** Wrapped, centered label band sized to sit under a glyph. */
export function layoutNodeLabel(label: string, glyphWidth: number): NodeLabelLayout {
  const short = shortDisplayLabel(label);
  const footprintWidth = Math.max(MIN_LABEL_W, MAX_LABEL_W, glyphWidth);
  const lines = wrapLabelToLines(short, footprintWidth);
  const linePx = Math.ceil(LABEL_FONT_SIZE * LABEL_LINE_HEIGHT);
  const height = Math.max(linePx + LABEL_PAD_PX, lines.length * linePx + LABEL_PAD_PX);
  return {
    text: lines.join("\n"),
    width: footprintWidth,
    height,
    footprintWidth
  };
}
/** Auto-index needles shorter than this are ignored (avoids `com` ← monday.com). */
const MIN_LABEL_INDEX_NEEDLE = 4;

function labelHaystack(label: string): string {
  return label.toLowerCase().trim();
}

function labelContainsNeedle(label: string, needle: string): boolean {
  if (needle.length < MIN_LABEL_INDEX_NEEDLE) return false;
  const hay = labelHaystack(label);
  if (hay === needle) return true;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`).test(hay);
}

export interface GlyphResolution {
  readonly glyphId: GlyphId;
  /** keyword | labelIndex | nodeType | explicit | fallback */
  readonly via: string;
  readonly detail?: string;
}

/** Resolve which catalog glyph to use for a domain node (with provenance for debugging). */
export function resolveGlyphWithMeta(
  nodeType: string,
  label: string,
  explicitGlyph?: string
): GlyphResolution {
  // 1. Explicit glyph override
  if (explicitGlyph && GLYPH_BY_ID.has(explicitGlyph)) {
    return { glyphId: explicitGlyph, via: "explicit" };
  }

  // 2. Label aliases (exact multi-word matches)
  for (const { match, glyph } of MANIFEST.resolve.labelAliases ?? []) {
    const hit = match.find((w) => labelContainsNeedle(label, w.toLowerCase()));
    if (hit && GLYPH_BY_ID.has(glyph)) {
      return { glyphId: glyph, via: "labelAlias", detail: hit };
    }
  }

  // 3. Keywords (longest match first — most specific wins)
  const keywordRules = [...MANIFEST.resolve.byKeyword].sort(
    (a, b) => Math.max(...b.match.map((m) => m.length)) - Math.max(...a.match.map((m) => m.length))
  );
  for (const rule of keywordRules) {
    const hit = rule.match.find((w) => labelContainsNeedle(label, w.toLowerCase()));
    if (hit && GLYPH_BY_ID.has(rule.glyph)) {
      return { glyphId: rule.glyph, via: "keyword", detail: hit };
    }
  }

  // 4. Auto-indexed label matching
  for (const [needle, glyphId] of LABEL_INDEX) {
    if (labelContainsNeedle(label, needle) && GLYPH_BY_ID.has(glyphId)) {
      return { glyphId, via: "labelIndex", detail: needle };
    }
  }

  // 5. Node type default (generic shape for the type)
  const fromType = MANIFEST.resolve.byNodeType[nodeType];
  if (fromType && GLYPH_BY_ID.has(fromType)) {
    return { glyphId: fromType, via: "nodeType" };
  }

  // 6. Fallback
  const fallback = MANIFEST.resolve.fallback;
  const glyphId = GLYPH_BY_ID.has(fallback) ? fallback : "generic.box";
  return { glyphId, via: "fallback" };
}

/** Resolve which catalog glyph to use for a domain node. */
export function resolveGlyph(
  nodeType: string,
  label: string,
  explicitGlyph?: string
): GlyphId {
  return resolveGlyphWithMeta(nodeType, label, explicitGlyph).glyphId;
}

/** Layout footprint including label under the icon. */
export function glyphFootprint(
  glyphId: GlyphId,
  label = ""
): { readonly w: number; readonly h: number } {
  const g = GLYPH_BY_ID.get(glyphId);
  if (!g) return { w: 200, h: 88 };
  const labelLayout = layoutNodeLabel(label, g.width);
  return {
    w: labelLayout.footprintWidth,
    h: g.height + LABEL_GAP + labelLayout.height
  };
}

const managedNodeMeta = (
  domainId: string,
  glyphId: GlyphId
): { customData: AseedoNodeCustomData; groupIds: string[]; locked: boolean } => ({
  customData: {
    aseedo: { kind: "domain-node", domainId, glyphId }
  },
  groupIds: [`${domainId}__group`],
  locked: false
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

  const labelLayout = layoutNodeLabel(label, g.width);
  const footprintW = labelLayout.footprintWidth;
  const offsetX = (footprintW - g.width) / 2;

  g.elements.forEach((raw, i) => {
    const el = structuredClone(raw) as Record<string, unknown>;
    el.locked = false;
    const id = i === 0 ? domainId : `${domainId}__g${i}`;
    const ex = (el.x as number | undefined) ?? 0;
    const ey = (el.y as number | undefined) ?? 0;
    skeletons.push({
      ...el,
      id,
      x: x + ex + offsetX,
      y: y + ey,
      ...meta
    } as unknown as ExcalidrawElementSkeleton);
  });

  const labelX = x + (footprintW - labelLayout.width) / 2;
  skeletons.push({
    type: "text",
    id: `${domainId}__label`,
    x: labelX,
    y: y + g.height + LABEL_GAP,
    width: labelLayout.width,
    height: labelLayout.height,
    text: labelLayout.text,
    fontSize: LABEL_FONT_SIZE,
    lineHeight: LABEL_LINE_HEIGHT,
    fontFamily: EXCALIDRAW_HAND_FONT,
    textAlign: "center",
    verticalAlign: "top",
    autoResize: false,
    ...meta
  } as unknown as ExcalidrawElementSkeleton);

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
      label: { text: titleText, fontSize: 12, fontFamily: EXCALIDRAW_HAND_FONT },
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
