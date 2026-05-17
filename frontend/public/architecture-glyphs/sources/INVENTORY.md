# Glyph inventory

## Source libraries

| File | Items | Indexed as |
|------|-------|------------|
| `software-architecture.excalidrawlib` | 7 | Curated ids (`db.cylinder`, `mq.pipe`, …) |
| `architecture-diagram-components.excalidrawlib` | 11 | `arch.*` (auto) |
| `mq.excalidrawlib` | 6 | `mq.*` (auto) |
| `aws-architecture-icons.excalidrawlib` | 249 | `aws.*` (auto) |
| `microsoft-azure-cloud-icons.excalidrawlib` | 19 | `azure.*` (auto) |
| `some-common-cloud-apps.excalidrawlib` | 15 | `saas.*` (auto) |
| `risk-based-test-strategy.excalidrawlib` | 8 | Not indexed (test strategy, not architecture) |

## Curated glyphs (`manifest.json` → `glyphs`)

| Glyph id | Source | Index |
|----------|--------|-------|
| `generic.box` | builtin | — |
| `db.cylinder` | software-architecture | 0 |
| `mq.pipe` | software-architecture | 1 |
| `cache.diamond` | software-architecture | 2 |
| `actor.person` | software-architecture | 3 |
| `client.browser` | software-architecture | 4 |
| `app.server` | software-architecture | 5 |
| `client.mobile` | software-architecture | 6 |

## Auto-indexed catalogs

Registered under `autoIndex` in `manifest.json`. Each library item becomes `{prefix}.{slug-from-label}` (e.g. `aws.s3`, `arch.docker`). Labels are stripped from icons; the domain node title is drawn underneath.

Keyword rules in `manifest.json` and the prepared `labelIndex` map utterances like “S3 bucket” or “Lambda” to the right glyph.

## After adding files

1. Drop `.excalidrawlib` into this folder.
2. Add to `autoIndex` or `glyphs` in `frontend/src/architecture-glyphs/manifest.json`.
3. Run `node scripts/prepare-glyphs.mjs` from the repo root.
4. Rebuild: `cd frontend && bun run build`.
