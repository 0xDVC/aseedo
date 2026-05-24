package capturecmd

// audioInput is ffmpeg -f / -i for one capture backend.
type audioInput struct {
	format string
	device string
}
