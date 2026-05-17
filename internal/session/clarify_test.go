package session

import (
	"errors"
	"testing"

	"aseedo/internal/graph"
)

func TestResolveClarificationAfterAmbiguousBatch(t *testing.T) {
	s := New()
	if _, err := s.ApplyBatch([]graph.Command{
		{Type: graph.CommandAddNode, NodeID: "a", Name: "API", NodeType: graph.NodeService},
		{Type: graph.CommandAddNode, NodeID: "b", Name: "API", NodeType: graph.NodeService},
	}); err != nil {
		t.Fatal(err)
	}
	_, err := s.ApplyBatch([]graph.Command{
		{Type: graph.CommandAddEdge, EdgeID: "e1", From: "a", To: "API", EdgeType: graph.EdgeCalls},
	})
	var amb *graph.AmbiguousRefError
	if !errors.As(err, &amb) {
		t.Fatalf("expected ambiguous, got %v", err)
	}
	pending, ok := s.PendingClarification()
	if !ok {
		t.Fatal("expected pending clarification")
	}
	res, err := s.ResolveClarification(pending.CorrelationID, "b")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Graph.Edges) != 1 {
		t.Fatalf("expected 1 edge, got %d", len(res.Graph.Edges))
	}
	if _, ok := s.PendingClarification(); ok {
		t.Fatal("pending should be cleared")
	}
}
