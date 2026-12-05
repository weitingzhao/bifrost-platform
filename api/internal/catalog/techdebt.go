package catalog

import (
	"context"
	"encoding/json"
	"time"
)

const keptTechDebt = "tech-debt"

// techDebtKept is the tech-debt list as the scan last read it.
type techDebtKept struct {
	Raw    []byte    `json:"raw"`
	Commit string    `json:"commit"`
	At     time.Time `json:"at"`
}

// keepTechDebt keeps the tech-debt list's text when repo holds the index's
// class tech-debt. The text is kept whole; its rows are parsed by the reader
// (the ledger), not here. A file gone from the tree is kept as empty. The
// walk of its history for the entries' ages goes one step on (techdebt_age.go).
func (s *Scanner) keepTechDebt(ctx context.Context, repo string, t Tree) {
	src, file, ok := s.classSource("tech-debt")
	if !ok || src != repo {
		return
	}
	raw, found, err := t.Read(file)
	if err != nil {
		return
	}
	if !found {
		raw = []byte{}
	}
	if out, err := json.Marshal(techDebtKept{Raw: raw, Commit: t.Commit, At: s.now().UTC()}); err == nil {
		_ = s.kept().Write(keptTechDebt, out)
	}
	if found {
		s.keepTechDebtAges(ctx, repo, file, t)
	}
}

// TechDebt is the tech-debt list's text as the last scan read it, the
// commit it was read at and when; ok is false before the first scan that
// read it.
func (s *Scanner) TechDebt() (raw []byte, commit string, at time.Time, ok bool) {
	b, err := s.kept().Read(keptTechDebt)
	if err != nil || b == nil {
		return nil, "", time.Time{}, false
	}
	var k techDebtKept
	if json.Unmarshal(b, &k) != nil {
		return nil, "", time.Time{}, false
	}
	return k.Raw, k.Commit, k.At, true
}
