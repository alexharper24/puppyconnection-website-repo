// Write migrations/0114: move each published puppy whose address names another puppy to one that
// names her, keeping the old address for the build's 301 (migrations/0113, lib/store.js
// puppySlugStmts, Amber 2026-12-11).
//
//   wrangler d1 execute puppyconnection --remote --config portal/wrangler.production.jsonc --json --command \
//     "SELECT p.id, p.slug, p.name, p.publication_state, p.published_at IS NOT NULL AS was_public, br.name AS breed
//        FROM puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id" > puppies.json
//   node app/dev/make-puppy-address-migration.mjs puppies.json app/migrations/0114_puppy_addresses.sql
//
// Archived puppies are left out, since their addresses already forward to their breed page. Every
// statement is guarded on the old slug, so a second run changes nothing.

import fs from 'node:fs';
import { puppySlug, slugNamesPuppy } from '../lib/store.js';

const [input, output] = process.argv.slice(2);
if (!input || !output) { console.error('usage: node app/dev/make-puppy-address-migration.mjs <puppies.json> <out.sql>'); process.exit(2); }
const raw = JSON.parse(fs.readFileSync(input, 'utf8'));
const rows = Array.isArray(raw) && raw[0] && raw[0].results ? raw[0].results : raw;
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const t = new Date().toISOString().slice(0, 19) + 'Z';

const taken = new Set(rows.map((r) => r.slug));
const moves = [];
for (const r of rows) {
  if (r.publication_state === 'archived' || slugNamesPuppy(r.slug, r.name)) continue;
  const base = puppySlug(r.name, r.breed, r.id);
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  taken.add(slug);
  moves.push({ ...r, to: slug });
}
moves.sort((a, b) => a.slug.localeCompare(b.slug));
if (!moves.length) { console.log('nothing to move'); process.exit(0); }

const out = [`-- 0114 Puppy addresses (${t.slice(0, 10)}). Amber found a link reading Aurora that opened Ainsley's page,
-- because Duplicate saved the copy's address as aurora-copy-... and a rename never changed it. From
-- this release an address follows the name (lib/store.js puppySlugStmts). This moves the ${moves.length}
-- published puppies whose address names another puppy, or a placeholder such as Girl 1, to one that
-- names them, and keeps each old address in puppy_old_slugs so the build forwards it with a 301.
-- Written by app/dev/make-puppy-address-migration.mjs from the production puppies read ${t}.
-- Needs migrations/0113. Safe to run twice: every write is guarded on the old slug, and the publish
-- marker comes first, guarded the same way.`,
`UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, ${q(t)}), generation = generation + 1
  WHERE id = 1 AND EXISTS (SELECT 1 FROM puppies WHERE id = ${q(moves[0].id)} AND slug = ${q(moves[0].slug)});`];
for (const m of moves) {
  out.push(`-- ${m.name}: ${m.slug} to ${m.to}
INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, before_json, after_json)
  SELECT ${q(t)}, 'operator', 'claude', 'puppy.address', 'puppy', id, json_object('slug', slug), json_object('slug', ${q(m.to)}, 'why', 'address named another puppy, Amber 2026-12-11')
  FROM puppies WHERE id = ${q(m.id)} AND slug = ${q(m.slug)};
INSERT OR IGNORE INTO puppy_old_slugs (slug, puppy_id, created_at) SELECT slug, id, ${q(t)} FROM puppies WHERE id = ${q(m.id)} AND slug = ${q(m.slug)};
UPDATE puppies SET slug = ${q(m.to)} WHERE id = ${q(m.id)} AND slug = ${q(m.slug)};`);
}
fs.writeFileSync(output, `${out.join('\n')}\n`);
console.log(`${moves.length} puppies to move, written to ${output}`);
for (const m of moves) console.log(`  ${m.name.padEnd(14)} ${m.slug}  ->  ${m.to}`);
