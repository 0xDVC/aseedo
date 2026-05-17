package transcription

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"aseedo/internal/strutil"

	"github.com/gorilla/websocket"
)

// Direct port: OpenAI Realtime API transcription WebSocket client.
const (
	openAIRealtimeURL       = "wss://api.openai.com/v1/realtime?intent=transcription"
	defaultOpenAIDeltaQuiet = 1000 * time.Millisecond
	openAIHandshakeTimeout  = 30 * time.Second
	openAIReadTimeout       = 120 * time.Second // reset on each message
)

// Models that do not accept transcription session prompt.
var openAIModelsWithoutPromptSupport = map[string]struct{}{
	"gpt-realtime-whisper": {},
}

type openAIRealtime struct {
	apiKey string
	model  string

	onPartial   func(text string)
	onCommitted func(text string)
	onError     func(text string)

	deltaQuiet time.Duration

	mu      sync.Mutex
	writeMu sync.Mutex
	conn    *websocket.Conn

	configured          bool
	pendingAudio        []string
	partialText         string
	lastQueued          string
	bufferedSinceCommit bool
	vocabPrompt         string

	quietMu    sync.Mutex
	quietTimer *time.Timer
}

type openAIRTCb struct {
	OnPartial    func(text string)
	OnCommitted  func(text string)
	OnError      func(text string)
	DeltaQuietMs int
}

// newOpenAIRealtime dials OpenAI Realtime (transcription intent) and blocks until the session is configured.
func newOpenAIRealtime(ctx context.Context, apiKey, model, vocabularyPrompt string, cb openAIRTCb) (*openAIRealtime, error) {
	apiKey = strings.TrimSpace(apiKey)
	if apiKey == "" {
		return nil, errors.New("openai realtime: API key is empty")
	}
	if strings.TrimSpace(model) == "" {
		model = "gpt-realtime-whisper"
	}
	dq := time.Duration(cb.DeltaQuietMs) * time.Millisecond
	if cb.DeltaQuietMs <= 0 {
		dq = defaultOpenAIDeltaQuiet
	}

	o := &openAIRealtime{
		apiKey:      apiKey,
		model:       model,
		vocabPrompt: strings.TrimSpace(vocabularyPrompt),
		onPartial:   cb.OnPartial,
		onCommitted: cb.OnCommitted,
		onError:     cb.OnError,
		deltaQuiet:  dq,
	}

	dialer := websocket.Dialer{
		HandshakeTimeout: openAIHandshakeTimeout,
	}
	header := http.Header{}
	header.Set("Authorization", "Bearer "+apiKey)

	conn, _, err := dialer.DialContext(ctx, openAIRealtimeURL, header)
	if err != nil {
		return nil, err
	}
	o.conn = conn

	if err := o.writeJSON(buildOpenAISessionUpdate(o.model, o.vocabPrompt, false)); err != nil {
		_ = conn.Close()
		return nil, err
	}

	ready := make(chan error, 1)
	var handshakeOnce sync.Once
	signalHandshake := func(err error) {
		handshakeOnce.Do(func() {
			select {
			case ready <- err:
			default:
			}
		})
	}
	go o.readLoop(signalHandshake)

	select {
	case err := <-ready:
		if err != nil {
			_ = o.Close()
			return nil, err
		}
	case <-time.After(45 * time.Second):
		_ = o.Close()
		return nil, errors.New("openai realtime: timeout waiting for session")
	case <-ctx.Done():
		_ = o.Close()
		return nil, ctx.Err()
	}

	o.mu.Lock()
	o.configured = true
	pending := o.pendingAudio
	o.pendingAudio = nil
	o.mu.Unlock()

	for _, a := range pending {
		if a != "" {
			_ = o.sendAppend(a)
		}
	}

	return o, nil
}

func (o *openAIRealtime) updateVocabulary(prompt string) error {
	o.mu.Lock()
	o.vocabPrompt = prompt
	configured := o.configured
	model := o.model
	o.mu.Unlock()
	if !configured {
		return nil
	}
	return o.writeJSON(buildOpenAISessionUpdate(model, prompt, false))
}

func buildOpenAISessionUpdate(model, vocabularyPrompt string, includeEmptyPrompt bool) map[string]any {
	transcription := map[string]any{"model": model}
	if _, skip := openAIModelsWithoutPromptSupport[model]; !skip {
		if vocabularyPrompt != "" {
			transcription["prompt"] = vocabularyPrompt
		} else if includeEmptyPrompt {
			transcription["prompt"] = ""
		}
	}
	return map[string]any{
		"type": "session.update",
		"session": map[string]any{
			"type": "transcription",
			"audio": map[string]any{
				"input": map[string]any{
					"format":        map[string]any{"type": "audio/pcm", "rate": 24000},
					"transcription": transcription,
				},
			},
		},
	}
}

func (o *openAIRealtime) writeJSON(v any) error {
	o.writeMu.Lock()
	defer o.writeMu.Unlock()
	if o.conn == nil {
		return errors.New("openai realtime: connection closed")
	}
	return o.conn.WriteJSON(v)
}

