package delivery

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

// Release-window gate (TD-162). The rules match scripts/release/window_decision.py
// decide_api: one ConfigMap, `what` is a comma-separated repo list, and a caller
// who is not the holder is refused. windowPipelines must equal that file's
// table; TestWindowPipelinesMatchInfraWindowDecision reads the pinned infra.

const releaseWindowConfigMap = "bifrost-release-window"
const releaseWindowDataKey = "window.json"

// One release-window table supplies repository coverage and the pipelines
// requiring a pre-existing window for session-owned starts.
type windowPipeline struct {
	repos    map[string]bool
	required bool
}

var windowPipelines = map[string]windowPipeline{
	"bifrost-deliver-research":       {setOf("bifrost-research"), true},
	"bifrost-build-research-dagster": {setOf("bifrost-research"), true},
	"bifrost-build-market-data":      {setOf("bifrost-platform-plugin-market-data"), true},
	"bifrost-build-flex-query":       {setOf("bifrost-platform-plugin-flex-query"), true},
	"bifrost-build-ib-gateway":       {setOf("bifrost-platform-plugin"), true},
	"bifrost-deliver-stg":            {setOf("bifrost-trade-core", "bifrost-trade-api", "bifrost-trade-worker", "bifrost-trade-frontend", "bifrost-trade-infra"), false},
	"bifrost-deliver-prod":           {setOf("bifrost-trade-core", "bifrost-trade-api", "bifrost-trade-worker", "bifrost-trade-frontend", "bifrost-trade-infra"), false},
	"bifrost-deliver-platform":       {setOf("bifrost-platform", "bifrost-ui"), false},
	"bifrost-deliver-platform-prod":  {setOf("bifrost-platform", "bifrost-ui"), false},
	"bifrost-build-lobby":            {setOf("bifrost-platform", "bifrost-ui"), false},
}

// windowFreePipelines start whoever holds the release window, and whether one
// is held: each builds one image under its own commit and deploys nothing (a
// pin push deploys it), so a run replaces nothing that runs and holds up no
// one's release. bifrost-build-widgets is the Lobby (bifrost-platform-widgets),
// released on its own and never waiting on the platform's window (2026-12-12,
// task m_01M9MP6SS5W2KF9FWXZPY92X7G). They are in neither window table (here
// and infra scripts/release/window_decision.py) and carry no window task.
var windowFreePipelines = map[string]bool{
	"bifrost-build-widgets": true,
}

// Revisions that must be a full git SHA (TD-95, TD-122).
var shaRevisionPipelines = map[string]bool{
	"bifrost-deliver-research":       true,
	"bifrost-build-research-dagster": true,
	"bifrost-build-ib-gateway":       true,
	"bifrost-build-operator-plane":   true,
	"bifrost-build-lobby":            true,
	"bifrost-build-widgets":          true,
}

func setOf(names ...string) map[string]bool {
	out := make(map[string]bool, len(names))
	for _, n := range names {
		out[n] = true
	}
	return out
}

func parseWhat(what string) map[string]bool {
	out := map[string]bool{}
	for _, part := range strings.Split(what, ",") {
		part = strings.TrimSpace(part)
		if part != "" {
			out[part] = true
		}
	}
	return out
}

func intersects(a, b map[string]bool) bool {
	for k := range a {
		if b[k] {
			return true
		}
	}
	return false
}

func isFullGitSHA(revision string) bool {
	rev := strings.TrimSpace(revision)
	if len(rev) != 40 {
		return false
	}
	for _, c := range rev {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

func requiresFullSHA(pipeline string) bool {
	return shaRevisionPipelines[pipeline]
}

func mustHoldWindow(pipeline string) bool { return windowPipelines[pipeline].required }

func requiredRepos(pipeline string) (map[string]bool, bool) {
	p, ok := windowPipelines[pipeline]
	return p.repos, ok
}

func sortedKeys(set map[string]bool) string {
	names := make([]string, 0, len(set))
	for k := range set {
		names = append(names, k)
	}
	// Small fixed sets; a simple sort keeps the refusal text stable.
	for i := 1; i < len(names); i++ {
		for j := i; j > 0 && names[j] < names[j-1]; j-- {
			names[j], names[j-1] = names[j-1], names[j]
		}
	}
	return strings.Join(names, ",")
}

// decideReleaseWindow returns "" to allow, or a REFUSED message.
// found is false when the ConfigMap is absent. callerWho must equal the
// holder's who whenever a window is open.
func releaseWindowExpired(window map[string]any, now time.Time) bool {
	if window == nil {
		return false
	}
	raw, _ := window["expires_at"].(string)
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return false
	}
	exp, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return false
	}
	return !now.Before(exp)
}

