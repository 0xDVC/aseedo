package agent

// commandsResponseJSONSchema is the OpenAI structured-output schema for graph command batches.
// The model must return {"commands":[...]}. The schema constrains nodeType and edgeType
// to the architecture ontology so the LLM cannot invent types.
func commandsResponseJSONSchema() map[string]any {
	commandItem := map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"properties": map[string]any{
			"id":       map[string]any{"type": "string"},
			"type":     map[string]any{"type": "string"},
			"nodeId":   map[string]any{"type": "string"},
			"edgeId":   map[string]any{"type": "string"},
			"name":     map[string]any{"type": "string"},
			"newName":  map[string]any{"type": "string"},
			"nodeType": map[string]any{
				"type": "string",
				"enum": []string{
					"system", "service", "component", "database", "external", "client",
					"queue", "cache", "load_balancer", "gateway", "storage", "worker",
				},
			},
			"edgeType": map[string]any{
				"type": "string",
				"enum": []string{
					"depends_on", "calls", "stores_in", "publishes", "consumes",
					"reads_from", "routes_to", "subscribes_to", "triggers",
				},
			},
			"from":   map[string]any{"type": "string"},
			"to":     map[string]any{"type": "string"},
			"parent": map[string]any{"type": "string"},
			"label":  map[string]any{"type": "string"},
			"key":    map[string]any{"type": "string"},
			"value":  map[string]any{"type": "string"},
			"children": map[string]any{
				"type":  "array",
				"items": map[string]any{"type": "object"},
			},
			// Data model commands (graph/data.go).
			"entity":      map[string]any{"type": "string"},
			"field":       map[string]any{"type": "string"},
			"role":        map[string]any{"type": "string", "enum": []string{"key", "ref", "value"}},
			"ref":         map[string]any{"type": "string"},
			"setBy":       map[string]any{"type": "string"},
			"cardinality": map[string]any{"type": "string", "enum": []string{"1:1", "1:N", "N:1", "N:M"}},
			"as":          map[string]any{"type": "string", "enum": []string{"truth", "copy", "transit", "derived"}},
			"op":          map[string]any{"type": "string", "enum": []string{"create", "read", "update", "delete"}},
			"at":          map[string]any{"type": "string"},
			"state":       map[string]any{"type": "string"},
			"initial":     map[string]any{"type": "boolean"},
			"on":          map[string]any{"type": "string"},
			"effects": map[string]any{
				"type": "array",
				"items": map[string]any{
					"type":                 "object",
					"additionalProperties": false,
					"properties": map[string]any{
						"at": map[string]any{"type": "string"},
						"op": map[string]any{"type": "string", "enum": []string{"create", "update", "delete"}},
					},
					"required": []string{"at", "op"},
				},
			},
			"about":    map[string]any{"type": "string"},
			"question": map[string]any{"type": "string"},
			"status":   map[string]any{"type": "string", "enum": []string{"said", "inferred", "open"}},
		},
		"required": []string{"type"},
	}
	return map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"properties": map[string]any{
			"commands": map[string]any{
				"type":  "array",
				"items": commandItem,
			},
		},
		"required": []string{"commands"},
	}
}

func usesStructuredCommandsOutput(cfg Config) bool {
	switch cfg.Provider {
	case "openai", "codex":
		return true
	default:
		return false
	}
}
