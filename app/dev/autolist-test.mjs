// Automated listing from a kennel's own website editor (Amber approved it on 2026-12-24), against
// the running local portal and admin.
//
//   PORTAL=http://localhost:8817 ADMIN=http://localhost:8818 node app/dev/autolist-test.mjs
//
// It checks that a kennel's key is stored hashed and can be replaced and switched off, that a puppy
// sent with its litter, parents and photos is listed once however many times it is sent, that a later
// send changes the price, a reservation and whether it has gone home and nothing else, that a listing typed in by
// hand is joined instead of listed twice, that a sent listing waits unpaid as a draft, and that one
// kennel's key reaches nothing of another's. The key is never printed.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Client, signUp } from './e2e.mjs';
import { localD1File } from './node-env.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const admin = new Client(ADMIN);
const PHOTO = fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg'));

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}
function read(command, ...args) {
  const db = new DatabaseSync(localD1File(), { readOnly: true });
  try { return db.prepare(command).all(...args).map((r) => ({ ...r })); } finally { db.close(); }
}
/** A write the test makes itself, straight to the local file: giving a test kennel a plan, which only a payment does. */
function write(command, ...args) {
  const db = new DatabaseSync(localD1File());
  try { db.exec('PRAGMA busy_timeout = 5000'); db.prepare(command).run(...args); } finally { db.close(); }
}
const stamp = Date.now().toString(36);

async function kennel(tag) {
  const s = await signUp(`al-${tag}-${stamp}@breeders.test`, `Auto List ${tag} ${stamp}`);
  const me = (await s.c.get('/api/me')).data;
  await s.c.put('/api/profile', { version: me.profile.version, business_name: `Auto List ${tag} ${stamp}`, public_phone: '555-0110', city: 'Goshen', state: 'IN' });
  await s.c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  const ok = await admin.post(`/api/breeders/${me.id}/approve`, {});
  if (ok.status !== 200) throw new Error(`approve: ${ok.status}`);
  return { c: s.c, id: me.id };
}

/** The editor's side of the wire: a key, and nothing else. */
function editor(key) {
  const call = async (method, p, { json, bytes, type } = {}) => {
    const headers = { authorization: `Bearer ${key}` };
    if (json !== undefined) headers['content-type'] = 'application/json';
    if (bytes) headers['content-type'] = type || 'image/jpeg';
    const res = await fetch(PORTAL + p, { method, headers, body: json !== undefined ? JSON.stringify(json) : bytes });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, data };
  };
  return {
    list: () => call('GET', '/api/auto/listings'),
    put: (source, json) => call('PUT', `/api/auto/puppies/${encodeURIComponent(source)}`, { json }),
    photo: (source, file, bytes = PHOTO, at = null) => call('POST', `/api/auto/puppies/${encodeURIComponent(source)}/photos?source=${encodeURIComponent(file)}&fx=0.4&fy=0.3${at == null ? '' : `&at=${at}`}`, { bytes }),
    unlist: (source, remove = false) => call('POST', `/api/auto/puppies/${encodeURIComponent(source)}/unlist`, { json: { remove } }),
    order: (source, json) => call('POST', `/api/auto/puppies/${encodeURIComponent(source)}/order`, { json }),
    checkout: () => call('POST', '/api/auto/checkout', { json: {} }),
    publish: (source) => call('POST', `/api/auto/puppies/${encodeURIComponent(source)}/publish`, { json: {} }),
    parentPhoto: (id, bytes = PHOTO) => call('POST', `/api/auto/parents/${id}/photo`, { bytes }),
    parentDoc: (id, file, title, bytes = PHOTO) => call('POST', `/api/auto/parents/${id}/documents?source=${encodeURIComponent(file)}&title=${encodeURIComponent(title)}`, { bytes }),
  };
}

const pup = (over = {}) => ({
  name: 'Jonah', sex: 'male', color: 'Black and silver', price: 1600, availability: 'available', breed: 'miniature-schnauzer',
  born_on: '2026-11-01', ready_on: '2027-01-03', breeder_url: 'https://kennel.test/puppy-jonah.html',
  includes: ['Veterinary exam', 'Microchipped'], vaccinations: 'Vaccinations up to date', disclosures: 'Sold on limited registration',
  mom: { source_id: 'juli', name: `Juli ${stamp}`, breed: 'miniature-schnauzer', weight_lb: 12 },
  dad: { source_id: 'asher', name: `Asher ${stamp}`, breed: 'miniature-schnauzer', weight_lb: 14 },
  ...over,
});

