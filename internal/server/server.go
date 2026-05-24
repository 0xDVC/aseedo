package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"aseedo"
	"aseedo/internal/agent"
	"aseedo/internal/audio/capture"
	"aseedo/internal/cost"
	"aseedo/internal/envconfig"
	"aseedo/internal/graph"
	"aseedo/internal/session"
	"aseedo/internal/settings"
	"aseedo/internal/transcript"
	"aseedo/internal/transcription"

	"github.com/gorilla/websocket"
)

const (
	maxWSReadBytes     = 512 << 10
	maxSettingsPutBody = 2 << 20
)

// Options configures a new Server.
type Options struct {
	Addr     string
	Settings *settings.Store
}

// Server is the Phase 0/1 HTTP+WebSocket server embedding the SPA and graph pipeline.
type Server struct {
	http        *http.Server
	addr        string
	settings    *settings.Store
	session     *session.Session
	hub         *hub
	transcriptQ *transcript.TurnQueue
	xcr         *transcription.Manager
	xcrCostMu   sync.Mutex
	lastXcrCost time.Time
	// transcriptionPrewarmOnce starts Moonshine/OpenAI once in the background so the first
	// mic session does not pay full spawn_to_ready on the WebSocket read path (can be 30s+ cold).
	transcriptionPrewarmOnce sync.Once
}

// New returns a Server ready to ListenAndServe.
func New(opts Options) (*Server, error) {
	if opts.Addr == "" {
		opts.Addr = "127.0.0.1:3210"
	}
	if opts.Settings == nil {
		return nil, errors.New("settings store is required")
	}

	s := &Server{
		addr:     opts.Addr,
		settings: opts.Settings,
		session:  session.New(),
		hub:      newHub(),
	}
	s.transcriptQ = transcript.NewTurnQueue(context.Background(), s.onTranscriptUtterance)
	s.transcriptQ.SetTrivialChecker(func(text string) bool {
		return transcript.IsTrivialUtteranceForGraph(text, s.session.DomainGraph())
	})
	s.transcriptQ.SetOnError(func(err error) {
		log.Printf("pipeline: agent turn error: %v", err)
	})

	xcr, err := transcription.NewManager(transcription.Options{
		LoadSettings: s.settings.Load,
		OnPartial: func(t string) {
			if envconfig.Debug() {
				log.Printf("stt: partial len=%d %q", len(t), logClip(t, 160))
			}
			s.hub.broadcast(message{Type: "transcript:partial", Text: t})
		},
		OnCommitted: func(t string) {
			s.enqueueCommittedTranscript(t)
		},
		OnError: func(e string) {
			s.hub.broadcast(message{Type: "error", Message: e})
		},
		OnAudioFrame: func(provider, model, b64 string) {
			s.recordTranscriptionAudio(provider, model, b64)
		},
	})
	if err != nil {
		return nil, err
	}
	s.xcr = xcr
	if envconfig.FastListen() {
		s.startTranscriptionPrewarm()
	}
	spa, err := spaHandler()
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	s.routes(mux, spa)
	s.http = &http.Server{Addr: opts.Addr, Handler: mux}
	return s, nil
}

// PrepareTranscription blocks until the configured STT backend is ready (Moonshine until "ready",
// or OpenAI Realtime connected). cmd/aseedo blocks on this before Listen unless envconfig.FastListen is on.
func (s *Server) PrepareTranscription() error {
	if s.xcr == nil {
		return errors.New("server: transcription manager missing")
	}
	log.Printf("transcription: preparing %q...", s.xcr.Label())
	if err := s.xcr.PrewarmQuiet(); err != nil {
		return err
	}
	log.Printf("transcription: ready engine=%q", s.xcr.Label())
	return nil
}

