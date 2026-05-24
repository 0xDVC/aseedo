# Contributing to Aseedo

If you want to send a patch, you're welcome to. The repo is small on purpose: I'd rather keep it easy to read and ship small, solid changes than collect clever abstractions.

Status and roadmap are in the [README](README.md). Tags follow [VERSIONING.md](VERSIONING.md) (SemVer 2.0.0). By contributing, you agree your work is under the [MIT License](LICENSE).

## Table of contents

- [How we work here](#how-we-work-here)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Coding with taste](#coding-with-taste)
- [Go](#go)
- [TypeScript / frontend](#typescript--frontend)
- [Making changes](#making-changes)
- [Testing](#testing)
- [Submitting changes](#submitting-changes)
- [Third-party assets](#third-party-assets)

## How we work here

Aseedo didn't start from zero. A lot of the server harness comes from [Autopreso](https://github.com/kunchenguid/autopreso), ported and bent toward architecture graphs instead of live deck editing. We use AI tools while building; that's normal. What matters in review is what lands in the tree: readable, focused, tested where it counts, and consistent with how the system already works.

The split is simple. **Go owns the graph.** The browser projects it to Excalidraw. The LLM proposes command JSON; the processor accepts or rejects it. Don't add a second mutation path because one call site was awkward.

I'm not asking for perfect first drafts. I am asking you not to dump parallel abstractions, drive-by reformats, or docs nobody requested.

## Getting started

### Prerequisites

- Go 1.22+
- [Bun](https://bun.sh) for the frontend
- Git
- Speech-to-text, pick one:
  - **Moonshine** on macOS or Linux (`autopreso-moonshine` on `PATH` for now; our own binary is planned), or
  - **OpenAI Realtime** (`apiKeys.openai` in settings; works on any OS Moonshine doesn't)

For **sidecar** mic capture during calls, install **ffmpeg** on the machine that runs `./aseedo`. Details are in the README audio section.

### Development setup

```sh
git clone https://github.com/0xDVC/aseedo.git
cd aseedo

cd frontend && bun install && bun run build && cd ..

go test ./...
go vet ./...

go build -o aseedo ./cmd/aseedo
./aseedo
```

Open http://127.0.0.1:3210. If you're only touching the UI, `bun run dev` in `frontend/` proxies `/ws` and `/api` to the Go server on 3210.

Env vars (`ASEEDO_FAST_LISTEN`, Moonshine paths, audio capture overrides) are listed in the [README](README.md) and implemented in [`internal/envconfig`](internal/envconfig/envconfig.go).

## Project structure

```
aseedo/
├── cmd/aseedo/                 # Server + `audio-capture` subcommand (one binary)
├── internal/
│   ├── graph/                  # Domain graph, command processor, lint
│   ├── envconfig/              # ASEEDO_* / ARCH_PORT env (single source of truth)
│   ├── envmap/                 # Parse os.Environ() slices for tests
│   ├── server/                 # WebSocket protocol, agent pipeline
│   ├── session/                # Session token, cost, clarification state
│   ├── agent/                  # LLM → command JSON
│   ├── transcription/          # Moonshine / OpenAI Realtime STT
│   ├── transcript/             # Turn queue, trivial-utterance filter
│   └── audio/capture/          # Sidecar spawn + JSONL client
├── frontend/src/
│   ├── app/                    # Entry (main.tsx, App shell)
│   ├── features/               # workspace, audio, canvas, session, clarification
│   └── shared/                 # projection, layout, glyphs, canvas sync
├── frontend/public/architecture-glyphs/sources/
├── scripts/prepare-glyphs.mjs
└── mocks/                      # Sample transcripts (fixtures / QA)
```

## Coding with taste

"Taste" here isn't font choices. It's how we keep the processor honest when speech is messy.

We follow [Effective Go](https://go.dev/doc/effective_go) and one habit I keep coming back to: **shape the data so special cases collapse into one path.** Branch on real domain edges, not bookkeeping you could delete with a better struct.

When you open a PR, say what trade you're making. Fast stub vs hard persistence path. Sidecar velocity vs virtual-mic tee later. That saves everyone a round of "why did you do it this way?"

| Lens | What we care about |
|------|-------------------|
| Product | In an interview, guessing a duplicate node name is worse than asking |
| System | Server-owned graph; partial failure must not leave a torn graph |
| Quality | Heavy tests on `internal/graph` and WS paths; lighter on glue |

Do:

- Handle errors with context; use `errors.As` for typed domain errors (ambiguity, etc.).
- Apply commands **atomically**: clone, apply the batch, commit or reject as a unit.
- Extend `graph.Command` and the processor before inventing another way to mutate the graph.
- Write tests that read like specs; table-driven is fine when it clarifies cases.

Don't:

- Add a shadow mutation path "just for this handler."
- Hide control flow in nested ternaries or cute one-liners.
- Reformat files you didn't need to touch.

AI drafts are fine. Run the tests, read the diff, own what you ship.

## Go

### Style

- `gofmt` / `go vet` as usual.
- Export only what other packages need; comment exports that aren't obvious.
- Prefer sentinel errors or small error types over `strings.Contains` on error text.
- Log at boundaries (`server`, `transcription`); skip noisy logs in hot graph loops unless you're debugging.

### Examples

```go
// Good: typed error, graph unchanged on ambiguity
func (s *Server) applyGraphCommands(commands []graph.Command, logPrefix string) bool {
	res, err := s.session.ApplyBatch(commands)
	if err != nil {
		var amb *graph.AmbiguousRefError
		if errors.As(err, &amb) {
			// broadcast graph:ambiguous with pending correlation
			return false
		}
		s.hub.broadcast(message{Type: "error", Message: "graph: " + err.Error()})
		return false
	}
	fg := res.Graph
	s.hub.broadcast(message{Type: "graph:update", Graph: &fg})
	return true
}

// Avoid: string matching, possible half-applied state
func apply(cmds []graph.Command) {
	res, err := proc.Apply(cmds)
	if err != nil && strings.Contains(err.Error(), "ambiguous") {
		log.Println("ambiguous?")
		return
	}
	broadcast(res)
}
```

```go
// Good: batch runs on a clone; commit only if everything applies
func (p *Processor) ApplyBatch(commands []Command) (BatchResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	next, applied, seen, err := p.applyTo(p.graph.Clone(), commands, p.seen)
	if err != nil {
		return BatchResult{}, err
	}
	p.graph = next
	p.seen = seen
	if len(applied) > 0 {
		p.log = append(p.log, cloneCommands(applied))
		p.redo = nil
	}
	return BatchResult{Graph: p.graph.ToFlowGraph()}, nil
}

// Avoid: apply in place; failure leaves a torn graph
func (p *Processor) ApplyBatch(commands []Command) error {
	for _, c := range commands {
		if err := p.applyOne(c); err != nil {
			return err
		}
	}
	return nil
}
```

```go
// Good: documents an invariant
// ApplyBatch runs on a clone so ambiguous name resolution never mutates p.graph.

// Avoid: noise
// Lock the mutex
p.mu.Lock()
```

## TypeScript / frontend

- Strict TypeScript. No `any`; use `unknown` and narrow.
- Domain nodes carry `customData.aseedo`. Keep projection and canvas sync aligned (`shared/projection/domain-to-excalidraw.ts`, `shared/canvas/canvas-graph-sync.ts`).
- Server-owned shapes stay locked in Excalidraw; user sketches stay editable.
- WS and mic lifecycle: `useCallback` / refs so reconnects don't leak listeners.

```typescript
// Good: parse and narrow WS messages
function parseMessage(input: unknown): ParseResult<Message> {
  const parsed = parseJson(input);
  if (!parsed.ok || !isRecord(parsed.value) || typeof parsed.value.type !== "string") {
    return { ok: false };
  }
  switch (parsed.value.type) {
    case "graph:ambiguous":
      // validate correlationId, candidates, return typed message
      ...
  }
}

// Avoid: trust the wire
function onMessage(ev: MessageEvent) {
  const msg = JSON.parse(ev.data);
  setGraph(msg.graph);
}
```

## Making changes

### Branches

```sh
git checkout -b feat/glyph-resolve-keywords
git checkout -b fix/clarification-modal-focus
git checkout -b docs/contributing-examples
```

### Commits

Short imperative subjects are fine. Conventional commits are optional:

```
feat: surface graph lint warnings in UI
fix: reset cost tracker on session end
test: ambiguous edge apply round-trip
```

### Before you open a PR

1. Search issues for overlap.
2. Non-trivial work: open an issue with the problem and your approach. A paragraph is enough.
3. Link the PR to that issue when you can.

### Pull request checklist

- One coherent change when you can split it that way.
- `go test ./...` and `go vet ./...`; `cd frontend && bun run build` if you touched the SPA.
- PR body: what changed, why, how you tested.
- No drive-by refactors or extra policy docs unless we asked for them.

## Testing

```sh
go clean -testcache
go test -count=1 ./...
go vet ./...

cd frontend && bun run build
```

Tests live next to what they protect:

- Processor, ambiguity, lint → `internal/graph/*_test.go`
- Session / clarification → `internal/session/*_test.go`
- WebSocket protocol → `internal/server/server_test.go`
- Audio sidecar wiring → `internal/audio/...`

For graph behavior, prefer golden command JSON in tests over mocking the whole LLM.

## Submitting changes

```sh
git push origin feat/your-branch
```

Open a PR against the default branch on GitHub. Revisions for clarity, fit, or missing tests are normal.

## Third-party assets

Glyph libraries under `frontend/public/architecture-glyphs/sources/` are third-party `.excalidrawlib` files. Check each pack's license. MIT covers our code, not those assets. After adding libraries, update `manifest.json` and run `node scripts/prepare-glyphs.mjs`.

## Questions

Open an issue titled `CONTRIBUTING clarification: …` or start a discussion on GitHub. If this file is wrong, a doc fix PR is welcome.

The goal is a tool you can run in a live interview without the graph lying to you. Patches that move us toward that are appreciated.
