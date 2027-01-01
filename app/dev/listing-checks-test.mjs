// The checks that ask before a likely mistake is saved (Alex, 2026-12-30, lib/checks.js, migrations/0138),
// against the running local portal and admin.
//
//   node app/dev/listing-checks-test.mjs
//
// A go-home date over 26 weeks after birth, a listing with no birth date, one photo on two puppies, a
// description that names another puppy, a status the kennel's own editor does not agree with, and one mom
// with two litters inside 150 days. Since 2027-01-01 also a birth date over a year old, a listing with no sex or
// color, a description whose color the record does not have, and likely spelling slips.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Client, mailLink, usePasswordLink } from './e2e.mjs';
import { localD1File } from './node-env.mjs';
import { otherPuppyNamed, checkDates, checkOldBirth } from '../lib/checks.js';
import { slips, colorDisagrees } from '../lib/words.js';
import { phoneAs } from '../lib/store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const SMALL = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg')));
const LARGE = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test-1200.jpg')));
const jpeg = { ask: true, headers: { 'content-type': 'image/jpeg' } };

let passes = 0, fails = 0;
function check(label, ok, detail) {
  if (ok) passes += 1; else fails += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n        ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 400)}` : ''}`);
}
function db(command, ...args) {
  const d = new DatabaseSync(localD1File());
  try { d.exec('PRAGMA busy_timeout = 5000'); const s = d.prepare(command); return /^\s*select/i.test(command) ? s.all(...args) : s.run(...args); } finally { d.close(); }
}
const asks = (r, name) => r.status === 409 && r.data.confirm === name;

// ---------------------------------------------------------------- the rules on their own
const named = (d, n, others, skip) => { const h = otherPuppyNamed(d, n, others, skip); return h && h.name; };
check('a description that names another puppy is caught', named('Butch is a lilac male.', 'Boss', ['Butch']) === 'Butch');
check('a description that names both puppies is not', named('Boss plays with his brother Butch.', 'Boss', ['Butch']) === null);
check('a word that is also a name is not', named('She brings joy to every day.', 'Bella', ['Joyful', 'Joy']) === null && named('Full of hope.', 'Bella', ['Hope']) === null);
check('a name inside a longer word is not', named('A Bellaire family raised her.', 'Daisy', ['Bella']) === null);
check('the mom and the kennel name are not', named('Her mom Ruby lives at Bella Acres.', 'Daisy', ['Ruby', 'Bella'], ['Ruby', 'Bella Acres']) === null);
check('the portal\'s stand-in names are not', named('Girl 1 is sweet.', 'Daisy', ['Girl 1']) === null);
const dates = (b, r, before, o) => { try { checkDates({ born_on: b, ready_on: r }, before, o); return 'ok'; } catch (e) { return e.status; } };
check('26 weeks saves and a day more does not', dates('2026-01-01', '2026-07-02') === 'ok' && dates('2026-01-01', '2026-07-03') === 400);
check('dates that did not change are left alone', dates('2026-01-01', '2027-01-03', { born_on: '2026-01-01', ready_on: '2027-01-03' }) === 'ok');

const oldBirth = (b, before, o) => { try { checkOldBirth({ born_on: b }, before, { at: Date.parse('2027-01-01T12:00:00Z'), ...o }); return 'ok'; } catch (e) { return e.extra.confirm; } };
check('a birth date a year ago to the day saves and a day earlier asks', oldBirth('2026-01-01') === 'ok' && oldBirth('2025-12-31') === 'old');
check('unless it did not change, or was answered', oldBirth('2025-02-23', { born_on: '2025-02-23' }) === 'ok' && oldBirth('2025-02-23', null, { confirm: ['old'] }) === 'ok');
const meant = (t, n) => slips(t, n).map((x) => x.meant).join();
check('real words in the wrong place are caught', meant("You won't find a sweeter puppy that Jovie!") === 'than' && meant('Stormi is as sweet and she is beautiful!') === 'as' && meant('finding is forever family') === 'his or its');
check('so are misspellings, a stray mark and a semicolon typed for an apostrophe', meant('He likes belly rubes') === 'rubs' && meant('***Hobbs is here') === 'nothing' && meant('Puppy will have it;s first vaccines') === "it's");
check('ordinary words, and the puppy\'s own name, are not', meant('She is very very sweet, a one-year guarantee, an eager boy. He had had a nap.') === '' && meant('Gurl is sweet.', ['Gurl']) === '');
check('a color in common is agreement', colorDisagrees('a handsome brindle and white coat', 'Brindle') === null && colorDisagrees('a golden coat', 'Yellow') === null);
check('blue eyes and a heart of gold are not a coat', colorDisagrees('He has blue eyes and a heart of gold.', 'Red') === null && colorDisagrees('her red coat', null) === null);
check('a red coat on a yellow puppy is caught', colorDisagrees('dark eyes and a handsome red coat', 'Yellow') === 'red coat');
check('ten digits are written as a phone number and anything else is kept', phoneAs('5745550144') === '574-555-0144' && phoneAs('(574) 555-0144') === '574-555-0144' && phoneAs('574-555-0144 ext 2') === '574-555-0144 ext 2' && phoneAs(null) === null);

