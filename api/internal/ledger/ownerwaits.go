package ledger

import (
	"regexp"
	"slices"
	"sort"
	"time"
)

// OwnerWait is an open item that says it waits on the Owner while no card or
// question carries it: nothing on his pages asks him for it. Cards and
// questions are what wait on him; these are listed apart and never counted
// with them (the shell line, 2026-12-09: nine such items on no page).
type OwnerWait struct {
	Line  string `json:"line"`
	ID    string `json:"id"`
	Title string `json:"title"`
	// What is the wait in the line's words.
	What  string     `json:"what"`
	Since *time.Time `json:"since,omitempty"`
	Until *time.Time `json:"until,omitempty"`
	// By is on when the wait names owner, words when its text does (which
	// may mention him without waiting on him).
	By string `json:"by"`
}

var ownerWordRE = regexp.MustCompile(`(?i)\bowner\b`)

// ownerWaits reads them from every line's open items: waiting (or past the
// wait's end), not delivered, with no request.
func ownerWaits(details []LineDetail, latest map[string]Version) []OwnerWait {
	out := []OwnerWait{}
	for _, d := range details {
		for _, iv := range d.Items {
			v := latest[iv.ID]
			if v.Kind != KindItem || v.Line != d.ID || v.Archived != "" || v.Request != "" ||
				iv.Status != StateBoundary && iv.Status != StateWarn || iv.Delivery != nil && iv.Delivery.Delivered {
				continue
			}
			w := OwnerWait{Line: v.Line, ID: v.ID, Title: v.Title, What: v.WaitingOn, Until: iv.Until, By: "words"}
			if v.Wait != nil {
				since := v.Wait.Since.UTC()
				w.What, w.Since = v.Wait.What, &since
				if slices.Contains(v.Wait.On, "owner") {
					w.By = "on"
				}
			}
			if w.By == "on" || ownerWordRE.MatchString(w.What) {
				out = append(out, w)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i].ID, out[j].ID) })
	return out
}
