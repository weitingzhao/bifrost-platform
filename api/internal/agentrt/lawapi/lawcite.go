package lawapi

import (
	"net/http"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// HandlePostLawCiters is POST /laws/citers {commit_set, checked_at, citers}:
// the daily checkup's index of the places citing each law, computed on the
// map's universe. Kept only when it differs from the last one.
func (rt Routes) HandlePostLawCiters(w http.ResponseWriter, r *http.Request) {
	var ix lawstore.CitersIndex
	if !rt.Host.Decode(w, r, &ix) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out, err := lawstore.RecordCiters(r.Context(), rt.Host.DB(), who.Actor, ix)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, out)
}

// HandleGetLawCiters is GET /laws/citers?clause=: the newest index, and the
// places citing a law (all its clauses) or one clause when one is asked.
func (rt Routes) HandleGetLawCiters(w http.ResponseWriter, r *http.Request) {
	v, err := lawstore.Citers(r.Context(), rt.Host.DB(), r.URL.Query().Get("clause"))
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, v)
}
