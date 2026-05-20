package agent

import (
	"errors"
	"fmt"
	"testing"

	"google.golang.org/genai"
)

func TestIsRetryableError(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{"nil", nil, false},
		{"503 string", errors.New("rpc error: code = Unavailable desc = 503 Service Unavailable"), true},
		{"429 string", errors.New("HTTP 429: rate limit exceeded"), true},
		{"permanent 400", errors.New("HTTP 400: bad request"), false},
		{"empty key", errors.New("invalid API key"), false},
		{"genai 503", genai.APIError{Code: 503, Message: "model overloaded", Status: "UNAVAILABLE"}, true},
		{"genai 429", &genai.APIError{Code: 429, Message: "quota", Status: "RESOURCE_EXHAUSTED"}, true},
		{"genai 500", genai.APIError{Code: 500, Message: "internal"}, true},
		{"genai 400", genai.APIError{Code: 400, Message: "invalid argument"}, false},
		{"wrapped genai", fmt.Errorf("gemini: %w", genai.APIError{Code: 503, Status: "UNAVAILABLE"}), true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := isRetryableError(tt.err); got != tt.want {
				t.Errorf("isRetryableError() = %v want %v (err=%v)", got, tt.want, tt.err)
			}
		})
	}
}
