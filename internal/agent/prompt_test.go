package agent

import (
	"strings"
	"testing"
)

func TestUserMessageIncludesEarlierVoiceTurns(t *testing.T) {
	msg := userMessage(`{"nodes":{}}`, "Add an API service.", "", "", "", []string{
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
	msg := userMessage(`{"nodes":{}}`, "Hello", "", "", "", nil)
	if strings.Contains(msg, "Earlier voice turns this session") {
		t.Fatalf("unexpected earlier section:\n%s", msg)
	}
}

func TestUserMessageIncludesContext(t *testing.T) {
	msg := userMessage(`{"nodes":{}}`, "Add a database.", "Uber Eats", "food delivery platform", "", nil)
	if !strings.Contains(msg, "Design context: Uber Eats (food delivery platform)") {
		t.Fatalf("missing context line:\n%s", msg)
	}
	if !strings.Contains(msg, "Filter all speech through this context") {
		t.Fatal("missing filter instruction")
	}
}

func TestUserMessageNoContextWhenEmpty(t *testing.T) {
	msg := userMessage(`{"nodes":{}}`, "Hello", "", "", "", nil)
	if strings.Contains(msg, "Design context") {
		t.Fatalf("unexpected context section:\n%s", msg)
	}
}

func TestUserMessageIncludesContextDescription(t *testing.T) {
	msg := userMessage(
		`{"nodes":{}}`,
		"Add a cache.",
		"Reverse Proxy",
		"web infrastructure",
		"Series on building nginx-style routing from scratch",
		nil,
	)
	if !strings.Contains(msg, "Context notes: Series on building nginx") {
		t.Fatalf("missing description:\n%s", msg)
	}
}
