package agent

import (
	"errors"
	"fmt"
	"strings"

	"aseedo/internal/settings"
)

// Config selects the LLM backend and credentials for command extraction.
type Config struct {
	Provider          string
	Model             string
	BaseURL           string
	APIKey            string
	ExtraInstructions string
}

// ConfigFromSettings builds runtime agent config (includes secrets from store).
func ConfigFromSettings(st settings.Settings) (Config, error) {
	p := strings.ToLower(strings.TrimSpace(st.Agent.Provider))
	if p == "" {
		p = "openai"
	}
	c := Config{ExtraInstructions: strings.TrimSpace(st.AgentInstructions)}
	switch p {
	case "openai":
		c.Provider = "openai"
		c.BaseURL = strings.TrimSuffix(strings.TrimSpace(st.Agent.OpenAI.BaseURL), "/")
		if c.BaseURL == "" {
			c.BaseURL = "https://api.openai.com/v1"
		}
		c.Model = strings.TrimSpace(st.Agent.OpenAI.Model)
		if c.Model == "" {
			c.Model = settings.DefaultOpenAIModel
		}
		c.APIKey = strings.TrimSpace(st.APIKeys.OpenAI)
		if c.APIKey == "" {
			return Config{}, errors.New("OpenAI API key missing: set apiKeys.openai in settings")
		}
	case "ollama":
		c.Provider = "ollama"
		c.BaseURL = strings.TrimSuffix(strings.TrimSpace(st.Agent.Ollama.BaseURL), "/")
		if c.BaseURL == "" {
			c.BaseURL = "http://localhost:11434/v1"
		}
		c.Model = strings.TrimSpace(st.Agent.Ollama.Model)
		if c.Model == "" {
			c.Model = "llama3.2"
		}
	case "codex":
		c.Provider = "codex"
		c.BaseURL = strings.TrimSuffix(strings.TrimSpace(st.Agent.Codex.BaseURL), "/")
		if c.BaseURL == "" {
			return Config{}, errors.New("codex baseURL is required in settings")
		}
		c.Model = strings.TrimSpace(st.Agent.Codex.Model)
		if c.Model == "" {
			return Config{}, errors.New("codex model is required in settings")
		}
		c.APIKey = strings.TrimSpace(st.APIKeys.OpenAI)
		if c.APIKey == "" {
			return Config{}, errors.New("API key missing: Codex uses apiKeys.openai in settings")
		}
	case "gemini":
		c.Provider = "gemini"
		c.BaseURL = strings.TrimSuffix(strings.TrimSpace(st.Agent.Gemini.BaseURL), "/")
		if c.BaseURL == "" {
			c.BaseURL = "https://generativelanguage.googleapis.com"
		}
		c.Model = strings.TrimSpace(st.Agent.Gemini.Model)
		if c.Model == "" {
			c.Model = settings.DefaultGeminiModel
		}
		c.APIKey = strings.TrimSpace(st.APIKeys.Gemini)
		if c.APIKey == "" {
			return Config{}, errors.New("Gemini API key missing: set apiKeys.gemini in settings")
		}
	default:
		return Config{}, fmt.Errorf("unknown agent provider %q", st.Agent.Provider)
	}
	return c, nil
}
