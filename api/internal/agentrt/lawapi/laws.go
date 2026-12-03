package lawapi

import (
	"net/http"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// lands: LAW-1.1 kind: answer
// lands: LAW-1.10 kind: answer
// HandleGetLaws is GET /laws: the register of laws by number, each as it
// stands (its version, text, status and the card that last changed it), and
// for a law an approved card changed, its plan item and how many of its
// standards are reached, missed and unmeasured (closed loop, standard 2;
// lawstore.LawsView). Read-only. framework is the framework of laws itself
// (levels, fields, subjects, rules, states with their counts), so a page
// shows the frame even when no law is in force. domain (a domain id) narrows
// laws to the ones a seat of that domain works under (lawstore.ApplicableTo).
func (rt Routes) HandleGetLaws(w http.ResponseWriter, r *http.Request) {
	domain := r.URL.Query().Get("domain")
	if domain != "" && !lawstore.ValidDomain(domain) {
		rt.Host.Error(w, 400, "invalid", "domain is a domain id such as plan or approvals")
		return
	}
	laws, err := lawstore.LawsView(r.Context(), rt.Host.DB(), rt.Plans)
	if err != nil {
		rt.Host.Logf("laws: %v", err)
		rt.Host.Error(w, 503, "unavailable", "the register of laws is unavailable")
		return
	}
	if laws == nil {
		laws = []lawstore.LawView{}
	}
	plain := make([]lawstore.Law, len(laws))
	for i, l := range laws {
		plain[i] = l.Law
	}
	now := time.Now()
	// The purge queue (LAW-1 s5): numbers and times only; a queue that
	// cannot be read leaves the field out rather than failing the register.
	out := map[string]any{"framework": lawstore.TheFramework(plain, now), "laws": laws}
	if domain != "" {
		out["laws"] = lawstore.ApplicableTo(laws, domain)
		out["domain"] = domain
	}
	if q, err := lawstore.LawPurgeQueue(r.Context(), rt.Host.DB(), now); err == nil {
		out["purge"] = q
	} else {
		rt.Host.Logf("laws: purge queue: %v", err)
	}
	rt.Host.JSON(w, 200, out)
}