// ---------------------------------------------------------------- a kennel, the breeder and staff on it
const admin = new Client(ADMIN);
const stamp = Date.now().toString(36);
const email = `checks-${stamp}@breeders.test`;
const breed = (await admin.get('/api/breeds')).data[0].id;
let r = await admin.post('/api/breeders', { email, business_name: `Checks ${stamp}`, contact_name: 'Pat Example', public_phone: '555-0144', city: 'Goshen', state: 'IN', breed_ids: [breed], invite: true });
const kennel = r.data.breeder.id;
const mine = new Client(PORTAL);
await usePasswordLink(mine, await mailLink(email));
r = await admin.post(`/api/breeders/${kennel}/manage`, {});
const staff = new Client(PORTAL);
const u = new URL(r.data.url);
await staff.get(u.pathname + u.search);
const puppy = async (id) => (await mine.get('/api/listings')).data.litters.flatMap((l) => l.puppies).find((p) => p.id === id);
const litterOf = async (id) => (await mine.get('/api/listings')).data.litters.find((l) => l.id === id);

// ---------------------------------------------------------------- dates
const late = { breed_id: breed, born_on: '2026-12-09', ready_on: '2027-12-03' };
r = await mine.post('/api/litters', late);
check('a breeder is stopped on a go-home date a year late', r.status === 400 && /51 weeks/.test(r.data.error), r.data);
r = await mine.post('/api/litters', { ...late, confirm: ['dates'] });
check('and cannot wave it through', r.status === 400, r.data);
r = await staff.post('/api/litters', late);
check('staff are asked', asks(r, 'dates'), r.data);
r = await staff.post('/api/litters', { ...late, confirm: ['dates'] });
check('and can say the dates are right', r.status === 201, r.data);
const old = await litterOf(r.data.id);
r = await mine.put(`/api/litters/${old.id}`, { ...late, description: 'Raised indoors.', version: old.version });
check('the breeder can still edit the rest of that litter', r.status === 200, r.data);
r = await admin.put(`/api/litters/${old.id}`, { ready_on: '2027-12-10', version: old.version + 1 });
check('the admin is asked too', asks(r, 'dates'), r.data);
r = await mine.post('/api/puppies', { sex: 'female', color: 'Red', new_litter: late, name: 'Nixon', price: '900' });
check('Add a puppy with a new litter is held to it', r.status === 400 && /weeks/.test(r.data.error), r.data);

