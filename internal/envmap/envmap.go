package envmap

import "strings"

// Parse converts env lines like os.Environ() into a map; values are trimmed.
func Parse(env []string) map[string]string {
	out := make(map[string]string, len(env))
	for _, item := range env {
		key, value, ok := strings.Cut(item, "=")
		if ok {
			out[key] = strings.TrimSpace(value)
		}
	}
	return out
}
