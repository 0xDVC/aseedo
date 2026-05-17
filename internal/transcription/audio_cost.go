package transcription

import (
	"encoding/base64"
	"strings"
)

const (
	pcmSampleRate     = 24000
	pcmBytesPerSample = 2
)

// AudioSecondsFromBase64PCM16 returns audio duration for pcm16le mono at 24 kHz
// (matches how we bill STT from browser chunks).
// Browser chunks use standard base64 with length a multiple of 4; for that case
// we derive the decoded byte count from the string without allocating a full
// decoded buffer. Newlines (ignored by encoding/base64) and unpadded/raw
// fragments fall back to DecodeString.
func AudioSecondsFromBase64PCM16(b64 string) float64 {
	return float64(pcm16DecodedByteCount(b64)) / pcmBytesPerSample / pcmSampleRate
}

func pcm16DecodedByteCount(b64 string) int {
	if b64 == "" {
		return 0
	}
	if !strings.ContainsAny(b64, "\r\n") && len(b64)%4 == 0 {
		n, ok := stdBase64DataLen(b64)
		if ok {
			return n
		}
		return 0
	}
	b, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		b, err = base64.RawStdEncoding.DecodeString(b64)
		if err != nil {
			return 0
		}
	}
	return len(b)
}

// stdBase64DataLen is the decoded output size for well-formed padded standard
// base64, matching encoding/base64 without allocating.
func stdBase64DataLen(s string) (n int, ok bool) {
	pad := false
	hasDigit := false
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == '=' {
			pad = true
			continue
		}
		if pad {
			return 0, false
		}
		switch {
		case c >= 'A' && c <= 'Z', c >= 'a' && c <= 'z', c >= '0' && c <= '9', c == '+', c == '/':
			hasDigit = true
		default:
			return 0, false
		}
	}
	if !hasDigit {
		return 0, false
	}
	n = len(s)
	for n > 0 && s[n-1] == '=' {
		n--
	}
	if n == 0 {
		return 0, false
	}
	decoded := n/4*3 + n%4*6/8
	if decoded <= 0 {
		return 0, false
	}
	return decoded, true
}
