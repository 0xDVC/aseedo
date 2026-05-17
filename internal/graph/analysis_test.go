package graph

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

// --- Adjacency ---

func TestAdjacency(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Nodes["c"] = Node{ID: "c", Name: "C"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}
	g.Edges["e2"] = Edge{ID: "e2", From: "a", To: "c", Type: EdgeCalls}

	adj := g.Adjacency()
	if len(adj["a"]) != 2 {
		t.Fatalf("expected 2 outgoing edges from a, got %d", len(adj["a"]))
	}
	if len(adj["b"]) != 0 {
		t.Fatalf("expected 0 outgoing edges from b, got %d", len(adj["b"]))
	}
}

func TestPredecessors(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}

	pred := g.Predecessors()
	if len(pred["b"]) != 1 {
		t.Fatalf("expected 1 incoming edge to b, got %d", len(pred["b"]))
	}
	if pred["b"][0].From != "a" {
		t.Fatalf("expected predecessor of b to be a, got %s", pred["b"][0].From)
	}
}

func TestNeighbors(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Nodes["c"] = Node{ID: "c", Name: "C"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}
	g.Edges["e2"] = Edge{ID: "e2", From: "a", To: "c", Type: EdgeCalls}

	n := g.Neighbors("a")
	if len(n) != 2 {
		t.Fatalf("expected 2 neighbors, got %d", len(n))
	}
}

// --- Cycle Detection ---

func TestCreatesCycleSelfLoop(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	if !g.CreatesCycle("a", "a") {
		t.Fatal("expected self-loop to create a cycle")
	}
}

func TestCreatesCycleSimple(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}

	// Adding b→a would create A→B→A cycle.
	if !g.CreatesCycle("b", "a") {
		t.Fatal("expected cycle from b→a")
	}
	// Adding a→b already exists direction-wise but not a cycle in terms of new edge.
	if g.CreatesCycle("a", "b") {
		t.Fatal("a→b should not create a new cycle")
	}
}

func TestCreatesCycleNoCycle(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Nodes["c"] = Node{ID: "c", Name: "C"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}

	if g.CreatesCycle("b", "c") {
		t.Fatal("b→c should not create a cycle")
	}
}

func TestDetectCycles(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Nodes["c"] = Node{ID: "c", Name: "C"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}
	g.Edges["e2"] = Edge{ID: "e2", From: "b", To: "c", Type: EdgeCalls}
	g.Edges["e3"] = Edge{ID: "e3", From: "c", To: "a", Type: EdgeCalls}

	cycles := g.DetectCycles()
	if len(cycles) == 0 {
		t.Fatal("expected at least 1 cycle")
	}
}

func TestDetectCyclesNone(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}

	cycles := g.DetectCycles()
	if len(cycles) != 0 {
		t.Fatalf("expected 0 cycles, got %d", len(cycles))
	}
}

// --- Topological Order ---

func TestTopologicalOrder(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Nodes["c"] = Node{ID: "c", Name: "C"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}
	g.Edges["e2"] = Edge{ID: "e2", From: "b", To: "c", Type: EdgeCalls}

	order, err := g.TopologicalOrder()
	if err != nil {
		t.Fatal(err)
	}
	if len(order) != 3 {
		t.Fatalf("expected 3 nodes, got %d", len(order))
	}
	// A must come before B, B before C.
	indexOf := func(id string) int {
		for i, v := range order {
			if v == id {
				return i
			}
		}
		return -1
	}
	if indexOf("a") >= indexOf("b") || indexOf("b") >= indexOf("c") {
		t.Fatalf("incorrect topological order: %v", order)
	}
}

func TestTopologicalOrderCycleError(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A"}
	g.Nodes["b"] = Node{ID: "b", Name: "B"}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}
	g.Edges["e2"] = Edge{ID: "e2", From: "b", To: "a", Type: EdgeCalls}

	_, err := g.TopologicalOrder()
	if err == nil {
		t.Fatal("expected error for cyclic graph")
	}
}

// --- DOT Export ---

func TestDOT(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "API Gateway", Type: NodeService}
	g.Nodes["b"] = Node{ID: "b", Name: "Postgres", Type: NodeDatabase}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeStoresIn}

	var buf bytes.Buffer
	if err := g.DOT(&buf); err != nil {
		t.Fatal(err)
	}
	out := buf.String()
	if !strings.Contains(out, "digraph aseedo") {
		t.Fatal("missing digraph header")
	}
	if !strings.Contains(out, "API Gateway") {
		t.Fatal("missing node label")
	}
	if !strings.Contains(out, "->") {
		t.Fatal("missing edge")
	}
}

// --- Lint ---

