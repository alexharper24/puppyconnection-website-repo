// Impossible listing dates (Alex, 2026-12-24: nine listed puppies had a go-home date before the birth
// date, and twelve under seven weeks old had a go-home date that was blank or already past).
//
//   1. Every litter save refuses a go-home date earlier than the birth date (lib/store.js litterFields,
//      which the portal, Add a puppy with a new litter, and the admin all go through).
//   2. A puppy under 49 days old never says Ready now, on a card, on its page or in its description,
//      in the generated pages (build/generate.mjs) and in the site script that redoes cards on each visit
//      (js/main.js).
//
//   node app/dev/ready-date-test.mjs
//
// No server is needed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { d1, r2, freshSchema, APP } from './node-env.mjs';
import { litterFields, READY_BEFORE_BORN } from '../lib/store.js';
import { exportSite } from '../lib/shape.js';
import { build } from '../build/generate.mjs';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-ready-'));
let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`); if (!ok) fails += 1; };

// ---- 1. The save rule
const refused = (body) => { try { litterFields(body); return null; } catch (e) { return e; } };
const wrong = refused({ breed_id: 'b', born_on: '2026-11-15', ready_on: '2026-01-10' });
check('a go-home date before the birth date is refused with a plain message', !!wrong && wrong.message === READY_BEFORE_BORN && (wrong.status || 400) === 400, wrong && `${wrong.status} ${wrong.message}`);
check('the message has no dash and names both dates', /go-home date/.test(READY_BEFORE_BORN) && /birth date/.test(READY_BEFORE_BORN) && !/[\u2013\u2014]/.test(READY_BEFORE_BORN));
check('a go-home date after the birth date saves', !refused({ breed_id: 'b', born_on: '2026-11-15', ready_on: '2027-01-10' }));
check('the same day saves', !refused({ breed_id: 'b', born_on: '2026-11-15', ready_on: '2026-11-15' }));
check('either date alone, or neither, saves', !refused({ breed_id: 'b', born_on: '2026-11-15' }) && !refused({ breed_id: 'b', ready_on: '2026-01-10' }) && !refused({ breed_id: 'b' }));

// ---- 2. The generated pages, built as of noon on December 24, 2026
const NOW = Date.parse('2026-12-24T18:00:00Z');
const t = '2026-12-01T12:00:00Z';
const db = d1();
await freshSchema(db);
const env = { DB: db, FILES: r2(), DEV_MODE: 'local', EMAIL_MODE: 'log' };
const B = 'ready-kennel';
await db.prepare("INSERT OR IGNORE INTO breeds (id, slug, name) VALUES ('breed-havanese', 'havanese', 'Havanese')").run();
const breed = await db.prepare("SELECT id FROM breeds WHERE slug = 'havanese'").first();
// name, born, ready
const cases = [
  ['Wrongyear', '2026-11-15', '2026-01-10'],   // 39 days old, ready date in the past
  ['Blank', '2026-12-08', null],               // 16 days old, no ready date
  ['Ahead', '2026-11-20', '2027-01-15'],       // 34 days old, ready date ahead
  ['Grown', '2026-10-01', '2026-11-26'],       // 84 days old, ready date past
  ['Seven', '2026-11-05', '2026-12-20'],       // 49 days old today, ready date past
  ['Sixnine', '2026-11-06', '2026-12-20'],     // 48 days old today, ready date past
  ['Noborn', null, '2026-11-26'],              // no birth date, ready date past
];
await db.batch([
  db.prepare("INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES (?, 'ready@breeders.test', 'approved', ?, ?)").bind(B, t, t),
  db.prepare(`INSERT INTO breeder_profiles (breeder_id, business_name, slug, city, state, updated_at) VALUES (?, 'Ready Test Kennel', 'ready-test-kennel', 'Goshen', 'IN', ?)`).bind(B, t),
  db.prepare('INSERT INTO breeder_breeds (breeder_id, breed_id) VALUES (?, ?)').bind(B, breed.id),
  ...cases.flatMap(([name, born, ready], i) => [
    db.prepare('INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(`ready-l-${i}`, B, breed.id, born, ready, t, t),
    db.prepare(`INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, price_cents, payment_state, publication_state, availability, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'female', 150000, 'paid', 'published', 'available', ?, ?, ?)`).bind(`ready-p-${i}`, B, `ready-l-${i}`, `${name.toLowerCase()}-havanese-rp${i}`, name, t, t, t),
    db.prepare('INSERT INTO photos (id, breeder_id, puppy_id, external_url, position, aspect, created_at) VALUES (?, ?, ?, ?, 0, 1.5, ?)').bind(`ready-ph-${i}`, B, `ready-p-${i}`, `https://static.wixstatic.com/media/ready${i}.jpg`, t),
  ]),
]);
const { files } = await exportSite(env);
const dataDir = path.join(TMP, 'data'), out = path.join(TMP, 'out');
for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dataDir, f)), { recursive: true }); fs.writeFileSync(path.join(dataDir, f), text); }
const none = path.join(TMP, 'none'); fs.mkdirSync(none, { recursive: true });
build({ now: NOW, dataDir, out, guides: path.join(APP, 'dev/fixtures/guides'), topics: none, highlights: none });

