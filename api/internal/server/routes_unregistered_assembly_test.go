package server

// Routes served before 2026-11-22 whose handler is in a assembly package and that
// have no contract row yet (routes_registered_test.go). The list only
// shrinks: a route leaves when its domain registers it.
var _ = heldUnregistered(
	"GET /api/v1/agentrt/whoami",
	"GET /api/v1/bus/problems",
	"GET /api/v1/delivery/released",
	"GET /api/v1/readings/evaluation",
)
