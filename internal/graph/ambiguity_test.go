package graph

import (
	"errors"
	"testing"
)

func TestAmbiguousExactName(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch([]Command{
		{Type: CommandAddNode, NodeID: "a", Name: "API", NodeType: NodeService},
		{Type: CommandAddNode, NodeID: "b", Name: "API", NodeType: NodeService},
	}); err != nil {
		t.Fatal(err)
	}
	_, err := p.ApplyBatch([]Command{
		{Type: CommandAddEdge, EdgeID: "e1", From: "a", To: "API", EdgeType: EdgeCalls},
	})
	if err == nil {
		t.Fatal("expected ambiguous error")
	}
	var amb *AmbiguousRefError
	if !errors.As(err, &amb) {
		t.Fatalf("expected AmbiguousRefError, got %T: %v", err, err)
	}
	if amb.Ref != "API" || len(amb.Candidates) != 2 {
		t.Fatalf("got ref=%q candidates=%d", amb.Ref, len(amb.Candidates))
	}
	if len(p.Graph().Edges) != 0 {
		t.Fatal("ambiguous batch must not commit")
	}
}

func TestSubstituteRefInCommands(t *testing.T) {
	cmds := []Command{
		{Type: CommandAddEdge, EdgeID: "e1", From: "a", To: "API", EdgeType: EdgeCalls},
	}
	out := SubstituteRefInCommands(cmds, "API", "b")
	if out[0].To != "b" {
		t.Fatalf("got To=%q", out[0].To)
	}
}
