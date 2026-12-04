// Package assembly is the law domain's (seat plan) entry for the server.
//
// The parts of the law register and its routes the server binds, named here
// so the server reaches the domain only through this entry (TD-604). Each is
// the same value or type.
package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// From lawapi.
type Routes = lawapi.Routes

// From lawstore.
type CitersNotify = lawstore.CitersNotify
type LawCard = lawstore.LawCard
type LawPlan = lawstore.LawPlan
type LawPlansOf = lawstore.LawPlansOf
type LawStep = lawstore.LawStep
type Loop = lawstore.Loop
type StandardGrade = lawstore.StandardGrade
type StepAttribution = lawstore.StepAttribution

const EnforceOn = lawstore.EnforceOn

var CardsInRegister = lawstore.CardsInRegister
var CheckLawCard = lawstore.CheckLawCard
var DBLawLookup = lawstore.DBLawLookup
var ErrRegisterBehind = lawstore.ErrRegisterBehind
var LawCardSummary = lawstore.LawCardSummary
var LawName = lawstore.LawName
var LawsView = lawstore.LawsView
var NotifyCiters = lawstore.NotifyCiters
var OwnerPresenceSince = lawstore.OwnerPresenceSince
var ReadLawAmend = lawstore.ReadLawAmend
var SetStandardGrades = lawstore.SetStandardGrades
var TranscribeLaws = lawstore.TranscribeLaws
