package graph

import (
	"testing"
	"time"
)

// Regression: same CreatedAt for parent and child would sort child first by id alone; parent-first order matters for nested renderers.
func TestToFlowGraphParentBeforeChildSameTimestamp(t *testing.T) {
	tm := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	g := Graph{
		Nodes: map[string]Node{
			"platform": {ID: "platform", Name: "Platform", Type: NodeSystem, CreatedAt: tm},
			"api": {
				ID:        "api",
				Name:      "API",
				Type:      NodeService,
				ParentID:  "platform",
				CreatedAt: tm,
			},
		},
		Edges: map[string]Edge{},
	}
	out := g.ToFlowGraph()
	if out.Nodes[0].ID != "platform" || out.Nodes[1].ID != "api" {
		t.Fatalf("got order %q, %q; want platform, api (lexicographic id sort would put api first)",
			out.Nodes[0].ID, out.Nodes[1].ID)
	}
}
