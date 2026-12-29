// The traffic chart on Reports (Alex, 2026-11-01): page counts on the site and the admin's
// Reports counts, against the local database.
//
//   node app/dev/traffic-test.mjs
//   ADMIN=http://127.0.0.1:8852 node app/dev/traffic-test.mjs   the admin on another port
//
// The beacon is driven on Node against app/.state, as launch-features-test.mjs does, so it needs
// node app/dev/setup.mjs --reset and no site Worker. The admin part needs pc-admin running on
// current code (8788 unless ADMIN says otherwise) and is skipped when it does not answer.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordBeacon, pageKind } from '../lib/stats.js';
import { d1, localD1File } from './node-env.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name}${detail ? `\n       ${detail}` : ''}`); }
}

const db = d1(localD1File());
const one = async (sql, ...b) => (await db.prepare(sql).bind(...b).first()) || {};
// The site's assets: these pages exist, anything else answers 404.
const PAGES = new Set(['/index.html', '/about.html', '/breeds.html', '/breed-havanese.html', '/guide-havanese-size.html']);
const env = { DB: db, ASSETS: { fetch: async (req) => new Response(null, { status: PAGES.has(new URL(req.url).pathname) ? 200 : 404 }) } };
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0';
const beacon = (body, { origin = 'https://site.test', ua = BROWSER } = {}) => recordBeacon(new Request('https://site.test/api/beacon',
  { method: 'POST', headers: { origin, 'user-agent': ua, 'content-type': 'text/plain' }, body: JSON.stringify(body) }), env);
const day = new Date().toISOString().slice(0, 10);
const page = (p) => one('SELECT COALESCE(SUM(views), 0) AS v, COALESCE(SUM(clicks), 0) AS c FROM page_stats WHERE page = ? AND day = ?', p, day);
const daily = (k) => one('SELECT COALESCE(SUM(views), 0) AS v, COALESCE(SUM(clicks), 0) AS c FROM traffic_daily WHERE kind = ? AND day = ?', k, day);

console.log('\n-- the kind of each page');
check('pageKind sorts the site\'s pages', [['index', 'home'], ['puppy-max-havanese', 'puppy'], ['breeds', 'breed'], ['breed-havanese', 'breed'],
  ['breeders', 'breeder'], ['breeder-teapup', 'breeder'], ['guides', 'guide'], ['guide-havanese-size', 'guide'], ['puppies', 'other'], ['about', 'other'], ['puppy', 'other']]
  .every(([p, k]) => pageKind(p) === k));

console.log('\n-- page counts');
{
  const b0 = await page('breed-havanese'), d0 = await daily('breed');
  const r = await beacon({ k: 'page', s: 'breed-havanese' });
  const b1 = await page('breed-havanese'), d1v = await daily('breed');
  check('a view of a breed page is counted for the page and the day\'s breed total', r.why === 'counted' && b1.v === b0.v + 1 && d1v.v === d0.v + 1, `${r.why} ${JSON.stringify([b0, b1, d0, d1v])}`);
  const r2 = await beacon({ k: 'pclick', s: 'about' });
  const a = await page('about');
  check('a click on another page is counted as a click', r2.why === 'counted' && a.c >= 1, r2.why);
  const h0 = await daily('home');
  await beacon({ k: 'page', s: 'index' });
  check('the home page counts as home', (await daily('home')).v === h0.v + 1);
  const g0 = await daily('guide');
  await beacon({ k: 'page', s: 'guide-havanese-size' });
  check('a guide counts as a guide', (await daily('guide')).v === g0.v + 1);
}
check('a page the site does not serve is not counted', (await beacon({ k: 'page', s: 'no-such-page' })).why === 'unknown');
check('a puppy page sent as a page is not counted twice', (await beacon({ k: 'page', s: 'puppy-max-havanese' })).why === 'shape');
check('a path outside the site is refused', (await beacon({ k: 'page', s: '../etc/passwd' })).why === 'shape');
check('a page count from another site is refused', (await beacon({ k: 'page', s: 'about' }, { origin: 'https://evil.example' })).why === 'origin');

