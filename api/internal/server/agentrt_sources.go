package server

import (
	"context"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"net/http"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/approvalfacts"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planloop"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/seenfacts"
	lawassembly "github.com/weitingzhao/bifrost-platform/api/internal/law/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
)

// What the agent runtime reads of the platform's stores lives in the
// agentrt packages (deploysource, approvalfacts, runfacts, gitread, readslot);
// this file names them for the rest of the server and builds the plan loop's
// sources from them (the controller's are agentrt_external_records.go's).

// agentrtDeployRepo is the repository whose deployments the runtime reads.
const agentrtDeployRepo = deliveryassembly.DeployRepo

var (
	giteaName = gitread.Name
	commitID  = gitread.CommitID
)

// gitAccess is the delivery service's Gitea access as gitread reads it.
func gitAccess(access func(context.Context) (deliveryassembly.DeliveryGiteaAccess, error)) func(context.Context) (gitread.Access, error) {
	return func(ctx context.Context) (gitread.Access, error) {
		a, err := access(ctx)
		return gitread.Access{Base: a.Base, Org: a.Org, User: a.User, Pass: a.Pass}, err
	}
}

// giteaCommitTree reads the git tree of a commit of <org>/<repo> from Gitea
// with the delivery service's read-only credential (gitread.CommitTree).
func giteaCommitTree(access func(context.Context) (deliveryassembly.DeliveryGiteaAccess, error), client *http.Client) func(context.Context, string, string) (string, error) {
	return gitread.CommitTree(gitAccess(access), client)
}

// agentRuntimeMains reads the head of a repository's main where agentd clones
// it from: the organization the releases clone from (the delivery service's
// Gitea organization, what agentd's AGENTD_GIT_BASE names), the base of a
// goal's task (W-31 2.2b). Without the delivery service there is none.
func (s *Server) agentRuntimeMains() mainHead {
	if s.delivery == nil {
		return nil
	}
	return gitread.MainHeads(gitAccess(s.delivery.GiteaAccess), &http.Client{Timeout: 10 * time.Second})
}

// agentrtSources are the plan loop's sources and the law register's
// (Register), which the controller's laws step reads (agentRuntimeController).
type agentrtSources struct {
	planloop.Sources
	Register lawSources
}

// lawSources are what the register's half of the laws step reads: the
// executed law_amend cards and OWNER_LAW.md as main holds it. A nil one
// reads nothing.
type lawSources struct {
	Cards func(context.Context) ([]lawassembly.LawCard, bool)
	Table func(context.Context) (md, source string, ok bool)
	// Notify is who sits each domain and how a letter is posted, for the
	// letters to the places citing a law that was recorded (LAW-20 三).
	Notify lawassembly.CitersNotify
}

// The readers agentRuntimeSources takes; a nil one reads nothing.
type (
	approvalReader interface {
		Lookup(ref string) (ownerassembly.ApprovalsApproval, bool, error)
		Observations() ([]ownerassembly.ApprovalsApproval, error)
	}
	currentDeployment = deliveryassembly.DeployDeployments
)

// agentRuntimeSources reads the records the runtime does not own from the
// platform's own stores (design v5 §5.2 外部事实), each without side effects:
// approvals and questions by Lookup (no sweep), the CI verdict from ci (the
// evidence ledger's reader, wireEvidenceGate), and the deployment from the
// release records. A record that cannot be read now is
// ok=false: the plan loop records nothing for it, a fact seen before stays
// seen, and gates_passed on the deployment is unknown.
func agentRuntimeSources(ap approvalReader, question func(context.Context, string) (seenfacts.Question, bool), ci deliveryassembly.DeliveryCIReader, rel currentDeployment) agentrtSources {
	src := agentrtSources{Sources: planloop.Sources{
		Approval: func(context.Context, int64) (seenfacts.ApprovalFact, bool) { return seenfacts.ApprovalFact{}, false },
		Question: func(context.Context, string) (seenfacts.Question, bool) { return seenfacts.Question{}, false },
		CI:       func(context.Context, string, string) (string, string, bool) { return "", "", false },
		Deployed: func(context.Context, string) (string, map[string]any, bool) { return "", nil, false },
	}}
	if ap != nil {
		src.Approval = approvalfacts.ByNumber(ap.Lookup)
		// The executed law_amend cards the store holds, their params read by
		// legislation's reader (lawassembly.ReadLawAmend); a card that does not
		// read is skipped, since the store refused it at creation. Both
		// halves of the controller's laws step take them: the register, and
		// the plan as items.
		src.Register.Cards = func(context.Context) ([]lawassembly.LawCard, bool) {
			all, err := ap.Observations()
			if err != nil {
				return nil, false
			}
			var out []lawassembly.LawCard
			for _, a := range all {
				if a.Action != ownerassembly.ActionsLawAmendAction || a.Status != ownerassembly.ApprovalsStatusExecuted {
					continue
				}
				la, err := lawassembly.ReadLawAmend(a.Params)
				if err != nil {
					continue
				}
				c := lawassembly.LawCard{ApprovalID: a.ID, Number: a.Number, Op: la.Op, Law: la.Law, After: la.After, Before: la.Before}
				if !a.DecidedAt.IsZero() {
					c.DecidedOn = a.DecidedAt.UTC().Format("2006-01-02")
				}
				c.Standards, c.Repeals, c.Frame, c.Adds, c.Amends = la.Standards, la.Repeals, la.Frame, la.AddCards(), la.AmendCards()
				out = append(out, c)
			}
			return out, true
		}
	}
	if question != nil {
		src.Question = question
	}
	if ci != nil {
		src.CI = func(ctx context.Context, repo, commit string) (string, string, bool) {
			status, run, err := ci(ctx, repo, commit)
			if err != nil || status == "" {
				return "", "", false
			}
			return status, run, true
		}
	}
	if rel != nil {
		src.Deployed = deliveryassembly.DeployDeployed(rel)
	}
	return src
}
