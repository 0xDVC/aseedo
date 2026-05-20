package capturecmd

import (
	"encoding/json"
	"os"
)

const sampleRate = 24000

func emit(v map[string]interface{}) {
	_ = json.NewEncoder(os.Stdout).Encode(v)
}

func emitErr(msg string) {
	emit(map[string]interface{}{"type": "error", "message": msg})
}
