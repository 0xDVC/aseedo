package server

import (
	"encoding/json"
	"errors"
	"log"

	"aseedo/internal/envconfig"
	"aseedo/internal/graph"
)

// applyGraphCommands runs a command batch; on ambiguity broadcasts graph:ambiguous.
// Returns true when the graph was updated and callers should broadcast graph:update.
func (s *Server) applyGraphCommands(commands []graph.Command, logPrefix string) bool {
	res, err := s.session.ApplyBatch(commands)
	if err != nil {
		var amb *graph.AmbiguousRefError
		if errors.As(err, &amb) {
			pending, ok := s.session.PendingClarification()
			if !ok {
				log.Printf("%s: ambiguous ref %q but no pending state", logPrefix, amb.Ref)
				s.hub.broadcast(message{Type: "error", Message: "graph: ambiguous reference"})
				return false
			}
			s.hub.broadcast(message{
				Type:          "graph:ambiguous",
				Ref:           amb.Ref,
				Reason:        "name_resolution",
				CorrelationID: pending.CorrelationID,
				Candidates:    pending.Candidates,
			})
			log.Printf("%s: graph:ambiguous ref=%q candidates=%d correlation=%s",
				logPrefix, amb.Ref, len(pending.Candidates), pending.CorrelationID)
			return false
		}
		s.hub.broadcast(message{Type: "error", Message: "graph: " + err.Error()})
		log.Printf("%s: apply failed: %v", logPrefix, err)
		return false
	}
	fg := res.Graph
	s.hub.broadcast(message{Type: "graph:update", Graph: &fg})
	s.syncTranscriptionVocabulary()
	logGraphUpdate(logPrefix, fg)
	return true
}

func (s *Server) applyUndoRedo(undo bool, logPrefix string) bool {
	var res graph.BatchResult
	var err error
	if undo {
		res, err = s.session.Undo()
	} else {
		res, err = s.session.Redo()
	}
	if err != nil {
		s.hub.broadcast(message{Type: "error", Message: "graph: " + err.Error()})
		log.Printf("%s: %v", logPrefix, err)
		return false
	}
	fg := res.Graph
	s.hub.broadcast(message{Type: "graph:update", Graph: &fg})
	s.syncTranscriptionVocabulary()
	logGraphUpdate(logPrefix, fg)
	return true
}

func logGraphUpdate(logPrefix string, fg graph.FlowGraph) {
	log.Printf("%s: graph:update nodes=%d edges=%d", logPrefix, len(fg.Nodes), len(fg.Edges))
	if !envconfig.DebugGraph() {
		return
	}
	b, err := json.MarshalIndent(fg, "", "  ")
	if err != nil {
		log.Printf("%s: graph dump marshal: %v", logPrefix, err)
		return
	}
	log.Printf("%s: graph dump:\n%s", logPrefix, string(b))
}
