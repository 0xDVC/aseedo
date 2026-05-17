package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"aseedo/internal/strutil"
)

// Shared client reuses connections across LLM calls (timeouts come from request context).
var chatHTTPClient = &http.Client{}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatRequest struct {
	Model          string         `json:"model"`
	Messages       []chatMessage  `json:"messages"`
	Temperature    float64        `json:"temperature,omitempty"`
	MaxTokens      int            `json:"max_tokens,omitempty"`
	ResponseFormat map[string]any `json:"response_format,omitempty"`
}

type chatResponse struct {
	Choices []struct {
		Message chatMessage `json:"message"`
	} `json:"choices"`
	Usage *struct {
		PromptTokens        int `json:"prompt_tokens"`
		CompletionTokens    int `json:"completion_tokens"`
		TotalTokens         int `json:"total_tokens"`
		PromptTokensDetails *struct {
			CachedTokens int `json:"cached_tokens"`
		} `json:"prompt_tokens_details"`
		CompletionTokensDetails *struct {
			ReasoningTokens int `json:"reasoning_tokens"`
		} `json:"completion_tokens_details"`
	} `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// ChatUsage reports token usage from the chat completion API (zeros if the server omitted usage).
type ChatUsage struct {
	PromptTokens     int
	CompletionTokens int
	CachedTokens     int
	ReasoningTokens  int
}

func chatCompletion(ctx context.Context, cfg Config, system, user string) (string, ChatUsage, error) {
	url := cfg.BaseURL + "/chat/completions"
	body := chatRequest{
		Model:       cfg.Model,
		Messages:    []chatMessage{{Role: "system", Content: system}, {Role: "user", Content: user}},
		Temperature: 0.1,
		MaxTokens:   4096,
	}
	if usesStructuredCommandsOutput(cfg) {
		body.ResponseFormat = map[string]any{
			"type": "json_schema",
			"json_schema": map[string]any{
				"name":   "graph_commands",
				"strict": false,
				"schema": commandsResponseJSONSchema(),
			},
		}
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return "", ChatUsage{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(raw))
	if err != nil {
		return "", ChatUsage{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	if strings.TrimSpace(cfg.APIKey) != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIKey)
	}

	resp, err := chatHTTPClient.Do(req)
	if err != nil {
		return "", ChatUsage{}, err
	}
	defer resp.Body.Close()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", ChatUsage{}, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", ChatUsage{}, fmt.Errorf("chat completion: HTTP %d: %s", resp.StatusCode, strutil.TruncateBytes(string(respBody), 500))
	}
	var out chatResponse
	if err := json.Unmarshal(respBody, &out); err != nil {
		return "", ChatUsage{}, fmt.Errorf("decode response: %w", err)
	}
	if out.Error != nil && out.Error.Message != "" {
		return "", ChatUsage{}, fmt.Errorf("API error: %s", out.Error.Message)
	}
	if len(out.Choices) == 0 || out.Choices[0].Message.Content == "" {
		return "", ChatUsage{}, fmt.Errorf("empty completion content")
	}
	var u ChatUsage
	if out.Usage != nil {
		u.PromptTokens = out.Usage.PromptTokens
		u.CompletionTokens = out.Usage.CompletionTokens
		if out.Usage.PromptTokensDetails != nil {
			u.CachedTokens = out.Usage.PromptTokensDetails.CachedTokens
		}
		if out.Usage.CompletionTokensDetails != nil {
			u.ReasoningTokens = out.Usage.CompletionTokensDetails.ReasoningTokens
		}
	}
	return out.Choices[0].Message.Content, u, nil
}
