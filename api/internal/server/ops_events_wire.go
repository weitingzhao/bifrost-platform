package server

import (
	"context"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actionrecord"
	"github.com/weitingzhao/bifrost-platform/api/internal/checklist"
	computeassembly "github.com/weitingzhao/bifrost-platform/api/internal/compute/assembly"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/maintainer"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// wireOpsEvents has the platform's own work say on the bus what it came to
// (bus/opsevents). Saying it never holds up or fails the work.
func (s *Server) wireOpsEvents() {
	bus := coordassembly.BusOpseventsSpeaker{DB: s.bus.db}
	maintainer.OnHealthChange(func(id string, healthy bool) {
		safego.Go("bus-loop-health", func() { bus.Say(context.Background(), coordassembly.BusOpseventsLoop(id, healthy)) })
	})
	s.audit.OnRecord(func(r actuation.AuditRecord) {
		safego.Go("bus-audit-line", func() { actionrecord.SayAudit(s.bus.db, r.Actor, r.Action, r.Status) })
	})
	// An error keeps the flip for the prober's next run.
	s.checklist.OnFlip(func(ctx context.Context, w checklist.Watched) error {
		return bus.Announce(ctx, coordassembly.BusOpseventsProbed(w.Kind == checklist.WatchPlugin, w.Subject, w.Signal, w.Detail))
	})
	s.ibgateway.OnAutoRepair(func(ctx context.Context, ok bool, message string) {
		bus.Say(ctx, coordassembly.BusOpseventsAutoRepair(ok, message))
	})
	computeassembly.PatrolOnFix(func(ctx context.Context, item string, ok bool, detail string) {
		bus.Say(ctx, coordassembly.BusOpseventsPatrolFix(checklist.ViewerEnv(), item, ok, detail))
	})
	if s.delivery != nil {
		s.delivery.OnMirrorSettled(func(ctx context.Context, repo, commit string, present bool) {
			bus.Say(ctx, coordassembly.BusOpseventsMirror(repo, commit, present))
		})
	}
	if s.dataclone != nil {
		s.dataclone.OnCloneFinished(func(ctx context.Context, jobID string, ok bool) {
			bus.Say(ctx, coordassembly.BusOpseventsJob(jobID, ok))
		})
	}
}
