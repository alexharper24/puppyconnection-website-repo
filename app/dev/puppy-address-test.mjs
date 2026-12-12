// A puppy's page address follows her name (Amber, 2026-12-11: a link reading Aurora opened
// Ainsley's page, because Duplicate saved the copy's address as aurora-copy-... and a rename never
// changed it). Runs the real lib/ code on Node over SQLite (dev/node-env.mjs), then the generator
// and dev/puppy-link-check.mjs over the pages it builds.
//
//   node app/dev/puppy-address-test.mjs
//
// No server is needed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { d1, r2, freshSchema, APP } from './node-env.mjs';
import { puppySlug, puppySlugStmts, slugNamesPuppy } from '../lib/store.js';
import { exportSite } from '../lib/shape.js';
import { reserveTarget } from '../lib/connect.js';
import { reportTarget } from '../lib/reports.js';
import { build } from '../build/generate.mjs';
import { check as linkCheck } from './puppy-link-check.mjs';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-address-'));
let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`); if (!ok) fails += 1; };
const t = '2026-12-01T12:00:00Z';

const db = d1();
await freshSchema(db);
const env = { DB: db, FILES: r2(), DEV_MODE: 'local', EMAIL_MODE: 'log' };
const B = 'addr-kennel';
await db.prepare("INSERT OR IGNORE INTO breeds (id, slug, name) VALUES ('breed-havanese', 'havanese', 'Havanese')").run();
const breed = await db.prepare("SELECT id, slug, name FROM breeds WHERE slug = 'havanese'").first();
// Aurora, then her copy renamed Ainsley before 2026-12-11, then a draft from Add puppies.
const pups = [
  ['01AURORA0000000000000AURORA', 'Aurora', 'aurora-havanese-aurora', 'published'],
  ['01COPY00000000000000COPY1A', 'Ainsley', 'aurora-copy-havanese-copy1a', 'published'],
  ['01DRAFT0000000000000DRAFTX', 'Girl 1', 'girl-1-havanese-draftx', 'draft'],
];
await db.batch([
  db.prepare("INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES (?, 'addr@breeders.test', 'approved', ?, ?)").bind(B, t, t),
  db.prepare(`INSERT INTO breeder_profiles (breeder_id, business_name, slug, city, state, updated_at) VALUES (?, 'Address Test Kennel', 'address-test-kennel', 'Goshen', 'IN', ?)`).bind(B, t),
  db.prepare('INSERT INTO breeder_breeds (breeder_id, breed_id) VALUES (?, ?)').bind(B, breed.id),
  db.prepare("INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, created_at, updated_at) VALUES ('addr-litter', ?, ?, '2026-10-01', '2026-11-26', ?, ?)").bind(B, breed.id, t, t),
  ...pups.map(([id, name, slug, state]) => db.prepare(`INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, price_cents, payment_state, publication_state, availability, published_at, created_at, updated_at)
    VALUES (?, ?, 'addr-litter', ?, ?, 'female', 150000, 'paid', ?, 'available', ?, ?, ?)`).bind(id, B, slug, name, state, state === 'published' ? t : null, t, t)),
  ...pups.map(([id], i) => db.prepare(`INSERT INTO photos (id, breeder_id, puppy_id, external_url, position, aspect, created_at) VALUES (?, ?, ?, ?, 0, 1.5, ?)`)
    .bind(`addr-ph-${i}`, B, id, `https://static.wixstatic.com/media/addr${i}.jpg`, t)),
]);
const row = (id) => db.prepare('SELECT * FROM puppies WHERE id = ?').bind(id).first();
const olds = async (id) => (await db.prepare('SELECT slug FROM puppy_old_slugs WHERE puppy_id = ? ORDER BY slug').bind(id).all()).results.map((r) => r.slug);
// The portal's and the admin's save: the UPDATE with the version, then the address statements.
async function save(id, name, version) {
  const before = await row(id);
  const res = await db.batch([
    db.prepare('UPDATE puppies SET name = ?, version = version + 1 WHERE id = ? AND version = ?').bind(name, id, version ?? before.version),
    ...(await puppySlugStmts(env, before, name)),
  ]);
  return res[0].meta.changes;
}

async function site(label) {
  const { files } = await exportSite(env);
  const dataDir = path.join(TMP, label), out = path.join(TMP, `${label}-out`);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dataDir, f)), { recursive: true }); fs.writeFileSync(path.join(dataDir, f), text); }
  const none = path.join(TMP, 'none'); fs.mkdirSync(none, { recursive: true });
  build({ dataDir, out, guides: path.join(APP, 'dev/fixtures/guides'), topics: none, highlights: none });
  return { dataDir, out, puppies: JSON.parse(files['data/puppies.json']) };
}

// Before: the checker finds Ainsley at an address naming Aurora.
const s0 = await site('before');
const r0 = await linkCheck({ dir: s0.out, data: s0.dataDir });
check('the link check reports a page whose address names another puppy', r0.problems.address.some((x) => x.page === 'puppy-aurora-copy-havanese-copy1a.html' && x.shows === 'Ainsley'), JSON.stringify(r0.problems.address));