func TestLintOrphanNode(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A", Type: NodeService}
	g.Nodes["b"] = Node{ID: "b", Name: "B", Type: NodeService}
	// Only a has an edge; b is orphaned.
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "a", Type: EdgeCalls} // self-ref for connectedness
	// Actually b has no edges at all.

	// With just 2 nodes and 1 self-edge (which won't happen in practice
	// but tests the orphan detection), let's just test the simple case.
	g2 := New()
	g2.Nodes["a"] = Node{ID: "a", Name: "A", Type: NodeService}
	g2.Nodes["b"] = Node{ID: "b", Name: "B", Type: NodeService}
	g2.Edges["e1"] = Edge{ID: "e1", From: "a", To: "a", Type: EdgeCalls}

	ws := g2.Lint()
	found := false
	for _, w := range ws {
		if w.Rule == "orphan_node" && w.NodeID == "b" {
			found = true
		}
	}
	if !found {
		t.Fatal("expected orphan_node warning for b")
	}
}

func TestLintCycle(t *testing.T) {
	g := New()
	g.Nodes["a"] = Node{ID: "a", Name: "A", Type: NodeService}
	g.Nodes["b"] = Node{ID: "b", Name: "B", Type: NodeService}
	g.Edges["e1"] = Edge{ID: "e1", From: "a", To: "b", Type: EdgeCalls}
	g.Edges["e2"] = Edge{ID: "e2", From: "b", To: "a", Type: EdgeCalls}

	ws := g.Lint()
	found := false
	for _, w := range ws {
		if w.Rule == "cycle" {
			found = true
		}
	}
	if !found {
		t.Fatal("expected cycle warning")
	}
}

func TestLintInvertedDependency(t *testing.T) {
	g := New()
	g.Nodes["db"] = Node{ID: "db", Name: "Postgres", Type: NodeDatabase}
	g.Nodes["svc"] = Node{ID: "svc", Name: "API", Type: NodeService}
	// DB calls Service — inverted dependency.
	g.Edges["e1"] = Edge{ID: "e1", From: "db", To: "svc", Type: EdgeCalls}

	ws := g.Lint()
	found := false
	for _, w := range ws {
		if w.Rule == "inverted_dependency" {
			found = true
		}
	}
	if !found {
		t.Fatal("expected inverted_dependency warning")
	}
}

func TestLintUnreachableFromClient(t *testing.T) {
	g := New()
	g.Nodes["browser"] = Node{ID: "browser", Name: "Browser", Type: NodeClient}
	g.Nodes["api"] = Node{ID: "api", Name: "API", Type: NodeService}
	g.Nodes["orphan"] = Node{ID: "orphan", Name: "Orphan Worker", Type: NodeService}
	g.Edges["e1"] = Edge{ID: "e1", From: "browser", To: "api", Type: EdgeCalls}
	// orphan has no path from browser.

	ws := g.Lint()
	found := false
	for _, w := range ws {
		if w.Rule == "unreachable_from_client" && w.NodeID == "orphan" {
			found = true
		}
	}
	if !found {
		t.Fatal("expected unreachable_from_client warning for orphan")
	}
}

// --- Attributes ---

func TestSetNodeAttribute(t *testing.T) {
	now := time.Now()
	p := NewProcessor(New())
	p.now = func() time.Time { return now }

	_, err := p.ApplyBatch([]Command{
		{Type: CommandAddNode, NodeID: "a", Name: "API", NodeType: NodeService},
		{Type: CommandSetNodeAttribute, NodeID: "a", Key: "team", Value: "payments"},
	})
	if err != nil {
		t.Fatal(err)
	}
	g := p.Graph()
	if g.Nodes["a"].Attributes["team"] != "payments" {
		t.Fatalf("expected team=payments, got %v", g.Nodes["a"].Attributes)
	}
}

func TestSetEdgeAttribute(t *testing.T) {
	now := time.Now()
	p := NewProcessor(New())
	p.now = func() time.Time { return now }

	_, err := p.ApplyBatch([]Command{
		{Type: CommandAddNode, NodeID: "a", Name: "API", NodeType: NodeService},
		{Type: CommandAddNode, NodeID: "b", Name: "DB", NodeType: NodeDatabase},
		{Type: CommandAddEdge, EdgeID: "e1", From: "a", To: "b", EdgeType: EdgeStoresIn},
		{Type: CommandSetEdgeAttribute, EdgeID: "e1", Key: "latency", Value: "50ms"},
	})
	if err != nil {
		t.Fatal(err)
	}
	g := p.Graph()
	if g.Edges["e1"].Attributes["latency"] != "50ms" {
		t.Fatalf("expected latency=50ms, got %v", g.Edges["e1"].Attributes)
	}
}

func TestSetNodeAttributeDeleteKey(t *testing.T) {
	now := time.Now()
	p := NewProcessor(New())
	p.now = func() time.Time { return now }

	_, err := p.ApplyBatch([]Command{
		{Type: CommandAddNode, NodeID: "a", Name: "API", NodeType: NodeService},
		{Type: CommandSetNodeAttribute, NodeID: "a", Key: "team", Value: "payments"},
		{Type: CommandSetNodeAttribute, NodeID: "a", Key: "team", Value: ""}, // delete
	})
	if err != nil {
		t.Fatal(err)
	}
	g := p.Graph()
	if _, ok := g.Nodes["a"].Attributes["team"]; ok {
		t.Fatal("expected team attribute to be deleted")
	}
}
