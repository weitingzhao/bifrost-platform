package planstore

import (
	"bytes"
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A step's owner_signoff atoms are answered by the audit (decision
// 2026-12-02): the step is done when the newest audit conclusion about it
// says 达到. The atom keeps its name so the done rules already stored read
// on unchanged; a sign-off the Owner recorded before still counts.
//
// An audit conclusion is an artifact of kind verify, JSON, schema
// audit.conclusion/v1, stored by a thread that sits the audit domain, whose
// subject is {"kind": "plan_step", "id": <plan_node_id>}. The newest such
// conclusion about a step stands; one conclusion answers every owner_signoff
// atom of the step.

// AuditSchema, AuditSubjectKind and AuditReached are the conclusion's words
// this atom reads.
const (
	AuditSchema      = "audit.conclusion/v1"
	AuditSubjectKind = "plan_step"
	AuditReached     = "达到"
	// AuditDomain is the ownership table's id of the audit.
	AuditDomain = "audit"
	// auditCandidates bounds the conclusions read per step, newest first.
	auditCandidates = 20
)

// Auditors lists the actor ids (thread:<session>) that sit the audit domain
// now.
type Auditors func() []string

var auditorsSource atomic.Pointer[Auditors]

// SetAuditors wires who the audit is for this process; unset, or empty, no
// conclusion is read and only a recorded sign-off counts.
func SetAuditors(a Auditors) {
	if a == nil {
		auditorsSource.Store(nil)
		return
	}
	auditorsSource.Store(&a)
}

func auditors() []string {
	p := auditorsSource.Load()
	if p == nil {
		return nil
	}
	var out []string
	for _, id := range (*p)() {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if strings.HasPrefix(id, "local_") {
			id = "thread:" + id
		}
		out = append(out, id)
	}
	return out
}

type auditConclusion struct {
	Schema  string `json:"schema"`
	Verdict string `json:"verdict"`
	Subject struct {
		Kind string `json:"kind"`
		ID   string `json:"id"`
	} `json:"subject"`
	Attribution *ConclusionAttribution `json:"attribution"`
}

// ConclusionAttribution is a conclusion's attribution as the audit writes
// it: the category (法, Agent, 工具, 没核), where it goes, and why.
type ConclusionAttribution struct {
	Cause string `json:"cause"`
	To    string `json:"to"`
	Note  string `json:"note"`
}

// auditVerdict is the verdict of the newest audit conclusion about the
// step, "" when there is none.
func (f *stepFacts) auditVerdict() string {
	if f.err != nil {
		return ""
	}
	c, ok, err := newestConclusion(f.ctx, f.tx, AuditSubjectKind, f.step)
	if err != nil {
		f.err = err
		return ""
	}
	if !ok {
		return ""
	}
	return c.Verdict
}

// Conclusion is the newest audit conclusion about one subject.
type Conclusion struct {
	Verdict  string
	At       time.Time
	Artifact string
	By       string // the audit thread that stored it
	// Attribution is the conclusion's own, nil when it has none.
	Attribution *ConclusionAttribution
}

// NewestConclusion answers the newest audit.conclusion/v1 about the subject
// (kind, id) stored by a thread seated in the audit domain; ok is false when
// there is none.
func NewestConclusion(ctx context.Context, db eventlog.DB, kind, id string) (Conclusion, bool, error) {
	return NewestConclusionBy(ctx, db, kind, id, auditors())
}

// NewestConclusionBy is NewestConclusion with the writers named: an
// audit.conclusion/v1 stored by one of who. The audit line's own items are
// concluded by another line, so that no line judges itself.
func NewestConclusionBy(ctx context.Context, db eventlog.DB, kind, id string, who []string) (Conclusion, bool, error) {
	var c Conclusion
	var ok bool
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		c, ok, err = newestConclusionBy(ctx, tx, kind, id, who)
		return err
	})
	return c, ok, err
}

