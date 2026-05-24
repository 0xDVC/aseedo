package envconfig

import (
	"testing"
	"time"
)

func TestAddrFromLines(t *testing.T) {
	tests := []struct {
		name string
		env  []string
		want string
	}{
		{name: "default", want: "127.0.0.1:3210"},
		{name: "arch alias", env: []string{"ARCH_PORT=4000"}, want: "127.0.0.1:4000"},
		{name: "aseedo wins", env: []string{"ARCH_PORT=4000", "ASEEDO_PORT=5000"}, want: "127.0.0.1:5000"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := AddrFromLines(tt.env); got != tt.want {
				t.Fatalf("got %q want %q", got, tt.want)
			}
		})
	}
}

func TestTruthy(t *testing.T) {
	for _, v := range []string{"1", "true", "TRUE", " yes "} {
		if !Truthy(v) {
			t.Fatalf("Truthy(%q) = false", v)
		}
	}
	if Truthy("") || Truthy("0") || Truthy("no") {
		t.Fatal("expected false for empty/0/no")
	}
}

func TestRecommendSidecar(t *testing.T) {
	t.Run("defaults false", func(t *testing.T) {
		t.Setenv("ASEEDO_RECOMMEND_SIDECAR", "")
		t.Setenv("ASEEDO_AUDIO_VIRTUAL_DEVICE", "BlackHole 2ch")
		if RecommendSidecar() {
			t.Fatal("default sidecar recommendation = true")
		}
	})
	t.Run("explicit env", func(t *testing.T) {
		t.Setenv("ASEEDO_RECOMMEND_SIDECAR", "1")
		if !RecommendSidecar() {
			t.Fatal("ASEEDO_RECOMMEND_SIDECAR did not enable recommendation")
		}
	})
}

func TestTranscriptDebounce(t *testing.T) {
	t.Setenv("ASEEDO_TRANSCRIPT_DEBOUNCE_MS", "")
	if got := TranscriptDebounce(); got != defaultTranscriptDebounce {
		t.Fatalf("default = %s want %s", got, defaultTranscriptDebounce)
	}
	t.Setenv("ASEEDO_TRANSCRIPT_DEBOUNCE_MS", "0")
	if got := TranscriptDebounce(); got != 0 {
		t.Fatalf("zero override = %s", got)
	}
	t.Setenv("ASEEDO_TRANSCRIPT_DEBOUNCE_MS", "250")
	if got := TranscriptDebounce(); got != 250*time.Millisecond {
		t.Fatalf("250ms override = %s", got)
	}
}
