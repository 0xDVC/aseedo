package graph

import (
	"fmt"
	"io"
	"sort"
	"strings"
)

// CreatesCycle reports whether adding a directed edge from→to would
// introduce a cycle in the graph. It does not modify the graph.
// Uses iterative DFS on outgoing edges from 'to' looking for 'from'.
func (g Graph) CreatesCycle(from, to string) bool {
	if from == to {
		return true
	}
	adj := g.Adjacency()
	visited := make(map[string]bool, len(g.Nodes))
	stack := []string{to}
	for len(stack) > 0 {
		cur := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if cur == from {
			return true
		}
		if visited[cur] {
			continue
		}
		visited[cur] = true
		for _, e := range adj[cur] {
			if !visited[e.To] {
				stack = append(stack, e.To)
			}
		}
	}
	return false
}

// DetectCycles returns all elementary cycles found via DFS-based
// back-edge detection. Each cycle is a slice of node IDs forming
// the loop (first element repeated at end for clarity).
// Returns nil if the graph is acyclic.
func (g Graph) DetectCycles() [][]string {
	adj := g.Adjacency()
	const (
		white = 0 // unvisited
		gray  = 1 // in current DFS path
		black = 2 // fully explored
	)
	color := make(map[string]int, len(g.Nodes))
	parent := make(map[string]string, len(g.Nodes))
	var cycles [][]string

	// Collect cycle path from back edge target→source.
	collectCycle := func(from, to string) []string {
		path := []string{to}
		cur := from
		for cur != to {
			path = append(path, cur)
			cur = parent[cur]
		}
		path = append(path, to)
		// Reverse so cycle reads in traversal order.
		for i, j := 0, len(path)-1; i < j; i, j = i+1, j-1 {
			path[i], path[j] = path[j], path[i]
		}
		return path
	}

	var dfs func(u string)
	dfs = func(u string) {
		color[u] = gray
		for _, e := range adj[u] {
			v := e.To
			switch color[v] {
			case white:
				parent[v] = u
				dfs(v)
			case gray:
				cycles = append(cycles, collectCycle(u, v))
			}
		}
		color[u] = black
	}

	// Deterministic iteration order for stable output.
	ids := make([]string, 0, len(g.Nodes))
	for id := range g.Nodes {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		if color[id] == white {
			dfs(id)
		}
	}
	return cycles
}

// TopologicalOrder returns node IDs in dependency order (sources first).
// Returns an error if the graph contains a cycle.
// Uses Kahn's algorithm (BFS with in-degree tracking).
func (g Graph) TopologicalOrder() ([]string, error) {
	adj := g.Adjacency()
	inDegree := make(map[string]int, len(g.Nodes))
	for id := range g.Nodes {
		inDegree[id] = 0
	}
	for _, e := range g.Edges {
		inDegree[e.To]++
	}

	// Seed queue with zero in-degree nodes, sorted for determinism.
	queue := make([]string, 0)
	ids := make([]string, 0, len(g.Nodes))
	for id := range g.Nodes {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		if inDegree[id] == 0 {
			queue = append(queue, id)
		}
	}

	order := make([]string, 0, len(g.Nodes))
	for len(queue) > 0 {
		u := queue[0]
		queue = queue[1:]
		order = append(order, u)

		// Collect neighbors sorted for determinism.
		neighbors := make([]string, 0)
		for _, e := range adj[u] {
			neighbors = append(neighbors, e.To)
		}
		sort.Strings(neighbors)

		for _, v := range neighbors {
			inDegree[v]--
			if inDegree[v] == 0 {
				queue = append(queue, v)
			}
		}
	}

	if len(order) != len(g.Nodes) {
		return nil, fmt.Errorf("graph contains a cycle; topological order covers %d of %d nodes", len(order), len(g.Nodes))
	}
	return order, nil
}

// DOT writes a Graphviz DOT representation of the graph to w.
// Produces a directed graph (digraph) with node labels showing
// name and type, and edge labels showing edge type.
func (g Graph) DOT(w io.Writer) error {
	var b strings.Builder
	b.WriteString("digraph aseedo {\n")
	b.WriteString("  rankdir=LR;\n")
	b.WriteString("  node [shape=box, style=filled, fillcolor=\"#f0f0f0\"];\n\n")

	// Nodes sorted for stable output.
	ids := make([]string, 0, len(g.Nodes))
	for id := range g.Nodes {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		n := g.Nodes[id]
		label := dotEscape(n.Name) + "\\n(" + string(n.Type) + ")"
		b.WriteString(fmt.Sprintf("  %s [label=%q];\n", dotID(id), label))
	}

	b.WriteString("\n")

	// Edges sorted for stable output.
	eids := make([]string, 0, len(g.Edges))
	for id := range g.Edges {
		eids = append(eids, id)
	}
	sort.Strings(eids)
	for _, id := range eids {
		e := g.Edges[id]
		label := string(e.Type)
		if e.Label != "" {
			label = dotEscape(e.Label)
		}
		b.WriteString(fmt.Sprintf("  %s -> %s [label=%q];\n", dotID(e.From), dotID(e.To), label))
	}

	b.WriteString("}\n")
	_, err := io.WriteString(w, b.String())
	return err
}

func dotID(s string) string {
	return fmt.Sprintf("%q", s)
}

func dotEscape(s string) string {
	s = strings.ReplaceAll(s, "\\", "\\\\")
	s = strings.ReplaceAll(s, "\"", "\\\"")
	return s
}
