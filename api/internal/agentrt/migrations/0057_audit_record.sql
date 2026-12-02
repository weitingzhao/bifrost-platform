-- agentrt 0057: the platform's audit log as rows (TD-602). Each record the
-- actuation audit writes (who, as which role and origin, did what to which
-- target, how it ended, the redacted detail) is one row, appended, so the
-- log keeps every record and a write never rewrites the others. GET /audit
-- can read it instead of the ConfigMap document.
--
-- Only the platform writes; the table is append only (0002's forbid_change).
-- Upgrading: run this before the platform that writes rows. A platform on a
-- database without this file keeps its ConfigMap log and logs that the row was
-- not written. The file creates one table and takes no lock on an existing
-- one. Way back: DROP TABLE agentrt.audit_record (nothing else reads it).

CREATE TABLE agentrt.audit_record (
  record_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  process text NOT NULL CHECK (process <> '' AND length(process) <= 64),
  actor text NOT NULL CHECK (length(actor) <= 128),
  role text NOT NULL CHECK (length(role) <= 32),
  origin text NOT NULL DEFAULT 'unknown' CHECK (origin IN ('human','agent','system','unknown')),
  action text NOT NULL CHECK (action <> '' AND length(action) <= 200),
  target text NOT NULL DEFAULT '' CHECK (length(target) <= 1000),
  status text NOT NULL CHECK (length(status) <= 64),
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 4000)
);
CREATE INDEX audit_record_time_idx ON agentrt.audit_record (recorded_at DESC);
CREATE INDEX audit_record_actor_idx ON agentrt.audit_record (actor, record_id DESC);
CREATE INDEX audit_record_action_idx ON agentrt.audit_record (action, record_id DESC);

CREATE TRIGGER audit_record_append_only BEFORE UPDATE OR DELETE ON agentrt.audit_record
  FOR EACH ROW EXECUTE FUNCTION agentrt.forbid_change();
CREATE TRIGGER audit_record_no_truncate BEFORE TRUNCATE ON agentrt.audit_record
  FOR EACH STATEMENT EXECUTE FUNCTION agentrt.forbid_change();

-- Grants, named one by one: append only, SELECT and INSERT; the reader may
-- read records (the writer redacts secrets from the detail first).
DO $$
DECLARE
  rt text := current_setting('agentrt.runtime_role');
BEGIN
  IF rt !~ '^platform_agentrt_(dev|stg|prod)$' THEN
    RAISE EXCEPTION 'agentrt: runtime role % is not platform_agentrt_<env>', rt;
  END IF;
  EXECUTE format('GRANT SELECT, INSERT ON agentrt.audit_record TO %I', rt);
  GRANT SELECT ON agentrt.audit_record TO agent_reader;
END $$;