func (s *Server) startTranscriptionPrewarm() {
	s.transcriptionPrewarmOnce.Do(func() {
		if envconfig.SkipTranscriptionPrewarm() {
			return
		}
		go func() {
			if err := s.xcr.PrewarmQuiet(); err != nil {
				log.Printf("transcription: background prewarm failed: %v", err)
			}
		}()
	})
}

func (s *Server) Addr() string {
	return s.addr
}

func (s *Server) ListenAndServe() error {
	return s.http.ListenAndServe()
}

func (s *Server) Shutdown(ctx context.Context) error {
	if s.transcriptQ != nil {
		s.transcriptQ.Close()
	}
	if s.xcr != nil {
		s.xcr.Close()
	}
	s.hub.close()
	return s.http.Shutdown(ctx)
}

func (s *Server) Handler() http.Handler {
	return s.http.Handler
}

func (s *Server) routes(mux *http.ServeMux, spa http.Handler) {
	mux.HandleFunc("/ws", s.handleWS)
	mux.HandleFunc("/api/config", s.handleConfig)
	mux.HandleFunc("/api/settings", s.handleSettings)
	mux.HandleFunc("/api/audio/devices", s.handleAudioDevices)
	mux.Handle("/", spa)
}

func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w)
		return
	}
	writeJSON(w, map[string]interface{}{
		"settings":            s.settings.Sanitized(),
		"wsPath":              "/ws",
		"mode":                s.session.Mode(),
		"sessionId":           s.session.Token().ID,
		"transcriptionEngine": s.xcr.Label(),
	})
}

func (s *Server) handleAudioDevices(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w)
		return
	}
	writeJSON(w, map[string]interface{}{
		"devices":              capture.ListSidecarDevices(),
		"recommendedVoice":     capture.RecommendedSidecarDevice(),
		"recommendedLoopback":  capture.PreferredLoopbackDevice(),
		"sidecarAvailable":     capture.Available(),
		"captureBackendNote":   sidecarCaptureNote(),
	})
}

func sidecarCaptureNote() string {
	if !capture.Available() {
		return "rebuild aseedo from ./cmd/aseedo for sidecar capture"
	}
	return ""
}

func (s *Server) handleSettings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, s.settings.Sanitized())
	case http.MethodPut:
		body, err := io.ReadAll(io.LimitReader(r.Body, maxSettingsPutBody))
		if err != nil {
			writeError(w, http.StatusBadRequest, "failed to read body")
			return
		}
		sanitized, err := s.settings.SavePatch(body)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if err := s.xcr.Apply(); err != nil {
			log.Printf("transcription apply: %v", err)
		}
		s.hub.broadcast(message{Type: "settings", Settings: sanitized})
		s.hub.broadcast(s.wsConfigMessage(s.session.Token().ID))
		writeJSON(w, map[string]interface{}{"settings": sanitized})
	default:
		methodNotAllowed(w)
	}
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("ws upgrade failed: %v", err)
		return
	}
	conn.SetReadLimit(maxWSReadBytes)
	client := s.hub.add(conn)
	defer s.hub.remove(client)

	s.sendSnapshot(client)
	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return
		}
		s.handleWSMessage(client, raw)
	}
}

func int64Ptr(v int64) *int64 {
	return &v
}

func (s *Server) wsConfigMessage(sessionID int64) message {
	sidecarAvailable := capture.Available()
	rec := "sidecar"
	loopback := strings.TrimSpace(capture.PreferredLoopbackDevice())
	voice := strings.TrimSpace(capture.RecommendedSidecarDevice())
	devices := capture.ListSidecarDevices()
	return message{
		Type:                         "config",
		WSPath:                       "/ws",
		SessionID:                    int64Ptr(sessionID),
		TranscriptionEngine:          s.xcr.Label(),
		AudioCaptureSidecarAvailable: sidecarAvailable,
		RecommendedCaptureMode:       rec,
		RecommendedLoopbackDevice:    loopback,
		RecommendedSidecarDevice:   voice,
		SidecarCaptureDevices:        devices,
	}
}

