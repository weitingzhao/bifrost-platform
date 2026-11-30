package releasepolicy

import "context"

// A signed policy may cover gitops_sync_app for the applications it names
// (sync_apps; walls review wall:123, decision 2026-11-25 #783): syncing an
// Argo application the platform's own release already syncs, such as the
// platform's PROD application, is the same change the covered release makes.
// A policy without sync_apps covers no sync, as before it existed; the Trade
// PROD application stays the Owner's (CORE-1 四) by not being listed, which
// the signed template's own tests hold.
const syncAction = "gitops_sync_app"

func (e *Engine) evaluateSync(ctx context.Context, params map[string]any) Decision {
	d := Decision{SHAs: map[string]string{}}
	app := str(params["name"])
	st := e.Status(ctx)
	if st.Frozen {
		d.Reasons = []string{"releases are frozen: " + st.FreezeReason + " (lift: " + UnfreezeCommand + ")"}
		return d
	}
	if !st.Valid || st.policy == nil {
		d.Reasons = append(append([]string{}, st.Reasons...), "sign a policy: "+SignCommand)
		return d
	}
	pol := st.policy
	d.PolicyID = pol.PolicyID
	d.Clauses = append(d.Clauses, "signature", "unexpired", "not_frozen")
	if app == "" || !contains(pol.SyncApps, app) {
		d.Reasons = []string{"application " + app + " is not in the policy's sync_apps"}
		return d
	}
	d.Clauses = append(d.Clauses, "sync_app:"+app)
	d.Auto = true
	return d
}
