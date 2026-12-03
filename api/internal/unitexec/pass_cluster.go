package unitexec

import (
	"context"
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
