// Package assembly is the station domain's entry for the server.
//
// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same value or type.
package assembly

import "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/capmiss"

// From capmiss: POST /agentrt/capability-misses, a find_capability search that found nothing.
type CapMissRoutes = capmiss.Routes
