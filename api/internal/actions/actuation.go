package actions

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sync"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuationpolicy"
)

// PlanSummary is the slice of a plan the classifier needs.
type PlanSummary struct {
	Ready      bool
	Namespaces []string
	Daemon     bool
	// Path and Objects feed the approval summary only.
	Path     string
	Objects  int
	Migrated int
}

var (
	actMu      sync.RWMutex
	actPolicy  *actuationpolicy.Policy
	planLookup func(ctx context.Context, planID string) (PlanSummary, error)
	// ruleChangeLookup reads what an agentrt_rule_approve draft changes.
	ruleChangeLookup func(ctx context.Context, params map[string]any) ([]RuleChange, error)
	// commandRunner is installed only by tests. ExecuteOwnerRunCommand never calls it.
	commandRunner func(ctx context.Context, command string) error
)

// SetActuationPolicy installs the allow-list used to classify the generic actions.
func SetActuationPolicy(p *actuationpolicy.Policy) {
	actMu.Lock()
	actPolicy = p
	actMu.Unlock()
}

// SetPlanLookup installs the plan reader used to classify apply_manifest.
func SetPlanLookup(fn func(ctx context.Context, planID string) (PlanSummary, error)) {
	actMu.Lock()
	planLookup = fn
	actMu.Unlock()
}

// RuleChange is one field an agentrt_rule_approve card changes, its old and
// new value as text ("none" where a version does not state it).
type RuleChange struct {
	Field, Old, New string
}

// SetRuleChangeLookup installs the reader of the fields an
// agentrt_rule_approve draft changes, for its card's summary.
func SetRuleChangeLookup(fn func(ctx context.Context, params map[string]any) ([]RuleChange, error)) {
	actMu.Lock()
	ruleChangeLookup = fn
	actMu.Unlock()
}

// SetCommandRunner installs a shell. owner_run_command does not call it.
func SetCommandRunner(fn func(ctx context.Context, command string) error) {
	actMu.Lock()
	commandRunner = fn
	actMu.Unlock()
}

func currentPolicy() *actuationpolicy.Policy {
	actMu.RLock()
	defer actMu.RUnlock()
	return actPolicy
}

func tierOf(s string) Tier {
	switch s {
	case "B":
		return TierB
	case "C":
		return TierC
	case "D":
		return TierD
	case "X":
		return TierX
	default:
		return TierX
	}
}

func classifyPlanManifest(_ context.Context, _ map[string]any) Tier {
	return TierB
}

func classifyApply(ctx context.Context, params map[string]any) Tier {
	p := currentPolicy()
	actMu.RLock()
	look := planLookup
	actMu.RUnlock()
	if p == nil || look == nil {
		// wall: action.apply_manifest.unread dup-of: action.apply_manifest
		return TierC
	}
	summary, err := look(ctx, str(params["plan_id"]))
	if err != nil || !summary.Ready {
		// wall: action.apply_manifest.unready dup-of: action.apply_manifest
		return TierC
	}
	if summary.Daemon {
		// wall: action.apply_manifest.daemon law: CORE-1 guards: a rendered daemon Deployment (D10)
		return TierX
	}
	tier, err := p.ManifestTier(summary.Namespaces, false)
	if err != nil {
		// wall: action.apply_manifest.outside law: LAW-6 guards: a namespace or kind outside the actuation policy
		return TierX
	}
	return tierOf(tier)
}

func classifyJob(_ context.Context, params map[string]any) Tier {
	p := currentPolicy()
	if p == nil {
		// wall: action.create_job_from_cronjob.unread dup-of: action.create_job_from_cronjob.outside
		return TierX
	}
	tier, err := p.JobTier(str(params["namespace"]))
	if err != nil {
		// wall: action.create_job_from_cronjob.outside law: LAW-6 guards: a namespace the actuation policy denies
		return TierX
	}
	return tierOf(tier)
}

func classifyProbe(_ context.Context, params map[string]any) Tier {
	p := currentPolicy()
	if p == nil {
		// wall: action.run_probe_pod.unread dup-of: action.run_probe_pod.outside
		return TierX
	}
	envFrom := str(params["env_from"]) != ""
	tier, err := p.ProbeTier(str(params["namespace"]), str(params["image"]), envFrom)
	if err != nil {
		// wall: action.run_probe_pod.outside law: LAW-6 guards: a namespace, image or env_from the actuation policy denies
		return TierX
	}
	return tierOf(tier)
}

// OwnerRunResult is the handoff stored on approve. The platform does not run
// the command: the approval stays approved until owner-run.sh (runner owner)
// or the host executor (runner host) claims it and posts the result.
func OwnerRunResult(approvalID, command string) map[string]any {
	if approvalID == "" {
		approvalID = "<id>"
	}
	sum := sha256.Sum256([]byte(command))
	script := fmt.Sprintf("bash scripts/owner/owner-run.sh %s", approvalID)
	return map[string]any{
		"recorded":             true,
		"executed_by_platform": false,
		"command":              command,
		"command_sha256":       hex.EncodeToString(sum[:]),
		"message":              "Run: " + script,
	}
}

// Handoff is the result stored on approve for an action the platform does
// not run itself (runner owner or host).
func Handoff(id, approvalID string, params map[string]any) any {
	switch id {
	case "owner_run_command":
		return OwnerRunResult(approvalID, str(params["command"]))
	case "rolling_reboot":
		return RollingRebootResult(approvalID)
	}
	return nil
}

// ExecuteOwnerRunCommand records the command. It does not call commandRunner.
func ExecuteOwnerRunCommand(ctx context.Context, params map[string]any) (any, error) {
	id := ""
	if rc := chi.RouteContext(ctx); rc != nil {
		id = rc.URLParam("id")
	}
	return OwnerRunResult(id, str(params["command"])), nil
}
