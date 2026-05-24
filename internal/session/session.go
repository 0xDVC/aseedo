// Package session: graph, cost, mode, and session generation for one server instance.
package session

import (
	"errors"
	"strings"
	"sync"
	"unicode/utf8"

	"aseedo/internal/cost"
	"aseedo/internal/graph"
)

const (
	maxVoiceRecentLines  = 14
	maxVoiceLineRunes    = 400
	voiceRecentTruncMark = "…"
)

// Mode is the product mode broadcast to clients.
type Mode string

const (
	// Live means the server owns graph state.
	Live Mode = "live"
)

// Token identifies a session generation for abandoning stale async work (e.g. LLM).
type Token struct {
	ID     int64
	Active bool
}

// Session holds graph, cost, mode, and generation state for one server instance.
type Session struct {
	mu          sync.Mutex
	mode        Mode
	token       Token
	processor   *graph.Processor
	cost        *cost.Tracker
	voiceRecent []string // committed STT lines for agent context (bounded FIFO)
	pending     *PendingClarification
}

// New returns a Session with an empty graph (blank canvas for voice: earlier Phase 0
// demo seeding was removed so the diagram is driven by the agent / client updates).
func New() *Session {
	return &Session{
		mode:      Live,
		token:     Token{ID: 1, Active: true},
		processor: graph.NewProcessor(graph.New()),
		cost:      cost.New(),
	}
}

func (s *Session) Mode() Mode {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.mode
}

// Token returns the current session generation (for clients and transcript messages).
func (s *Session) Token() Token {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.token
}

// End invalidates the current generation and starts a new one; use for stop/reset.
func (s *Session) End() Token {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.token.Active = false
	s.voiceRecent = nil
	s.pending = nil
	s.cost.Reset()
	s.token = Token{ID: s.token.ID + 1, Active: true}
	return s.token
}

// Valid reports whether t still matches the active session generation.
func (s *Session) Valid(t Token) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return t.Active && t.ID == s.token.ID && s.token.Active
}

// TranscriptSessionOK reports whether sessionID from the client is current (for transcript chunks).
func (s *Session) TranscriptSessionOK(sessionID int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.token.Active && sessionID == s.token.ID
}

// Snapshot returns graph and cost taken under one session lock so paired
// payloads match the same logical instant (best-effort vs further mutations).
func (s *Session) Snapshot() (graph.FlowGraph, cost.Summary) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.processor.Graph().ToFlowGraph(), s.cost.Summary()
}

func (s *Session) Cost() cost.Summary {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cost.Summary()
}

// AddTranscriptionAudio records STT audio duration (seconds).
// It intentionally does not take session.mu: cost.Tracker has its own lock and this
// runs on the per-frame audio hot path (Snapshot still reads cost under session.mu).
func (s *Session) AddTranscriptionAudio(provider, model string, seconds float64) {
	s.cost.AddTranscriptionAudio(provider, model, seconds)
}

// AddAgentUsage adds LLM token counts from one completion.
// It intentionally does not take session.mu: cost.Tracker is independent and lock
// ordering stays cost-only here vs session then cost in Snapshot.
func (s *Session) AddAgentUsage(provider, model string, delta cost.Tokens) {
	s.cost.AddAgentUsage(provider, model, delta)
}

// RecordSTTCommit records one committed STT line (skippedTrivial when filtered as noise).
func (s *Session) RecordSTTCommit(skippedTrivial bool) {
	s.cost.RecordSTTCommit(skippedTrivial)
}

// RecordAgentTurn records one agent invocation (before or after token counts arrive).
func (s *Session) RecordAgentTurn(provider, model string) {
	s.cost.RecordAgentTurn(provider, model)
}

// DomainGraph returns a clone of the current authoritative graph (for LLM context).
func (s *Session) DomainGraph() graph.Graph {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.processor.Graph()
}

// VoiceRecentForPrompt returns a copy of prior committed voice lines (not including the line about to be processed).
func (s *Session) VoiceRecentForPrompt() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, len(s.voiceRecent))
	copy(out, s.voiceRecent)
	return out
}

// AppendVoiceUtterance records one committed transcript line for the next agent turn.
func (s *Session) AppendVoiceUtterance(text string) {
	text = strings.TrimSpace(text)
	if text == "" {
		return
	}
	if utf8.RuneCountInString(text) > maxVoiceLineRunes {
		r := []rune(text)
		text = string(r[:maxVoiceLineRunes]) + voiceRecentTruncMark
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.voiceRecent = append(s.voiceRecent, text)
	if len(s.voiceRecent) > maxVoiceRecentLines {
		s.voiceRecent = s.voiceRecent[len(s.voiceRecent)-maxVoiceRecentLines:]
	}
}

// ApplyBatch forwards to the graph processor under Session.mu so graph work
// participates in the same lock ordering as Snapshot, Mode, and Cost.
// On ambiguous name resolution the graph is not mutated and a pending clarification is stored.
func (s *Session) ApplyBatch(commands []graph.Command) (graph.BatchResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.processor.ApplyBatch(commands)
	if err != nil {
		var amb *graph.AmbiguousRefError
		if errors.As(err, &amb) {
			s.setPendingFromAmbiguous(commands, amb)
		}
		return res, err
	}
	s.pending = nil
	return res, nil
}

// Undo forwards to the graph processor under Session.mu.
func (s *Session) Undo() (graph.BatchResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.processor.Undo()
}

// Redo forwards to the graph processor under Session.mu.
func (s *Session) Redo() (graph.BatchResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.processor.Redo()
}
