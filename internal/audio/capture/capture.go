package capture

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
)

const (
	pcmSampleRate       = 24000
	defaultReadyTimeout = 2 * time.Minute
)

func readyTimeout() time.Duration {
	v := strings.TrimSpace(os.Getenv("ASEEDO_AUDIO_READY_TIMEOUT_SEC"))
	if v == "" {
		return defaultReadyTimeout
	}
	sec, err := strconv.Atoi(v)
	if err != nil || sec <= 0 {
		return defaultReadyTimeout
	}
	return time.Duration(sec) * time.Second
}

// Callbacks receives sidecar stdout events.
type Callbacks struct {
	OnFrame func(base64PCM string)
	OnError func(message string)
}

// Sidecar wraps the audio-capture JSONL process.
type Sidecar struct {
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	mu       sync.Mutex
	closed   bool
	reapOnce sync.Once
}

// Start spawns the audio-capture subcommand, waits for ready, sends start with device, and reads audio frames.
func Start(device string, cb Callbacks) (*Sidecar, error) {
	exe, args, err := ResolveSpawn()
	if err != nil {
		return nil, ErrNotInstalled
	}

	cmd := exec.Command(exe, args...)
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

	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		return nil, err
	}

	s := &Sidecar{cmd: cmd, stdin: stdin}
	readyCh := make(chan error, 1)
	go s.readStdout(stdout, readyCh, cb)
	go s.readStderr(stderr, cb)

	select {
	case err := <-readyCh:
		if err != nil {
			_ = s.Close()
			return nil, err
		}
	case <-time.After(readyTimeout()):
		_ = s.Close()
		return nil, fmt.Errorf("audio-capture: timeout waiting for ready")
	}

	if err := s.writeLine(map[string]interface{}{
		"type":       "start",
		"device":     strings.TrimSpace(device),
		"sampleRate": pcmSampleRate,
	}); err != nil {
		_ = s.Close()
		return nil, err
	}
	return s, nil
}

func (s *Sidecar) readStdout(r io.Reader, readyCh chan<- error, cb Callbacks) {
	sc := bufio.NewScanner(r)
	buf := make([]byte, 0, 64*1024)
	sc.Buffer(buf, 16<<20)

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
			if cb.OnError != nil {
				cb.OnError("audio-capture: invalid stdout: " + truncate(line, 200))
			}
			continue
		}
		switch head.Type {
		case "ready":
			sendReady(nil)
		case "audio":
			var msg struct {
				Audio      string `json:"audio"`
				SampleRate int    `json:"sampleRate"`
			}
			_ = json.Unmarshal([]byte(line), &msg)
			if msg.Audio == "" {
				continue
			}
			if msg.SampleRate != 0 && msg.SampleRate != pcmSampleRate {
				if cb.OnError != nil {
					cb.OnError(fmt.Sprintf("audio-capture: unexpected sampleRate %d", msg.SampleRate))
				}
				continue
			}
			if cb.OnFrame != nil {
				cb.OnFrame(msg.Audio)
			}
		case "error":
			var msg struct {
				Message string `json:"message"`
			}
			_ = json.Unmarshal([]byte(line), &msg)
			text := strings.TrimSpace(msg.Message)
			if text == "" {
				text = "audio-capture capture error"
			}
			if cb.OnError != nil {
				cb.OnError(text)
			}
		}
	}
	if err := sc.Err(); err != nil && cb.OnError != nil {
		cb.OnError("audio-capture stdout: " + err.Error())
	}
	if !readySent {
		sendReady(errors.New("audio-capture stdout closed before ready"))
	}
	s.reap()
}

func (s *Sidecar) readStderr(r io.Reader, cb Callbacks) {
	sc := bufio.NewScanner(r)
	buf := make([]byte, 0, 64*1024)
	sc.Buffer(buf, 1<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		log.Printf("audio-capture: %s", line)
	}
}

// Stop sends stop on stdin.
func (s *Sidecar) Stop() error {
	return s.writeLine(map[string]string{"type": "stop"})
}

// reap waits for the child exactly once (stdout EOF or Close). Avoids zombies without double Wait.
func (s *Sidecar) reap() {
	s.reapOnce.Do(func() {
		s.mu.Lock()
		cmd := s.cmd
		s.cmd = nil
		s.mu.Unlock()
		if cmd == nil {
			return
		}
		if cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
		_ = cmd.Wait()
	})
}

// Close closes stdin and reaps the sidecar process.
func (s *Sidecar) Close() error {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		s.reap()
		return nil
	}
	s.closed = true
	stdin := s.stdin
	s.stdin = nil
	s.mu.Unlock()
	if stdin != nil {
		_ = stdin.Close()
	}
	s.reap()
	return nil
}

func (s *Sidecar) writeLine(v interface{}) error {
	payload, err := json.Marshal(v)
	if err != nil {
		return err
	}
	payload = append(payload, '\n')

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.stdin == nil {
		return errors.New("audio-capture: process closed")
	}
	_, err = s.stdin.Write(payload)
	return err
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "…"
}
