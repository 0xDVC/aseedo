package cost

import "testing"

func TestTrackerAccumulatesAgentTokens(t *testing.T) {
	tr := New()
	tr.AddAgentUsage("openai", "gpt-5", Tokens{Input: 10, Output: 4, Cached: 2, Reasoning: 1})
	s := tr.Summary()
	if s.Agent.Provider != "openai" || s.Agent.Model != "gpt-5" {
		t.Fatalf("provider/model: %+v", s.Agent)
	}
	if s.Agent.Tokens.Input != 10 || s.Agent.Tokens.Output != 4 || s.Agent.Tokens.Cached != 2 || s.Agent.Tokens.Reasoning != 1 {
		t.Fatalf("first add tokens: %+v", s.Agent.Tokens)
	}
	tr.AddAgentUsage("", "", Tokens{Input: 3, Output: 1})
	s = tr.Summary()
	if s.Agent.Tokens.Input != 13 || s.Agent.Tokens.Output != 5 {
		t.Fatalf("cumulative tokens: %+v", s.Agent.Tokens)
	}
}

func TestTrackerReset(t *testing.T) {
	tr := New()
	tr.AddAgentUsage("openai", "gpt-5", Tokens{Input: 10, Output: 4})
	tr.AddTranscriptionAudio("moonshine", "medium", 2)
	tr.Reset()
	s := tr.Summary()
	if s.Agent.Tokens.Input != 0 || s.Transcription.Seconds != 0 {
		t.Fatalf("after reset: %+v", s)
	}
	if s.Transcription.Reason != "idle" {
		t.Fatalf("transcription reason after reset = %q, want idle", s.Transcription.Reason)
	}
}

func TestTrackerPipelineStats(t *testing.T) {
	tr := New()
	tr.RecordSTTCommit(true)
	tr.RecordSTTCommit(false)
	tr.RecordAgentTurn("gemini", "gemini-2.5-flash")
	s := tr.Summary()
	if s.Pipeline.STTCommits != 2 || s.Pipeline.SkippedTrivial != 1 || s.Pipeline.AgentTurns != 1 {
		t.Fatalf("pipeline: %+v", s.Pipeline)
	}
	tr.Reset()
	s = tr.Summary()
	if s.Pipeline.STTCommits != 0 || s.Pipeline.AgentTurns != 0 {
		t.Fatalf("after reset pipeline: %+v", s.Pipeline)
	}
}

func TestTranscriptionAudioAccumulates(t *testing.T) {
	tr := New()
	tr.AddTranscriptionAudio("moonshine", "medium", 1.5)
	tr.AddTranscriptionAudio("moonshine", "medium", 0.5)
	s := tr.Summary()
	if s.Transcription.Seconds != 2 || s.Transcription.Provider != "moonshine" {
		t.Fatalf("%+v", s.Transcription)
	}
	if s.Transcription.Reason != "local" {
		t.Fatalf("transcription reason = %q, want local", s.Transcription.Reason)
	}
}
