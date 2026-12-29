-- Alex, 2026-12-29: move Bless Your Paws' parent photos off the puppies and onto the parents. The two photos are
-- the same pictures the kennel's own site labels Troy and Bip Finch, and neither parent had a photo here. Each goes on
-- its parent (files uploaded first, under parents/seed-blessyourpawspuppies/) and leaves the puppies' galleries, never a cover.
-- Every write is guarded, so a second run changes nothing.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-29T16:44:45Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM parent_dogs WHERE id = '01M7D7V8GYA7CH6M2YG0NKG8H2' AND photo_key IS NULL);

-- Troy
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-29T16:44:45Z', 'system', 'claude', 'parent.photo', 'parent', id, NULL, json_object('photo_key', 'parents/seed-blessyourpawspuppies/01M7D7V8GYA7CH6M2YG0NKG8H2-275py8fka8.webp', 'width', 1600, 'height', 1200, 'focus_x', 0.35, 'focus_y', 0.36, 'wix_media', '8d80ac_fed16e68d3ea4882a92dfab121dabb3f', 'why', 'Photo of the parent moved off the puppies (Alex, 2026-12-29)')
  FROM parent_dogs WHERE id = '01M7D7V8GYA7CH6M2YG0NKG8H2' AND breeder_id = 'seed-blessyourpawspuppies' AND photo_key IS NULL;
UPDATE parent_dogs SET photo_key = 'parents/seed-blessyourpawspuppies/01M7D7V8GYA7CH6M2YG0NKG8H2-275py8fka8.webp', photo_width = 1600, photo_height = 1200, focus_x = 0.35, focus_y = 0.36, updated_at = '2026-12-29T16:44:45Z', version = version + 1
  WHERE id = '01M7D7V8GYA7CH6M2YG0NKG8H2' AND breeder_id = 'seed-blessyourpawspuppies' AND photo_key IS NULL;
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-29T16:44:45Z', 'system', 'claude', 'photo.remove', 'puppy', puppy_id, json_object('photo', id, 'r2_key', r2_key, 'external_url', external_url, 'position', position, 'now_parent', '01M7D7V8GYA7CH6M2YG0NKG8H2', 'why', 'Photo of the parent moved off the puppies (Alex, 2026-12-29)'), NULL
  FROM photos WHERE id IN ('seed-p-0054-wx-fed16e68d3ea', 'seed-p-0121-wx-fed16e68d3ea', 'seed-p-0138-wx-fed16e68d3ea', 'seed-p-0140-wx-fed16e68d3ea', 'seed-p-0257-img2') AND breeder_id = 'seed-blessyourpawspuppies' AND position <> 0 AND external_url LIKE '%fed16e68d3ea%' AND EXISTS (SELECT 1 FROM parent_dogs WHERE id = '01M7D7V8GYA7CH6M2YG0NKG8H2' AND photo_key = 'parents/seed-blessyourpawspuppies/01M7D7V8GYA7CH6M2YG0NKG8H2-275py8fka8.webp');
DELETE FROM photos WHERE id IN ('seed-p-0054-wx-fed16e68d3ea', 'seed-p-0121-wx-fed16e68d3ea', 'seed-p-0138-wx-fed16e68d3ea', 'seed-p-0140-wx-fed16e68d3ea', 'seed-p-0257-img2') AND breeder_id = 'seed-blessyourpawspuppies' AND position <> 0 AND external_url LIKE '%fed16e68d3ea%' AND EXISTS (SELECT 1 FROM parent_dogs WHERE id = '01M7D7V8GYA7CH6M2YG0NKG8H2' AND photo_key = 'parents/seed-blessyourpawspuppies/01M7D7V8GYA7CH6M2YG0NKG8H2-275py8fka8.webp');

-- Bip Finch
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-29T16:44:45Z', 'system', 'claude', 'parent.photo', 'parent', id, NULL, json_object('photo_key', 'parents/seed-blessyourpawspuppies/01M7D7V8H0GANVZ6Q8K25VMHBK-k6w152c7vk.webp', 'width', 1600, 'height', 1084, 'focus_x', 0.46, 'focus_y', 0.35, 'wix_media', '8d80ac_4745824a2f3b4f3fb041e26665396e84', 'why', 'Photo of the parent moved off the puppies (Alex, 2026-12-29)')
  FROM parent_dogs WHERE id = '01M7D7V8H0GANVZ6Q8K25VMHBK' AND breeder_id = 'seed-blessyourpawspuppies' AND photo_key IS NULL;
UPDATE parent_dogs SET photo_key = 'parents/seed-blessyourpawspuppies/01M7D7V8H0GANVZ6Q8K25VMHBK-k6w152c7vk.webp', photo_width = 1600, photo_height = 1084, focus_x = 0.46, focus_y = 0.35, updated_at = '2026-12-29T16:44:45Z', version = version + 1
  WHERE id = '01M7D7V8H0GANVZ6Q8K25VMHBK' AND breeder_id = 'seed-blessyourpawspuppies' AND photo_key IS NULL;
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-29T16:44:45Z', 'system', 'claude', 'photo.remove', 'puppy', puppy_id, json_object('photo', id, 'r2_key', r2_key, 'external_url', external_url, 'position', position, 'now_parent', '01M7D7V8H0GANVZ6Q8K25VMHBK', 'why', 'Photo of the parent moved off the puppies (Alex, 2026-12-29)'), NULL
  FROM photos WHERE id IN ('seed-p-0054-wx-4745824a2f3b', 'seed-p-0121-img9', 'seed-p-0138-wx-4745824a2f3b', 'seed-p-0140-wx-4745824a2f3b') AND breeder_id = 'seed-blessyourpawspuppies' AND position <> 0 AND external_url LIKE '%4745824a2f3b%' AND EXISTS (SELECT 1 FROM parent_dogs WHERE id = '01M7D7V8H0GANVZ6Q8K25VMHBK' AND photo_key = 'parents/seed-blessyourpawspuppies/01M7D7V8H0GANVZ6Q8K25VMHBK-k6w152c7vk.webp');
DELETE FROM photos WHERE id IN ('seed-p-0054-wx-4745824a2f3b', 'seed-p-0121-img9', 'seed-p-0138-wx-4745824a2f3b', 'seed-p-0140-wx-4745824a2f3b') AND breeder_id = 'seed-blessyourpawspuppies' AND position <> 0 AND external_url LIKE '%4745824a2f3b%' AND EXISTS (SELECT 1 FROM parent_dogs WHERE id = '01M7D7V8H0GANVZ6Q8K25VMHBK' AND photo_key = 'parents/seed-blessyourpawspuppies/01M7D7V8H0GANVZ6Q8K25VMHBK-k6w152c7vk.webp');
