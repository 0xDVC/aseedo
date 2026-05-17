package agent

import (
	"strings"
	"testing"
)

func TestUserMessageIncludesEarlierVoiceTurns(t *testing.T) {
	msg := userMessage(`{"nodes":{}}`, "Add an API service.", []string{
		"Today we will be designing a URL shortener.",
	})
	if !strings.Contains(msg, "Earlier voice turns this session") {
		t.Fatalf("missing context header:\n%s", msg)
	}
	if !strings.Contains(msg, "URL shortener") {
		t.Fatal("missing earlier line")
	}
	if !strings.Contains(msg, "Latest utterance") || !strings.Contains(msg, "Add an API service.") {
		t.Fatal("missing latest block")
	}
}

func TestUserMessageNoEarlierSectionWhenEmpty(t *testing.T) {
	msg := userMessage(`{"nodes":{}}`, "Hello", nil)
	if strings.Contains(msg, "Earlier voice turns this session") {
		t.Fatalf("unexpected earlier section:\n%s", msg)
	}
}
