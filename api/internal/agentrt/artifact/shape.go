package artifact

import "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"

// The read shapes of agentrt.artifact and agentrt.artifact_blob: the columns
// another package may name when it joins an artifact to a table of its own,
// as eventlog.ReadShape is for agentrt.event. Writing is this package's
// alone. A row never changes once written, and its id is the hash of its
// body, so a reader holds an id and nothing else of this package. A change
// raises ReadShapeVersion.

// ReadShapeVersion is the version of both shapes.
const ReadShapeVersion = 1

// ReadShape is the read shape of agentrt.artifact, in column order.
var ReadShape = []eventlog.Column{
	{Name: "artifact_id", Type: "text", Meaning: "sha256: and the hash of its body"},
	{Name: "artifact_kind", Type: "text", Meaning: "what it is: verify, plan, exam and so on"},
	{Name: "media_type", Type: "text", Meaning: "its body's media type"},
	{Name: "size_bytes", Type: "bigint", Meaning: "its body's length"},
	{Name: "supersedes_artifact_id", Type: "text", Nullable: true, Meaning: "the artifact it replaces, when it replaces one"},
	{Name: "task_id", Type: "text", Nullable: true, Meaning: "the task of the retired dispatch lane; history only"},
	{Name: "attempt_id", Type: "text", Nullable: true, Meaning: "the attempt of the retired dispatch lane; history only"},
	{Name: "created_by_actor_id", Type: "text", Meaning: "who wrote it; an actor id"},
	{Name: "created_at", Type: "timestamp with time zone", Meaning: "when it was written, by the database's clock"},
}

// BlobReadShape is the read shape of agentrt.artifact_blob.
var BlobReadShape = []eventlog.Column{
	{Name: "artifact_id", Type: "text", Meaning: "the artifact whose body this is"},
	{Name: "body", Type: "bytea", Meaning: "the body, as it was put"},
}
