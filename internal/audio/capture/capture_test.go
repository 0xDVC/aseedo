package capture

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestAvailableWithBuiltBinary(t *testing.T) {
	bin := buildAseedo(t)
	t.Setenv("ASEEDO_AUDIO_BIN", bin)
	if !Available() {
		t.Fatal("expected Available() true")
	}
	exe, args, err := ResolveSpawn()
	if err != nil {
		t.Fatal(err)
	}
	if len(args) != 1 || args[0] != "audio-capture" {
		t.Fatalf("args = %v, want [audio-capture]", args)
	}
	if exe != bin {
		t.Fatalf("exe = %q want %q", exe, bin)
	}
}

func TestStartReadyAndStop(t *testing.T) {
	bin := buildAseedo(t)
	t.Setenv("ASEEDO_AUDIO_BIN", bin)
	t.Setenv("ASEEDO_AUDIO_TEST_TONE", "1")

	frames := make(chan string, 4)
	errs := make(chan string, 1)
	s, err := Start("default", Callbacks{
		OnFrame: func(b64 string) {
			select {
			case frames <- b64:
			default:
			}
		},
		OnError: func(msg string) {
			select {
			case errs <- msg:
			default:
			}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()

	select {
	case b64 := <-frames:
		if b64 == "" {
			t.Fatal("empty audio frame")
		}
	case e := <-errs:
		t.Fatalf("unexpected error: %s", e)
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for test tone frame")
	}

	if err := s.Stop(); err != nil {
		t.Fatal(err)
	}
}

func buildAseedo(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	root := filepath.Join(filepath.Dir(file), "..", "..", "..")
	out := filepath.Join(t.TempDir(), "aseedo")
	cmd := exec.Command("go", "build", "-o", out, filepath.Join(root, "cmd", "aseedo"))
	cmd.Env = append(os.Environ(), "CGO_ENABLED=0")
	if outBytes, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build aseedo: %v\n%s", err, outBytes)
	}
	return out
}
