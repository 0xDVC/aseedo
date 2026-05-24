// Package transcript turns streaming speech transcription chunks into finalized
// utterances and processes them through a serial handler, merging same-session
// backlog after each invocation where possible.
package transcript

import (
	"context"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"aseedo/internal/envconfig"
)

const (
	// maxPartialBytes caps accumulated non-final text to prevent unbounded memory growth
	// if a session never sends a Final chunk.
	maxPartialBytes = 256 << 10 // 256 KiB

	// maxCoalescedBatchRunes caps how much queued text we merge into one handler call
	// (fewer round-trips to slow backends like reasoning LLMs when STT commits many short phrases).
	maxCoalescedBatchRunes = 8000
)

// FeedResult reports what happened to a Feed call.
type FeedResult int

const (
	// FeedRejected means valid(sessionID) was false or ctx was canceled.
	FeedRejected FeedResult = iota
	// FeedPartial means a non-final chunk was buffered.
	FeedPartial
	// FeedSkippedTrivial means a final chunk was dropped by the trivial filter.
	FeedSkippedTrivial
	// FeedQueued means a final chunk was queued for the agent (after debounce).
	FeedQueued
)

// Chunk is one client "transcript" WebSocket message.
type Chunk struct {
	Text      string
	SessionID int64
	Final     bool
}

// Utterance is a full phrase after a final chunk (plus any non-final prefix).
type Utterance struct {
	Text      string
	SessionID int64
}

// Handler runs at most one invocation at a time. While it runs, new finals buffer in queue;
// when it finishes, the worker may merge multiple same-session utterances into one Utterance
// (joined with blank lines) before the next invocation to reduce serial backlog.
// ctx is canceled when TurnQueue.Close() is called so in-flight work (e.g. LLM) aborts promptly.
// Errors returned by the handler are passed to SetOnError (if set); the loop continues regardless.
type Handler func(ctx context.Context, u Utterance) error

// TurnQueue aggregates partial transcript text and dispatches utterances serially,
// coalescing same-session backlog when draining the queue.
type TurnQueue struct {
	mu sync.Mutex
	cv *sync.Cond

	partial strings.Builder
	sessID  int64

	queue       []Utterance
	handler     Handler
	trivial     func(string) bool
	onError     func(error)
	shutdown    bool
	ctx      context.Context
	cancel   context.CancelFunc
}

// NewTurnQueue starts a background worker. parent scopes the worker context (cancel on Close);
// if nil, context.Background() is used. The handler receives a context canceled when Close runs.
func NewTurnQueue(parent context.Context, handler Handler) *TurnQueue {
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithCancel(parent)
	q := &TurnQueue{handler: handler, ctx: ctx, cancel: cancel}
	q.cv = sync.NewCond(&q.mu)
	go q.loop(ctx)
	go func() {
		<-ctx.Done()
		q.cv.Broadcast() // unblock loop Wait after cancel without requiring Close()
	}()
	return q
}

// SetTrivialChecker overrides the default IsTrivialUtterance filter (e.g. graph-aware gating).
// Call before any Feed.
func (q *TurnQueue) SetTrivialChecker(fn func(string) bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.trivial = fn
}

// SetOnError sets an optional callback invoked (on the loop goroutine) when the handler
// returns a non-nil error. It must be called before any Feed.
func (q *TurnQueue) SetOnError(fn func(error)) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.onError = fn
}

// Close cancels the worker context (aborting any in-flight handler), discards queued
// utterances, and stops the loop.
func (q *TurnQueue) Close() {
	q.cancel()
	q.mu.Lock()
	q.shutdown = true
	q.queue = nil
	q.mu.Unlock()
	q.cv.Broadcast()
}

