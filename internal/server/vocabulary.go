package server

import (
	"sort"
	"strings"
	"unicode/utf8"

	"aseedo/internal/graph"
)

const maxVocabNames = 48
const maxVocabRunes = 480

// vocabularyPromptFromGraph builds an OpenAI Realtime transcription bias string from node names.
func vocabularyPromptFromGraph(g graph.Graph) string {
	if len(g.Nodes) == 0 {
		return ""
	}
	names := make([]string, 0, len(g.Nodes))
	seen := make(map[string]struct{}, len(g.Nodes))
	for _, n := range g.Nodes {
		name := strings.TrimSpace(n.Name)
		if name == "" {
			continue
		}
		key := strings.ToLower(name)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		names = append(names, name)
	}
	if len(names) == 0 {
		return ""
	}
	sort.Strings(names)
	if len(names) > maxVocabNames {
		names = names[:maxVocabNames]
	}
	prompt := "Software architecture diagram. Node names: " + strings.Join(names, ", ")
	if utf8.RuneCountInString(prompt) > maxVocabRunes {
		r := []rune(prompt)
		prompt = string(r[:maxVocabRunes]) + "…"
	}
	return prompt
}

func (s *Server) syncTranscriptionVocabulary() {
	g := s.session.DomainGraph()
	s.xcr.SetVocabulary(vocabularyPromptFromGraph(g))
}
