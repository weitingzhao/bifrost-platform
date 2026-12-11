package unitexec

import (
	"context"
	"errors"
	"maps"
	"slices"
	"sync"
)

// passCluster is one controller pass's view of the unit TaskRuns: the list of
// all of them is read once and kept until the pass creates a run, then read
// again, so a pass that receives and advances N commits lists once instead of
// N+1 times. Counting the runs going before creating more (TD-570) still sees
// every run this pass created. On PROD 2026-12-03 units.dispatch listed every
// unit TaskRun about 3.6 times a second, the client's rate limiter ran out and
// agentrt-unit-runs failed four passes in a row (ControllerLoopFailing).
// A list of one plan is not kept: it is read on a name clash only.
type passCluster struct {
	Cluster
	mu   sync.Mutex
	all  []TaskRun
	read bool
}

func newPassCluster(cl Cluster) *passCluster { return &passCluster{Cluster: cl} }

func (p *passCluster) List(ctx context.Context, plan string) ([]TaskRun, error) {
	if plan != "" {
		return p.Cluster.List(ctx, plan)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.read {
		all, err := p.Cluster.List(ctx, "")
		if err != nil {
			return nil, err
		}
		p.all, p.read = all, true
	}
	return append([]TaskRun(nil), p.all...), nil
}

// Create creates the run and forgets the list: the next List reads the
// cluster again, with this run and any it found under the same name.
func (p *passCluster) Create(ctx context.Context, obj map[string]any) (bool, error) {
	created, err := p.Cluster.Create(ctx, obj)
	p.mu.Lock()
	p.read, p.all = false, nil
	p.mu.Unlock()
	return created, err
}

// passPlacement is one controller pass's placement: where the units go is
// worked out once (listing the nodes and their pods) and kept until the pass
// creates a run, then worked out again. "No node fits" is kept too: on PROD
// 2026-12-03 every commit of a pass asked for it, about 0.8 pod lists a
// second, beside the unit lists on the same client rate limit. Any other
// error is not kept.
type passPlacement struct {
	placed func(context.Context) (Config, error)
	mu     sync.Mutex
	cfg    Config
	err    error
	read   bool
}

func (p *passPlacement) get(ctx context.Context) (Config, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.read {
		p.cfg, p.err = p.placed(ctx)
		p.read = p.err == nil || errors.Is(p.err, ErrNoNode)
	}
	cfg := p.cfg
	cfg.NodeSelector, cfg.Hosts = maps.Clone(p.cfg.NodeSelector), slices.Clone(p.cfg.Hosts)
	return cfg, p.err
}

// forget has the next get work the placement out again.
func (p *passPlacement) forget() {
	p.mu.Lock()
	p.read = false
	p.mu.Unlock()
}
