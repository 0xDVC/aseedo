# Aseedo

Aseedo is a whiteboard that follows you while you talk through a system design. You describe the system out loud and the diagram forms as you go, a few seconds behind you. You don't type or drag boxes. It also keeps track of the data the system holds, and when you ask, it points out what your design hasn't answered yet.

Say "links live in Postgres, and we keep a copy in Redis for a day", then later "deleting a link just removes the row". The board draws both, and then asks you: "owner deletes it" changes Postgres but not the copy in Redis, so it lives on for up to 24h. Was that on purpose?

> Status: pre-release, built from source on `main`. Prompts, commands, and behavior change without notice. Tags follow [VERSIONING.md](VERSIONING.md) (`v0.1.0-alpha.*` → `v0.1.0-rc.*` → `v0.1.0`); check [GitHub releases](https://github.com/0xDVC/aseedo/releases) for what is published.

## The idea

People watch system design videos where the diagram grows alongside the explanation. Aseedo replaces the pen in that picture. You talk and it draws, so you can think out loud instead of stopping to sketch.

Drawing boxes is the easy part. Most design gaps aren't missing boxes. They're about data: a copy that outlives the original, a queue that replays into a table that counts twice, a field that points at something no one stores. So Aseedo keeps two models as you talk:

- **The architecture:** components and how they talk (nodes and edges).
- **The data:** what the system keeps, which fields each thing has and who sets them, every place a copy lives (source of truth, cache copy, in transit), who reads and writes it, and how it changes over time (states and transitions).

The design stays yours. The model only records what you said, and fills in a well-known default (like Kafka delivering at least once) only when it marks it as assumed. Gaps come from fixed rules over those facts, not from the model's opinion. The same design always raises the same questions.

## How it works

```text
Audio (tab / browser / sidecar) → 24 kHz PCM → speech to text → transcript
       → agent (LLM) → {"commands":[...]}  (facts only)
       → Go processor: validate on a clone, apply or ask which one you meant
       → gap rules (lint) over the updated model
       → graph:update { nodes, edges, data, warnings } → the browser
```

The Go server owns the model. The LLM proposes commands, and the processor applies the whole batch or rejects it. If you say "the API" and there are two, it asks which one instead of guessing. Undo and redo replay the command log, so data facts undo with everything else.

### Commands

The architecture commands are `set_context`, `add_node`, `add_edge`, `decompose_node`, `rename_node`, `set_node_type`, `set_node_attribute`, `set_edge_attribute`, `delete_node`, `delete_edge`, and `clear_graph`.

The data commands are upserts, so restating a fact updates it instead of failing:

| Command | States |
|---|---|
| `add_entity` | A thing the system keeps (Link, Order). `status: "open"` if it exists but isn't designed yet |
| `add_field` | A field: `key`, `value`, or `ref` to another entity, plus the component that sets it |
| `relate_entities` | Two entities, a cardinality (`1:N`), and a verb |
| `place_entity` | Where a copy lives: `truth`, `copy`, `transit`, or `derived` |
| `set_placement_attribute` | `ttl`, `retention`, `delivery`, `dedupeBy` for that copy |
| `set_access` | Which component creates, reads, updates, or deletes it, and in which store |
| `add_state`, `add_transition` | The lifecycle, and what each transition does in each store |
| `add_question`, `delete_entity` | Something you left open; dropping an entity |

Every command takes `status`: `said` (default), `inferred` (a default the model filled in), or `open`.

### Gaps

After every batch the server checks the model and sends the findings with the update:

| Rule | Fires when |
|---|---|
| `ref_to_unstored` | A field points to an entity no store keeps |
| `unreachable_state` | Nothing moves an entity into a state |
| `stale_copy` | A transition changes the source of truth but leaves a copy, which lives on until its TTL |
| `duplicates_on_replay` | At-least-once delivery into a store with no dedupe key |
| `transit_without_retention` | A queue holds data with no retention set (your replay window) |
| `field_without_setter` | No component sets a field |

The structural checks (orphan nodes, cycles, unreachable services) run in the same pass.

## What runs today

- One `aseedo` binary: the server plus an `audio-capture` subcommand for native mic capture.
- Speech to text with Moonshine (local, macOS/Linux) or OpenAI Realtime. Commands come from OpenAI-compatible APIs, Ollama, Codex, or Gemini.
- The main UI: live transcript, mic modes, the "Designing …" context chip, the ambiguity picker, undo/redo, and an Excalidraw canvas with about 300 architecture glyphs. You can move nodes and sketch on top.
- The data model and gap rules in the server, sent on every `graph:update`.
- A hand-drawn prototype board that draws the data model (see [Prototypes](#prototypes)). The main Excalidraw canvas ignores the data fields for now.

Not done yet: a real voice session that checks the model emits good data commands, the data board on arbitrary systems (its "follow an entity" view still uses fixed positions from the URL shortener example), save/load and export, and our own Moonshine binary.

## Prototypes

The pages under `frontend/prototype-*.html` explore the board without touching the main UI. They run only in the dev server and aren't part of the production build.

| Page | Shows |
|---|---|
| `prototype-model.html` | The data board: entity cards, where each copy lives, following one entity through the system, its lifecycle, and red margin notes for gaps. Plays a scripted session; add `?live` to draw the running server's `graph:update` instead |
| `prototype-ink.html` | A hand-drawn whiteboard with zoom levels and request walkthroughs (latency per hop, totals against a target) |
| `prototype-renderer.html` | The same zoom and walkthrough ideas on a dark renderer |

Keys on the data board: `1` the data, `2` follow a link, `3` follow a click, `?` ask about gaps. Controls appear when the pointer reaches the bottom edge.

The prototypes use pre-rendered icons (`frontend/src/prototype/glyph-icons.*.json`) so they don't load Excalidraw. `glyph-images.ts` says how to regenerate them after changing a node's glyph.

## Built on [Autopreso](https://github.com/kunchenguid/autopreso)

Aseedo grew out of [Autopreso](https://github.com/kunchenguid/autopreso) by [Kun Chen](https://github.com/kunchenguid). We kept the local-first pieces that already worked: loopback HTTP/WebSocket, 24 kHz PCM, and settings under `~/.config/aseedo/`. Local speech to text still runs Autopreso's `autopreso-moonshine` sidecar until we ship our own. Thanks to Kun and the Autopreso contributors; other credits are in [NOTICE](NOTICE).

## Quick start (from source)

There is no installer. Clone the repo, build the frontend and server, run locally.

You need Go 1.22+, [Bun](https://bun.sh), and one STT path: [Moonshine](#speech-to-text-stt) on macOS/Linux or an OpenAI key for cloud STT (and usually the agent). For sidecar capture during calls, install ffmpeg where `./aseedo` runs (`brew install ffmpeg` on Mac). Tab capture does not need ffmpeg.

```sh
cd frontend && bun install && bun run build && cd ..

go build -o aseedo ./cmd/aseedo
./aseedo
```

Open http://127.0.0.1:3210 (port in [Configuration](#configuration)). Turn the mic on. Try something like: "we are designing a URL shortener", then "add a browser, an API service, and a database; the API calls the database", then "links live in Postgres and we cache them in Redis for a day".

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

Frontend-only: `bun run dev` in `frontend/` proxies `/ws` and `/api` to port 3210. The prototype pages are served from there, for example http://127.0.0.1:5173/prototype-model.html?live.

CI runs `check-glyph-keywords.mjs`, builds the frontend, checks `dist/`, then `go vet` and `go test ./...`.

## License

[MIT License](LICENSE). Third-party notices in [NOTICE](NOTICE).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). By contributing, you agree your work is under the MIT License.
