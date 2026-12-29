-- Alex, 2026-12-29. Teapup, Sweet Puppy Paws and Bless Your Paws take an application before any payment, so
-- a listing of theirs shows what the deposit is and sends the family to that application on the breeder's own
-- site, which then takes them to the puppy's page there to pay. apply_url holds the application's address. The
-- breeder's website editor sends it (lib/autolist.js), and a puppy that has one never shows a Reserve button.
-- public_puppies carries it to the site build, and the views that read it are made again in the same shape as
-- schema.sql, which already carries all of this for a new database.
-- Bless Your Paws has no automated listing key yet, so the one puppy it has available is filled in here.
-- This runs once. A second run stops on "duplicate column name: apply_url" and changes nothing.
ALTER TABLE puppies ADD COLUMN apply_url TEXT;

DROP VIEW IF EXISTS public_documents;
DROP VIEW IF EXISTS public_parents;
DROP VIEW IF EXISTS public_litters;
DROP VIEW IF EXISTS public_puppies;
CREATE VIEW public_puppies AS
SELECT pu.id, pu.breeder_id, pu.litter_id, pu.slug, pu.name, pu.sex, pu.color,
       pu.price_cents, pu.deposit_cents, pu.description, pu.breeder_url, pu.includes_json,
       pu.hypoallergenic, pu.availability, pu.published_at, pu.expires_at,
       pu.legacy_slug, pu.coat,
       pu.registry, pu.markings, pu.health_notes, pu.vaccinations, pu.deworming, pu.disclosures, pu.deposit_url,
       pu.placed_at, pu.socialization, pu.apply_url
FROM puppies pu JOIN public_breeders pb ON pb.breeder_id = pu.breeder_id
WHERE pu.publication_state = 'published'
  AND pu.payment_state IN ('paid','comped')
  AND pu.operator_hold = 0
  AND (pu.expires_at IS NULL OR pu.expires_at > strftime('%Y-%m-%dT%H:%M:%SZ','now'));
CREATE VIEW public_litters AS
SELECT l.id, l.breeder_id, l.breed_id, l.born_on, l.ready_on, l.mom_weight_lb,
       l.dad_weight_lb, l.description, l.mom_id, l.dad_id
FROM litters l
WHERE l.archived_at IS NULL
  AND EXISTS (SELECT 1 FROM public_puppies pp WHERE pp.litter_id = l.id);
CREATE VIEW public_parents AS
SELECT d.id, d.breeder_id, d.sex, d.name, d.breed, d.registry, d.registration, d.health_tests_json,
       d.health_other, d.pedigree, d.photo_key, d.photo_width, d.photo_height, d.focus_x, d.focus_y
FROM parent_dogs d
WHERE d.id IN (SELECT mom_id FROM public_litters UNION SELECT dad_id FROM public_litters);
CREATE VIEW public_documents AS
SELECT doc.id, doc.puppy_id, doc.parent_id, doc.kind, doc.title, doc.content_type, doc.r2_key
FROM documents doc
WHERE doc.visibility = 'public' AND doc.r2_key LIKE 'docs/%'
  AND (doc.puppy_id IN (SELECT id FROM public_puppies) OR doc.parent_id IN (SELECT id FROM public_parents));

UPDATE site_state SET dirty = 1 WHERE EXISTS (SELECT 1 FROM puppies WHERE id = 'seed-p-0054' AND apply_url IS NULL);
UPDATE puppies SET apply_url = 'https://blessyourpawspuppies.com/apply?puppy=Caleb', updated_at = '2026-12-29T16:14:13Z', version = version + 1
 WHERE id = 'seed-p-0054' AND name = 'Caleb' AND breeder_id = 'seed-blessyourpawspuppies' AND apply_url IS NULL;
