# Architecture glyph sources

Drop `.excalidrawlib` files here (from [Excalidraw libraries](https://libraries.excalidraw.com)).

After adding or changing files:

1. Update `frontend/src/architecture-glyphs/manifest.json` (glyph ids, `sourceFile`, `libraryIndex`).
2. Run from repo root: `node scripts/prepare-glyphs.mjs`
3. Rebuild the frontend (`bun run build` in `frontend/`).

Prepared glyphs are baked into `frontend/src/architecture-glyphs/glyphs.prepared.json` at build time for fast in-memory lookup.
