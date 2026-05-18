# Versioning

Aseedo follows **[Semantic Versioning 2.0.0](https://semver.org/)** (SemVer) for releases.

## Format

```text
MAJOR.MINOR.PATCH[-PRERELEASE][+BUILD]
```

Examples: `0.1.0`, `0.2.0`, `1.0.0`, `0.1.0-alpha.1`, `0.1.0-rc.1`

| Segment | Increment when |
|---------|----------------|
| **MAJOR** | Incompatible API or protocol changes (breaking for integrators) |
| **MINOR** | New backward-compatible functionality |
| **PATCH** | Backward-compatible bug fixes only |
| **PRERELEASE** | Optional label such as `alpha`, `beta`, `rc` (see semver.org) |
| **BUILD** | Optional metadata after `+` (does not affect version order) |

## Initial development (`0.y.z`)

While **MAJOR** is `0`, the public API is treated as unstable. Minor bumps (`0.1.0` → `0.2.0`) may include breaking changes. We aim for **1.0.0** when the WebSocket protocol, settings shape, and command DSL are stable enough to document as a compatibility promise.

## Release ladder (0.1 line)

We ship **pre-releases** on the path to the first stable **`v0.1.0`** (README Phases 0–4).

| Stage | Tag pattern | Meaning |
|-------|-------------|---------|
| **Alpha** | `v0.1.0-alpha.N` | Early snapshots on `main`; features incomplete; APIs may change every tag |
| **Release candidate** | `v0.1.0-rc.N` | Phases 0–4 feature-complete; fix regressions only before `v0.1.0` |
| **Release** | `v0.1.0` | First release: same scope as last `rc`, without prerelease label |

**After `v0.1.0`:** patch releases `v0.1.1`, …; next minor `v0.2.0` (e.g. session knowledge graph).

### Alpha exit criteria (move toward `rc`)

- [ ] Phase 4 persistence and export implemented
- [ ] Phase 2 ambiguity polish acceptable for real sessions
- [ ] `go test ./...` and frontend build pass on CI
- [ ] README quick start verified on macOS (Moonshine or OpenAI STT)

### RC exit criteria (ship `v0.1.0`)

- [ ] No known blocker bugs for voice → graph → canvas loop
- [ ] WS protocol and settings documented for the tag
- [ ] GitHub release notes written for `v0.1.0`

## What we version

Tags on `main` (and release branches) use SemVer. In scope for compatibility:

- WebSocket message types and payloads (`graph:update`, `graph:ambiguous`, `graph:resolve`, …)
- `~/.config/aseedo/settings.json` merge semantics
- Graph command JSON accepted by `internal/graph` processor
- Embedded UI behavior described in the README for that tag

## Current status

**Latest tag:** see [GitHub releases](https://github.com/0xDVC/aseedo/releases) or `git tag -l 'v*'`.

Development on `main` may be ahead of the newest tag. Do not assume stability until **`v0.1.0`** (no prerelease suffix).

## Tagging (maintainers)

```sh
# After commits are on main and CI is green:
git tag -a v0.1.0-alpha.1 -m "v0.1.0-alpha.1: first public prerelease (experimental)"
git push origin v0.1.0-alpha.1

# GitHub: Releases → Draft new release → Choose tag → mark as prerelease
```

Increment **N** for each new alpha (`alpha.2`, …). When ready for RC, tag `v0.1.0-rc.1` (prerelease on GitHub). Ship **`v0.1.0`** only from an RC that passed the checklist above.

## Planned direction (after 0.1)

| Version | Intent |
|---------|--------|
| **0.1.x** | Patches on the first release line |
| **0.2.0** | Next minor (e.g. session knowledge graph, Moonshine vocabulary, processor commands) |
| **1.0.0** | Stable API commitment for production or interview-critical use |

## References

- [Semantic Versioning 2.0.0](https://semver.org/)
