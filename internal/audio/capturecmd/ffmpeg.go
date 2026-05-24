package capturecmd

import (
	"bufio"
	"context"
	"encoding/base64"
	"errors"
	"io"
	"os/exec"
	"strings"
	"sync"

	"aseedo/internal/envconfig"
)

const chunkBytes = 4800 // 100 ms @ 24 kHz mono s16le

var errNoCaptureDevice = errors.New("audio-capture: no loopback device found; install BlackHole (aseedo audio-setup) or set ASEEDO_AUDIO_VIRTUAL_DEVICE / sidecar device explicitly")

func resolveFFmpeg() (string, error) {
	if v := envconfig.FFmpegBin(); v != "" {
		return v, nil
	}
	return exec.LookPath("ffmpeg")
}

type ffmpegCapture struct {
	cmd    *exec.Cmd
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

func startFFmpegCapture(ctx context.Context, device string, onChunk func(b64 string), onErr func(msg string)) (*ffmpegCapture, error) {
	ffmpeg, err := resolveFFmpeg()
	if err != nil {
		return nil, err
	}
	device, err = resolveCaptureDevice(device)
	if err != nil {
		return nil, err
	}
	input, err := audioInputSpec(device)
	if err != nil {
		return nil, err
	}

	args := []string{
		"-hide_banner",
		"-loglevel", "error",
		"-f", input.format,
		"-i", input.device,
		"-ar", "24000",
		"-ac", "1",
		"-f", "s16le",
		"pipe:1",
	}

	ctx, cancel := context.WithCancel(ctx)
	cmd := exec.CommandContext(ctx, ffmpeg, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, err
	}

	fc := &ffmpegCapture{cmd: cmd, cancel: cancel}
	fc.wg.Add(1)
	go func() {
		defer fc.wg.Done()
		readPCMChunks(stdout, onChunk)
	}()
	go drainStderr(stderr, onErr)

	return fc, nil
}

func resolveCaptureDevice(device string) (string, error) {
	d := strings.TrimSpace(device)
	if d != "" {
		return d, nil
	}
	if d = strings.TrimSpace(defaultSidecarDevice()); d != "" {
		return d, nil
	}
	if d = strings.TrimSpace(envconfig.AudioVirtualDevice()); d != "" {
		return d, nil
	}
	return "", errNoCaptureDevice
}

func (f *ffmpegCapture) stop() {
	f.cancel()
	_ = f.cmd.Wait()
	f.wg.Wait()
}

func readPCMChunks(r io.Reader, onChunk func(string)) {
	buf := make([]byte, 0, chunkBytes*4)
	scratch := make([]byte, chunkBytes)
	for {
		n, err := r.Read(scratch)
		if n > 0 {
			buf = append(buf, scratch[:n]...)
			for len(buf) >= chunkBytes {
				chunk := buf[:chunkBytes]
				buf = buf[chunkBytes:]
				onChunk(base64.StdEncoding.EncodeToString(chunk))
			}
		}
		if err != nil {
			if len(buf) > 0 {
				onChunk(base64.StdEncoding.EncodeToString(buf))
			}
			return
		}
	}
}

func drainStderr(r io.Reader, onErr func(string)) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line != "" && onErr != nil {
			onErr(line)
		}
	}
}