// ---------------------------------------------------------------- birth date
r = await mine.post('/api/puppies', { new_litter: { breed_id: breed }, name: 'Boss', price: '900' });
check('a draft saves with no birth date', r.status === 201, r.data);
const boss = r.data.id, litter = r.data.litter_id;
r = await mine.req('POST', `/api/puppies/${boss}/photos`, SMALL, jpeg);
check('a first photo goes on with no question', r.status === 201, r.data);
db("UPDATE photos SET quality = 'pass' WHERE puppy_id = ?", boss);
let p = await puppy(boss);
check('the portal says the birth date is missing', p.pay_block === 'Needs a birth date on its litter.' && p.needs.includes('a birth date on its litter'), [p.pay_block, p.needs]);
r = await mine.post('/api/checkouts', { puppy_ids: [boss] });
check('it cannot be paid for', r.status === 400, r.data);
r = await admin.post(`/api/puppies/${boss}/comp`, { basis: 'free' });
check('staff cannot list it free either', r.status === 400 && /birth date/.test(r.data.error), r.data);
let l = await litterOf(litter);
r = await mine.put(`/api/litters/${litter}`, { breed_id: breed, born_on: '2026-11-20', ready_on: '2027-01-15', version: l.version });
p = await puppy(boss);
check('with a birth date it still needs its sex and color', r.status === 200 && p.pay_block === 'Needs male or female and a color.' && p.needs.join() === 'male or female,a color', [r.data, p.pay_block, p.needs]);
r = await mine.post('/api/checkouts', { puppy_ids: [boss] });
check('it cannot be paid for without them', r.status === 400, r.data);
r = await admin.post(`/api/puppies/${boss}/comp`, { basis: 'free' });
check('nor listed free', r.status === 400 && /male or female and a color/.test(r.data.error), r.data);
const bossIs = async (more) => mine.put(`/api/puppies/${boss}`, { name: 'Boss', price: '900', sex: 'male', color: 'Lilac', version: (await puppy(boss)).version, ...more });
r = await bossIs();
p = await puppy(boss);
check('with both it can be paid for', r.status === 200 && !p.pay_block, [r.data, p.pay_block]);
r = await bossIs({ description: 'Boss is a handsome red boy.' });
check('a color the record does not have asks, naming both', asks(r, 'color') && /"red boy"/.test(r.data.error) && /Lilac/.test(r.data.error), r.data);
r = await bossIs({ description: 'Meet out sweet boy Boss!' });
check('a likely spelling slip asks and quotes it', asks(r, 'spelling') && /"out"/.test(r.data.error) && /meant as our/.test(r.data.error) && !(await puppy(boss)).description, r.data);
r = await bossIs({ description: 'Meet out red boy Boss! He has lovely red fur.', confirm: ['color'] });
check('one question follows another', r.status === 200 || asks(r, 'spelling'), r.data);
r = await bossIs({ description: 'Meet out sweet boy Boss!', confirm: ['spelling'] });
check('a yes saves the words as written', r.status === 200, r.data);
r = await bossIs({ description: 'Meet out sweet boy Boss!', price: '950' });
check('and words that did not change are not asked about again', r.status === 200, r.data);
r = await admin.put(`/api/puppies/${boss}`, { description: 'Boss has a red coat.', version: (await puppy(boss)).version });
check('the admin is asked as well', asks(r, 'color'), r.data);
l = await litterOf(litter);
r = await mine.put(`/api/litters/${litter}`, { breed_id: breed, born_on: '2024-11-20', ready_on: '2025-01-15', version: l.version });
check('a birth date over a year old asks', asks(r, 'old') && /November 20, 2024/.test(r.data.error), r.data);
r = await admin.put(`/api/litters/${litter}`, { born_on: '2024-11-20', ready_on: '2025-01-15', version: l.version });
check('from the admin too', asks(r, 'old'), r.data);
r = await admin.post(`/api/puppies/${boss}/comp`, { basis: 'free' });
check('and listed free', r.status === 200, r.data);
l = await litterOf(litter);
r = await mine.put(`/api/litters/${litter}`, { breed_id: breed, born_on: '', ready_on: '', version: l.version });
check('the birth date cannot be taken off a listed litter', r.status === 400 && /birth date/.test(r.data.error), r.data);

