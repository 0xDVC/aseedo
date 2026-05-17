package agent

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"strings"

	"aseedo/internal/graph"
)

// ParseCommands extracts graph.Command values from model text (array or {"commands":[...]}).
func ParseCommands(content string) ([]graph.Command, error) {
	raw := strings.TrimSpace(content)
	raw = stripMarkdownCodeFence(raw)
	payload, err := extractCommandsJSON(raw)
	if err != nil {
		return nil, err
	}
	var cmds []graph.Command
	if err := json.Unmarshal([]byte(payload), &cmds); err != nil {
		return nil, fmt.Errorf("parse commands: %w", err)
	}
	normalizeCommands(cmds)
	return cmds, nil
}

func extractCommandsJSON(raw string) (string, error) {
	trim := strings.TrimSpace(raw)
	if strings.HasPrefix(trim, "{") {
		var wrap struct {
			Commands []graph.Command `json:"commands"`
		}
		if err := json.Unmarshal([]byte(trim), &wrap); err == nil {
			out, err := json.Marshal(wrap.Commands)
			if err != nil {
				return "", err
			}
			return string(out), nil
		}
	}
	candidate := trim
	if !strings.HasPrefix(strings.TrimSpace(candidate), "[") || !json.Valid([]byte(candidate)) {
		var err error
		candidate, err = extractBalancedJSONArray(raw)
		if err != nil {
			return "", err
		}
	}
	if !json.Valid([]byte(candidate)) {
		return "", fmt.Errorf("extracted span is not valid JSON")
	}
	return candidate, nil
}

// normalizeCommands fixes common LLM shape mistakes before the graph processor runs:
//   - "type" set to an edge kind (e.g. "calls") instead of "add_edge"
//   - add_edge missing edgeId (synthesized deterministically from from/to/edgeType)
func normalizeCommands(cmds []graph.Command) {
	for i := range cmds {
		normalizeCommand(&cmds[i])
	}
}

func normalizeCommand(c *graph.Command) {
	if c.Type == "clear_canvas" {
		c.Type = graph.CommandClearGraph
	}
	normalizeAddNodeTypeFields(c)
	// Top-level command type accidentally set to an edge relationship.
	if graph.ValidEdgeType(graph.EdgeType(c.Type)) &&
		strings.TrimSpace(c.From) != "" &&
		strings.TrimSpace(c.To) != "" {
		if c.EdgeType == "" {
			c.EdgeType = graph.EdgeType(c.Type)
		}
		c.Type = graph.CommandAddEdge
	}
	if c.Type != graph.CommandAddEdge {
		return
	}
	if strings.TrimSpace(c.EdgeID) != "" {
		return
	}
	if strings.TrimSpace(c.From) == "" || strings.TrimSpace(c.To) == "" || !graph.ValidEdgeType(c.EdgeType) {
		return
	}
	c.EdgeID = syntheticEdgeID(c.From, c.To, c.EdgeType)
}

// normalizeAddNodeTypeFields maps common LLM synonyms to the Phase 0 ontology before ApplyBatch.
func normalizeAddNodeTypeFields(c *graph.Command) {
	if c.Type == graph.CommandAddNode {
		c.NodeType = canonicalNodeType(c.NodeType)
	}
	if c.Type == graph.CommandSetNodeType {
		c.NodeType = canonicalNodeType(c.NodeType)
	}
	for i := range c.Children {
		ch := &c.Children[i]
		if ch.Type == "" && strings.TrimSpace(ch.NodeID) != "" && strings.TrimSpace(ch.Name) != "" {
			ch.Type = graph.CommandAddNode
		}
		if ch.Type == graph.CommandAddNode {
			ch.NodeType = canonicalNodeType(ch.NodeType)
		}
		normalizeAddNodeTypeFields(ch)
	}
}

func canonicalNodeType(nt graph.NodeType) graph.NodeType {
	return graph.CanonicalNodeType(nt)
}

func syntheticEdgeID(from, to string, et graph.EdgeType) string {
	h := fnv.New32a()
	_, _ = fmt.Fprintf(h, "%s\x00%s\x00%s", strings.TrimSpace(from), strings.TrimSpace(to), et)
	return fmt.Sprintf("edge-%08x", h.Sum32())
}

// extractBalancedJSONArray finds the first top-level JSON array by bracket depth,
// respecting double-quoted strings (so stray ] inside prose is less likely to win).
func extractBalancedJSONArray(s string) (string, error) {
	start := strings.Index(s, "[")
	if start < 0 {
		return "", fmt.Errorf("no '[' in model output")
	}
	depth := 0
	inStr := false
	esc := false
	for i := start; i < len(s); i++ {
		b := s[i]
		if esc {
			esc = false
			continue
		}
		if inStr {
			if b == '\\' {
				esc = true
			} else if b == '"' {
				inStr = false
			}
			continue
		}
		switch b {
		case '"':
			inStr = true
		case '[':
			depth++
		case ']':
			depth--
			if depth == 0 {
				return s[start : i+1], nil
			}
		}
	}
	return "", fmt.Errorf("unbalanced JSON array")
}

func stripMarkdownCodeFence(s string) string {
	s = strings.TrimSpace(s)
	if !strings.HasPrefix(s, "```") {
		return s
	}
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSpace(s)
	if nl := strings.IndexByte(s, '\n'); nl >= 0 {
		head := strings.TrimSpace(s[:nl])
		if head == "json" || head == "JSON" || !strings.ContainsAny(head, "[]{") {
			s = s[nl+1:]
		}
	}
	s = strings.TrimSpace(s)
	if i := strings.LastIndex(s, "```"); i >= 0 {
		s = strings.TrimSpace(s[:i])
	}
	return strings.TrimSpace(s)
}
