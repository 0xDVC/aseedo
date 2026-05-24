//go:build linux

package capturecmd

import "strings"

func platformName() string { return "linux" }

func audioInputSpec(device string) (audioInput, error) {
	d := strings.TrimSpace(device)
	if d == "" || d == "default" {
		return audioInput{format: "pulse", device: "default"}, nil
	}
	if strings.HasPrefix(d, "alsa:") {
		return audioInput{format: "alsa", device: strings.TrimPrefix(d, "alsa:")}, nil
	}
	return audioInput{format: "pulse", device: d}, nil
}

func captureBackendNote() string {
	return "ffmpeg pulse/alsa (install ffmpeg and PulseAudio or PipeWire)"
}

func defaultSidecarDevice() string {
	return ""
}
