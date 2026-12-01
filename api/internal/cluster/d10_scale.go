package cluster

import (
	"fmt"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/opscontext"
)

// refuseDaemonScaleUp blocks every replica increase of Deployment "daemon"
// while D10 is not UNLOCKED. A decrease, or the same count, is allowed.
// The deployment name is the canonical one (AGENT_FACTS §8a); Trade runs it in
// bifrost-dev, bifrost-stg and bifrost-prod. Any other namespace is held to
// the same rule so a second Deployment of that name cannot slip past.
func (s *Service) refuseDaemonScaleUp(name string, current, requested int32) error {
	if name != "daemon" || requested <= current {
		return nil
	}
	if s.d10Unlocked() {
		return nil
	}
	return fmt.Errorf("Trading execution is BLOCKED (D10). Daemon scale-up requires Owner unlock.")
}

// d10Unlocked reports whether D10 is UNLOCKED in both ops-context.yaml and
// d10.yaml beside it (opscontext.D10Status). Anything else, including a
// missing or unreadable file, is locked.
func (s *Service) d10Unlocked() bool {
	if s != nil && s.d10StatusFn != nil {
		return strings.EqualFold(strings.TrimSpace(s.d10StatusFn()), "UNLOCKED")
	}
	path := ""
	if s != nil {
		path = s.opsContextPath
	}
	return opscontext.D10Status(path) == "UNLOCKED"
}

// D10Unlocked is d10Unlocked for callers outside this package that gate on
// the same status.
func (s *Service) D10Unlocked() bool { return s.d10Unlocked() }