func decideReleaseWindow(found bool, window map[string]any, pipeline, callerWho string) string {
	if windowFreePipelines[pipeline] {
		return ""
	}
	if found && releaseWindowExpired(window, time.Now().UTC()) {
		found = false
		window = nil
	}
	if !found || window == nil {
		if mustHoldWindow(pipeline) {
			repos, _ := requiredRepos(pipeline)
			return fmt.Sprintf(
				"REFUSED: no release window for %s. Open one first: release.sh hold --what %s",
				pipeline, sortedKeys(repos))
		}
		return ""
	}
	// Every refusal carries the same actionable holder details.
	detail := fmt.Sprintf(" (held since=%v expires=%v)", window["started_at"], window["expires_at"])
	whatStr, _ := window["what"].(string)
	holder, _ := window["who"].(string)
	if holder == "" {
		holder = "unknown"
	}
	what := parseWhat(whatStr)
	whatStr += detail
	repos, known := requiredRepos(pipeline)
	if !known {
		return fmt.Sprintf(
			"REFUSED: release window held by %s (what=%s); %s is not part of that release",
			holder, whatStr, pipeline)
	}
	if !intersects(what, repos) {
		return fmt.Sprintf(
			"REFUSED: release window held by someone else (who=%s what=%s); %s needs one of %s",
			holder, whatStr, pipeline, sortedKeys(repos))
	}
	if strings.TrimSpace(callerWho) == "" {
		return fmt.Sprintf(
			"REFUSED: missing who; pass who matching the release window holder (who=%s what=%s)",
			holder, whatStr)
	}
	if strings.TrimSpace(callerWho) != holder {
		return fmt.Sprintf(
			"REFUSED: release window held by someone else (who=%s what=%s)",
			holder, whatStr)
	}
	return ""
}

func (s *Service) readReleaseWindow(ctx context.Context) (bool, map[string]any, error) {
	clientset, _, err := s.cluster.KubernetesClient()
	if err != nil {
		return false, nil, err
	}
	cm, err := clientset.CoreV1().ConfigMaps(s.PipelinesNamespace()).Get(kubemetrics.WithSite(ctx, "window.read"), releaseWindowConfigMap, metav1.GetOptions{})
	if apierrors.IsNotFound(err) {
		return false, nil, nil
	}
	if err != nil {
		return false, nil, err
	}
	raw := ""
	if cm.Data != nil {
		raw = cm.Data[releaseWindowDataKey]
	}
	if strings.TrimSpace(raw) == "" {
		return false, nil, nil
	}
	var window map[string]any
	if err := json.Unmarshal([]byte(raw), &window); err != nil {
		return false, nil, fmt.Errorf("release window is not JSON: %w", err)
	}
	return true, window, nil
}

func (s *Service) releaseWindowMessage(ctx context.Context, pipeline, callerWho string) string {
	if isCIPipeline(pipeline) {
		return ""
	}
	cs, _, err := s.cluster.KubernetesClient()
	if err != nil {
		if mustHoldWindow(pipeline) {
			return fmt.Sprintf("REFUSED: cannot read the release window (%v)", err)
		}
		return ""
	}
	rec, found, err := getReleaseWindow(windowContext(ctx, s.windowRecorder), cs, s.PipelinesNamespace(), time.Now().UTC())
	if err != nil {
		if mustHoldWindow(pipeline) {
			return fmt.Sprintf("REFUSED: cannot read the release window (%v)", err)
		}
		return ""
	}
	var window map[string]any
	if found {
		window = rec.asMap()
	}
	message := decideReleaseWindow(found, window, pipeline, callerWho)
	if message != "" {
		repos, _ := requiredRepos(pipeline)
		recordWindow(windowContext(ctx, s.windowRecorder), s.PipelinesNamespace(), "refused", windowRecord{Who: strings.TrimSpace(callerWho), What: sortedKeys(repos), Env: rec.Env, Reason: "pipeline_window", StartedAt: time.Now().UTC().Format(time.RFC3339)}, "", rec.Who)
	}
	return message
}
