-- 0118 Basenji breed page (2026-12-16). A breeder posts a Basenji litter on December 16, 2026, and Alex asked for the
-- breed page to be ready first. The Basenji row (breed-basenji, migration 0081) had no guide, colors or coats, so the
-- breed was offered in the portal but had no page until a puppy went live. This writes:
--   guide   the breed's about text, which the admin's Breeds screen edits and which lists the breed on the site
--           (generate.mjs listedBreeds) before its first puppy is live. Facts from the AKC breed page and standard
--           and the Basenji Club of America, read 2026-12-15.
--   colors  the four colors of the AKC standard ("Chestnut red; pure black; tricolor ... or brindle, all with white
--           feet, chest and tail tip"), as suggestions in the puppy form. The breed has one coat, so coats stays empty.
-- Safe to run twice: each write is guarded on the field still being empty, and the publish marker comes first,
-- guarded the same way.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-16T03:10:37Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM breeds WHERE id = 'breed-basenji' AND (guide IS NULL OR guide = ''));

INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-16T03:10:37Z', 'operator', 'claude', 'breed.update', 'breed', 'breed-basenji',
    json_object('name', name, 'guide_chars', 0, 'colors', colors),
    json_object('name', name, 'guide_chars', 568, 'colors', 'Red and white, Black and white, Tricolor, Brindle and white', 'why', 'Basenji breed page before the first litter, asked for by Alex 2026-12-15')
  FROM breeds WHERE id = 'breed-basenji' AND (guide IS NULL OR guide = '');

UPDATE breeds SET guide = 'The Basenji is a small, short-coated hound in the AKC Hound Group, with small upright ears and a tail curled over its back. The breed standard puts the ideal male at 17 inches and about 24 pounds and the ideal female at 16 inches and about 22 pounds, and AKC gives a life expectancy of 13 to 14 years.

Basenjis are known for not barking. The standard says the breed should not bark but is not mute, and the Basenji Club of America describes a yodel in its place. The short, fine coat needs little grooming, and AKC says Basenjis groom themselves like cats.

{{count}}', guide_updated_at = '2026-12-16T03:10:37Z'
  WHERE id = 'breed-basenji' AND (guide IS NULL OR guide = '');

UPDATE breeds SET colors = 'Red and white, Black and white, Tricolor, Brindle and white'
  WHERE id = 'breed-basenji' AND colors IS NULL;
