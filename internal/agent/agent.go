package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"

	"aseedo/internal/graph"
)

// maxGraphJSONBytes caps graph JSON in the user prompt to avoid huge context usage.
const maxGraphJSONBytes = 120_000

// Run calls the configured LLM with the current graph and user utterance, returning parsed commands.
// earlierVoiceTurns should be prior committed transcripts in order (excludes the current utterance); may be nil.
// Usage is non-zero when the HTTP completion succeeded, even if parsing commands fails.
func Run(ctx context.Context, cfg Config, current graph.Graph, userUtterance string, earlierVoiceTurns []string) ([]graph.Command, ChatUsage, error) {
	graphJSON, err := marshalGraphForPrompt(current)
	if err != nil {
		return nil, ChatUsage{}, fmt.Errorf("marshal graph: %w", err)
	}
	system := systemPrompt(cfg.ExtraInstructions)
	var contextName, contextDomain, contextDescription string
	if current.Context != nil {
		contextName = current.Context.Name
		contextDomain = current.Context.Domain
		contextDescription = current.Context.Description
	}
	user := userMessage(graphJSON, userUtterance, contextName, contextDomain, contextDescription, earlierVoiceTurns)
	var content string
	var usage ChatUsage
	switch cfg.Provider {
	case "gemini":
		content, usage, err = geminiGenerateContent(ctx, cfg, system, user)
	default:
		content, usage, err = chatCompletion(ctx, cfg, system, user)
	}
	if err != nil {
		return nil, ChatUsage{}, err
	}
	cmds, err := ParseCommands(content)
	if err != nil {
		return nil, usage, err
	}
	return cmds, usage, nil
}

type graphPromptNode struct {
	ID       string         `json:"id"`
	Name     string         `json:"name"`
	Type     graph.NodeType `json:"type"`
	ParentID string         `json:"parentId,omitempty"`
}

type graphPromptCompact struct {
	Context   *graph.Context    `json:"context,omitempty"`
	Note      string            `json:"_note,omitempty"`
	NodeCount int               `json:"nodeCount"`
	EdgeCount int               `json:"edgeCount"`
	Nodes     []graphPromptNode `json:"nodes"`
	// Entities keeps data-model entity ids visible so the LLM can keep referring to them.
	Entities []string `json:"entities,omitempty"`
}

func marshalGraphForPrompt(g graph.Graph) (string, error) {
	raw, err := json.Marshal(g)
	if err != nil {
		return "", err
	}
	if len(raw) <= maxGraphJSONBytes {
		return string(raw), nil
	}

	list := make([]graph.Node, 0, len(g.Nodes))
	for _, n := range g.Nodes {
		list = append(list, n)
	}
	sort.Slice(list, func(i, j int) bool {
		ti, tj := list[i].CreatedAt, list[j].CreatedAt
		if ti.Equal(tj) {
			return list[i].ID < list[j].ID
		}
		return ti.After(tj)
	})

	brief := make([]graphPromptNode, len(list))
	for i, n := range list {
		brief[i] = graphPromptNode{ID: n.ID, Name: n.Name, Type: n.Type, ParentID: n.ParentID}
	}

	var entities []string
	if g.Data != nil {
		for _, e := range g.Data.Entities {
			entities = append(entities, e.ID)
		}
	}
	edgeN := len(g.Edges)
	try := func(nKeep int) ([]byte, error) {
		nodes := brief
		if nKeep < len(brief) {
			nodes = brief[:nKeep]
		}
		note := fmt.Sprintf("full graph JSON exceeded %d bytes; compact view: %d of %d nodes (newest first), edge list omitted (%d total edges); use node id/name when issuing commands",
			maxGraphJSONBytes, len(nodes), len(brief), edgeN)
		return json.Marshal(graphPromptCompact{
			Context:   g.Context,
			Note:      note,
			NodeCount: len(brief),
			EdgeCount: edgeN,
			Nodes:     nodes,
			Entities:  entities,
		})
	}

	for nKeep := len(brief); nKeep >= 0; nKeep-- {
		out, err := try(nKeep)
		if err != nil {
			return "", err
		}
		if len(out) <= maxGraphJSONBytes || nKeep == 0 {
			return string(out), nil
		}
	}
	return "", fmt.Errorf("marshal compact graph: exceeded retries")
}
