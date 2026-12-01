package lawstore_test

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// Origin: 2026-11-30 (LAW-1 十, #817): clause ids come from the register,
// not copied by hand; the map line reads them for the landing reading.
func TestClausesCutByChineseNumerals(t *testing.T) {
	t.Parallel()
	text := "法的框架。\n一、法源：名录是唯一的法源。\n二、分层：0 道。\n十、落地点：每一款登记。1. 拦 2. 做\n十一、试。"
	cs := lawstore.Clauses("LAW-1", text)
	if len(cs) != 4 {
		t.Fatalf("clauses %+v", cs)
	}
	if cs[2].ID != "LAW-1.10" || cs[2].Aliases[0] != "LAW-1 十" || cs[2].Aliases[1] != "LAW-1 10" {
		t.Fatalf("clause 10 %+v", cs[2])
	}
	if cs[3].ID != "LAW-1.11" || cs[3].Aliases[0] != "LAW-1 十一" {
		t.Fatalf("clause 11 %+v", cs[3])
	}
	// Positive control: the inline 「1. 2.」 inside clause 十 is not a clause.
	for _, c := range cs {
		if c.ID == "LAW-1.1" && c.Head != "法源：名录是唯一的法源。" {
			t.Fatalf("inline item cut as a clause: %+v", c)
		}
	}
}

func TestClausesCutByArabicNumeralsWhenNoChinese(t *testing.T) {
	t.Parallel()
	cs := lawstore.Clauses("CORE-1", "六类硬边界。\n1. 交易和钱：冻结。\n2. 口令：不读。\n")
	if len(cs) != 2 || cs[0].ID != "CORE-1.1" || cs[1].Aliases[0] != "CORE-1 二" {
		t.Fatalf("clauses %+v", cs)
	}
}

func TestClausesWholeLawAndDaoExempt(t *testing.T) {
	t.Parallel()
	cs := lawstore.Clauses("LAW-13", "成熟度决定取舍。前期偏效率。")
	if len(cs) != 1 || cs[0].ID != "LAW-13.0" || cs[0].Exempt || len(cs[0].Aliases) != 0 {
		t.Fatalf("whole law %+v", cs)
	}
	d := lawstore.Clauses("DAO-1", "道。\n一、为了交付。\n二、连接成环。")
	if len(d) != 2 || !d[0].Exempt || d[1].ExemptReason != "道" {
		t.Fatalf("dao %+v", d)
	}
	if lawstore.Clauses("", "x") != nil {
		t.Fatal("a row with no code has no clauses")
	}
}
