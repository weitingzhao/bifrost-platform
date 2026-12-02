package approvalrecords_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalrecords"
)

// Origin: TD-602 (2026-12-02). The approval cards and the questions moved
// from whole-document ConfigMaps (about 430 KB and 545 KB of 1 MiB, pruned
// by size) to rows. Writing every record at start and every changed one after
// each store write must keep one row per version and never duplicate an
// unchanged record; the reader must not see a card's lease id.
func TestWriteKeepsOneRowPerVersion(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	rt := db.Pool(t, db.Runtime)
	at := time.Date(2026, 12, 2, 15, 0, 0, 0, time.UTC)
	card := func(id, status string, n int64) approvalrecords.Row {
		doc, _ := json.Marshal(map[string]any{"id": id, "status": status, "number": n})
		return approvalrecords.Row{ID: id, Number: n, Action: "apply_manifest", Status: status, Requester: "local_a", CreatedAt: at, Doc: doc}
	}
	a, b := "appr_00000000000000a1", "appr_00000000000000b2"
	n, err := approvalrecords.Write(ctx, rt, approvalrecords.Approvals, []approvalrecords.Row{card(a, "pending", 1), card(b, "pending", 2)})
	if err != nil || n != 2 {
		t.Fatalf("first copy: %d %v", n, err)
	}
	// The same records again write nothing.
	if n, err = approvalrecords.Write(ctx, rt, approvalrecords.Approvals, []approvalrecords.Row{card(a, "pending", 1), card(b, "pending", 2)}); err != nil || n != 0 {
		t.Fatalf("unchanged: %d %v", n, err)
	}
	// Positive control for the line above: a changed card is its next version.
	if n, err = approvalrecords.Write(ctx, rt, approvalrecords.Approvals, []approvalrecords.Row{card(a, "approved", 1)}); err != nil || n != 1 {
		t.Fatalf("changed: %d %v", n, err)
	}
	newest, err := approvalrecords.Newest(ctx, rt, approvalrecords.Approvals)
	if err != nil || len(newest) != 2 || newest[a].Status != "approved" || newest[b].Status != "pending" {
		t.Fatalf("newest: %+v %v", newest, err)
	}
	var versions int
	if err = rt.QueryRow(ctx, `SELECT max(version) FROM agentrt.approval_record WHERE approval_id = $1`, a).Scan(&versions); err != nil || versions != 2 {
		t.Fatalf("versions of %s: %d %v", a, versions, err)
	}
	// Rows are never changed in place.
	if _, err = rt.Exec(ctx, `UPDATE agentrt.approval_record SET status = 'x' WHERE approval_id = $1`, a); err == nil {
		t.Fatal("an approval row was updated")
	}
	// The reader has no grant on the cards.
	reader := db.Pool(t, db.Reader)
	if _, err = reader.Exec(ctx, `SELECT 1 FROM agentrt.approval_record LIMIT 1`); err == nil {
		t.Fatal("agent_reader read approval rows")
	}

	q, _ := json.Marshal(map[string]any{"id": "q_1", "status": "open"})
	if n, err = approvalrecords.Write(ctx, rt, approvalrecords.Questions, []approvalrecords.Row{{ID: "q_1", Status: "open", CreatedAt: at, Doc: q}}); err != nil || n != 1 {
		t.Fatalf("question: %d %v", n, err)
	}
}

// Origin: TD-602 (2026-12-02). Reads move to the rows only once the rows
// agree with the store; the comparison must tell a missing row and a status
// that differs from a row the store pruned by size, which is not a difference.
func TestCompareTellsMissingDifferAndPruned(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	rt := db.Pool(t, db.Runtime)
	at := time.Date(2026, 12, 2, 15, 0, 0, 0, time.UTC)
	row := func(id, status string, n int64) approvalrecords.Row {
		doc, _ := json.Marshal(map[string]any{"id": id, "status": status})
		return approvalrecords.Row{ID: id, Number: n, Action: "drain_node", Status: status, CreatedAt: at, Doc: doc}
	}
	same, differ, pruned := "appr_000000000000aa01", "appr_000000000000aa02", "appr_000000000000aa03"
	missing := "appr_000000000000aa04"
	if _, err := approvalrecords.Write(ctx, rt, approvalrecords.Approvals, []approvalrecords.Row{row(same, "executed", 1), row(differ, "pending", 2), row(pruned, "executed", 3)}); err != nil {
		t.Fatal(err)
	}
	c, err := approvalrecords.Compare(ctx, rt, approvalrecords.Approvals, map[string]string{same: "executed", differ: "approved", missing: "pending"})
	if err != nil {
		t.Fatal(err)
	}
	if c.Same != 1 || c.Differ != 1 || c.Missing != 1 || c.OnlyInRows != 1 || c.Equal || c.DifferIDs[0] != differ || c.MissingIDs[0] != missing {
		t.Fatalf("comparison: %+v", c)
	}
	// Positive control: the same store with the rows caught up is equal.
	if _, err = approvalrecords.Write(ctx, rt, approvalrecords.Approvals, []approvalrecords.Row{row(differ, "approved", 2), row(missing, "pending", 4)}); err != nil {
		t.Fatal(err)
	}
	if c, err = approvalrecords.Compare(ctx, rt, approvalrecords.Approvals, map[string]string{same: "executed", differ: "approved", missing: "pending"}); err != nil || !c.Equal {
		t.Fatalf("caught up: %+v %v", c, err)
	}
}
