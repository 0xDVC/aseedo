package graph

import (
	"testing"
	"time"
)

func TestProcessorApplyBatch(t *testing.T) {
	p := NewProcessor(New())
	_, err := p.ApplyBatch([]Command{
		{ID: "n1", Type: CommandAddNode, NodeID: "api", Name: "API", NodeType: NodeService},
		{ID: "n2", Type: CommandAddNode, NodeID: "db", Name: "Database", NodeType: NodeDatabase},
		{ID: "e1", Type: CommandAddEdge, EdgeID: "api-db", From: "API", To: "db", EdgeType: EdgeStoresIn},
	})
	if err != nil {
		t.Fatal(err)
	}
	g := p.Graph()
	if len(g.Nodes) != 2 || len(g.Edges) != 1 {
		t.Fatalf("got %d nodes and %d edges", len(g.Nodes), len(g.Edges))
	}
}

func TestProcessorAtomicBatch(t *testing.T) {
	p := NewProcessor(New())
	_, err := p.ApplyBatch([]Command{
		{Type: CommandAddNode, NodeID: "api", Name: "API", NodeType: NodeService},
		{Type: CommandAddEdge, EdgeID: "bad", From: "api", To: "missing", EdgeType: EdgeCalls},
	})
	if err == nil {
		t.Fatal("expected error")
	}
	if len(p.Graph().Nodes) != 0 {
		t.Fatal("failed batch changed graph")
	}
}

func TestAddEdgeRejectsSelfLoop(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch([]Command{
		{Type: CommandAddNode, NodeID: "solo", Name: "Solo", NodeType: NodeService},
	}); err != nil {
		t.Fatal(err)
	}
	_, err := p.ApplyBatch([]Command{
		{Type: CommandAddEdge, EdgeID: "loop", From: "solo", To: "solo", EdgeType: EdgeCalls},
	})
	if err == nil {
		t.Fatal("expected error for self-loop")
	}
	if len(p.Graph().Edges) != 0 {
		t.Fatalf("expected no edges, got %d", len(p.Graph().Edges))
	}
}

func TestProcessorIdempotency(t *testing.T) {
	p := NewProcessor(New())
	cmd := Command{ID: "cmd-1", Type: CommandAddNode, NodeID: "api", Name: "API", NodeType: NodeService}
	if _, err := p.ApplyBatch([]Command{cmd}); err != nil {
		t.Fatal(err)
	}
	if _, err := p.ApplyBatch([]Command{cmd}); err != nil {
		t.Fatal(err)
	}
	if got := len(p.Graph().Nodes); got != 1 {
		t.Fatalf("got %d nodes", got)
	}
}

func TestNameResolutionRecency(t *testing.T) {
	base := time.Date(2026, 5, 13, 0, 0, 0, 0, time.UTC)
	g := New()
	g.Nodes["old"] = Node{ID: "old", Name: "Api", Type: NodeService, CreatedAt: base}
	g.Nodes["new"] = Node{ID: "new", Name: "aPI", Type: NodeService, CreatedAt: base.Add(time.Second)}
	p := NewProcessor(g)

	if _, err := p.ApplyBatch([]Command{{Type: CommandRenameNode, Name: "api", NewName: "Newest API"}}); err != nil {
		t.Fatal(err)
	}
	if p.Graph().Nodes["new"].Name != "Newest API" {
		t.Fatal("expected most recently created case-insensitive match")
	}
}

func TestNameResolutionExactBeatsRecency(t *testing.T) {
	base := time.Date(2026, 5, 13, 0, 0, 0, 0, time.UTC)
	g := New()
	g.Nodes["old"] = Node{ID: "old", Name: "API", Type: NodeService, CreatedAt: base}
	g.Nodes["new"] = Node{ID: "new", Name: "api", Type: NodeService, CreatedAt: base.Add(time.Second)}
	p := NewProcessor(g)

	if _, err := p.ApplyBatch([]Command{{Type: CommandRenameNode, Name: "API", NewName: "Exact API"}}); err != nil {
		t.Fatal(err)
	}
	if p.Graph().Nodes["old"].Name != "Exact API" {
		t.Fatal("expected exact display-name match")
	}
}

