// Package envconfig is the single source of truth for Aseedo process environment
// variables. Do not call os.Getenv for these keys elsewhere.
//
// HTTP: ASEEDO_PORT, ARCH_PORT (default 3210)
// Server: ASEEDO_DEBUG, ASEEDO_DEBUG_GRAPH, ASEEDO_FAST_LISTEN, ASEEDO_SKIP_TRANSCRIPTION_PREWARM, ASEEDO_RECOMMEND_SIDECAR
// Transcript: ASEEDO_TRANSCRIPT_DEBOUNCE_MS
// STT: ASEEDO_MOONSHINE_BIN, AUTOPRESO_MOONSHINE_BIN, ASEEDO_MOONSHINE_READY_TIMEOUT_SEC
// Audio capture: ASEEDO_AUDIO_BIN, ASEEDO_FFMPEG_BIN, ASEEDO_AUDIO_VIRTUAL_DEVICE, ASEEDO_AUDIO_READY_TIMEOUT_SEC, ASEEDO_AUDIO_TEST_TONE
package envconfig

import (
	"os"
	"strconv"
	"strings"
	"time"

	"aseedo/internal/envmap"
)

const (
	defaultHTTPPort              = "3210"
	defaultTranscriptDebounce      = 100 * time.Millisecond
	defaultMoonshineReadyTimeout   = 15 * time.Minute
	defaultAudioReadyTimeout       = 2 * time.Minute
)

// Truthy reports whether v is 1, true, or yes (case insensitive).
func Truthy(v string) bool {
	v = strings.TrimSpace(strings.ToLower(v))
	return v == "1" || v == "true" || v == "yes"
}

// String returns a trimmed os.Getenv value.
func String(key string) string {
	return strings.TrimSpace(os.Getenv(key))
}

// FirstString returns the first non-empty trimmed value for the given keys.
func FirstString(keys ...string) string {
	for _, k := range keys {
		if v := String(k); v != "" {
			return v
		}
	}
	return ""
}

// AddrFromLines resolves the HTTP listen address from env lines (e.g. os.Environ()).
func AddrFromLines(env []string) string {
	values := envmap.Parse(env)
	if values["ASEEDO_PORT"] != "" {
		return "127.0.0.1:" + values["ASEEDO_PORT"]
	}
	if values["ARCH_PORT"] != "" {
		return "127.0.0.1:" + values["ARCH_PORT"]
	}
	return "127.0.0.1:" + defaultHTTPPort
}

// Addr resolves the HTTP listen address from the current process environment.
func Addr() string {
	return AddrFromLines(os.Environ())
}

// Debug enables verbose STT and transcript pipeline logs.
func Debug() bool {
	return String("ASEEDO_DEBUG") != ""
}

// DebugGraph enables verbose graph apply logging.
func DebugGraph() bool {
	return String("ASEEDO_DEBUG_GRAPH") != ""
}

// FastListen binds HTTP before transcription is ready.
func FastListen() bool {
	return Truthy(String("ASEEDO_FAST_LISTEN"))
}

// SkipTranscriptionPrewarm skips background STT warmup when FastListen is set.
func SkipTranscriptionPrewarm() bool {
	return String("ASEEDO_SKIP_TRANSCRIPTION_PREWARM") != ""
}

// RecommendSidecar sets recommendedCaptureMode to sidecar in WS config (opt-in).
func RecommendSidecar() bool {
	return Truthy(String("ASEEDO_RECOMMEND_SIDECAR"))
}

// TranscriptDebounce is how long to wait after a lone STT commit before dispatching the agent.
// ASEEDO_TRANSCRIPT_DEBOUNCE_MS=0 dispatches immediately when the queue has no backlog.
func TranscriptDebounce() time.Duration {
	return durationMillis("ASEEDO_TRANSCRIPT_DEBOUNCE_MS", defaultTranscriptDebounce)
}

// MoonshineBin returns an explicit Moonshine sidecar path if set.
func MoonshineBin() string {
	return FirstString("ASEEDO_MOONSHINE_BIN", "AUTOPRESO_MOONSHINE_BIN")
}

// MoonshineReadyTimeout waits for the Moonshine sidecar ready line.
func MoonshineReadyTimeout() time.Duration {
	return durationSeconds("ASEEDO_MOONSHINE_READY_TIMEOUT_SEC", defaultMoonshineReadyTimeout)
}

// AudioBin overrides the binary used for the audio-capture sidecar.
func AudioBin() string {
	return String("ASEEDO_AUDIO_BIN")
}

// FFmpegBin overrides the ffmpeg executable for avfoundation capture.
func FFmpegBin() string {
	return String("ASEEDO_FFMPEG_BIN")
}

// AudioVirtualDevice overrides the default loopback/virtual capture device name.
func AudioVirtualDevice() string {
	return String("ASEEDO_AUDIO_VIRTUAL_DEVICE")
}

// AudioReadyTimeout waits for the audio-capture sidecar ready line.
func AudioReadyTimeout() time.Duration {
	return durationSeconds("ASEEDO_AUDIO_READY_TIMEOUT_SEC", defaultAudioReadyTimeout)
}

// AudioTestTone enables a test tone in the audio-capture sidecar (tests/dev).
func AudioTestTone() bool {
	return String("ASEEDO_AUDIO_TEST_TONE") == "1"
}

func durationSeconds(key string, fallback time.Duration) time.Duration {
	v := String(key)
	if v == "" {
		return fallback
	}
	sec, err := strconv.Atoi(v)
	if err != nil || sec <= 0 {
		return fallback
	}
	return time.Duration(sec) * time.Second
}

func durationMillis(key string, fallback time.Duration) time.Duration {
	v := String(key)
	if v == "" {
		return fallback
	}
	ms, err := strconv.Atoi(v)
	if err != nil || ms < 0 {
		return fallback
	}
	return time.Duration(ms) * time.Millisecond
}
