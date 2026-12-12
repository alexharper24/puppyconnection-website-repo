-- Alex, 2026-12-12: "Yes, turn it on." Turns on the draft reminder email (migrations/0115, lib/drafts.js) after the
-- dry run on that day's production copy found 1 kennel, 1 puppy and 1 email. The next daily run at 13:00 UTC sends.
-- The audit row goes first, guarded on the switch still being off, so a second run adds no row and changes nothing.
-- Generated 2026-12-12T14:11:06Z.

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-12T14:11:06Z', 'operator', 'Alex Harper (migration 0117)', 'settings.update', 'settings', 'draft_reminder_on', '{"value":"0"}', '{"value":"1"}'
 WHERE EXISTS (SELECT 1 FROM settings WHERE key = 'draft_reminder_on' AND value = '0');

UPDATE settings SET value = '1' WHERE key = 'draft_reminder_on' AND value = '0';