func (o *openAIRealtime) readLoop(signalHandshake func(error)) {
	for {
		o.mu.Lock()
		conn := o.conn
		o.mu.Unlock()
		if conn == nil {
			return
		}

		_ = conn.SetReadDeadline(time.Now().Add(openAIReadTimeout))
		_, data, err := conn.ReadMessage()
		if err != nil {
			signalHandshake(err)
			o.fireError(err.Error())
			return
		}

		var wrap struct {
			Type       string `json:"type"`
			Delta      string `json:"delta"`
			Transcript string `json:"transcript"`
			Error      *struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal(data, &wrap); err != nil {
			if o.onError != nil {
				o.onError("Invalid OpenAI realtime message: " + strutil.TruncateBytes(string(data), 200))
			}
			continue
		}

		switch wrap.Type {
		case "transcription_session.created", "transcription_session.updated",
			"session.created", "session.updated":
			signalHandshake(nil)

		case "conversation.item.input_audio_transcription.delta":
			o.mu.Lock()
			o.partialText += wrap.Delta
			next := o.partialText
			o.mu.Unlock()
			if o.onPartial != nil {
				o.onPartial(next)
			}
			if strings.TrimSpace(next) != "" {
				o.scheduleDeltaQuietFlush()
			}

		case "conversation.item.input_audio_transcription.completed":
			o.mu.Lock()
			o.bufferedSinceCommit = false
			fallback := strings.TrimSpace(wrap.Transcript)
			if strings.TrimSpace(o.partialText) == "" && fallback != "" && fallback != o.lastQueued {
				o.partialText = fallback
			}
			o.mu.Unlock()
			o.flushPartialAsTurn()

		case "input_audio_buffer.committed":
			o.mu.Lock()
			o.bufferedSinceCommit = false
			o.mu.Unlock()

		case "error":
			if wrap.Error != nil && wrap.Error.Code == "input_audio_buffer_commit_empty" {
				continue
			}
			msg := "OpenAI realtime error"
			if wrap.Error != nil && wrap.Error.Message != "" {
				msg = wrap.Error.Message
			}
			signalHandshake(errors.New(msg))
			if o.onError != nil {
				o.onError(msg)
			}
		}
	}
}

func (o *openAIRealtime) sendInputAudioCommitAndClearBuffered() {
	_ = o.writeJSON(map[string]any{"type": "input_audio_buffer.commit"})
	o.mu.Lock()
	o.bufferedSinceCommit = false
	o.mu.Unlock()
}

func (o *openAIRealtime) scheduleDeltaQuietFlush() {
	o.quietMu.Lock()
	defer o.quietMu.Unlock()
	if o.quietTimer != nil {
		o.quietTimer.Stop()
	}
	o.quietTimer = time.AfterFunc(o.deltaQuiet, func() {
		o.flushPartialAsTurn()
	})
}

func (o *openAIRealtime) cancelQuietTimer() {
	o.quietMu.Lock()
	defer o.quietMu.Unlock()
	if o.quietTimer != nil {
		o.quietTimer.Stop()
		o.quietTimer = nil
	}
}

func (o *openAIRealtime) flushPartialAsTurn() {
	o.cancelQuietTimer()

	o.mu.Lock()
	text := strings.TrimSpace(o.partialText)
	if text == "" {
		o.mu.Unlock()
		return
	}
	o.partialText = ""
	o.lastQueued = text
	shouldCommit := o.bufferedSinceCommit
	connOpen := o.conn != nil && o.configured
	o.mu.Unlock()

	if o.onCommitted != nil {
		o.onCommitted(text)
	}

	if shouldCommit && connOpen {
		o.sendInputAudioCommitAndClearBuffered()
	}
}

func (o *openAIRealtime) fireError(msg string) {
	if o.onError != nil {
		o.onError(msg)
	}
}

func (o *openAIRealtime) sendAppend(audioB64 string) error {
	o.mu.Lock()
	o.bufferedSinceCommit = true
	o.mu.Unlock()
	return o.writeJSON(map[string]any{
		"type":  "input_audio_buffer.append",
		"audio": audioB64,
	})
}

// SendAudio sends one base64 pcm16le chunk (24 kHz mono). Direct port of sidecar framing.
func (o *openAIRealtime) SendAudio(audioB64 string) error {
	if audioB64 == "" {
		return nil
	}
	o.mu.Lock()
	if !o.configured {
		o.pendingAudio = append(o.pendingAudio, audioB64)
		o.bufferedSinceCommit = true
		o.mu.Unlock()
		return nil
	}
	o.mu.Unlock()
	return o.sendAppend(audioB64)
}

// Stop flushes partial text as a turn and commits the audio buffer when needed. Direct port.
func (o *openAIRealtime) Stop() {
	o.flushPartialAsTurn()
	o.mu.Lock()
	needCommit := o.bufferedSinceCommit
	o.mu.Unlock()
	if needCommit {
		o.sendInputAudioCommitAndClearBuffered()
	}
}

// Close shuts down the WebSocket.
func (o *openAIRealtime) Close() error {
	o.cancelQuietTimer()
	o.mu.Lock()
	c := o.conn
	o.conn = nil
	o.configured = false
	o.mu.Unlock()
	o.writeMu.Lock()
	defer o.writeMu.Unlock()
	if c != nil {
		return c.Close()
	}
	return nil
}
