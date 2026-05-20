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
	type httpResult struct {
		body       []byte
		statusCode int
	}

	httpOut, err := withRetry(ctx, "chat-completion", func() (httpResult, error) {
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(raw))
		if reqErr != nil {
			return httpResult{}, reqErr
		}
		req.Header.Set("Content-Type", "application/json")
		if strings.TrimSpace(cfg.APIKey) != "" {
			req.Header.Set("Authorization", "Bearer "+cfg.APIKey)
		}

		resp, respErr := chatHTTPClient.Do(req)
		if respErr != nil {
			return httpResult{}, respErr
		}
		defer resp.Body.Close()
		respBody, readErr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		if readErr != nil {
			return httpResult{}, readErr
		}
		if resp.StatusCode >= 500 || resp.StatusCode == 429 {
			return httpResult{}, fmt.Errorf("chat completion: HTTP %d: %s", resp.StatusCode, strutil.TruncateBytes(string(respBody), 500))
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return httpResult{}, fmt.Errorf("chat completion: HTTP %d: %s", resp.StatusCode, strutil.TruncateBytes(string(respBody), 500))
		}
		return httpResult{body: respBody, statusCode: resp.StatusCode}, nil
	})
	if err != nil {
		return "", ChatUsage{}, err
	}
	respBody := httpOut.body
	var parsed chatResponse
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return "", ChatUsage{}, fmt.Errorf("decode response: %w", err)
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return "", ChatUsage{}, fmt.Errorf("API error: %s", parsed.Error.Message)
	}
	if len(parsed.Choices) == 0 || parsed.Choices[0].Message.Content == "" {
		return "", ChatUsage{}, fmt.Errorf("empty completion content")
	}
	var u ChatUsage
	if parsed.Usage != nil {
		u.PromptTokens = parsed.Usage.PromptTokens
		u.CompletionTokens = parsed.Usage.CompletionTokens
		if parsed.Usage.PromptTokensDetails != nil {
			u.CachedTokens = parsed.Usage.PromptTokensDetails.CachedTokens
		}
		if parsed.Usage.CompletionTokensDetails != nil {
			u.ReasoningTokens = parsed.Usage.CompletionTokensDetails.ReasoningTokens
		}
	}
	return parsed.Choices[0].Message.Content, u, nil
}
