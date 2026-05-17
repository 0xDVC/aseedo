// Package settings persists config as JSON; Sanitized strips secrets.
// SavePatch applies HTTP/WebSocket JSON with per-key presence semantics.
package settings

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"aseedo/internal/envmap"
)

const maxAgentInstructions = 100000

// DefaultOpenAIModel is the bundled default agent model; keep in sync with Default().
const DefaultOpenAIModel = "gpt-5.5"

// DefaultGeminiModel is the bundled default when agent.provider is gemini and model is empty.
// Use a current Flash SKU; gemini-2.5-flash may return NOT_FOUND for new API projects.
const DefaultGeminiModel = "gemini-2.5-flash"

// Settings is the persisted configuration shape.
type Settings struct {
	Agent             AgentSettings         `json:"agent"`
	Transcription     TranscriptionSettings `json:"transcription"`
	APIKeys           APIKeys               `json:"apiKeys"`
	AgentInstructions string                `json:"agentInstructions"`
}

// AgentSettings configures the future architecture agent.
type AgentSettings struct {
	Provider string         `json:"provider"`
	OpenAI   OpenAISettings `json:"openai"`
	Codex    CodexSettings  `json:"codex"`
	Ollama   OllamaSettings `json:"ollama"`
	Gemini   GeminiSettings `json:"gemini"`
}

// OpenAISettings configures OpenAI-compatible models.
type OpenAISettings struct {
	Model           string `json:"model"`
	ReasoningEffort string `json:"reasoningEffort"`
	BaseURL         string `json:"baseURL"`
}

// CodexSettings configures Codex-backed models.
type CodexSettings struct {
	Model   string `json:"model"`
	BaseURL string `json:"baseURL"`
}

// OllamaSettings configures local Ollama models.
type OllamaSettings struct {
	Model   string `json:"model"`
	BaseURL string `json:"baseURL"`
}

// GeminiSettings configures Google Gemini (Generative Language API).
type GeminiSettings struct {
	Model   string `json:"model"`
	BaseURL string `json:"baseURL"`
}

// TranscriptionSettings holds STT provider and model options.
type TranscriptionSettings struct {
	Provider  string            `json:"provider"`
	Moonshine MoonshineSettings `json:"moonshine"`
	OpenAI    STTOpenAI         `json:"openai"`
}

// MoonshineSettings configures local Moonshine transcription.
type MoonshineSettings struct {
	Model string `json:"model"`
}

// STTOpenAI configures OpenAI transcription.
type STTOpenAI struct {
	Model string `json:"model"`
}

// APIKeys stores secrets that are never sent to the browser.
type APIKeys struct {
	OpenAI string `json:"openai"`
	Gemini string `json:"gemini"`
}

// Sanitized is the client-visible settings shape.
type Sanitized struct {
	Agent             AgentSettings         `json:"agent"`
	Transcription     TranscriptionSettings `json:"transcription"`
	AgentInstructions string                `json:"agentInstructions"`
	HasOpenAIKey      bool                  `json:"hasOpenAIKey"`
	HasGeminiKey      bool                  `json:"hasGeminiKey"`
}

// Store loads and saves settings.
type Store struct {
	mu   sync.RWMutex
	path string
	data Settings
}

// Default returns the Phase 0 default settings.
func Default() Settings {
	return Settings{
		Agent: AgentSettings{
			Provider: "openai",
			OpenAI:   OpenAISettings{Model: DefaultOpenAIModel, ReasoningEffort: "low", BaseURL: "https://api.openai.com/v1"},
			Codex:    CodexSettings{Model: "gpt-5.5-fast", BaseURL: "https://chatgpt.com/backend-api/codex"},
			Ollama:   OllamaSettings{BaseURL: "http://localhost:11434/v1"},
			Gemini:   GeminiSettings{Model: DefaultGeminiModel, BaseURL: "https://generativelanguage.googleapis.com"},
		},
		Transcription: TranscriptionSettings{
			Provider:  "moonshine",
			Moonshine: MoonshineSettings{Model: "medium"},
			OpenAI:    STTOpenAI{Model: "gpt-realtime-whisper"},
		},
		APIKeys:           APIKeys{},
		AgentInstructions: "",
	}
}

