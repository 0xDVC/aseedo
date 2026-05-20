package capturecmd

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

// Run is the JSONL audio-capture sidecar (stdin/stdout). Invoked as: aseedo audio-capture
func Run() error {
	emit(map[string]interface{}{
		"type":          "ready",
		"virtualDevice": strings.TrimSpace(os.Getenv("ASEEDO_AUDIO_VIRTUAL_DEVICE")),
		"passthrough":   false,
		"platform":      platformName(),
		"note":          captureBackendNote(),
	})

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)

	sc := bufio.NewScanner(os.Stdin)
	buf := make([]byte, 0, 64*1024)
	sc.Buffer(buf, 1<<20)

	var (
		ffmpeg   *ffmpegCapture
		toneStop chan struct{}
		rootCtx  = context.Background()
	)

	stopAll := func() {
		if toneStop != nil {
			close(toneStop)
			toneStop = nil
		}
		if ffmpeg != nil {
			ffmpeg.stop()
			ffmpeg = nil
		}
	}

	for {
		select {
		case <-sig:
			stopAll()
			return nil
		default:
		}

		if !sc.Scan() {
			stopAll()
			return sc.Err()
		}
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var head struct {
			Type string `json:"type"`
		}
		if err := json.Unmarshal([]byte(line), &head); err != nil {
			emitErr("invalid stdin JSON: " + err.Error())
			continue
		}
		switch head.Type {
		case "start":
			stopAll()
			var msg struct {
				Device     string `json:"device"`
				SampleRate int    `json:"sampleRate"`
			}
			_ = json.Unmarshal([]byte(line), &msg)
			if msg.SampleRate != 0 && msg.SampleRate != sampleRate {
				emitErr(fmt.Sprintf("unsupported sampleRate %d (want %d)", msg.SampleRate, sampleRate))
				continue
			}
			if strings.TrimSpace(os.Getenv("ASEEDO_AUDIO_TEST_TONE")) == "1" {
				toneStop = make(chan struct{})
				go emitTestTone(toneStop)
				continue
			}
			var err error
			ffmpeg, err = startFFmpegCapture(rootCtx, msg.Device, func(b64 string) {
				emit(map[string]interface{}{
					"type":       "audio",
					"encoding":   "pcm16le",
					"sampleRate": sampleRate,
					"audio":      b64,
				})
			}, emitErr)
			if err != nil {
				emitErr(err.Error())
				fmt.Fprintln(os.Stderr, "audio-capture:", err)
			}
		case "stop":
			stopAll()
			return nil
		default:
			emitErr("unknown stdin type: " + head.Type)
		}
	}
}

func emitTestTone(stop <-chan struct{}) {
	const chunkMs = 100
	samplesPerChunk := sampleRate * chunkMs / 1000
	phase := 0.0
	freq := 440.0
	for {
		select {
		case <-stop:
			return
		default:
		}
		pcm := make([]int16, samplesPerChunk)
		for i := range pcm {
			v := math.Sin(phase) * 0.02 * 32767
			pcm[i] = int16(v)
			phase += 2 * math.Pi * freq / sampleRate
		}
		raw := make([]byte, len(pcm)*2)
		for i, s := range pcm {
			raw[i*2] = byte(s)
			raw[i*2+1] = byte(s >> 8)
		}
		emit(map[string]interface{}{
			"type":       "audio",
			"encoding":   "pcm16le",
			"sampleRate": sampleRate,
			"audio":      base64.StdEncoding.EncodeToString(raw),
		})
		time.Sleep(chunkMs * time.Millisecond)
	}
}
