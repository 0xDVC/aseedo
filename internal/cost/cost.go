// Package cost exposes usage and cost summaries for WebSocket clients.
package cost

import "sync"

// PipelineStats counts STT commits, trivial-filter drops, and agent invocations for the session.
type PipelineStats struct {
	STTCommits     int `json:"sttCommits"`
	SkippedTrivial int `json:"skippedTrivial"`
	AgentTurns     int `json:"agentTurns"`
}

// Summary is the WebSocket cost payload.
type Summary struct {
	Agent         Entry         `json:"agent"`
	Transcription Entry         `json:"transcription"`
	Pipeline      PipelineStats `json:"pipeline"`
}

// Entry describes one metered subsystem.
type Entry struct {
	Provider string  `json:"provider,omitempty"`
	Model    string  `json:"model,omitempty"`
	Tokens   Tokens  `json:"tokens,omitempty"`
	Seconds  float64 `json:"seconds,omitempty"`
	Cost     float64 `json:"cost"`
	Priced   bool    `json:"priced"`
	Reason   string  `json:"reason,omitempty"`
}

// Tokens is an agent token breakdown.
type Tokens struct {
	Input     int `json:"input"`
	Cached    int `json:"cached"`
	Output    int `json:"output"`
	Reasoning int `json:"reasoning"`
}

// Tracker accumulates metered usage (agent LLM tokens, transcription time, etc.).
type Tracker struct {
	mu sync.Mutex

	agentProvider string
	agentModel    string
	agentTok      Tokens

	xcrProvider string
	xcrModel    string
	xcrSec      float64

	sttCommits     int
	skippedTrivial int
	agentTurns     int
}

// New returns a zeroed cost tracker.
func New() *Tracker {
	return &Tracker{}
}

// RecordSTTCommit increments committed transcript count; skippedTrivial when the noise filter dropped it.
func (t *Tracker) RecordSTTCommit(skippedTrivial bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.sttCommits++
	if skippedTrivial {
		t.skippedTrivial++
	}
}

// RecordAgentTurn increments agent invocation count and pins provider/model for the usage panel.
func (t *Tracker) RecordAgentTurn(provider, model string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.agentTurns++
	if provider != "" {
		t.agentProvider = provider
	}
	if model != "" {
		t.agentModel = model
	}
}

// AddAgentUsage adds token counts from one LLM completion (accumulates across turns).
func (t *Tracker) AddAgentUsage(provider, model string, delta Tokens) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if provider != "" {
		t.agentProvider = provider
	}
	if model != "" {
		t.agentModel = model
	}
	t.agentTok.Input += delta.Input
	t.agentTok.Cached += delta.Cached
	t.agentTok.Output += delta.Output
	t.agentTok.Reasoning += delta.Reasoning
}

// AddTranscriptionAudio accumulates STT audio duration (seconds of PCM sent).
func (t *Tracker) AddTranscriptionAudio(provider, model string, seconds float64) {
	if seconds <= 0 {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if provider != "" {
		t.xcrProvider = provider
	}
	if model != "" {
		t.xcrModel = model
	}
	t.xcrSec += seconds
}

// Reset clears accumulated usage (e.g. on mic stop / session generation end).
func (t *Tracker) Reset() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.agentProvider = ""
	t.agentModel = ""
	t.agentTok = Tokens{}
	t.xcrProvider = ""
	t.xcrModel = ""
	t.xcrSec = 0
	t.sttCommits = 0
	t.skippedTrivial = 0
	t.agentTurns = 0
}

// Summary returns the current cost payload.
func (t *Tracker) Summary() Summary {
	t.mu.Lock()
	defer t.mu.Unlock()
	return Summary{
		Agent: Entry{
			Provider: t.agentProvider,
			Model:    t.agentModel,
			Tokens:   t.agentTok,
			Cost:     0,
			Priced:   false,
			Reason:   "",
		},
		Transcription: Entry{
			Provider: t.xcrProvider,
			Model:    t.xcrModel,
			Seconds:  t.xcrSec,
			Cost:     0,
			Priced:   false,
			Reason:   transcriptionReason(t.xcrProvider),
		},
		Pipeline: PipelineStats{
			STTCommits:     t.sttCommits,
			SkippedTrivial: t.skippedTrivial,
			AgentTurns:     t.agentTurns,
		},
	}
}

func transcriptionReason(provider string) string {
	switch provider {
	case "moonshine":
		return "local"
	case "openai":
		return ""
	case "":
		return "idle"
	default:
		return ""
	}
}
