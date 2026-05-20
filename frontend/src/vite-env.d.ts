/// <reference types="vite/client" />

/** JSON imports (glyph manifest, prepared catalog). */
declare module "*.json" {
  const value: Record<string, unknown>;
  export default value;
}
