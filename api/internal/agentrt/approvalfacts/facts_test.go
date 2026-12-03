package approvalfacts

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
)

func TestExternalApprovalFact(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 11, 10, 0, 0, 0, 0, time.UTC)
	a := approvals.Approval{Number: 12, Status: approvals.StatusExpired, Action: "deploy", Tier: "T2", CreatedAt: at,
		Params: map[string]any{"repo": "bifrost-platform", "task_id": "invalid", "task": "t_01M59KGZ56VX9YCCCN9KCR9264", "op": "release:deploy", "reason": "private"}}
	f, ok := Fact(a)
	if !ok || !f.Expired || f.Repo != "bifrost-platform" || f.Task != a.Params["task"] || f.Op != "release:deploy" {
		t.Fatalf("fact = %+v, %v", f, ok)
	}
	if _, found := f.Body()["reason"]; found {
		t.Fatal("copied private params")
	}
	a.Params = map[string]any{"repo": "bad/repo", "task": "t_invalid", "op": "two words"}
	f, ok = Fact(a)
	if !ok || f.Repo != "" || f.Task != "" || f.Op != "" {
		t.Fatalf("invalid shapes retained: %+v", f)
	}
	a.Number = 0
	if _, ok := Fact(a); ok {
		t.Fatal("accepted missing number")
	}
	a.Number, a.Status = 12, ""
	if _, ok := Fact(a); ok {
		t.Fatal("accepted missing status")
	}
}

func TestExternalRecordApprovalObservationNeverReopensExpired(t *testing.T) {
	t.Parallel()
	at := time.Now().Add(-time.Hour)
	a := approvals.Approval{Number: 1, Status: approvals.StatusExpired, ExpiresAt: at}
	if _, ok := Observation(a, time.Now()); !ok {
		t.Fatal("terminal card lost")
	}
	a.Status = approvals.StatusPending
	if _, ok := Observation(a, time.Now()); ok {
		t.Fatal("expired pending card recorded")
	}
}

// LAW-1 五 5 (#804): the blocks of the platform actions' tiers are folded by
// seat, so the fact keeps who asked and who decided, and only in an actor's
// shape: free text in either is dropped.
func TestApprovalFactKeepsRequesterAndDecider(t *testing.T) {
	t.Parallel()
	a := approvals.Approval{Number: 7, Status: approvals.StatusRejected, Action: "apply_manifest", Tier: "C", Env: "monitoring",
		Requester: "local_6ab1ad67-09a8-4522-9b4a-a03125b10b2c", DecidedBy: "owner", CreatedAt: time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)}
	f, ok := Fact(a)
	if !ok || f.Requester != a.Requester || f.DecidedBy != "owner" {
		t.Fatalf("fact = %+v, %v", f, ok)
	}
	if b := f.Body(); b["requester"] != a.Requester || b["decided_by"] != "owner" {
		t.Fatalf("body = %v", b)
	}
	a.Requester, a.DecidedBy = "someone said: ok", ""
	f, _ = Fact(a)
	if b := f.Body(); f.Requester != "" || b["requester"] != nil || b["decided_by"] != nil {
		t.Fatalf("free text or empty kept: %+v %v", f, b)
	}
}

// 2026-12-02: the metrics line could not count daily cards by line and day
// from the event ledger: approval_seen carried no track or owner class, and
// the approval store keeps only the last few dozen cards. The fact now says
// what kind the card counted as on the Owner's phone.
func TestApprovalFactSaysWhatReachedTheOwner(t *testing.T) {
	at := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	daily, _ := Fact(approvals.Approval{Number: 9, Status: approvals.StatusPending, Action: "owner_run_command", CreatedAt: at})
	if daily.ToOwner != approvals.ToOwnerDaily || daily.OwnerClass != "" {
		t.Fatalf("daily: %+v", daily)
	}
	six, _ := Fact(approvals.Approval{Number: 10, Status: approvals.StatusPending, Action: "owner_run_command", OwnerClass: "H5", CreatedAt: at})
	if six.ToOwner != approvals.ToOwnerSix || six.OwnerClass != "H5" || six.Body()["owner_class"] != "H5" || six.Body()["to_owner"] != "six" {
		t.Fatalf("six: %+v %v", six, six.Body())
	}
	drill, _ := Fact(approvals.Approval{Number: 11, Status: approvals.StatusPending, Action: "owner_run_command", Drill: true, CreatedAt: at})
	if _, ok := drill.Body()["to_owner"]; ok {
		t.Fatalf("a drill did not reach the Owner: %v", drill.Body())
	}
	odd, _ := Fact(approvals.Approval{Number: 12, Status: approvals.StatusPending, Action: "owner_run_command", OwnerClass: "h5; drop", CreatedAt: at})
	if odd.OwnerClass != "" {
		t.Fatalf("an unshaped class is not copied: %q", odd.OwnerClass)
	}
}
