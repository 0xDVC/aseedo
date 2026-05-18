# Contributing to Aseedo

Thanks for your interest — **contributions are welcome from everywhere**. This project is small and opinionated on purpose: we want a codebase that stays easy to navigate so we can ship **good, fast incremental changes**, not a pile of clever one-offs.

Direction and status live in the **[README](README.md)** roadmap. Release numbers follow **[VERSIONING.md](VERSIONING.md)** (Semantic Versioning 2.0.0). By submitting a contribution, you agree that your work is licensed under the [MIT License](LICENSE).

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

Aseedo did not spring from a blank page. Much of the server and harness was **forked, ported, and adapted** from earlier work (including patterns from [Autopreso](https://github.com/kunchenguid/autopreso)). Plans and drafts often use **AI assistance** — and we still use those tools day to day.

That is normal. In review we care whether the **result** is understandable, focused, tested where it matters, and aligned with how the system already works: **Go owns the graph**; the browser **projects** it to Excalidraw.

We are not looking for perfection on the first try. We *are* trying to avoid chaos: parallel abstractions, mystery diffs, and markdown nobody asked for.

## Getting started

### Prerequisites

- Go 1.22+
- [Bun](https://bun.sh) for the frontend
- Git
- **STT (pick one):** Moonshine sidecar on **macOS or Linux** (`autopreso-moonshine` on `PATH` today; Aseedo-built binary planned) **or** OpenAI Realtime (`apiKeys.openai`, any OS). Moonshine does not run on Windows. See README § Speech-to-text.

### Development setup

```sh
git clone https://github.com/0xDVC/aseedo.git
cd aseedo

cd frontend && bun install && bun run build && cd ..

go test ./...
go vet ./...

go build -o aseedo ./cmd/server
./aseedo
```

Open **http://127.0.0.1:3210**. For faster iteration while hacking the UI, run `bun run dev` in `frontend/` (proxies `/ws` and `/api` to the Go server).

Useful env vars are listed in the [README](README.md) (`ASEEDO_FAST_LISTEN`, Moonshine paths, etc.).

## Project structure

```
aseedo/
├── cmd/server/              # HTTP + WebSocket entrypoint
├── internal/
│   ├── graph/               # Domain graph, command processor, lint
│   ├── server/              # WS protocol, agent pipeline, apply helpers
│   ├── session/             # Session token, cost, clarification state
│   ├── agent/               # LLM → command JSON
│   ├── transcription/       # Moonshine / OpenAI Realtime STT
│   └── transcript/          # Turn queue, trivial-utterance filter
├── frontend/
│   └── src/
│       ├── domain-to-excalidraw.ts   # Graph → Excalidraw projection
│       ├── architecture-glyphs/      # Glyph catalog + resolve
│       └── main.tsx                  # SPA, mic, clarification UI
├── frontend/public/architecture-glyphs/sources/  # .excalidrawlib inputs
├── scripts/prepare-glyphs.mjs
└── mocks/                   # Sample interview transcripts (fixtures / QA)
```

## Coding with taste

“Taste” here is not bikeshedding — it is how we keep the processor and protocol **trustworthy** under messy speech.

We borrow from [Effective Go](https://go.dev/doc/effective_go) and a simple rule: **prefer representations and data flow that fold special cases into one path**. Use conditionals for real domain edges, not bookkeeping you could eliminate with a better structure.

When you propose a change, it helps to name the trade explicitly: what wins over what, and why (e.g. velocity in a stub vs hardness on the persistence path).

| Dimension | What we optimize for |
|-----------|----------------------|
| **Product** | Interview-grade clarity: don’t guess when a name is ambiguous |
| **System** | Server-owned graph; partial failure must not corrupt state |
| **Quality** | Tests on `internal/graph` and WS paths; lighter bar on glue code |

**Do**

- Handle errors with context; use `errors.As` for typed domain errors (e.g. ambiguity).
- Keep command application **atomic** — clone, apply all, commit or reject as a batch.
- Match existing package boundaries; extend `graph.Command` and the processor before adding parallel mutation paths.
- Write tests that read like specifications (table-driven where it helps).

**Don’t**

- Add a second way to mutate the graph “just for this call site.”
- Hide control flow in clever one-liners or nested ternaries.
- Reformat unrelated files or expand scope beyond the issue.
- Ship opaque AI output you cannot explain in review.

AI is fine for exploration and drafts. Treat it as **starting material**: run tests, then own every line you submit.

## Go

### Style

- Follow standard `gofmt` / `go vet`.
- Export only what other packages need; document non-obvious exports.
- Prefer **sentinel errors** or small error types over string matching.
- Log at boundaries (`server`, `transcription`); avoid logging inside hot graph loops unless diagnostic.

### Examples

```go
// ✅ Good — typed error, single resolution path, no mutation on ambiguity
func (s *Server) applyGraphCommands(commands []graph.Command, logPrefix string) bool {
	res, err := s.session.ApplyBatch(commands)
	if err != nil {
		var amb *graph.AmbiguousRefError
		if errors.As(err, &amb) {
			// broadcast graph:ambiguous with pending correlation; graph unchanged
			return false
		}
		s.hub.broadcast(message{Type: "error", Message: "graph: " + err.Error()})
		return false
	}
	fg := res.Graph
	s.hub.broadcast(message{Type: "graph:update", Graph: &fg})
	return true
}

// ❌ Avoid — stringly-typed errors, graph may be half-updated, unclear contract
func apply(cmds []graph.Command) {
	res, err := proc.Apply(cmds)
	if err != nil && strings.Contains(err.Error(), "ambiguous") {
		log.Println("ambiguous?")
		return
	}
	// still broadcast update even when err != nil
	broadcast(res)
}
```

```go
// ✅ Good — atomic batch on a clone; commit only if every command succeeds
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

// ❌ Avoid — apply in place one-by-one; partial state on failure
func (p *Processor) ApplyBatch(commands []Command) error {
	for _, c := range commands {
		if err := p.applyOne(c); err != nil {
			return err // caller now has a torn graph
		}
	}
	return nil
}
```

```go
// ✅ Good — comment explains invariant, not syntax
// ApplyBatch runs on a clone so ambiguous name resolution never mutates p.graph.

// ❌ Avoid — states the obvious
// Lock the mutex
p.mu.Lock()
```

## TypeScript / frontend

- **Strict** TypeScript; avoid `any` — use `unknown` and narrow.
- Domain nodes use `customData.aseedo` — keep projection and canvas sync in sync (`domain-to-excalidraw.ts`, `canvas-graph-sync.ts`).
- Server-owned shapes are **locked** in Excalidraw; user sketches stay editable.
- Prefer `useCallback` / refs for WS and mic lifecycle; don’t leak listeners across reconnects.

```typescript
// ✅ Good — narrow WS messages, explicit kinds
function parseMessage(input: unknown): ParseResult<Message> {
  const parsed = parseJson(input);
  if (!parsed.ok || !isRecord(parsed.value) || typeof parsed.value.type !== "string") {
    return { ok: false };
  }
  switch (parsed.value.type) {
    case "graph:ambiguous":
      // validate correlationId, candidates, then return typed message
      ...
  }
}

// ❌ Avoid — trust the wire format
function onMessage(ev: MessageEvent) {
  const msg = JSON.parse(ev.data);
  setGraph(msg.graph); // might be undefined; might be stale shape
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

Short, imperative subject lines are fine. Conventional commits are welcome but not required:

```
feat: surface graph lint warnings in UI
fix: reset cost tracker on session end
test: ambiguous edge apply round-trip
```

### Before you open a PR

1. Search issues and discussions for overlap.
2. For non-trivial work, open an issue with problem + approach (a paragraph is enough).
3. Link the PR to that thread when you can.

### Pull request checklist

- One coherent change when possible.
- `go test ./...` and `go vet ./...`; `cd frontend && bun run build` if you touched the SPA.
- Describe **what / why / how tested** in the PR body.
- No drive-by refactors or extra policy docs unless we asked.

## Testing

```sh
# Go (prefer fresh runs while debugging)
go clean -testcache
go test -count=1 ./...

go vet ./...

# Frontend
cd frontend && bun run build
```

Put tests next to the code they protect:

- **Processor / ambiguity / lint** → `internal/graph/*_test.go`
- **Session / clarification** → `internal/session/*_test.go`
- **WS protocol** → `internal/server/server_test.go`

Golden command JSON files in tests are preferred over mocking the entire LLM for graph behavior.

## Submitting changes

```sh
git push origin feat/your-branch
```

Open a PR against the default branch on GitHub. Maintainers may request revisions for clarity, fit, or missing tests — that is normal.

## Third-party assets

Architecture **glyph** libraries under `frontend/public/architecture-glyphs/sources/` are third-party `.excalidrawlib` files. Respect each file’s license; the MIT license covers **our** code, not those packs. After adding libraries, update `manifest.json` and run `node scripts/prepare-glyphs.mjs`.

## Questions

Open an issue with **“CONTRIBUTING clarification: …”** or start a discussion on GitHub. If something in this doc is wrong, a PR that fixes the doc is welcome.

Thank you for helping make Aseedo a tool people can trust in a live interview.
