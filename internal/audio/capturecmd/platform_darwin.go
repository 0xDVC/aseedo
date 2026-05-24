//go:build darwin

package capturecmd

import (
	"os/exec"
	"regexp"
	"strconv"
	"strings"
)

var (
	darwinLoopbackNeedles = []string{"aseedo audio", "aseedo loopback", "blackhole"}
	darwinVoiceNeedles    = []string{"macbook pro microphone", "cryptdvc microphone"}
)

func platformName() string { return "darwin" }

func audioInputSpec(device string) (audioInput, error) {
	d := strings.TrimSpace(device)
	if d == "" || d == "default" {
		return audioInput{format: "avfoundation", device: ":0"}, nil
	}
	if strings.HasPrefix(d, ":") {
		return audioInput{format: "avfoundation", device: d}, nil
	}
	if _, err := strconv.Atoi(d); err == nil {
		return audioInput{format: "avfoundation", device: ":" + d}, nil
	}
	return audioInput{format: "avfoundation", device: ":" + d}, nil
}

func captureBackendNote() string {
	return "ffmpeg avfoundation (install ffmpeg: brew install ffmpeg)"
}

func defaultSidecarDevice() string {
	devices := darwinAudioDeviceList()
	if d := pickDarwinDeviceByNeedles(devices, darwinVoiceNeedles); d != "" {
		return d
	}
	return pickDarwinDeviceByNeedles(devices, darwinLoopbackNeedles)
}

// PreferredLoopbackDevice scans AVFoundation inputs for Aseedo Audio or BlackHole.
func PreferredLoopbackDevice() string {
	return pickDarwinDeviceByNeedles(darwinAudioDeviceList(), darwinLoopbackNeedles)
}

// DefaultSidecarDevice picks a capture input when the user did not name one.
func DefaultSidecarDevice() string {
	return defaultSidecarDevice()
}

// DarwinAudioDeviceList returns AVFoundation audio input names (ffmpeg).
func DarwinAudioDeviceList() []string {
	return darwinAudioDeviceList()
}

func darwinAudioDeviceList() []string {
	ffmpeg, err := resolveFFmpeg()
	if err != nil {
		return nil
	}
	out, _ := exec.Command(ffmpeg, "-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", "").CombinedOutput()
	return darwinAudioDevices(string(out))
}

func pickDarwinDeviceByNeedles(devices []string, needles []string) string {
	if len(devices) == 0 {
		return ""
	}
	for _, needle := range needles {
		for _, device := range devices {
			if strings.Contains(strings.ToLower(device), needle) {
				return device
			}
		}
	}
	return ""
}

func darwinAudioDevices(output string) []string {
	inAudio := false
	var devices []string
	re := regexp.MustCompile(`^\[[^\]]+\]\s+\[[0-9]+\]\s+(.+)$`)
	for _, line := range strings.Split(output, "\n") {
		if strings.Contains(line, "AVFoundation audio devices:") {
			inAudio = true
			continue
		}
		if strings.Contains(line, "AVFoundation video devices:") {
			inAudio = false
			continue
		}
		if !inAudio {
			continue
		}
		m := re.FindStringSubmatch(strings.TrimSpace(line))
		if len(m) == 2 {
			devices = append(devices, strings.TrimSpace(m[1]))
		}
	}
	return devices
}
