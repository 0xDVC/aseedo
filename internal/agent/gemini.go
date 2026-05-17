package agent

import (
	"context"
	"fmt"
	"strings"

	"google.golang.org/genai"
)

func geminiGenerateContent(ctx context.Context, cfg Config, system, user string) (string, ChatUsage, error) {
	apiKey := strings.TrimSpace(cfg.APIKey)
	if apiKey == "" {
		return "", ChatUsage{}, fmt.Errorf("gemini: API key is empty")
	}

	temp := float32(0.1)
	maxOut := int32(4096)
	genCfg := &genai.GenerateContentConfig{
		SystemInstruction: genai.NewContentFromText(system, ""),
		Temperature:       &temp,
		MaxOutputTokens:   maxOut,
	}

	cc := &genai.ClientConfig{
		APIKey:  apiKey,
		Backend: genai.BackendGeminiAPI,
	}
	if base := strings.TrimSuffix(strings.TrimSpace(cfg.BaseURL), "/"); base != "" {
		cc.HTTPOptions = genai.HTTPOptions{BaseURL: base}
	}

	client, err := genai.NewClient(ctx, cc)
	if err != nil {
		return "", ChatUsage{}, err
	}

	result, err := client.Models.GenerateContent(ctx, cfg.Model, genai.Text(user), genCfg)
	if err != nil {
		return "", ChatUsage{}, err
	}
	if result == nil {
		return "", ChatUsage{}, fmt.Errorf("gemini: nil response")
	}
	out := strings.TrimSpace(result.Text())
	if out == "" {
		return "", ChatUsage{}, fmt.Errorf("gemini: empty model text")
	}

	var u ChatUsage
	if meta := result.UsageMetadata; meta != nil {
		u.PromptTokens = int(meta.PromptTokenCount)
		u.CompletionTokens = int(meta.CandidatesTokenCount)
		u.CachedTokens = int(meta.CachedContentTokenCount)
		u.ReasoningTokens = int(meta.ThoughtsTokenCount)
	}
	return out, u, nil
}
