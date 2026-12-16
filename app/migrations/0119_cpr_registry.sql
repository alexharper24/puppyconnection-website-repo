-- Add CPR (Continental Pet Registry) to the registries breeders pick from for a puppy or a parent.
-- Hope asked on 2026-12-16 for a new breeder whose dogs are registered with CPR. Safe to run twice,
-- because both statements are guarded on CPR not already being in the list.
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-16T18:13:40Z', 'system', 'migration 0119', 'settings.update', 'settings', 'registries',
       json_object('value', value), json_object('value', value || ', CPR')
  FROM settings WHERE key = 'registries' AND (', ' || value || ',') NOT LIKE '%, CPR,%';
UPDATE settings SET value = value || ', CPR'
 WHERE key = 'registries' AND (', ' || value || ',') NOT LIKE '%, CPR,%';
