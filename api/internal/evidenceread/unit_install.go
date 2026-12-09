package evidenceread

import "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/evidence"

// UnitInstall is one completed unit run whose dependency installation was
// measured, as the metrics readout reads it.
type UnitInstall = evidence.UnitInstall

// UnitInstalls reads the units completed in [from, to) with a measured
// installation.
var UnitInstalls = evidence.UnitInstalls
