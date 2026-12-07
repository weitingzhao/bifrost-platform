package releasepolicy_test

import (
	"os"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
)

// Origin: 2026-12-06, 5-approvals: migration 0064's grant block was out of
// the class, so it waited on card #926 and every platform PROD release
// waited behind it, as 0056 and 0057 had. The block that grants the runtime
// role SELECT, INSERT or UPDATE, and agent_reader SELECT, on tables the same
// file created is in the class; the three files that carry it are.
// Negative control: each widening below puts the file out.
func TestTheGrantBlockOnNewTablesIsInTheClass(t *testing.T) {
	grants := releasepolicy.ClassOptions{Grants: true}
	for _, f := range []string{"0056_approval_question_records.sql", "0057_audit_record.sql", "0064_ledger_delivery.sql"} {
		b, err := os.ReadFile("../agentrt/migrations/" + f)
		if err != nil {
			t.Fatal(err)
		}
		if ok, why := releasepolicy.ClassifyMigrationWith(string(b), grants); !ok {
			t.Errorf("%s: %s", f, why)
		}
	}
	const create = "CREATE TABLE agentrt.note (id bigint PRIMARY KEY);\n"
	block := func(grants ...string) string {
		return "DO $$\nDECLARE\n  rt text := current_setting('agentrt.runtime_role');\nBEGIN\n" +
			"  IF rt !~ '^platform_agentrt_(dev|stg|prod)$' THEN\n    RAISE EXCEPTION 'agentrt: runtime role % is not platform_agentrt_<env>', rt;\n  END IF;\n  " +
			strings.Join(grants, "\n  ") + "\nEND $$;\n"
	}
	role := func(privs, table string) string {
		return "EXECUTE format('GRANT " + privs + " ON " + table + " TO %I', rt);"
	}
	if ok, why := releasepolicy.ClassifyMigrationWith(create+block(role("SELECT, INSERT, UPDATE", "agentrt.note"), "GRANT SELECT ON agentrt.note TO agent_reader;"), grants); !ok {
		t.Fatalf("the block: %s", why)
	}
	for name, c := range map[string]struct{ sql, why string }{
		"DELETE":                  {create + block(role("SELECT, DELETE", "agentrt.note")), "grants more than"},
		"ALL":                     {create + block(role("ALL", "agentrt.note")), "grants more than"},
		"TRUNCATE":                {create + block(role("TRUNCATE", "agentrt.note")), "grants more than"},
		"a table it did not make": {create + block(role("SELECT", "agentrt.event")), "did not create"},
		"made after the grant":    {block(role("SELECT", "agentrt.note")) + create, "did not create"},
		"PUBLIC":                  {create + block("GRANT SELECT ON agentrt.note TO PUBLIC;"), "grants more than"},
		"the reader writes":       {create + block("GRANT INSERT ON agentrt.note TO agent_reader;"), "grants more than"},
		"another statement":       {create + block(role("SELECT", "agentrt.note"), "DELETE FROM agentrt.event;"), "grants more than"},
		"a comment inside":        {create + block(role("SELECT", "agentrt.note"), "-- x"), "DO is not"},
		"no role check":           {create + "DO $$ BEGIN EXECUTE format('GRANT SELECT ON agentrt.note TO %I', current_user); END $$;", "DO is not"},
		"no grant":                {create + block(), "DO is not"},
		"a role check loosened":   {create + strings.Replace(block(role("SELECT", "agentrt.note")), "(dev|stg|prod)", ".*", 1), "DO is not"},
		"another schema":          {"CREATE TABLE public.note (id int);\n" + block(role("SELECT", "public.note")), "grants more than"},
	} {
		ok, why := releasepolicy.ClassifyMigrationWith(c.sql, grants)
		if ok || !strings.Contains(why, c.why) {
			t.Errorf("%s: ClassifyMigration = %v %q, want out for %q", name, ok, why, c.why)
		}
	}
}

// Origin: the same handover (5-approvals, 2026-12-06): the class widens when
// the Owner signs ddl_reversible_grants, not when this code reaches main.
// Without the option the grant block stays out, as it was.
func TestTheGrantBlockWaitsForItsSignedCondition(t *testing.T) {
	b, err := os.ReadFile("../agentrt/migrations/0064_ledger_delivery.sql")
	if err != nil {
		t.Fatal(err)
	}
	if ok, why := releasepolicy.ClassifyMigration(string(b)); ok || !strings.Contains(why, "DO is not a statement of the class") {
		t.Fatalf("unsigned: %v %q", ok, why)
	}
	if ok, why := releasepolicy.ClassifyMigrationWith(string(b), releasepolicy.ClassOptions{Grants: true}); !ok {
		t.Fatalf("signed: %s", why)
	}
}
