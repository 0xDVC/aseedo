package transcript

import (
	"strings"
	"unicode"

	"aseedo/internal/graph"
)

// fillerWords: common speech fillers / backchannels for trivial-utterance filtering.
var fillerWords = map[string]struct{}{
	"ah": {}, "eh": {}, "er": {}, "hm": {}, "hmm": {}, "mhm": {}, "mhmm": {}, "mm": {},
	"oh": {}, "uh": {}, "um": {}, "umm": {},
	"okay": {}, "ok": {},
	"yeah": {}, "yep": {}, "yup": {}, "ya": {},
	"right": {}, "so": {}, "well": {}, "like": {},
	"sure": {}, "thanks": {}, "cool": {},
	// Extended fillers not caught before:
	"thank": {}, "you": {}, "please": {}, "sorry": {},
	"ha": {}, "haha": {}, "lol": {}, "wow": {}, "whoa": {},
	"yes": {}, "no": {}, "nah": {}, "nope": {},
	"hey": {}, "hi": {}, "hello": {}, "bye": {}, "goodbye": {},
	"really": {}, "actually": {}, "basically": {}, "just": {},
	"know": {}, "mean": {}, "think": {}, "see": {}, "look": {},
	"got": {}, "get": {}, "go": {}, "going": {}, "gone": {},
	"said": {}, "say": {}, "saying": {},
	"one": {}, "thing": {}, "things": {}, "stuff": {},
	"that": {}, "this": {}, "it": {}, "its": {},
	"the": {}, "and": {}, "but": {}, "or": {}, "not": {},
	"was": {}, "were": {}, "is": {}, "are": {}, "been": {},
	"have": {}, "has": {}, "had": {},
	"what": {}, "how": {}, "why": {}, "when": {}, "where": {}, "who": {},
	"can": {}, "could": {}, "would": {}, "should": {},
	"do": {}, "does": {}, "did": {},
	"then": {}, "also": {}, "very": {}, "much": {},
	"big": {}, "good": {}, "great": {}, "nice": {},
}

// architectureSignals are words that indicate the speaker is talking about system
// design rather than background conversation. If a long utterance (≥ minSignalWords
// non-filler words) contains NONE of these, it is classified as noise.
var architectureSignals = map[string]struct{}{
	// Drawing/mutation verbs
	"add": {}, "remove": {}, "delete": {}, "rename": {}, "decompose": {},
	"break": {}, "clear": {}, "connect": {}, "disconnect": {},
	"move": {}, "put": {}, "set": {}, "change": {}, "update": {},
	"rearrange": {}, "crop": {}, "undo": {}, "redo": {},

	// Design verbs
	"design": {}, "build": {}, "create": {}, "architect": {},
	"deploy": {}, "scale": {}, "shard": {}, "partition": {},
	"replicate": {}, "balance": {}, "route": {}, "proxy": {},

	// Node types
	"service": {}, "database": {}, "cache": {}, "queue": {},
	"gateway": {}, "server": {}, "client": {}, "worker": {},
	"storage": {}, "component": {}, "system": {}, "balancer": {},
	"microservice": {}, "monolith": {}, "container": {},

	// Architecture terms
	"api": {}, "rest": {}, "grpc": {}, "http": {}, "websocket": {},
	"endpoint": {}, "request": {}, "response": {},
	"load": {}, "replica": {}, "primary": {}, "leader": {}, "follower": {},
	"publish": {}, "subscribe": {}, "consume": {}, "produce": {},
	"board": {}, "diagram": {}, "architecture": {}, "infrastructure": {},
	"processor": {}, "coordinator": {}, "handler": {}, "controller": {},
	"node": {}, "edge": {}, "relation": {}, "connection": {},
	"upstream": {}, "downstream": {}, "ingress": {}, "egress": {},
	"latency": {}, "throughput": {}, "availability": {},
	"synchronous": {}, "asynchronous": {}, "async": {},
	"schema": {}, "index": {}, "table": {}, "collection": {},
	"bucket": {}, "blob": {}, "object": {},
	"topic": {}, "channel": {}, "stream": {}, "pipe": {},
	"cluster": {}, "fleet": {}, "pool": {}, "instance": {},
	"pod": {}, "namespace": {}, "mesh": {},

	// Technologies
	"redis": {}, "kafka": {}, "postgres": {}, "postgresql": {}, "mysql": {},
	"mongo": {}, "mongodb": {}, "cassandra": {}, "dynamodb": {},
	"elasticsearch": {}, "elastic": {},
	"nginx": {}, "haproxy": {}, "envoy": {}, "istio": {},
	"rabbitmq": {}, "sqs": {}, "sns": {}, "nats": {},
	"stripe": {}, "twilio": {}, "sendgrid": {},
	"aws": {}, "gcp": {}, "azure": {},
	"docker": {}, "kubernetes": {}, "k8s": {},
	"s3": {}, "gcs": {}, "minio": {},
	"lambda": {}, "cloudfront": {}, "cdn": {},
	"zookeeper": {},

	// Edge types
	"calls": {}, "stores": {}, "reads": {}, "writes": {},
	"routes": {}, "triggers": {}, "depends": {},
	"publishes": {}, "consumes": {}, "subscribes": {},

	// Payment-system domain (common demo scenario)
	"payment": {}, "billing": {}, "checkout": {}, "order": {},
	"transaction": {}, "invoice": {},

	// Product / interview vocabulary (food delivery, actors, requirements)
	"restaurant": {}, "restaurants": {}, "customer": {}, "customers": {},
	"driver": {}, "drivers": {}, "search": {}, "searching": {},
	"menu": {}, "delivery": {}, "food": {}, "actor": {}, "actors": {},
	"persona": {}, "personas": {}, "requirement": {}, "requirements": {},
	"functional": {}, "nonfunctional": {}, "consistency": {}, "consistent": {},
	"matching": {}, "notification": {}, "notifications": {},
	"interview": {}, "sla": {}, "person": {}, "persons": {},

	// Generic architecture nouns that signal design talk
	"db": {}, "sql": {}, "nosql": {},
	"lb": {}, "elb": {}, "alb": {}, "nlb": {},
	"vpc": {}, "subnet": {}, "firewall": {}, "waf": {},
}

