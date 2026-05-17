package graph

// Adjacency returns outgoing edges grouped by source node ID.
// The outer key is the source node ID; the inner slice holds every edge
// that originates from that node.
func (g Graph) Adjacency() map[string][]Edge {
	out := make(map[string][]Edge, len(g.Nodes))
	for id := range g.Nodes {
		out[id] = nil // ensure entry even for nodes with no outgoing edges
	}
	for _, e := range g.Edges {
		out[e.From] = append(out[e.From], e)
	}
	return out
}

// Predecessors returns incoming edges grouped by target node ID.
// The outer key is the target node ID; the inner slice holds every edge
// that points into that node.
func (g Graph) Predecessors() map[string][]Edge {
	in := make(map[string][]Edge, len(g.Nodes))
	for id := range g.Nodes {
		in[id] = nil
	}
	for _, e := range g.Edges {
		in[e.To] = append(in[e.To], e)
	}
	return in
}

// Neighbors returns the set of node IDs directly reachable from nodeID
// via outgoing edges.
func (g Graph) Neighbors(nodeID string) []string {
	var out []string
	seen := make(map[string]bool)
	for _, e := range g.Edges {
		if e.From == nodeID && !seen[e.To] {
			out = append(out, e.To)
			seen[e.To] = true
		}
	}
	return out
}
