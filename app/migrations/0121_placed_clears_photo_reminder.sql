-- Site audit 2026-12-16. Marking a puppy adopted ends its photo reminders. The admin Overview counted
-- every puppy at reminded_1 or reminded_2, and 8 adopted puppies kept the stage they had before they
-- went home, so the count read higher than the listings waiting on a photo. The placed_at trigger
-- (migrations/0019) now also clears a reminder stage when a puppy is marked placed, on every path, and
-- the adopted puppies that already carry one are cleared, each with an audit row. Generated 2026-12-17T03:35:02Z.
-- Safe to run twice: the trigger is dropped and made again, and every write is guarded on the old stage.
DROP TRIGGER IF EXISTS puppies_placed_at_update;
CREATE TRIGGER IF NOT EXISTS puppies_placed_at_update AFTER UPDATE OF availability ON puppies
WHEN NEW.availability IS NOT OLD.availability
BEGIN
  UPDATE puppies SET placed_at = CASE WHEN NEW.availability = 'placed' THEN strftime('%Y-%m-%dT%H:%M:%SZ','now') ELSE NULL END,
         stage_at = CASE WHEN NEW.availability = 'placed' AND inactive_stage IN ('reminded_1','reminded_2') THEN NULL ELSE stage_at END,
         inactive_stage = CASE WHEN NEW.availability = 'placed' AND inactive_stage IN ('reminded_1','reminded_2') THEN NULL ELSE inactive_stage END
   WHERE id = NEW.id;
END;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-17T03:35:02Z', 'system', 'migration 0121', 'puppy.update', 'puppy', id,
       json_object('inactive_stage', inactive_stage, 'stage_at', stage_at), json_object('inactive_stage', NULL, 'stage_at', NULL)
  FROM puppies WHERE availability = 'placed' AND inactive_stage IN ('reminded_1','reminded_2');
UPDATE puppies SET inactive_stage = NULL, stage_at = NULL
 WHERE availability = 'placed' AND inactive_stage IN ('reminded_1','reminded_2');
