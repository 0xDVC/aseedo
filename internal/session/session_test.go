package session

import (
	"strings"
	"testing"
	"unicode/utf8"

	"aseedo/internal/cost"
	"aseedo/internal/graph"
)

func TestTokenStableUntilEnd(t *testing.T) {
	s := New()
	a := s.Token()
	b := s.Token()
	if a != b {
		t.Fatalf("Token() should match until session generation bumps: %v vs %v", a, b)
	}
}

func TestValidRejectsWrongGeneration(t *testing.T) {
	s := New()
	if s.Valid(Token{ID: 999, Active: true}) {
		t.Fatal("wrong id should not validate")
	}
	tok := s.End()
	if s.Valid(Token{ID: 1, Active: true}) {
		t.Fatal("obsolete generation should not validate")
	}
	if !s.Valid(tok) {
		t.Fatal("current token from End should validate")
	}
}

func TestTokenEndAndValid(t *testing.T) {
	s := New()
	t1 := s.Token()
	if t1.ID != 1 || !t1.Active {
		t.Fatalf("initial token %+v", t1)
	}
	t2 := s.End()
	if t2.ID != 2 || !t2.Active {
		t.Fatalf("after End %+v", t2)
	}
	if s.Valid(t1) {
		t.Fatal("old token should be invalid")
	}
	if !s.Valid(t2) {
		t.Fatal("current token should be valid")
	}
}

func TestEndResetsCost(t *testing.T) {
	s := New()
	s.AddAgentUsage("openai", "gpt-5", cost.Tokens{Input: 12, Output: 3})
	s.AddTranscriptionAudio("moonshine", "medium", 1.5)
	if s.Cost().Agent.Tokens.Input == 0 {
		t.Fatal("expected usage before End")
	}
	s.End()
	if s.Cost().Agent.Tokens.Input != 0 || s.Cost().Transcription.Seconds != 0 {
		t.Fatalf("cost after End: %+v", s.Cost())
	}
}

func TestTranscriptSessionOK(t *testing.T) {
	s := New()
	if !s.TranscriptSessionOK(1) {
		t.Fatal("expected session 1 ok")
	}
	s.End()
	if s.TranscriptSessionOK(1) {
		t.Fatal("stale id should fail")
	}
	if !s.TranscriptSessionOK(2) {
		t.Fatal("expected session 2 ok")
	}
}

func TestDomainGraphClone(t *testing.T) {
	s := New()
	g := s.DomainGraph()
	if len(g.Nodes) != 0 {
		t.Fatalf("expected empty graph, got %d nodes", len(g.Nodes))
	}
	g.Nodes["evil"] = graph.Node{ID: "evil", Name: "Evil", Type: graph.NodeService}
	g2 := s.DomainGraph()
	if _, ok := g2.Nodes["evil"]; ok {
		t.Fatal("DomainGraph should return independent clone")
	}
}

func TestVoiceRecentFIFOAndEndClears(t *testing.T) {
	s := New()
	for i := 0; i < maxVoiceRecentLines+6; i++ {
		s.AppendVoiceUtterance(strings.Repeat("x", i+1))
	}
	r := s.VoiceRecentForPrompt()
	if len(r) != maxVoiceRecentLines {
		t.Fatalf("want %d lines, got %d", maxVoiceRecentLines, len(r))
	}
	if r[0] != strings.Repeat("x", 7) {
		t.Fatalf("expected oldest kept to be 7 x's, got %q (len %d)", r[0], len(r[0]))
	}
	s.End()
	if len(s.VoiceRecentForPrompt()) != 0 {
		t.Fatal("End should clear voice recent")
	}
}

func TestAppendVoiceUtteranceTrimsAndSkipsEmpty(t *testing.T) {
	s := New()
	s.AppendVoiceUtterance("   ")
	if len(s.VoiceRecentForPrompt()) != 0 {
		t.Fatal("expected empty skip")
	}
	long := strings.Repeat("a", maxVoiceLineRunes+50)
	s.AppendVoiceUtterance(long)
	r := s.VoiceRecentForPrompt()
	if len(r) != 1 {
		t.Fatal(r)
	}
	if utf8.RuneCountInString(r[0]) != maxVoiceLineRunes+len([]rune(voiceRecentTruncMark)) {
		t.Fatalf("length %d", utf8.RuneCountInString(r[0]))
	}
	if !strings.HasSuffix(r[0], voiceRecentTruncMark) {
		t.Fatal("expected trunc mark")
	}
}