func TestFlowGraphParentID(t *testing.T) {
	base := time.Date(2026, 5, 13, 0, 0, 0, 0, time.UTC)
	g := New()
	g.Nodes["worker"] = Node{ID: "worker", Name: "Worker Service", Type: NodeService, CreatedAt: base}
	p := NewProcessor(g)
	res, err := p.ApplyBatch([]Command{{
		Type:   CommandDecomposeNode,
		Parent: "Worker Service",
		Children: []Command{
			{NodeID: "scheduler", Name: "Scheduler", NodeType: NodeComponent},
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	for _, node := range res.Graph.Nodes {
		if node.ID == "scheduler" && node.ParentID == "worker" {
			return
		}
	}
	t.Fatal("scheduler child did not export parentId=worker")
}

func TestClearGraphWipesStateAndResetsIdempotency(t *testing.T) {
	p := NewProcessor(New())
	cmd := Command{ID: "cmd-1", Type: CommandAddNode, NodeID: "api", Name: "API", NodeType: NodeService}
	if _, err := p.ApplyBatch([]Command{cmd}); err != nil {
		t.Fatal(err)
	}
	if _, err := p.ApplyBatch([]Command{{Type: CommandClearGraph}}); err != nil {
		t.Fatal(err)
	}
	if len(p.Graph().Nodes) != 0 || len(p.Graph().Edges) != 0 {
		t.Fatalf("expected empty graph, got %d nodes", len(p.Graph().Nodes))
	}
	if _, err := p.ApplyBatch([]Command{cmd}); err != nil {
		t.Fatalf("re-apply same id after clear: %v", err)
	}
	if len(p.Graph().Nodes) != 1 {
		t.Fatalf("got %d nodes", len(p.Graph().Nodes))
	}
}

func TestSetNodeType(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch([]Command{{Type: CommandAddNode, NodeID: "x", Name: "Box", NodeType: NodeService}}); err != nil {
		t.Fatal(err)
	}
	if _, err := p.ApplyBatch([]Command{{Type: CommandSetNodeType, Name: "Box", NodeType: NodeDatabase}}); err != nil {
		t.Fatal(err)
	}
	if p.Graph().Nodes["x"].Type != NodeDatabase {
		t.Fatalf("got type %q", p.Graph().Nodes["x"].Type)
	}
}

func TestUndoRedoReplay(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch([]Command{{Type: CommandAddNode, NodeID: "api", Name: "API", NodeType: NodeService}}); err != nil {
		t.Fatal(err)
	}
	if _, err := p.ApplyBatch([]Command{{Type: CommandRenameNode, NodeID: "api", NewName: "Gateway"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Undo(); err != nil {
		t.Fatal(err)
	}
	if got := p.Graph().Nodes["api"].Name; got != "API" {
		t.Fatalf("undo name = %q", got)
	}
	if _, err := p.Redo(); err != nil {
		t.Fatal(err)
	}
	if got := p.Graph().Nodes["api"].Name; got != "Gateway" {
		t.Fatalf("redo name = %q", got)
	}
}

func TestUndoKeepsStateWhenReplayFails(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch([]Command{{Type: CommandAddNode, NodeID: "api", Name: "API", NodeType: NodeService}}); err != nil {
		t.Fatal(err)
	}
	p.log = append([][]Command{{{Type: CommandRenameNode, NodeID: "missing", NewName: "broken"}}}, p.log...)

	_, err := p.Undo()
	if err == nil {
		t.Fatal("expected replay error")
	}
	if got := len(p.log); got != 2 {
		t.Fatalf("log length changed after failed undo: %d", got)
	}
	if _, ok := p.Graph().Nodes["api"]; !ok {
		t.Fatal("graph changed after failed undo")
	}
}

func TestSetContext(t *testing.T) {
	p := NewProcessor(New())
	_, err := p.ApplyBatch([]Command{{
		Type:        CommandSetContext,
		Name:        "Uber Eats",
		Domain:      "food delivery platform",
		Description: "Design a food delivery service like Uber Eats",
	}})
	if err != nil {
		t.Fatal(err)
	}
	g := p.Graph()
	if g.Context == nil {
		t.Fatal("context is nil")
	}
	if g.Context.Name != "Uber Eats" {
		t.Fatalf("context name = %q", g.Context.Name)
	}
	if g.Context.Domain != "food delivery platform" {
		t.Fatalf("context domain = %q", g.Context.Domain)
	}
}

func TestSetContextRequiresName(t *testing.T) {
	p := NewProcessor(New())
	_, err := p.ApplyBatch([]Command{{
		Type:   CommandSetContext,
		Domain: "food delivery",
	}})
	if err == nil {
		t.Fatal("expected error for missing name")
	}
}

func TestSetContextInFlowGraph(t *testing.T) {
	g := New()
	g.Context = &Context{Name: "URL Shortener", Domain: "web infrastructure"}
	fg := g.ToFlowGraph()
	if fg.Context == nil {
		t.Fatal("FlowGraph context is nil")
	}
	if fg.Context.Name != "URL Shortener" {
		t.Fatalf("FlowGraph context name = %q", fg.Context.Name)
	}
}

func TestSetContextUndoRedo(t *testing.T) {
	p := NewProcessor(New())
	if _, err := p.ApplyBatch([]Command{{
		Type: CommandSetContext, Name: "App A",
	}}); err != nil {
		t.Fatal(err)
	}
	if _, err := p.ApplyBatch([]Command{{
		Type: CommandSetContext, Name: "App B",
	}}); err != nil {
		t.Fatal(err)
	}
	if p.Graph().Context.Name != "App B" {
		t.Fatalf("expected App B, got %q", p.Graph().Context.Name)
	}
	if _, err := p.Undo(); err != nil {
		t.Fatal(err)
	}
	if p.Graph().Context.Name != "App A" {
		t.Fatalf("after undo expected App A, got %q", p.Graph().Context.Name)
	}
	if _, err := p.Redo(); err != nil {
		t.Fatal(err)
	}
	if p.Graph().Context.Name != "App B" {
		t.Fatalf("after redo expected App B, got %q", p.Graph().Context.Name)
	}
}