// ---------------------------------------------------------------- one photo on two puppies
r = await mine.post('/api/puppies', { sex: 'female', color: 'Blue', litter_id: litter, name: 'Butch', price: '900', description: 'Butch is a blue boy.' });
const butch = r.data.id;
r = await mine.req('POST', `/api/puppies/${butch}/photos`, SMALL, jpeg);
check('the same photo on a second puppy asks and names the first', asks(r, 'photo') && /already on Boss/.test(r.data.error), r.data);
check('nothing was stored', db('SELECT COUNT(*) AS n FROM photos WHERE puppy_id = ?', butch)[0].n === 0);
r = await admin.req('POST', `/api/puppies/${butch}/photos`, SMALL, jpeg);
check('the admin upload asks too', asks(r, 'photo'), r.data);
r = await mine.req('POST', `/api/puppies/${butch}/photos`, LARGE, jpeg);
check('a different photo goes on with no question', r.status === 201, r.data);
r = await mine.req('POST', `/api/puppies/${butch}/photos?confirm=photo`, SMALL, jpeg);
check('it goes on when the person says so', r.status === 201, r.data);
const waiting = async () => (await admin.get('/api/attention')).data;
let w = (await waiting()).shared_photos.filter((x) => x.puppy_id === butch);
check('and Waiting on you shows the pair', w.length === 1 && w[0].other === 'Boss' && w[0].photos === 1, w);
r = await admin.post(`/api/puppies/${butch}/shared-photos-right`, {});
w = (await waiting()).shared_photos.filter((x) => x.puppy_id === butch);
check('They are right takes it off', r.status === 200 && !w.length, [r.data, w]);

// ---------------------------------------------------------------- one mom, two litters close together
const parent = async (name, sex) => (await mine.post('/api/parents', { name, sex })).data;
const kallie = await parent('Kallie', 'female'), ruby = await parent('Ruby', 'female');
check('two moms are on the kennel', !!kallie.id && !!ruby.id, [kallie, ruby]);
// These births are more than a year back, so that question is answered already.
const gapLitter = (born_on, mom_id, more) => ({ breed_id: breed, born_on, mom_id, confirm: ['old'], ...more });
r = await mine.post('/api/litters', gapLitter('2025-07-16', kallie.id));
const first = r.data.id;
check('her first litter saves with no question', r.status === 201, r.data);
r = await mine.post('/api/litters', gapLitter('2025-10-23', kallie.id));
check('a second one 99 days later asks, naming her and the date', asks(r, 'litters') && /Kallie already has a litter born July 16, 2025, 99 days/.test(r.data.error), r.data);
r = await mine.post('/api/litters', gapLitter('2025-07-16', kallie.id));
check('one born the same day asks if it is the same litter', asks(r, 'litters') && /same day/.test(r.data.error), r.data);
r = await mine.post('/api/litters', gapLitter('2025-12-13', kallie.id));
check('150 days apart does not ask', r.status === 201, r.data);
db('DELETE FROM litters WHERE id = ?', r.data.id);
r = await mine.post('/api/litters', gapLitter('2025-10-23', ruby.id));
const second = r.data.id;
check('another mom on the same date does not ask', r.status === 201, r.data);
const row = (id) => db('SELECT * FROM litters WHERE id = ?', id)[0];
r = await mine.put(`/api/litters/${second}`, { ...gapLitter('2025-10-23', kallie.id), version: row(second).version });
check('changing the mom on a saved litter asks', asks(r, 'litters') && row(second).mom_id === ruby.id, r.data);
r = await admin.put(`/api/litters/${second}`, { mom_id: kallie.id, version: row(second).version });
check('from the admin as well', asks(r, 'litters'), r.data);
r = await mine.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: second, name: 'Pip', price: '900', parents: { mom_id: kallie.id, version: row(second).version } });
check('and when the mom is changed from a puppy', asks(r, 'litters') && !db("SELECT id FROM puppies WHERE name = 'Pip' AND breeder_id = ?", kennel).length, r.data);
r = await mine.post('/api/puppies', { sex: 'female', color: 'Red', new_litter: gapLitter('2025-10-23', kallie.id), name: 'Pip', price: '900', confirm: ['old'] });
check('and for a puppy with a new litter', asks(r, 'litters'), r.data);
r = await mine.put(`/api/litters/${second}`, { ...gapLitter('2025-10-23', kallie.id), version: row(second).version, confirm: ['litters'] });
check('it saves when the person says both are right', r.status === 200 && row(second).mom_id === kallie.id, r.data);
r = await mine.put(`/api/litters/${second}`, { ...gapLitter('2025-10-24', kallie.id, { description: 'Seven puppies.' }), version: row(second).version });
check('and a later edit of that litter does not ask again', r.status === 200, r.data);
await mine.req('DELETE', `/api/litters/${first}`);
r = await mine.post('/api/litters', gapLitter('2025-06-01', kallie.id));
check('a removed litter that went home still counts', asks(r, 'litters') && /July 16, 2025/.test(r.data.error), r.data);
db("UPDATE litters SET archived_at = '2025-07-20T00:00:00Z' WHERE id = ?", first);
r = await mine.post('/api/litters', gapLitter('2025-05-01', kallie.id));
check('one removed days after its birth date was a mistake and does not', r.status === 201, r.data);

