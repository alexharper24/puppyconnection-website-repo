-- 0112 Kennel states (2026-12-11). Alex asked that every kennel's state read accurately, so its
-- puppies show on the right state page. The generator reads two-letter codes and full names, and
-- these two profiles held neither:
--   Textilepoms had state 'St. Louis' and city 'St. Louis Missouri', so its puppies sat on no state
--   page. Its own profile city names Missouri.
--   Snow Meadow Goldens had state 'Ma' with city Pittsfield, and its profile places it in the
--   Berkshires, so it is Massachusetts written as MA.
-- County Line Kennel has no town or state on any record and is left for Amber.
-- Safe to run twice: every write is guarded on the old value, and the publish marker comes first,
-- guarded the same way.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-11T01:23:07Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM breeder_profiles WHERE breeder_id = '01M7WG3E4E60Q5CH418X8PSZC8' AND state = 'St. Louis');

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-11T01:23:07Z', 'operator', 'claude', 'profile.state.fix', 'breeder', '01M7WG3E4E60Q5CH418X8PSZC8',
    json_object('city', city, 'state', state),
    json_object('city', 'St. Louis', 'state', 'MO', 'why', 'state field held the city, asked for by Alex 2026-12-10')
  FROM breeder_profiles WHERE breeder_id = '01M7WG3E4E60Q5CH418X8PSZC8' AND state = 'St. Louis';
UPDATE breeder_profiles SET city = 'St. Louis', state = 'MO', updated_at = '2026-12-11T01:23:07Z', version = version + 1
  WHERE breeder_id = '01M7WG3E4E60Q5CH418X8PSZC8' AND state = 'St. Louis';

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-11T01:23:07Z', 'operator', 'claude', 'profile.state.fix', 'breeder', '01M818FY97CXZGTAKYNPCBNHDR',
    json_object('state', state),
    json_object('state', 'MA', 'why', 'two-letter code, asked for by Alex 2026-12-10')
  FROM breeder_profiles WHERE breeder_id = '01M818FY97CXZGTAKYNPCBNHDR' AND state = 'Ma';
UPDATE breeder_profiles SET state = 'MA', updated_at = '2026-12-11T01:23:07Z', version = version + 1
  WHERE breeder_id = '01M818FY97CXZGTAKYNPCBNHDR' AND state = 'Ma';
