// Package store is the data access of the agent runtime. It opens no HTTP.
// Every state change goes through eventlog.Append, the one path that writes
// an event (package eventlog, the base this package and the other domains
// write through).
package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/canon"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/rules"
)

// The runtime's rules (design v5 §5.2 「规则」, 决定 2026-10-14 option A):
// rows of agentrt.rule, append only, one version after another. What a rule
// says is what rules.Parse reads from the text stored with it; body_json is
// derived from that text and checked again on every read. A rule that needs
// the Owner's signature takes effect only with one made by the compiled-in
// key in the runtime's namespace; a tightening takes effect unsigned once the
// comparison with the version before shows it grants nothing more.

// ErrUnsigned is a rule that needs the Owner's signature and has none that
// verifies: anything but a shown tightening without one, a signature by
// another key or in another namespace, or no trust anchor compiled in.
var ErrUnsigned = errors.New("store: the rule needs the Owner's signature")

// ruleLock serializes the versions of one rule.
const ruleLock = 742111

// RuleStream is the event stream of one rule's versions and the rows they
// write.
func RuleStream(id string) string { return "rule:" + id }

// StoredRule is a version of a rule as the table has it, read again from its
// text.
type StoredRule struct {
	rules.Rule
	SignedBy string
}

// errBadRule is a stored rule that does not read: the runtime acts as if
// there were none.
var errBadRule = errors.New("store: a stored rule does not read")

// readRule parses a stored rule's text and checks the stored body_json is the
// canonical JSON of what the text says: a row whose two disagree is no rule.
func readRule(id string, version int, direction string, effective, expires time.Time, text string, body []byte,
	signedBy *string) (*StoredRule, error) {
	r, err := rules.Parse([]byte(text))
	if err != nil {
		return nil, fmt.Errorf("%w: rule %s v%d does not parse: %v", errBadRule, id, version, err)
	}
	want, err := r.BodyJSON()
	if err != nil {
		return nil, fmt.Errorf("%w: rule %s v%d: %v", errBadRule, id, version, err)
	}
	got, err := canon.Marshal(body)
	if err != nil || !bytes.Equal(got, want) || r.ID != id || r.Version != version {
		return nil, fmt.Errorf("%w: rule %s v%d: body_json is not what its text says", errBadRule, id, version)
	}
	if r.Direction != direction || !r.Effective.Equal(effective) || !r.Expires.Equal(expires) {
		return nil, fmt.Errorf("%w: rule %s v%d: its columns are not what its text says", errBadRule, id, version)
	}
	s := &StoredRule{Rule: r}
	if signedBy != nil {
		s.SignedBy = *signedBy
	}
	return s, nil
}

// LatestRule is the newest recorded version of a kind, in force or not.
func LatestRule(ctx context.Context, tx pgx.Tx, id string) (*StoredRule, error) {
	return latestRule(ctx, tx, id)
}

