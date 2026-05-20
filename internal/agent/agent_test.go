package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"aseedo/internal/graph"
	"aseedo/internal/settings"
)

func TestParseCommandsPlainJSON(t *testing.T) {
	raw := `[{"type":"add_node","nodeId":"n1","name":"N","nodeType":"service"}]`
	cmds, err := ParseCommands(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 || cmds[0].Type != graph.CommandAddNode || cmds[0].NodeID != "n1" {
		t.Fatalf("%+v", cmds)
	}
}

func TestParseCommandsProseAroundArray(t *testing.T) {
	raw := `Here you go: [{"type":"add_node","nodeId":"n1","name":"N","nodeType":"service"}] — done.`
	cmds, err := ParseCommands(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 || cmds[0].NodeID != "n1" {
		t.Fatalf("%+v", cmds)
	}
}

func TestParseCommandsMarkdownFence(t *testing.T) {
	raw := "```json\n[{\"type\":\"rename_node\",\"nodeId\":\"api\",\"newName\":\"Gateway\"}]\n```"
	cmds, err := ParseCommands(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(cmds) != 1 || cmds[0].Type != graph.CommandRenameNode {
		t.Fatalf("%+v", cmds)
	}
}

func TestConfigFromSettingsOpenAIEmptyModelUsesSettingsDefault(t *testing.T) {
	st := settings.Default()
	st.APIKeys.OpenAI = "sk-test"
	st.Agent.OpenAI.Model = ""
	cfg, err := ConfigFromSettings(st)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Model != settings.DefaultOpenAIModel {
		t.Fatalf("empty model: got %q want %q", cfg.Model, settings.DefaultOpenAIModel)
	}
}

func TestConfigFromSettingsOpenAIRequiresKey(t *testing.T) {
	st := settings.Default()
	st.APIKeys.OpenAI = ""
	if _, err := ConfigFromSettings(st); err == nil {
		t.Fatal("expected error")
	}
}

func TestConfigFromSettingsGeminiEmptyModelUsesDefault(t *testing.T) {
	st := settings.Default()
	st.Agent.Provider = "gemini"
	st.APIKeys.Gemini = "x"
	st.Agent.Gemini.Model = ""
	cfg, err := ConfigFromSettings(st)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Model != settings.DefaultGeminiModel {
		t.Fatalf("empty gemini model: got %q want %q", cfg.Model, settings.DefaultGeminiModel)
	}
	if cfg.BaseURL != "https://generativelanguage.googleapis.com" {
		t.Fatalf("baseURL %q", cfg.BaseURL)
	}
}

func TestConfigFromSettingsGeminiRequiresKey(t *testing.T) {
	st := settings.Default()
	st.Agent.Provider = "gemini"
	st.APIKeys.Gemini = ""
	if _, err := ConfigFromSettings(st); err == nil {
		t.Fatal("expected error")
	}
}

func TestRunMockCompletionServer(t *testing.T) {
	wantCmd := graph.Command{Type: graph.CommandAddNode, NodeID: "x", Name: "X", NodeType: graph.NodeService}
	payload, _ := json.Marshal(map[string]any{
		"choices": []map[string]any{
			{"message": map[string]any{"content": `[{"type":"add_node","nodeId":"x","name":"X","nodeType":"service"}]`}},
		},
		"usage": map[string]any{
			"prompt_tokens":     12,
			"completion_tokens": 3,
			"prompt_tokens_details": map[string]any{
				"cached_tokens": 1,
			},
			"completion_tokens_details": map[string]any{
				"reasoning_tokens": 2,
			},
		},
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			t.Fatalf("path %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(payload)
	}))
	defer srv.Close()

	cfg := Config{
		Provider: "openai",
		Model:    "m",
		BaseURL:  srv.URL,
		APIKey:   "k",
	}
	g := graph.New()
	cmds, usage, err := Run(context.Background(), cfg, g, "add a service called X with id x", nil)
	if err != nil {
		t.Fatal(err)
	}
	if usage.PromptTokens != 12 || usage.CompletionTokens != 3 || usage.CachedTokens != 1 || usage.ReasoningTokens != 2 {
		t.Fatalf("usage: %+v", usage)
	}
	if len(cmds) != 1 {
		t.Fatalf("len %d", len(cmds))
	}
	c := cmds[0]
	if c.Type != wantCmd.Type || c.NodeID != wantCmd.NodeID || c.Name != wantCmd.Name || c.NodeType != wantCmd.NodeType {
		t.Fatalf("got %+v want %+v", c, wantCmd)
	}
}

func TestMarshalGraphForPromptIncludesContext(t *testing.T) {
	g := graph.New()
	g.Context = &graph.Context{
		Name:        "URL Shortener",
		Domain:      "web infrastructure",
		Description: "Interview practice",
	}
	s, err := marshalGraphForPrompt(g)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(s, `"URL Shortener"`) {
		t.Fatalf("missing context in prompt JSON:\n%s", s)
	}
	if !strings.Contains(s, "Interview practice") {
		t.Fatal("missing context description in prompt JSON")
	}
}

func TestMarshalGraphForPromptUsesCompactUnderCap(t *testing.T) {
	g := graph.New()
	g.Context = &graph.Context{Name: "Large System", Domain: "platform"}
	pad := strings.Repeat("x", 400)
	for i := 0; i < 400; i++ {
		id := fmt.Sprintf("id-%04d", i)
		g.Nodes[id] = graph.Node{
			ID:        id,
			Name:      "svc-" + pad + "-" + id,
			Type:      graph.NodeService,
			CreatedAt: time.Unix(int64(1000+i), 0),
		}
	}
	rawFull, err := json.Marshal(g)
	if err != nil {
		t.Fatal(err)
	}
	if len(rawFull) <= maxGraphJSONBytes {
		t.Fatalf("test setup: full graph %d bytes, need > %d", len(rawFull), maxGraphJSONBytes)
	}
	s, err := marshalGraphForPrompt(g)
	if err != nil {
		t.Fatal(err)
	}
	if len(s) > maxGraphJSONBytes {
		t.Fatalf("compact prompt %d bytes exceeds cap %d", len(s), maxGraphJSONBytes)
	}
	if !strings.Contains(s, `"_note"`) {
		t.Fatal("expected compact _note field")
	}
	var payload struct {
		Context *graph.Context `json:"context"`
		NodeCount int `json:"nodeCount"`
		EdgeCount int `json:"edgeCount"`
		Nodes     []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		} `json:"nodes"`
	}
	if err := json.Unmarshal([]byte(s), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Context == nil || payload.Context.Name != "Large System" {
		t.Fatalf("compact payload missing context: %+v", payload.Context)
	}
	if payload.NodeCount != len(g.Nodes) {
		t.Fatalf("nodeCount %d want %d", payload.NodeCount, len(g.Nodes))
	}
	if len(payload.Nodes) < 2 {
		t.Fatalf("expected some nodes in compact payload, got %d", len(payload.Nodes))
	}
}
