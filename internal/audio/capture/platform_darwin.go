//go:build darwin

package capture

import "aseedo/internal/audio/capturecmd"

func ListSidecarDevices() []string {
	return capturecmd.DarwinAudioDeviceList()
}

func RecommendedSidecarDevice() string {
	return capturecmd.DefaultSidecarDevice()
}

func PreferredLoopbackDevice() string {
	return capturecmd.PreferredLoopbackDevice()
}
