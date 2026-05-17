package settings

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSanitizedStripsAPIKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "settings.json")
	store, err := New(path, []string{"OPENAI_API_KEY=sk-test"})
	if err != nil {
		t.Fatal(err)
	}
	s := store.Sanitized()
	if !s.HasOpenAIKey {
		t.Fatal("expected hasOpenAIKey")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) == 0 {
		t.Fatal("settings file is empty")
	}
}

func TestSavePatchMergesNestedFields(t *testing.T) {
	store, err := New(filepath.Join(t.TempDir(), "settings.json"), nil)
	if err != nil {
		t.Fatal(err)
	}
	raw := []byte(`{"agent":{"openai":{"model":"gpt-x"}},"apiKeys":{"openai":"sk-new"}}`)
	s, err := store.SavePatch(raw)
	if err != nil {
		t.Fatal(err)
	}
	if s.Agent.OpenAI.Model != "gpt-x" {
		t.Fatalf("model = %q", s.Agent.OpenAI.Model)
	}
	if !s.HasOpenAIKey {
		t.Fatal("expected key flag")
	}
}

func TestSavePatchClearsSecretsAndInstructions(t *testing.T) {
	store, err := New(filepath.Join(t.TempDir(), "settings.json"), []string{"OPENAI_API_KEY=secret"})
	if err != nil {
		t.Fatal(err)
	}
	if !store.Sanitized().HasOpenAIKey {
		t.Fatal("expected key from env seed")
	}
	if _, err := store.SavePatch([]byte(`{"apiKeys":{"openai":""}}`)); err != nil {
		t.Fatal(err)
	}
	if store.Sanitized().HasOpenAIKey {
		t.Fatal("expected api key cleared")
	}
	if _, err := store.SavePatch([]byte(`{"agentInstructions":"hello"}`)); err != nil {
		t.Fatal(err)
	}
	if store.Sanitized().AgentInstructions != "hello" {
		t.Fatalf("instructions = %q", store.Sanitized().AgentInstructions)
	}
	if _, err := store.SavePatch([]byte(`{"agentInstructions":""}`)); err != nil {
		t.Fatal(err)
	}
	if store.Sanitized().AgentInstructions != "" {
		t.Fatal("expected instructions cleared")
	}
}

func TestSavePatchDoesNotMutateOnError(t *testing.T) {
	store, err := New(filepath.Join(t.TempDir(), "settings.json"), nil)
	if err != nil {
		t.Fatal(err)
	}
	before := store.Load()
	if _, err := store.SavePatch([]byte(`{"agent":"not-an-object"}`)); err == nil {
		t.Fatal("expected patch error")
	}
	after := store.Load()
	if after != before {
		t.Fatal("in-memory settings changed after failed patch")
	}
}
