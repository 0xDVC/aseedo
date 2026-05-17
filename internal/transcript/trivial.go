package transcript

import (
	"strings"
	"unicode"
)

// fillerWords: common speech fillers / backchannels for trivial-utterance filtering.
var fillerWords = map[string]struct{}{
	"ah": {}, "eh": {}, "er": {}, "hm": {}, "hmm": {}, "mhm": {}, "mhmm": {}, "mm": {},
	"oh": {}, "uh": {}, "um": {}, "umm": {},
	"okay": {}, "ok": {},
	"yeah": {}, "yep": {}, "yup": {}, "ya": {},
	"right": {}, "so": {}, "well": {}, "like": {},
	"sure": {}, "thanks": {}, "cool": {},
}

// IsTrivialUtterance reports whether text should skip the agent (filler / too short).
// Rules: trim; empty → trivial; len ≤ 2 → trivial; one word that is filler → trivial;
// 2–3 words that are all filler → trivial.
func IsTrivialUtterance(s string) bool {
	s = strings.TrimSpace(s)
	if s == "" {
		return true
	}
	if len(s) <= 2 {
		return true
	}
	words := splitNormalizedWords(s)
	if len(words) == 0 {
		return true
	}
	if len(words) == 1 {
		_, fill := fillerWords[words[0]]
		return fill
	}
	if len(words) <= 3 {
		for _, w := range words {
			if _, fill := fillerWords[w]; !fill {
				return false
			}
		}
		return true
	}
	return false
}

func splitNormalizedWords(s string) []string {
	fields := strings.Fields(s)
	out := make([]string, 0, len(fields))
	for _, f := range fields {
		w := normalizeWord(f)
		if w != "" {
			out = append(out, w)
		}
	}
	return out
}

func normalizeWord(s string) string {
	s = strings.TrimFunc(s, func(r rune) bool {
		return unicode.IsPunct(r) || unicode.IsSymbol(r)
	})
	return strings.ToLower(strings.TrimSpace(s))
}
