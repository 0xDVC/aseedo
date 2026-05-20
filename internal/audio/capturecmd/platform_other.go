//go:build !darwin && !linux

package capturecmd

import "fmt"

type audioInput struct {
	format string
	device string
}

func platformName() string { return "other" }

func audioInputSpec(device string) (audioInput, error) {
	return audioInput{}, fmt.Errorf("audio-capture: macOS and Linux only (Windows planned); use tab or browser capture in the UI")
}

func captureBackendNote() string {
	return "unsupported platform — use tab or browser capture"
}

func unsupportedCaptureErr() error {
	return fmt.Errorf("audio-capture: macOS and Linux only")
}
