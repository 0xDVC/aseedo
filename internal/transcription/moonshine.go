package transcription

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"aseedo/internal/strutil"
)

// Moonshine sidecar client. Today we exec Autopreso's autopreso-moonshine binary (npm);
// an Aseedo-owned sidecar with the same JSONL protocol is planned.
//
// First run may download .ort weights (can be slow). The sidecar usually caches on disk
// (e.g. macOS: ~/Library/Caches/moonshine_voice/); later runs are mostly load/init until `ready`.
const defaultMoonshineReadyTimeout = 15 * time.Minute

func moonshineReadyTimeout() time.Duration {
	v := strings.TrimSpace(os.Getenv("ASEEDO_MOONSHINE_READY_TIMEOUT_SEC"))
	if v == "" {
		return defaultMoonshineReadyTimeout
	}
	sec, err := strconv.Atoi(v)
	if err != nil || sec <= 0 {
		return defaultMoonshineReadyTimeout
	}
	return time.Duration(sec) * time.Second
}

type moonshineCallbacks struct {
	onPartial    func(text string)
	onCommitted  func(text string)
	onSidecarErr func(text string)
	onReadyError func(err error)
}

func resolveMoonshineBin() (string, error) {
	for _, k := range []string{"ASEEDO_MOONSHINE_BIN", "AUTOPRESO_MOONSHINE_BIN"} {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v, nil
		}
	}
	if p, err := exec.LookPath("autopreso-moonshine"); err == nil {
		return p, nil
	}
	return "", errors.New("moonshine binary not found (set ASEEDO_MOONSHINE_BIN or AUTOPRESO_MOONSHINE_BIN, or add autopreso-moonshine to PATH)")
}

// moonshineProcess wraps the Moonshine sidecar JSONL stdin/stdout protocol.
type moonshineProcess struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	mu     sync.Mutex
	closed bool
}

func startMoonshine(model string, cb moonshineCallbacks) (*moonshineProcess, error) {
	bin, err := resolveMoonshineBin()
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(bin, "--model", model, "--language", "en")
	cmd.Env = os.Environ()

	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}

	startAt := time.Now()
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		return nil, err
	}
	pid := 0
	if cmd.Process != nil {
		pid = cmd.Process.Pid
	}

	m := &moonshineProcess{cmd: cmd, stdin: stdin}

	readyCh := make(chan error, 1)
	go m.readStdout(stdout, readyCh, cb)
	go m.readStderr(stderr, cb)

	select {
	case err := <-readyCh:
		elapsed := time.Since(startAt).Truncate(time.Millisecond)
		if err != nil {
			log.Printf("transcription: moonshine exited before ready model=%q pid=%d after %v: %v", model, pid, elapsed, err)
			_ = m.kill()
			return nil, err
		}
		log.Printf("transcription: moonshine ready model=%q pid=%d spawn_to_ready=%v", model, pid, elapsed)
	case <-time.After(moonshineReadyTimeout()):
		elapsed := time.Since(startAt).Truncate(time.Millisecond)
		log.Printf("transcription: moonshine ready timeout model=%q pid=%d after %v", model, pid, elapsed)
		_ = m.kill()
		return nil, fmt.Errorf("moonshine: timeout waiting for ready (first run may download models; try again or set ASEEDO_MOONSHINE_READY_TIMEOUT_SEC)")
	}

	return m, nil
}

func (m *moonshineProcess) readStdout(r io.Reader, readyCh chan<- error, cb moonshineCallbacks) {
	sc := bufio.NewScanner(r)
	// Large stdout lines (shouldn't happen); default buffer may be small.
	const max = 16 << 20
	buf := make([]byte, 0, 64*1024)
	sc.Buffer(buf, max)

	readySent := false
	sendReady := func(err error) {
		if readySent {
			return
		}
		readySent = true
		readyCh <- err
	}

	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var head struct {
			Type string `json:"type"`
		}
		if err := json.Unmarshal([]byte(line), &head); err != nil {
			if cb.onSidecarErr != nil {
				cb.onSidecarErr(fmt.Sprintf("Invalid Moonshine sidecar message: %s", strutil.TruncateBytes(line, 200)))
			}
			continue
		}
		switch head.Type {
		case "ready":
			sendReady(nil)
		case "transcript:partial":
			var msg struct {
				Text string `json:"text"`
			}
			_ = json.Unmarshal([]byte(line), &msg)
			if cb.onPartial != nil {
				cb.onPartial(msg.Text)
			}
		case "transcript:committed":
			var msg struct {
				Text string `json:"text"`
			}
			_ = json.Unmarshal([]byte(line), &msg)
			t := strings.TrimSpace(msg.Text)
			if cb.onCommitted != nil {
				cb.onCommitted(t)
			}
		case "error":
			var msg struct {
				Message string `json:"message"`
			}
			_ = json.Unmarshal([]byte(line), &msg)
			errText := msg.Message
			if errText == "" {
				errText = "Moonshine transcription error"
			}
			if cb.onSidecarErr != nil {
				cb.onSidecarErr(errText)
			}
		}
	}
	if err := sc.Err(); err != nil && cb.onReadyError != nil {
		cb.onReadyError(err)
	}
	if !readySent {
		sendReady(errors.New("moonshine sidecar stdout closed before ready"))
	}
	_ = m.kill()
}

func (m *moonshineProcess) readStderr(r io.Reader, cb moonshineCallbacks) {
	sc := bufio.NewScanner(r)
	buf := make([]byte, 0, 64*1024)
	sc.Buffer(buf, 1<<20) // tqdm can print long lines
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || moonshineStderrNoise(line) {
			continue
		}
		if cb.onSidecarErr != nil {
			cb.onSidecarErr(line)
		}
	}
}

// moonshineStderrNoise drops HF/tqdm download progress that would spam WS clients.
func moonshineStderrNoise(s string) bool {
	if strings.Contains(s, "%|") {
		return true
	}
	if strings.Contains(s, "B/s]") || strings.Contains(s, "it/s]") {
		return true
	}
	return false
}

func (m *moonshineProcess) SendAudio(base64PCM string) error {
	if base64PCM == "" {
		return nil
	}
	payload, err := json.Marshal(struct {
		Type       string `json:"type"`
		Encoding   string `json:"encoding"`
		SampleRate int    `json:"sampleRate"`
		Audio      string `json:"audio"`
	}{
		Type:       "audio",
		Encoding:   "pcm16le",
		SampleRate: pcmSampleRate,
		Audio:      base64PCM,
	})
	if err != nil {
		return err
	}
	payload = append(payload, '\n')

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || m.stdin == nil {
		return errors.New("moonshine: process closed")
	}
	_, err = m.stdin.Write(payload)
	return err
}

func (m *moonshineProcess) Stop() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || m.stdin == nil {
		return nil
	}
	line := []byte(`{"type":"stop"}` + "\n")
	_, err := m.stdin.Write(line)
	return err
}

func (m *moonshineProcess) Close() error {
	return m.kill()
}

func (m *moonshineProcess) kill() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return nil
	}
	m.closed = true
	if m.stdin != nil {
		_ = m.stdin.Close()
		m.stdin = nil
	}
	if m.cmd != nil && m.cmd.Process != nil {
		_ = m.cmd.Process.Kill()
	}
	return nil
}
