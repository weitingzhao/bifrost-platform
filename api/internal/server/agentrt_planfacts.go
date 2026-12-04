package server

import (
	"context"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/mainhistory"
	lineageassembly "github.com/weitingzhao/bifrost-platform/api/internal/lineage/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
)

func (s *Server) agentRuntimePlanSources() ownerassembly.PlanSources {
	var src ownerassembly.PlanSources
	if s.delivery != nil {
		reader := lineageassembly.PlanHistory(func(ctx context.Context) (lineageassembly.Gitea, error) {
			a, err := s.delivery.GiteaAccess(ctx)
			return lineageassembly.Gitea{Base: a.Base, Org: a.Org, User: a.User, Pass: a.Pass}, err
		}, s.mainOf("plan-history", nil), planHistoryRules())
		src.History = func(ctx context.Context, repo, task, result, snapshot string) (mainhistory.MainHistory, error) {
			return reader.History(ctx, repo, task, result, snapshot)
		}
	}
	return src
}

// planHistoryRules binds verification's landing rules (verification/ports,
// over landinggit) into the lineage reader's port: lineage reads main's
// history from Gitea and does not import verification (LAW-10,
// 2026-11-20). The commits are copied field by field; the rules are
// landinggit's, unchanged.
func planHistoryRules() lineageassembly.HistoryRules {
	r := verificationassembly.PortsMainHistoryRules()
	return lineageassembly.HistoryRules{
		Evaluate: func(task, result, message string, commits []lineageassembly.HistoryCommit, complete bool) (mainhistory.MainHistory, error) {
			in := make([]verificationassembly.PortsHistoryCommit, len(commits))
			for i, c := range commits {
				in[i] = verificationassembly.PortsHistoryCommit{SHA: c.SHA, Message: c.Message, Parents: c.Parents}
			}
			return r.Evaluate(task, result, message, in, complete)
		},
		CherryPickSource: r.CherryPickSource,
		HasTaskTrailer:   r.HasTaskTrailer,
	}
}
