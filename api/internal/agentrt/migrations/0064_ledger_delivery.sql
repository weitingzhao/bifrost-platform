-- agentrt 0064: an item's delivery as the platform last computed it with
-- every commit read (ledger, 5-approvals/I34; the Owner's direction of
-- 2026-12-06, owner_said in session local_716b8924). One row per item:
-- delivered or not, since when, why, how far its commits got, and the
-- version of the item it was computed under (that version's write time).
-- When a page cannot read the commit lineage whole (a fresh process takes
-- 15-30 s and more to read it; PROD 2026-12-06 19:16 CT 10-cockpit read 25 of
-- 43 for a minute after a release, task m_01M971B2Q3M8W0EGHGSHZX5Z5V), an
-- item whose newest version is the row's reads the row instead of not read.
-- Every page computed with the lineage whole writes the rows that changed,
-- so a release is in the rows by the first page read after it.
--
-- Only the platform writes rows; lines and Agents write the ledger, never
-- this table. Rows are as many as items (LAW-12: they stay with the items).
-- Upgrading: run this before the platform that reads it; a platform on a
-- database without it reads pages as before. The file creates one table and
-- takes no lock on an existing one. Way back: DROP TABLE
-- agentrt.ledger_delivery (nothing else reads it).

CREATE TABLE agentrt.ledger_delivery (
  item_id text PRIMARY KEY CHECK (item_id ~ '^[a-z0-9][a-z0-9-]{0,62}/I[1-9][0-9]{0,4}$'),
  line text NOT NULL CHECK (line ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  delivered boolean NOT NULL,
  delivered_at timestamptz CHECK (delivered_at IS NOT NULL OR NOT delivered),
  why text NOT NULL DEFAULT '' CHECK (length(why) <= 2000),
  stages jsonb CHECK (stages IS NULL OR (jsonb_typeof(stages) = 'object' AND pg_column_size(stages) <= 4096)),
  in_flight integer NOT NULL DEFAULT 0 CHECK (in_flight >= 0),
  version_at timestamptz NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_delivery_line_idx ON agentrt.ledger_delivery (line);

-- Grants, named one by one: the runtime reads, inserts and updates (a row is
-- replaced when its item's version changes) and never deletes; the reader
-- may read.
DO $$
DECLARE
  rt text := current_setting('agentrt.runtime_role');
BEGIN
  IF rt !~ '^platform_agentrt_(dev|stg|prod)$' THEN
    RAISE EXCEPTION 'agentrt: runtime role % is not platform_agentrt_<env>', rt;
  END IF;
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON agentrt.ledger_delivery TO %I', rt);
  GRANT SELECT ON agentrt.ledger_delivery TO agent_reader;
END $$;
