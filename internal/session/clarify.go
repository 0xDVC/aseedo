package session

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"aseedo/internal/graph"
)

// PendingClarification holds a command batch waiting for the user to pick a node.
type PendingClarification struct {
	CorrelationID string
	Ref           string
	Commands      []graph.Command
	Candidates    []graph.NodeCandidate
}

// PendingClarification returns the current pending clarification, if any.
func (s *Session) PendingClarification() (PendingClarification, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pending == nil {
		return PendingClarification{}, false
	}
	return *s.pending, true
}

// ResolveClarification applies the pending batch after substituting the chosen node id.
func (s *Session) ResolveClarification(correlationID, chosenNodeID string) (graph.BatchResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pending == nil {
		return graph.BatchResult{}, errors.New("no pending clarification")
	}
	if s.pending.CorrelationID != correlationID {
		return graph.BatchResult{}, fmt.Errorf("unknown clarification id %q", correlationID)
	}
	ok := false
	for _, c := range s.pending.Candidates {
		if c.ID == chosenNodeID {
			ok = true
			break
		}
	}
	if !ok {
		return graph.BatchResult{}, fmt.Errorf("chosen node %q is not a candidate", chosenNodeID)
	}
	cmds := graph.SubstituteRefInCommands(s.pending.Commands, s.pending.Ref, chosenNodeID)
	res, err := s.processor.ApplyBatch(cmds)
	if err != nil {
		var amb *graph.AmbiguousRefError
		if errors.As(err, &amb) {
			s.pending = newPendingFromAmbiguous(cmds, amb)
		}
		return res, err
	}
	s.pending = nil
	return res, nil
}

func (s *Session) setPendingFromAmbiguous(commands []graph.Command, amb *graph.AmbiguousRefError) {
	s.pending = newPendingFromAmbiguous(commands, amb)
}

func newPendingFromAmbiguous(commands []graph.Command, amb *graph.AmbiguousRefError) *PendingClarification {
	return &PendingClarification{
		CorrelationID: newCorrelationID(),
		Ref:           amb.Ref,
		Commands:      graph.CloneCommands(commands),
		Candidates:    graph.ToCandidates(amb.Candidates),
	}
}

func newCorrelationID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("clar-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}
