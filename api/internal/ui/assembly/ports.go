// Package assembly is the ui domain's entry for the server.
//
// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same type.
package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/briefchecks"
	"github.com/weitingzhao/bifrost-platform/api/internal/briefpages"
	"github.com/weitingzhao/bifrost-platform/api/internal/briefsizes"
	"github.com/weitingzhao/bifrost-platform/api/internal/briefwidgets"
)

// BriefSizesHandlers (briefsizes) serves GET and PUT /agentrt/brief/sizes:
// each user's widget sizes on the brief (BRIEF-SPEC 5d).
type BriefSizesHandlers = briefsizes.Handlers

// BriefPagesHandlers (briefpages) serves GET and PUT /agentrt/brief/pages:
// each user's own summaries (BRIEF-SPEC 5f).
type BriefPagesHandlers = briefpages.Handlers

// BriefChecksHandlers (briefchecks) serves GET and PUT /agentrt/brief/checks:
// the hourly check of the brief's widgets against their sources.
type BriefChecksHandlers = briefchecks.Handlers

// BriefWidgetsHandlers (briefwidgets) serves GET and POST /agentrt/brief/widgets:
// the changes agents make to the brief's widgets by a call.
type BriefWidgetsHandlers = briefwidgets.Handlers
