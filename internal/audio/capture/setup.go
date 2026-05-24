package capture

import (
	"fmt"
	"os"
	"runtime"
	"strings"

	"aseedo/internal/envconfig"
)

// RunSetup implements `aseedo audio-setup` (ffmpeg + BlackHole loopback on macOS).
func RunSetup() error {
	if runtime.GOOS != "darwin" {
		fmt.Fprintf(os.Stdout, "audio-setup: %s — use sidecar with an explicit device\n", runtime.GOOS)
		return nil
	}

	device := strings.TrimSpace(PreferredLoopbackDevice())
	if device == "" {
		device = envconfig.AudioVirtualDevice()
	}
	if device != "" {
		fmt.Fprintf(os.Stdout, "audio-setup: loopback device found: %q\n", device)
		printSetupUsage(device)
		return nil
	}

	fmt.Fprintln(os.Stdout, "audio-setup: no BlackHole input found in ffmpeg device list")
	fmt.Fprintln(os.Stdout, "")
	fmt.Fprintln(os.Stdout, "Install BlackHole 2ch:")
	fmt.Fprintln(os.Stdout, "  brew install blackhole-2ch")
	fmt.Fprintln(os.Stdout, "")
	fmt.Fprintln(os.Stdout, "Then restart coreaudiod:")
	fmt.Fprintln(os.Stdout, "  sudo killall coreaudiod")
	fmt.Fprintln(os.Stdout, "")
	fmt.Fprintln(os.Stdout, "Verify:")
	fmt.Fprintln(os.Stdout, "  aseedo audio-setup")
	return fmt.Errorf("audio-setup: install BlackHole and re-run")
}

func printSetupUsage(device string) {
	fmt.Fprintln(os.Stdout, "")
	voice := strings.TrimSpace(RecommendedSidecarDevice())
	if voice != "" && voice != device {
		fmt.Fprintf(os.Stdout, "audio-setup: voice capture default: %q (use in Aseedo Sidecar for speaking)\n", voice)
	}
	fmt.Fprintln(os.Stdout, "")
	fmt.Fprintln(os.Stdout, "Aseedo UI: Audio → Sidecar → pick your microphone from the dropdown")
	fmt.Fprintln(os.Stdout, "")
	fmt.Fprintln(os.Stdout, "Optional — loopback only (system playback, not your voice):")
	fmt.Fprintf(os.Stdout, "  export ASEEDO_AUDIO_VIRTUAL_DEVICE=%q\n", device)
	fmt.Fprintln(os.Stdout, "")
	fmt.Fprintln(os.Stdout, "To capture meeting/system playback:")
	fmt.Fprintln(os.Stdout, "  • Set system output to", device)
	fmt.Fprintln(os.Stdout, "  • Keep your real microphone for calls (do not select BlackHole as the call mic)")
	fmt.Fprintln(os.Stdout, "  • For voice-only diagramming, use MacBook mic in sidecar")
	fmt.Fprintln(os.Stdout, "")
}
