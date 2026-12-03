package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/externalwork"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lineageapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/workregistration"
	"github.com/weitingzhao/bifrost-platform/api/internal/threadtitles"
)

// The lineage's parts the server binds into the runtime's routes and other
// domains' ports, named here so the server reaches the lineage only through
// this entry (TD-604).

// APIRoutes are the lineage's agent runtime routes.
type APIRoutes = lineageapi.Routes

// TitleStore keeps the threads' titles.
type TitleStore = threadtitles.Store

// NewTitleStore is threadtitles.NewStore.
var NewTitleStore = threadtitles.NewStore

// WorkSpans reads a work's registered spans, for the plan's routes.
var WorkSpans = workregistration.WorkSpans

// The external work records' refusals, for the runtime's error answers.
var (
	ErrNotOwnRecord     = externalwork.ErrNotOwnRecord
	ErrIdentityRequired = externalwork.ErrIdentityRequired
	ErrIdentityMismatch = externalwork.ErrIdentityMismatch
)

// ValidateExternalDescription checks an external work description.
var ValidateExternalDescription = externalwork.ValidateExternalDescription

// PrepareRecorderImport reads, checks and keeps a recorder log.
var PrepareRecorderImport = externalwork.PrepareRecorderImport
