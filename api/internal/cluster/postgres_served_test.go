package cluster

import (
	"encoding/json"
	"strings"
	"testing"
)

// LANE-FDNENGINE (2026-12-03): the UI engine words the PostgreSQL status and
// backup sentences and matched all 15 on PROD, so the routes stop serving
// them; the in-process reads (the connectivity matrix) keep them.
func TestPostgresRoutesServeNoSentences(t *testing.T) {
	r := PostgresStatusResponse{
		Summary:     "HA forming",
		Operator:    ServiceDependencyView{Detail: "op"},
		CnpgCluster: ServiceDependencyView{Detail: "cnpg"},
		Backup:      ServiceDependencyView{Detail: "backup"},
		MinIO:       ServiceDependencyView{Detail: "minio"},
		LanAccess:   PostgresLanAccessView{Detail: "lan"},
		Instances:   []PostgresInstanceView{{PodName: "p", Detail: "inst"}},
		Databases:   []PostgresDatabaseView{{Name: "d", Detail: "db"}},
		Embedded:    []PostgresLegacyView{{Kind: "k", Detail: "emb"}},
		SummaryCode: "ha_forming",
	}
	b, _ := json.Marshal(r.withoutSentences())
	var served PostgresStatusResponse
	if err := json.Unmarshal(b, &served); err != nil {
		t.Fatal(err)
	}
	if served.Summary != "" || served.Operator.Detail != "" || served.CnpgCluster.Detail != "" || served.Backup.Detail != "" ||
		served.MinIO.Detail != "" || served.LanAccess.Detail != "" || served.Instances[0].Detail != "" ||
		served.Databases[0].Detail != "" || served.Embedded[0].Detail != "" {
		t.Fatalf("served a sentence: %s", b)
	}
	if !strings.Contains(string(b), `"summary_code":"ha_forming"`) {
		t.Fatalf("facts dropped: %s", b)
	}
	if r.Instances[0].Detail != "inst" || r.Databases[0].Detail != "db" || r.Embedded[0].Detail != "emb" || r.Summary != "HA forming" {
		t.Fatal("the cached read lost its sentences")
	}
	bk, _ := json.Marshal(PostgresBackupStatusResponse{Detail: "fresh", Signal: "ok"}.withoutSentences())
	if strings.Contains(string(bk), `"detail"`) {
		t.Fatalf("backup served detail: %s", bk)
	}
}
