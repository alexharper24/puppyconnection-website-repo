-- 0128 Mini Goldendoodle merged page (2026-12-20). Alex approved merging the two Mini Goldendoodle pages into one
-- (page-map review item 8). The F1b Mini Goldendoodle row (breed-f1b-mini-goldendoodle) kept its page listed between
-- litters through its guide text, and the Mini Goldendoodle row (breed-mini-goldendoodle) has none, so the merged page
-- would drop off the site whenever no Mini Goldendoodle puppy is listed. This copies the F1b guide onto the Mini
-- Goldendoodle row. The F1b row keeps its own guide and stays in the breed pickers, so breeders can still choose it.
-- Safe to run twice: each write is guarded on the Mini Goldendoodle guide still being empty, and the publish marker
-- comes first, guarded the same way.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-20T21:36:50Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM breeds WHERE id = 'breed-mini-goldendoodle' AND (guide IS NULL OR guide = ''))
  AND EXISTS (SELECT 1 FROM breeds WHERE id = 'breed-f1b-mini-goldendoodle' AND length(guide) > 0);

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-20T21:36:50Z', 'operator', 'claude', 'breed.update', 'breed', 'breed-mini-goldendoodle',
    json_object('name', m.name, 'guide_chars', 0),
    json_object('name', m.name, 'guide_chars', length(f.guide), 'why', 'Mini Goldendoodle pages merged, guide copied from breed-f1b-mini-goldendoodle, approved by Alex 2026-12-20')
  FROM breeds m, breeds f
  WHERE m.id = 'breed-mini-goldendoodle' AND (m.guide IS NULL OR m.guide = '')
    AND f.id = 'breed-f1b-mini-goldendoodle' AND length(f.guide) > 0;

UPDATE breeds SET guide = (SELECT guide FROM breeds WHERE id = 'breed-f1b-mini-goldendoodle'), guide_updated_at = '2026-12-20T21:36:50Z'
  WHERE id = 'breed-mini-goldendoodle' AND (guide IS NULL OR guide = '')
    AND EXISTS (SELECT 1 FROM breeds WHERE id = 'breed-f1b-mini-goldendoodle' AND length(guide) > 0);
