-- Alex, 2026-12-19. Teapup and Sweet Puppy Paws ask families to apply on their own site, so each available
-- puppy of theirs with no link gets the link to its own page there. Generated 2026-12-19T16:22:15Z.
-- Each puppy was matched on its breeder's page by name, with sex, price and birth date all agreeing, and each page
-- shows the puppy available with its Apply button (checked 2026-12-19). Andre, Emerald, Fox and Axel already carry a
-- link the kennel set, so they are left as they are.
-- Every write is guarded on the link still being empty, so a second run changes nothing.
-- The publish marker goes first, guarded on the first puppy still having no link.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-19T16:22:15Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = '01MA50T4VMFC6XXJXG4BKESGBZ' AND COALESCE(breeder_url,'') = '');

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.sweetpuppypaws.net/puppy-adira.html')
  FROM puppies WHERE id = '01MA50T4VMFC6XXJXG4BKESGBZ' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.sweetpuppypaws.net/puppy-adira.html'
 WHERE id = '01MA50T4VMFC6XXJXG4BKESGBZ' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.sweetpuppypaws.net/puppy-claudia.html')
  FROM puppies WHERE id = '01MA56PN8M0AC7XQKYMFX1SR6K' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.sweetpuppypaws.net/puppy-claudia.html'
 WHERE id = '01MA56PN8M0AC7XQKYMFX1SR6K' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.sweetpuppypaws.net/puppy-cooper.html')
  FROM puppies WHERE id = '01MA56PN8M5Q475DZ09N2ZGJZM' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.sweetpuppypaws.net/puppy-cooper.html'
 WHERE id = '01MA56PN8M5Q475DZ09N2ZGJZM' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.sweetpuppypaws.net/puppy-mabel.html')
  FROM puppies WHERE id = '01MA565BYPETE6CFGSXQWF4KZY' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.sweetpuppypaws.net/puppy-mabel.html'
 WHERE id = '01MA565BYPETE6CFGSXQWF4KZY' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.sweetpuppypaws.net/puppy-mowgli.html')
  FROM puppies WHERE id = '01MA565BYP0A7ZQMEEVRT2507F' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.sweetpuppypaws.net/puppy-mowgli.html'
 WHERE id = '01MA565BYP0A7ZQMEEVRT2507F' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-dawson.html')
  FROM puppies WHERE id = '01MA4Y6BBNT0YZSRFARZV13RWE' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-dawson.html'
 WHERE id = '01MA4Y6BBNT0YZSRFARZV13RWE' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-denver.html')
  FROM puppies WHERE id = '01MA4Y6BBNHWC9M86X8HT774MY' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-denver.html'
 WHERE id = '01MA4Y6BBNHWC9M86X8HT774MY' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-jonah.html')
  FROM puppies WHERE id = '01MA4XDE6PMGEEZHFCVTTVRNRP' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-jonah.html'
 WHERE id = '01MA4XDE6PMGEEZHFCVTTVRNRP' AND COALESCE(breeder_url,'') = '';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:22:15Z', 'system', 'migration 0124', 'puppy.update', 'puppy', id,
       json_object('breeder_url', breeder_url), json_object('breeder_url', 'https://www.teapup.com/puppy-kay.html')
  FROM puppies WHERE id = '01MA4Z03HNJF5JP7TYVADD25R9' AND COALESCE(breeder_url,'') = '';
UPDATE puppies SET breeder_url = 'https://www.teapup.com/puppy-kay.html'
 WHERE id = '01MA4Z03HNJF5JP7TYVADD25R9' AND COALESCE(breeder_url,'') = '';
