# Aseedo

Work in progress. There is no stable release yet, and the first public prerelease (`v0.1.0-alpha.*`) is not something you should treat as a finished product. If you run it today, you build from source on `main` and accept that things will move.

The idea I am building toward: you talk through an architecture and get a live diagram on Excalidraw, usually a few seconds after you finish a phrase. Say "add an API, a Postgres DB, wire the API to the DB" and boxes and arrows should appear. Ramble about HTTP headers for ten minutes and the board should mostly stay still. We want to draw what you are designing, not transcribe a lecture.

Under the hood (as implemented on `main` today): audio becomes text, text becomes a typed graph on a Go server, and the browser projects that graph to Excalidraw. The server owns the graph. The model only suggests edits as JSON commands; a processor applies them on a clone or rejects them. If you say "the API" and there are two APIs, we stop and ask which one you mean instead of guessing.

> Status: pre-release. Core paths work for us locally; APIs, prompts, and behavior change without notice. Tags follow [VERSIONING.md](VERSIONING.md) (`v0.1.0-alpha.*` → `v0.1.0-rc.*` → `v0.1.0`). Check [GitHub releases](https://github.com/0xDVC/aseedo/releases) for what is actually published; `main` may be ahead of the newest tag.

## Built on [Autopreso](https://github.com/kunchenguid/autopreso)

Aseedo grew out of [Autopreso](https://github.com/kunchenguid/autopreso) by [Kun Chen](https://github.com/kunchenguid). We kept the local-first pieces that already worked: loopback HTTP/WebSocket, 24 kHz PCM, settings under `~/.config/aseedo/`.

One binary (`go build -o aseedo ./cmd/aseedo`) runs the server and can spawn `aseedo audio-capture` for native mic capture on macOS/Linux when you need ffmpeg. You do not maintain a separate audio daemon.

Speech-to-text and the agent are separate. Local STT goes through Autopreso's `autopreso-moonshine` where you install it (npm on macOS; `ASEEDO_MOONSHINE_BIN` on Linux). We plan our own Moonshine binary later. Cloud STT is OpenAI Realtime plus an API key, on any OS. Details under [Speech-to-text](#speech-to-text-stt).

What we bent toward architecture sessions:

- The graph lives in Go (`CommandProcessor`), not in Excalidraw scene JSON.
- The LLM proposes commands; the processor commits or blocks. Ambiguous names trigger a picker.
- `set_context` records what you are building (name, domain, notes) so later utterances are interpreted in that frame. The UI shows a small "Designing …" chip when it is set.
- Nodes can use icons from prepared `.excalidrawlib` libraries when you build the glyph catalog.
- You can move domain nodes on the canvas; arrows stay bound; freehand sketch persists locally.

Thanks to Kun and the Autopreso contributors. Other credits are in [NOTICE](NOTICE).

## How it works

```text
Audio (tab / browser / sidecar) → 24 kHz PCM → STT → transcript
       → agent (LLM) → command batch
       → CommandProcessor (validate on clone, apply | graph:ambiguous)
       → graph:update → Excalidraw (+ your sketch layer)
```

On a live call, use tab or sidecar capture when you can so the browser does not grab the meeting mic. See [Audio during calls](#audio-during-zoom--teams--meet).

STT turns audio into text (Moonshine or OpenAI Realtime). The agent returns only `{"commands":[...]}`: add node, add edge, `set_context`, rename, and so on, or `[]` when nothing on the board should change. The processor checks structure and node references. Zero or multiple matches for a name produces `graph:ambiguous`; you choose in a modal and the server applies `graph:resolve`. The browser renders the committed graph with glyphs or simple shapes, layout, and bound edges. If you drag a node, we keep that position across the next `graph:update`.

The canvas is Excalidraw. Sketch on top if you want. Domain layout you moved is remembered locally until a full reprojection replaces it.

## Roadmap and status

We are not at v0.1.0. The README describes intent plus what runs when you clone and build today, not a shipped guarantee.

| Release step | Where we are |
|--------------|--------------|
| First public alpha (`v0.1.0-alpha.1`) | Tag may exist locally; confirm on [releases](https://github.com/0xDVC/aseedo/releases) before assuming it is out |
| Feature-complete RC | Not yet (Phase 4 persistence/export still open) |
| `v0.1.0` | Target after alpha → rc; see [VERSIONING.md](VERSIONING.md) |

| Milestone | Status | Notes |
|-----------|--------|-------|
| Phase 0 (harness) | Done | WS, STT, agent, embedded UI |
| Phase 1 (command processor) | Done | Typed graph mutations, validation |
| Phase 2 (ambiguity) | Done (core) | Picker + `graph:resolve`; highlight/copy polish still open |
| Phase 3 (undo/redo) | Done | `graph:undo` / `graph:redo`, Ctrl/Cmd+Z |
| Phase 4 (persistence and export) | Planned | Save/load, export |
| Design context (`set_context`) | Done (core) | Server, agent prompt, UI chip |
| Audio coexistence | Partial | Tab + sidecar + BlackHole on macOS; signed Aseedo Audio driver later |
| Session knowledge graph | Planned (~v0.2.0) | Referents and discourse; proposes only, processor commits |
| v0.1.0 (Phases 0–4) | ~50% | Release after alpha → rc |

## What works on `main` (if you build it)

Rough checklist of what is in the tree now, not a product spec:

- One `aseedo` binary (server + `audio-capture` subcommand)
- Web UI with live transcript, mic modes (tab / browser / sidecar), design context chip
- Moonshine (macOS/Linux) or OpenAI Realtime STT; OpenAI-compatible, Ollama, Codex, or Gemini for commands
- `set_context`, ambiguity picker, undo/redo, session tokens
- ~300 architecture glyphs from `.excalidrawlib` sources; keyword rules checked in CI
- Movable domain nodes, bound edges, layout overrides, user sketch persistence
- Canvas edits synced back via `graph:patch` / `graph:command`
- Settings at `~/.config/aseedo/settings.json` (secrets not echoed on the wire)

Still missing for v0.1.0: save/load, export, some ambiguity UX, Moonshine vocabulary parity with OpenAI STT, automated runs over `mocks/` transcripts, general hardening.

## Quick start (from source)

There is no installer. Clone the repo, build the frontend and server, run locally.

You need Go 1.22+, [Bun](https://bun.sh), and one STT path: [Moonshine](#speech-to-text-stt) on macOS/Linux or an OpenAI key for cloud STT (and usually the agent). For sidecar capture during calls, install ffmpeg where `./aseedo` runs (`brew install ffmpeg` on Mac). Tab capture does not need ffmpeg.

```sh
cd frontend && bun install && bun run build && cd ..

go build -o aseedo ./cmd/aseedo
./aseedo
```

Open http://127.0.0.1:3210 (port in [Configuration](#configuration)). Turn the mic on. Try something like: "we are designing a URL shortener", then "add a browser, an API service, and a database; the API calls the database".

On Zoom, Teams, or Meet in the same browser, open the gear by the mic and pick Tab audio (default) or Sidecar. Browser mic there can steal the meeting mic or kill screen share.

Without installing a binary:

```sh
go run ./cmd/aseedo
```

After frontend changes, rebuild, restart `./aseedo`, and hard-refresh the browser so embedded `dist/` updates.

### Architecture glyphs

1. Drop `.excalidrawlib` files into `frontend/public/architecture-glyphs/sources/`.
2. Register builtins in `frontend/src/shared/glyphs/architecture-glyphs/manifest.json` (see `sources/README.md` there).
3. From repo root: `node scripts/prepare-glyphs.mjs` (also runs on `bun run build`).
4. Rebuild frontend and server.

Icon pick order: explicit glyph id (not wired from the server yet), label aliases, keywords in the node label (longest match wins), a small auto label index for generic/arch/mq icons only, then nodeType default, then `generic.box`. "Postgres" in the label maps to a Postgres-style icon; a generic "database" node still gets the cylinder.

### Configuration

| Item | Location |
|------|----------|
| Settings | `~/.config/aseedo/settings.json` |
| API keys | `apiKeys` in that file (or env on first-run seed) |
| HTTP port | `ASEEDO_PORT`, then `ARCH_PORT`, then 3210 |

All `ASEEDO_*` / `ARCH_PORT` variables are defined in [`internal/envconfig/envconfig.go`](internal/envconfig/envconfig.go).

#### Speech-to-text (STT)

Pick one provider in settings under `transcription.provider`.

| Provider | Model (default) | Needs | Platforms |
|----------|-----------------|-------|-----------|
| `moonshine` | `medium` | `autopreso-moonshine` on PATH or `ASEEDO_MOONSHINE_BIN` | macOS, Linux (not Windows) |
| `openai` | `gpt-realtime-whisper` | `apiKeys.openai` | macOS, Linux, Windows |

Moonshine keeps audio local. No OpenAI key for STT. macOS/Linux only for now; we exec Autopreso's sidecar until `aseedo-moonshine` exists. First run can take a while while weights download; bump `ASEEDO_MOONSHINE_READY_TIMEOUT_SEC` if startup times out. Graph node names feed OpenAI Realtime vocabulary only; Moonshine does not use that yet.

OpenAI Realtime sends audio to OpenAI. Needs a key and network. Works wherever you run the server.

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

macOS Moonshine install:

```sh
npm install -g @autopreso/moonshine-darwin-arm64   # Apple Silicon
# npm install -g @autopreso/moonshine-darwin-x64  # Intel Mac

which autopreso-moonshine
```

Linux: set `ASEEDO_MOONSHINE_BIN` to a compatible sidecar (same JSONL protocol). npm packages are macOS-only today.

By default the server waits for STT to be ready before you can listen. `ASEEDO_FAST_LISTEN=1` opens HTTP immediately and warms STT in the background.

| Variable | Purpose |
|----------|---------|
| `ASEEDO_FAST_LISTEN=1` | HTTP up before STT ready |
| `ASEEDO_MOONSHINE_BIN` | Moonshine sidecar path |
| `AUTOPRESO_MOONSHINE_BIN` | Same |
| `ASEEDO_MOONSHINE_READY_TIMEOUT_SEC` | Longer first-run STT wait |
| `ASEEDO_SKIP_TRANSCRIPTION_PREWARM=1` | Skip STT warmup (tests/CI) |
| `ASEEDO_AUDIO_BIN` | Binary with `audio-capture` (default: same as `aseedo`) |
| `ASEEDO_FFMPEG_BIN` | ffmpeg for sidecar capture |
| `ASEEDO_AUDIO_VIRTUAL_DEVICE` | Default loopback device (e.g. `BlackHole 2ch`) |
| `ASEEDO_AUDIO_READY_TIMEOUT_SEC` | Sidecar ready timeout |

Loopback on macOS: install [BlackHole](https://existentialaudio.com/blackhole/), then `aseedo audio-setup`. See [docs/AUDIO.md](docs/AUDIO.md).

#### Audio during Zoom / Teams / Meet

`getUserMedia` on the default mic in the same browser tab can mute the meeting or drop screen share.

| Mode | When to use | Notes |
|------|-------------|--------|
| Tab | Meeting in this browser | `getDisplayMedia` on the tab; no ffmpeg |
| Sidecar | Desktop app, loopback (BlackHole), or OS mic | Server runs `aseedo audio-capture`; macOS/Linux + ffmpeg |
| Browser | No call, or a second mic | Confirmation on first use |

Sidecar is the same binary. Windows sidecar is not implemented; use Tab or Browser there.

#### Agent (LLM)

STT does not draw the diagram. You still need an agent provider and credentials (or a local model). Moonshine-only setup can transcribe with an empty graph.

The model does not own the graph. It proposes; the processor and your picks decide what lands.

## Development

```sh
go test ./...
go vet ./...

cd frontend
bun install
node ../scripts/check-glyph-keywords.mjs
bun run build
cd ..

go build -o aseedo ./cmd/aseedo
./aseedo
```

Frontend-only: `bun run dev` in `frontend/` proxies `/ws` and `/api` to port 3210.

CI runs `check-glyph-keywords.mjs`, builds the frontend, checks `dist/`, then `go vet` and `go test ./...`.

## License

[MIT License](LICENSE). Third-party notices in [NOTICE](NOTICE).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). By contributing, you agree your work is under the MIT License.