async function main() {
  const A = await kennel('a'), B = await kennel('b');

  // ---------------------------------------------------------------- the key
  let r = await admin.post(`/api/breeders/${A.id}/listing-key`, {});
  const keyA = r.data && r.data.key;
  check('Amber makes a kennel a key, shown once', r.status === 201 && /^pcl_[\w-]{20,}$/.test(keyA || ''), r.status);
  let rows = read('SELECT key_hash, revoked_at FROM listing_keys WHERE breeder_id = ?', A.id);
  check('only its hash is stored', rows.length === 1 && rows[0].key_hash === createHash('sha256').update(keyA).digest('hex') && !JSON.stringify(rows).includes(keyA));
  r = await admin.get(`/api/breeders/${A.id}`);
  check('the kennel page says a key is on and never shows it', r.data.listing_key && r.data.listing_key.on === true && !JSON.stringify(r.data).includes(keyA), r.data.listing_key);
  const E = editor(keyA);
  r = await editor('').list();
  const noKey = r.status;
  r = await editor(`pcl_${'x'.repeat(40)}`).list();
  check('no key and a wrong key are both refused', noKey === 401 && r.status === 401, [noKey, r.status]);
  r = await E.list();
  check('the key reads its own kennel', r.status === 200 && r.data.kennel.id === A.id && Array.isArray(r.data.puppies) && r.data.puppies.length === 0, r.data);

  // ---------------------------------------------------------------- the first send
  r = await E.put('jonah', pup());
  const first = r.data;
  check('a puppy is listed with its litter and parents', r.status === 201 && first.created && first.source_id === 'jonah' && first.mom && first.dad && first.mom.from_editor && first.dad.from_editor, r.data);
  check('it waits as an unpaid draft, not public', first.publication_state === 'draft' && first.payment_state === 'unpaid' && first.is_public === false && first.url === null, first);
  rows = read('SELECT p.name, p.sex, p.price_cents, p.description, p.breeder_url, p.includes_json, l.born_on, l.ready_on, l.breed_id, l.mom_weight_lb, l.dad_weight_lb FROM puppies p JOIN litters l ON l.id = p.litter_id WHERE p.id = ?', first.id);
  const saved = rows[0] || {};
  check('the fields land where the portal keeps them', saved.name === 'Jonah' && saved.sex === 'male' && saved.price_cents === 160000 && saved.born_on === '2026-11-01'
    && saved.ready_on === '2027-01-03' && saved.breeder_url === 'https://kennel.test/puppy-jonah.html' && saved.mom_weight_lb === 12 && /Microchipped/.test(saved.includes_json || ''), saved);
  check('no description is written for the kennel', !saved.description, saved.description);
  rows = read("SELECT actor_type, actor, action FROM audit_log WHERE entity_id = ? ORDER BY id", first.id);
  check('the audit row names automated listing', rows.length === 1 && rows[0].actor_type === 'system' && rows[0].actor === 'automated listing' && rows[0].action === 'puppy.create', rows);

  // ---------------------------------------------------------------- sending it again
  r = await E.put('jonah', pup());
  check('a second send makes no second listing', r.status === 200 && r.data.created === false && r.data.changed === false && r.data.id === first.id, r.data);
  const both = await Promise.all([E.put('jonah-twin', pup({ name: 'Twin' })), E.put('jonah-twin', pup({ name: 'Twin' }))]);
  rows = read('SELECT id FROM puppies WHERE breeder_id = ? AND source_id = ?', A.id, 'jonah-twin');
  check('two sends at the same moment make one listing', rows.length === 1 && both.every((x) => x.status < 300) && both[0].data.id === both[1].data.id, both.map((x) => x.status));
  rows = read('SELECT count(*) AS n FROM litters WHERE breeder_id = ?', A.id);
  check('littermates share one litter', rows[0].n === 1, rows);
  rows = read('SELECT count(*) AS n FROM parent_dogs WHERE breeder_id = ?', A.id);
  check('and one mom and one dad', rows[0].n === 2, rows);

  // ---------------------------------------------------------------- photos
  r = await E.photo('jonah', 'puppies/jonah-01.jpg');
  check('a photo is stored and checked before the answer', r.status === 201 && r.data.source_id === 'puppies/jonah-01.jpg' && r.data.quality === 'pass', r.data);
  r = await E.photo('jonah', 'puppies/jonah-01.jpg');
  rows = read('SELECT source_id, position, focus_x, focus_y, quality FROM photos WHERE puppy_id = ? ORDER BY position', first.id);
  check('the same photo sent again is kept once', r.status === 200 && r.data.repeated === true && rows.length === 1, rows);
  check('the face point the owner set comes with it', rows[0] && rows[0].focus_x === 0.4 && rows[0].focus_y === 0.3, rows[0]);
  r = await E.photo('jonah', 'puppies/jonah-02.jpg');
  rows = read('SELECT source_id FROM photos WHERE puppy_id = ? ORDER BY position', first.id);
  check('a new photo is added after it', r.status === 201 && rows.map((x) => x.source_id).join() === 'puppies/jonah-01.jpg,puppies/jonah-02.jpg', rows);
  r = await E.photo('jonah', 'puppies/not-a-photo.jpg', new TextEncoder().encode('not a photo'));
  check('a file that is not a photo is refused with the reason', r.status === 400 && /JPEG, PNG or WebP/.test(r.data.error || ''), r.data);
  r = await E.put('jonah', pup());
  check('the puppy answers with its photos', r.data.photos && r.data.photos.length === 2 && r.data.photos.every((x) => x.source_id), r.data.photos);

  // ---------------------------------------------------------------- going live is the plan's call
  r = await E.publish('jonah');
  rows = read('SELECT publication_state, payment_state FROM puppies WHERE id = ?', first.id);
  check('a kennel with no plan is told so, and the listing waits unpaid for the checkout', r.status === 200 && r.data.published === false && r.data.reason === 'no_plan'
    && rows[0].publication_state === 'draft' && rows[0].payment_state === 'unpaid', { data: r.data, rows });
  write("INSERT INTO breeder_plans (breeder_id, plan_key, status, updated_at) VALUES (?, 'starter', 'active', ?)", A.id, new Date().toISOString());
  r = await E.publish('jonah');
  rows = read('SELECT publication_state, payment_state, plan_listed FROM puppies WHERE id = ?', first.id);
  check('a kennel on a plan with room has it go live with no checkout', r.status === 200 && r.data.published === true && r.data.is_public === true
    && rows[0].publication_state === 'published' && rows[0].plan_listed === 1, { data: r.data, rows });
  r = await E.publish('jonah');
  check('asking again changes nothing', r.status === 200 && r.data.published === true && read("SELECT count(*) AS n FROM audit_log WHERE entity_id = ? AND action = 'puppy.plan_list'", first.id)[0].n === 1, r.data);
  r = await E.publish('jonah-twin');
  check('a puppy with no photo is not ready, and says why', r.status === 200 && r.data.published === false && r.data.reason === 'not_ready' && Array.isArray(r.data.problems), r.data);

  // ---------------------------------------------------------------- parents
  r = await E.parentPhoto(first.mom.id);
  check('a mom the editor made takes a photo', (r.status === 201 && r.data.ok) || (r.status === 200 && r.data.sent_back), r.data);
  r = await E.parentDoc(first.mom.id, 'certs/juli-patella.jpg', 'Patella OFA');
  const doc = r.data;
  r = await E.parentDoc(first.mom.id, 'certs/juli-patella.jpg', 'Patella OFA');
  rows = read('SELECT kind, visibility, title FROM documents WHERE parent_id = ?', first.mom.id);
  check('a health certificate is saved once, public, under its title', doc.id && r.data.repeated === true && rows.length === 1 && rows[0].kind === 'health' && rows[0].visibility === 'public' && rows[0].title === 'Patella OFA', rows);
  const hand = (await A.c.post('/api/parents', { name: `Hand Mom ${stamp}`, sex: 'female' })).data.id;
  r = await E.parentPhoto(hand);
  check('a mom the kennel saved by hand is left alone', r.status === 409, r.data);

  // ---------------------------------------------------------------- what follows the editor
  r = await E.put('jonah', pup({ price: 1450, name: 'Renamed', color: 'White', breeder_url: 'https://elsewhere.test/', born_on: '2026-10-01', description: 'Written by a machine.' }));
  rows = read('SELECT p.name, p.color, p.price_cents, p.description, p.breeder_url, p.availability, l.born_on FROM puppies p JOIN litters l ON l.id = p.litter_id WHERE p.id = ?', first.id);
  check('a later send changes the price', r.status === 200 && r.data.changed === true && rows[0].price_cents === 145000, rows[0]);
  // The deposit and the breeder's own application (Alex, 2026-12-29).
  const held = () => read('SELECT deposit_cents, apply_url FROM puppies WHERE id = ?', first.id)[0];
  const APPLY = 'https://kennel.test/apply.html?puppy=jonah';
  check('a send with no deposit or application leaves both empty', held().deposit_cents === null && held().apply_url === null, held());
  r = await E.put('jonah', pup({ price: 1450, deposit: 483, apply_url: APPLY }));
  check('a later send adds the deposit and the application link', r.status === 200 && r.data.changed === true && held().deposit_cents === 48300 && held().apply_url === APPLY, held());
  r = await E.put('jonah', pup({ price: 1450, deposit: 483, apply_url: APPLY }));
  check('the same deposit again changes nothing', r.status === 200 && r.data.changed === false, r.data);
  r = await E.put('jonah', pup({ price: 1450 }));
  check('and one that sends neither leaves them as they are', held().deposit_cents === 48300 && held().apply_url === APPLY, held());
  r = await E.put('jonah', pup({ price: 1450, deposit: 1450, apply_url: 'javascript:alert(1)' }));
  check('a deposit as big as the price and a link that is not a web address are left out', r.status === 200 && held().deposit_cents === 48300 && held().apply_url === APPLY, held());
  r = await E.put('dora', pup({ name: 'Dora', deposit: 533, apply_url: 'https://kennel.test/apply.html?puppy=dora' }));
  const dora = read("SELECT id, deposit_cents, apply_url FROM puppies WHERE source_id = 'dora' AND breeder_id = ?", A.id)[0];
  check('a first send can carry both', r.status === 201 && dora.deposit_cents === 53300 && /puppy=dora$/.test(dora.apply_url), dora);
  const { reserveProblem } = await import('../lib/connect.js');
  const ready = { is_public: 1, availability: 'available', account_id: 'acct_test', charges_enabled: 1, name: 'Dora', price_cents: 160000, deposit_cents: 53300 };
  check('a puppy with an application is never paid for here, even with Stripe connected', /application/.test(reserveProblem({}, { ...ready, apply_url: APPLY }, 'deposit') || '') && !/application/.test(reserveProblem({}, ready, 'deposit') || ''));
  await E.unlist('dora', true);
  check('and nothing else', rows[0].name === 'Jonah' && rows[0].color === 'Black and silver' && !rows[0].description && rows[0].breeder_url === 'https://kennel.test/puppy-jonah.html' && rows[0].born_on === '2026-11-01', rows[0]);
  const status = () => read('SELECT availability FROM puppies WHERE id = ?', first.id)[0].availability;
  const say = async (availability, was) => { r = await E.put('jonah', pup({ price: 1450, availability, ...(was ? { was } : {}) })); return r.status === 200 ? status() : r.data; };
  check('a puppy reserved in the editor is pending here', await say('pending', 'available') === 'pending', r.data);
  check('it stays pending while the editor still says so', await say('pending', 'pending') === 'pending' && r.data.changed === false, r.data);
  check('it is available again when the reservation is cleared', await say('available', 'pending') === 'available', r.data);
  write("UPDATE puppies SET availability = 'pending' WHERE id = ?", first.id);
  check('one the kennel marked pending here stays pending', await say('available', 'available') === 'pending', r.data);
  write("UPDATE puppies SET availability = 'placed' WHERE id = ?", first.id);
  check('one that went home here is not brought back by a reservation', await say('pending', 'available') === 'placed', r.data);
  check('or by a reservation being cleared', await say('available', 'pending') === 'placed', r.data);
  check('an adoption undone in the editor is undone here', await say('available', 'placed') === 'available', r.data);
  const paidId = `test-paid-${stamp}`;
  const cols = read('PRAGMA table_info(family_payments)').filter((c) => c.notnull && c.dflt_value == null).map((c) => c.name);
  const known = { id: paidId, puppy_id: first.id, breeder_id: read('SELECT breeder_id FROM puppies WHERE id = ?', first.id)[0].breeder_id, kind: 'deposit', status: 'paid', currency: 'usd', amount_cents: 60000, fee_cents: 0 };
  write(`INSERT INTO family_payments (${[...new Set([...cols, ...Object.keys(known)])].join(', ')}) VALUES (${[...new Set([...cols, ...Object.keys(known)])].map(() => '?').join(', ')})`,
    ...[...new Set([...cols, ...Object.keys(known)])].map((c) => known[c] ?? (c === 'livemode' ? 0 : /_at$/.test(c) ? new Date().toISOString() : /cents|percent|bp/.test(c) ? 0 : 'test')));
  await say('pending', 'available');
  check('a puppy with a deposit paid here stays pending when the editor clears its reservation', await say('available', 'pending') === 'pending', r.data);
  write('UPDATE family_payments SET refunded_cents = 60000 WHERE id = ?', paidId);
  check('and is available once that deposit is refunded', await say('available', 'pending') === 'available', r.data);
  write('DELETE FROM family_payments WHERE id = ?', paidId);
  r = await E.put('never-listed', pup({ name: 'Taken', availability: 'pending' }));
  check('a puppy already reserved is not listed', r.status === 400, r.data);
  r = await E.put('jonah', pup({ price: 1450, availability: 'placed' }));
  rows = read('SELECT availability, publication_state, payment_state FROM puppies WHERE id = ?', first.id);
  check('a puppy adopted in the editor is marked placed', r.status === 200 && rows[0].availability === 'placed', rows[0]);
  check('and its payment and publish states are untouched', rows[0].publication_state === 'published' && rows[0].payment_state === 'paid', rows[0]);
  r = await E.put('never-listed', pup({ name: 'Gone', availability: 'placed' }));
  check('a puppy already gone home is not listed', r.status === 400, r.data);
  r = await E.put('odd-breed', pup({ name: 'Odd', breed: 'no-such-breed' }));
  check('a breed the site does not have is refused, and says so', r.status === 400 && r.data.breed === true, r.data);

  // ---------------------------------------------------------------- a listing typed in by hand
  const mom = (await A.c.post('/api/parents', { name: `Rosie ${stamp}`, sex: 'female' })).data.id;
  r = await A.c.post('/api/puppies', { sex: 'female', color: 'Red', name: 'Biscuit', price: '1800', request_id: `test-request-${stamp}-1`, new_litter: { breed_id: 'breed-cavapoo', born_on: '2026-11-20', ready_on: '2027-01-15', mom_id: mom } });
  const typed = r.data.id;
  if (!typed) console.log('      typed puppy:', r.status, JSON.stringify(r.data));
  r = await E.put('biscuit', pup({ name: 'biscuit ', price: 1750, breed: 'cavapoo', born_on: '2026-11-20', mom: { source_id: 'rosie', name: `Rosie ${stamp}` }, dad: null }));
  rows = read("SELECT id, source_id, price_cents FROM puppies WHERE breeder_id = ? AND lower(name) = 'biscuit'", A.id);
  check('it is joined to the editor’s puppy, not listed twice', r.status === 200 && r.data.linked === true && rows.length === 1 && rows[0].id === typed && rows[0].source_id === 'biscuit', { status: r.status, linked: r.data.linked, typed, rows });
  check('and its price follows the editor from then on', rows[0].price_cents === 175000, rows[0]);
  check('its hand-made mom is not the editor’s', r.data.mom && r.data.mom.from_editor === false, r.data.mom);

  // ---------------------------------------------------------------- a kennel listed free (migrations/0137)
  const F = await kennel('f');
  r = await admin.post(`/api/breeders/${F.id}/listing-key`, {});
  const EF = editor(r.data.key);
  const told = 'He is a playful boy who loves the children.\n\nHe goes home with his blanket.';
  r = await EF.put('percy', pup({ name: 'Percy', description: told,
    mom: { source_id: 'fern', name: `Fern ${stamp}`, breed: 'no-such-breed', registry: 'AKC', registration: 'TS12345678', weight_lb: 12 },
    dad: { source_id: 'reed', name: `Reed ${stamp}`, breed: 'miniature-schnauzer', registry: 'Made Up', registration: 'X1', weight_lb: 14 } }));
  const percy = r.data;
  rows = read('SELECT description FROM puppies WHERE id = ?', percy.id);
  check('the kennel’s own words go with the first send', r.status === 201 && rows[0].description === told, rows);
  rows = read('SELECT sex, breed, registry, registration FROM parent_dogs WHERE breeder_id = ? ORDER BY sex', F.id);
  check('a new parent takes its registration, and a breed or registry the site does not know is left out', rows[0].registry === 'AKC' && rows[0].registration === 'TS12345678' && rows[0].breed === null
    && rows[1].breed === 'miniature-schnauzer' && rows[1].registry === null && rows[1].registration === null, rows);
  r = await EF.put('percy', pup({ name: 'Percy', description: 'Something else.' }));
  const words = () => read('SELECT description FROM puppies WHERE id = ?', percy.id)[0].description;
  await EF.put('percy', pup({ name: 'Percy', description: 'Something else.', description_was: 'Not these.' }));
  check('later words do not replace what is there', words() === told);
  await EF.put('percy', pup({ name: 'Percy', description: 'New words.', description_was: told }));
  check('unless they replace the editor’s own last words', words() === 'New words.');
  await EF.put('percy', pup({ name: 'Percy' }));
  check('an editor that sends no description changes none', words() === 'New words.');
  await EF.put('percy', pup({ name: 'Percy', description: null, description_was: 'New words.' }));
  await EF.put('percy', pup({ name: 'Percy', description: told, description_was: null }));
  check('taken out and written again, it follows', words() === told);
  for (let i = 1; i <= 8; i++) { r = await EF.photo('percy', `puppies/percy-0${i}.jpg`); if (r.data.quality === 'pass') break; }
  r = await EF.list();
  check('no kennel is listed free until an owner says so', r.data.free === false && r.data.fee_cents === 1499, r.data);
  r = await EF.publish('percy');
  check('so the listing waits for its payment', r.data.published === false && r.data.reason === 'no_plan', r.data);
  r = await admin.put(`/api/breeders/${F.id}/plan`, { list_free: true });
  check('the switch turns on, and the kennel page says so', r.status === 200 && r.data.plan.list_free === true && r.data.plan.premier_enabled === false, r.data && r.data.plan);
  r = await admin.put(`/api/breeders/${F.id}/plan`, { premier_enabled: false, limit_override: null });
  check('another plan setting leaves it alone', r.data.plan.list_free === true, r.data && r.data.plan);
  check('and it is in the activity record', /"list_free":1/.test((read("SELECT after_json FROM audit_log WHERE action = 'plan.settings' AND entity_id = ? ORDER BY id LIMIT 1", F.id)[0] || {}).after_json || ''));
  r = await EF.list();
  check('the editor is told there is no fee', r.data.free === true && r.data.fee_cents === 0, r.data);
  r = await F.c.post('/api/checkouts', { puppy_ids: [percy.id] });
  check('a page still offering payment cannot charge', r.status === 409 && read('SELECT count(*) AS n FROM checkouts WHERE breeder_id = ?', F.id)[0].n === 0, r.data);
  r = await EF.checkout();
  rows = read('SELECT publication_state, payment_state, comp_basis, plan_listed FROM puppies WHERE id = ?', percy.id);
  check('one already waiting goes up free from the pay button', r.status === 200 && r.data.free === true && r.data.count === 1 && rows[0].publication_state === 'published'
    && rows[0].payment_state === 'comped' && rows[0].comp_basis === 'free' && !rows[0].plan_listed, { d: r.data, rows });
  r = await EF.put('wren', pup({ name: 'Wren' }));
  r = await EF.publish('wren');
  check('free still needs a photo', r.data.published === false && r.data.reason === 'not_ready', r.data);
  for (let i = 1; i <= 8; i++) { r = await EF.photo('wren', `puppies/wren-0${i}.jpg`); if (r.data.quality === 'pass') break; }
  r = await EF.publish('wren');
  check('a new one goes live with no payment step', r.data.published === true && r.data.is_public === true && r.data.payment_state === 'comped', r.data);
  r = await F.c.get('/api/listings');
  check('the portal knows too', r.data.list_free === true, Object.keys(r.data));
  r = await EF.put('ivy', pup({ name: 'Ivy' }));
  for (let i = 1; i <= 8; i++) { const q = await EF.photo('ivy', `puppies/ivy-0${i}.jpg`); if (q.data.quality === 'pass') break; }
  r = await F.c.post('/api/listings/plan', { puppy_ids: [r.data.id] });
  check('and lists free from its own button', r.status === 200 && r.data.free === true && r.data.listed === 1, r.data);
  await admin.put(`/api/breeders/${F.id}/plan`, { list_free: false });
  r = await EF.put('oak', pup({ name: 'Oak' }));
  for (let i = 1; i <= 8; i++) { const q = await EF.photo('oak', `puppies/oak-0${i}.jpg`); if (q.data.quality === 'pass') break; }
  r = await EF.publish('oak');
  check('off again, a new one waits for payment and the free ones stay up', r.data.published === false && r.data.reason === 'no_plan'
    && read("SELECT count(*) AS n FROM puppies WHERE breeder_id = ? AND payment_state = 'comped' AND publication_state = 'published'", F.id)[0].n === 3, r.data);

  // ---------------------------------------------------------------- one kennel cannot reach another
  r = await admin.post(`/api/breeders/${B.id}/listing-key`, {});
  const EB = editor(r.data.key);
  r = await EB.put('jonah', pup({ name: 'Theirs' }));
  rows = read("SELECT breeder_id, name FROM puppies WHERE source_id = 'jonah' AND breeder_id IN (?, ?) ORDER BY created_at", A.id, B.id);
  check('the same editor id in another kennel is its own puppy', r.status === 201 && rows.length === 2 && rows[1].breeder_id === B.id && rows[0].name === 'Jonah', rows);
  r = await EB.parentPhoto(first.mom.id);
  const r2 = await EB.parentDoc(first.mom.id, 'certs/x.jpg', 'X');
  check('another kennel’s key cannot touch this kennel’s mom', r.status === 404 && r2.status === 404, [r.status, r2.status]);
  r = await EB.list();
  check('a kennel with no plan is told so', r.data.plan === null, r.data.plan);
  check('and sees only its own puppies', r.data.puppies.length === 1 && r.data.puppies[0].name === 'Theirs', r.data.puppies);

  // ---------------------------------------------------------------- paying and letting go, from the editor
  r = await EB.checkout();
  check('a puppy with no photo cannot be paid for, and the answer says why', r.status === 400 && r.data.problems && r.data.problems.length === 1, r.data);
  for (let i = 1; i <= 8 && r.status !== 201; i++) {
    await EB.photo('jonah', `puppies/theirs-0${i}.jpg`);
    r = await EB.checkout();
  }
  rows = read("SELECT c.status, c.quantity FROM checkouts c WHERE c.breeder_id = ? ORDER BY c.created_at DESC LIMIT 1", B.id);
  check('the editor gets a payment page for its waiting puppy', r.status === 201 && /^http/.test(r.data.url || '') && r.data.count === 1 && rows[0] && rows[0].quantity === 1 && rows[0].status === 'open', [r.status, r.data, rows]);
  r = await EB.checkout();
  check('a puppy already in a checkout is not put in a second one', r.status === 400, [r.status, r.data]);
  const theirs = read("SELECT id FROM puppies WHERE source_id = 'jonah' AND breeder_id = ?", B.id)[0].id;
  r = await EB.unlist('jonah');
  rows = read('SELECT source_id, publication_state, (SELECT count(*) FROM photos ph WHERE ph.puppy_id = p.id AND ph.source_id IS NOT NULL) AS marked FROM puppies p WHERE id = ?', theirs);
  check('letting go leaves the listing as it is and forgets the editor id', r.status === 200 && r.data.removed === false && rows[0].source_id === null && rows[0].publication_state === 'draft' && rows[0].marked === 0, [r.status, rows]);
  r = await EB.unlist('jonah');
  check('a puppy the editor is not following is not found', r.status === 404, r.status);
  r = await EB.put('jonah', pup({ name: 'Theirs' }));
  rows = read("SELECT id FROM puppies WHERE source_id = 'jonah' AND breeder_id = ?", B.id);
  check('listing her again joins the same listing', r.status === 200 && rows.length === 1 && rows[0].id === theirs, [r.status, rows]);
  r = await EB.unlist('jonah', true);
  rows = read('SELECT source_id, publication_state FROM puppies WHERE id = ?', theirs);
  check('taking her off removes the listing', r.status === 200 && r.data.removed === true && rows[0].publication_state === 'archived' && rows[0].source_id === null, [r.status, rows]);
  r = await EB.put('jonah', pup({ name: 'Theirs' }));
  rows = read("SELECT id FROM puppies WHERE source_id = 'jonah' AND breeder_id = ?", B.id);
  check('and listing her after that makes a new listing', r.status === 201 && rows.length === 1 && rows[0].id !== theirs, [r.status, rows]);
  rows = read("SELECT action FROM audit_log WHERE entity_id = ? AND action IN ('puppy.unlink', 'puppy.archive')", theirs);
  check('both are in the audit log', rows.filter((x) => x.action === 'puppy.unlink').length === 2 && rows.filter((x) => x.action === 'puppy.archive').length === 1, rows);

  // ---------------------------------------------------------------- several photos at once
  await EB.put('trio', pup({ name: 'Trio' }));
  const four = await Promise.all([3, 1, 0, 2].map((n) => EB.photo('trio', `puppies/trio-${n}.jpg`, PHOTO, n)));
  rows = read("SELECT ph.source_id FROM photos ph JOIN puppies p ON p.id = ph.puppy_id WHERE p.source_id = 'trio' AND p.breeder_id = ? ORDER BY ph.position", B.id);
  check('photos sent together keep the order the editor gave them', four.every((x) => x.status === 201) && rows.map((x) => x.source_id.slice(-5, -4)).join('') === '0123', [four.map((x) => x.status), rows]);
  r = await EB.put('trio', pup({ name: 'Trio' }));
  check('and the answer says where the next one goes', r.data.next_position === 4, r.data.next_position);
  r = await EB.photo('trio', 'puppies/trio-9.jpg');
  rows = read("SELECT position FROM photos WHERE source_id = 'puppies/trio-9.jpg' AND breeder_id = ?", B.id);
  check('a photo sent with no place goes last', rows.length === 1 && rows[0].position === 4, rows);

  // ---------------------------------------------------------------- the editor's order
  const trio = () => read("SELECT ph.source_id, ph.position FROM photos ph JOIN puppies p ON p.id = ph.puppy_id WHERE p.source_id = 'trio' AND p.breeder_id = ? ORDER BY ph.position", B.id);
  const tag = () => trio().map((x) => (x.source_id ? x.source_id.slice(-5, -4) : 'h')).join('');
  const ph = (...n) => n.map((x) => `puppies/trio-${x}.jpg`);
  write("UPDATE photos SET source_id = NULL WHERE source_id IN ('puppies/trio-0.jpg', 'puppies/trio-1.jpg') AND breeder_id = ?", B.id);
  r = await EB.order('trio', { first: ph(9, 3), last: ph(2) });
  check('new photos lead, the kennel’s own keep their place behind them, and later ones follow', r.data.changed === true && tag() === '93hh2' && trio().every((x, i) => x.position === i), [r.data, tag()]);
  r = await EB.order('trio', { first: ph(9, 3), last: ph(2) });
  check('the same order again changes nothing', r.data.changed === false, r.data);
  r = await EB.order('trio', { first: ph(7) });
  check('a photo that is not here is passed over', r.status === 200 && tag() === '93hh2', [r.status, tag()]);
  r = await E.order('trio', { first: ph(2) });
  check('another kennel’s key cannot order them', r.status === 404 && tag() === '93hh2', r.status);

  // ---------------------------------------------------------------- a status marked by hand, at the join
  await EB.put('marked', pup({ name: 'Marked' }));
  await EB.unlist('marked');
  write("UPDATE puppies SET availability = 'placed' WHERE name = 'Marked' AND breeder_id = ?", B.id);
  r = await EB.put('marked', pup({ name: 'Marked' }));
  check('joining a listing the kennel marked placed leaves it placed', r.data.linked === true && r.data.availability === 'placed', r.data);

  // ---------------------------------------------------------------- replacing and switching off
  r = await admin.post(`/api/breeders/${A.id}/listing-key`, {});
  const keyA2 = r.data.key;
  r = await E.list();
  const old = r.status;
  r = await editor(keyA2).list();
  check('a replaced key stops and the new one works', old === 401 && r.status === 200 && keyA2 !== keyA, [old, r.status]);
  r = await admin.req('DELETE', `/api/breeders/${A.id}/listing-key`);
  const off = r.status;
  r = await editor(keyA2).put('jonah', pup());
  check('a key Amber switches off is refused', off === 200 && r.status === 401, [off, r.status]);
  r = await admin.get(`/api/breeders/${A.id}`);
  check('the kennel page says it is off', r.data.listing_key && r.data.listing_key.on === false, r.data.listing_key);
  rows = read("SELECT count(*) AS n FROM audit_log WHERE entity_id = ? AND action LIKE 'breeder.listing_key.%'", A.id);
  check('making, replacing and switching off are in the audit log', rows[0].n >= 3, rows);

  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