// RuleIDs are the rule kinds on record, with the tuning kind always listed.
func RuleIDs(ctx context.Context, tx pgx.Tx) ([]string, error) {
	rows, err := tx.Query(ctx, "SELECT rule_id FROM agentrt.rule UNION SELECT 'tuning' ORDER BY rule_id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// latestRule is the last version of a rule, whether in force or not; nil
// when there is none.
func latestRule(ctx context.Context, q pgx.Tx, id string) (*StoredRule, error) {
	var version int
	var direction, text string
	var body []byte
	var signedBy *string
	var effective, expires time.Time
	err := q.QueryRow(ctx, `SELECT rule_version, direction, effective_at, expires_at, body_text, body_json, signed_by FROM agentrt.rule
	  WHERE rule_id = $1 ORDER BY rule_version DESC LIMIT 1`, id).Scan(&version, &direction, &effective, &expires, &text, &body, &signedBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return readRule(id, version, direction, effective, expires, text, body, signedBy)
}

// CurrentRule is the rule in force at now: the last version that has taken
// effect, unless it has expired. nil means none is in force and the caller
// keeps the strictest default (proposal §2): an expired tightening never
// brings back the looser version before it.
func CurrentRule(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, id string, now time.Time) (*StoredRule, error) {
	return effectiveRule(ctx, q, id, now, false)
}

// effectiveRule preserves the latest effective configuration even after
// expiry, solely for controllers observing already-started work. It never
// grants authorization; CurrentRule is still the authorization entry point.
func effectiveRule(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, id string, now time.Time, includeExpired bool) (*StoredRule, error) {
	var version int
	var direction, text string
	var body []byte
	var signedBy *string
	var effective, expires time.Time
	err := q.QueryRow(ctx, `SELECT rule_version, direction, effective_at, expires_at, body_text, body_json, signed_by FROM agentrt.rule
	  WHERE rule_id = $1 AND effective_at <= $2 ORDER BY rule_version DESC LIMIT 1`, id, now).Scan(&version, &direction, &effective,
		&expires, &text, &body, &signedBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !includeExpired && !expires.After(now) {
		return nil, nil
	}
	return readRule(id, version, direction, effective, expires, text, body, signedBy)
}

// ruleRequest parses a rule's text for the route that names id.
func ruleRequest(id string, text []byte) (rules.Rule, error) {
	if rules.Retired(id) {
		return rules.Rule{}, eventlog.Invalid("rule %s is of a kind retired with the dispatch lane: it is no longer checked, proposed, signed or tightened", id)
	}
	r, err := rules.Parse(text)
	if err != nil {
		return rules.Rule{}, eventlog.Invalid("%v", err)
	}
	if r.ID != id {
		return rules.Rule{}, eventlog.Invalid("the text is rule %s, not %s", r.ID, id)
	}
	return r, nil
}

// follows checks r is the version after prev (or the first) and whether it
// only tightens prev.
func follows(prev *StoredRule, r rules.Rule) (tightens error, err error) {
	if prev == nil {
		if r.Version != 1 {
			return nil, eventlog.Invalid("rule %s has no version yet; this is version %d", r.ID, r.Version)
		}
		return errors.New("there is no version to tighten"), nil
	}
	if r.Version != prev.Version+1 {
		return nil, eventlog.Invalid("rule %s is at version %d; this is version %d", r.ID, prev.Version, r.Version)
	}
	return rules.Tightens(prev.Rule, r), nil
}

// CheckRule reads a rule's text as the sign and tighten routes would, writes
// nothing, and says what it is: the body that would be stored, the version
// before it, and whether it only tightens that one (so needs no signature).
func CheckRule(ctx context.Context, db eventlog.DB, id string, text []byte) (map[string]any, error) {
	r, err := ruleRequest(id, text)
	if err != nil {
		return nil, err
	}
	var out map[string]any
	err = readOnly(ctx, db, func(tx pgx.Tx) error {
		prev, lerr := latestRule(ctx, tx, id)
		if lerr != nil {
			return lerr
		}
		why, ferr := follows(prev, r)
		if ferr != nil {
			return ferr
		}
		out = map[string]any{"rule_id": r.ID, "rule_version": r.Version, "direction": r.Direction, "body": r.Doc(),
			"tightens": why == nil, "needs_signature": why != nil}
		if why != nil {
			out["why_not_tighter"] = why.Error()
		}
		if prev != nil {
			out["previous_version"] = prev.Version
		}
		changes, capacityErr := approvable(prev, r)
		out["capacity_approvable"] = capacityErr == nil
		if capacityErr == nil {
			out["capacity_changes"] = changes
		} else {
			out["why_not_capacity"] = capacityErr.Error()
		}
		// The browser presents this result; it never classifies authority.
		out["apply_via"] = "signature"
		if why == nil && r.Direction == rules.Tighten {
			out["apply_via"] = "tighten"
		} else if capacityErr == nil {
			out["apply_via"] = "capacity_approval"
		}
		return nil
	})
	return out, err
}

// readOnly runs f in a read-only transaction.
func readOnly(ctx context.Context, db eventlog.DB, f func(pgx.Tx) error) error {
	tx, err := db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	return f(tx)
}

// SignatureCheck says whether armored is a signature over message, in
// namespace, by the key anchor names; nil error means it is. The caller gives
// it to SignRule, so that the rules do not depend on who implements signatures
// (the route passes releasepolicy.VerifyAnchored).
type SignatureCheck func(armored, message []byte, namespace, anchor string) error

// SignRule takes a rule the Owner signed (`ssh-keygen -Y sign -n
// bifrost-agentrt-rule`): verify accepts the signature against anchor (the
// compiled-in key) over the exact text, the text parses, its header is the
// next version, and a rule marked tighten really is one. With no verify
// nothing has checked the signature, so the rule is refused as unsigned. The
// row, its event and the rows the rule writes (jobs, candidates, capability
// facts) go in one transaction.
func SignRule(ctx context.Context, db eventlog.DB, w actor.Writer, id string, text []byte, signature, anchor string, verify SignatureCheck) (map[string]any, error) {
	r, err := ruleRequest(id, text)
	if err != nil {
		return nil, err
	}
	if verify == nil {
		return nil, fmt.Errorf("%w: no signature check was given", ErrUnsigned)
	}
	if err := verify([]byte(signature), text, rules.Namespace, anchor); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUnsigned, err)
	}
	return writeRule(ctx, db, w, r, text, func(_ *StoredRule, why error) error {
		if r.Direction == rules.Tighten && why != nil {
			return eventlog.Invalid("the rule is marked tighten but %v", why)
		}
		return nil
	}, ruleRecord{signature: signature, signedBy: anchor})
}

// TightenRule takes a rule without a signature: only a version that the
// comparison with the one before shows grants nothing more, and that says so
// (direction tighten). Anything else needs the Owner's signature.
func TightenRule(ctx context.Context, db eventlog.DB, w actor.Writer, id string, text []byte) (map[string]any, error) {
	r, err := ruleRequest(id, text)
	if err != nil {
		return nil, err
	}
	if r.Direction != rules.Tighten {
		return nil, fmt.Errorf("%w: a rule marked %s is never taken unsigned", ErrUnsigned, r.Direction)
	}
	return writeRule(ctx, db, w, r, text, func(_ *StoredRule, why error) error {
		if why != nil {
			return fmt.Errorf("%w: it is not a tightening: %v", ErrUnsigned, why)
		}
		return nil
	}, ruleRecord{})
}

// ruleRecord is what lets a rule version take effect besides a shown
// tightening: the Owner's signature and the key it verified against, or the
// approval of a card for a capacity change (ruleapprove.go), with what the
// card showed.
type ruleRecord struct {
	signature, signedBy string
	approval            *ruleApproval
}

// writeRule writes r as the next version of its rule once allow, given the
// version before and whether r only tightens it, lets it. For a card's
// version (rec.approval) it asks first, under the same locks, whether that
// approval already wrote it (its executor retried) and answers what it wrote.
func writeRule(ctx context.Context, db eventlog.DB, w actor.Writer, r rules.Rule, text []byte, allow func(prev *StoredRule, why error) error,
	rec ruleRecord) (map[string]any, error) {
	var out map[string]any
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		actor.Hook("rule locked", r.ID)
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, hashtext($2))`, ruleLock, r.ID); err != nil {
			return err
		}
		if rec.approval != nil {
			done, err := rec.approval.done(ctx, tx, r)
			if err != nil || done != nil {
				out = done
				return err
			}
		}
		prev, err := latestRule(ctx, tx, r.ID)
		if err != nil {
			return err
		}
		why, err := follows(prev, r)
		if err != nil {
			return err
		}
		if err = allow(prev, why); err != nil {
			return err
		}
		out, err = insertRule(ctx, tx, w, r, text, rec)
		return err
	})
	return out, err
}

func insertRule(ctx context.Context, tx pgx.Tx, w actor.Writer, r rules.Rule, text []byte, rec ruleRecord) (map[string]any, error) {
	body, err := r.BodyJSON()
	if err != nil {
		return nil, err
	}
	signature, signedBy := rec.signature, rec.signedBy
	signed := signature != ""
	eventType := "rule_signed"
	switch {
	case rec.approval != nil:
		eventType = "rule_approved"
	case !signed:
		eventType = "rule_tightened"
	}
	evBody := map[string]any{"rule_id": r.ID, "rule_version": r.Version}
	var approvalID *string
	if a := rec.approval; a != nil {
		evBody["approval_id"], evBody["text_artifact_id"], evBody["changes"] = a.ID, a.TextArtifactID, capacityDoc(a.changes)
		approvalID = &a.ID
	}
	ev, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: RuleStream(r.ID), Type: eventType, Actor: w.Actor, Body: evBody})
	if err != nil {
		return nil, err
	}
	if approvalID == nil {
		_, err = tx.Exec(ctx, `INSERT INTO agentrt.rule (rule_id, rule_version, body_json, body_text, direction, signed_by, signature,
		    effective_at, expires_at, proposed_by_actor_id) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10)`,
			r.ID, r.Version, string(body), string(text), r.Direction, eventlog.Nullable(signedBy), eventlog.Nullable(signature), r.Effective, r.Expires, w.Actor)
	} else {
		// Only a card's version names approval_id (0013): the signed and
		// tighten routes write what they wrote before.
		_, err = tx.Exec(ctx, `INSERT INTO agentrt.rule (rule_id, rule_version, body_json, body_text, direction,
		    effective_at, expires_at, proposed_by_actor_id, approval_id) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)`,
			r.ID, r.Version, string(body), string(text), r.Direction, r.Effective, r.Expires, w.Actor, *approvalID)
	}
	if err != nil {
		return nil, err
	}
	var doc any
	if err = json.Unmarshal(body, &doc); err != nil {
		return nil, err
	}
	out := map[string]any{"rule_id": r.ID, "rule_version": r.Version, "direction": r.Direction, "signed": signed,
		"effective_at": r.Effective.Format(time.RFC3339), "expires_at": r.Expires.Format(time.RFC3339), "event_id": ev.EventID,
		"body": doc}
	if a := rec.approval; a != nil {
		out["approval_id"], out["changes"] = a.ID, capacityDoc(a.changes)
	}
	return out, nil
}

// RuleInForce is CurrentRule at the database's clock, in a read-only
// transaction of its own.
func RuleInForce(ctx context.Context, db eventlog.DB, id string) (*StoredRule, error) {
	if rules.Retired(id) {
		return nil, eventlog.Invalid("rule %s is of a kind retired with the dispatch lane; its signed versions stay in the record and nothing reads them", id)
	}
	var out *StoredRule
	err := readOnly(ctx, db, func(tx pgx.Tx) error {
		var now time.Time
		if err := tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now); err != nil {
			return err
		}
		var err error
		out, err = CurrentRule(ctx, tx, id, now)
		return err
	})
	return out, err
}

// ProposeRule records a rule a seat or a thread drafts for the Owner
// (rule_proposed): the text is kept as an artifact and nothing takes effect.
// It says whether the text would need his signature.
func ProposeRule(ctx context.Context, db eventlog.DB, w actor.Writer, key, id string, text []byte, reason string) (map[string]any, error) {
	if key == "" {
		return nil, eventlog.Invalid("an idempotency key is required")
	}
	if strings.TrimSpace(reason) == "" {
		return nil, eventlog.Invalid("a reason is required")
	}
	r, err := ruleRequest(id, text)
	if err != nil {
		return nil, err
	}
	request := map[string]any{"rule_id": id, "text": string(text), "reason": reason}
	return actor.IdempotentAs(ctx, db, w, "rules/proposals", key, request, nil, func(tx pgx.Tx) (map[string]any, error) {
		if err := actor.Ensure(ctx, tx, w, true); err != nil {
			return nil, err
		}
		prev, err := latestRule(ctx, tx, id)
		if err != nil {
			return nil, err
		}
		why, err := follows(prev, r)
		if err != nil {
			return nil, err
		}
		art, err := artifact.PutArtifact(ctx, tx, w.Actor, "other", "application/yaml", text)
		if err != nil {
			return nil, err
		}
		body := map[string]any{"rule_id": id, "rule_version": r.Version, "direction": r.Direction, "text_artifact_id": art, "reason": reason}
		if w.Token != "" {
			body["token"] = w.Token
		}
		ev, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: RuleStream(id), Type: "rule_proposed", Actor: w.Actor, Body: body})
		if err != nil {
			return nil, err
		}
		return map[string]any{"rule_id": id, "rule_version": r.Version, "text_artifact_id": art, "event_id": ev.EventID,
			"needs_signature": why != nil}, nil
	})
}

// What only the rules know, registered with the actor package: the day's
// limit of new threads where the tuning rule sets it. No holder of an
// agent's token is registered, so the actor package refuses every agent.
func init() {
	actor.RegisterThreadLimit(func(ctx context.Context, tx pgx.Tx) (int, error) {
		tune, err := tuningIn(ctx, tx)
		if err != nil {
			return 0, err
		}
		return tune.Int(rules.TuneThreadsPerDay), nil
	})
}

// inForce is CurrentRule at the database's clock; a stored rule that does
// not read counts as none.
// InForceIn is the rule of a kind in force inside the caller's transaction; a
// rule that does not read counts as none. The plan wiring reads the plan and
// card-auto rules through it.
func InForceIn(ctx context.Context, tx pgx.Tx, id string) (*StoredRule, error) {
	return inForce(ctx, tx, id)
}

func inForce(ctx context.Context, tx pgx.Tx, id string) (*StoredRule, error) {
	var now time.Time
	if err := tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now); err != nil {
		return nil, err
	}
	r, err := CurrentRule(ctx, tx, id, now)
	if errors.Is(err, errBadRule) {
		return nil, nil
	}
	return r, err
}

// The tuning rule (rules/tuning.go): the store's timeouts, retry counts and
// limits that the registry lists are read from the rule in force, once a
// pass or at the lease; without one (none in force, or one that does not
// read) every key keeps the code's default, the constant beside it. A nil
// *rules.Tuning is the defaults.

// tuningIn is the tuning rule in force in tx, nil when none is.
func tuningIn(ctx context.Context, tx pgx.Tx) (*rules.Tuning, error) {
	r, err := inForce(ctx, tx, rules.KindTuning)
	if err != nil || r == nil {
		return nil, err
	}
	return r.Tuning, nil
}

// ReadTuning is the tuning rule in force now, nil when none is: the
// controller reads it once a pass.
func ReadTuning(ctx context.Context, db eventlog.DB) (*rules.Tuning, error) {
	var t *rules.Tuning
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		t, err = tuningIn(ctx, tx)
		return err
	})
	return t, err
}

// RuleInList is one rule kind as the rule list shows it: the newest version
// that has taken effect, whether it is in force now, and when it ends. No
// text: the list answers which signed authorisations exist and until when.
type RuleInList struct {
	ID          string    `json:"rule_id"`
	Version     int       `json:"rule_version"`
	Direction   string    `json:"direction"`
	EffectiveAt time.Time `json:"effective_at"`
	ExpiresAt   time.Time `json:"expires_at"`
	InForce     bool      `json:"in_force"`
	Signed      bool      `json:"signed"`
}

// RulesInList reads the newest effective version of every rule kind, retired
// kinds left out, ordered by rule id (CORE-1 s8, 2026-11-30: audit counts the
// signed authorisations in force that have no end).
func RulesInList(ctx context.Context, db eventlog.DB) ([]RuleInList, error) {
	out := []RuleInList{}
	err := readOnly(ctx, db, func(tx pgx.Tx) error {
		var now time.Time
		if err := tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT DISTINCT ON (rule_id) rule_id, rule_version, direction, effective_at, expires_at, signed_by IS NOT NULL
		  FROM agentrt.rule WHERE effective_at <= $1 ORDER BY rule_id, rule_version DESC`, now)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r RuleInList
			if err := rows.Scan(&r.ID, &r.Version, &r.Direction, &r.EffectiveAt, &r.ExpiresAt, &r.Signed); err != nil {
				return err
			}
			if rules.Retired(r.ID) {
				continue
			}
			r.InForce = r.ExpiresAt.After(now)
			out = append(out, r)
		}
		return rows.Err()
	})
	return out, err
}
