package agentthreads

import (
	"encoding/json"
	"math"
	"time"
)

// Usage is the tokens a session used over the trailing 5h and 7d, as its
// client read them from the session's own records when the turn ended
// (LANE-COMPUTE, m_01M8ZQ15YYCT2AVFCJZ19241KQ). Counts only; a count the
// records do not hold is absent and listed "unmeasured". The server never
// estimates one. Limits is the account's used percent per window when the
// harness reports it (Codex's rate_limits); Claude reports none.
type Usage struct {
	At     time.Time    `json:"at"`
	W5h    *UsageWindow `json:"w5h,omitempty"`
	W7d    *UsageWindow `json:"w7d,omitempty"`
	Limits *UsageLimits `json:"limits,omitempty"`
	// bad is set when the body's usage does not decode; Validate drops it.
	bad bool
}

// UsageWindow is one window's counts, split as the Claude API splits them:
// uncached input, cache reads, cache writes, output.
type UsageWindow struct {
	Input      *int64 `json:"input,omitempty"`
	CacheRead  *int64 `json:"cache_read,omitempty"`
	CacheWrite *int64 `json:"cache_write,omitempty"`
	Output     *int64 `json:"output,omitempty"`
}

// UsageLimits is the account's limit readings, each window when reported.
type UsageLimits struct {
	At  time.Time    `json:"at"`
	W5h *LimitWindow `json:"w5h,omitempty"`
	W7d *LimitWindow `json:"w7d,omitempty"`
}

// LimitWindow is the share of the account's limit used in a window, and
// when the window resets.
type LimitWindow struct {
	UsedPercent *float64   `json:"used_percent,omitempty"`
	ResetsAt    *time.Time `json:"resets_at,omitempty"`
}

// maxWindowTokens bounds one count: a session reading 1M tokens of cache
// per request, a request a minute for 7 days, is 1e10.
const maxWindowTokens = 1_000_000_000_000

// UnmarshalJSON never refuses the beat: a usage that does not decode (a
// float count, a string, a count past int64) is marked and dropped by
// Validate, as a model that does not fit is.
func (u *Usage) UnmarshalJSON(raw []byte) error {
	type plain Usage
	var p plain
	if err := json.Unmarshal(raw, &p); err != nil {
		*u = Usage{bad: true}
		return nil
	}
	*u = Usage(p)
	return nil
}

// valid: a reading time, at least one window, and every count sent in
// [0, maxWindowTokens]; a limit reading out of range is dropped alone.
func (u *Usage) valid() bool {
	if u == nil || u.bad || u.At.IsZero() || u.At.Year() < 2020 {
		return false
	}
	if u.W5h == nil && u.W7d == nil {
		return false
	}
	for _, w := range []*UsageWindow{u.W5h, u.W7d} {
		if w == nil {
			continue
		}
		for _, c := range []*int64{w.Input, w.CacheRead, w.CacheWrite, w.Output} {
			if c != nil && (*c < 0 || *c > maxWindowTokens) {
				return false
			}
		}
	}
	if l := u.Limits; l != nil {
		ok := !l.At.IsZero()
		for _, w := range []*LimitWindow{l.W5h, l.W7d} {
			if w != nil && w.UsedPercent != nil && (math.IsNaN(*w.UsedPercent) || *w.UsedPercent < 0 || *w.UsedPercent > 100) {
				ok = false
			}
		}
		if !ok || (l.W5h == nil && l.W7d == nil) {
			u.Limits = nil
		}
	}
	return true
}

// unmeasured is how the list names a reading nobody gave.
const unmeasured = "unmeasured"

func countView(c *int64) any {
	if c == nil {
		return unmeasured
	}
	return *c
}

func windowView(w *UsageWindow) any {
	if w == nil {
		return unmeasured
	}
	return map[string]any{
		"input": countView(w.Input), "cache_read": countView(w.CacheRead),
		"cache_write": countView(w.CacheWrite), "output": countView(w.Output),
	}
}

// usageView is the list's usage: the counts, each a number or
// "unmeasured", or "unmeasured" for a session that sent none.
func usageView(u *Usage) any {
	if u == nil {
		return unmeasured
	}
	return map[string]any{"at": u.At, "w5h": windowView(u.W5h), "w7d": windowView(u.W7d)}
}

func limitView(w *LimitWindow) any {
	if w == nil || (w.UsedPercent == nil && w.ResetsAt == nil) {
		return unmeasured
	}
	out := map[string]any{"limit": unmeasured, "remaining": unmeasured, "used_percent": unmeasured, "resets_at": unmeasured}
	if w.UsedPercent != nil {
		out["used_percent"] = *w.UsedPercent
	}
	if w.ResetsAt != nil {
		out["resets_at"] = *w.ResetsAt
	}
	return out
}

// limitsView is the account's limits: "unmeasured" when the harness gave no
// reading (Claude records none); otherwise per window the used percent and
// reset time it reported. Neither harness gives the limit or what remains
// in tokens; those are always "unmeasured".
func limitsView(u *Usage) any {
	if u == nil || u.Limits == nil {
		return unmeasured
	}
	return map[string]any{"at": u.Limits.At, "w5h": limitView(u.Limits.W5h), "w7d": limitView(u.Limits.W7d)}
}
