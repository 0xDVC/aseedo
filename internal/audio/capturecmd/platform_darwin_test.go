//go:build darwin

package capturecmd

import "testing"

func TestLoopbackPickIgnoresThirdPartyDrivers(t *testing.T) {
	out := `[AVFoundation indev @ 0x9bf018140] AVFoundation video devices:
[AVFoundation indev @ 0x9bf018140] [0] MacBook Pro Camera
[AVFoundation indev @ 0x9bf018140] AVFoundation audio devices:
[AVFoundation indev @ 0x9bf018140] [0] MacBook Pro Microphone
[AVFoundation indev @ 0x9bf018140] [1] cryptDVC Microphone
[AVFoundation indev @ 0x9bf018140] [2] super w's in the ear
[AVFoundation indev @ 0x9bf018140] [3] Microsoft Teams Audio`

	if got := pickDarwinDeviceByNeedles(darwinAudioDevices(out), darwinLoopbackNeedles); got != "" {
		t.Fatalf("device = %q, want empty", got)
	}
}

func TestDefaultSidecarDevicePrefersMacBookOverBlackHole(t *testing.T) {
	out := `[AVFoundation indev @ 0x1] AVFoundation audio devices:
[AVFoundation indev @ 0x1] [0] BlackHole 2ch
[AVFoundation indev @ 0x1] [1] MacBook Pro Microphone`

	devices := darwinAudioDevices(out)
	if got := pickDarwinDeviceByNeedles(devices, darwinVoiceNeedles); got != "MacBook Pro Microphone" {
		t.Fatalf("voice pick = %q, want MacBook Pro Microphone", got)
	}
}

func TestLoopbackPickPrefersBlackHole(t *testing.T) {
	out := `[AVFoundation indev @ 0x1] AVFoundation audio devices:
[AVFoundation indev @ 0x1] [0] MacBook Pro Microphone
[AVFoundation indev @ 0x1] [1] BlackHole 2ch`

	if got := pickDarwinDeviceByNeedles(darwinAudioDevices(out), darwinLoopbackNeedles); got != "BlackHole 2ch" {
		t.Fatalf("device = %q, want BlackHole 2ch", got)
	}
}

func TestLoopbackPickPrefersAseedoDriver(t *testing.T) {
	out := `[AVFoundation indev @ 0x1] AVFoundation audio devices:
[AVFoundation indev @ 0x1] [0] Microsoft Teams Audio
[AVFoundation indev @ 0x1] [1] Aseedo Audio`

	if got := pickDarwinDeviceByNeedles(darwinAudioDevices(out), darwinLoopbackNeedles); got != "Aseedo Audio" {
		t.Fatalf("device = %q, want Aseedo Audio", got)
	}
}
