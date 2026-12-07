package ledger

import (
	"regexp"
	"sort"
	"strings"
	"time"
)

// Observing is one delivered item of any line a short reading is being
// verified on (Verification.State verifying or overdue), as the overview
// lists them all at once so a page does not read the lines one by one (task
// m_01M96GSQ33KDC490ENYTWQ40RG, 10-cockpit/I34). The set is the one the
// lines' acceptance counts as shipped_verifying and verify_overdue. Stage is
// the Verification.State (verifying or overdue) and VerifyDue its verify_due
// (5-approvals/I31).
type Observing struct {
	Line      string     `json:"line"`
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	Stage     string     `json:"stage"`
	Round     string     `json:"round,omitempty"`
	ShippedAt *time.Time `json:"shipped_at"`
	VerifyDue *time.Time `json:"verify_due"`
	// Standards are the dated or read standards the item waits on, each
	// with its value against its target where a reading gives one.
	Standards []ObservedStandard `json:"standards"`
}

// ObservedStandard is one standard an observed item cites: its status and
// reason as the item's state read it, and the reading's value, target,
// direction and unit when the standard is bound to one (absent for a
// standard the audit judges).
type ObservedStandard struct {
	ID     string            `json:"id"`
	Status string            `json:"status"`
	Reason string            `json:"reason,omitempty"`
	By     string            `json:"by"` // reading or audit
	Value  *float64          `json:"value,omitempty"`
	Target *float64          `json:"target,omitempty"`
	Better string            `json:"better,omitempty"`
	Unit   string            `json:"unit,omitempty"`
	Labels map[string]string `json:"labels,omitempty"`
}

// standardRE is a standard's id. An item's evidence also carries the audit's
// conclusions on the item itself (Ref an artifact id); those are not a
// standard it waits on.
var standardRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}/S[1-9][0-9]{0,4}$`)

// observingOf lists the observed items of every line, by verify_due (none
// last), then line and id. standards holds every line's standards by id.
func observingOf(details []LineDetail, latest map[string]Version) []Observing {
	standards := map[string]StandardView{}
	for _, d := range details {
		for _, s := range d.Standards {
			standards[s.ID] = s
		}
	}
	out := []Observing{}
	for _, d := range details {
		for _, set := range [][]ItemView{d.Done.every, d.Items} {
			for _, iv := range set {
				if iv.Kind != KindItem || iv.Line != "" || (iv.verifyState() != VerifyVerifying && iv.verifyState() != VerifyOverdue) {
					continue
				}
				o := Observing{Line: latest[iv.ID].Line, ID: iv.ID, Title: iv.Title, Stage: iv.verifyState(), Round: latest[iv.ID].Round,
					ShippedAt: iv.ShippedAt, VerifyDue: iv.verifyDue(), Standards: []ObservedStandard{}}
				for _, ev := range iv.Evidence {
					if ev.Kind != "reading" && ev.Kind != "audit" || !standardRE.MatchString(ev.Ref) {
						continue
					}
					status, reason, _ := strings.Cut(ev.Note, ": ")
					os := ObservedStandard{ID: ev.Ref, Status: status, Reason: reason, By: ev.Kind}
					if sv, ok := standards[ev.Ref]; ok && sv.Reading != nil {
						t := sv.Reading.Target
						os.Value, os.Target, os.Better, os.Unit, os.Labels = sv.Reading.Value, &t, sv.Reading.Better, sv.Reading.Unit, sv.Reading.Labels
					}
					o.Standards = append(o.Standards, os)
				}
				out = append(out, o)
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].VerifyDue, out[j].VerifyDue
		switch {
		case a != nil && b != nil && !a.Equal(*b):
			return a.Before(*b)
		case (a == nil) != (b == nil):
			return a != nil
		case out[i].Line != out[j].Line:
			return out[i].Line < out[j].Line
		}
		return idLess(out[i].ID, out[j].ID)
	})
	return out
}
