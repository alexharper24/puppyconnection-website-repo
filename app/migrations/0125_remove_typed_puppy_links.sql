-- Alex, 2026-12-19. Mary had typed the link to each puppy's own page into the end of its description, before the
-- link field was easy to find. Each of these puppies now carries that link in its own field, which shows families a
-- button to the breeder's page, so the typed sentence comes out of the description. Nothing else in the text changes.
-- Generated 2026-12-19T16:26:21Z. Every write is guarded on the sentence still being there, so a second run changes nothing.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-19T16:26:21Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = '01MA50T4VMFC6XXJXG4BKESGBZ' AND instr(description, 'Contact us at sweetpuppypaws.net/puppy-adira for more information!') > 0);

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Contact us at sweetpuppypaws.net/puppy-adira for more information!', ''))
  FROM puppies WHERE id = '01MA50T4VMFC6XXJXG4BKESGBZ' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-adira for more information!') > 0;
UPDATE puppies SET description = replace(description, ' Contact us at sweetpuppypaws.net/puppy-adira for more information!', ''), version = version + 1
 WHERE id = '01MA50T4VMFC6XXJXG4BKESGBZ' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-adira for more information!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Contact us at sweetpuppypaws.net/puppy-mabel for more information!', ''))
  FROM puppies WHERE id = '01MA565BYPETE6CFGSXQWF4KZY' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-mabel for more information!') > 0;
UPDATE puppies SET description = replace(description, ' Contact us at sweetpuppypaws.net/puppy-mabel for more information!', ''), version = version + 1
 WHERE id = '01MA565BYPETE6CFGSXQWF4KZY' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-mabel for more information!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Contact us at sweetpuppypaws.net/puppy-mowgli for more information!', ''))
  FROM puppies WHERE id = '01MA565BYP0A7ZQMEEVRT2507F' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-mowgli for more information!') > 0;
UPDATE puppies SET description = replace(description, ' Contact us at sweetpuppypaws.net/puppy-mowgli for more information!', ''), version = version + 1
 WHERE id = '01MA565BYP0A7ZQMEEVRT2507F' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-mowgli for more information!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Contact us at sweetpuppypaws.net/puppy-claudia for more information!', ''))
  FROM puppies WHERE id = '01MA56PN8M0AC7XQKYMFX1SR6K' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-claudia for more information!') > 0;
UPDATE puppies SET description = replace(description, ' Contact us at sweetpuppypaws.net/puppy-claudia for more information!', ''), version = version + 1
 WHERE id = '01MA56PN8M0AC7XQKYMFX1SR6K' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-claudia for more information!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Contact us at sweetpuppypaws.net/puppy-cooper for more information!', ''))
  FROM puppies WHERE id = '01MA56PN8M5Q475DZ09N2ZGJZM' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-cooper for more information!') > 0;
UPDATE puppies SET description = replace(description, ' Contact us at sweetpuppypaws.net/puppy-cooper for more information!', ''), version = version + 1
 WHERE id = '01MA56PN8M5Q475DZ09N2ZGJZM' AND instr(description, ' Contact us at sweetpuppypaws.net/puppy-cooper for more information!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Check out our website, teapup.com/puppy-jonah!', ''))
  FROM puppies WHERE id = '01MA4XDE6PMGEEZHFCVTTVRNRP' AND instr(description, ' Check out our website, teapup.com/puppy-jonah!') > 0;
UPDATE puppies SET description = replace(description, ' Check out our website, teapup.com/puppy-jonah!', ''), version = version + 1
 WHERE id = '01MA4XDE6PMGEEZHFCVTTVRNRP' AND instr(description, ' Check out our website, teapup.com/puppy-jonah!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Contact us at teapup.com/puppy-denver for more information!', ''))
  FROM puppies WHERE id = '01MA4Y6BBNHWC9M86X8HT774MY' AND instr(description, ' Contact us at teapup.com/puppy-denver for more information!') > 0;
UPDATE puppies SET description = replace(description, ' Contact us at teapup.com/puppy-denver for more information!', ''), version = version + 1
 WHERE id = '01MA4Y6BBNHWC9M86X8HT774MY' AND instr(description, ' Contact us at teapup.com/puppy-denver for more information!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Contact us at teapup.com/puppy-dawson for more information!', ''))
  FROM puppies WHERE id = '01MA4Y6BBNT0YZSRFARZV13RWE' AND instr(description, ' Contact us at teapup.com/puppy-dawson for more information!') > 0;
UPDATE puppies SET description = replace(description, ' Contact us at teapup.com/puppy-dawson for more information!', ''), version = version + 1
 WHERE id = '01MA4Y6BBNT0YZSRFARZV13RWE' AND instr(description, ' Contact us at teapup.com/puppy-dawson for more information!') > 0;

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
SELECT '2026-12-19T16:26:21Z', 'system', 'migration 0125', 'puppy.update', 'puppy', id,
       json_object('description', description), json_object('description', replace(description, ' Check out our website, teapup.com/puppy-kay!', ''))
  FROM puppies WHERE id = '01MA4Z03HNJF5JP7TYVADD25R9' AND instr(description, ' Check out our website, teapup.com/puppy-kay!') > 0;
UPDATE puppies SET description = replace(description, ' Check out our website, teapup.com/puppy-kay!', ''), version = version + 1
 WHERE id = '01MA4Z03HNJF5JP7TYVADD25R9' AND instr(description, ' Check out our website, teapup.com/puppy-kay!') > 0;
