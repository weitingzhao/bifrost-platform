package ledger

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
)

// An item stays delivered (10-cockpit/G1, 12-06): once every commit it named
// on main was live, under a version of the item that did not say more, the
// item is delivered from that moment on. A commit with the same Work id that
// comes later is in flight (Delivery.InFlight), and moves neither delivered
// nor items_delivered. PROD 2026-12-06 16:48–16:54 CT: G1 read 9, 8, 10 of
// 12 delivered while new commits of delivered items went from main to PROD.
//
// Nothing is stored for it: the moment is read again on every page from the
// item's versions and its commits' live times, both kept already.

// Stages counts an item's commits that are not live, by how far each got;
// PROD (or applied, or on main with no release step) is live and counted in
// none.
type Stages struct {
	NotOnMain int `json:"not_on_main"`
	// OnMain: on main, no STG release carried it.
	OnMain int `json:"on_main"`
	// OnSTG: an STG release carried it, no PROD release yet.
	OnSTG int `json:"on_stg"`
	// STGUnread counts the OnMain commits whose STG is not read: their
	// repository reaches STG without a release record (engine, infra
	// manifests), so on_main may hold commits that are on STG.
	STGUnread int `json:"stg_unread,omitempty"`
	// Unread: where main or PROD is not read.
	Unread int `json:"unread,omitempty"`
}

// stagesOf counts the commits of mine that are not live.
func stagesOf(mine []Commit) *Stages {
	var s Stages
	for _, c := range mine {
		switch {
		case !liveAt(c).IsZero():
		case c.Landed && c.ReachUnknown || !c.Landed && c.MainUnread:
			s.Unread++
		case c.Landed && !c.StgAt.IsZero():
			s.OnSTG++
		case c.Landed:
			s.OnMain++
			if c.StgUnread {
				s.STGUnread++
			}
		default:
			s.NotOnMain++
		}
	}
	return &s
}

// words is the stages as the why of a delivery says them.
func (s Stages) words() string {
	var at []string
	if s.NotOnMain > 0 {
		at = append(at, fmt.Sprintf("%d not on main", s.NotOnMain))
	}
	if n := s.OnMain - s.STGUnread; n > 0 {
		at = append(at, fmt.Sprintf("%d on main, not on STG", n))
	}
	if s.STGUnread > 0 {
		at = append(at, fmt.Sprintf("%d on main, not on PROD (STG not read)", s.STGUnread))
	}
	if s.OnSTG > 0 {
		at = append(at, fmt.Sprintf("%d on STG, not on PROD", s.OnSTG))
	}
	if s.Unread > 0 {
		at = append(at, fmt.Sprintf("%d where PROD or main is not read", s.Unread))
	}
	return strings.Join(at, ", ")
}

// liveAt is when a commit went live: its PROD release or its apply, the
// later of the two when both, or its own time when it lands with no release
// step; zero while it is not live.
func liveAt(c Commit) time.Time {
	switch {
	case !c.ProdAt.IsZero() || !c.AppliedAt.IsZero():
		at := c.ProdAt
		if c.AppliedAt.After(at) {
			at = c.AppliedAt
		}
		return at
	case c.Landed && c.NoRelease:
		return c.At
	}
	return time.Time{}
}

// firstDelivered is the first moment an item was delivered by its own
// commits: the version of the item then in force names some of mine, says
// no more to come, and every one of mine it names that was on main by then
// was live by then. The moments tried are the commits' live times and the
// versions' writes. ok false when there was none.
//
// A commit's own time (its committer date) is not when it reached main: a
// commit made before a release and landed after the release cut its
// revision reads as made before the release. So a commit not live by t is
// taken as on main by t only when no release of its repository between its
// own time and t passed it over: a release that did not carry it ran a
// revision cut before it landed (releases, by repository, from every commit
// on the page). PROD 2026-12-06 17:39-17:50 CT: 10-cockpit/I92 and I3 fell
// back to not delivered when commits landed after ac68c4ae was cut reached
// STG (m_01M96VCBM5DZ73M6G24WHK4171).
func firstDelivered(vs []Version, mine []Commit, releases map[string][]time.Time) (time.Time, bool) {
	var moments []time.Time
	for _, c := range mine {
		if at := liveAt(c); !at.IsZero() {
			moments = append(moments, at)
		}
	}
	for _, v := range vs {
		moments = append(moments, v.At)
	}
	sort.Slice(moments, func(i, j int) bool { return moments[i].Before(moments[j]) })
	for _, t := range moments {
		var in *Version
		for i := range vs {
			if !vs[i].At.After(t) {
				in = &vs[i]
			}
		}
		if in == nil || in.Kind != KindItem || in.More || in.Dropped != "" || in.HandedTo != nil {
			continue
		}
		named, live := 0, true
		for _, c := range mine {
			if c.At.After(t) || !names(in.Entry, c) {
				continue
			}
			if at := liveAt(c); !at.IsZero() && !at.After(t) {
				named++
				continue
			}
			if passedOver(c, t, releases[c.Repo]) {
				continue
			}
			live = false
			break
		}
		if named > 0 && live {
			return t.UTC(), true
		}
	}
	return time.Time{}, false
}

