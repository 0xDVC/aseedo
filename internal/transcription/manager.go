package transcription

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"

	"aseedo/internal/settings"
)

// Options wires the manager into the server (broadcasts, queue, cost).
type Options struct {
	LoadSettings func() settings.Settings

	OnPartial    func(text string)
	OnCommitted  func(text string)
	OnError      func(text string)
	OnAudioFrame func(provider, model, audioB64 string)
}

// Manager multiplexes one active transcription backend (Moonshine or OpenAI Realtime).
// Moonshine starts lazily on first SendAudio so server.New does not require the binary.
type Manager struct {
	opts Options

	mu          sync.Mutex
	label       string
	provider    string
	model       string
	vocabPrompt string
	moon        *moonshineProcess
	openai      *openAIRealtime
}

// NewManager returns a manager; Moonshine spawns on first SendAudio when provider is moonshine.
func NewManager(opts Options) (*Manager, error) {
	if opts.LoadSettings == nil {
		return nil, errors.New("transcription: LoadSettings is required")
	}
	m := &Manager{opts: opts}
	m.applyLocked()
	return m, nil
}

func describe(st settings.Settings) (label, provider, model string) {
	provider = strings.TrimSpace(st.Transcription.Provider)
	if provider == "" {
		provider = "moonshine"
	}
	switch provider {
	case "openai":
		model = strings.TrimSpace(st.Transcription.OpenAI.Model)
		if model == "" {
			model = "gpt-realtime-whisper"
		}
		return fmt.Sprintf("OpenAI %s", model), provider, model
	default:
		model = strings.TrimSpace(st.Transcription.Moonshine.Model)
		if model == "" {
			model = "medium"
		}
		return fmt.Sprintf("Moonshine %s", model), "moonshine", model
	}
}

func (m *Manager) applyLocked() {
	st := m.opts.LoadSettings()
	m.label, m.provider, m.model = describe(st)
}

// Apply reloads provider/model from settings and restarts the sidecar on next SendAudio.
func (m *Manager) Apply() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	oldLabel := m.label
	m.applyLocked()
	if m.label != oldLabel {
		m.closeBackendLocked()
	}
	return nil
}

func (m *Manager) closeBackendLocked() {
	if m.moon != nil {
		_ = m.moon.Close()
		m.moon = nil
	}
	if m.openai != nil {
		_ = m.openai.Close()
		m.openai = nil
	}
}

// Label is the user-facing transcription engine string (e.g. for config snapshots).
func (m *Manager) Label() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.label
}

// EnsureReady starts the active transcription backend if it is not running yet (Moonshine
// spawn until ready, or OpenAI Realtime connect). Use from a background goroutine — not
// from the WebSocket read loop — because it can take many seconds on cold start.
func (m *Manager) EnsureReady() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.ensureBackendReadyLocked(true)
}

// PrewarmQuiet is like EnsureReady but does not call OnError (avoids broadcasting to every
// WebSocket client when speculative startup prewarm fails, e.g. Moonshine not installed).
func (m *Manager) PrewarmQuiet() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.ensureBackendReadyLocked(false)
}

func (m *Manager) ensureBackendReadyLocked(emitErr bool) error {
	var err error
	switch m.provider {
	case "openai":
		err = m.ensureOpenAILocked()
	default:
		err = m.ensureMoonshineLocked()
	}
	if emitErr {
		m.emitErrLocked(err)
	}
	return err
}

// SendAudio forwards base64 pcm16le mono frames (24 kHz).
func (m *Manager) SendAudio(base64PCM string) {
	if m.opts.OnAudioFrame != nil {
		m.mu.Lock()
		p, model := m.provider, m.model
		m.mu.Unlock()
		m.opts.OnAudioFrame(p, model, base64PCM)
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	var err error
	switch m.provider {
	case "openai":
		if err = m.ensureOpenAILocked(); err != nil {
			break
		}
		err = m.openai.SendAudio(base64PCM)
	default:
		if err = m.ensureMoonshineLocked(); err != nil {
			break
		}
		err = m.moon.SendAudio(base64PCM)
	}
	m.emitErrLocked(err)
}

func (m *Manager) emitErrLocked(err error) {
	if err != nil && m.opts.OnError != nil {
		m.opts.OnError(err.Error())
	}
}

func (m *Manager) ensureOpenAILocked() error {
	if m.openai != nil {
		return nil
	}
	st := m.opts.LoadSettings()
	key := strings.TrimSpace(st.APIKeys.OpenAI)
	if key == "" {
		key = strings.TrimSpace(os.Getenv("OPENAI_API_KEY"))
	}
	if key == "" {
		return errors.New("openai realtime: set apiKeys.openai in settings or OPENAI_API_KEY")
	}
	model := m.model
	ar, err := newOpenAIRealtime(context.Background(), key, model, m.vocabPrompt, openAIRTCb{
		OnPartial:   m.opts.OnPartial,
		OnCommitted: m.opts.OnCommitted,
		OnError:     m.opts.OnError,
	})
	if err != nil {
		return err
	}
	m.openai = ar
	return nil
}

func (m *Manager) ensureMoonshineLocked() error {
	if m.moon != nil {
		return nil
	}
	cb := moonshineCallbacks{
		onPartial:    m.opts.OnPartial,
		onCommitted:  m.opts.OnCommitted,
		onSidecarErr: m.opts.OnError,
	}
	moon, err := startMoonshine(m.model, cb)
	if err != nil {
		return err
	}
	m.moon = moon
	return nil
}

// Stop sends the JSON stop line to the Moonshine sidecar (protocol port).
func (m *Manager) Stop() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.moon != nil {
		_ = m.moon.Stop()
	}
	if m.openai != nil {
		m.openai.Stop()
	}
}

// Close kills the sidecar; call on server shutdown.
func (m *Manager) Close() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.closeBackendLocked()
}