func (s *Server) publishAgentCost(cfg agent.Config, u agent.ChatUsage) {
	s.session.RecordAgentTurn(cfg.Provider, cfg.Model)
	if u.PromptTokens+u.CompletionTokens+u.CachedTokens+u.ReasoningTokens > 0 {
		s.session.AddAgentUsage(cfg.Provider, cfg.Model, cost.Tokens{
			Input:     u.PromptTokens,
			Cached:    u.CachedTokens,
			Output:    u.CompletionTokens,
			Reasoning: u.ReasoningTokens,
		})
	}
	s.broadcastCost()
}

func (s *Server) broadcastCost() {
	sum := s.session.Cost()
	s.hub.broadcast(message{Type: "cost", Cost: &sum})
}

func (s *Server) noteTranscriptFeed(result transcript.FeedResult, text string, sid int64) {
	switch result {
	case transcript.FeedRejected:
		log.Printf("transcript: rejected (session %d not accepting)", sid)
		return
	case transcript.FeedSkippedTrivial:
		s.session.RecordSTTCommit(true)
		if envconfig.Debug() {
			log.Printf("transcript: skipped trivial (sessionId=%d) text=%q", sid, logClip(text, 120))
		} else {
			log.Printf("transcript: skipped trivial (sessionId=%d)", sid)
		}
	case transcript.FeedQueued:
		s.session.RecordSTTCommit(false)
		log.Printf("transcript: queued for agent (sessionId=%d, debounce=%s)", sid, envconfig.TranscriptDebounce())
	default:
		return
	}
	s.broadcastCost()
}

func (s *Server) onTranscriptUtterance(ctx context.Context, u transcript.Utterance) error {
	if u.Text == "" {
		return nil
	}
	// Belt-and-suspenders: session may have advanced after Feed validated chunks (e.g. stop).
	if !s.session.TranscriptSessionOK(u.SessionID) {
		log.Printf("pipeline: agent turn skipped (stale transcript sessionID %d)", u.SessionID)
		return nil
	}

	agentStatus := func(st string) {
		s.hub.broadcast(message{Type: "agent:status", Status: st})
	}
	defer func() {
		if r := recover(); r != nil {
			log.Printf("pipeline: agent turn panic: %v", r)
			s.hub.broadcast(message{Type: "error", Message: "agent: internal error"})
		}
		agentStatus("idle")
	}()
	agentStatus("thinking")

	defer s.session.AppendVoiceUtterance(u.Text)

	tok := s.session.Token()
	earlierVoice := s.session.VoiceRecentForPrompt()

	cfg, err := agent.ConfigFromSettings(s.settings.Load())
	if err != nil {
		s.hub.broadcast(message{Type: "error", Message: err.Error()})
		log.Printf("pipeline: agent config error: %v", err)
		return err
	}

	if strings.Contains(u.Text, "\n\n") {
		log.Printf("pipeline: agent batch utterance ~%d phrases, %d chars", strings.Count(u.Text, "\n\n")+1, len(u.Text))
	}
	log.Printf("pipeline: agent start provider=%s model=%s utterance=%q", cfg.Provider, cfg.Model, logClip(u.Text, 200))

	g := s.session.DomainGraph()
	cmds, chatUse, err := agent.Run(ctx, cfg, g, u.Text, earlierVoice)
	s.publishAgentCost(cfg, chatUse)
	if err != nil {
		s.hub.broadcast(message{Type: "error", Message: "agent: " + err.Error()})
		log.Printf("pipeline: agent run failed: %v", err)
		return err
	}
	if !s.session.Valid(tok) {
		log.Printf("pipeline: agent result discarded (session token advanced)")
		return nil
	}
	if len(cmds) == 0 {
		log.Printf("pipeline: agent done (0 commands) tokens prompt=%d completion=%d cached=%d",
			chatUse.PromptTokens, chatUse.CompletionTokens, chatUse.CachedTokens)
		return nil
	}

	log.Printf("pipeline: agent parsed %d command(s) tokens in=%d out=%d cached=%d reasoning=%d",
		len(cmds), chatUse.PromptTokens, chatUse.CompletionTokens, chatUse.CachedTokens, chatUse.ReasoningTokens)

	if !s.session.Valid(tok) {
		log.Printf("pipeline: graph update discarded (session token advanced)")
		return nil
	}
	s.applyGraphCommands(cmds, "pipeline")
	return nil
}

