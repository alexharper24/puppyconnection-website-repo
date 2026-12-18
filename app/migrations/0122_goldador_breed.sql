-- 0122 Goldador breed page (2026-12-17). Mary (staff) is about to list Sweet Puppy Paws' Goldador, and Alex asked for
-- the breed page first, modeled on the Basenji (0118). The Goldador row (breed-goldador, migration 0081) had no guide,
-- colors or coats, so the breed was offered in the portal but had no page until a puppy went live. This writes:
--   guide   the breed's about text, which the admin's Breeds screen edits and which lists the breed on the site
--           (generate.mjs listedBreeds) before its first puppy is live. The Goldador is a Golden Retriever and
--           Labrador Retriever cross with no AKC breed page or standard, so the facts come from the parent breeds'
--           AKC pages and standards, read 2026-12-17.
--   colors  left empty on purpose. No standard sets the Goldador's colors, so there is no list to suggest. coats too.
-- Safe to run twice: each write is guarded on the guide still being empty, and the publish marker comes first,
-- guarded the same way.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-18T01:16:35Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM breeds WHERE id = 'breed-goldador' AND (guide IS NULL OR guide = ''));

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-18T01:16:35Z', 'operator', 'claude', 'breed.update', 'breed', 'breed-goldador',
    json_object('name', name, 'guide_chars', 0, 'colors', colors),
    json_object('name', name, 'guide_chars', 762, 'colors', colors, 'why', 'Goldador breed page before Mary lists Sweet Puppy Paws'' Goldador, asked for by Alex 2026-12-17')
  FROM breeds WHERE id = 'breed-goldador' AND (guide IS NULL OR guide = '');

UPDATE breeds SET guide = 'The Goldador is a cross between a Golden Retriever and a Labrador Retriever, two of America''s most popular dog breeds. AKC has no breed page or standard for the Goldador, so its size comes from its parents. Under their AKC standards, grown Golden Retrievers and Labs stand 21½ to 24½ inches at the shoulder and weigh 55 to 80 pounds, and AKC gives the Golden a life expectancy of 10 to 12 years and the Lab 11 to 13 years.

Both parent breeds have a dense double coat, and AKC says Goldens shed heavily, so a Goldador needs regular brushing. AKC describes Labs as friendly and outgoing and Goldens as eager to please and easy to train. Ask the breeder for both parents'' hip, elbow and eye results and the heart and DNA tests their own breeds call for.

{{count}}', guide_updated_at = '2026-12-18T01:16:35Z'
  WHERE id = 'breed-goldador' AND (guide IS NULL OR guide = '');
