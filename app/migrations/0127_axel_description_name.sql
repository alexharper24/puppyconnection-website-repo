-- Alex, 2026-12-19. Axel was renamed from Astro on November 17, and his description still called him Astro twice.
-- Both mentions become Axel and nothing else in the text changes. Generated 2026-12-19T16:47:02Z.
-- Every write is guarded on the description still naming Astro, so a second run changes nothing.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-19T16:47:02Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND instr(description, 'Astro') > 0);
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:47:02Z', 'system', 'migration 0127', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, 'Astro', 'Axel'))
  FROM puppies WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND instr(description, 'Astro') > 0;
UPDATE puppies SET description = replace(description, 'Astro', 'Axel'), version = version + 1
 WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND instr(description, 'Astro') > 0;
