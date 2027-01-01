// Adding a puppy with its litter and parents in one save (Alex, 2026-12-23, from Hope and Mary),
// against the running local portal (8787) and admin (8788).
//
//   node app/dev/add-puppy-test.mjs
//
// It checks that a puppy and its new litter save together or not at all, that a repeated request
// makes one litter, that changing the parents from a puppy touches only the litter's mom and dad,
// and that nobody can reach another kennel's litter or parents through either route.

import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Client, signUp } from './e2e.mjs';
import { localD1File } from './node-env.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
const admin = new Client(ADMIN);

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}
function sql(command) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to',
    path.join(APP, '.state'), '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command],
  { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
/** Reads come straight from the local file, because starting wrangler for each one takes seconds. */
function read(command) {
  const db = new DatabaseSync(localD1File(), { readOnly: true });
  try { return db.prepare(command).all().map((r) => ({ ...r })); } finally { db.close(); }
}
const stamp = Date.now().toString(36);
const key = (n) => `test-request-${stamp}-${n}`;

async function kennel(tag) {
  const s = await signUp(`ap-${tag}-${stamp}@breeders.test`, `Add Puppy ${tag} ${stamp}`);
  const me = (await s.c.get('/api/me')).data;
  await s.c.put('/api/profile', { version: me.profile.version, business_name: `Add Puppy ${tag} ${stamp}`, public_phone: '555-0110', city: 'Goshen', state: 'IN' });
  await s.c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  const ok = await admin.post(`/api/breeders/${me.id}/approve`, {});
  if (ok.status !== 200) throw new Error(`approve: ${ok.status}`);
  return { c: s.c, id: me.id };
}
const litters = async (k) => (await k.c.get('/api/listings')).data.litters;
const parent = async (k, name, sex) => (await k.c.post('/api/parents', { name, sex })).data.id;
const audits = (id) => read(`SELECT action, before_json, after_json FROM audit_log WHERE entity_id = '${id}' ORDER BY id`);

async function main() {
  const A = await kennel('a'), B = await kennel('b');
  const mom = await parent(A, 'Rosie', 'female'), dad = await parent(A, 'Max', 'male');
  const theirs = await parent(B, 'Stranger', 'female');
  const fresh = (over = {}) => ({ breed_id: 'breed-cavapoo', born_on: '2026-11-20', ready_on: '2027-01-15', mom_id: mom, dad_id: dad, ...over });

  // ---------------------------------------------------------------- a puppy and its new litter
  let r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Biscuit', price: '1800', request_id: key(1), new_litter: fresh() });
  let ls = await litters(A);
  const one = ls.find((l) => l.id === r.data.litter_id);
  check('one request saves the litter and the puppy in it', r.status === 201 && ls.length === 1 && one && one.puppies.length === 1 && one.puppies[0].id === r.data.id, r.data);
  check('the litter keeps its breed, dates and parents', one.breed_id === 'breed-cavapoo' && one.born_on === '2026-11-20' && one.ready_on === '2027-01-15' && one.mom_id === mom && one.dad_id === dad, one);
  check('the puppy address names it and its breed', /^biscuit-cavapoo-[0-9a-z]{6}$/.test(one.puppies[0].slug), one.puppies[0].slug);
  check('both have an audit row', audits(one.id).map((a) => a.action).join() === 'litter.create' && audits(r.data.id).map((a) => a.action).join() === 'puppy.create');
  const pid = r.data.id;

  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Biscuit', price: '1800', request_id: key(1), new_litter: fresh() });
  ls = await litters(A);
  check('the same request again answers with the saved puppy and adds nothing', r.status === 200 && r.data.repeated === true && r.data.id === pid && ls.length === 1 && ls[0].puppies.length === 1, [r, ls.length]);

  const body = { name: 'Twice', price: '900', request_id: key(2), new_litter: fresh({ born_on: '2026-11-21', mom_id: await parent(A, 'Ivy', 'female') }) };
  const both = await Promise.all([1, 2, 3].map(() => A.c.post('/api/puppies', body)));
  ls = await litters(A);
  check('three of the same request at once make one litter and one puppy', both.every((x) => x.status < 300 && x.data.id === both[0].data.id) && ls.length === 2 && ls.find((l) => l.born_on === '2026-11-21').puppies.length === 1, both.map((x) => [x.status, x.data]));

  r = await B.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Biscuit', price: '1800', request_id: key(1), new_litter: { breed_id: 'breed-cavapoo' } });
  check('another kennel sending the same key gets its own puppy', r.status === 201 && r.data.id !== pid, r.data);
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'X', price: '1', request_id: 'short', new_litter: fresh() });
  check('a key that is not a proper one is refused', r.status === 400, r.data);

  // ---------------------------------------------------------------- a failure leaves nothing behind
  const count = (await litters(A)).length;
  const refused = [
    ['a puppy with no price', { name: 'NoPrice', new_litter: fresh() }, 400],
    ['a puppy with no name', { price: '5', new_litter: fresh() }, 400],
    ['a new litter with no breed', { name: 'P', price: '5', new_litter: fresh({ breed_id: '' }) }, 400],
    ['a new litter with a go-home date before the birth date', { name: 'P', price: '5', new_litter: fresh({ born_on: '2026-11-15', ready_on: '2026-01-10' }) }, 400],
    ['a breed that is not on the list', { name: 'P', price: '5', new_litter: fresh({ breed_id: 'breed-nope' }) }, 400],
    ['another breeder\'s mom on a new litter', { name: 'P', price: '5', new_litter: fresh({ mom_id: theirs }) }, 404],
    ['a dad picked as the mom', { name: 'P', price: '5', new_litter: fresh({ mom_id: dad }) }, 400],
    ['both an existing and a new litter', { name: 'P', price: '5', litter_id: one.id, new_litter: fresh() }, 400],
  ];
  for (const [i, [label, b, want]] of refused.entries()) {
    r = await A.c.post('/api/puppies', { request_id: key(`bad${i}`), ...b });
    check(`${label} is refused`, r.status === want, [r.status, r.data]);
  }
  // A database failure on the puppy itself, after the litter's own statement has run.
  sql("CREATE TRIGGER ap_test_block BEFORE INSERT ON puppies WHEN NEW.name = 'Blocked' BEGIN SELECT RAISE(ABORT, 'blocked by the test'); END");
  try { r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Blocked', price: '5', request_id: key('db'), confirm: ['litters'], new_litter: fresh() }); } finally { sql('DROP TRIGGER ap_test_block'); }
  check('a puppy the database refuses is an error', r.status === 500, r.status);
  check('and none of those left a litter behind', (await litters(A)).length === count, (await litters(A)).length);
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Blocked', price: '5', request_id: key('db'), confirm: ['litters'], new_litter: fresh({ born_on: '2026-11-22' }) });
  check('the same form saves on the next try', r.status === 201 && !r.data.repeated, r.data);

  // ---------------------------------------------------------------- an existing litter and its parents
  const lit = (await A.c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-04-01', mom_weight_lb: 12, description: 'Raised indoors' })).data.id;
  const get = async () => (await litters(A)).find((l) => l.id === lit);
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Plain', price: '700', litter_id: lit });
  check('a puppy still goes in an existing litter with nothing else sent', r.status === 201 && (await get()).version === 1, r.data);
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Pip', price: '700', litter_id: lit, request_id: key(3), parents: { mom_id: mom, dad_id: '', version: 1 } });
  let L = await get();
  check('adding a puppy can pick the litter\'s mom', r.status === 201 && L.mom_id === mom && L.dad_id === null && L.version === 2 && L.puppies.length === 2, [r.data, L]);
  const pip = L.puppies.find((x) => x.name === 'Pip');
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '750', version: pip.version, parents: { mom_id: mom, dad_id: dad, version: 2 } });
  L = await get();
  check('a saved puppy can add the missing dad, and saves its own change too', r.status === 200 && L.dad_id === dad && L.version === 3 && L.puppies.find((x) => x.id === pip.id).price_cents === 75000, [r.data, L]);
  check('only the mom and dad changed on the litter', L.breed_id === 'breed-havanese' && L.born_on === '2026-04-01' && L.mom_weight_lb === 12 && L.description === 'Raised indoors', L);
  const last = audits(lit).pop();
  check('the change has a litter audit row, before and after', last.action === 'litter.update' && JSON.parse(last.before_json).dad_id === null && JSON.parse(last.after_json).dad_id === dad && JSON.parse(last.after_json).born_on === '2026-04-01', last);
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '750', version: pip.version + 1, parents: { mom_id: mom, dad_id: dad, version: 1 } });
  check('sending the parents unchanged leaves the litter alone', r.status === 200 && (await get()).version === 3, r.data);

  // ---------------------------------------------------------------- versions
  const pv = pip.version + 2;
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Late', price: '1', version: pv, parents: { mom_id: '', dad_id: dad, version: 2 } });
  L = await get();
  check('an old litter version is a conflict, and neither the litter nor the puppy changes', r.status === 409 && /litter was changed/.test(r.data.error) && L.mom_id === mom && L.puppies.some((x) => x.name === 'Pip'), [r.status, r.data]);
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Late', price: '1', version: 1, parents: { mom_id: '', dad_id: dad, version: 3 } });
  L = await get();
  check('an old puppy version is a conflict, and the litter does not change either', r.status === 409 && /puppy was changed/.test(r.data.error) && L.mom_id === mom && L.version === 3, [r.status, r.data]);
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Late', price: '1', litter_id: lit, parents: { mom_id: '', dad_id: dad, version: 1 } });
  check('a new puppy with an old litter version is not added', r.status === 409 && (await get()).puppies.length === 2, [r.status, r.data]);
  check('no refused save left an audit row', read("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'guard'")[0].n === 0 && audits(lit).length === 3, audits(lit).map((a) => a.action));

  // ---------------------------------------------------------------- whose litter, whose parents, and removed ones
  const theirLitter = (await B.c.post('/api/litters', { breed_id: 'breed-havanese' })).data.id;
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'P', price: '5', litter_id: theirLitter });
  check('another breeder\'s litter is not found', r.status === 404, r.status);
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '5', version: pv, parents: { mom_id: theirs, dad_id: dad, version: 3 } });
  check('another breeder\'s mom cannot go on a litter from a puppy', r.status === 404 && (await get()).mom_id === mom, r.status);
  r = await B.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '5', version: pv, parents: { mom_id: theirs, dad_id: '', version: 3 } });
  check('and another breeder cannot reach this puppy at all', r.status === 404, r.status);
  const old = await parent(A, 'Retired', 'female');
  await A.c.post(`/api/parents/${old}/archive`, { archived: true });
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'P', price: '5', new_litter: fresh({ mom_id: old }) });
  check('a removed mom is refused on a new litter', r.status === 400 && /removed/.test(r.data.error), r.data);
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '5', version: pv, parents: { mom_id: old, dad_id: dad, version: 3 } });
  check('and from a saved puppy', r.status === 400 && /removed/.test(r.data.error), r.data);
  await A.c.post(`/api/parents/${mom}/archive`, { archived: true });
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '750', version: pv, parents: { mom_id: mom, dad_id: '', version: 3 } });
  check('a removed mom already on the litter may stay while the dad changes', r.status === 200 && (await get()).mom_id === mom && (await get()).dad_id === null, r.data);
  const gone = (await A.c.post('/api/litters', { breed_id: 'breed-havanese' })).data.id;
  await A.c.post(`/api/litters/${gone}/archive`, {});
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'P', price: '5', litter_id: gone });
  check('a removed litter is refused', r.status === 400 && /removed/.test(r.data.error), r.data);
  r = await A.c.req('POST', '/api/puppies', { name: 'P', price: '5', new_litter: fresh() }, { headers: { origin: 'https://example.com' } });
  check('a request from another site is refused', r.status === 403, r.status);

  // ---------------------------------------------------------------- the publish marker
  const gen = () => read('SELECT generation AS n FROM site_state WHERE id = 1')[0].n;
  const paid = (await get()).puppies.find((x) => x.name === 'Plain');
  let g = gen();
  let v = (await get()).version;
  await A.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '750', version: pv + 1, parents: { mom_id: mom, dad_id: dad, version: v } });
  check('a parent change on a litter nobody can see does not ask for a publish', gen() === g, [g, gen()]);
  sql(`UPDATE puppies SET payment_state = 'comped', comp_basis = 'free', publication_state = 'published', published_at = '2026-12-01T00:00:00Z' WHERE id = '${paid.id}'`);
  const isPublic = (await get()).puppies.find((x) => x.id === paid.id).is_public;
  g = gen(); v = (await get()).version;
  // Pip is a draft, so the marker can only come from its littermate on the site.
  r = await A.c.put(`/api/puppies/${pip.id}`, { name: 'Pip', price: '750', version: pv + 2, parents: { mom_id: mom, dad_id: '', version: v } });
  check('a parent change on a litter with a listed puppy does', isPublic && r.status === 200 && gen() > g, [isPublic, r.status, g, gen()]);

  console.log(`\n${passes} passed, ${fails} failed`);
  process.exitCode = fails ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exit(1); });