console.log('\n-- where visitors came from (2026-11-19)');
{
  const src = (p, s) => one('SELECT COALESCE(SUM(views), 0) AS v, COALESCE(SUM(clicks), 0) AS c FROM page_source_stats WHERE page = ? AND day = ? AND source = ?', p, day, s);
  const sd = (k, s) => one('SELECT COALESCE(SUM(views), 0) AS v FROM traffic_source_daily WHERE kind = ? AND day = ? AND source = ?', k, day, s);
  const p0 = await src('breeds', 'paid'), d0 = await sd('breed', 'paid');
  await beacon({ k: 'page', s: 'breeds', c: 'paid' });
  check('a view from a paid ad is counted under paid for the page and the day', (await src('breeds', 'paid')).v === p0.v + 1 && (await sd('breed', 'paid')).v === d0.v + 1);
  const u0 = await src('about', 'unknown');
  await beacon({ k: 'page', s: 'about', c: 'made-up' });
  check('a source the site does not know counts as not recorded', (await src('about', 'unknown')).v === u0.v + 1);
  const n0 = await src('index', 'unknown');
  await beacon({ k: 'page', s: 'index' });
  check('a count from the older page script, with no source, counts as not recorded', (await src('index', 'unknown')).v === n0.v + 1);
  const pup = await one("SELECT id, slug FROM public_puppies LIMIT 1");
  if (pup.id) {
    const q0 = await src(`puppy:${pup.id}`, 'search');
    const r = await beacon({ k: 'view', s: pup.slug, c: 'search' });
    check('a puppy view from a search engine is counted under the puppy\'s id', r.why === 'counted' && (await src(`puppy:${pup.id}`, 'search')).v === q0.v + 1, r.why);
  }
}
check('a robot is not counted', (await beacon({ k: 'page', s: 'about' }, { ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' })).why === 'bot');
{
  const pup = await one('SELECT slug FROM public_puppies LIMIT 1');
  const p0 = await daily('puppy');
  const r = await beacon({ k: 'view', s: pup.slug });
  check('a puppy view still counts in puppy_stats and adds to the day\'s puppy total', r.why === 'counted' && (await daily('puppy')).v === p0.v + 1, r.why);
}
for (const t of ['page_stats', 'traffic_daily']) {
  const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all();
  const cols = results.map((c) => c.name).sort().join();
  check(`${t} keeps nothing about the visitor`, cols === (t === 'page_stats' ? 'clicks,day,page,views' : 'clicks,day,kind,views'), cols);
}
{
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('page_stats_day', 'puppy_stats_day')").all();
  check('the chart\'s date queries have their day indexes', results.length === 2, JSON.stringify(results));
}
db.close && db.close();

console.log('\n-- the site script');
{
  const gen = fs.readFileSync(path.join(APP, 'build/generate.mjs'), 'utf8');
  const m = gen.match(/const PAGE_COUNT_JS = `([\s\S]*?)`;/);
  check('js/main.js gets the source and the page counter', !!m && gen.includes('NAV_DROP_JS + SOURCE_JS + PAGE_COUNT_JS'));
  check('... which leaves puppy pages to their own count', !!m && m[1].includes("querySelector('[data-puppy]')"));
  check('... and skips Puppy Connection\'s own browsers', !!m && m[1].includes('pc_staff=1'));
  // Alex, 2026-11-27. Off puppy pages a click counts only on a breeder's own links.
  check('... and counts a click only on a breeder\'s own links', !!m && m[1].includes('.contact-list a[href], .profile-actions a[href]') && !m[1].includes("closest('a[href]')"));
  const portal = fs.readFileSync(path.join(APP, 'portal/worker.js'), 'utf8');
  check('the portal marks its browsers so the site does not count a breeder\'s own visits', portal.includes('pc_staff=1; Domain=puppy-connection.com'));
}

console.log('\n-- a breeder\'s profile page in the portal');
{
  const { breederStats } = await import('../lib/stats.js');
  const db = d1(localD1File()), env = { DB: db };
  const one = async (sql, ...b) => (await db.prepare(sql).bind(...b).first()) || {};
  const bp = await one('SELECT breeder_id, slug FROM breeder_profiles WHERE slug IS NOT NULL LIMIT 1');
  const before = (await breederStats(env, bp.breeder_id, 30)).profile;
  await db.prepare('INSERT INTO page_stats (page, day, views, clicks) VALUES (?, ?, 2, 1) ON CONFLICT (page, day) DO UPDATE SET views = views + 2, clicks = clicks + 1').bind(`breeder-${bp.slug}`, day).run();
  const after = (await breederStats(env, bp.breeder_id, 30)).profile;
  check('the breeder\'s own page counts reach the portal', after.views === before.views + 2 && after.clicks === before.clicks + 1 && after.views_all === before.views_all + 2, JSON.stringify([before, after]));
}

console.log('\n-- the admin');
{
  const src = fs.readFileSync(path.join(APP, 'admin/worker.js'), 'utf8');
  const block = src.slice(src.indexOf('const STAFF_ALLOWED = ['), src.indexOf('];', src.indexOf('const STAFF_ALLOWED = [')) + 2);
  // eslint-disable-next-line no-new-func
  const allowed = new Function(`${block.replace('const STAFF_ALLOWED =', 'return')}`)();
  const staff = (p) => allowed.some(([m, rx]) => m === 'GET' && rx.test(p));
  check('Reports and its counts stay owner-only', !staff('/api/reports') && !staff('/api/reports/activity'));
  let up = false;
  try { up = (await fetch(`${ADMIN}/api/whoami`)).ok; } catch { /* not running */ }
  if (!up) console.log(`  skip the admin at ${ADMIN} does not answer`);
  else {
    const get = async (q) => (await fetch(`${ADMIN}/api/reports/activity${q}`)).json();
    const t = await get(`?from=${day}&to=${day}`);
    const src = (r) => t.sources[r[2]], pg = (r) => t.pages[r[0]];
    const sum = (rows, i) => rows.reduce((a, r) => a + r[i], 0);
    const db = d1(localD1File());
    const byKind = {};
    for (const r of (await db.prepare("SELECT 'puppy' AS page, views AS v, clicks AS c FROM puppy_stats WHERE day = ?1 UNION ALL SELECT page, views, clicks FROM page_stats WHERE day = ?1").bind(day).all()).results) {
      const kind = r.page === 'puppy' ? 'puppy' : pageKind(r.page), k = (byKind[kind] ||= { kind, v: 0, c: 0 });
      k.v += r.v; k.c += r.c;
    }
    const kinds = Object.values(byKind);
    check('each kind of page adds up to the day\'s total, whatever its source', kinds.length > 2 && kinds.every((k) => {
      const rows = t.rows.filter((r) => pg(r).k === k.kind);
      return sum(rows, 3) === k.v && sum(rows, 4) === k.c;
    }), JSON.stringify(kinds.map((k) => [k, sum(t.rows.filter((r) => pg(r).k === k.kind), 3)])));
    check('no page has two rows for one source on one day', new Set(t.rows.map((r) => r.slice(0, 3).join())).size === t.rows.length);
    const hav = t.pages.find((p) => p.u === 'breed-havanese'), guide = t.pages.find((p) => p.u === 'guide-havanese-size');
    check('a breed page and its guide carry the breed', !!hav && t.breeds[hav.b] === 'Havanese' && !!guide && guide.b === hav.b, JSON.stringify([hav, guide]));
    const pup = t.pages.find((p) => p.k === 'puppy' && p.u);
    check('a puppy carries its name, breed, breeder and status', !!pup && !!pup.n && !!t.breeds[pup.b] && !!t.breeders[pup.e] && ['For sale', 'Pending', 'Adopted', 'Off the site'].includes(pup.s), JSON.stringify(pup));
    check('paid ads hold only the pages paid ads brought', t.rows.some((r) => src(r) === 'paid' && pg(r).u === 'breeds') && !t.rows.some((r) => src(r) === 'paid' && pg(r).u === 'about'));
    const live = await db.prepare("SELECT COUNT(*) AS n FROM public_puppies WHERE availability NOT IN ('placed', 'pending')").first();
    check('the puppies for sale match the public site', t.pups.filter((p) => p[2]).length === live.n, `${t.pups.filter((p) => p[2]).length} against ${live.n}`);
    const early = await get('?from=2020-01-01');
    check('days before launch are not asked for', early.from === '2026-11-01' && early.rows.every((r) => r[1] >= 0) && early.pups.every((p) => p[3] === null || p[3] >= 0), early.from);
    check('nothing in it carries a sign-in address', !JSON.stringify(early).includes('@'));
    check('a bad date is refused', (await fetch(`${ADMIN}/api/reports/activity?from=x&to=${day}`)).status === 400);
    const ov = await (await fetch(`${ADMIN}/api/overview`)).json();
    check('the overview names what is moving, three of each at most', ['breeds', 'breeders', 'puppies'].every((k) => Array.isArray(ov.moving[k]) && ov.moving[k].length <= 3) && ov.moving.puppies.length > 0, JSON.stringify(ov.moving));
    check('... and still gives owners the growth and money figures', typeof ov.owner.approved_30 === 'number' && typeof ov.owner.payments_30.count === 'number' && Array.isArray(ov.owner.contact_kinds), JSON.stringify(ov.owner));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
