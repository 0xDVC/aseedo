package transcription

import "strings"

// SetVocabulary updates STT keyword bias from the current graph (OpenAI Realtime prompt).
// Moonshine ignores this until a sidecar vocabulary API exists.
func (m *Manager) SetVocabulary(prompt string) {
	prompt = strings.TrimSpace(prompt)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.vocabPrompt = prompt
	if m.openai != nil {
		_ = m.openai.updateVocabulary(prompt)
	}
}
