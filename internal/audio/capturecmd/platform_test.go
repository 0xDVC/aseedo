//go:build darwin || linux

package capturecmd

import "testing"

func TestAudioInputSpecDefault(t *testing.T) {
	in, err := audioInputSpec("default")
	if err != nil {
		t.Fatal(err)
	}
	if in.format == "" || in.device == "" {
		t.Fatalf("empty spec: %+v", in)
	}
}

func TestResolveCaptureDevicePrefersExplicitDevice(t *testing.T) {
	t.Setenv("ASEEDO_AUDIO_VIRTUAL_DEVICE", "BlackHole 2ch")
	got, err := resolveCaptureDevice(":1")
	if err != nil {
		t.Fatal(err)
	}
	if got != ":1" {
		t.Fatalf("device = %q, want :1", got)
	}
}

func TestResolveCaptureDevicePrefersDefaultBeforeVirtualEnv(t *testing.T) {
	t.Setenv("ASEEDO_AUDIO_VIRTUAL_DEVICE", "BlackHole 2ch")
	// On darwin CI without ffmpeg devices this may return ""; skip when no default.
	got, err := resolveCaptureDevice("")
	if err != nil {
		t.Fatal(err)
	}
	if got == "BlackHole 2ch" {
		t.Fatalf("empty device should not prefer ASEEDO_AUDIO_VIRTUAL_DEVICE over default sidecar device")
	}
}
