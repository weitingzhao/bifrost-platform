package lawapi

import (
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// seated answers 403 or 503 unless the writer sits in the domain, and returns
// the writer's actor id.
// wall: lawapi.seated law: LAW-20 三 reviewed: 2026-12-02 guards: a law's text version or an audit verdict written by a seat outside the plan or audit domain revoke: when LAW-20 三 no longer gives text to the plan seats and verdicts to the audit seats basis: wall_blocks
func (rt Routes) seated(w http.ResponseWriter, r *http.Request, domain, what string) (string, bool) {
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return "", false
	}
	if rt.SitsIn == nil {
		rt.Host.Error(w, http.StatusServiceUnavailable, "unavailable", "the roster is not bound")
		return "", false
	}
	sits, known := rt.SitsIn(who.Actor, domain)
	if !known {
		rt.Host.Error(w, http.StatusServiceUnavailable, "unavailable", "the map has not read the roster yet")
		return "", false
	}
	if !sits {
		rt.Host.Error(w, http.StatusForbidden, "forbidden", what+" is written only by a seat of the "+domain+" domain (LAW-20 三)")
		return "", false
	}
	return who.Actor, true
}

// HandlePostLawText is POST /laws/{code}/text {before, after, measures?, table, kinds?, batch}:
// the legislation line records one version of a law's text (LAW-20 三).
// Answers the version and whether it must be checked one by one.
func (rt Routes) HandlePostLawText(w http.ResponseWriter, r *http.Request) {
	var e lawstore.TextEdit
	if !rt.Host.Decode(w, r, &e) {
		return
	}
	who, ok := rt.seated(w, r, "plan", "a law's text")
	if !ok {
		return
	}
	v, err := lawstore.MaintainText(r.Context(), rt.Host.DB(), who, chi.URLParam(r, "code"), e)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, v)
}

type lawTextVerdictBody struct {
	Verdict string `json:"verdict"`
	Note    string `json:"note"`
}

// HandlePostLawTextVerdict is POST /laws/{code}/text/{version}/verdict {verdict, note}:
// the audit line's verdict on one text version; meaning_changed reverts it
// when it is the law as it stands.
func (rt Routes) HandlePostLawTextVerdict(w http.ResponseWriter, r *http.Request) {
	var b lawTextVerdictBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	v, err := strconv.Atoi(chi.URLParam(r, "version"))
	if err != nil || v < 1 {
		rt.Host.Error(w, http.StatusBadRequest, "invalid", "version is a positive number")
		return
	}
	who, ok := rt.seated(w, r, "audit", "a verdict on a law's text")
	if !ok {
		return
	}
	res, err := lawstore.JudgeText(r.Context(), rt.Host.DB(), who, chi.URLParam(r, "code"), v, b.Verdict, b.Note)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, res)
}

// lands: LAW-20.3 kind: measure
// HandleGetLawMaintenance is GET /laws/maintenance: LAW-20's readings (s-living),
// computed from the ledger now. Read-only.
func (rt Routes) HandleGetLawMaintenance(w http.ResponseWriter, r *http.Request) {
	out, err := lawstore.TextMaintenance(r.Context(), rt.Host.DB(), time.Now())
	if err != nil {
		rt.Host.Logf("laws maintenance: %v", err)
		rt.Host.Error(w, http.StatusServiceUnavailable, "unavailable", "the register is unavailable")
		return
	}
	rt.Host.JSON(w, http.StatusOK, out)
}