// ---------------------------------------------------------------- the description
p = await puppy(butch);
const form = (x, more) => ({ name: x.name, price: '900', availability: x.availability, description: x.description, version: x.version, ...more });
r = await mine.put(`/api/puppies/${butch}`, form(p, { description: 'Boss is a blue boy.' }));
check('a description that names Boss asks', asks(r, 'name') && /names Boss/.test(r.data.error), r.data);
r = await admin.put(`/api/puppies/${butch}`, { description: 'Boss is a blue boy.', version: p.version });
check('from the admin as well', asks(r, 'name'), r.data);
r = await mine.put(`/api/puppies/${butch}`, form(p, { description: 'Boss is a blue boy.', confirm: ['name'] }));
check('it saves as written when the person says so', r.status === 200, r.data);
p = await puppy(butch);
r = await mine.put(`/api/puppies/${butch}`, form(p, { price: '950' }));
check('and a later save of something else does not ask again', r.status === 200, r.data);

// ---------------------------------------------------------------- the kennel's own editor
r = await admin.post(`/api/breeders/${kennel}/listing-key`, {});
const key = r.data.key;
check('the kennel has an editor key', !!key, r.data);
db("UPDATE listing_keys SET editor_url = 'https://editor.example.test' WHERE breeder_id = ?", kennel);
const slug = (await admin.get('/api/breeds')).data[0].slug;
const send = async (more) => { const res = await fetch(`${PORTAL}/api/auto/puppies/winter-${stamp}`, { method: 'PUT', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Winter', price: '900', breed: slug, born_on: '2026-11-20', availability: 'available', ...more }) }); return { status: res.status, data: await res.json() }; };
r = await send({});
check('the editor sends Winter', r.status === 201, r.data);
const winter = r.data.id;
r = await send({ availability: 'pending', was: 'available' });
check('and reserves Winter', r.status === 200 && r.data.availability === 'pending', r.data);
db("UPDATE puppies SET publication_state = 'published', payment_state = 'comped' WHERE id = ?", winter);
p = await puppy(winter);
r = await mine.put(`/api/puppies/${winter}/availability`, { availability: 'placed', version: p.version });
check('marking Winter adopted here asks and links the editor', asks(r, 'status') && /still says Winter is reserved/.test(r.data.error) && r.data.link === 'https://editor.example.test', r.data);
r = await admin.put(`/api/puppies/${winter}`, { availability: 'placed', version: p.version });
check('from the admin as well', asks(r, 'status'), r.data);
r = await mine.put(`/api/puppies/${winter}/availability`, { availability: 'placed', version: p.version, confirm: ['status'] });
check('it goes through when the person says so', r.status === 200, r.data);
const differs = async () => (await waiting()).status_differs.filter((x) => x.puppy_id === winter);
w = await differs();
check('and Waiting on you shows the difference', w.length === 1 && w[0].availability === 'placed' && w[0].source_status === 'pending', w);
r = await send({ availability: 'placed', was: 'pending' });
check('once the editor agrees it leaves the list', r.status === 200 && !(await differs()).length, r.data);
p = await puppy(boss);
r = await mine.put(`/api/puppies/${boss}/availability`, { availability: 'placed', version: p.version });
check('a puppy the kennel typed in here is marked adopted with no question', r.status === 200, r.data);
r = await admin.post(`/api/breeders/${kennel}/listing-key`, {});
check('a new key keeps the editor address', db('SELECT editor_url FROM listing_keys WHERE breeder_id = ? AND revoked_at IS NULL', kennel)[0].editor_url === 'https://editor.example.test', r.data);

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
