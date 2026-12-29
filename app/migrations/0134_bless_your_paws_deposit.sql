-- Alex, 2026-12-29. Caleb and Joshua of Bless Your Paws take the kennel's flat $500 deposit (was $518).
-- Nothing else on either listing changes, and Joshua stays adopted.
-- Safe to run twice: each write is guarded on the old deposit. Generated 2026-12-29T15:57:53Z.

UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-29T15:57:53Z'), generation = generation + 1
 WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id IN ('seed-p-0054', 'seed-p-0140') AND breeder_id = 'seed-blessyourpawspuppies' AND deposit_cents = 51800);

-- Caleb
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-29T15:57:53Z', 'system', 'migration 0134', 'puppy.update', 'puppy', 'seed-p-0054',
       '{"deposit_cents":51800}', '{"deposit_cents":50000,"why":"To match blessyourpawspuppies.com (Alex, 2026-12-29)"}'
 WHERE EXISTS (SELECT 1 FROM puppies WHERE id = 'seed-p-0054' AND breeder_id = 'seed-blessyourpawspuppies' AND deposit_cents = 51800)
   AND NOT EXISTS (SELECT 1 FROM audit_log WHERE actor = 'migration 0134' AND entity_id = 'seed-p-0054');
UPDATE puppies SET deposit_cents = 50000, updated_at = '2026-12-29T15:57:53Z', version = version + 1
 WHERE id = 'seed-p-0054' AND breeder_id = 'seed-blessyourpawspuppies' AND deposit_cents = 51800;

-- Joshua
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-29T15:57:53Z', 'system', 'migration 0134', 'puppy.update', 'puppy', 'seed-p-0140',
       '{"deposit_cents":51800}', '{"deposit_cents":50000,"why":"To match blessyourpawspuppies.com (Alex, 2026-12-29)"}'
 WHERE EXISTS (SELECT 1 FROM puppies WHERE id = 'seed-p-0140' AND breeder_id = 'seed-blessyourpawspuppies' AND deposit_cents = 51800)
   AND NOT EXISTS (SELECT 1 FROM audit_log WHERE actor = 'migration 0134' AND entity_id = 'seed-p-0140');
UPDATE puppies SET deposit_cents = 50000, updated_at = '2026-12-29T15:57:53Z', version = version + 1
 WHERE id = 'seed-p-0140' AND breeder_id = 'seed-blessyourpawspuppies' AND deposit_cents = 51800;
