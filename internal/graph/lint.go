package graph

import (
	"fmt"
	"sort"
)

// Severity classifies the importance of a lint warning.
type Severity string

const (
	// SeverityWarning signals a likely design issue that should be reviewed.
	SeverityWarning Severity = "warning"
	// SeverityInfo signals a minor observation that may be intentional.
	SeverityInfo Severity = "info"
)

// Warning is a single lint finding about the graph structure.
type Warning struct {
	Severity Severity `json:"severity"`
	Rule     string   `json:"rule"`
	NodeID   string   `json:"nodeId,omitempty"`
	EdgeID   string   `json:"edgeId,omitempty"`
	// Entity and About place data-model gaps: About is an entity id, "entity.field", "entity:state", or a node id.
	Entity  string `json:"entity,omitempty"`
	About   string `json:"about,omitempty"`
	Message string `json:"message"`
}

// Lint inspects the graph for structural issues and returns warnings.
// The analysis is read-only and does not modify the graph.
func (g Graph) Lint() []Warning {
	var ws []Warning
	ws = append(ws, lintOrphanNodes(g)...)
	ws = append(ws, lintUnreachableFromClients(g)...)
	ws = append(ws, lintCycles(g)...)
	ws = append(ws, lintInvertedDependencies(g)...)
	ws = append(ws, lintData(g)...)
	return ws
}

// lintOrphanNodes flags nodes with no incoming or outgoing edges.
func lintOrphanNodes(g Graph) []Warning {
	if len(g.Nodes) <= 1 {
		return nil
	}
	connected := make(map[string]bool, len(g.Nodes))
	for _, e := range g.Edges {
		connected[e.From] = true
		connected[e.To] = true
	}
	// Also count parent-child relationships as connections.
	for _, n := range g.Nodes {
		if n.ParentID != "" {
			connected[n.ID] = true
			connected[n.ParentID] = true
		}
	}

	var ws []Warning
	ids := sortedNodeIDs(g)
	for _, id := range ids {
		if !connected[id] {
			n := g.Nodes[id]
			ws = append(ws, Warning{
				Severity: SeverityWarning,
				Rule:     "orphan_node",
				NodeID:   id,
				Message:  fmt.Sprintf("%s %q has no connections", n.Type, n.Name),
			})
		}
	}
	return ws
}

// lintUnreachableFromClients flags nodes that cannot be reached from any
// client node via outgoing edges (BFS from all clients).
func lintUnreachableFromClients(g Graph) []Warning {
	// Find client entry points.
	var clients []string
	for _, n := range g.Nodes {
		if n.Type == NodeClient {
			clients = append(clients, n.ID)
		}
	}
	if len(clients) == 0 {
		return nil // no client nodes means nothing to check
	}

	adj := g.Adjacency()
	reachable := make(map[string]bool, len(g.Nodes))
	queue := append([]string{}, clients...)
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if reachable[cur] {
			continue
		}
		reachable[cur] = true
		for _, e := range adj[cur] {
			if !reachable[e.To] {
				queue = append(queue, e.To)
			}
		}
	}

	var ws []Warning
	ids := sortedNodeIDs(g)
	for _, id := range ids {
		if !reachable[id] {
			n := g.Nodes[id]
			ws = append(ws, Warning{
				Severity: SeverityInfo,
				Rule:     "unreachable_from_client",
				NodeID:   id,
				Message:  fmt.Sprintf("%s %q is not reachable from any client node", n.Type, n.Name),
			})
		}
	}
	return ws
}

// lintCycles flags any cycles detected in the graph.
func lintCycles(g Graph) []Warning {
	cycles := g.DetectCycles()
	if len(cycles) == 0 {
		return nil
	}
	ws := make([]Warning, 0, len(cycles))
	for _, cycle := range cycles {
		names := make([]string, len(cycle))
		for i, id := range cycle {
			if n, ok := g.Nodes[id]; ok {
				names[i] = n.Name
			} else {
				names[i] = id
			}
		}
		ws = append(ws, Warning{
			Severity: SeverityWarning,
			Rule:     "cycle",
			Message:  fmt.Sprintf("circular dependency: %s", joinArrow(names)),
		})
	}
	return ws
}

// lintInvertedDependencies flags edges where an external or database node
// calls into an internal service (inverted dependency direction).
func lintInvertedDependencies(g Graph) []Warning {
	var ws []Warning
	eids := make([]string, 0, len(g.Edges))
	for id := range g.Edges {
		eids = append(eids, id)
	}
	sort.Strings(eids)

	for _, id := range eids {
		e := g.Edges[id]
		from, fromOK := g.Nodes[e.From]
		to, toOK := g.Nodes[e.To]
		if !fromOK || !toOK {
			continue
		}
		if e.Type == EdgeCalls && isBackendType(from.Type) && isFrontendType(to.Type) {
			ws = append(ws, Warning{
				Severity: SeverityWarning,
				Rule:     "inverted_dependency",
				EdgeID:   id,
				Message:  fmt.Sprintf("%s %q calls %s %q (inverted dependency)", from.Type, from.Name, to.Type, to.Name),
			})
		}
	}
	return ws
}

func isBackendType(t NodeType) bool {
	return t == NodeDatabase || t == NodeExternal
}

func isFrontendType(t NodeType) bool {
	return t == NodeService || t == NodeClient || t == NodeComponent
}

func sortedNodeIDs(g Graph) []string {
	ids := make([]string, 0, len(g.Nodes))
	for id := range g.Nodes {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

func joinArrow(parts []string) string {
	if len(parts) == 0 {
		return ""
	}
	out := parts[0]
	for _, p := range parts[1:] {
		out += " → " + p
	}
	return out
}
