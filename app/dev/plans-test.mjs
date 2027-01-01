// Subscription plans (lib/plans.js, migrations/0129), against an in-memory database built from
// schema.sql. No server is needed:  node app/dev/plans-test.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { PLANS, canPublishWithoutCheckout, publishOnPlan } from '../lib/plans.js';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `\n      ${JSON.stringify(detail)}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}

// A D1 stand-in over node:sqlite: prepare, bind, first, all, run and batch, with meta.changes.
export function d1(db) {
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try {
        const out = list.map((s) => (/^\s*SELECT/i.test(s.sql) ? { results: db.prepare(s.sql).all(...s.args), meta: { changes: 0 } }
          : { meta: { changes: Number(db.prepare(s.sql).run(...s.args).changes) } }));
        db.exec('COMMIT');
        return out;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

const T = '2026-12-24T12:00:00Z';
export function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(APP, 'schema.sql'), 'utf8'));
  db.exec("INSERT OR IGNORE INTO site_state (id) VALUES (1)");
  db.exec(`INSERT INTO breeds (id, slug, name) VALUES ('br1', 'test-breed', 'Test Breed')`);
  return db;
}
export function addBreeder(db, id, status = 'approved') {
  db.prepare('INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, `${id}@kennel.test`, status, T, T);
  db.prepare("INSERT INTO litters (id, breeder_id, breed_id, born_on, created_at, updated_at) VALUES (?, ?, ?, '2026-11-01', ?, ?)").run(`l-${id}`, id, 'br1', T, T);
}
let seq = 0;
export function addPuppy(db, breederId, o = {}) {
  seq += 1;
  const id = `p${seq}`;
  db.prepare("INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, color, price_cents, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'female', 'Red', ?, ?, ?)")
    .run(id, breederId, `l-${breederId}`, `puppy-${id}`, o.name === undefined ? `Pup ${seq}` : o.name, 150000, T, T);
  if (o.photo !== false) {
    db.prepare("INSERT INTO photos (id, breeder_id, puppy_id, external_url, position, created_at) VALUES (?, ?, ?, 'https://example.test/a.jpg', 0, ?)")
      .run(`ph-${id}`, breederId, id, T);
  }
  for (const [k, v] of Object.entries(o.set || {})) db.prepare(`UPDATE puppies SET ${k} = ? WHERE id = ?`).run(v, id);
  return id;
}
export function setPlan(db, breederId, plan, status = 'active', extra = {}) {
  db.prepare(`INSERT INTO breeder_plans (breeder_id, plan_key, status, limit_override, premier_enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (breeder_id) DO UPDATE SET plan_key = excluded.plan_key, status = excluded.status, limit_override = excluded.limit_override`)
    .run(breederId, plan, status, extra.limit ?? null, extra.premier ? 1 : 0, T);
}
const caught = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = freshDb();
  const env = { DB: d1(db) };
  const actor = { type: 'breeder', email: 'a@kennel.test' };
  const pup = (id) => db.prepare('SELECT * FROM puppies WHERE id = ?').get(id);

  check("the plans are Amber's: Starter 20 for $49, Plus 50 for $99, Premier 100 for $189",
    JSON.stringify(PLANS.map((p) => [p.name, p.limit, p.price_cents])) === '[["Starter",20,4900],["Plus",50,9900],["Premier",100,18900]]');
  check('only Premier is kept off public pages', PLANS.filter((p) => !p.public).map((p) => p.key).join() === 'premier');

  // The migration on a database from before it.
  const old = new DatabaseSync(':memory:');
  old.exec(fs.readFileSync(path.join(APP, 'schema.sql'), 'utf8').replace(/^\s*plan_listed[^\n]*\n/m, '').replace(/CREATE TABLE IF NOT EXISTS (breeder_plans|plan_invoices) \([\s\S]*?\n\);\n/g, ''));
  const mig = fs.readFileSync(path.join(APP, 'migrations/0129_subscription_plans.sql'), 'utf8');
  old.exec(mig);
  check('migration 0129 adds the tables and the column',
    !!old.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'breeder_plans'").get() && old.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('puppies') WHERE name = 'plan_listed'").get().n === 1);
  const again = await caught(async () => old.exec(mig));
  check('a second run stops on the duplicate column', !!again && /duplicate column name: plan_listed/.test(again.message), again && again.message);

  addBreeder(db, 'a');
  let r = await canPublishWithoutCheckout(env, 'a');
  check('no plan: not ok, reason no_plan, and no error', !r.ok && r.reason === 'no_plan' && r.plan === null && r.room === 0, r);
  r = await canPublishWithoutCheckout(env, 'nobody');
  check('an unknown kennel answers no_plan', !r.ok && r.reason === 'no_plan', r);
  const first = addPuppy(db, 'a');
  let e = await caught(() => publishOnPlan(env, 'a', [first], actor));
  check('publishing with no plan throws 409 no_plan and publishes nothing', e?.status === 409 && e.extra.reason === 'no_plan' && pup(first).publication_state === 'draft', e?.message);

  setPlan(db, 'a', 'starter');
  r = await canPublishWithoutCheckout(env, 'a');
  check('Starter with nothing listed: ok, 0 of 20', r.ok && r.reason === null && r.plan.name === 'Starter' && r.limit === 20 && r.in_use === 0 && r.room === 20, r);

  // Listings paid singly and covered by a package take no place.
  addPuppy(db, 'a', { set: { payment_state: 'paid', publication_state: 'published' } });
  addPuppy(db, 'a', { set: { payment_state: 'comped', comp_basis: 'package', publication_state: 'published' } });
  r = await canPublishWithoutCheckout(env, 'a');
  check('a single listing and a package listing take no place', r.in_use === 0, r);

  let out = await publishOnPlan(env, 'a', [first], actor);
  let row = pup(first);
  check('a puppy lists on the plan with no checkout', out.listed === 1 && out.in_use === 1 && row.publication_state === 'published' && row.payment_state === 'paid' && row.plan_listed === 1 && !!row.published_at && row.expires_at === null, { out, row });
  check('it is public', !!db.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').get(first) || !db.prepare("SELECT 1 AS x FROM breeder_profiles WHERE breeder_id = 'a'").get());
  check('the listing is audited and the site marked changed',
    db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'puppy.plan_list' AND entity_id = ?").get(first).n === 1 && db.prepare('SELECT dirty FROM site_state WHERE id = 1').get().dirty === 1);
  out = await publishOnPlan(env, 'a', [first], actor);
  check('a puppy already live is skipped, not counted twice', out.listed === 0 && out.in_use === 1, out);

  const noPhoto = addPuppy(db, 'a', { photo: false });
  e = await caught(() => publishOnPlan(env, 'a', [noPhoto], actor));
  check('a puppy with no photo is refused with the paid listing wording', e?.status === 400 && /photo/.test(e.extra.problems[0].reason), e?.extra);
  addBreeder(db, 'b');
  const theirs = addPuppy(db, 'b');
  e = await caught(() => publishOnPlan(env, 'a', [theirs], actor));
  check("another kennel's puppy answers 404", e?.status === 404 && pup(theirs).publication_state === 'draft');

  // Fill the plan to its limit.
  const batch = Array.from({ length: 19 }, () => addPuppy(db, 'a'));
  out = await publishOnPlan(env, 'a', batch, actor);
  check('19 more fill Starter to 20 of 20', out.listed === 19 && out.in_use === 20 && out.limit === 20, out);
  r = await canPublishWithoutCheckout(env, 'a');
  check('at the limit: not ok, at_limit, no room', !r.ok && r.reason === 'at_limit' && r.room === 0 && r.in_use === 20, r);
  const extra = addPuppy(db, 'a');
  e = await caught(() => publishOnPlan(env, 'a', [extra], actor));
  check('the 21st throws 409 at_limit and stays a draft', e?.status === 409 && e.extra.reason === 'at_limit' && pup(extra).publication_state === 'draft', e?.extra);

  db.prepare("UPDATE puppies SET availability = 'placed' WHERE id = ?").run(batch[0]);
  r = await canPublishWithoutCheckout(env, 'a');
  check('placing a puppy frees a place', r.ok && r.in_use === 19 && r.room === 1, r);
  check('asking for two with one place left is at_limit', (await canPublishWithoutCheckout(env, 'a', 2)).reason === 'at_limit');
  const two = [extra, addPuppy(db, 'a')];
  e = await caught(() => publishOnPlan(env, 'a', two, actor));
  check('two puppies with one place left publish neither', e?.status === 409 && two.every((id) => pup(id).publication_state === 'draft'));
  out = await publishOnPlan(env, 'a', [extra], actor);
  check('one fits', out.listed === 1 && out.in_use === 20, out);

  // The write itself holds the limit, for two calls at once.
  db.prepare("UPDATE puppies SET availability = 'placed' WHERE id = ?").run(batch[1]);
  const racer = two[1];
  const lateEnv = { DB: { ...env.DB, batch: async (list) => { db.prepare("UPDATE puppies SET availability = 'available' WHERE id = ?").run(batch[1]); return env.DB.batch(list); } } };
  out = await publishOnPlan(lateEnv, 'a', [racer], actor);
  check('a place taken between the check and the write is not given twice', out.listed === 0 && pup(racer).publication_state === 'draft' && out.in_use === 20, out);

  setPlan(db, 'a', 'starter', 'active', { limit: 25 });
  r = await canPublishWithoutCheckout(env, 'a');
  check("Amber's own limit replaces the plan's", r.ok && r.limit === 25 && r.plan.limit === 25 && r.room === 5, r);
  setPlan(db, 'a', 'starter', 'past_due', { limit: 25 });
  r = await canPublishWithoutCheckout(env, 'a');
  check('a failed card pauses new plan listings and keeps the count', !r.ok && r.reason === 'past_due' && r.in_use === 20, r);
  check('listings already up stay published while the card is failing', db.prepare("SELECT COUNT(*) AS n FROM puppies WHERE breeder_id = 'a' AND plan_listed = 1 AND publication_state = 'published'").get().n === 21);
  setPlan(db, 'a', 'starter', 'canceled');
  check('a stopped plan answers no_plan', (await canPublishWithoutCheckout(env, 'a')).reason === 'no_plan');
  setPlan(db, 'b', 'plus');
  db.prepare("UPDATE breeders SET status = 'suspended' WHERE id = 'b'").run();
  r = await canPublishWithoutCheckout(env, 'b');
  check('a suspended kennel on a plan answers not_approved', !r.ok && r.reason === 'not_approved' && r.plan.name === 'Plus', r);

  console.log(`\n${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
}
