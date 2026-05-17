package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"aseedo/internal/graph"
	"aseedo/internal/settings"

	"github.com/gorilla/websocket"
)

func TestAddrFromEnv(t *testing.T) {
	tests := []struct {
		name string
		env  []string
		want string
	}{
		{name: "default", want: "127.0.0.1:3210"},
		{name: "arch alias", env: []string{"ARCH_PORT=4000"}, want: "127.0.0.1:4000"},
		{name: "aseedo wins", env: []string{"ARCH_PORT=4000", "ASEEDO_PORT=5000"}, want: "127.0.0.1:5000"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := AddrFromEnv(tt.env); got != tt.want {
				t.Fatalf("got %q want %q", got, tt.want)
			}
		})
	}
}

func TestWebSocketSnapshotOrder(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()

	var got []string
	var configSessionID float64
	for i := 0; i < 6; i++ {
		var msg map[string]interface{}
		if err := ws.ReadJSON(&msg); err != nil {
			t.Fatal(err)
		}
		got = append(got, msg["type"].(string))
		if msg["type"].(string) == "config" {
			sid, ok := msg["sessionId"].(float64)
			if !ok {
				t.Fatal("config missing numeric sessionId")
			}
			configSessionID = sid
		}
	}
	if configSessionID < 1 {
		t.Fatalf("sessionId = %v", configSessionID)
	}
	want := []string{"config", "settings", "agent:status", "mode", "cost", "graph:update"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("snapshot order = %v want %v", got, want)
		}
	}
}

func TestStopBroadcastsConfigAndGraphUpdate(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	if err := ws.WriteJSON(map[string]string{"type": "stop"}); err != nil {
		t.Fatal(err)
	}
	var m1, m2 map[string]interface{}
	if err := ws.ReadJSON(&m1); err != nil {
		t.Fatal(err)
	}
	if err := ws.ReadJSON(&m2); err != nil {
		t.Fatal(err)
	}
	if m1["type"] != "config" || m2["type"] != "graph:update" {
		t.Fatalf("after stop: got types %v, %v", m1["type"], m2["type"])
	}
	if _, ok := m2["graph"]; !ok {
		t.Fatal("graph:update missing graph")
	}
}

func TestUnknownInboundMessage(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	if err := ws.WriteJSON(map[string]string{"type": "mystery"}); err != nil {
		t.Fatal(err)
	}
	var msg map[string]interface{}
	if err := ws.ReadJSON(&msg); err != nil {
		t.Fatal(err)
	}
	if msg["type"] != "error" {
		t.Fatalf("expected error, got %#v", msg)
	}
}

func TestMalformedInboundWebSocketJSON(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	if err := ws.WriteMessage(websocket.TextMessage, []byte(`{not json`)); err != nil {
		t.Fatal(err)
	}
	var msg map[string]interface{}
	if err := ws.ReadJSON(&msg); err != nil {
		t.Fatal(err)
	}
	if msg["type"] != "error" {
		t.Fatalf("expected error, got %#v", msg)
	}
	if msg["message"] != "invalid JSON message" {
		t.Fatalf("message = %q want invalid JSON message", msg["message"])
	}
}

