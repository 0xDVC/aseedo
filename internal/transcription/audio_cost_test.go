package transcription

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestAudioSecondsFromBase64PCM16(t *testing.T) {
	// 24000 samples/sec, 2 bytes/sample → 48000 bytes = 1 second
	raw := make([]byte, 48000)
	b64 := base64.StdEncoding.EncodeToString(raw)
	if s := AudioSecondsFromBase64PCM16(b64); s != 1 {
		t.Fatalf("got %v want 1", s)
	}
	if AudioSecondsFromBase64PCM16("") != 0 {
		t.Fatal()
	}
}

func TestAudioSecondsFromBase64PCM16_rawAndPadding(t *testing.T) {
	hello := []byte("Hello")
	padded := base64.StdEncoding.EncodeToString(hello)
	raw := base64.RawStdEncoding.EncodeToString(hello)
	want := float64(len(hello)) / pcmBytesPerSample / pcmSampleRate
	if g := AudioSecondsFromBase64PCM16(padded); g != want {
		t.Fatalf("padded: got %v want %v", g, want)
	}
	if g := AudioSecondsFromBase64PCM16(raw); g != want {
		t.Fatalf("raw: got %v want %v", g, want)
	}
}

func TestAudioSecondsFromBase64PCM16_invalid(t *testing.T) {
	if g := AudioSecondsFromBase64PCM16("!!!!"); g != 0 {
		t.Fatalf("invalid alph got %v", g)
	}
	// Raw length 5 is illegal; must not use the length-only fast path.
	if g := AudioSecondsFromBase64PCM16("abcde"); g != 0 {
		t.Fatalf("illegal raw length got %v", g)
	}
}

func TestAudioSecondsFromBase64PCM16_newlineFallback(t *testing.T) {
	raw := make([]byte, 4800)
	b64 := base64.StdEncoding.EncodeToString(raw)
	chunks := []string{}
	for i := 0; i < len(b64); i += 8 {
		end := i + 8
		if end > len(b64) {
			end = len(b64)
		}
		chunks = append(chunks, b64[i:end])
	}
	withNL := strings.Join(chunks, "\n")
	if g, d := AudioSecondsFromBase64PCM16(withNL), audioSecondsViaDecodeForTest(withNL); g != d {
		t.Fatalf("newline path: fast mismatch decode: %v vs %v", g, d)
	}
}

func TestAudioSecondsFromBase64PCM16_matchesDecodeLarge(t *testing.T) {
	raw := make([]byte, 96000)
	b64 := base64.StdEncoding.EncodeToString(raw)
	got := AudioSecondsFromBase64PCM16(b64)
	want := audioSecondsViaDecodeForTest(b64)
	if got != want {
		t.Fatalf("got %v want %v", got, want)
	}
}

func audioSecondsViaDecodeForTest(b64 string) float64 {
	n, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		n, err = base64.RawStdEncoding.DecodeString(b64)
		if err != nil {
			return 0
		}
	}
	return float64(len(n)) / pcmBytesPerSample / pcmSampleRate
}
