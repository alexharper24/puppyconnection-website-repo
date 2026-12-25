// An adopted puppy's page leads on to puppies a family can still ask about (Alex, 2026-12-12): its
// available littermates, then its breeder's other puppies, then the same breed from other breeders in
// the breeder's state and then elsewhere, up to eight. Its own breeder fills the row first. Runs the
// real lib/ code on Node over SQLite (dev/node-env.mjs), then the generator over the pages it builds.
//
//   node app/dev/adopted-more-test.mjs
//
// No server is needed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { d1, r2, freshSchema, APP } from './node-env.mjs';
import { exportSite } from '../lib/shape.js';
import { build } from '../build/generate.mjs';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-adopted-'));
let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`); if (!ok) fails += 1; };
const t = '2026-12-01T12:00:00Z';

const db = d1();
await freshSchema(db);
const env = { DB: db, FILES: r2(), DEV_MODE: 'local', EMAIL_MODE: 'log' };
await db.prepare("INSERT OR IGNORE INTO breeds (id, slug, name) VALUES ('breed-havanese', 'havanese', 'Havanese'), ('breed-poodle', 'toy-poodle', 'Toy Poodle')").run();

// Kennels: Alpha and Bravo in Indiana, Charlie in Ohio, Delta in Indiana and Echo in Ohio with nothing left to offer.
const kennels = [['k-a', 'Alpha Kennel', 'alpha', 'IN'], ['k-b', 'Bravo Kennel', 'bravo', 'IN'], ['k-c', 'Charlie Kennel', 'charlie', 'OH'], ['k-d', 'Delta Kennel', 'delta', 'IN'], ['k-e', 'Echo Kennel', 'echo', 'OH']];
// Litters: [id, kennel, breed]
const litters = [['l-a1', 'k-a', 'breed-havanese'], ['l-a2', 'k-a', 'breed-havanese'], ['l-b1', 'k-b', 'breed-havanese'], ['l-c1', 'k-c', 'breed-havanese'],
  ['l-c2', 'k-c', 'breed-poodle'], ['l-d1', 'k-d', 'breed-havanese'], ['l-e1', 'k-e', 'breed-poodle']];
// Puppies: [slug, litter, availability, published_at]
const pups = [
  ['ada', 'l-a1', 'placed', '2026-11-01'], ['abe', 'l-a1', 'available', '2026-11-02'],
  ['ace', 'l-a2', 'available', '2026-11-03'],
  ['bea', 'l-b1', 'available', '2026-11-04'], ['bo', 'l-b1', 'available', '2026-11-05'],
  ['cal', 'l-c1', 'available', '2026-11-30'],
  ['cora', 'l-c2', 'placed', '2026-11-06'],
  ['dot', 'l-d1', 'placed', '2026-11-07'], ['dan', 'l-d1', 'placed', '2026-11-08'],
  ['eve', 'l-e1', 'placed', '2026-11-09'], ['pip', 'l-e1', 'pending', '2026-11-10'],
];
const kennelOf = Object.fromEntries(litters.map(([id, k]) => [id, k]));
await db.batch([
  ...kennels.flatMap(([id, name, slug, st]) => [
    db.prepare("INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES (?, ?, 'approved', ?, ?)").bind(id, `${slug}@breeders.test`, t, t),
    db.prepare("INSERT INTO breeder_profiles (breeder_id, business_name, slug, city, state, updated_at) VALUES (?, ?, ?, 'Town', ?, ?)").bind(id, name, slug, st, t),
  ]),
  ...litters.map(([id, k, br]) => db.prepare("INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, created_at, updated_at) VALUES (?, ?, ?, '2026-09-01', '2026-11-01', ?, ?)").bind(id, k, br, t, t)),
  ...pups.map(([slug, l, av, pub], i) => db.prepare(`INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, price_cents, payment_state, publication_state, availability, published_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'female', 150000, 'paid', 'published', ?, ?, ?, ?)`).bind(`p-${i}`, kennelOf[l], l, slug, slug[0].toUpperCase() + slug.slice(1), av, `${pub}T12:00:00Z`, t, t)),
  ...pups.map(([, l], i) => db.prepare('INSERT INTO photos (id, breeder_id, puppy_id, external_url, position, aspect, created_at) VALUES (?, ?, ?, ?, 0, 1.5, ?)')
    .bind(`ph-${i}`, kennelOf[l], `p-${i}`, `https://static.wixstatic.com/media/adopted${i}.jpg`, t)),
]);

