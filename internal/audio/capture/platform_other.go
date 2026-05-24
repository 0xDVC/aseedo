//go:build !darwin

package capture

func ListSidecarDevices() []string {
	return nil
}

func RecommendedSidecarDevice() string {
	return ""
}

func PreferredLoopbackDevice() string {
	return ""
}
