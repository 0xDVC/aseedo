// Prototype only: renders prepared Excalidraw library glyphs to SVG data URLs with Excalidraw's own
// exporter. Pages don't import this (Excalidraw plus the catalog is about 6 MB); it only regenerates
// glyph-icons.light.json and glyph-icons.dark.json, which glyph-images.ts serves. See the comment there for how to rerun it.
import { exportToSvg, restoreElements } from "@excalidraw/excalidraw";
import prepared from "../shared/glyphs/architecture-glyphs/glyphs.prepared.json";

const GLYPHS = (prepared as unknown as { glyphs: Record<string, { elements: unknown[] }> }).glyphs;

export async function renderGlyph(glyphId: string, dark: boolean): Promise<string | null> {
  const g = GLYPHS[glyphId];
  if (!g) return null;
  // restoreElements fills missing fields and upgrades legacy types (old libraries use "draw").
  const elements = restoreElements(structuredClone(g.elements) as never, null);
  const svg = await exportToSvg({
    elements,
    appState: { exportBackground: false, exportWithDarkMode: dark, exportPadding: 2 },
    files: null
  });
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg.outerHTML);
}

/** Every icon the design model uses as raw SVG, for glyph-icons.<theme>.json. */
export async function exportDesignIcons(theme: "light" | "dark"): Promise<string> {
  const { NODES } = await import("./design-model");
  const ids = [...new Set(NODES.map((n) => n.glyph))].sort();
  const out: Record<string, string> = {};
  const prefix = "data:image/svg+xml;charset=utf-8,";
  for (const id of ids) out[id] = decodeURIComponent((await renderGlyph(id, theme === "dark"))!.slice(prefix.length));
  return JSON.stringify(out);
}
