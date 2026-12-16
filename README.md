# Aseedo

**Talk through a system design until you understand it. Aseedo draws as you speak, asks about what you haven't worked out, and remembers what you've learned.**

![Aseedo following a link through a URL shortener and noting in red that a deleted link lives on in the Redis copy](.github/readme/following-a-link.png)

Most of us now think through hard problems by handing them to a model. The work gets done, but when the chat closes, little of it stays with us. The model did the understanding, and we got an answer.

Aseedo is built for the other half: a place to work a design out yourself, out loud, and come away knowing it. You explain a system the way you would at a whiteboard, and a hand-drawn diagram builds a few seconds behind you. When your design has a hole, Aseedo doesn't fill it. It asks the question that leads you there, and it keeps a record of which ideas you've worked through and which ones you keep skipping.

**Status: early and changing.** It runs from source on `main`. Prompts, commands, and behavior change without notice. See [Where it is today](#where-it-is-today).

## What a session is like

You say:

> "Links live in Postgres, and we keep a copy in Redis for a day so redirects are fast."
>
> "People can delete links. That just removes the row from Postgres."

Aseedo draws Postgres and Redis, marks Postgres as the source of truth and Redis as a copy that lives for 24 hours, and sketches a link's life: created, cached, deleted. Then it marks Redis in red and asks:

> *When the source of truth changes, what tells each copy?*

It doesn't say "invalidate the cache". You look at the board, notice that a deleted link keeps redirecting for a day, and say:

> "Wait, deleting has to drop the Redis key too."

The circle goes away, and that sentence goes into your record as yours. You just worked out cache invalidation, in your own words, on your own design.

## What stays with you

![The learner's record: concepts met across four designs, ticks where they closed a gap in their own words, circles where they left it open, and a note that they solved cache invalidation once and then left it open three times](.github/readme/what-you-kept.png)

Every question Aseedo asks belongs to a concept: cache invalidation, idempotency, data ownership, replay windows, complete lifecycles, data provenance. Across sessions it keeps one page per learner:

- **A tick** where you closed a gap yourself, with the words you used.
- **A circle** where you left it open.
- **A note** when a pattern shows, such as a concept you solved once and then stopped noticing.

Next time that concept comes up, the board asks you first.

## Why it works this way

- **It asks; you answer.** A gap shows up as a question about your design, never as the fix. Understanding comes from the moment you see it yourself, so Aseedo leaves that moment to you.
- **Its questions come from rules, not opinions.** The language model only writes down what you said. A small set of fixed checks finds the gaps, so the same design always raises the same question, and the model can't invent a problem. Each check is one concept, which makes your progress something you can actually measure.
- **It models the data, not just the boxes.** Most design mistakes aren't missing boxes. They're a copy that outlives the original, a queue that replays into a table that counts twice, or a field that points at something nobody stores. Aseedo tracks what the system keeps, who writes and reads it, where each copy lives, and how it changes.
- **It keeps your words apart from the model's.** When the model fills in a well-known default, like Kafka delivering at least once, the board marks it "(assumed)". Only a gap closed by what you said counts as yours.
- **It follows your speech, not a form.** People think out loud in half-sentences and corrections. Aseedo draws only what you commit to and leaves the board alone while you explain HTTP for five minutes.

![The data view: Link, Click, and an undecided Owner, with where each one lives](.github/readme/the-data.png)

## Who it's for

- **People learning system design**: students, engineers moving into backend or infrastructure work, and interview candidates. Practice out loud, and see which concepts you handle and which you keep missing.
- **Engineers designing a real system**, to catch holes before they become incidents, and to get better at catching them.
- **Mentors and interviewers**, who can see how someone reasons through a design, not only the final diagram.

We start with system design on purpose. It has a clear set of concepts that the rules can check, so "did you learn it?" has a real answer. The same loop of talking, drawing, asking, and remembering could later apply to other subjects.

## Where it is today

**Works:**
- One `aseedo` binary runs everything locally: speech to text, the model, and the board in your browser.
- Speech to text runs locally with Moonshine (macOS/Linux) or through OpenAI Realtime. The model can be any OpenAI-compatible API, Ollama, Codex, or Gemini.
- The main board is an Excalidraw canvas with about 300 architecture icons, live transcript, undo/redo, and a picker when a name is ambiguous.
- The server keeps the data model and runs the gap checks after every change.

**In progress:**
- The hand-drawn data board and the learner record above are prototype pages (see [Prototypes](#prototypes)). The main Excalidraw canvas doesn't show the data model or ask its questions yet.
- The data board still writes each gap out as a statement, as in the screenshot at the top. Asking the concept's question instead, and holding back the fix, is next.
- The learner record replays scripted sessions through the real gap checks. Real sessions aren't saved yet, so nothing carries over between runs.
- The model's data commands are tested with scripted input. A real spoken session hasn't been evaluated yet.
- The data board's "follow one thing through the system" view only lays out the URL shortener example so far.
- Save/load, export, and our own Moonshine build are still to come.

Releases follow [VERSIONING.md](VERSIONING.md) (`v0.1.0-alpha.*` → `v0.1.0-rc.*` → `v0.1.0`). Check [GitHub releases](https://github.com/0xDVC/aseedo/releases) for what is published.

## Try it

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

Loopback on macOS: install [BlackHole](https://existentialaudio.com/blackhole/), then `aseedo audio-setup`. See [Audio during Zoom / Teams / Meet](#audio-during-zoom--teams--meet) for which capture mode to pick.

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

## Under the hood

The server keeps two models of your system while you talk:

- **The architecture:** components and how they talk to each other (nodes and edges).
- **The data:** what the system keeps, its fields and who sets them, every place a copy lives (source of truth, cache, in transit), who reads and writes it, and its lifecycle (states and transitions).

Speech flows through it like this:

```text
Audio (tab / browser / sidecar) → 24 kHz PCM → speech to text → transcript
       → agent (LLM) → {"commands":[...]}  (facts only)
       → Go processor: validate on a clone, apply or ask which one you meant
       → gap rules (lint) over the updated model
       → graph:update { nodes, edges, data, warnings } → the browser
```

The Go server owns the model. The LLM proposes commands, and the processor applies the whole batch or rejects it. If you say "the API" and there are two, it asks which one instead of guessing. Undo and redo replay the command log, so data facts undo with everything else.

### The commands the model can send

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

### The gap rules

After every batch the server checks the model and sends the findings with the update:

| Rule | Fires when | Concept it teaches |
|---|---|---|
| `ref_to_unstored` | A field points to an entity no store keeps | Data ownership |
| `unreachable_state` | Nothing moves an entity into a state | Complete lifecycles |
| `stale_copy` | A transition changes the source of truth but leaves a copy, which lives on until its TTL | Cache invalidation |
| `duplicates_on_replay` | At-least-once delivery into a store with no dedupe key | Idempotency |
| `transit_without_retention` | A queue holds data with no retention set (your replay window) | Replay windows |
| `field_without_setter` | No component sets a field | Data provenance |

The concepts and the question asked for each live in `frontend/src/prototype/concepts.ts` for now. The structural checks (orphan nodes, cycles, unreachable services) run in the same pass.

## Prototypes

The pages under `frontend/prototype-*.html` explore the board without touching the main UI. They run only in the dev server and aren't part of the production build.

| Page | Shows |
|---|---|
| `prototype-model.html` | The data board: entity cards, where each copy lives, following one entity through the system, its lifecycle, and red margin notes for gaps. Plays a scripted session; add `?live` to draw the running server's `graph:update` instead |
| `prototype-learn.html` | Learner memory: which concepts (cache invalidation, idempotency, ...) came up across past sessions, which you closed in your own words, and which you keep leaving open. The marks come from replaying scripted sessions through the gap rules |
| `prototype-ink.html` | A hand-drawn whiteboard with zoom levels and request walkthroughs (latency per hop, totals against a target) |
| `prototype-renderer.html` | The same zoom and walkthrough ideas on a dark renderer |

Keys on the data board: `1` the data, `2` follow a link, `3` follow a click, `?` ask about gaps. Controls appear when the pointer reaches the bottom edge.

The prototypes use pre-rendered icons (`frontend/src/prototype/glyph-icons.*.json`) so they don't load Excalidraw. `glyph-images.ts` says how to regenerate them after changing a node's glyph.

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

## Built on [Autopreso](https://github.com/kunchenguid/autopreso)

Aseedo grew out of [Autopreso](https://github.com/kunchenguid/autopreso) by [Kun Chen](https://github.com/kunchenguid). We kept the local-first pieces that already worked: loopback HTTP/WebSocket, 24 kHz PCM, and settings under `~/.config/aseedo/`. Local speech to text still runs Autopreso's `autopreso-moonshine` sidecar until we ship our own. Thanks to Kun and the Autopreso contributors; other credits are in [NOTICE](NOTICE).

## License

[MIT License](LICENSE). Third-party notices in [NOTICE](NOTICE).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). By contributing, you agree your work is under the MIT License.
