-- agentrt 0062: how a unit task installed its dependencies (verification
-- domain, I23): install_seconds, install_tree (hit: a shared installed tree
-- was linked; miss: installed and stored; off: no shared tree), install_errno
-- (the first errno npm logged, e.g. -116; NULL when none). From the task's
-- result `install`; NULL for runs before this and for units that do not
-- write it. Read by the ci_unit_install_* readings.
--
-- Three nullable columns with no default: a catalog change, no row is read or
-- rewritten. The ALTER's lock and statement are bounded by migrate.apply
-- (2s, 30s), and a timeout rolls the file back.
-- Way back: drop the three columns once nothing reads them.
ALTER TABLE agentrt.unit_run
  ADD COLUMN install_seconds integer,
  ADD COLUMN install_tree text,
  ADD COLUMN install_errno text;
