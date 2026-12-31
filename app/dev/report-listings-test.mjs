// Checks how the client reporting dashboard's listing counts group breeders and puppies by day.
//
//   node app/dev/report-listings-test.mjs
//
// No database is needed. The day is the owners' day (America/Indiana/Indianapolis), so a time late
// on the evening of November 7 in UTC belongs to November 7 there and one just after midnight UTC
// still belongs to the day before.

import { groupListings, reportListings, listingNames, reportListingNames, reportPuppyPages } from '../lib/report-daily.js';

let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`); if (!ok) fails += 1; };

const rows = groupListings(
  [{ decided_at: '2026-11-08T03:30:00Z' }, { decided_at: '2026-11-08T15:00:00Z' }, { decided_at: '2026-11-01T16:00:00Z' }],
  [{ published_at: '2026-11-08T14:00:00Z', payment_state: 'paid' }, { published_at: '2026-11-08T15:00:00Z', payment_state: 'paid' },
   { published_at: '2026-11-08T16:00:00Z', payment_state: 'comped' }, { published_at: '2026-10-30T16:00:00Z', payment_state: 'paid' }],
  '2026-11-01');
const get = (day, kind) => rows.find((r) => r.day === day && r.kind === kind)?.n || 0;
check('a breeder approved just after midnight UTC counts on the owners\' evening before', get('2026-11-07', 'breeder_added') === 1, JSON.stringify(rows));
check('a breeder approved in the day counts on that day', get('2026-11-08', 'breeder_added') === 1);
check('paid listings are counted together by day', get('2026-11-08', 'listing_paid') === 2);
check('comped listings are kept apart from paid ones', get('2026-11-08', 'listing_comped') === 1);
check('anything before the start day is left out', rows.every((r) => r.day >= '2026-11-01') && get('2026-10-30', 'listing_paid') === 0);
check('rows come back in date order', rows.map((r) => r.day).join() === [...rows.map((r) => r.day)].sort().join());

const money = groupListings([], [], '2026-11-01', [
  { paid_at: '2026-11-08T15:00:00Z', amount_total_cents: 2500, pay_status: 'succeeded' },
  { paid_at: '2026-11-08T16:00:00Z', amount_total_cents: 5000, pay_status: 'partially_refunded' },
  { paid_at: '2026-11-08T17:00:00Z', amount_total_cents: 2500, pay_status: 'refunded' },
  { paid_at: '2026-11-09T17:00:00Z', amount_total_cents: 2500, pay_status: 'dispute_lost' },
  { paid_at: '2026-11-09T18:00:00Z', amount_total_cents: 2500, pay_status: null }]);
const cents = (day) => money.find((r) => r.day === day && r.kind === 'revenue_cents')?.n || 0;
check('revenue adds paid checkouts by day in cents', cents('2026-11-08') === 7500, JSON.stringify(money));
check('a checkout refunded in full or lost to a dispute is left out', cents('2026-11-09') === 2500);
const outs = (day) => money.find((r) => r.day === day && r.kind === 'checkouts')?.n || 0;
check('checkouts are counted once each by day, with the same ones left out', outs('2026-11-08') === 2 && outs('2026-11-09') === 1);

const env = { REPORT_KEY: 'k', DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) } };
const refused = await reportListings(new Request('https://x/api/report/listings'), env, new URL('https://x/api/report/listings'));
check('a read without the key is refused', refused.status === 403);
const wrong = await reportListings(new Request('https://x/api/report/listings', { headers: { 'x-report-key': 'nope' } }), env, new URL('https://x/api/report/listings'));
check('a read with the wrong key is refused', wrong.status === 403);
const ok = await reportListings(new Request('https://x/api/report/listings?from=2026-11-01', { headers: { 'x-report-key': 'k' } }), env, new URL('https://x/api/report/listings?from=2026-11-01'));
const body = await ok.json();
check('a read with the key answers a list', ok.status === 200 && body.from === '2026-11-01' && Array.isArray(body.rows));
check('the answer is never cached', ok.headers.get('cache-control') === 'no-store');

const names = listingNames(
  [{ decided_at: '2026-11-08T03:30:00Z', business_name: 'Late Kennel', city: 'Goshen', state: 'IN' }, { decided_at: '2026-11-09T15:00:00Z', business_name: null }],
  [{ published_at: '2026-11-08T14:00:00Z', name: 'Biscuit', payment_state: 'paid', breed: 'Havanese', business_name: 'Late Kennel' },
   { published_at: '2026-11-10T14:00:00Z', name: 'Out', payment_state: 'comped', comp_basis: 'free', breed: 'Pug', business_name: 'X' }],
  '2026-11-07', '2026-11-09');
check('names: a breeder lands on the owners\' day, with the place', names.breeders.some((b) => b.day === '2026-11-07' && b.name === 'Late Kennel' && b.place === 'Goshen, IN'), JSON.stringify(names));
check('names: a breeder with no profile still shows', names.breeders.some((b) => b.day === '2026-11-09' && /no profile/.test(b.name)));
check('names: a puppy carries its breed, breeder and paid flag', names.puppies.length === 1 && names.puppies[0].breed === 'Havanese' && names.puppies[0].paid);
const nr = await reportListingNames(new Request('https://x/api/report/listing-names?from=2026-11-01&to=2026-11-02'), env, new URL('https://x/api/report/listing-names?from=2026-11-01&to=2026-11-02'));
check('names: refused without the key', nr.status === 403);
const nb = await reportListingNames(new Request('https://x/api/report/listing-names?from=x&to=2026-11-02', { headers: { 'x-report-key': 'k' } }), env, new URL('https://x/api/report/listing-names?from=x&to=2026-11-02'));
check('names: a bad date is refused', nb.status === 400);
const nk = await reportListingNames(new Request('https://x/api/report/listing-names?from=2026-11-01&to=2026-11-02', { headers: { 'x-report-key': 'k' } }), env, new URL('https://x/api/report/listing-names?from=2026-11-01&to=2026-11-02'));
check('names: answers with both lists', nk.status === 200 && Array.isArray((await nk.json()).puppies));
const pr = await reportPuppyPages(new Request('https://x/api/report/puppy-pages'), env);
check('puppy pages: refused without the key', pr.status === 403);
const penv = { REPORT_KEY: 'k', DB: { prepare: (q) => ({ all: async () => ({ results: /puppy_old_slugs/.test(q) ? [{ slug: 'puppy-old', now_at: 'biscuit-havanese' }] : [{ slug: 'biscuit-havanese', name: 'Biscuit', breed: 'Havanese', breeder: null }] }) }) } };
const pk = await (await reportPuppyPages(new Request('https://x/api/report/puppy-pages', { headers: { 'x-report-key': 'k' } }), penv)).json();
check('puppy pages: the address, name, breed and breeder, and where a renamed puppy went', JSON.stringify(pk) === '{"puppies":[{"slug":"biscuit-havanese","name":"Biscuit","breed":"Havanese","breeder":""}],"moved":[{"slug":"puppy-old","to":"biscuit-havanese"}]}', JSON.stringify(pk));
console.log(fails ? `\n${fails} failed` : '\nall passed');

process.exit(fails ? 1 : 0);
