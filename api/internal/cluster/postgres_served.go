package cluster

// The PostgreSQL status and backup routes serve facts only: the UI engine
// words summary and every detail below from the structured fields beside
// them (LANE-FDNENGINE). The sentences stay in the in-process reads
// (the connectivity matrix writes from Summary and the databases' Detail).

// withoutSentences is the status as served: Summary and the details of the
// operator, the CNPG cluster, the backup, MinIO, the LAN access, the
// instances, the databases and the embedded instances cleared. The slices
// are copied, so the cached read keeps its sentences.
func (r PostgresStatusResponse) withoutSentences() PostgresStatusResponse {
	r.Summary = ""
	r.Operator.Detail = ""
	r.CnpgCluster.Detail = ""
	r.Backup.Detail = ""
	r.MinIO.Detail = ""
	r.LanAccess.Detail = ""
	r.Instances = append([]PostgresInstanceView(nil), r.Instances...)
	for i := range r.Instances {
		r.Instances[i].Detail = ""
	}
	r.Databases = append([]PostgresDatabaseView(nil), r.Databases...)
	for i := range r.Databases {
		r.Databases[i].Detail = ""
	}
	r.Embedded = append([]PostgresLegacyView(nil), r.Embedded...)
	for i := range r.Embedded {
		r.Embedded[i].Detail = ""
	}
	return r
}

// withoutSentences is the backup freshness as served: Detail cleared.
func (r PostgresBackupStatusResponse) withoutSentences() PostgresBackupStatusResponse {
	r.Detail = ""
	return r
}
