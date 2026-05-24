//go:build !darwin && !linux

package capturecmd

import "fmt"

func platformName() string { return "other" }

func audioInputSpec(device string) (audioInput, error) {
	return audioInput{}, fmt.Errorf("audio-capture: macOS and Linux only")
}

func captureBackendNote() string {
	return "unsupported platform — sidecar capture requires macOS or Linux"
}

func defaultSidecarDevice() string {
	return ""
}