const pages = fs.readdirSync(out).filter((f) => f.endsWith('.html')).map((f) => [f, fs.readFileSync(path.join(out, f), 'utf8')]);
/** Every static card for a puppy, as { label, ready, born } from its card-ready span. */
const cards = (slug) => pages.flatMap(([, html]) => [...html.matchAll(new RegExp(`<a class="card[^"]*" href="puppy-${slug}\\.html">.*?<span class="card-ready"([^>]*)>([^<]*)</span>`, 'gs'))]
  .map((m) => ({ label: m[2], ready: (m[1].match(/data-ready="([^"]*)"/) || [])[1], born: (m[1].match(/data-born="([^"]*)"/) || [])[1] })));
const page = (slug) => (pages.find(([f]) => f === `puppy-${slug}.html`) || [])[1] || '';
const desc = (html) => (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
const slugOf = (name) => `${name.toLowerCase()}-havanese-rp${cases.findIndex((c) => c[0] === name)}`;

const expectCard = { Wrongyear: '', Blank: '', Ahead: 'Ready January 15', Grown: 'Ready now', Seven: 'Ready now', Sixnine: '', Noborn: 'Ready now' };
for (const [name, want] of Object.entries(expectCard)) {
  const c = cards(slugOf(name));
  check(`${name}: every card reads "${want}"`, c.length > 0 && c.every((x) => x.label === want), JSON.stringify(c));
}
check('a card with both dates carries the birth date for the site script', cards(slugOf('Wrongyear')).every((c) => c.born === '2026-11-15' && c.ready === '2026-01-10'));
check('no generated page says Ready now for a puppy under 49 days', ['Wrongyear', 'Blank', 'Ahead', 'Sixnine'].every((n) => !/Ready now/.test(page(slugOf(n)).replace(/<section class="band band-warm">.*$/s, ''))));

const row = (html) => /<dt>Ready to go home<\/dt>|>Ready to go home</.test(html.replace(/<meta[^>]*>/g, ''));
check('Wrongyear: the page shows no past go-home date and its description claims no readiness', page(slugOf('Wrongyear')) && !row(page(slugOf('Wrongyear'))) && !/Ready to go home|Available now/.test(desc(page(slugOf('Wrongyear')))), desc(page(slugOf('Wrongyear'))));
check('Blank: the description does not say Available now', page(slugOf('Blank')) && !/Available now/.test(desc(page(slugOf('Blank')))), desc(page(slugOf('Blank'))));
check('Ahead: the page and the description keep the date ahead', row(page(slugOf('Ahead'))) && /Ready to go home January 15, 2027\./.test(desc(page(slugOf('Ahead')))), desc(page(slugOf('Ahead'))));
check('Grown: the page and the description keep the go-home date', row(page(slugOf('Grown'))) && /Ready to go home November 26, 2026\./.test(desc(page(slugOf('Grown')))), desc(page(slugOf('Grown'))));

// ---- 3. The site script, which redoes each card on a visit and draws the puppy list
const src = fs.readFileSync(path.join(APP, '../js/main.js'), 'utf8');
const head = src.slice(src.indexOf('function dayOf'), src.indexOf("document.querySelectorAll('.card-ready[data-ready]')"));
check('the site script has the ready rule where this test reads it', head.includes('function readyText') && head.includes('function tooYoung'));
const RealDate = Date;
class FixedDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(2026, 11, 24, 12, 0, 0); } static now() { return new RealDate(2026, 11, 24, 12, 0, 0).getTime(); } }
const ctx = vm.createContext({ Date: FixedDate, Math, String, isNaN });
vm.runInContext(`${head}; this.readyText = readyText;`, ctx);
const rt = ctx.readyText;
check('script: under 49 days with a past date says nothing', rt('2026-01-10', '2026-11-15') === '' && rt('January 10, 2026', 'November 15, 2026') === '');
check('script: 48 days says nothing and 49 days says Ready now', rt('2026-12-20', '2026-11-06') === '' && rt('2026-12-20', '2026-11-05') === 'Ready now');
check('script: a date ahead keeps its wording at any age', rt('2027-01-15', '2026-11-20') === 'Ready January 15' && rt('January 15, 2027', 'November 20, 2026') === 'Ready January 15');
check('script: an older puppy, or one with no birth date, says Ready now', rt('2026-11-26', '2026-10-01') === 'Ready now' && rt('2026-11-26', null) === 'Ready now' && rt('2026-11-26') === 'Ready now' && rt('2026-11-26', '') === 'Ready now');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} failed` : '\nAll passed');
process.exit(fails ? 1 : 0);