func TestSettingsUpdateBroadcastsSanitized(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	err = ws.WriteJSON(map[string]interface{}{
		"type": "settings:update",
		"patch": map[string]interface{}{
			"apiKeys": map[string]string{"openai": "sk-secret"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	var msg map[string]interface{}
	if err := ws.ReadJSON(&msg); err != nil {
		t.Fatal(err)
	}
	settingsMsg := msg["settings"].(map[string]interface{})
	if settingsMsg["hasOpenAIKey"] != true {
		t.Fatalf("expected sanitized key flag, got %#v", msg)
	}
	if _, ok := settingsMsg["apiKeys"]; ok {
		t.Fatalf("settings leaked apiKeys: %#v", settingsMsg)
	}
}

func TestSPADeepLinkServesIndex(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	resp, err := http.Get(ts.URL + "/any/deep/client/route")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), "Aseedo") {
		t.Fatalf("expected index.html body, got %q", string(body))
	}
}

// Phase 1 exit criterion: transcript harness → mocked LLM → graph:update (no real STT).
func TestTranscriptHarnessGraphUpdateWithMockLLM(t *testing.T) {
	const wantNodeID = "stt-int-test-node"
	cmdJSON := `[{"type":"add_node","nodeId":"` + wantNodeID + `","name":"STT Int Test","nodeType":"service"}]`
	llmBody, err := json.Marshal(map[string]any{
		"choices": []map[string]any{
			{"message": map[string]any{"content": cmdJSON}},
		},
		"usage": map[string]any{
			"prompt_tokens": 10, "completion_tokens": 5,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	var llmCalls int
	mockLLM := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		llmCalls++
		if r.URL.Path != "/chat/completions" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(llmBody)
	}))
	defer mockLLM.Close()

	store, err := settings.New(filepath.Join(t.TempDir(), "settings.json"), nil)
	if err != nil {
		t.Fatal(err)
	}
	patch, err := json.Marshal(map[string]any{
		"apiKeys": map[string]string{"openai": "sk-test"},
		"agent": map[string]any{
			"openai": map[string]string{"baseURL": mockLLM.URL, "model": "mock"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SavePatch(patch); err != nil {
		t.Fatal(err)
	}

	srv, err := New(Options{Addr: "127.0.0.1:0", Settings: store})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(ts.URL, "http")+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()

	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}

	if err := ws.WriteJSON(map[string]any{
		"type":      "transcript",
		"text":      "add a service for integration testing",
		"final":     true,
		"sessionId": int64(1),
	}); err != nil {
		t.Fatal(err)
	}

	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		_ = ws.SetReadDeadline(time.Now().Add(2 * time.Second))
		var msg map[string]interface{}
		if err := ws.ReadJSON(&msg); err != nil {
			t.Fatalf("read ws: %v", err)
		}
		if msg["type"] != "graph:update" {
			continue
		}
		raw, err := json.Marshal(msg["graph"])
		if err != nil {
			t.Fatal(err)
		}
		var fg graph.FlowGraph
		if err := json.Unmarshal(raw, &fg); err != nil {
			t.Fatal(err)
		}
		for _, n := range fg.Nodes {
			if n.ID == wantNodeID {
				if llmCalls != 1 {
					t.Fatalf("mock LLM calls = %d want 1", llmCalls)
				}
				return
			}
		}
		t.Fatalf("graph:update did not include node %q", wantNodeID)
	}
	t.Fatal("timed out waiting for graph:update with applied command")
}

func TestErrorMessageOmitsGraphAndCost(t *testing.T) {
	raw, err := json.Marshal(message{Type: "error", Message: "nope"})
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]interface{}
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	if _, ok := m["graph"]; ok {
		t.Fatal("graph should be omitted")
	}
	if _, ok := m["cost"]; ok {
		t.Fatal("cost should be omitted")
	}
}

func TestGraphCommandInboundSameAsPatch(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	if err := ws.WriteJSON(map[string]interface{}{
		"type": "graph:command",
		"commands": []map[string]interface{}{
			{"type": "add_node", "nodeId": "cmd1", "name": "From graph:command", "nodeType": "service"},
		},
	}); err != nil {
		t.Fatal(err)
	}
	var up map[string]interface{}
	if err := ws.ReadJSON(&up); err != nil {
		t.Fatal(err)
	}
	if up["type"] != "graph:update" {
		t.Fatalf("got type %v", up["type"])
	}
}

func TestTranscriptEmptyTextError(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	if err := ws.WriteJSON(map[string]any{
		"type":      "transcript",
		"text":      "   ",
		"sessionId": int64(1),
		"final":     true,
	}); err != nil {
		t.Fatal(err)
	}
	var msg map[string]interface{}
	if err := ws.ReadJSON(&msg); err != nil {
		t.Fatal(err)
	}
	if msg["type"] != "error" {
		t.Fatalf("want error, got %#v", msg)
	}
}

func TestTranscriptOmittedFinalStillRunsHarness(t *testing.T) {
	cmdJSON := `[{"type":"add_node","nodeId":"omit-final","name":"X","nodeType":"service"}]`
	llmBody, err := json.Marshal(map[string]any{
		"choices": []map[string]any{{"message": map[string]any{"content": cmdJSON}}},
		"usage":   map[string]any{"prompt_tokens": 1, "completion_tokens": 1},
	})
	if err != nil {
		t.Fatal(err)
	}
	var llmCalls int
	mockLLM := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		llmCalls++
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(llmBody)
	}))
	defer mockLLM.Close()

	store, err := settings.New(filepath.Join(t.TempDir(), "settings.json"), nil)
	if err != nil {
		t.Fatal(err)
	}
	patch, err := json.Marshal(map[string]any{
		"apiKeys": map[string]string{"openai": "sk-test"},
		"agent":   map[string]any{"openai": map[string]string{"baseURL": mockLLM.URL, "model": "mock"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SavePatch(patch); err != nil {
		t.Fatal(err)
	}
	srv, err := New(Options{Addr: "127.0.0.1:0", Settings: store})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(ts.URL, "http")+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	if err := ws.WriteJSON(map[string]any{
		"type":      "transcript",
		"text":      "add a box",
		"sessionId": int64(1),
	}); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		_ = ws.SetReadDeadline(time.Now().Add(2 * time.Second))
		var msg map[string]interface{}
		if err := ws.ReadJSON(&msg); err != nil {
			t.Fatalf("read: %v", err)
		}
		if msg["type"] != "graph:update" {
			continue
		}
		raw, _ := json.Marshal(msg["graph"])
		var fg graph.FlowGraph
		_ = json.Unmarshal(raw, &fg)
		for _, n := range fg.Nodes {
			if n.ID == "omit-final" && llmCalls >= 1 {
				return
			}
		}
	}
	t.Fatalf("timed out or llmCalls=%d", llmCalls)
}

func TestGraphPatchInbound(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	patch := map[string]interface{}{
		"type": "graph:patch",
		"commands": []map[string]interface{}{
			{"type": "add_node", "nodeId": "n1", "name": "API", "nodeType": "service"},
		},
	}
	if err := ws.WriteJSON(patch); err != nil {
		t.Fatal(err)
	}
	var up map[string]interface{}
	if err := ws.ReadJSON(&up); err != nil {
		t.Fatal(err)
	}
	if up["type"] != "graph:update" {
		t.Fatalf("got type %v", up["type"])
	}
	g, ok := up["graph"].(map[string]interface{})
	if !ok {
		t.Fatal("missing graph")
	}
	nodes, ok := g["nodes"].([]interface{})
	if !ok || len(nodes) == 0 {
		t.Fatalf("expected nodes, got %v", g["nodes"])
	}
}

func TestGraphAmbiguousResolveRoundTrip(t *testing.T) {
	srv := newTestServer(t)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	ws, _, err := websocket.DefaultDialer.Dial("ws"+ts.URL[len("http"):]+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	for i := 0; i < 6; i++ {
		var discard map[string]interface{}
		if err := ws.ReadJSON(&discard); err != nil {
			t.Fatal(err)
		}
	}
	seed := map[string]interface{}{
		"type": "graph:command",
		"commands": []map[string]interface{}{
			{"type": "add_node", "nodeId": "a", "name": "API", "nodeType": "service"},
			{"type": "add_node", "nodeId": "b", "name": "API", "nodeType": "service"},
		},
	}
	if err := ws.WriteJSON(seed); err != nil {
		t.Fatal(err)
	}
	if err := readUntilGraphUpdate(ws); err != nil {
		t.Fatal(err)
	}
	ambiguous := map[string]interface{}{
		"type": "graph:command",
		"commands": []map[string]interface{}{
			{"type": "add_edge", "edgeId": "e1", "from": "a", "to": "API", "edgeType": "calls"},
		},
	}
	if err := ws.WriteJSON(ambiguous); err != nil {
		t.Fatal(err)
	}
	var corr string
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		_ = ws.SetReadDeadline(time.Now().Add(time.Second))
		var msg map[string]interface{}
		if err := ws.ReadJSON(&msg); err != nil {
			t.Fatal(err)
		}
		if msg["type"] == "graph:ambiguous" {
			corr, _ = msg["correlationId"].(string)
			if corr == "" {
				t.Fatal("missing correlationId")
			}
			break
		}
	}
	if corr == "" {
		t.Fatal("timed out waiting for graph:ambiguous")
	}
	if err := ws.WriteJSON(map[string]interface{}{
		"type":          "graph:resolve",
		"correlationId": corr,
		"chosenNodeId":  "b",
	}); err != nil {
		t.Fatal(err)
	}
	if err := readUntilGraphUpdateWithEdge(ws); err != nil {
		t.Fatal(err)
	}
}

func readUntilGraphUpdate(ws *websocket.Conn) error {
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		_ = ws.SetReadDeadline(time.Now().Add(time.Second))
		var msg map[string]interface{}
		if err := ws.ReadJSON(&msg); err != nil {
			return err
		}
		if msg["type"] == "graph:update" {
			return nil
		}
	}
	return errors.New("timed out waiting for graph:update")
}

func readUntilGraphUpdateWithEdge(ws *websocket.Conn) error {
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		_ = ws.SetReadDeadline(time.Now().Add(time.Second))
		var msg map[string]interface{}
		if err := ws.ReadJSON(&msg); err != nil {
			return err
		}
		if msg["type"] != "graph:update" {
			continue
		}
		g, ok := msg["graph"].(map[string]interface{})
		if !ok {
			return errors.New("missing graph")
		}
		edges, _ := g["edges"].([]interface{})
		if len(edges) >= 1 {
			return nil
		}
	}
	return errors.New("timed out waiting for graph:update with edge")
}

func newTestServer(t *testing.T) *Server {
	t.Helper()
	t.Setenv("ASEEDO_SKIP_TRANSCRIPTION_PREWARM", "1")
	store, err := settings.New(filepath.Join(t.TempDir(), "settings.json"), nil)
	if err != nil {
		t.Fatal(err)
	}
	srv, err := New(Options{Addr: "127.0.0.1:0", Settings: store})
	if err != nil {
		t.Fatal(err)
	}
	return srv
}
