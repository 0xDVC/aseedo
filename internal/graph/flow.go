package graph

import (
	"log"
	"sort"
)

// FlowGraph is the JSON shape for graph:update: domain nodes/edges
// for clients (Excalidraw adapter, or any renderer).
type FlowGraph struct {
	Context *Context   `json:"context,omitempty"`
	Nodes   []FlowNode `json:"nodes"`
	Edges   []FlowEdge `json:"edges"`
	// Data and Warnings are recomputed on every update, so gaps follow the conversation.
	Data     *DataModel `json:"data,omitempty"`
	Warnings []Warning  `json:"warnings,omitempty"`
}

// FlowNode is one node in the graph:update WebSocket payload.
type FlowNode struct {
	ID       string   `json:"id"`
	Type     string   `json:"type,omitempty"`
	Position Position `json:"position"`
	// Data is node.data from the client perspective; keys are not a fixed set, so a map is used.
	Data     map[string]interface{} `json:"data"`
	ParentID string                 `json:"parentId,omitempty"`
}

// FlowEdge is one edge in the graph:update WebSocket payload.
type FlowEdge struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Target string `json:"target"`
	Type   string `json:"type,omitempty"`
	Label  string `json:"label,omitempty"`
	// Data is edge.data; same open map approach as FlowNode.Data.
	Data map[string]interface{} `json:"data,omitempty"`
}

// Position is a node location in the canvas coordinate system used by the client.
type Position struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// ToFlowGraph converts g to FlowGraph.
// Node order is by tree depth (root before descendants),
// then CreatedAt, then ID, so parent nodes precede children even when timestamps tie;
// clients that nest shapes (e.g. Excalidraw) rely on that ordering.
// Edge order is stable (sorted by edge ID). Positions are
// placeholders (0,0); the browser owns layout.
func (g Graph) ToFlowGraph() FlowGraph {
	nodes := make([]Node, 0, len(g.Nodes))
	for _, node := range g.Nodes {
		nodes = append(nodes, node)
	}
	depths := nodeDepths(g.Nodes)
	sort.Slice(nodes, func(i, j int) bool {
		di, dj := depths[nodes[i].ID], depths[nodes[j].ID]
		if di != dj {
			return di < dj
		}
		if !nodes[i].CreatedAt.Equal(nodes[j].CreatedAt) {
			return nodes[i].CreatedAt.Before(nodes[j].CreatedAt)
		}
		return nodes[i].ID < nodes[j].ID
	})

	edges := make([]Edge, 0, len(g.Edges))
	for _, edge := range g.Edges {
		edges = append(edges, edge)
	}
	sort.Slice(edges, func(i, j int) bool { return edges[i].ID < edges[j].ID })

	out := FlowGraph{
		Context:  g.Context,
		Nodes:    make([]FlowNode, 0, len(nodes)),
		Edges:    make([]FlowEdge, 0, len(edges)),
		Data:     g.Data.clone(),
		Warnings: g.Lint(),
	}
	for _, node := range nodes {
		out.Nodes = append(out.Nodes, FlowNode{
			ID:       node.ID,
			Type:     "arch",
			Position: Position{X: 0, Y: 0},
			Data: map[string]interface{}{
				"label":    node.Name,
				"nodeType": string(node.Type),
			},
			ParentID: node.ParentID,
		})
	}
	for _, edge := range edges {
		out.Edges = append(out.Edges, FlowEdge{
			ID:     edge.ID,
			Source: edge.From,
			Target: edge.To,
			Type:   "arch",
			Label:  edge.Label,
			Data: map[string]interface{}{
				"edgeType": string(edge.Type),
			},
		})
	}
	return out
}

// nodeDepths maps each node id to its distance
// from the root of its tree (0 for roots).
func nodeDepths(nodes map[string]Node) map[string]int {
	out := make(map[string]int, len(nodes))
	for id := range nodes {
		out[id] = walkDepth(nodes, id)
	}
	return out
}

// walkDepth walks parent pointers upward.
// cycles or a missing parent in the map yield 0 to avoid a hang.
func walkDepth(nodes map[string]Node, id string) int {
	depth := 0
	cur := id
	seen := make(map[string]bool)
	for depth <= len(nodes) {
		if seen[cur] {
			log.Printf("aseedo/graph: parent chain cycle at node %q (depth walk)", cur)
			return 0
		}
		seen[cur] = true
		n, ok := nodes[cur]
		if !ok {
			return depth
		}
		if n.ParentID == "" {
			return depth
		}
		if _, ok := nodes[n.ParentID]; !ok {
			return depth
		}
		cur = n.ParentID
		depth++
	}
	log.Printf("aseedo/graph: walkDepth guard hit for node %q", id)
	return 0
}
