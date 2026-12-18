-- Alex 2026-12-17, from Amber: Hope noticed Toast, the Miniature Poodle, is listed under County Line Kennel and belongs to
-- Cozy Pine Canine. Toast, his single-puppy litter and his 8 photos move to Cozy Pine Canine. He has no videos, documents,
-- parents, payments or reports. The photo files stay where they are in R2. Each step checks the current owner, so a second
-- run changes nothing. Back up D1 first and confirm "Downloaded". Apply with app/ops/d1-apply.mjs, because the photos point
-- at (puppy, breeder) and the puppies at (litter, breeder), so the three tables change in one batch.
PRAGMA defer_foreign_keys = true;
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-18T03:13:39Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = 'seed-p-0258' AND breeder_id = 'seed-county-line-kennel');
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-18T03:13:39Z', 'system', 'migration 0123', 'puppy.move', 'puppy', id, json_object('breeder', 'seed-county-line-kennel'), json_object('breeder', 'seed-cozy-pine-canine', 'why', 'Hope via Amber and Alex, 2026-12-17')
    FROM puppies WHERE id = 'seed-p-0258' AND breeder_id = 'seed-county-line-kennel';
-- group
UPDATE photos SET breeder_id = 'seed-cozy-pine-canine' WHERE puppy_id = 'seed-p-0258' AND breeder_id = 'seed-county-line-kennel';
UPDATE puppies SET breeder_id = 'seed-cozy-pine-canine', updated_at = '2026-12-18T03:13:39Z', version = version + 1
  WHERE id = 'seed-p-0258' AND breeder_id = 'seed-county-line-kennel';
UPDATE litters SET breeder_id = 'seed-cozy-pine-canine', updated_at = '2026-12-18T03:13:39Z', version = version + 1
  WHERE id = 'seed-l-solo-toast-mini-poodle' AND breeder_id = 'seed-county-line-kennel';
