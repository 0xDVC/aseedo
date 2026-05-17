// Package strutil holds small string helpers shared across internal packages.
package strutil

// TruncateBytes returns s unchanged if len(s) <= maxBytes; otherwise s[:maxBytes] + "…".
func TruncateBytes(s string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	if len(s) <= maxBytes {
		return s
	}
	return s[:maxBytes] + "…"
}
