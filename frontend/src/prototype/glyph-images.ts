// Prototype only: pre-rendered glyph icons for the design model's nodes, one file per theme, so a page
// loads a few hundred KB of SVG instead of Excalidraw and the glyph catalog. Regenerate after changing a
// node's glyph: open any prototype page in the dev server and run, for each theme,
//   copy(await (await import("/src/prototype/glyph-export.ts")).exportDesignIcons("light"))
// in the console, then paste the result into glyph-icons.light.json (or .dark.json).
const sheets = {
  light: () => import("./glyph-icons.light.json"),
  dark: () => import("./glyph-icons.dark.json")
};

export async function glyphDataUrl(glyphId: string, dark: boolean): Promise<string | null> {
  const icons = (await sheets[dark ? "dark" : "light"]()).default as Record<string, string>;
  const svg = icons[glyphId];
  return svg ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) : null;
}
