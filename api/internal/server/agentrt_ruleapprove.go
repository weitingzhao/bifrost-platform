package server

import (
	"context"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
)

// agentrt_rule_approve lives in package ruleapprove; this file hands it the
// runtime's rule store (through verification/ports) and the approval's read-back.

// RuleApproveAction is the action's catalog id.
const RuleApproveAction = ownerassembly.RuleApproveAction

func storeRuleApproval(r ownerassembly.RuleApproval) verificationassembly.PortsRuleApproval {
	return verificationassembly.PortsRuleApproval{RuleID: r.RuleID, Version: r.Version, TextArtifactID: r.TextArtifactID, ID: r.ID}
}

func (s *Server) ruleApproveRuntime() ownerassembly.RuleApproveRuntime {
	return ownerassembly.RuleApproveRuntime{
		Env: func() (string, bool) {
			rt := s.agentRuntime
			if rt == nil || rt.api == nil || rt.api.DB == nil {
				return "", false
			}
			return rt.env, true
		},
		Check: func(ctx context.Context, r ownerassembly.RuleApproval) ([]ownerassembly.RuleChange, error) {
			changes, err := verificationassembly.PortsRuleApprovalChanges(ctx, s.agentRuntime.api.DB, storeRuleApproval(r))
			if err != nil {
				return nil, err
			}
			out := make([]ownerassembly.RuleChange, 0, len(changes))
			for _, c := range changes {
				out = append(out, ownerassembly.RuleChange{Field: c.Field, Old: c.Old, New: c.New})
			}
			return out, nil
		},
		Grant: func(ctx context.Context, params map[string]any) (string, error) {
			rec, err := ownerassembly.RuleGrantApproval(ctx, s.approvals, RuleApproveAction, params)
			return rec.ID, err
		},
		Approve: func(ctx context.Context, r ownerassembly.RuleApproval) (any, error) {
			return verificationassembly.PortsApproveRuleVersion(ctx, s.agentRuntime.api.DB, actor.Writer{Actor: "owner"}, storeRuleApproval(r))
		},
	}
}

func (s *Server) ruleApproveCreateCheck(ctx context.Context, params map[string]any) error {
	return s.ruleApproveRuntime().CreateCheck(ctx, params)
}

func (s *Server) ruleApproveChanges(ctx context.Context, params map[string]any) ([]ownerassembly.ActionsRuleChange, error) {
	return s.ruleApproveRuntime().Changes(ctx, params)
}

// ruleApprove is the catalog executor (actions_wire.go names it).
func (s *Server) ruleApprove(ctx context.Context, params map[string]any) (any, error) {
	return s.ruleApproveRuntime().Execute(ctx, params)
}