// DefaultPath returns ~/.config/aseedo/settings.json.
func DefaultPath() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return "settings.json"
	}
	return filepath.Join(home, ".config", "aseedo", "settings.json")
}

// New returns a loaded settings store, seeding from env when the file is absent.
func New(path string, env []string) (*Store, error) {
	store := &Store{path: path, data: Default()}
	if err := store.load(env); err != nil {
		return nil, err
	}
	return store, nil
}

// Load returns the current in-memory settings (last loaded or saved).
// The server uses Sanitized and SavePatch for HTTP/WS; Load is for tests and
// tools that need the full Settings value including API keys.
func (s *Store) Load() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.data
}

// Sanitized returns settings with secrets stripped.
func (s *Store) Sanitized() Sanitized {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return sanitize(s.data)
}

// SavePatch merges a JSON settings object using key presence. For each key
// present at any depth, the destination field is replaced (including empty
// strings). Unknown top-level keys are ignored.
func (s *Store) SavePatch(raw []byte) (Sanitized, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return Sanitized{}, errors.New("empty settings patch")
	}
	var patch map[string]json.RawMessage
	if err := json.Unmarshal(raw, &patch); err != nil {
		return Sanitized{}, err
	}
	if len(patch) == 0 {
		s.mu.RLock()
		out := sanitize(s.data)
		s.mu.RUnlock()
		return out, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.data
	if err := applySettingsPatch(&next, patch); err != nil {
		return Sanitized{}, err
	}
	if len(next.AgentInstructions) > maxAgentInstructions {
		return Sanitized{}, errors.New("agentInstructions must be 100000 characters or fewer")
	}
	s.data = next
	if err := s.write(); err != nil {
		return Sanitized{}, err
	}
	return sanitize(s.data), nil
}

func (s *Store) load(env []string) error {
	raw, err := os.ReadFile(s.path)
	if err == nil {
		if err := json.Unmarshal(raw, &s.data); err != nil {
			return fmt.Errorf("parse settings %s: %w", s.path, err)
		}
		return nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	seed(&s.data, envmap.Parse(env))
	return s.write()
}

func (s *Store) write() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0700); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(s.path, raw, 0600); err != nil {
		return err
	}
	return os.Chmod(s.path, 0600)
}

func sanitize(in Settings) Sanitized {
	return Sanitized{
		Agent:             in.Agent,
		Transcription:     in.Transcription,
		AgentInstructions: in.AgentInstructions,
		HasOpenAIKey:      in.APIKeys.OpenAI != "",
		HasGeminiKey:      in.APIKeys.Gemini != "",
	}
}

func applySettingsPatch(dst *Settings, patch map[string]json.RawMessage) error {
	for key, raw := range patch {
		switch key {
		case "agentInstructions":
			var v string
			if err := json.Unmarshal(raw, &v); err != nil {
				return fmt.Errorf("agentInstructions: %w", err)
			}
			dst.AgentInstructions = v
		case "apiKeys":
			if err := patchStringFieldsFromObject(raw, map[string]*string{
				"openai": &dst.APIKeys.OpenAI,
				"gemini": &dst.APIKeys.Gemini,
			}); err != nil {
				return fmt.Errorf("apiKeys: %w", err)
			}
		case "agent":
			if err := patchAgentSettings(&dst.Agent, raw); err != nil {
				return fmt.Errorf("agent: %w", err)
			}
		case "transcription":
			if err := patchTranscriptionSettings(&dst.Transcription, raw); err != nil {
				return fmt.Errorf("transcription: %w", err)
			}
		}
	}
	return nil
}

// patchStringFieldsFromObject unmarshals raw as a JSON object and sets *ptr
// for each key present in fields (value must be a JSON string).
func patchStringFieldsFromObject(raw json.RawMessage, fields map[string]*string) error {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return err
	}
	return patchStringFields(obj, fields)
}

func patchStringFields(obj map[string]json.RawMessage, fields map[string]*string) error {
	for key, ptr := range fields {
		if v, ok := obj[key]; ok {
			var s string
			if err := json.Unmarshal(v, &s); err != nil {
				return fmt.Errorf("%s: %w", key, err)
			}
			*ptr = s
		}
	}
	return nil
}