func (s *Server) enqueueCommittedTranscript(text string) {
	text = strings.TrimSpace(text)
	if text == "" {
		return
	}
	log.Printf("stt: committed len=%d text=%q", len(text), logClip(text, 240))
	s.hub.broadcast(message{Type: "transcript:committed", Text: text})
	sid := s.session.Token().ID
	result := s.transcriptQ.Feed(context.Background(), s.session.TranscriptSessionOK, transcript.Chunk{
		Text:      text,
		SessionID: sid,
		Final:     true,
	})
	s.noteTranscriptFeed(result, text, sid)
}

func (s *Server) recordTranscriptionAudio(provider, model, b64 string) {
	sec := transcription.AudioSecondsFromBase64PCM16(b64)
	if sec <= 0 {
		return
	}
	s.session.AddTranscriptionAudio(provider, model, sec)
	s.xcrCostMu.Lock()
	defer s.xcrCostMu.Unlock()
	if time.Since(s.lastXcrCost) < time.Second {
		return
	}
	s.lastXcrCost = time.Now()
	s.broadcastCost()
}

func (s *Server) sendSnapshot(c *client) {
	sid := s.session.Token().ID
	c.send(s.wsConfigMessage(sid))
	c.send(message{Type: "settings", Settings: s.settings.Sanitized()})
	c.send(message{Type: "agent:status", Status: "idle"})
	c.send(message{Type: "mode", Mode: string(s.session.Mode())})
	flow, costSummary := s.session.Snapshot()
	c.send(message{Type: "cost", Cost: &costSummary})
	c.send(message{Type: "graph:update", Graph: &flow})
	s.syncTranscriptionVocabulary()
}

