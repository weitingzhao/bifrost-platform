package unitexec

import (
	"context"
	"errors"
	"fmt"
	"testing"
)

type countingCluster struct {
	lists, planLists, creates int
	runs                      []TaskRun
}

func (c *countingCluster) List(_ context.Context, plan string) ([]TaskRun, error) {
	if plan != "" {
		c.planLists++
	} else {
		c.lists++
	}
	return append([]TaskRun(nil), c.runs...), nil
}

func (c *countingCluster) Create(_ context.Context, obj map[string]any) (bool, error) {
	c.creates++
	tr := TaskRun{}
	tr.Metadata.Name = obj["name"].(string)
	c.runs = append(c.runs, tr)
	return true, nil
}

// 2026-12-03, ControllerLoopFailing on agentrt-unit-runs: every Advance of a
// pass listed all unit TaskRuns again and the client's rate limiter ran out.
// A pass lists once; a run it creates is seen by the next count (TD-570).
func TestPassClusterListsOncePerPassUntilItCreates(t *testing.T) {
	ctx, under := context.Background(), &countingCluster{}
	p := newPassCluster(under)
	for i := 0; i < 5; i++ {
		if _, err := p.List(ctx, ""); err != nil {
			t.Fatal(err)
		}
	}
	if under.lists != 1 {
		t.Fatalf("five lists in a pass read the cluster %d times, want 1", under.lists)
	}
	if _, err := p.Create(ctx, map[string]any{"name": "unit-a-1"}); err != nil {
		t.Fatal(err)
	}
	got, _ := p.List(ctx, "")
	if under.lists != 2 || len(got) != 1 || got[0].Metadata.Name != "unit-a-1" {
		t.Fatalf("after a create: %d reads, %d runs seen; want 2 reads and the new run", under.lists, len(got))
	}
	if _, err := p.List(ctx, "plan-x"); err != nil || under.planLists != 1 {
		t.Fatalf("a plan's list is read from the cluster: %d reads, %v", under.planLists, err)
	}
	// Control: without the pass view the same five lists are five reads.
	plain := &countingCluster{}
	for i := 0; i < 5; i++ {
		_, _ = plain.List(ctx, "")
	}
	if plain.lists != 5 {
		t.Fatalf("control: %d", plain.lists)
	}
}

// Origin: 2026-12-03, PROD agentrt-unit-runs worked out the placement for
// every commit of a pass, listing the nodes' pods about 0.8 times a second
// while no node fitted, on the client rate limit the unit lists share. A pass
// places once, keeps "no node fits", and places again after it creates a run.
// The control: an error other than no node is read again on the next call.
func TestPassPlacementPlacesOncePerPassUntilItCreates(t *testing.T) {
	t.Parallel()
	calls := 0
	answer := func(context.Context) (Config, error) {
		calls++
		return Config{NodeSelector: map[string]string{"host": "n1"}}, nil
	}
	p := &passPlacement{placed: answer}
	first, _ := p.get(context.Background())
	first.NodeSelector["host"] = "changed by a caller"
	second, err := p.get(context.Background())
	if err != nil || calls != 1 || second.NodeSelector["host"] != "n1" {
		t.Fatalf("calls=%d second=%v err=%v", calls, second.NodeSelector, err)
	}
	p.forget()
	if _, _ = p.get(context.Background()); calls != 2 {
		t.Fatalf("after a run was created: calls=%d, want 2", calls)
	}

	noNode, other := 0, 0
	full := &passPlacement{placed: func(context.Context) (Config, error) {
		noNode++
		return Config{}, fmt.Errorf("%w: every node is full", ErrNoNode)
	}}
	for i := 0; i < 3; i++ {
		if _, err := full.get(context.Background()); !errors.Is(err, ErrNoNode) {
			t.Fatalf("err %v", err)
		}
	}
	broken := &passPlacement{placed: func(context.Context) (Config, error) {
		other++
		return Config{}, errors.New("metrics unreadable")
	}}
	for i := 0; i < 3; i++ {
		_, _ = broken.get(context.Background())
	}
	if noNode != 1 || other != 3 {
		t.Fatalf("no node read %d times (want 1), another error %d times (want 3)", noNode, other)
	}
}
