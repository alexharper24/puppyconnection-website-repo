// Two practice kennels for looking at the Plan page by hand, on the local Workers in practice mode.
// One has no plan and three drafts. The other is on Starter at a limit of 2 with two puppies listed
// and two drafts, and has Premier turned on. Prints each kennel's sign-in address.
//
//   PORTAL=http://localhost:8817 ADMIN=http://localhost:8818 node app/dev/plans-fixture.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, signUp } from './e2e.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const FORM = { headers: { 'content-type': 'application/x-www-form-urlencoded' } };
const stamp = Date.now().toString(36);
const admin = new Client(ADMIN);
const jpg = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg')));

async function kennel(tag, name, puppies) {
  const email = `look-${tag}-${stamp}@breeders.test`;
  const c = (await signUp(email, name)).c;
  const me = (await c.get('/api/me')).data;
  await c.put('/api/profile', { version: me.profile.version, business_name: name, public_phone: '555-0100', city: 'Goshen', state: 'IN', description: 'A practice kennel.' });
  await c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  await admin.post(`/api/breeders/${me.id}/approve`, {});
  const litter = (await c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-09-01', ready_on: '2026-10-27' })).data.id;
  const ids = [];
  for (const n of puppies) {
    const r = await c.post('/api/puppies', { color: 'Red', litter_id: litter, name: n, sex: 'female', price: '2000' });
    await c.req('POST', `/api/puppies/${r.data.id}/photos`, jpg, { headers: { 'content-type': 'image/jpeg' } });
    ids.push(r.data.id);
  }
  return { c, id: me.id, email, ids };
}

const none = await kennel('none', 'Maple Lane Havanese', ['Daisy', 'Clover', 'Fern']);
const full = await kennel('full', 'Cedar Hollow Puppies', ['Poppy', 'Hazel', 'Wren', 'Olive']);
await admin.req('PUT', `/api/breeders/${full.id}/plan`, { premier_enabled: true, limit_override: null });
let r = await full.c.post('/api/plan/checkout', { plan: 'starter' });
const p = new URL(r.data.url).pathname;
r = await full.c.req('POST', `${p}/pay`, new URLSearchParams({}), FORM);
await full.c.get(new URL(r.location).pathname + new URL(r.location).search);
await admin.req('PUT', `/api/breeders/${full.id}/plan`, { premier_enabled: true, limit_override: 2 });
r = await full.c.post('/api/listings/plan', { puppy_ids: full.ids.slice(0, 2) });
console.log(JSON.stringify({ no_plan: none.email, at_limit: full.email, listed: r.data.listed }));
