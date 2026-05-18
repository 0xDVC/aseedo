# Aseedo

Talk through your architecture. Aseedo turns speech into a typed graph (nodes, edges, dependencies), runs it through a command processor, and projects it to Excalidraw. The Go server owns the graph; the browser is voice input plus visualization.

> **Experimental: not a stable release.** Aseedo is in active development: core flows work locally, but APIs, behavior, and docs can change without notice. Use it for exploration and feedback; don't rely on it for production or interviews that must not break yet.

## Built on [Autopreso](https://github.com/kunchenguid/autopreso)

Aseedo is a fork and evolution of **[Autopreso](https://github.com/kunchenguid/autopreso)** by **[Kun Chen](https://github.com/kunchenguid)** (`kunchenguid`). We reuse the local-first harness Autopreso proved in production: loopback HTTP/WebSocket, browser mic at 24 kHz PCM, and settings under `~/.config/…`.

For **local speech-to-text**, we do not ship our own sidecar yet. Today the Go server spawns Autopreso’s **`autopreso-moonshine`** binary where you provide it (macOS via npm; Linux via `ASEEDO_MOONSHINE_BIN`). We plan an **Aseedo-owned sidecar** for macOS and Linux. Cloud STT uses **OpenAI Realtime** and an API key on any OS. See [Speech-to-text](#speech-to-text-stt).

What we changed for system-design interviews:

- **Server-owned graph:** the Go `CommandProcessor` is the source of truth, not live Excalidraw tool calls on the scene.
- **Command DSL:** the agent emits structured graph mutations; the server validates and applies them atomically.
- **Architecture glyphs:** domain nodes project to prepared `.excalidrawlib` icons when the catalog is built.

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

The canvas is **Excalidraw** end to end. Domain nodes and edges are projected into shapes (or cloned **architecture glyphs**) and arrows; you can sketch on top, and layout overrides from dragging are remembered locally.

## Roadmap & status

**Release status:** Pre-release on the road to **v0.1.0**. Versions follow [Semantic Versioning 2.0.0](https://semver.org/); see [VERSIONING.md](VERSIONING.md) for **`v0.1.0-alpha.*`** → **`v0.1.0-rc.*`** → **`v0.1.0`**.

| Milestone | Status | Notes |
|-----------|--------|-------|
| Phase 0 (harness) | Done | WS, STT, agent, embedded UI |
| Phase 1 (command processor) | Done | Typed graph mutations, validation |
| Phase 2 (ambiguity) | In progress | Picker + `graph:resolve` shipped; polish ongoing |
| Phase 3 (undo/redo) | Done | `graph:undo` / `graph:redo` + Ctrl/Cmd+Z shortcuts |
| Phase 4 (persistence & export) | Planned | Save/load, export |
| **v0.1.0** (Phases 0-4) | ~45% | Target **release** after `alpha` → `rc` prereleases ([VERSIONING.md](VERSIONING.md)) |

## What works today

- Embedded web UI with live transcription and a mic control
- **Speech-to-text:** [Moonshine](#speech-to-text-stt) (local, macOS/Linux) or [OpenAI Realtime](#speech-to-text-stt) (cloud, API key, any OS). See limitations below.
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

**Prerequisites:** Go 1.22+, [Bun](https://bun.sh) for the frontend, and **one STT path:** [Moonshine on macOS/Linux](#speech-to-text-stt) or an **OpenAI API key** for cloud transcription (and usually for the agent too). See [Speech-to-text](#speech-to-text-stt).

```sh
cd frontend && bun install && bun run build && cd ..

go build -o aseedo ./cmd/server
./aseedo
```

Open **http://127.0.0.1:3210** (see port below). Allow microphone access, turn the mic on, and describe a system (for example: "add a browser, an API service, and a database with a calls edge").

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
| STT + agent keys | `apiKeys` in that file (or env when seeding a new file) |
| HTTP port | `ASEEDO_PORT`, then `ARCH_PORT`, then **3210** |

#### Speech-to-text (STT)

You must configure **one** transcription backend in `~/.config/aseedo/settings.json` under `transcription.provider`. There is no third option.

| Provider | Model (default) | Needs | Platforms |
|----------|-----------------|-------|-----------|
| **`moonshine`** | `medium` (`transcription.moonshine.model`) | Sidecar binary on `PATH` or `ASEEDO_MOONSHINE_BIN` | **macOS and Linux only** (not Windows) |
| **`openai`** | `gpt-realtime-whisper` (`transcription.openai.model`) | `apiKeys.openai` (or `OPENAI_API_KEY` on first-run seed) | macOS, Linux, Windows |

**Moonshine (local):** audio stays on your machine; no OpenAI key required for STT. Limitations:

- **OS:** macOS or Linux only. On Windows, use OpenAI Realtime or run the server elsewhere.
- **Binary:** Aseedo does not ship a sidecar yet. Today we exec Autopreso’s **`autopreso-moonshine`** (planned: **`aseedo-moonshine`** with the same JSONL protocol).
- **First run:** can take minutes while [Moonshine](https://github.com/moonshine-ai/moonshine) weights download; raise `ASEEDO_MOONSHINE_READY_TIMEOUT_SEC` if startup times out.
- **Vocabulary:** graph node names bias OpenAI Realtime only; Moonshine does not use `SetVocabulary` yet.

**OpenAI Realtime (cloud):** streams mic audio to OpenAI for transcription. Limitations:

- Requires a valid **OpenAI API key** and network access.
- Usage is billed per OpenAI’s Realtime transcription pricing (see session cost in the UI).
- Works on any OS where you run the Aseedo server.

Example settings:

```json
{
  "transcription": {
    "provider": "moonshine",
    "moonshine": { "model": "medium" }
  }
}
```

```json
{
  "transcription": { "provider": "openai", "openai": { "model": "gpt-realtime-whisper" } },
  "apiKeys": { "openai": "sk-…" }
}
```

**Install `autopreso-moonshine` (macOS today via npm):**

```sh

npm install -g @autopreso/moonshine-darwin-arm64   # Apple Silicon
# npm install -g @autopreso/moonshine-darwin-x64  # Intel Mac

which autopreso-moonshine
```

**Linux:** point `ASEEDO_MOONSHINE_BIN` at a compatible Moonshine sidecar binary on your machine (same JSONL protocol). Published npm sidecars are macOS-only for now; an Aseedo-built Linux binary is planned.

By default the server **waits for transcription to be ready** before listening. Set **`ASEEDO_FAST_LISTEN=1`** to bind HTTP immediately and warm STT in the background.

| Variable | Purpose |
|----------|---------|
| `ASEEDO_FAST_LISTEN=1` | Listen on HTTP before STT is ready |
| `ASEEDO_MOONSHINE_BIN` | Path to the Moonshine sidecar binary |
| `AUTOPRESO_MOONSHINE_BIN` | Same (Autopreso-compatible alias) |
| `ASEEDO_MOONSHINE_READY_TIMEOUT_SEC` | Longer timeout while models download on first run |
| `ASEEDO_SKIP_TRANSCRIPTION_PREWARM=1` | Skip background STT warmup (tests/CI) |

#### Agent (LLM)

Transcription and the **agent** are separate. Moonshine covers STT only; turning speech into graph commands still needs an agent provider (OpenAI, Ollama, Codex, Gemini, etc.) and the matching API key or local setup. With Moonshine STT and no agent key, you can transcribe locally but the graph will not update from voice.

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