func newestConclusion(ctx context.Context, tx pgx.Tx, kind, id string) (Conclusion, bool, error) {
	return newestConclusionBy(ctx, tx, kind, id, auditors())
}

// newestConclusionBy reads the candidates by bytes first, so a body that is
// not JSON or not UTF-8 is skipped, never an error. The id is matched with
// its quotes, so LAW-1/s1 is not crowded out of the candidates by LAW-1/s10
// (audit, 2026-12-04).
func newestConclusionBy(ctx context.Context, tx pgx.Tx, kind, id string, who []string) (Conclusion, bool, error) {
	if len(who) == 0 {
		return Conclusion{}, false, nil
	}
	rows, err := tx.Query(ctx, `SELECT a.artifact_id, a.created_at, a.created_by_actor_id, b.body FROM agentrt.artifact a JOIN agentrt.artifact_blob b USING (artifact_id)
	  WHERE a.artifact_kind = 'verify' AND a.created_by_actor_id = ANY($1)
	    AND position(convert_to($2, 'UTF8') IN b.body) > 0 AND position(convert_to($3, 'UTF8') IN b.body) > 0
	  ORDER BY a.created_at DESC, a.artifact_id DESC LIMIT $4`, who, AuditSchema, strconv.Quote(id), auditCandidates)
	if err != nil {
		return Conclusion{}, false, err
	}
	defer rows.Close()
	for rows.Next() {
		var c Conclusion
		var body []byte
		if err := rows.Scan(&c.Artifact, &c.At, &c.By, &body); err != nil {
			return Conclusion{}, false, err
		}
		var doc auditConclusion
		if json.Unmarshal(bytes.TrimSpace(body), &doc) != nil {
			continue
		}
		if doc.Schema == AuditSchema && doc.Subject.Kind == kind && doc.Subject.ID == id {
			c.Verdict, c.Attribution = doc.Verdict, doc.Attribution
			return c, true, nil
		}
	}
	return Conclusion{}, false, rows.Err()
}

// NewestConclusions is NewestConclusion for every subject of kind at once:
// the newest conclusion about each id, from one read of the conclusions
// (a page that asks about many subjects reads them once, not once each).
func NewestConclusions(ctx context.Context, db eventlog.DB, kind string) (map[string]Conclusion, error) {
	return NewestConclusionsBy(ctx, db, kind, auditors())
}

// NewestConclusionsBy is NewestConclusions with the writers named, as
// NewestConclusionBy.
func NewestConclusionsBy(ctx context.Context, db eventlog.DB, kind string, who []string) (map[string]Conclusion, error) {
	out := map[string]Conclusion{}
	if len(who) == 0 {
		return out, nil
	}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT a.artifact_id, a.created_at, a.created_by_actor_id, b.body FROM agentrt.artifact a JOIN agentrt.artifact_blob b USING (artifact_id)
		  WHERE a.artifact_kind = 'verify' AND a.created_by_actor_id = ANY($1)
		    AND position(convert_to($2, 'UTF8') IN b.body) > 0
		    AND position(convert_to($3, 'UTF8') IN b.body) > 0
		  ORDER BY a.created_at DESC, a.artifact_id DESC`, who, AuditSchema, strconv.Quote(kind))
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var c Conclusion
			var body []byte
			if err := rows.Scan(&c.Artifact, &c.At, &c.By, &body); err != nil {
				return err
			}
			var doc auditConclusion
			if json.Unmarshal(bytes.TrimSpace(body), &doc) != nil {
				continue
			}
			if doc.Schema != AuditSchema || doc.Subject.Kind != kind || doc.Subject.ID == "" {
				continue
			}
			if _, seen := out[doc.Subject.ID]; seen {
				continue
			}
			c.Verdict, c.Attribution = doc.Verdict, doc.Attribution
			out[doc.Subject.ID] = c
		}
		return rows.Err()
	})
	return out, err
}
