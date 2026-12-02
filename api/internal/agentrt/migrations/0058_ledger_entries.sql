-- agentrt 0058: the lines' ledgers (approvals domain): a line's goals,
-- standards and items, one ledger_entry_written event per version on the
-- stream ledger:<line>. Declared by ledger, registered under approvals. An
-- entry's state is never written: reads compute it from the commits that name
-- its Work and from the audit's conclusions.
--
-- The one statement widens event_type_closed: 0055's list and the new type,
-- and 0041's shape rule for bus topics. Adding it checks every row, and every
-- row passes 0055, so none is read for change, changed or deleted. The
-- ALTER's lock and statement are bounded by migrate.apply (2s, 30s), and a
-- timeout rolls the file back.
-- Way back: 0055's constraint, once no ledger_entry_written event is left.
ALTER TABLE agentrt.event DROP CONSTRAINT event_type_closed, ADD CONSTRAINT event_type_closed CHECK (
 event_type IN (
 'plan_node_created','plan_node_retitled','plan_node_state_changed',
 'plan_change_proposed','plan_change_decided','plan_changed','mission_proposed',
 'mission_state_changed','mission_amended','task_proposed','task_state_changed',
 'task_dependency_added','task_cancelled','route_decided','attempt_leased',
 'attempt_started','attempt_progress','attempt_checkpointed','attempt_stale',
 'attempt_renewed','attempt_computed','attempt_persisted','attempt_submitted',
 'attempt_lost','attempt_ended','attempt_salvaged','attempt_cancelled','artifact_put',
 'verification_recorded','owner_wait_opened','owner_wait_closed','approval_seen',
 'question_seen','ci_seen','pipeline_seen','deploy_seen','owner_signoff',
 'actor_registered','host_registered','host_state_changed','host_retired','control_set',
 'control_cleared','rule_proposed','rule_signed','rule_tightened','rule_expired',
 'rule_approved','capability_scored','candidate_status_changed','budget_charged',
 'pool_cooldown_set','pool_measured','message_posted','message_acked','policy_alert',
 'decision_recorded','host_slots_set','wave_opened','wave_closed','wave_abandoned',
 'note','wait_limit_passed','legacy_imported','metrics_computed','metric_label_set',
 'ci_reused','ci_red_classified','controller_loop_failing','controller_loop_recovered',
 'artifact_refused','full_ci_noted','external_work_noted','plan_card_answered_by_rule',
 'plan_card_settled','plan_observation','plan_observation_pass','plan_step_marked_done',
 'plan_view_adopted','action_traced','home_layout_saved','prod_release_judged','law_recorded','plan_step_judged','plan_step_attributed','law_purged','owner_said','owner_issue','memory_written','memory_read','memory_local_counted','law_text_verdict','law_citers_indexed','law_citers_notified','memory_noted_counted','ledger_entry_written')
 OR event_type ~ '^[a-z0-9]+\.[a-z0-9]+\.[a-z0-9]+$');