func (s *Server) handleWSMessage(c *client, raw []byte) {
	var head struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(raw, &head); err != nil {
		c.send(message{Type: "error", Message: "invalid JSON message"})
		return
	}

	switch head.Type {
	case "audio:start":
		var p struct {
			SessionID   string `json:"sessionId"`
			CaptureMode string `json:"captureMode"`
			DeviceID    string `json:"deviceId"`
		}
		_ = json.Unmarshal(raw, &p)
		if s.session.Mode() != session.Live || p.SessionID == "" {
			return
		}
		c.stopAudioCapture()
		mode := strings.TrimSpace(p.CaptureMode)
		if mode == "" {
			mode = "sidecar"
		}
		c.audioSessionID = p.SessionID
		c.audioCaptureMode = mode
		log.Printf("ws: audio:start sessionId=%s captureMode=%s engine=%s", p.SessionID, mode, s.xcr.Label())

		if mode == "sidecar" {
			cap, err := capture.Start(p.DeviceID, capture.Callbacks{
				OnFrame: func(b64 string) {
					if s.session.Mode() != session.Live {
						return
					}
					s.xcr.SendAudio(b64)
				},
				OnError: func(msg string) {
					c.send(message{Type: "error", Message: "audio: " + msg})
				},
			})
			if err != nil {
				c.audioSessionID = ""
				c.audioCaptureMode = ""
				c.send(message{Type: "error", Message: "audio: " + err.Error()})
				log.Printf("ws: audio sidecar start failed: %v", err)
				return
			}
			c.audioCapture = cap
		}

		go func() {
			if err := s.xcr.EnsureReady(); err != nil {
				log.Printf("transcription: prewarm failed: %v", err)
			}
		}()
	case "audio":
		var p struct {
			SessionID string `json:"sessionId"`
			Audio     string `json:"audio"`
		}
		_ = json.Unmarshal(raw, &p)
		if s.session.Mode() != session.Live {
			return
		}
		if p.SessionID != c.audioSessionID {
			return
		}
		if c.audioCaptureMode == "sidecar" {
			return
		}
		s.xcr.SendAudio(p.Audio)
	case "stop":
		var p struct {
			SessionID string `json:"sessionId"`
		}
		_ = json.Unmarshal(raw, &p)
		if p.SessionID != c.audioSessionID {
			return
		}
		c.stopAudioCapture()
		s.xcr.Stop()
		c.audioSessionID = ""
		c.audioCaptureMode = ""
		log.Printf("ws: stop mic — session ended, new sessionId pending in config broadcast")
		tok := s.session.End()
		s.hub.broadcast(s.wsConfigMessage(tok.ID))
		flow, costSum := s.session.Snapshot()
		s.hub.broadcast(message{Type: "graph:update", Graph: &flow})
		s.hub.broadcast(message{Type: "cost", Cost: &costSum})
		s.syncTranscriptionVocabulary()
	case "settings:update":
		var msg message
		if err := json.Unmarshal(raw, &msg); err != nil {
			c.send(message{Type: "error", Message: "invalid JSON message"})
			return
		}
		if len(msg.Patch) == 0 {
			c.send(message{Type: "error", Message: "settings:update requires patch"})
			return
		}
		sanitized, err := s.settings.SavePatch(msg.Patch)
		if err != nil {
			c.send(message{Type: "error", Message: "failed to apply settings: " + err.Error()})
			return
		}
		if err := s.xcr.Apply(); err != nil {
			log.Printf("transcription apply: %v", err)
		}
		s.hub.broadcast(message{Type: "settings", Settings: sanitized})
		s.hub.broadcast(s.wsConfigMessage(s.session.Token().ID))
	case "graph:patch", "graph:command":
		var p struct {
			Commands []graph.Command `json:"commands"`
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			c.send(message{Type: "error", Message: "invalid " + head.Type + " JSON"})
			return
		}
		if len(p.Commands) == 0 {
			return
		}
		if !s.applyGraphCommands(p.Commands, "ws:"+head.Type) {
			return
		}
	case "transcript":
		var p struct {
			Text      string `json:"text"`
			SessionID *int64 `json:"sessionId"`
			Final     *bool  `json:"final"`
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			c.send(message{Type: "error", Message: "invalid JSON message"})
			return
		}
		text := strings.TrimSpace(p.Text)
		if text == "" {
			c.send(message{Type: "error", Message: "transcript requires non-empty text"})
			return
		}
		// Phase 1 harness: only committed utterances run the agent. Omitted `final` defaults true (CI convenience).
		if p.Final != nil && !*p.Final {
			return
		}
		var tSid int64
		if p.SessionID != nil {
			tSid = *p.SessionID
		}
		result := s.transcriptQ.Feed(context.Background(), s.session.TranscriptSessionOK, transcript.Chunk{
			Text:      text,
			SessionID: tSid,
			Final:     true,
		})
		s.noteTranscriptFeed(result, text, tSid)
	case "graph:resolve":
		var p struct {
			CorrelationID string `json:"correlationId"`
			ChosenNodeID  string `json:"chosenNodeId"`
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			c.send(message{Type: "error", Message: "invalid graph:resolve JSON"})
			return
		}
		if strings.TrimSpace(p.CorrelationID) == "" || strings.TrimSpace(p.ChosenNodeID) == "" {
			c.send(message{Type: "error", Message: "graph:resolve requires correlationId and chosenNodeId"})
			return
		}
		res, err := s.session.ResolveClarification(p.CorrelationID, p.ChosenNodeID)
		if err != nil {
			var amb *graph.AmbiguousRefError
			if errors.As(err, &amb) {
				pending, ok := s.session.PendingClarification()
				if ok {
					s.hub.broadcast(message{
						Type:          "graph:ambiguous",
						Ref:           amb.Ref,
						Reason:        "name_resolution",
						CorrelationID: pending.CorrelationID,
						Candidates:    pending.Candidates,
					})
					return
				}
			}
			c.send(message{Type: "error", Message: "graph: " + err.Error()})
			log.Printf("ws: graph:resolve failed: %v", err)
			return
		}
		fg := res.Graph
		s.hub.broadcast(message{Type: "graph:update", Graph: &fg})
		s.syncTranscriptionVocabulary()
		log.Printf("ws: graph:resolve applied nodes=%d edges=%d", len(fg.Nodes), len(fg.Edges))
	case "graph:undo":
		s.applyUndoRedo(true, "ws:graph:undo")
	case "graph:redo":
		s.applyUndoRedo(false, "ws:graph:redo")
	case "mode:set":
		log.Printf("phase0 stub ignored ws type %q", head.Type)
	default:
		log.Printf("unknown ws type %q", head.Type)
		c.send(message{Type: "error", Message: "unknown message type: " + head.Type})
	}
}

