package evalreadings

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// AuditConclusionDefinitionVersion is audit_conclusions' version.
// 2: law_standard and alert conclusions are counted too (audit's reply
// m_01M96H67V5, 12-06).
const AuditConclusionDefinitionVersion = "2"

// auditConclusionSchema is the body schema the audit writes its conclusions
// in (planstore.AuditSchema).
const auditConclusionSchema = "audit.conclusion/v1"

// auditConclusionKinds are the subjects audit_conclusions counts; a
// conclusion about another kind (plan_step) is read by the plan, not here.
var auditConclusionKinds = map[string]bool{"ledger_item": true, "standard": true, "law_standard": true, "alert": true}

// auditNoteIDs bounds the ids a row's note lists.
const auditNoteIDs = 40

// Auditors lists the actor ids (thread:<session>) that sit the audit's seat
// now and sat it before (the roster's successions), the only writers whose
// conclusions count.
type Auditors func() []string

// auditConclusionRow is one verify artifact an auditor stored.
type auditConclusionRow struct {
	ID         string
	At         time.Time
	Supersedes string // the artifact's supersedes_artifact_id
	Body       []byte
}

// readAuditConclusions reads the verify artifacts the writers stored before
// to that name the conclusion schema; the body is decoded by the caller.
func readAuditConclusions(ctx context.Context, tx pgx.Tx, who []string, to time.Time) ([]auditConclusionRow, error) {
	rows, err := tx.Query(ctx, `SELECT a.artifact_id, a.created_at, coalesce(a.supersedes_artifact_id, ''), b.body
	  FROM agentrt.artifact a JOIN agentrt.artifact_blob b USING (artifact_id)
	  WHERE a.artifact_kind = 'verify' AND a.created_by_actor_id = ANY($1) AND a.created_at < $2
	    AND position(convert_to($3, 'UTF8') IN b.body) > 0
	  ORDER BY a.created_at, a.artifact_id`, who, to, auditConclusionSchema)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []auditConclusionRow
	for rows.Next() {
		var r auditConclusionRow
		if err := rows.Scan(&r.ID, &r.At, &r.Supersedes, &r.Body); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// auditConclusionReadings: audit_conclusions, the audit's conclusions made
// in the window about ledger items, standards, law standards and alerts, one per subject (the
// newest in the window; one another conclusion supersedes is not counted),
// by verdict, subject kind and line. Every conclusion an auditor stores is
// kept, so none in the window is a measured 0; without the auditors it is
// unmeasured.
func (s ledgerSource) auditConclusionReadings(w Window) []Reading {
	const name = "audit_conclusions"
	d := def("agentrt.artifact kind verify, body schema "+auditConclusionSchema+", stored by a thread that sits the audit's seat now or sat it before (the roster and its successions)",
		"per subject (subject.kind, subject.id) of kind ledger_item, standard, law_standard or alert, the newest conclusion created in the window; a conclusion another one stored before the window's end supersedes (supersedes_artifact_id, or the body's supersedes) is not counted; counted by verdict, subject_kind and line (subject.id before its first /: a ledger line, or the law of a law_standard; alert for an alert); a writer is counted for every conclusion it stored, whenever in its tenure; the note lists the counted subjects")
	d.Version, d.Code, d.bySeat = AuditConclusionDefinitionVersion, "api/internal/evalreadings/auditconclusions.go", true
	unmeasured := func(note string) []Reading {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: note}, false)}
	}
	if s.auditors == nil || s.auditConclusions == nil {
		return unmeasured("the audit's seat is not wired to this readout")
	}
	who := s.auditors()
	if len(who) == 0 {
		return unmeasured("no thread sits the audit's seat in the roster")
	}
	rows, err := s.auditConclusions(who, w.To)
	if err != nil {
		return unmeasured("conclusions not read: " + err.Error())
	}
	type doc struct {
		Schema     string `json:"schema"`
		Verdict    string `json:"verdict"`
		Supersedes string `json:"supersedes"`
		Subject    struct {
			Kind string `json:"kind"`
			ID   string `json:"id"`
		} `json:"subject"`
	}
	type concl struct {
		id, verdict, kind, subject string
		at                         time.Time
	}
	superseded := map[string]bool{}
	var kept []concl
	for _, r := range rows {
		var c doc
		if json.Unmarshal(bytes.TrimSpace(r.Body), &c) != nil || c.Schema != auditConclusionSchema {
			continue
		}
		if r.Supersedes != "" {
			superseded[r.Supersedes] = true
		}
		if c.Supersedes != "" {
			superseded[c.Supersedes] = true
		}
		if !auditConclusionKinds[c.Subject.Kind] || c.Subject.ID == "" || !in(r.At, w) {
			continue
		}
		kept = append(kept, concl{id: r.ID, verdict: strings.TrimSpace(c.Verdict), kind: c.Subject.Kind, subject: c.Subject.ID, at: r.At})
	}
	newest := map[[2]string]concl{}
	for _, c := range kept {
		if superseded[c.id] {
			continue
		}
		k := [2]string{c.kind, c.subject}
		if o, ok := newest[k]; !ok || c.at.After(o.at) || (c.at.Equal(o.at) && c.id > o.id) {
			newest[k] = c
		}
	}
	type key struct{ verdict, kind, line string }
	by := map[key][]string{}
	for _, c := range newest {
		// A ledger subject's line and a law standard's law (LAW-19/s3 ->
		// LAW-19) are the id before its first /; an alert's is alert.
		line, _, _ := strings.Cut(c.subject, "/")
		if c.kind == "alert" {
			line = "alert"
		}
		v := c.verdict
		if v == "" {
			v = lineUnknown
		}
		k := key{v, c.kind, line}
		by[k] = append(by[k], c.subject)
	}
	if len(by) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: fmt.Sprintf("%d conclusions read; none in the window", len(rows))}, false)
		measuredZero(&r)
		return []Reading{r}
	}
	keys := make([]key, 0, len(by))
	for k := range by {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, b := keys[i], keys[j]
		if a.verdict != b.verdict {
			return a.verdict < b.verdict
		}
		if a.kind != b.kind {
			return a.kind < b.kind
		}
		return a.line < b.line
	})
	out := make([]Reading, 0, len(keys))
	for _, k := range keys {
		ids := by[k]
		sort.Strings(ids)
		note := strings.Join(ids, ", ")
		if len(ids) > auditNoteIDs {
			note = strings.Join(ids[:auditNoteIDs], ", ") + fmt.Sprintf(" and %d more", len(ids)-auditNoteIDs)
		}
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"verdict": k.verdict, "subject_kind": k.kind, "line": k.line},
			Value: count(len(ids)), Unit: "count", Samples: len(ids), Window: w, Definition: d, Note: note}, false))
	}
	return out
}