check('a slug names the puppy only when it starts with her whole name', slugNamesPuppy('aurora-havanese-x', 'Aurora') && !slugNamesPuppy('aurora-copy-havanese-x', 'Ainsley') && !slugNamesPuppy('aurorab-havanese-x', 'Aurora') && slugNamesPuppy('bella-cavapoo', 'Bella'));
check('a new address is name, breed and the end of the id', puppySlug('Ainsley', 'Havanese', '01COPY00000000000000COPY1A') === 'ainsley-havanese-copy1a');
check('a save that keeps a name its address already names changes nothing', (await puppySlugStmts(env, await row(pups[0][0]), 'Aurora')).length === 0);

// A save that loses to another editor moves nothing.
const v = (await row(pups[0][0])).version;
await save(pups[0][0], 'Ava', v + 5);
check('a rename refused on its version leaves the name and address alone', (await row(pups[0][0])).slug === 'aurora-havanese-aurora' && (await row(pups[0][0])).name === 'Aurora' && (await olds(pups[0][0])).length === 0);

// Any save of Ainsley moves her to an address naming her, and keeps the old one.
check('a save lands', (await save(pups[1][0], 'Ainsley')) === 1);
check('Ainsley moves to ainsley-havanese-copy1a', (await row(pups[1][0])).slug === 'ainsley-havanese-copy1a', (await row(pups[1][0])).slug);
check('her old address is kept, since she was on the site', JSON.stringify(await olds(pups[1][0])) === '["aurora-copy-havanese-copy1a"]');

// A draft renamed before it was ever public gets a new address and no forward.
await save(pups[2][0], 'Lace');
check('a draft renamed from Girl 1 to Lace moves to lace-havanese-draftx with no old address kept', (await row(pups[2][0])).slug === 'lace-havanese-draftx' && (await olds(pups[2][0])).length === 0);

// A buyer on a page built before the rename still reaches her Reserve page and the report form.
check('Reserve finds her by the old address', (await reserveTarget(env, 'aurora-copy-havanese-copy1a'))?.id === pups[1][0]);
check('Reserve still finds her by the new address', (await reserveTarget(env, 'ainsley-havanese-copy1a'))?.id === pups[1][0]);
check('Report this listing finds her by the old address', (await reportTarget(env, { puppy: 'aurora-copy-havanese-copy1a' }))?.puppy_id === pups[1][0]);

// The site: her page at the new address, a 301 from the old one, and the check passes.
const s1 = await site('after');
const ains = s1.puppies.find((p) => p.name === 'Ainsley');
check('the export names her old address', ains && JSON.stringify(ains.old_slugs) === '["aurora-copy-havanese-copy1a"]', JSON.stringify(ains && ains.old_slugs));
check('a puppy with no old address carries no old_slugs key', !('old_slugs' in s1.puppies.find((p) => p.name === 'Aurora')));
check('her page is built at the new address and not the old one', fs.existsSync(path.join(s1.out, 'puppy-ainsley-havanese-copy1a.html')) && !fs.existsSync(path.join(s1.out, 'puppy-aurora-copy-havanese-copy1a.html')));
const redirects = fs.readFileSync(path.join(s1.out, '_redirects'), 'utf8');
check('_redirects forwards the old address to her page with a 301', redirects.includes('/puppy-aurora-copy-havanese-copy1a.html /puppy-ainsley-havanese-copy1a.html 301'));
const r1 = await linkCheck({ dir: s1.out, data: s1.dataDir });
check('the link check passes over the built site, the data and the old address', r1.total === 0 && r1.oldChecked === 1 && r1.links > 0, JSON.stringify(r1.problems));

// Renamed back, the address she returns to is no longer an old one, and nothing forwards to itself.
await save(pups[1][0], 'Aurora copy');
check('renamed back, she returns to her first address and it leaves the old list', (await row(pups[1][0])).slug === 'aurora-copy-havanese-copy1a' && JSON.stringify(await olds(pups[1][0])) === '["ainsley-havanese-copy1a"]', JSON.stringify(await olds(pups[1][0])));

// Two puppies of one name never share an address.
await save(pups[2][0], 'Ainsley');
check('a second Ainsley gets her own address', (await row(pups[2][0])).slug === 'ainsley-havanese-draftx' && (await row(pups[2][0])).slug !== (await row(pups[1][0])).slug);

// Taken off the site, her old addresses go where her current one does.
await db.prepare("UPDATE puppies SET publication_state = 'archived' WHERE id = ?").bind(pups[1][0]).run();
const s2 = await site('gone');
const r2text = fs.readFileSync(path.join(s2.out, '_redirects'), 'utf8');
check('an archived puppy\'s old address forwards to her breed page too', r2text.includes('/puppy-ainsley-havanese-copy1a.html /breed-havanese.html 301') || r2text.includes('/puppy-ainsley-havanese-copy1a.html /breeds.html 301'), r2text.split('\n').filter((l) => /copy1a/.test(l)).join(' | '));

fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
