package server

import (
	"encoding/json"

	"aseedo/internal/cost"
	"aseedo/internal/graph"
	"aseedo/internal/settings"
)

type message struct {
	Type                string                  `json:"type"`
	WSPath              string                  `json:"wsPath,omitempty"`
	SessionID           *int64                  `json:"sessionId,omitempty"`
	TranscriptionEngine string                  `json:"transcriptionEngine,omitempty"`
	// Audio: sidecar capture via ffmpeg (device name in audio:start).
	AudioCaptureSidecarAvailable bool   `json:"audioCaptureSidecarAvailable,omitempty"`
	RecommendedCaptureMode       string `json:"recommendedCaptureMode,omitempty"`
	RecommendedLoopbackDevice    string   `json:"recommendedLoopbackDevice,omitempty"`
	RecommendedSidecarDevice   string   `json:"recommendedSidecarDevice,omitempty"`
	SidecarCaptureDevices      []string `json:"sidecarCaptureDevices,omitempty"`
	Settings            settings.Sanitized      `json:"settings,omitempty"`
	Status              string                  `json:"status,omitempty"`
	Mode                string                  `json:"mode,omitempty"`
	Cost                *cost.Summary           `json:"cost,omitempty"`
	Graph               *graph.FlowGraph        `json:"graph,omitempty"`
	Message             string                  `json:"message,omitempty"`
	Patch               json.RawMessage         `json:"patch,omitempty"`
	Text                string                  `json:"text,omitempty"`
	Final               bool                    `json:"final,omitempty"`
	Ref                 string                  `json:"ref,omitempty"`
	Reason              string                  `json:"reason,omitempty"`
	CorrelationID       string                  `json:"correlationId,omitempty"`
	Candidates          []graph.NodeCandidate   `json:"candidates,omitempty"`
	ChosenNodeID        string                  `json:"chosenNodeId,omitempty"`
}
