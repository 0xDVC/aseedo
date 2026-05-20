package capture

import (
	"errors"
	"os"
	"strings"
)

// ResolveSpawn returns the executable and args to run the embedded audio-capture sidecar.
// Default: same binary as the server (`aseedo audio-capture`). Override with ASEEDO_AUDIO_BIN.
func ResolveSpawn() (exe string, args []string, err error) {
	if v := strings.TrimSpace(os.Getenv("ASEEDO_AUDIO_BIN")); v != "" {
		return v, []string{"audio-capture"}, nil
	}
	exe, err = os.Executable()
	if err != nil {
		return "", nil, err
	}
	return exe, []string{"audio-capture"}, nil
}

// Available reports whether the audio-capture sidecar can be spawned (same binary or ASEEDO_AUDIO_BIN).
func Available() bool {
	_, _, err := ResolveSpawn()
	return err == nil
}

// ErrNotInstalled is returned when the sidecar cannot be resolved.
var ErrNotInstalled = errors.New("audio-capture unavailable (rebuild aseedo from ./cmd/aseedo)")
