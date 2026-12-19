-- Alex, 2026-12-19. Four available Teapup puppies linked to the Teapup home page, or for Axel to the page of
-- Astro, who has gone home. Each now links to its own page on teapup.com, where families apply. Each page was
-- checked on 2026-12-19 to show the puppy available, with sex, price and birth date agreeing with the listing.
-- Generated 2026-12-19T16:42:41Z. Every write is guarded on the old link, so a second run changes nothing.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-19T16:42:41Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = 'seed-p-0005' AND breeder_url = 'https://www.teapup.com');

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:42:41Z', 'system', 'migration 0126', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-andre.html')
  FROM puppies WHERE id = 'seed-p-0005' AND breeder_url = 'https://www.teapup.com';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-andre.html'
 WHERE id = 'seed-p-0005' AND breeder_url = 'https://www.teapup.com';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:42:41Z', 'system', 'migration 0126', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-emerald.html')
  FROM puppies WHERE id = 'seed-p-0094' AND breeder_url = 'https://www.teapup.com';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-emerald.html'
 WHERE id = 'seed-p-0094' AND breeder_url = 'https://www.teapup.com';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:42:41Z', 'system', 'migration 0126', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-fox.html')
  FROM puppies WHERE id = 'seed-p-0101' AND breeder_url = 'https://www.teapup.com';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-fox.html'
 WHERE id = 'seed-p-0101' AND breeder_url = 'https://www.teapup.com';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:42:41Z', 'system', 'migration 0126', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-axel.html')
  FROM puppies WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND breeder_url = 'https://www.teapup.com/puppy-astro.html';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-axel.html'
 WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND breeder_url = 'https://www.teapup.com/puppy-astro.html';