// minSignalWords: utterances with this many or more non-filler words must contain
// at least one architecture signal word to pass through.
const minSignalWords = 4

// IsTrivialUtterance reports whether text should skip the agent (filler / too short / noise).
func IsTrivialUtterance(s string) bool {
	return isTrivialUtterance(s, nil)
}

// IsTrivialUtteranceForGraph is like IsTrivialUtterance but treats words from the current
// diagram node names as architecture signals (reuse of STT vocabulary terms).
func IsTrivialUtteranceForGraph(s string, g graph.Graph) bool {
	return isTrivialUtterance(s, graphVocabularySignals(g))
}

// graphVocabularySignals returns lowercase words from node names on the board.
func graphVocabularySignals(g graph.Graph) map[string]struct{} {
	if len(g.Nodes) == 0 {
		return nil
	}
	out := make(map[string]struct{})
	for _, n := range g.Nodes {
		name := strings.TrimSpace(n.Name)
		if name == "" {
			continue
		}
		for _, w := range splitNormalizedWords(name) {
			if len(w) >= 3 {
				out[w] = struct{}{}
			}
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// isTrivialUtterance reports whether text should skip the agent (filler / too short / noise).
// Rules:
//  1. trim; empty → trivial; len ≤ 2 → trivial
//  2. one word that is filler → trivial
//  3. 2–3 words that are all filler → trivial
//  4. ≥ minSignalWords non-filler words but zero architecture/graph signal → trivial (background noise)
func isTrivialUtterance(s string, graphSignals map[string]struct{}) bool {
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
		nonFiller := 0
		hasSignal := false
		for _, w := range words {
			if _, fill := fillerWords[w]; fill {
				continue
			}
			nonFiller++
			if _, sig := architectureSignals[w]; sig {
				hasSignal = true
			}
			if graphSignals != nil {
				if _, sig := graphSignals[w]; sig {
					hasSignal = true
				}
			}
		}
		if nonFiller == 0 {
			return true
		}
		return !hasSignal
	}

	// For longer utterances, count non-filler words and check for architecture signals.
	nonFiller := 0
	hasSignal := false
	for _, w := range words {
		if _, fill := fillerWords[w]; fill {
			continue
		}
		nonFiller++
		if _, sig := architectureSignals[w]; sig {
			hasSignal = true
		}
		if graphSignals != nil {
			if _, sig := graphSignals[w]; sig {
				hasSignal = true
			}
		}
	}

	// Short utterances with no architecture signal (e.g. "Humanism Donna").
	if nonFiller <= 3 && !hasSignal {
		return true
	}

	// If there are enough non-filler words but zero architecture signal → noise.
	if nonFiller >= minSignalWords && !hasSignal {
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
