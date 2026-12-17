-- Alex, 2026-12-16. Fills the link to each puppy's own page on its breeder's website for five available
-- puppies whose breeder has a website and whose link was empty. Generated 2026-12-17T02:12:11Z.
-- Each puppy was matched on the breeder's page by name and sex, with color, price or litter date agreeing,
-- and each page shows the puppy as available. Puppies with a sex conflict, a sold label, no page of their own
-- or no listing on the breeder's site were left empty.
-- Every write is guarded on the link still being empty, so a second run changes nothing.
-- The publish marker goes first, guarded on the first puppy still having no link.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-17T02:12:11Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = '01M69GH6VA5Q0HGQEJX2QW2E74' AND COALESCE(breeder_url,'') = '');

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-17T02:12:11Z', 'system', 'migration 0120', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.sweetpuppypaws.net/puppy-samuel.html')
  FROM puppies WHERE id = '01M69GH6VA5Q0HGQEJX2QW2E74' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.sweetpuppypaws.net/puppy-samuel.html'
 WHERE id = '01M69GH6VA5Q0HGQEJX2QW2E74' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-17T02:12:11Z', 'system', 'migration 0120', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.kingdomfamilycompanions.com/product-page/lacey')
  FROM puppies WHERE id = '01M8C6968WEACBNEG8YQ3HDBWG' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.kingdomfamilycompanions.com/product-page/lacey'
 WHERE id = '01M8C6968WEACBNEG8YQ3HDBWG' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-17T02:12:11Z', 'system', 'migration 0120', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.kingdomfamilycompanions.com/product-page/wiggins')
  FROM puppies WHERE id = '01M9EKPQV7RNJ108046QJZV06F' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.kingdomfamilycompanions.com/product-page/wiggins'
 WHERE id = '01M9EKPQV7RNJ108046QJZV06F' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-17T02:12:11Z', 'system', 'migration 0120', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.boxerblessings.org/crew')
  FROM puppies WHERE id = '01M9TJW722916MQ8B1Z00J7DP5' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.boxerblessings.org/crew'
 WHERE id = '01M9TJW722916MQ8B1Z00J7DP5' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-17T02:12:11Z', 'system', 'migration 0120', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.boxerblessings.org/prince')
  FROM puppies WHERE id = '01M9TK89KW5J5QE6W1NSGQFWGC' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.boxerblessings.org/prince'
 WHERE id = '01M9TK89KW5J5QE6W1NSGQFWGC' AND COALESCE(breeder_url,'') = '';
