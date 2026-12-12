-- 0114 Puppy addresses (2026-12-12). Amber found a link reading Aurora that opened Ainsley's page,
-- because Duplicate saved the copy's address as aurora-copy-... and a rename never changed it. From
-- this release an address follows the name (lib/store.js puppySlugStmts). This moves the 50
-- published puppies whose address names another puppy, or a placeholder such as Girl 1, to one that
-- names them, and keeps each old address in puppy_old_slugs so the build forwards it with a 301.
-- Written by app/dev/make-puppy-address-migration.mjs from the production puppies read 2026-12-12T03:07:24Z.
-- Needs migrations/0113. Safe to run twice: every write is guarded on the old slug, and the publish
-- marker comes first, guarded the same way.
UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, '2026-12-12T03:07:24Z'), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = '01M97F5SWG7748B52WBN4515G8' AND slug = 'ace-copy-miniature-dachshund-4515g8');
-- Apollo: ace-copy-miniature-dachshund-4515g8 to apollo-miniature-dachshund-4515g8
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'apollo-miniature-dachshund-4515g8', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M97F5SWG7748B52WBN4515G8' AND slug = 'ace-copy-miniature-dachshund-4515g8';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M97F5SWG7748B52WBN4515G8' AND slug = 'ace-copy-miniature-dachshund-4515g8';
UPDATE puppies SET slug = 'apollo-miniature-dachshund-4515g8' WHERE id = '01M97F5SWG7748B52WBN4515G8' AND slug = 'ace-copy-miniature-dachshund-4515g8';
-- Reese: ace-copy-pomeranian-hy39yx to reese-pomeranian-hy39yx
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'reese-pomeranian-hy39yx', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M9M0EE4DAFNBPYZRK6HY39YX' AND slug = 'ace-copy-pomeranian-hy39yx';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M9M0EE4DAFNBPYZRK6HY39YX' AND slug = 'ace-copy-pomeranian-hy39yx';
UPDATE puppies SET slug = 'reese-pomeranian-hy39yx' WHERE id = '01M9M0EE4DAFNBPYZRK6HY39YX' AND slug = 'ace-copy-pomeranian-hy39yx';
-- Ace: ainsley-copy-miniature-dachshund-87fap4 to ace-miniature-dachshund-87fap4
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'ace-miniature-dachshund-87fap4', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M97EZCKDVSX5DH5EBC87FAP4' AND slug = 'ainsley-copy-miniature-dachshund-87fap4';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M97EZCKDVSX5DH5EBC87FAP4' AND slug = 'ainsley-copy-miniature-dachshund-87fap4';
UPDATE puppies SET slug = 'ace-miniature-dachshund-87fap4' WHERE id = '01M97EZCKDVSX5DH5EBC87FAP4' AND slug = 'ainsley-copy-miniature-dachshund-87fap4';
-- Ainsley: aurora-copy-miniature-dachshund-ezeh2h to ainsley-miniature-dachshund-ezeh2h
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'ainsley-miniature-dachshund-ezeh2h', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M97EPH7SMBYP29R0DMEZEH2H' AND slug = 'aurora-copy-miniature-dachshund-ezeh2h';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M97EPH7SMBYP29R0DMEZEH2H' AND slug = 'aurora-copy-miniature-dachshund-ezeh2h';
UPDATE puppies SET slug = 'ainsley-miniature-dachshund-ezeh2h' WHERE id = '01M97EPH7SMBYP29R0DMEZEH2H' AND slug = 'aurora-copy-miniature-dachshund-ezeh2h';
-- Aurora: ava-copy-miniature-dachshund-vz27vp to aurora-miniature-dachshund-vz27vp
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'aurora-miniature-dachshund-vz27vp', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M97EH3DQW2CBXAZY99VZ27VP' AND slug = 'ava-copy-miniature-dachshund-vz27vp';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M97EH3DQW2CBXAZY99VZ27VP' AND slug = 'ava-copy-miniature-dachshund-vz27vp';
UPDATE puppies SET slug = 'aurora-miniature-dachshund-vz27vp' WHERE id = '01M97EH3DQW2CBXAZY99VZ27VP' AND slug = 'ava-copy-miniature-dachshund-vz27vp';
-- Ginger: blue-star-copy-standard-poodle-1dn1dt to ginger-standard-poodle-1dn1dt
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'ginger-standard-poodle-1dn1dt', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7401E9K8484X300KH1DN1DT' AND slug = 'blue-star-copy-standard-poodle-1dn1dt';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7401E9K8484X300KH1DN1DT' AND slug = 'blue-star-copy-standard-poodle-1dn1dt';
UPDATE puppies SET slug = 'ginger-standard-poodle-1dn1dt' WHERE id = '01M7401E9K8484X300KH1DN1DT' AND slug = 'blue-star-copy-standard-poodle-1dn1dt';
-- Sammy: blue-star-standard-poodle-43t9tm to sammy-standard-poodle-43t9tm
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'sammy-standard-poodle-43t9tm', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M73ZBRCH7XWK1MYPN443T9TM' AND slug = 'blue-star-standard-poodle-43t9tm';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M73ZBRCH7XWK1MYPN443T9TM' AND slug = 'blue-star-standard-poodle-43t9tm';
UPDATE puppies SET slug = 'sammy-standard-poodle-43t9tm' WHERE id = '01M73ZBRCH7XWK1MYPN443T9TM' AND slug = 'blue-star-standard-poodle-43t9tm';
-- Axel: boy-1-cavapoo-er716c to axel-cavapoo-er716c
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'axel-cavapoo-er716c', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND slug = 'boy-1-cavapoo-er716c';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND slug = 'boy-1-cavapoo-er716c';
UPDATE puppies SET slug = 'axel-cavapoo-er716c' WHERE id = '01M7NC5NYXHN57VVCN2KER716C' AND slug = 'boy-1-cavapoo-er716c';
-- Duncan: boy-1-great-dane-3aq3ts to duncan-great-dane-3aq3ts
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'duncan-great-dane-3aq3ts', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M76F75JR1X36GS1CR83AQ3TS' AND slug = 'boy-1-great-dane-3aq3ts';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M76F75JR1X36GS1CR83AQ3TS' AND slug = 'boy-1-great-dane-3aq3ts';
UPDATE puppies SET slug = 'duncan-great-dane-3aq3ts' WHERE id = '01M76F75JR1X36GS1CR83AQ3TS' AND slug = 'boy-1-great-dane-3aq3ts';
-- King: boy-1-labrador-retriever-2ymmd2 to king-labrador-retriever-2ymmd2
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'king-labrador-retriever-2ymmd2', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NV8W5AHAZ0A9GP5N2YMMD2' AND slug = 'boy-1-labrador-retriever-2ymmd2';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NV8W5AHAZ0A9GP5N2YMMD2' AND slug = 'boy-1-labrador-retriever-2ymmd2';
UPDATE puppies SET slug = 'king-labrador-retriever-2ymmd2' WHERE id = '01M7NV8W5AHAZ0A9GP5N2YMMD2' AND slug = 'boy-1-labrador-retriever-2ymmd2';
-- Lasting: boy-1-pomeranian-kjf8v1 to lasting-pomeranian-kjf8v1
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'lasting-pomeranian-kjf8v1', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7XB5MARR0T0SC9866KJF8V1' AND slug = 'boy-1-pomeranian-kjf8v1';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7XB5MARR0T0SC9866KJF8V1' AND slug = 'boy-1-pomeranian-kjf8v1';
UPDATE puppies SET slug = 'lasting-pomeranian-kjf8v1' WHERE id = '01M7XB5MARR0T0SC9866KJF8V1' AND slug = 'boy-1-pomeranian-kjf8v1';
-- Lurex: boy-2-pomeranian-m8r9dj to lurex-pomeranian-m8r9dj
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'lurex-pomeranian-m8r9dj', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7XB5MARBTYM2QJX8VM8R9DJ' AND slug = 'boy-2-pomeranian-m8r9dj';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7XB5MARBTYM2QJX8VM8R9DJ' AND slug = 'boy-2-pomeranian-m8r9dj';
UPDATE puppies SET slug = 'lurex-pomeranian-m8r9dj' WHERE id = '01M7XB5MARBTYM2QJX8VM8R9DJ' AND slug = 'boy-2-pomeranian-m8r9dj';
-- Chelsea: chupa-copy-yorkshire-terrier-vsk8y9 to chelsea-yorkshire-terrier-vsk8y9
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'chelsea-yorkshire-terrier-vsk8y9', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M85HRTY6WVBE7WQZ0ZVSK8Y9' AND slug = 'chupa-copy-yorkshire-terrier-vsk8y9';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M85HRTY6WVBE7WQZ0ZVSK8Y9' AND slug = 'chupa-copy-yorkshire-terrier-vsk8y9';
UPDATE puppies SET slug = 'chelsea-yorkshire-terrier-vsk8y9' WHERE id = '01M85HRTY6WVBE7WQZ0ZVSK8Y9' AND slug = 'chupa-copy-yorkshire-terrier-vsk8y9';
-- Rory: copy-of-bella-cavapoo to rory-cavapoo-p-0075
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'rory-cavapoo-p-0075', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = 'seed-p-0075' AND slug = 'copy-of-bella-cavapoo';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = 'seed-p-0075' AND slug = 'copy-of-bella-cavapoo';
UPDATE puppies SET slug = 'rory-cavapoo-p-0075' WHERE id = 'seed-p-0075' AND slug = 'copy-of-bella-cavapoo';
-- Dodger: dakota-copy-miniature-schnauzer-8ve23c to dodger-miniature-schnauzer-8ve23c
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'dodger-miniature-schnauzer-8ve23c', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WE7QBBXJWS1AX8C78VE23C' AND slug = 'dakota-copy-miniature-schnauzer-8ve23c';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WE7QBBXJWS1AX8C78VE23C' AND slug = 'dakota-copy-miniature-schnauzer-8ve23c';
UPDATE puppies SET slug = 'dodger-miniature-schnauzer-8ve23c' WHERE id = '01M6WE7QBBXJWS1AX8C78VE23C' AND slug = 'dakota-copy-miniature-schnauzer-8ve23c';
-- Denver: dakota-copy-miniature-schnauzer-byqb6r to denver-miniature-schnauzer-byqb6r
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'denver-miniature-schnauzer-byqb6r', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WA7T4VQJV37XCYKHBYQB6R' AND slug = 'dakota-copy-miniature-schnauzer-byqb6r';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WA7T4VQJV37XCYKHBYQB6R' AND slug = 'dakota-copy-miniature-schnauzer-byqb6r';
UPDATE puppies SET slug = 'denver-miniature-schnauzer-byqb6r' WHERE id = '01M6WA7T4VQJV37XCYKHBYQB6R' AND slug = 'dakota-copy-miniature-schnauzer-byqb6r';
-- Dakota: delani-copy-miniature-schnauzer-w1wx5w to dakota-miniature-schnauzer-w1wx5w
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'dakota-miniature-schnauzer-w1wx5w', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6W9Y67YMPKQX1PEAHW1WX5W' AND slug = 'delani-copy-miniature-schnauzer-w1wx5w';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6W9Y67YMPKQX1PEAHW1WX5W' AND slug = 'delani-copy-miniature-schnauzer-w1wx5w';
UPDATE puppies SET slug = 'dakota-miniature-schnauzer-w1wx5w' WHERE id = '01M6W9Y67YMPKQX1PEAHW1WX5W' AND slug = 'delani-copy-miniature-schnauzer-w1wx5w';
-- Denali: delani-miniature-schnauzer-e82q8f to denali-miniature-schnauzer-e82q8f
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'denali-miniature-schnauzer-e82q8f', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6W9TWK0RJBT67P326E82Q8F' AND slug = 'delani-miniature-schnauzer-e82q8f';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6W9TWK0RJBT67P326E82Q8F' AND slug = 'delani-miniature-schnauzer-e82q8f';
UPDATE puppies SET slug = 'denali-miniature-schnauzer-e82q8f' WHERE id = '01M6W9TWK0RJBT67P326E82Q8F' AND slug = 'delani-miniature-schnauzer-e82q8f';
-- Lenny: denny-mini-goldendoodle-y8z240 to lenny-mini-goldendoodle-y8z240
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'lenny-mini-goldendoodle-y8z240', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7K7KV490T8CXC3CKVY8Z240' AND slug = 'denny-mini-goldendoodle-y8z240';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7K7KV490T8CXC3CKVY8Z240' AND slug = 'denny-mini-goldendoodle-y8z240';
UPDATE puppies SET slug = 'lenny-mini-goldendoodle-y8z240' WHERE id = '01M7K7KV490T8CXC3CKVY8Z240' AND slug = 'denny-mini-goldendoodle-y8z240';
-- Diamond: denver-copy-miniature-schnauzer-xjwm7p to diamond-miniature-schnauzer-xjwm7p
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'diamond-miniature-schnauzer-xjwm7p', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WE159E7RDC2Y6Z4FXJWM7P' AND slug = 'denver-copy-miniature-schnauzer-xjwm7p';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WE159E7RDC2Y6Z4FXJWM7P' AND slug = 'denver-copy-miniature-schnauzer-xjwm7p';
UPDATE puppies SET slug = 'diamond-miniature-schnauzer-xjwm7p' WHERE id = '01M6WE159E7RDC2Y6Z4FXJWM7P' AND slug = 'denver-copy-miniature-schnauzer-xjwm7p';
-- Durango: dodger-copy-miniature-schnauzer-adsfag to durango-miniature-schnauzer-adsfag
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'durango-miniature-schnauzer-adsfag', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WED50ZFB2Q0G9PC3ADSFAG' AND slug = 'dodger-copy-miniature-schnauzer-adsfag';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WED50ZFB2Q0G9PC3ADSFAG' AND slug = 'dodger-copy-miniature-schnauzer-adsfag';
UPDATE puppies SET slug = 'durango-miniature-schnauzer-adsfag' WHERE id = '01M6WED50ZFB2Q0G9PC3ADSFAG' AND slug = 'dodger-copy-miniature-schnauzer-adsfag';
-- Eeyore: eyesore-pembroke-welsh-corgi-fmrgk8 to eeyore-pembroke-welsh-corgi-fmrgk8
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'eeyore-pembroke-welsh-corgi-fmrgk8', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7D7JNRASHT5XY1KQ9FMRGK8' AND slug = 'eyesore-pembroke-welsh-corgi-fmrgk8';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7D7JNRASHT5XY1KQ9FMRGK8' AND slug = 'eyesore-pembroke-welsh-corgi-fmrgk8';
UPDATE puppies SET slug = 'eeyore-pembroke-welsh-corgi-fmrgk8' WHERE id = '01M7D7JNRASHT5XY1KQ9FMRGK8' AND slug = 'eyesore-pembroke-welsh-corgi-fmrgk8';
-- Clarence: george-copy-cavalier-king-charles-spaniel-n3p58p to clarence-cavalier-king-charles-spaniel-n3p58p
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'clarence-cavalier-king-charles-spaniel-n3p58p', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M8JRF0JQY3CCPN0ZR6N3P58P' AND slug = 'george-copy-cavalier-king-charles-spaniel-n3p58p';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M8JRF0JQY3CCPN0ZR6N3P58P' AND slug = 'george-copy-cavalier-king-charles-spaniel-n3p58p';
UPDATE puppies SET slug = 'clarence-cavalier-king-charles-spaniel-n3p58p' WHERE id = '01M8JRF0JQY3CCPN0ZR6N3P58P' AND slug = 'george-copy-cavalier-king-charles-spaniel-n3p58p';
-- Aurora: girl-1-cavapoo-1bb34j to aurora-cavapoo-1bb34j
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'aurora-cavapoo-1bb34j', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NC5NYXGNKSTK2C071BB34J' AND slug = 'girl-1-cavapoo-1bb34j';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NC5NYXGNKSTK2C071BB34J' AND slug = 'girl-1-cavapoo-1bb34j';
UPDATE puppies SET slug = 'aurora-cavapoo-1bb34j' WHERE id = '01M7NC5NYXGNKSTK2C071BB34J' AND slug = 'girl-1-cavapoo-1bb34j';
-- Tallulah: girl-1-golden-retriever-dfvwpw to tallulah-golden-retriever-dfvwpw
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'tallulah-golden-retriever-dfvwpw', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NTCBJBW6F5DV6RA3DFVWPW' AND slug = 'girl-1-golden-retriever-dfvwpw';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NTCBJBW6F5DV6RA3DFVWPW' AND slug = 'girl-1-golden-retriever-dfvwpw';
UPDATE puppies SET slug = 'tallulah-golden-retriever-dfvwpw' WHERE id = '01M7NTCBJBW6F5DV6RA3DFVWPW' AND slug = 'girl-1-golden-retriever-dfvwpw';
-- Debbie: girl-1-great-dane-3616h7 to debbie-great-dane-3616h7
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'debbie-great-dane-3616h7', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M76F75JRMFCTTX22KP3616H7' AND slug = 'girl-1-great-dane-3616h7';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M76F75JRMFCTTX22KP3616H7' AND slug = 'girl-1-great-dane-3616h7';
UPDATE puppies SET slug = 'debbie-great-dane-3616h7' WHERE id = '01M76F75JRMFCTTX22KP3616H7' AND slug = 'girl-1-great-dane-3616h7';
-- Queen: girl-1-labrador-retriever-5c14tc to queen-labrador-retriever-5c14tc
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'queen-labrador-retriever-5c14tc', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NV8W5A252YFWQ0ZB5C14TC' AND slug = 'girl-1-labrador-retriever-5c14tc';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NV8W5A252YFWQ0ZB5C14TC' AND slug = 'girl-1-labrador-retriever-5c14tc';
UPDATE puppies SET slug = 'queen-labrador-retriever-5c14tc' WHERE id = '01M7NV8W5A252YFWQ0ZB5C14TC' AND slug = 'girl-1-labrador-retriever-5c14tc';
-- Autumn: girl-1-miniature-schnauzer-7j1ndr to autumn-miniature-schnauzer-7j1ndr
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'autumn-miniature-schnauzer-7j1ndr', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NJG2TSBYAB5DGJMX7J1NDR' AND slug = 'girl-1-miniature-schnauzer-7j1ndr';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NJG2TSBYAB5DGJMX7J1NDR' AND slug = 'girl-1-miniature-schnauzer-7j1ndr';
UPDATE puppies SET slug = 'autumn-miniature-schnauzer-7j1ndr' WHERE id = '01M7NJG2TSBYAB5DGJMX7J1NDR' AND slug = 'girl-1-miniature-schnauzer-7j1ndr';
-- Lace: girl-1-pomeranian-175fdv to lace-pomeranian-175fdv
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'lace-pomeranian-175fdv', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7XB5MARZN2NV7QTEV175FDV' AND slug = 'girl-1-pomeranian-175fdv';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7XB5MARZN2NV7QTEV175FDV' AND slug = 'girl-1-pomeranian-175fdv';
UPDATE puppies SET slug = 'lace-pomeranian-175fdv' WHERE id = '01M7XB5MARZN2NV7QTEV175FDV' AND slug = 'girl-1-pomeranian-175fdv';
-- Twinkle: girl-2-golden-retriever-5y9jr2 to twinkle-golden-retriever-5y9jr2
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'twinkle-golden-retriever-5y9jr2', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NTCBJBBFXTA7BEYC5Y9JR2' AND slug = 'girl-2-golden-retriever-5y9jr2';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NTCBJBBFXTA7BEYC5Y9JR2' AND slug = 'girl-2-golden-retriever-5y9jr2';
UPDATE puppies SET slug = 'twinkle-golden-retriever-5y9jr2' WHERE id = '01M7NTCBJBBFXTA7BEYC5Y9JR2' AND slug = 'girl-2-golden-retriever-5y9jr2';
-- Darcy: girl-2-great-dane-2ktvez to darcy-great-dane-2ktvez
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'darcy-great-dane-2ktvez', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M76F75JRGYMFZJFSZW2KTVEZ' AND slug = 'girl-2-great-dane-2ktvez';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M76F75JRGYMFZJFSZW2KTVEZ' AND slug = 'girl-2-great-dane-2ktvez';
UPDATE puppies SET slug = 'darcy-great-dane-2ktvez' WHERE id = '01M76F75JRGYMFZJFSZW2KTVEZ' AND slug = 'girl-2-great-dane-2ktvez';
-- Winter: girl-2-miniature-schnauzer-r6ez6m to winter-miniature-schnauzer-r6ez6m
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'winter-miniature-schnauzer-r6ez6m', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NJG2TSPT9QE8YFPTR6EZ6M' AND slug = 'girl-2-miniature-schnauzer-r6ez6m';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NJG2TSPT9QE8YFPTR6EZ6M' AND slug = 'girl-2-miniature-schnauzer-r6ez6m';
UPDATE puppies SET slug = 'winter-miniature-schnauzer-r6ez6m' WHERE id = '01M7NJG2TSPT9QE8YFPTR6EZ6M' AND slug = 'girl-2-miniature-schnauzer-r6ez6m';
-- Linen: girl-2-pomeranian-fh9t7q to linen-pomeranian-fh9t7q
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'linen-pomeranian-fh9t7q', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7XB5MARXTT55QSHKMFH9T7Q' AND slug = 'girl-2-pomeranian-fh9t7q';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7XB5MARXTT55QSHKMFH9T7Q' AND slug = 'girl-2-pomeranian-fh9t7q';
UPDATE puppies SET slug = 'linen-pomeranian-fh9t7q' WHERE id = '01M7XB5MARXTT55QSHKMFH9T7Q' AND slug = 'girl-2-pomeranian-fh9t7q';
-- Lustring: girl-3-pomeranian-jm35rg to lustring-pomeranian-jm35rg
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'lustring-pomeranian-jm35rg', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7XB5MARJY6NHK0BHTJM35RG' AND slug = 'girl-3-pomeranian-jm35rg';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7XB5MARJY6NHK0BHTJM35RG' AND slug = 'girl-3-pomeranian-jm35rg';
UPDATE puppies SET slug = 'lustring-pomeranian-jm35rg' WHERE id = '01M7XB5MARJY6NHK0BHTJM35RG' AND slug = 'girl-3-pomeranian-jm35rg';
-- Lana: girl-4-pomeranian-yv00ch to lana-pomeranian-yv00ch
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'lana-pomeranian-yv00ch', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7XB5MAR0NAXAFR66TYV00CH' AND slug = 'girl-4-pomeranian-yv00ch';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7XB5MAR0NAXAFR66TYV00CH' AND slug = 'girl-4-pomeranian-yv00ch';
UPDATE puppies SET slug = 'lana-pomeranian-yv00ch' WHERE id = '01M7XB5MAR0NAXAFR66TYV00CH' AND slug = 'girl-4-pomeranian-yv00ch';
-- Loom: girl-5-pomeranian-gx4hbc to loom-pomeranian-gx4hbc
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'loom-pomeranian-gx4hbc', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7XB5MARQ3SM74GY6CGX4HBC' AND slug = 'girl-5-pomeranian-gx4hbc';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7XB5MARQ3SM74GY6CGX4HBC' AND slug = 'girl-5-pomeranian-gx4hbc';
UPDATE puppies SET slug = 'loom-pomeranian-gx4hbc' WHERE id = '01M7XB5MARQ3SM74GY6CGX4HBC' AND slug = 'girl-5-pomeranian-gx4hbc';
-- Taylor: grant-copy-miniature-dachshund-7tkx3g to taylor-miniature-dachshund-7tkx3g
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'taylor-miniature-dachshund-7tkx3g', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WGPQF2YCM3QFW68M7TKX3G' AND slug = 'grant-copy-miniature-dachshund-7tkx3g';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WGPQF2YCM3QFW68M7TKX3G' AND slug = 'grant-copy-miniature-dachshund-7tkx3g';
UPDATE puppies SET slug = 'taylor-miniature-dachshund-7tkx3g' WHERE id = '01M6WGPQF2YCM3QFW68M7TKX3G' AND slug = 'grant-copy-miniature-dachshund-7tkx3g';
-- Pierce: grant-copy-miniature-dachshund-nhs354 to pierce-miniature-dachshund-nhs354
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'pierce-miniature-dachshund-nhs354', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WGWVRBWYVN3FQNEKNHS354' AND slug = 'grant-copy-miniature-dachshund-nhs354';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WGWVRBWYVN3FQNEKNHS354' AND slug = 'grant-copy-miniature-dachshund-nhs354';
UPDATE puppies SET slug = 'pierce-miniature-dachshund-nhs354' WHERE id = '01M6WGWVRBWYVN3FQNEKNHS354' AND slug = 'grant-copy-miniature-dachshund-nhs354';
-- Washington: kennedy-copy-miniature-dachshund-0e04ht to washington-miniature-dachshund-0e04ht
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'washington-miniature-dachshund-0e04ht', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WG2W2EMK043K94C00E04HT' AND slug = 'kennedy-copy-miniature-dachshund-0e04ht';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WG2W2EMK043K94C00E04HT' AND slug = 'kennedy-copy-miniature-dachshund-0e04ht';
UPDATE puppies SET slug = 'washington-miniature-dachshund-0e04ht' WHERE id = '01M6WG2W2EMK043K94C00E04HT' AND slug = 'kennedy-copy-miniature-dachshund-0e04ht';
-- Ruggles: lacey-copy-golden-retriever-16p4yw to ruggles-golden-retriever-16p4yw
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'ruggles-golden-retriever-16p4yw', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M9EK94W8K492MQZKMZ16P4YW' AND slug = 'lacey-copy-golden-retriever-16p4yw';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M9EK94W8K492MQZKMZ16P4YW' AND slug = 'lacey-copy-golden-retriever-16p4yw';
UPDATE puppies SET slug = 'ruggles-golden-retriever-16p4yw' WHERE id = '01M9EK94W8K492MQZKMZ16P4YW' AND slug = 'lacey-copy-golden-retriever-16p4yw';
-- Laddie: leon-papillon to laddie-papillon-p-0165
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'laddie-papillon-p-0165', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = 'seed-p-0165' AND slug = 'leon-papillon';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = 'seed-p-0165' AND slug = 'leon-papillon';
UPDATE puppies SET slug = 'laddie-papillon-p-0165' WHERE id = 'seed-p-0165' AND slug = 'leon-papillon';
-- Liberty: pearl-bernese-mountain-dog-swhht6 to liberty-bernese-mountain-dog-swhht6
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'liberty-bernese-mountain-dog-swhht6', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M7NTZ9AZXD5FY23AZYSWHHT6' AND slug = 'pearl-bernese-mountain-dog-swhht6';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M7NTZ9AZXD5FY23AZYSWHHT6' AND slug = 'pearl-bernese-mountain-dog-swhht6';
UPDATE puppies SET slug = 'liberty-bernese-mountain-dog-swhht6' WHERE id = '01M7NTZ9AZXD5FY23AZYSWHHT6' AND slug = 'pearl-bernese-mountain-dog-swhht6';
-- Parker: polly-copy-pomeranian-q2ba7d to parker-pomeranian-q2ba7d
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'parker-pomeranian-q2ba7d', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M9KCZ173983NW6QPRTQ2BA7D' AND slug = 'polly-copy-pomeranian-q2ba7d';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M9KCZ173983NW6QPRTQ2BA7D' AND slug = 'polly-copy-pomeranian-q2ba7d';
UPDATE puppies SET slug = 'parker-pomeranian-q2ba7d' WHERE id = '01M9KCZ173983NW6QPRTQ2BA7D' AND slug = 'polly-copy-pomeranian-q2ba7d';
-- Quigley: quigly-shih-tzu to quigley-shih-tzu-p-0229
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'quigley-shih-tzu-p-0229', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = 'seed-p-0229' AND slug = 'quigly-shih-tzu';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = 'seed-p-0229' AND slug = 'quigly-shih-tzu';
UPDATE puppies SET slug = 'quigley-shih-tzu-p-0229' WHERE id = 'seed-p-0229' AND slug = 'quigly-shih-tzu';
-- Pearl: reese-copy-pomeranian-m0d4pt to pearl-pomeranian-m0d4pt
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'pearl-pomeranian-m0d4pt', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M9M0RXZ0E7FSB9Z674M0D4PT' AND slug = 'reese-copy-pomeranian-m0d4pt';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M9M0RXZ0E7FSB9Z674M0D4PT' AND slug = 'reese-copy-pomeranian-m0d4pt';
UPDATE puppies SET slug = 'pearl-pomeranian-m0d4pt' WHERE id = '01M9M0RXZ0E7FSB9Z674M0D4PT' AND slug = 'reese-copy-pomeranian-m0d4pt';
-- Snickers: reese-copy-pomeranian-rcr827 to snickers-pomeranian-rcr827
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'snickers-pomeranian-rcr827', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M9M13YDV1B55PJDN1GRCR827' AND slug = 'reese-copy-pomeranian-rcr827';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M9M13YDV1B55PJDN1GRCR827' AND slug = 'reese-copy-pomeranian-rcr827';
UPDATE puppies SET slug = 'snickers-pomeranian-rcr827' WHERE id = '01M9M13YDV1B55PJDN1GRCR827' AND slug = 'reese-copy-pomeranian-rcr827';
-- Wiggins: ruggles-copy-golden-retriever-jzv06f to wiggins-golden-retriever-jzv06f
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'wiggins-golden-retriever-jzv06f', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M9EKPQV7RNJ108046QJZV06F' AND slug = 'ruggles-copy-golden-retriever-jzv06f';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M9EKPQV7RNJ108046QJZV06F' AND slug = 'ruggles-copy-golden-retriever-jzv06f';
UPDATE puppies SET slug = 'wiggins-golden-retriever-jzv06f' WHERE id = '01M9EKPQV7RNJ108046QJZV06F' AND slug = 'ruggles-copy-golden-retriever-jzv06f';
-- Twinkie: truffles-copy-miniature-dachshund-e75vsb to twinkie-miniature-dachshund-e75vsb
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'twinkie-miniature-dachshund-e75vsb', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M8AZDK25GNF0BH1RM1E75VSB' AND slug = 'truffles-copy-miniature-dachshund-e75vsb';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M8AZDK25GNF0BH1RM1E75VSB' AND slug = 'truffles-copy-miniature-dachshund-e75vsb';
UPDATE puppies SET slug = 'twinkie-miniature-dachshund-e75vsb' WHERE id = '01M8AZDK25GNF0BH1RM1E75VSB' AND slug = 'truffles-copy-miniature-dachshund-e75vsb';
-- Grant: washington-copy-miniature-dachshund-ahj6bc to grant-miniature-dachshund-ahj6bc
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'grant-miniature-dachshund-ahj6bc', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WGDT4HCRCS94EH5PAHJ6BC' AND slug = 'washington-copy-miniature-dachshund-ahj6bc';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WGDT4HCRCS94EH5PAHJ6BC' AND slug = 'washington-copy-miniature-dachshund-ahj6bc';
UPDATE puppies SET slug = 'grant-miniature-dachshund-ahj6bc' WHERE id = '01M6WGDT4HCRCS94EH5PAHJ6BC' AND slug = 'washington-copy-miniature-dachshund-ahj6bc';
-- Jefferson: washington-copy-miniature-dachshund-vpwsnx to jefferson-miniature-dachshund-vpwsnx
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT '2026-12-12T03:07:24Z', 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', 'jefferson-miniature-dachshund-vpwsnx', 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = '01M6WG95JYWVPTAVXESYVPWSNX' AND slug = 'washington-copy-miniature-dachshund-vpwsnx';
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, '2026-12-12T03:07:24Z' FROM puppies WHERE id = '01M6WG95JYWVPTAVXESYVPWSNX' AND slug = 'washington-copy-miniature-dachshund-vpwsnx';
UPDATE puppies SET slug = 'jefferson-miniature-dachshund-vpwsnx' WHERE id = '01M6WG95JYWVPTAVXESYVPWSNX' AND slug = 'washington-copy-miniature-dachshund-vpwsnx';
