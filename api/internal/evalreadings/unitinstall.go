package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
)

type unitInstallRow struct {
	Repo, Unit  string
	CompletedAt time.Time
	Seconds     *int
	Tree, Errno *string
}

// readUnitInstalls reads completed units with installation instrumentation.
// Units without it do not establish either a duration or an error-free run.
func readUnitInstalls(ctx context.Context, tx pgx.Tx, from, to time.Time) ([]unitInstallRow, error) {
	rows, err := tx.Query(ctx, `SELECT repo, unit, completed_at, install_seconds, install_tree, install_errno
		FROM agentrt.unit_run
		WHERE completed_at >= $1 AND completed_at < $2 AND install_tree IS NOT NULL`, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []unitInstallRow
	for rows.Next() {
		var r unitInstallRow
		if err := rows.Scan(&r.Repo, &r.Unit, &r.CompletedAt, &r.Seconds, &r.Tree, &r.Errno); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func unitInstallReading(name, unit, rule string, w Window) Reading {
	return Reading{Name: name, Unit: unit, Window: w, Definition: Definition{
		Version: "1", Source: "agentrt.unit_run", Code: "api/internal/evalreadings/unitinstall.go",
		Rule: "completed_at in [from, to), install_tree IS NOT NULL; " + rule,
	}}
}

func (s ledgerSource) unitInstallReadings(w Window) ([]Reading, error) {
	p50 := unitInstallReading("ci_unit_install_p50_seconds", "seconds", "median of non-null install_seconds by repo and unit (hit, miss and off)", w)
	p50.MinSamples = MinSamples
	hit := unitInstallReading("ci_unit_shared_tree_hit_ratio", "ratio", "hit / (hit + miss) by repo; off is in neither numerator nor denominator", w)
	hit.MinSamples = RatioMinSamples
	errors := unitInstallReading("ci_unit_install_errors", "count", "count of rows with install_errno IS NOT NULL, by errno; zero only when instrumented rows exist", w)
	var rows []unitInstallRow
	note := "no unit with install_tree set completed in the window"
	if s.unitInstalls == nil {
		note = "the unit installation records are not readable on this platform"
	} else {
		var err error
		rows, err = s.unitInstalls(w.From, w.To)
		if err != nil {
			return nil, fmt.Errorf("unit installations: %w", err)
		}
	}
	type unitKey struct{ repo, unit string }
	durations := map[unitKey][]float64{}
	type treeCounts struct{ hits, total int }
	trees := map[string]treeCounts{}
	errnos := map[string]int{}
	measured := 0
	for _, r := range rows {
		if r.Tree == nil || !in(r.CompletedAt, w) {
			continue
		}
		measured++
		key := unitKey{r.Repo, r.Unit}
		xs := durations[key]
		if r.Seconds != nil {
			xs = append(xs, float64(*r.Seconds))
		}
		durations[key] = xs
		n := trees[r.Repo]
		if *r.Tree == "hit" || *r.Tree == "miss" {
			n.total++
			if *r.Tree == "hit" {
				n.hits++
			}
		}
		trees[r.Repo] = n
		if r.Errno != nil {
			errnos[*r.Errno]++
		}
	}
	if measured == 0 {
		var out []Reading
		for _, r := range []Reading{p50, hit, errors} {
			r.Note = note
			out = append(out, finish(r, false))
		}
		return out, nil
	}
	var keys []unitKey
	for k := range durations {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].repo != keys[j].repo {
			return keys[i].repo < keys[j].repo
		}
		return keys[i].unit < keys[j].unit
	})
	var out []Reading
	for _, k := range keys {
		r := p50
		r.Labels = map[string]string{"repo": k.repo, "unit": k.unit}
		r.Value, r.Samples = median(durations[k]), len(durations[k])
		if r.Samples == 0 {
			r.Note = "no install_seconds recorded for this unit in the window"
		}
		out = append(out, finish(r, true))
	}
	var repos []string
	for repo := range trees {
		repos = append(repos, repo)
	}
	sort.Strings(repos)
	for _, repo := range repos {
		r, n := hit, trees[repo]
		r.Labels = map[string]string{"repo": repo}
		r.Value, r.Samples = ratio(n.hits, n.total), n.total
		if n.total == 0 {
			r.Note = "no shared-tree hit or miss in the window"
		}
		out = append(out, finish(r, false))
	}
	var codes []string
	for errno := range errnos {
		codes = append(codes, errno)
	}
	sort.Strings(codes)
	for _, errno := range codes {
		r := errors
		r.Labels = map[string]string{"errno": errno}
		r.Value, r.Samples = count(errnos[errno]), errnos[errno]
		out = append(out, finish(r, false))
	}
	if len(codes) == 0 {
		r := finish(errors, false)
		measuredZero(&r)
		out = append(out, r)
	}
	return out, nil
}