// A price with cents (Alex, 2026-12-12: 258750 cents read $2,587.5).
await db.prepare("UPDATE puppies SET price_cents = 258750 WHERE slug = 'bo'").run();
const { files } = await exportSite(env);
const dataDir = path.join(TMP, 'data'), out = path.join(TMP, 'out'), none = path.join(TMP, 'none');
for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dataDir, f)), { recursive: true }); fs.writeFileSync(path.join(dataDir, f), text); }
fs.mkdirSync(none, { recursive: true });
build({ dataDir, out, guides: path.join(APP, 'dev/fixtures/guides'), topics: none, highlights: none });

const page = (slug) => fs.readFileSync(path.join(out, `puppy-${slug}.html`), 'utf8');
const row = (html) => {
  const m = html.match(/<section class="band adopted-more">([\s\S]*?)<\/section>/);
  return m ? { title: (m[1].match(/<h2>(.*?)<\/h2>/) || [])[1], cards: [...m[1].matchAll(/href="puppy-([a-z0-9-]+)\.html"/g)].map((x) => x[1]), link: (m[1].match(/class="link-more" href="([^"]+)"/) || [])[1] } : null;
};

const ada = row(page('ada'));
check('an adopted puppy leads with her available littermate, then her breeder\'s other puppies', ada && ada.cards[0] === 'abe' && ada.cards[1] === 'ace', JSON.stringify(ada));
check('other breeders follow, the breeder\'s own state first and newest first within it', ada && ada.cards.join() === 'abe,ace,bo,bea,cal', JSON.stringify(ada));
check('the mixed row is headed for both', ada && ada.title === 'More from Alpha Kennel and other Havanese breeders', ada && ada.title);
const dot = row(page('dot'));
check('a breeder with nothing left sends families to the breed', dot && dot.title === 'Available Havanese puppies' && dot.cards.join() === 'bo,bea,ace,abe,cal' && dot.link === 'breed-havanese.html', JSON.stringify(dot));
check('no link to an empty kennel page', !page('dot').includes('See all puppies from Delta Kennel') && page('ada').includes('See all puppies from Alpha Kennel'));
const cora = row(page('cora'));
check('a breeder with puppies of another breed shows those', cora && cora.title === 'More puppies from Charlie Kennel' && cora.cards.join() === 'cal' && fs.existsSync(path.join(out, cora.link)), JSON.stringify(cora));
const eve = row(page('eve'));
check('a breed with nothing listed falls back to the breeder\'s state', eve && eve.title === 'Puppies available in Ohio' && eve.cards.join() === 'cal', JSON.stringify(eve));
const pip = page('pip'), note = 'A family is already in line for this puppy. Ask the breeder about their other puppies.';
check('a pending puppy is tagged beside the price, with one sentence above the buttons (Alex, 2026-12-25)', /<span class="tag tag-pending">Pending<\/span><span class="price" id="dPrice">\$1,500</.test(pip)
  && pip.includes(`<p class="pending-note">${note}</p>`) && (pip.indexOf(note) < pip.indexOf('d-actions') || !pip.includes('d-actions')) && !pip.includes('still open'));
check('an available or adopted puppy has neither', !page('abe').includes('pending-note') && !page('ada').includes('pending-note'));
check('an adopted page shows Adopted in place of the price', /id="dPrice">Adopted</.test(page('ada')) && /id="dPrice">\$1,500</.test(page('abe')));
const mates = page('dot').split('gone home</h2>')[1] || '';
check('adopted littermates follow under their own heading, with no ready label', page('dot').includes('Littermate who has gone home') && mates.includes('puppy-dan.html') && !/card-ready"[^>]*>Ready/.test(mates));
check('a price with cents shows two digits of them, and a whole price none', /id="dPrice">\$2,587\.50</.test(page('bo')) && page('ada').includes('$2,587.50<') && /id="dPrice">\$1,500</.test(page('abe')));
check('an available puppy\'s page is unchanged', !row(page('abe')) && page('abe').includes('1 littermate'));

fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
