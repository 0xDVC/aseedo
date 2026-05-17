package agent

import (
	"testing"

	"aseedo/internal/graph"
)

func TestParseCommands_normalizesTypeCallsToAddEdge(t *testing.T) {
	cmds, err := ParseCommands(`[
  {"type":"calls","from":"api","to":"db"}
]`)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 {
		t.Fatalf("len=%d", len(cmds))
	}
	c := cmds[0]
	if c.Type != graph.CommandAddEdge {
		t.Fatalf("type=%q want add_edge", c.Type)
	}
	if c.EdgeType != graph.EdgeCalls {
		t.Fatalf("edgeType=%q want calls", c.EdgeType)
	}
	if c.From != "api" || c.To != "db" {
		t.Fatalf("from/to=%q/%q", c.From, c.To)
	}
	if c.EdgeID == "" {
		t.Fatal("expected synthetic edgeId")
	}
}

func TestParseCommands_commandsWrapperObject(t *testing.T) {
	cmds, err := ParseCommands(`{"commands":[{"type":"add_node","nodeId":"a","name":"API","nodeType":"service"}]}`)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 || cmds[0].NodeID != "a" {
		t.Fatalf("%+v", cmds)
	}
}

func TestParseCommands_synthesizesMissingEdgeIdOnAddEdge(t *testing.T) {
	cmds, err := ParseCommands(`[
  {"type":"add_edge","from":"a","to":"b","edgeType":"depends_on"}
]`)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 {
		t.Fatal(len(cmds))
	}
	if cmds[0].EdgeID == "" {
		t.Fatal("edgeId")
	}
	if cmds[0].Type != graph.CommandAddEdge {
		t.Fatal(cmds[0].Type)
	}
}

func TestParseCommands_clientNodeType(t *testing.T) {
	cmds, err := ParseCommands(`[{"type":"add_node","nodeId":"c1","name":"Browser","nodeType":"client"}]`)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 || cmds[0].NodeType != graph.NodeClient {
		t.Fatalf("got %+v", cmds[0])
	}
}

func TestParseCommands_mapsInvalidNodeTypeSynonyms(t *testing.T) {
	cmds, err := ParseCommands(`[{"type":"add_node","nodeId":"x","name":"X","nodeType":"frontend"}]`)
	if err != nil {
		t.Fatal(err)
	}
	if cmds[0].NodeType != graph.NodeClient {
		t.Fatalf("got %q want client", cmds[0].NodeType)
	}
}

func TestParseCommands_clearCanvasAlias(t *testing.T) {
	cmds, err := ParseCommands(`[{"type":"clear_canvas"}]`)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 || cmds[0].Type != graph.CommandClearGraph {
		t.Fatalf("got %+v", cmds[0])
	}
}