// Feed accepts a chunk if valid(sessionID) returns true under the queue lock.
// If ctx is done, Feed returns FeedRejected immediately; valid is not called.
// valid must be fast and must not call Feed or acquire this queue's mutex elsewhere.
// The handler should still verify session generation if it can race with session.End.
func (q *TurnQueue) Feed(ctx context.Context, valid func(sessionID int64) bool, c Chunk) FeedResult {
	if ctx != nil && ctx.Err() != nil {
		return FeedRejected
	}

	q.mu.Lock()
	defer q.mu.Unlock()

	if !valid(c.SessionID) {
		return FeedRejected
	}

	if c.SessionID != q.sessID && q.partial.Len() > 0 {
		q.partial.Reset()
	}
	q.sessID = c.SessionID

	q.writePartialLocked(c)

	if !c.Final {
		return FeedPartial
	}

	return q.flushFinalLocked(c.SessionID)
}

// writePartialLocked appends c.Text to the partial buffer. If that would exceed maxPartialBytes,
// it clears accumulated text. A non-final chunk is then discarded entirely; a final chunk is
// kept alone (truncated to maxPartialBytes).
func (q *TurnQueue) writePartialLocked(c Chunk) {
	if c.Text == "" {
		return
	}
	if q.partial.Len()+len(c.Text) <= maxPartialBytes {
		q.partial.WriteString(c.Text)
		return
	}
	q.partial.Reset()
	if !c.Final {
		return
	}
	t := c.Text
	if len(t) > maxPartialBytes {
		t = t[:maxPartialBytes]
	}
	q.partial.WriteString(t)
}

// flushFinalLocked turns the partial buffer into at most one queued utterance.
func (q *TurnQueue) flushFinalLocked(sessionID int64) FeedResult {
	utterance := strings.TrimSpace(q.partial.String())
	q.partial.Reset()

	if q.isTrivial(utterance) {
		return FeedSkippedTrivial
	}

	q.queue = append(q.queue, Utterance{Text: utterance, SessionID: sessionID})
	q.cv.Signal()
	return FeedQueued
}

func (q *TurnQueue) isTrivial(s string) bool {
	if q.trivial != nil {
		return q.trivial(s)
	}
	return IsTrivialUtterance(s)
}

func (q *TurnQueue) loop(runCtx context.Context) {
	for {
		u, h, onErr, ok := q.dequeueLocked(runCtx)
		if !ok {
			return
		}
		if h == nil {
			continue
		}
		if err := h(runCtx, u); err != nil && onErr != nil {
			onErr(err)
		}
	}
}

// dequeueLocked waits for an utterance or shutdown, copies handler pointers under lock,
// then releases the mutex. A short debounce window lets rapid STT commits accumulate
// before dispatching to the (slow) LLM handler.
func (q *TurnQueue) dequeueLocked(runCtx context.Context) (u Utterance, h Handler, onErr func(error), ok bool) {
	q.mu.Lock()
	for len(q.queue) == 0 && !q.shutdown && runCtx.Err() == nil {
		q.cv.Wait()
	}
	if q.shutdown || runCtx.Err() != nil {
		q.queue = nil
		q.mu.Unlock()
		return Utterance{}, nil, nil, false
	}
	u = q.queue[0]
	q.queue = q.queue[1:]
	backlog := len(q.queue) > 0
	q.mu.Unlock()

	// Lone commits wait briefly so a follow-up STT line can merge; backlog dispatches immediately.
	if d := envconfig.TranscriptDebounce(); d > 0 && !backlog {
		select {
		case <-time.After(d):
		case <-runCtx.Done():
			return Utterance{}, nil, nil, false
		}
	}

	q.mu.Lock()

	// Merge any further queued items for the same session so bursty STT commits don't
	// each trigger a separate slow model call.
	var merged strings.Builder
	merged.WriteString(u.Text)
	batchRunes := utf8.RuneCountInString(u.Text)
	sep := "\n\n"
	sepRunes := utf8.RuneCountInString(sep)
	for len(q.queue) > 0 && q.queue[0].SessionID == u.SessionID {
		next := q.queue[0].Text
		addRunes := sepRunes + utf8.RuneCountInString(next)
		if batchRunes+addRunes > maxCoalescedBatchRunes {
			break
		}
		q.queue = q.queue[1:]
		merged.WriteString(sep)
		merged.WriteString(next)
		batchRunes += addRunes
	}
	u.Text = merged.String()

	h = q.handler
	onErr = q.onError
	q.mu.Unlock()
	return u, h, onErr, true
}
