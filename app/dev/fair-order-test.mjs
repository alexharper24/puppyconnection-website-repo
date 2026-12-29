// The order of the lists that mix breeders (js/main.js, fairOrder; Alex, 2026-12-28). No server and no database.
//
//   node app/dev/fair-order-test.mjs                 made-up puppies
//   node app/dev/fair-order-test.mjs <data folder>   also the live figures, from build/fetch-data.mjs output
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageContent } from '../build/page-dates.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const js = fs.readFileSync(path.join(REPO, 'js/main.js'), 'utf8');
const { fairOrder } = new Function(`${js.match(/\/\*fair-order\*\/([\s\S]*?)\/\*end-fair-order\*\//)[1]}\nreturn { fairOrder };`)();
let failed = 0;
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        ${more}`}`); };

const DAY = 20816;                                    // 2026-12-29 in Indiana
const at = (d) => new Date(d * 864e5 + 17 * 36e5).toISOString();   // noon Eastern on that day
const pup = (breeder, n, breed, listed = DAY - 60, status = 'available') => ({ slug: `${breeder}-${n}`, breeder_slug: breeder, breed, status, listed: at(listed) });
const slugs = (l) => l.map((x) => x.slug).join();
// 42 breeders with 1 to 15 puppies, as on the live site.
const SIZES = [15, 11, 8, 7, 7, 7, 7, 6, 6, 6, 6, 6, 5, 5, 4, 4, 4, 4, ...Array(10).fill(3), ...Array(6).fill(2), ...Array(8).fill(1)];
const L = SIZES.flatMap((n, b) => Array.from({ length: n }, (_, i) => pup(`b${b}`, i, `breed${b % 26}`)));

const one = fairOrder(L, DAY);
check('every puppy appears once', one.length === L.length && new Set(one.map((x) => x.slug)).size === L.length);
check('the order does not depend on the order it is given', slugs(one) === slugs(fairOrder([...L].reverse(), DAY)));
check('the list it is given is left alone', slugs(L) !== slugs(one) && L[0].slug === 'b0-0');
check('the first round is one puppy from every breeder', new Set(one.slice(0, 42).map((x) => x.breeder_slug)).size === 42);
check('the next day is another order', slugs(one.slice(0, 12)) !== slugs(fairOrder(L, DAY + 1).slice(0, 12)));

const DAYS = 420, top = {}, lead = {};
for (let d = 0; d < DAYS; d++) fairOrder(L, DAY + d).slice(0, 12).forEach((x, i) => { top[x.breeder_slug] = (top[x.breeder_slug] || 0) + 1; if (x.breeder_slug === 'b0' && i < 12) lead[x.slug] = (lead[x.slug] || 0) + 1; });
const share = Object.values(top), even = DAYS * 12 / 42;
check(`over ${DAYS} days every breeder is in the first 12 about equally (${Math.min(...share)} to ${Math.max(...share)} days, even is ${even})`, share.length === 42 && Math.min(...share) > even * 0.85 && Math.max(...share) < even * 1.15);
check('the puppies of a breeder with 15 all take a turn at the front', Object.keys(lead).length === 15, JSON.stringify(lead));

const litter = Array.from({ length: 7 }, (_, i) => pup('b41', `new${i}`, 'Miniature Poodle', DAY - 2));
const other = Array.from({ length: 3 }, (_, i) => pup('b40', `new${i}`, 'Mini Bernedoodle', DAY - 1));
const mixed = fairOrder([...L, ...litter, ...other], DAY);
check('new listings come before every other puppy', mixed.slice(0, 10).every((x) => /new/.test(x.slug)) && !mixed.slice(10).some((x) => /new/.test(x.slug)));
check('two new litters take turns, so the bigger one does not fill the top', new Set(mixed.slice(0, 2).map((x) => x.breeder_slug)).size === 2 && new Set(mixed.slice(2, 4).map((x) => x.breeder_slug)).size === 2);
const leads = (listed) => fairOrder([...L, pup('b9', 'fresh', 'Cavapoo', listed)], DAY)[0].slug === 'b9-fresh';
check('a listing leads through its seventh day', leads(DAY) && leads(DAY - 7));
check('and joins the rotation on the next', [0, 1, 2, 3].some((d) => fairOrder([...L, pup('b9', 'fresh', 'Cavapoo', DAY - 8)], DAY + d)[0].slug !== 'b9-fresh'));

const st = fairOrder([pup('a', 1, 'X', DAY, 'adopted'), pup('a', 2, 'X', DAY, 'pending'), pup('b', 3, 'X')], DAY);
check('available, then pending, then adopted, however new', st.map((x) => x.status).join() === 'available,pending,adopted');
check('an empty list and a puppy with no breeder or date are fine', fairOrder([], DAY).length === 0 && fairOrder([{ slug: 'z', status: 'available' }], DAY).length === 1);

const pageOf = (cards, which) => `<head><title>T</title><meta name="description" content="D"></head><main><div class="grid" data-daily="${which}">${cards.join('')}</div><p>After</p></main>`;
const c1 = '<a data-fair="x|1" class="card" href="p1.html"><b>One</b> $5</a>', c2 = '<a data-fair="y|2" class="card is-sold" href="p2.html"><b>Two</b> $6</a>';
check('the daily order never looks like a changed page', pageContent(pageOf([c1, c2], 'all')) === pageContent(pageOf([c2, c1], 'all')) && pageContent(pageOf([c1], 'some')) === pageContent(pageOf([c2], 'some')));
check('a new price or a new puppy still does', pageContent(pageOf([c1, c2], 'all')) !== pageContent(pageOf([c1.replace('$5', '$7'), c2], 'all')) && pageContent(pageOf([c1], 'all')) !== pageContent(pageOf([c1, c2], 'all')) && /After/.test(pageContent(pageOf([c1], 'some'))));

const dir = process.argv[2];
if (dir) {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, 'data', f), 'utf8'));
  const breedOf = new Map(read('litters.json').map((l) => [l.id, l.breed]));
  const live = read('puppies.json').filter((p) => p.availability === 'available').map((p) => ({ slug: p.slug, breeder_slug: p.breeder, breed: breedOf.get(p.litter), status: 'available', listed: p.published_at }));
  const n = (l, k) => new Set(l.map((x) => x[k])).size;
  const old = [...live].sort((a, b) => String(b.listed).localeCompare(String(a.listed)));
  const today = Math.floor((Date.now() - 5 * 36e5) / 864e5);
  console.log(`\nlive: ${live.length} available from ${n(live, 'breeder_slug')} breeders, ${live.filter((x) => Date.parse(x.listed) >= (today - 7) * 864e5 + 5 * 36e5).length} new from ${n(live.filter((x) => Date.parse(x.listed) >= (today - 7) * 864e5 + 5 * 36e5), 'breeder_slug')} breeders`);
  for (const [name, l] of [['before', old], ['today', fairOrder(live, today)], ['in 8 days, nothing added', fairOrder(live, today + 8)]]) console.log(name, [12, 40].map((k) => `first ${k}: ${n(l.slice(0, k), 'breeder_slug')} breeders, ${n(l.slice(0, k), 'breed')} breeds`).join(' | '), '|', l.slice(0, 12).map((x) => x.breed).join(', '));
  let worst = 999, seen = {}; for (let d = 0; d < 42; d++) for (const x of fairOrder(live, today + 8 + d).slice(0, 40)) seen[x.breeder_slug] = (seen[x.breeder_slug] || 0) + 1; worst = Math.min(...Object.values(seen)); console.log(`over 42 days from then, ${Object.keys(seen).length} breeders reach the first 40, the least often ${worst} days`);
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
