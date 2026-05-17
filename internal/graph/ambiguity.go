package graph

import "fmt"

// AmbiguousRefError is returned when a node reference matches multiple nodes.
type AmbiguousRefError struct {
	Ref        string
	Candidates []Node
}

func (e *AmbiguousRefError) Error() string {
	return fmt.Sprintf("node reference %q is ambiguous", e.Ref)
}

// NodeCandidate is a wire-safe disambiguation option.
type NodeCandidate struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

// ToCandidates maps domain nodes to clarification payload entries.
func ToCandidates(nodes []Node) []NodeCandidate {
	out := make([]NodeCandidate, 0, len(nodes))
	for _, n := range nodes {
		out = append(out, NodeCandidate{
			ID:   n.ID,
			Name: n.Name,
			Kind: string(n.Type),
		})
	}
	return out
}

// SubstituteRefInCommands returns a deep copy of commands with ref replaced by nodeID
// in From, To, Parent, and Name fields (exact string match on ref).
func SubstituteRefInCommands(commands []Command, ref, nodeID string) []Command {
	out := cloneCommands(commands)
	for i := range out {
		substituteRefInCommand(&out[i], ref, nodeID)
	}
	return out
}

func substituteRefInCommand(cmd *Command, ref, nodeID string) {
	if cmd.From == ref {
		cmd.From = nodeID
	}
	if cmd.To == ref {
		cmd.To = nodeID
	}
	if cmd.Parent == ref {
		cmd.Parent = nodeID
	}
	if cmd.Name == ref {
		cmd.Name = nodeID
	}
	if cmd.NodeID == ref {
		cmd.NodeID = nodeID
	}
	for i := range cmd.Children {
		substituteRefInCommand(&cmd.Children[i], ref, nodeID)
	}
}
