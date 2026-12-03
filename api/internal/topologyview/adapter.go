package topologyview

// Adapter supplies deployment-specific knowledge. It neither probes nor acts:
// the caller supplies all observations before Build runs.
type Adapter struct {
	TargetNodes func(targetID, environment string) []string
	// Unprobed says which edge kinds the platform does not probe by design;
	// such an edge reads source kind_note. The UI engine words it by kind.
	Unprobed func(kind string) bool
}

func (a Adapter) targetNodes(targetID, environment string) []string {
	if a.TargetNodes == nil {
		return nil
	}
	return a.TargetNodes(targetID, environment)
}

func (a Adapter) unprobed(kind string) bool {
	return a.Unprobed != nil && a.Unprobed(kind)
}