func spaHandler() (http.Handler, error) {
	sub, err := fs.Sub(aseedo.Assets, "dist")
	if err != nil {
		return nil, err
	}
	entries, err := fs.ReadDir(sub, ".")
	if err != nil {
		return nil, err
	}
	if len(entries) == 0 {
		return nil, errors.New("embedded dist is empty")
	}
	files := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p == "" {
			http.ServeFileFS(w, r, sub, "index.html")
			return
		}
		if _, err := fs.Stat(sub, p); err == nil {
			files.ServeHTTP(w, r)
			return
		}
		http.ServeFileFS(w, r, sub, "index.html")
	}), nil
}

func writeJSON(w http.ResponseWriter, value interface{}) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("write json: %v", err)
	}
}

func writeError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func methodNotAllowed(w http.ResponseWriter) {
	writeError(w, http.StatusMethodNotAllowed, "method not allowed")
}

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		return host == "127.0.0.1" || host == "localhost" || host == "::1" || strings.HasPrefix(host, "127.")
	},
}

type hub struct {
	mu      sync.Mutex
	clients map[*client]struct{}
}

type client struct {
	conn *websocket.Conn
	mu   sync.Mutex // guards WebSocket writes only (send)

	// audioSessionID and audioCaptureMode are set/read exclusively from the per-client
	// WS read goroutine (handleWSMessage). audioCapture is started/stopped from that loop;
	// its OnFrame callback may run on another goroutine.
	audioSessionID   string
	audioCaptureMode string
	audioCapture     *capture.Sidecar
}

func (c *client) stopAudioCapture() {
	if c.audioCapture != nil {
		_ = c.audioCapture.Stop()
		_ = c.audioCapture.Close()
		c.audioCapture = nil
	}
}

func newHub() *hub {
	return &hub{clients: make(map[*client]struct{})}
}

func (h *hub) add(conn *websocket.Conn) *client {
	h.mu.Lock()
	defer h.mu.Unlock()
	c := &client{conn: conn}
	h.clients[c] = struct{}{}
	return c
}

func (h *hub) remove(c *client) {
	c.stopAudioCapture()
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.clients, c)
	_ = c.conn.Close()
}

func (h *hub) snapshotClients() []*client {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]*client, 0, len(h.clients))
	for c := range h.clients {
		out = append(out, c)
	}
	return out
}

func (h *hub) close() {
	for _, c := range h.snapshotClients() {
		_ = c.conn.Close()
	}
}

func (h *hub) broadcast(msg message) {
	for _, c := range h.snapshotClients() {
		c.send(msg)
	}
}

func (c *client) send(msg message) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.conn.WriteJSON(msg); err != nil {
		log.Printf("ws write failed: %v", err)
	}
}
