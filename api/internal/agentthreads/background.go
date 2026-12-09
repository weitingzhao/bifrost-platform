package agentthreads

import (
	"encoding/json"
	"sort"
	"strings"
	"time"
	"unicode"
)

// Background is what a session last said it left running (a command in the
// background, a doorbell): the whole list each time, an empty one for none.
// Descriptions only: a command's text may hold a secret and is not taken.
type Background struct {
	Tasks []BackgroundTask `json:"tasks"`
	// More counts the tasks past maxBackground, the oldest.
	More       int       `json:"more,omitempty"`
	ReportedAt time.Time `json:"reported_at"`
}

type BackgroundTask struct {
	ID          string     `json:"id"`
	Description string     `json:"description"`
	StartedAt   *time.Time `json:"started_at,omitempty"`
}

// maxBackground and maxBackgroundText bound one session's list: every
// thread's is in the one statefile (a ConfigMap, 1 MiB).
const (
	maxBackground     = 6
	maxBackgroundText = 80
)

// backgroundTasks is a beat's list: nil when the client sent none or one
// that does not read, which leaves the list before it and never refuses
// the beat.
type backgroundTasks []BackgroundTask

func (l *backgroundTasks) UnmarshalJSON(raw []byte) error {
	var p []BackgroundTask
	if json.Unmarshal(raw, &p) != nil {
		p = nil
	}
	*l = p
	return nil
}

func (b *Beat) normalizeBackground() {
	for i := range b.Background {
		t := &b.Background[i]
		if t.ID = strings.TrimSpace(t.ID); !idRe.MatchString(t.ID) {
			b.Background = nil
			return
		}
		text := []rune(strings.Join(strings.Fields(strings.Map(func(r rune) rune {
			if !unicode.IsPrint(r) {
				return ' '
			}
			return r
		}, t.Description)), " "))
		t.Description = string(text[:min(len(text), maxBackgroundText)])
	}
}

// applyBackground keeps the newest tasks of the list a beat carried; a
// task with no start time is taken as the oldest.
func (t *Thread) applyBackground(b Beat, at time.Time) {
	if b.Background == nil {
		return
	}
	tasks := append([]BackgroundTask{}, b.Background...)
	sort.SliceStable(tasks, func(i, j int) bool {
		a, c := tasks[i].StartedAt, tasks[j].StartedAt
		return a != nil && (c == nil || a.After(*c))
	})
	n := min(len(tasks), maxBackground)
	t.Background = &Background{Tasks: tasks[:n], More: len(tasks) - n, ReportedAt: at}
}
