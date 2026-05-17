package transcript

import (
	"context"
	"sync/atomic"
	"testing"
	"time"
)

func TestIsTrivialUtterance(t *testing.T) {
	tests := []struct {
		text string
		want bool
	}{
		{"", true},
		{"   ", true},
		{"a", true},
		{"no", true},
		{"ok", true},
		{"hi", true},
		{"um", true},
		{"Um.", true},
		{"UH", true},
		{"yeah", true},
		{"okay then no", false},
		{"um add a service", false},
		{"um uh", true},
		{"yeah okay right", true},
		{"add a postgres node", false},
		{"API gateway", false},
		{".", true},
		{"?!", true},
	}
	for _, tt := range tests {
		if got := IsTrivialUtterance(tt.text); got != tt.want {
			t.Fatalf("IsTrivialUtterance(%q) = %v want %v", tt.text, got, tt.want)
		}
	}
}

func TestTrivialFinalDoesNotInvokeHandler(t *testing.T) {
	var calls int32
	q := NewTurnQueue(context.Background(), func(ctx context.Context, u Utterance) error {
		atomic.AddInt32(&calls, 1)
		return nil
	})
	q.Feed(context.Background(), func(int64) bool { return true }, Chunk{Text: "um", SessionID: 1, Final: true})
	time.Sleep(30 * time.Millisecond)
	if atomic.LoadInt32(&calls) != 0 {
		t.Fatalf("handler ran %d times", calls)
	}
	q.Feed(context.Background(), func(int64) bool { return true }, Chunk{Text: "real request", SessionID: 1, Final: true})
	time.Sleep(50 * time.Millisecond)
	if atomic.LoadInt32(&calls) != 1 {
		t.Fatalf("handler ran %d times want 1", calls)
	}
	q.Close()
}
