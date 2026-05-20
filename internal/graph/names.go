package graph

import "strings"

// MaxNodeNameWords is the maximum words stored and shown for a node display name.
const MaxNodeNameWords = 3

// ShortNodeName keeps at most MaxNodeNameWords whitespace-separated words.
func ShortNodeName(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return name
	}
	fields := strings.Fields(name)
	if len(fields) <= MaxNodeNameWords {
		return name
	}
	return strings.Join(fields[:MaxNodeNameWords], " ")
}
