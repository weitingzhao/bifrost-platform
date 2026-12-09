package evidenceread

import "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/evidence"

// UnitInstalls reads the units completed in [from, to) with a measured
// installation; the server lends it to the metrics readout.
var UnitInstalls = evidence.UnitInstalls
