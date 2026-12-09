package catalog

import (
	"errors"
	"testing"
	"time"
)

// m_01M9E22NDK: one round's timeout read every route as not counted.
func TestRouteCallsStandInFromTheLastRead(t *testing.T) {
	now := time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	fail := func() (map[string]RouteCount, error) { return nil, errors.New("deadline") }

	var ci capInputs
	s.readRouteCalls(&ci, []string{"/a"}, fail)
	if ci.Calls != nil || ci.CallsWhy == "" {
		t.Fatalf("no earlier read: unknown, with why: %+v", ci)
	}
	s.readRouteCalls(&ci, []string{"/a", "/b"}, func() (map[string]RouteCount, error) {
		return map[string]RouteCount{"/a": {Total: 3}}, nil
	})
	read := now
	now = now.Add(time.Hour)
	ci = capInputs{Domains: []capDomain{{ID: "x"}}}
	s.readRouteCalls(&ci, []string{"/a", "/b", "/new"}, fail)
	if ci.Calls["/a"].Total != 3 || !ci.CallsAt.Equal(read) || ci.CallsStale == "" {
		t.Fatalf("the last counts stand in with their time: %+v", ci)
	}
	if ci.CallsUnknown["/b"] || !ci.CallsUnknown["/new"] {
		t.Fatalf("/b was asked and had none; /new was never counted: %v", ci.CallsUnknown)
	}
	c := buildCapabilities(ci, now)
	if !c.CallsMeasured || c.CallsUnmeasured != "" || c.CallsStale == "" || !c.CallsAt.Equal(read) {
		t.Fatalf("the page says so: %+v", c)
	}
	now = now.Add(callsKeptFor)
	ci = capInputs{}
	if s.readRouteCalls(&ci, []string{"/a"}, fail); ci.Calls != nil {
		t.Fatal("counts over a day old do not stand in")
	}
}
