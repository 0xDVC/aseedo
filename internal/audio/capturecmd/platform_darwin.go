//go:build darwin

package capturecmd

import (
	"fmt"
	"strconv"
	"strings"
)

type audioInput struct {
	format string
	device string
}

func platformName() string { return "darwin" }

func audioInputSpec(device string) (audioInput, error) {
	d := strings.TrimSpace(device)
	if d == "" || d == "default" {
		return audioInput{format: "avfoundation", device: ":0"}, nil
	}
	if strings.HasPrefix(d, ":") {
		return audioInput{format: "avfoundation", device: d}, nil
	}
	if _, err := strconv.Atoi(d); err == nil {
		return audioInput{format: "avfoundation", device: ":" + d}, nil
	}
	// Named device (e.g. BlackHole 2ch) — avfoundation uses ":Device Name"
	return audioInput{format: "avfoundation", device: ":" + d}, nil
}

func captureBackendNote() string {
	return "ffmpeg avfoundation (install ffmpeg: brew install ffmpeg)"
}

func unsupportedCaptureErr() error {
	return fmt.Errorf("audio capture unsupported on this OS build")
}
