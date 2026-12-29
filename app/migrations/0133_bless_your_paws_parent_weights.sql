-- Alex, 2026-12-29. Bless Your Paws' parents take the weights on the kennel's own site: Troy 22 lbs (was 21) and
-- Bip Finch 19 lbs (was 18). One litter row, which every puppy page of the litter reads.
-- Safe to run twice: each write is guarded on the old weights. Generated 2026-12-29T15:52:43Z.

UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-29T15:52:43Z'), generation = generation + 1
 WHERE id = 1 AND EXISTS (SELECT 1 FROM litters WHERE id = 'seed-l-blessyourpawspuppies-com-july-22-2026' AND mom_weight_lb = 21 AND dad_weight_lb = 18);

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-29T15:52:43Z', 'system', 'migration 0133', 'litter.update', 'litter', 'seed-l-blessyourpawspuppies-com-july-22-2026',
       '{"mom_weight_lb":21,"dad_weight_lb":18}',
       '{"mom_weight_lb":22,"dad_weight_lb":19,"why":"To match blessyourpawspuppies.com (Alex, 2026-12-29)"}'
 WHERE EXISTS (SELECT 1 FROM litters WHERE id = 'seed-l-blessyourpawspuppies-com-july-22-2026' AND mom_weight_lb = 21 AND dad_weight_lb = 18)
   AND NOT EXISTS (SELECT 1 FROM audit_log WHERE actor = 'migration 0133' AND entity_id = 'seed-l-blessyourpawspuppies-com-july-22-2026');

UPDATE litters SET mom_weight_lb = 22, dad_weight_lb = 19, updated_at = '2026-12-29T15:52:43Z', version = version + 1
 WHERE id = 'seed-l-blessyourpawspuppies-com-july-22-2026' AND mom_weight_lb = 21 AND dad_weight_lb = 18;