// passedOver says a release of c's repository between c's own time and t
// did not carry c, so c was not on main yet when that release was cut. A
// commit an STG release carried before it was on main by then: a PROD
// release after that which did not carry it ran an older revision, and does
// not excuse it.
func passedOver(c Commit, t time.Time, releases []time.Time) bool {
	for _, r := range releases {
		if !r.Before(c.At) && !r.After(t) && (c.StgAt.IsZero() || c.StgAt.After(r)) {
			return true
		}
	}
	return false
}

// releasesOf is, by repository, every moment a PROD release carried a
// commit of it (an apply carries one plan, not main up to a revision, and is
// left out).
func releasesOf(commits []Commit) map[string][]time.Time {
	out := map[string][]time.Time{}
	seen := map[string]bool{}
	for _, c := range commits {
		at := c.ProdAt
		if at.IsZero() {
			continue
		}
		k := c.Repo + "@" + at.UTC().Format(time.RFC3339Nano)
		if !seen[k] {
			seen[k] = true
			out[c.Repo] = append(out[c.Repo], at)
		}
	}
	return out
}

// pageReleases is releasesOf the page's commits, read once a page; outside
// a page it is computed for the call.
func pageReleases(ctx context.Context, commits []Commit) map[string][]time.Time {
	v, ok, _ := PageMemo(ctx, releasesKey, func() (any, error) { return releasesOf(commits), nil })
	if !ok {
		return releasesOf(commits)
	}
	r, _ := v.(map[string][]time.Time)
	return r
}

// releasesKey is the page memo's key for the releases by repository.
const releasesKey = "ledger:releases"

// keepDelivered applies the rule above to an item's delivery by its own
// commits: delivered once, delivered from then on, and the commits not live
// now are in flight. A delivery that is not by commits (no commit measures
// it) is left as it is.
func keepDelivered(d *Delivery, vs []Version, mine []Commit, releases map[string][]time.Time) *Delivery {
	if d == nil || len(mine) == 0 {
		return d
	}
	at, ok := firstDelivered(vs, mine, releases)
	if !ok {
		return d
	}
	out := &Delivery{Delivered: true, DeliveredAt: &at}
	if s := stagesOf(mine); *s != (Stages{}) {
		out.InFlight = s.NotOnMain + s.OnMain + s.OnSTG + s.Unread
		out.Stages = s
		out.Why = fmt.Sprintf("delivered; %d later commits in flight: %s", out.InFlight, s.words())
	}
	return out
}

// versionsKey is the page memo's key for every entry's versions, oldest
// first by id, as the page's load read them.
const versionsKey = "ledger:versions"

// pageVersions keeps the versions a page's load read for its items' states;
// the first load of a page fills it.
func pageVersions(ctx context.Context, all map[string][]Version) {
	_, _, _ = PageMemo(ctx, versionsKey, func() (any, error) { return all, nil })
}

// versionsOf is an entry's versions as its page read them, nil outside a
// page or before its load.
func versionsOf(ctx context.Context, id string) []Version {
	v, ok, _ := PageMemo(ctx, versionsKey, func() (any, error) { return map[string][]Version(nil), nil })
	if !ok {
		return nil
	}
	all, _ := v.(map[string][]Version)
	return all[id]
}
