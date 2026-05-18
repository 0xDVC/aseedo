# Aseedo

**Talk through an architecture diagram.** Aseedo is a platform where you speak (or send commands), a configured LLM turns utterances into structured graph mutations, and an **Excalidraw** canvas shows the result. The Go server owns the graph; the browser is voice input plus visualization.

> **Experimental — not a stable release.** Aseedo is in active development: core flows work locally, but APIs, behavior, and docs can change without notice. Use it for exploration and feedback; don't rely on it for production or interviews that must not break yet.

## Built on [Autopreso](https://github.com/kunchenguid/autopreso)

Aseedo is a fork and evolution of **[Autopreso](https://github.com/kunchenguid/autopreso)** by **[Kun Chen](https://github.com/kunchenguid)** (`kunchenguid`). We reuse the local-first harness Autopreso proved in production: loopback HTTP/WebSocket, browser mic at 24 kHz PCM, and settings under `~/.config/…`.

For **local speech-to-text**, we do not ship our own sidecar yet. Today the Go server spawns Autopreso’s published **`autopreso-moonshine`** binary (same JSONL protocol Autopreso uses on macOS). We plan to publish an **Aseedo-owned Moonshine sidecar** once packaging and releases are ready; until then, install the Autopreso npm packages below.

What we changed for system-design interviews:

- **Server-owned graph** — the Go `CommandProcessor` is the source of truth, not live Excalidraw tool calls on the scene.
- **Command DSL** — the agent emits structured graph mutations; the server validates and applies them atomically.
- **Architecture glyphs** — domain nodes project to prepared `.excalidrawlib` icons when the catalog is built.

Thank you to Kun and the Autopreso contributors for the foundation. See [NOTICE](NOTICE) for other third-party credits.

## How it works

```
Mic / transcript  →  speech-to-text  →  agent (LLM)  →  command batch
                                                      ↓
                                            CommandProcessor (validate, apply)
                                                      ↓
                                            graph:update  →  Excalidraw
```

Every change goes through a typed **command processor** (add node, add edge, rename, undo stack, and so on). The model proposes JSON commands; the server applies them atomically or rejects them. When a name matches more than one node, the server sends **`graph:ambiguous`** and you pick the right node in a **canvas picker** (`graph:resolve`).

The canvas is **Excalidraw** end to end—domain nodes and edges are projected into shapes (or cloned **architecture glyphs**) and arrows; you can sketch on top, and layout overrides from dragging are remembered locally.

## Roadmap & status

**Release status:** Pre–v0.1.0 experimental. The project runs end-to-end in development; we have not cut a stable release.

| Milestone | Status | Notes |
|-----------|--------|-------|
| Phase 0 — harness | Done | WS, STT, agent, embedded UI |
| Phase 1 — command processor | Done | Typed graph mutations, validation |
| Phase 2 — ambiguity | In progress | Picker + `graph:resolve` shipped; polish ongoing |
| Phase 3 — undo/redo | Done | `graph:undo` / `graph:redo` + Ctrl/Cmd+Z shortcuts |
| Phase 4 — persistence & export | Planned | Save/load, export |
| **v0.1.0** (Phases 0–4) | ~45% | First release when 0–4 are together, not at Phase 0 alone |

## What works today

- Embedded web UI with live transcription and a mic control
- **Moonshine** (local) or **OpenAI Realtime** transcription, configured in settings
- **OpenAI-compatible**, **Ollama**, **Codex**, and **Gemini** agents for command extraction
- WebSocket pipeline: `audio:*` / `transcript` → agent → `graph:update`
- **Ambiguity handling**: `graph:ambiguous` + **canvas picker** + `graph:resolve`
- **Architecture glyphs**: catalog in `frontend/public/architecture-glyphs/sources/` (drop `.excalidrawlib` files, run `node scripts/prepare-glyphs.mjs`, rebuild)
- Manual graph edits via `graph:patch` / `graph:command` from the canvas sync path
- **Undo/redo**: `graph:undo` / `graph:redo` (server log) and keyboard shortcuts in the UI
- Session tokens so stale agent work is discarded after stop/reset
- Settings and API keys at `~/.config/aseedo/settings.json` (secrets never echoed on the wire)

Still in progress toward **v0.1.0**: save/load, export, cost/session polish, and release hardening.

## Quick start

**Prerequisites:** Go 1.22+, [Bun](https://bun.sh) for the frontend, and either a Moonshine sidecar on macOS or OpenAI credentials for STT/agent.

```sh
cd frontend && bun install && bun run build && cd ..

go build -o aseedo ./cmd/server
./aseedo
```

Open **http://127.0.0.1:3210** (see port below). Allow microphone access, turn the mic on, and describe a system—“add a browser, an API service, and a database with a calls edge,” for example.

For development without installing a binary:

```sh
go run ./cmd/server
```

### Architecture glyphs

1. Drop `.excalidrawlib` files into `frontend/public/architecture-glyphs/sources/`.
2. Register them in `frontend/src/architecture-glyphs/manifest.json` (see `sources/INVENTORY.md`).
3. From repo root: `node scripts/prepare-glyphs.mjs` (also runs automatically on `bun run build`).
4. Rebuild the frontend and server.

Known archetypes (database, queue, browser, …) use library icons; vague nodes fall back to **`generic.box`** (dashed placeholder).

### Configuration

| Item | Location |
|------|----------|
| Settings file | `~/.config/aseedo/settings.json` |
| Agent / STT keys | `apiKeys` in that file (or env when seeding a new file) |
| HTTP port | `ASEEDO_PORT`, then `ARCH_PORT`, then **3210** |

By default the server **waits for transcription to be ready** before listening, so the first mic session is not stuck on a cold start. For faster iteration, set **`ASEEDO_FAST_LISTEN=1`** to bind HTTP immediately and warm STT in the background.

| Variable | Purpose |
|----------|---------|
| `ASEEDO_FAST_LISTEN=1` | Listen on HTTP before STT is ready |
| `ASEEDO_MOONSHINE_BIN` | Path to the Moonshine sidecar binary |
| `AUTOPRESO_MOONSHINE_BIN` | Same (Autopreso-compatible alias) |
| `ASEEDO_MOONSHINE_READY_TIMEOUT_SEC` | Longer timeout while models download on first run |
| `ASEEDO_SKIP_TRANSCRIPTION_PREWARM=1` | Skip background STT warmup (tests/CI) |

#### Local transcription (Moonshine, macOS only)

**Today:** Aseedo does not bundle a sidecar. `internal/transcription` execs **`autopreso-moonshine`** from npm (Autopreso’s binary). Put it on your `PATH`, or set `ASEEDO_MOONSHINE_BIN` / `AUTOPRESO_MOONSHINE_BIN` to its full path.

**Planned:** an **`aseedo-moonshine`** (or equivalent) binary we build and release ourselves, with the same stdin/stdout protocol. The server will prefer that name when present; Autopreso’s binary remains a supported fallback until then.

**Option A — install Autopreso (pulls the sidecar on macOS):**

```sh
npm install -g autopreso
which autopreso-moonshine   # should print a path under your global npm prefix
```

**Option B — install only the sidecar for your Mac:**

```sh
# Apple Silicon (M1/M2/M3/…)
npm install -g @autopreso/moonshine-darwin-arm64

# Intel Mac
npm install -g @autopreso/moonshine-darwin-x64

which autopreso-moonshine
```

The first run can take several minutes while [Moonshine](https://github.com/moonshine-ai/moonshine) models download (cache under `~/Library/Caches/moonshine_voice/` on macOS). If startup times out, set `ASEEDO_MOONSHINE_READY_TIMEOUT_SEC` to a higher value.

**Linux / Windows:** Moonshine sidecars are not published for these platforms yet. Use **OpenAI Realtime** transcription in `~/.config/aseedo/settings.json` (requires an OpenAI API key).

#### Agent (LLM)

Put your OpenAI (or other) API key in settings before expecting the agent to mutate the graph. Without a key, Moonshine transcription may still work locally while command extraction does not.

## Development

```sh
go test ./...
go vet ./...

cd frontend
bun install
bun run build
cd ..

go build -o aseedo ./cmd/server
./aseedo
```

For frontend-only work, run the Vite dev server in `frontend/`; it proxies `/ws` and `/api` to the Go server on port 3210.

CI builds the frontend first, checks that `dist/` is non-empty, then runs `go vet` and `go test ./...`.

## License

Licensed under the [MIT License](LICENSE). See [NOTICE](NOTICE) for third-party attributions.

## Contributing

See **[CONTRIBUTING.md](CONTRIBUTING.md)** for how we review changes and what we expect from contributors. By contributing, you agree that your contributions are licensed under the MIT License.
