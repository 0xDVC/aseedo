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
