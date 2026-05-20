package transcript

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"aseedo/internal/graph"
)

func TestIsTrivialUtterance(t *testing.T) {
	tests := []struct {
		text string
		want bool
	}{
		// Empty / very short
		{"", true},
		{"   ", true},
		{"a", true},
		{"no", true},

		// Single filler words
		{"ok", true},
		{"um", true},
		{"Um.", true},
		{"UH", true},
		{"yeah", true},
		{"ha", true},

		// 2–3 filler words
		{"um uh", true},
		{"yeah okay right", true},
		{"thank you", true},
		{"Ha ha ha.", true},

		// Short all-filler
		{"okay then no", true},
		{"API gateway", false},

		// Legit architecture commands
		{"um add a service", false},
		{"add a postgres node", false},
		{"let's design a payment system", false},
		{"decompose the payment service", false},
		{"we need a load balancer", false},
		{"clear the board", false},
		{"remove the cache", false},
		{"add Kafka between order and notification", false},
		{"Redis cache between API and DB", false},
		{"let's break it down into payment processor", false},
		{"the payment service calls the database", false},
		{"rename API to Gateway", false},
		{"rearrange the whole board", false},

		// Punctuation-only
		{".", true},
		{"?!", true},

		// ─── Background noise (should be trivial) ───
		// These are real background conversations / TV audio from the logs
		{"Humanism Donna", true},
		{"Big Bangladesh.", true},
		{"Thank you.", true},
		{"Ha ha ha ha ha.", true},
		{"some right over here at water.", true},
		{"and it's also because most of the songs i write are exo and you don't give like i've never seen um", true},
		{"Really? Yes, you know what I mean? I was killing someone that would take somebody out of the restaurant. It's going to be like, oh, okay. It was talking about grandkid.", true},
		{"There's nothing concerning this thing can never be completed on your own question.", true},
		{"We have a question.", true},

		// Ambiguous but short enough to pass (≤3 non-filler)
		{"So I said...", true},
		{"That said...", true},
		{"And, um...", true},

		// Edge cases: tech terms in noise should still pass if signal word present
		{"so the payment processors and database are all under", false},
		{"put the API gateway in front", false},
	}
	for _, tt := range tests {
		if got := IsTrivialUtterance(tt.text); got != tt.want {
			t.Errorf("IsTrivialUtterance(%q) = %v want %v", tt.text, got, tt.want)
		}
	}
}

func TestIsTrivialUtteranceForGraph(t *testing.T) {
	g := graph.Graph{
		Nodes: map[string]graph.Node{
			"n1": {ID: "n1", Name: "Payment Service"},
			"n2": {ID: "n2", Name: "Stripe Coordinator"},
		},
	}
	if !IsTrivialUtterance("we met with the zorbex folks today") {
		t.Fatal("expected trivial without on-board zorbex")
	}
	zg := graph.Graph{Nodes: map[string]graph.Node{"n1": {ID: "n1", Name: "Zorbex Hub"}}}
	if trivial := IsTrivialUtteranceForGraph("we met with the zorbex folks today", zg); trivial {
		t.Fatalf("utterance mentioning on-board zorbex should pass graph gate (signals=%v)", graphVocabularySignals(zg))
	}
	if trivial := IsTrivialUtteranceForGraph("we met with the zorbex folks today", g); !trivial {
		t.Fatalf("zorbex not on this graph; should stay trivial (signals=%v)", graphVocabularySignals(g))
	}
	if !IsTrivialUtteranceForGraph("Humanism Donna", g) {
		t.Fatal("noise should stay trivial even with graph vocab")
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
	q.Feed(context.Background(), func(int64) bool { return true }, Chunk{Text: "add a service please", SessionID: 1, Final: true})
	// Allow debounce window + handler execution
	time.Sleep(1100 * time.Millisecond)
	if atomic.LoadInt32(&calls) != 1 {
		t.Fatalf("handler ran %d times want 1", calls)
	}
	q.Close()
}