func patchAgentSettings(dst *AgentSettings, raw json.RawMessage) error {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return err
	}
	if err := patchStringFields(obj, map[string]*string{"provider": &dst.Provider}); err != nil {
		return err
	}
	if v, ok := obj["openai"]; ok {
		if err := patchStringFieldsFromObject(v, map[string]*string{
			"model": &dst.OpenAI.Model, "reasoningEffort": &dst.OpenAI.ReasoningEffort, "baseURL": &dst.OpenAI.BaseURL,
		}); err != nil {
			return fmt.Errorf("openai: %w", err)
		}
	}
	if v, ok := obj["codex"]; ok {
		if err := patchStringFieldsFromObject(v, map[string]*string{"model": &dst.Codex.Model, "baseURL": &dst.Codex.BaseURL}); err != nil {
			return fmt.Errorf("codex: %w", err)
		}
	}
	if v, ok := obj["ollama"]; ok {
		if err := patchStringFieldsFromObject(v, map[string]*string{"model": &dst.Ollama.Model, "baseURL": &dst.Ollama.BaseURL}); err != nil {
			return fmt.Errorf("ollama: %w", err)
		}
	}
	if v, ok := obj["gemini"]; ok {
		if err := patchStringFieldsFromObject(v, map[string]*string{"model": &dst.Gemini.Model, "baseURL": &dst.Gemini.BaseURL}); err != nil {
			return fmt.Errorf("gemini: %w", err)
		}
	}
	return nil
}

func patchTranscriptionSettings(dst *TranscriptionSettings, raw json.RawMessage) error {
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return err
	}
	if err := patchStringFields(obj, map[string]*string{"provider": &dst.Provider}); err != nil {
		return err
	}
	if v, ok := obj["moonshine"]; ok {
		if err := patchStringFieldsFromObject(v, map[string]*string{"model": &dst.Moonshine.Model}); err != nil {
			return fmt.Errorf("moonshine: %w", err)
		}
	}
	if v, ok := obj["openai"]; ok {
		if err := patchStringFieldsFromObject(v, map[string]*string{"model": &dst.OpenAI.Model}); err != nil {
			return fmt.Errorf("openai: %w", err)
		}
	}
	return nil
}

// envSeedRule maps one process environment variable into settings. Slice order is
// significant: later rules that set Agent.Provider override earlier ones (e.g. gemini after ollama).
type envSeedRule struct {
	envKey string
	apply  func(*Settings, string)
}

var envSeedRules = []envSeedRule{
	{"OPENAI_API_KEY", func(s *Settings, v string) {
		s.APIKeys.OpenAI = v
		s.Transcription.Provider = "openai"
	}},
	{"OPENAI_MODEL", func(s *Settings, v string) { s.Agent.OpenAI.Model = v }},
	{"OPENAI_BASE_URL", func(s *Settings, v string) { s.Agent.OpenAI.BaseURL = v }},
	{"OPENAI_REASONING_EFFORT", func(s *Settings, v string) { s.Agent.OpenAI.ReasoningEffort = v }},
	{"CODEX_MODEL", func(s *Settings, v string) { s.Agent.Codex.Model = v }},
	{"CODEX_BASE_URL", func(s *Settings, v string) { s.Agent.Codex.BaseURL = v }},
	{"OLLAMA_MODEL", func(s *Settings, v string) {
		s.Agent.Ollama.Model = v
		s.Agent.Provider = "ollama"
	}},
	{"OLLAMA_BASE_URL", func(s *Settings, v string) { s.Agent.Ollama.BaseURL = v }},
	{"GEMINI_API_KEY", func(s *Settings, v string) {
		s.APIKeys.Gemini = v
		s.Agent.Provider = "gemini"
	}},
	{"GEMINI_MODEL", func(s *Settings, v string) { s.Agent.Gemini.Model = v }},
	{"GEMINI_BASE_URL", func(s *Settings, v string) { s.Agent.Gemini.BaseURL = v }},
}

func seed(settings *Settings, env map[string]string) {
	for _, rule := range envSeedRules {
		v := env[rule.envKey]
		if v == "" {
			continue
		}
		rule.apply(settings, v)
	}
}
