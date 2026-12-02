-- agentrt 0056: the approval cards and the questions to the Owner as rows
-- (TD-602; approvals domain). Until now each is one ConfigMap holding every
-- record (approvals/store.go, questions/store.go): the approvals one is about
-- 430 KB and the questions one 545 KB of a 1 MiB limit, so both drop their
-- oldest closed records by size, and the executor reads the whole document
-- every three seconds to find a card to claim.
--
-- One row is one version of one record: a card or question that changes
-- (decided, claimed, run, answered) is a new row with the next version, and
-- the newest version of an id is the record. Append only (0002's
-- forbid_change), like the release and action records: the history of a card
-- is its rows, and a write that lost a race fails on the unique
-- (id, version) instead of overwriting. doc is the record as the store
-- writes it now, unknown keys kept; the columns beside it are copies of its
-- fields that reads filter on. Nothing is pruned.
--
-- agent_reader gets no grant: a card's doc carries its execution lease id,
-- which the API leaves out (approvals.Approval.public). Agents read both
-- through the API.
--
-- This file only creates the tables. The stores first write both (ConfigMap,
-- then the row) and a reading compares them; then reads move here; then the
-- ConfigMaps stop. Each step is its own change and goes back by reading the
-- ConfigMaps again.
--
-- Upgrading: run this before the platform that writes here. A platform on a
-- database without this file keeps its ConfigMaps and logs that no row was
-- written. The file creates two tables and takes no lock on an existing one.
-- Way back: DROP TABLE agentrt.approval_record, agentrt.question_record once
-- nothing reads them.

CREATE TABLE agentrt.approval_record (
  approval_id text NOT NULL CHECK (approval_id ~ '^appr_[0-9a-f]{16}$'),
  version int NOT NULL CHECK (version > 0),
  number bigint NOT NULL CHECK (number > 0),
  action text NOT NULL CHECK (action <> '' AND length(action) <= 128),
  status text NOT NULL CHECK (status <> '' AND length(status) <= 32),
  requester text NOT NULL DEFAULT '' CHECK (length(requester) <= 253),
  created_at timestamptz NOT NULL,
  doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (approval_id, version)
);
-- A card by its number, newest version first.
CREATE INDEX approval_record_number_idx ON agentrt.approval_record (number, version DESC);
-- Lists by status and time (the executor's claim, the open cards).
CREATE INDEX approval_record_status_idx ON agentrt.approval_record (status, created_at DESC);

CREATE TABLE agentrt.question_record (
  question_id text NOT NULL CHECK (question_id <> '' AND length(question_id) <= 64),
  version int NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status <> '' AND length(status) <= 32),
  created_at timestamptz NOT NULL,
  doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (question_id, version)
);
CREATE INDEX question_record_status_idx ON agentrt.question_record (status, created_at DESC);

CREATE TRIGGER approval_record_append_only BEFORE UPDATE OR DELETE ON agentrt.approval_record
  FOR EACH ROW EXECUTE FUNCTION agentrt.forbid_change();
CREATE TRIGGER approval_record_no_truncate BEFORE TRUNCATE ON agentrt.approval_record
  FOR EACH STATEMENT EXECUTE FUNCTION agentrt.forbid_change();
CREATE TRIGGER question_record_append_only BEFORE UPDATE OR DELETE ON agentrt.question_record
  FOR EACH ROW EXECUTE FUNCTION agentrt.forbid_change();
CREATE TRIGGER question_record_no_truncate BEFORE TRUNCATE ON agentrt.question_record
  FOR EACH STATEMENT EXECUTE FUNCTION agentrt.forbid_change();

DO $$
DECLARE
  rt text := current_setting('agentrt.runtime_role');
BEGIN
  IF rt !~ '^platform_agentrt_(dev|stg|prod)$' THEN
    RAISE EXCEPTION 'agentrt: runtime role % is not platform_agentrt_<env>', rt;
  END IF;
  EXECUTE format('GRANT SELECT, INSERT ON agentrt.approval_record TO %I', rt);
  EXECUTE format('GRANT SELECT, INSERT ON agentrt.question_record TO %I', rt);
END $$;
