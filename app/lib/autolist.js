// Automated listing (Amber, 2026-12-24, migrations/0130). A kennel whose own website has an owner
// editor lists a puppy on Puppy Connection from that editor, and the editor then keeps the listing's
// price, deposit, availability and photos current. Teapup and Sweet Puppy Paws are the first two.
//
// The editor proves which kennel it acts for with a key. Puppy Connection issues one key per kennel
// from the admin and stores only its SHA-256, so the key is shown once and cannot be read back. A key
// reaches its own kennel's records and nothing else, and Puppy Connection can switch it off.
//
// Every request can be sent twice. A puppy carries the editor's id for it (puppies.source_id), and a
// unique index refuses a second puppy with the same id in one kennel, so a resend updates the listing
// instead of making another. Photos and health papers carry the editor's id for the file the same way.
//
// After the first send the editor changes price, deposit, availability and its own description only, adds photos and puts the photos it
// sent in its own order. Every other
// field belongs to Puppy Connection from then on, so nothing the kennel writes here is overwritten.
//
// Nothing here takes payment. A sent puppy is a draft like any other and goes live through the usual
// checkout, through a plan once the kennel has one, or free where an owner turned that on for the kennel.

import { now, ulid, randomToken, sha256hex, clean, cents, bad, notFound, HttpError, json } from './util.js';
import {
  loadBreeder, requireDrafting, requireApproved, settings, auditStmt, dirtyStmt, litterFields, puppyFields, isoDate,
  PUPPY_EDIT_COLS, puppyValues, puppySlug, httpsLink,
} from './store.js';
import { parentFields, PARENT_EDIT_COLS, storeParentPhoto, storeDocument, MAX_DOCS, MAX_DOC_BYTES } from './parents.js';
import { cleanImage, saveWebpCopies } from './images.js';
import { photoCheckMode, checkPhoto, reasonText } from './photocheck.js';
import { photoPassedStmts } from './inactivity.js';
import { payability, createCheckout } from './payments.js';
import { samePhoto } from './checks.js';
import { canPublishWithoutCheckout, publishOnPlan, listsFree, publishFree } from './plans.js';

export const KEY_PREFIX = 'pcl_';
/** Who the audit log names for a change the editor sent. */
export const EDITOR_ACTOR = ['system', 'automated listing'];
const STATUSES = ['available', 'pending', 'placed'];
const SOURCE_RX = /^[a-z0-9][a-z0-9-]{0,79}$/;
const FILE_SOURCE_RX = /^[\w~./ -]{1,200}$/;

// ------------------------------------------------------------------ keys

/** The kennel's key as the admin shows it: whether one is on, and when it was made and last used. */
export async function keyInfo(env, breederId) {
  const k = await env.DB.prepare(
    'SELECT created_at, created_by, last_used_at, revoked_at, revoked_by FROM listing_keys WHERE breeder_id = ? ORDER BY created_at DESC LIMIT 1',
  ).bind(breederId).first();
  if (!k) return { on: false };
  return { on: !k.revoked_at, created_at: k.created_at, created_by: k.created_by, last_used_at: k.last_used_at, revoked_at: k.revoked_at, revoked_by: k.revoked_by };
}

/**
 * Make a kennel's key and switch off any it had, in one batch. Returns the key, which is the only
 * time it exists outside the editor that holds it.
 */
export async function issueKey(env, breederId, operatorEmail) {
  const key = `${KEY_PREFIX}${randomToken()}`;
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE listing_keys SET revoked_at = ?, revoked_by = ? WHERE breeder_id = ? AND revoked_at IS NULL').bind(t, operatorEmail, breederId),
    // The new key keeps the address of the kennel's editor (migrations/0138).
    env.DB.prepare(`INSERT INTO listing_keys (id, breeder_id, key_hash, created_at, created_by, editor_url)
      VALUES (?1, ?2, ?3, ?4, ?5, (SELECT editor_url FROM listing_keys WHERE breeder_id = ?2 AND editor_url IS NOT NULL ORDER BY created_at DESC LIMIT 1))`)
      .bind(ulid(), breederId, await sha256hex(key), t, operatorEmail),
    auditStmt(env, 'operator', operatorEmail, 'breeder.listing_key.issue', 'breeder', breederId, null, null),
  ]);
  return key;
}

export async function revokeKey(env, breederId, operatorEmail) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE listing_keys SET revoked_at = ?, revoked_by = ? WHERE breeder_id = ? AND revoked_at IS NULL').bind(t, operatorEmail, breederId),
    auditStmt(env, 'operator', operatorEmail, 'breeder.listing_key.revoke', 'breeder', breederId, null, null),
  ]);
}

const refused = () => new HttpError(401, 'That key is not on. Ask Puppy Connection for a new one.');

/**
 * The kennel a request's key belongs to, read from the table on every request, so a key switched off
 * stops at once. The kennel must still be able to draft, as a signed-in breeder must.
 */
export async function keyBreeder(request, env) {
  const m = (request.headers.get('authorization') || '').match(/^Bearer\s+(pcl_[\w-]{20,80})$/);
  if (!m) throw refused();
  const row = await env.DB.prepare('SELECT id, breeder_id, last_used_at FROM listing_keys WHERE key_hash = ? AND revoked_at IS NULL')
    .bind(await sha256hex(m[1])).first();
  if (!row) throw refused();
  const breeder = await loadBreeder(env, row.breeder_id);
  if (!breeder) throw refused();
  requireDrafting(breeder);
  // Last used is for the admin, so one write an hour is enough.
  const t = now();
  if (!row.last_used_at || row.last_used_at.slice(0, 13) !== t.slice(0, 13)) {
    await env.DB.prepare('UPDATE listing_keys SET last_used_at = ? WHERE id = ?').bind(t, row.id).run();
  }
  return breeder;
}

// ------------------------------------------------------------------ reading a kennel's listings

const sourceId = (v) => {
  const s = String(v || '');
  if (!SOURCE_RX.test(s)) throw bad('That puppy id is not one the editor makes.');
  return s;
};
const fileSource = (v) => {
  const s = String(v || '');
  if (!FILE_SOURCE_RX.test(s) || s.includes('..')) throw bad('That file id is not one the editor makes.');
  return s;
};

function siteUrl(env, slug) {
  const site = String(env.SITE_ORIGIN || '').replace(/\/+$/, '');
  return site ? `${site}/puppy-${encodeURIComponent(slug)}.html` : null;
}

/** One puppy as the editor shows it: where it stands, its photos, and what holds it back. */
async function puppyState(env, p, s) {
  const { results: photos } = await env.DB.prepare(
    'SELECT source_id, quality, quality_reasons, position FROM photos WHERE puppy_id = ? ORDER BY position',
  ).bind(p.id).all();
  const pub = !!(await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').bind(p.id).first());
  const counted = photos.filter((ph) => !ph.quality || ph.quality === 'pass' || ph.quality === 'pending').length;
  return {
    id: p.id, source_id: p.source_id, name: p.name, publication_state: p.publication_state, payment_state: p.payment_state,
    availability: p.availability, price_cents: p.price_cents, deposit_cents: p.deposit_cents, is_public: pub, url: pub ? siteUrl(env, p.slug) : null,
    hold: p.operator_hold ? 'Paused by Puppy Connection.' : null,
    blocked: pub ? null : await payability(env, p, s, counted, null),
    photos: photos.map((ph) => ({ source_id: ph.source_id, quality: ph.quality, messages: ph.quality === 'sent_back' || ph.quality === 'review' ? reasonText(ph.quality_reasons) : [] })),
    max_photos: s.maxPhotos,
    next_position: photos.reduce((n, ph) => Math.max(n, ph.position + 1), 0),
  };
}

async function parentState(env, id) {
  if (!id) return null;
  const p = await env.DB.prepare('SELECT id, name, source_id, photo_key FROM parent_dogs WHERE id = ?').bind(id).first();
  if (!p) return null;
  const { results } = await env.DB.prepare('SELECT source_id FROM documents WHERE parent_id = ? AND source_id IS NOT NULL').bind(id).all();
  // from_editor says the parent was made by a send, so its photo and health papers may follow. A
  // parent the kennel saved here by hand keeps what the kennel gave it.
  return { id: p.id, name: p.name, from_editor: !!p.source_id, has_photo: !!p.photo_key, documents: results.map((r) => r.source_id) };
}

/**
 * Every puppy the kennel has here that is not removed, for the editor's list. A puppy typed in by hand
 * has no source_id, and the editor matches those to its own by name and birth date so it never offers
 * to list one a second time.
 */
export async function autoListings(request, env) {
  const breeder = await keyBreeder(request, env);
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.source_id, p.name, p.slug, p.publication_state, p.payment_state, p.availability, p.price_cents, p.operator_hold,
            l.born_on, br.slug AS breed,
            EXISTS (SELECT 1 FROM public_puppies v WHERE v.id = p.id) AS is_public
       FROM puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id
      WHERE p.breeder_id = ? AND p.publication_state != 'archived'`,
  ).bind(breeder.id).all();
  const s = await settings(env);
  // The kennel's plan as lib/plans.js reads it, so the editor can say how many places are left.
  const can = await canPublishWithoutCheckout(env, breeder.id, 1);
  const free = await listsFree(env, breeder.id);
  return json({
    free,
    kennel: { id: breeder.id, name: breeder.business_name },
    plan: can.plan ? { name: can.plan.name, limit: can.limit, in_use: can.in_use, room: can.room, paused: can.reason === 'past_due' } : null,
    max_photos: s.maxPhotos, fee_cents: free ? 0 : s.feeCents, portal: env.PORTAL_ORIGIN || null,
    puppies: results.map((p) => ({
      id: p.id, source_id: p.source_id, name: p.name, born_on: p.born_on, breed: p.breed, publication_state: p.publication_state,
      payment_state: p.payment_state, availability: p.availability, price_cents: p.price_cents, is_public: !!p.is_public,
      url: p.is_public ? siteUrl(env, p.slug) : null, hold: p.operator_hold ? 'Paused by Puppy Connection.' : null,
    })),
  });
}

// ------------------------------------------------------------------ sending a puppy

/**
 * The mom or dad a send names. A parent the kennel already has here is matched by name, so the 48
 * Mary saved by hand are reused. One with no match is made from the editor's record and marked as
 * the editor's, which lets its photo and health papers follow.
 */
async function parentFor(env, breeder, sex, given, t, registries) {
  if (!given || typeof given !== 'object') return { id: null, stmts: [] };
  const name = clean(given.name, 80);
  if (!name) return { id: null, stmts: [] };
  const had = await env.DB.prepare(
    `SELECT id FROM parent_dogs WHERE breeder_id = ? AND sex = ? AND lower(trim(name)) = lower(?) AND archived_at IS NULL
      ORDER BY created_at LIMIT 1`,
  ).bind(breeder.id, sex, name).first();
  if (had) return { id: had.id, stmts: [] };
  // Only a breed the site knows and a registry it takes, because a parent's breed is shown to families.
  const breed = await env.DB.prepare('SELECT slug FROM breeds WHERE slug = ?').bind(String(given.breed || '')).first();
  const registry = registries.includes(given.registry) ? given.registry : null;
  const f = parentFields({ name, sex, breed: breed && breed.slug, registry, registration: registry ? given.registration : null }, registries);
  const id = ulid();
  return {
    id,
    stmts: [
      env.DB.prepare(
        `INSERT INTO parent_dogs (id, breeder_id, ${PARENT_EDIT_COLS.join(', ')}, source_id, created_at, updated_at)
         VALUES (?, ?, ${PARENT_EDIT_COLS.map(() => '?').join(', ')}, ?, ?, ?)`,
      ).bind(id, breeder.id, ...PARENT_EDIT_COLS.map((c) => f[c] ?? null), clean(given.source_id, 80) || name.toLowerCase(), t, t),
      auditStmt(env, ...EDITOR_ACTOR, 'parent.create', 'parent', id, null, f),
    ],
  };
}

/**
 * The status a listing takes from the editor. A puppy reserved there is pending here (Alex, 2026-12-25).
 * body.was is the status the editor sent last, so only the editor's own reservation or adoption is undone
 * when it is cleared: a puppy a family has paid for here stays pending or placed, and so does one the
 * kennel marked here. An editor that sends no was keeps the older rule, where available undoes placed.
 */
async function nextStatus(env, p, body) {
  const want = ['placed', 'pending'].includes(body.availability) ? body.availability : 'available';
  if (want === 'placed' || want === p.availability) return want;
  if (p.availability === 'placed') return !body.was || body.was === 'placed' ? want : 'placed';
  if (want === 'pending') return 'pending';
  if (body.was !== 'pending') return p.availability;
  const paid = await env.DB.prepare("SELECT 1 AS x FROM family_payments WHERE puppy_id = ? AND status = 'paid' AND COALESCE(refunded_cents, 0) = 0 LIMIT 1").bind(p.id).first();
  return paid ? 'pending' : 'available';
}

/**
 * The deposit an editor sends, in cents, or null when it sends none (Alex, 2026-12-29). One that is not less
 * than the price is a mistake and is left out. It is only the amount shown here. Whether a family can pay it
 * online is the kennel's own Stripe connection (lib/connect.js), which nothing here touches.
 */
function depositOf(body) {
  const d = cents(body.deposit), price = cents(body.price);
  return d != null && d > 0 && (price == null || d < price) ? d : null;
}

/**
 * The breeder's own application for this puppy. These breeders take an application before any payment, so
 * the listing shows the deposit as a fact and its button opens the application (Alex, 2026-12-29). A link
 * that is not a web address is left out rather than stopping the send.
 */
function applyOf(body) {
  try { return httpsLink(body.apply_url, 'The application link') || null; } catch (e) { if (e instanceof HttpError) return null; throw e; }
}

/** Change what the editor owns on a listing it has already sent: the price, the deposit, the application link, its status and its description. */
async function followStmts(env, p, body, t) {
  const price = cents(body.price);
  const set = [], binds = [], before = {}, after = {};
  const next = await nextStatus(env, p, body);
  if (next !== p.availability) { set.push('availability = ?'); binds.push(next); before.availability = p.availability; after.availability = next; }
  if (price != null && price !== p.price_cents) { set.push('price_cents = ?'); binds.push(price); before.price_cents = p.price_cents; after.price_cents = price; }
  // An editor sends a deposit only while the puppy is available, so one a family has paid never moves.
  const deposit = depositOf(body);
  if (deposit != null && deposit !== p.deposit_cents) { set.push('deposit_cents = ?'); binds.push(deposit); before.deposit_cents = p.deposit_cents; after.deposit_cents = deposit; }
  const apply = applyOf(body);
  if (apply && apply !== p.apply_url) { set.push('apply_url = ?'); binds.push(apply); before.apply_url = p.apply_url; after.apply_url = apply; }
  // The description follows only while the words here are the ones the editor sent last, or there are none, so
  // what the kennel or Puppy Connection wrote here is never replaced (Alex, 2026-12-29). An editor that does not
  // say what it sent last changes none.
  if ('description_was' in body) {
    const want = clean(body.description, 4000) || null, had = p.description || null, last = clean(body.description_was, 4000) || null;
    if (want !== had && (had === null || had === last)) { set.push('description = ?'); binds.push(want); before.description = had; after.description = want; }
  }
  if (!set.length) return [];
  const stmts = [
    env.DB.prepare(`UPDATE puppies SET ${set.join(', ')}, updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ?`).bind(...binds, t, p.id, p.breeder_id),
    auditStmt(env, ...EDITOR_ACTOR, 'puppy.update', 'puppy', p.id, before, after),
  ];
  if (await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').bind(p.id).first()) stmts.push(dirtyStmt(env));
  return stmts;
}

/**
 * PUT /api/auto/puppies/<source id>. The first send makes the puppy with its litter and parents, as a
 * draft. Any later send changes what followStmts allows and nothing else.
 */
export async function autoPuppy(request, env, ctx, source) {
  const breeder = await keyBreeder(request, env);
  const src = sourceId(source);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') throw bad('The puppy did not arrive.');
  const s = await settings(env);
  const t = now();
  const find = () => env.DB.prepare('SELECT * FROM puppies WHERE breeder_id = ? AND source_id = ?').bind(breeder.id, src).first();
  const answer = async (p, extra, status = 200) => {
    const l = await env.DB.prepare('SELECT mom_id, dad_id FROM litters WHERE id = ?').bind(p.litter_id).first();
    return json({ ...(await puppyState(env, p, s)), mom: await parentState(env, l && l.mom_id), dad: await parentState(env, l && l.dad_id), ...extra }, status);
  };

  let p = await find();
  let linked = false;
  if (!p) {
    // A listing the kennel typed in before automated listing: the same name in a litter born the same
    // day. Exactly one such puppy is taken as this one, so it is never listed a second time.
    const born = isoDate(body.born_on);
    const name = clean(body.name, 80);
    if (born && name) {
      const { results } = await env.DB.prepare(
        `SELECT p.* FROM puppies p JOIN litters l ON l.id = p.litter_id
          WHERE p.breeder_id = ? AND p.source_id IS NULL AND p.publication_state != 'archived'
            AND lower(trim(p.name)) = lower(?) AND l.born_on = ? LIMIT 2`,
      ).bind(breeder.id, name, born).all();
      if (results.length === 1) {
        await env.DB.batch([
          env.DB.prepare('UPDATE puppies SET source_id = ? WHERE id = ? AND breeder_id = ? AND source_id IS NULL').bind(src, results[0].id, breeder.id),
          auditStmt(env, ...EDITOR_ACTOR, 'puppy.link', 'puppy', results[0].id, null, { source_id: src }),
        ]);
        p = await find();
        linked = !!p;
      }
    }
  }
  if (p) {
    if (p.publication_state === 'archived') throw new HttpError(409, `${p.name} was removed on Puppy Connection, so it was not changed.`, { removed: true });
    // At the join the editor has set nothing here yet, so a status the kennel marked by hand stands.
    const stmts = await followStmts(env, p, linked ? { ...body, was: 'available' } : body, t);
    // What the editor says now, kept apart from the listing's own status (migrations/0138).
    const said = STATUSES.includes(body.availability) ? body.availability : p.source_status;
    if (said !== p.source_status) await env.DB.prepare('UPDATE puppies SET source_status = ? WHERE id = ? AND breeder_id = ?').bind(said, p.id, breeder.id).run();
    if (stmts.length) await env.DB.batch(stmts);
    return answer(stmts.length ? await find() : p, { created: false, linked, changed: stmts.length > 0 });
  }

  // The first send.
  if (body.availability === 'placed') throw bad('That puppy has already gone home, so it was not listed.');
  if (body.availability === 'pending') throw bad('That puppy is reserved, so it was not listed.');
  const breed = await env.DB.prepare('SELECT id, name FROM breeds WHERE slug = ?').bind(String(body.breed || '')).first();
  if (!breed) throw bad(`Puppy Connection has no breed called ${clean(body.breed, 60) || 'that'} yet.`, { breed: true });
  const f = puppyFields({
    name: body.name, sex: body.sex, color: body.color, price: body.price, deposit: depositOf(body) == null ? null : depositOf(body) / 100, availability: 'available', breeder_url: body.breeder_url,
    includes: body.includes, vaccinations: body.vaccinations, disclosures: body.disclosures, description: body.description,
  }, s.registries);
  const mom = await parentFor(env, breeder, 'female', body.mom, t, s.registries);
  const dad = await parentFor(env, breeder, 'male', body.dad, t, s.registries);
  const lf = litterFields({
    breed_id: breed.id, born_on: body.born_on, ready_on: body.ready_on,
    mom_weight_lb: body.mom && body.mom.weight_lb, dad_weight_lb: body.dad && body.dad.weight_lb, mom_id: mom.id, dad_id: dad.id,
  });
  if (!lf.born_on) throw bad('The puppy needs a birth date.');
  // Littermates share one litter here: the same breed, parents and birth date.
  const litter = await env.DB.prepare(
    `SELECT id FROM litters WHERE breeder_id = ? AND breed_id = ? AND born_on = ? AND mom_id IS ? AND dad_id IS ? AND archived_at IS NULL
      ORDER BY created_at LIMIT 1`,
  ).bind(breeder.id, breed.id, lf.born_on, mom.id, dad.id).first();
  const litterId = litter ? litter.id : ulid();
  const id = ulid();
  const stmts = [...mom.stmts, ...dad.stmts];
  if (!litter) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, mom_weight_lb, dad_weight_lb, mom_id, dad_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(litterId, breeder.id, breed.id, lf.born_on, lf.ready_on, lf.mom_weight_lb, lf.dad_weight_lb, mom.id, dad.id, t, t),
      auditStmt(env, ...EDITOR_ACTOR, 'litter.create', 'litter', litterId, null, lf),
    );
  }
  stmts.push(
    env.DB.prepare(
      `INSERT INTO puppies (id, breeder_id, litter_id, slug, ${PUPPY_EDIT_COLS.join(', ')}, source_id, apply_url, source_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ${PUPPY_EDIT_COLS.map(() => '?').join(', ')}, ?, ?, 'available', ?, ?)`,
    ).bind(id, breeder.id, litterId, puppySlug(f.name, breed.name, id), ...puppyValues(f), src, applyOf(body), t, t),
    auditStmt(env, ...EDITOR_ACTOR, 'puppy.create', 'puppy', id, null, { ...f, source_id: src }),
  );
  try { await env.DB.batch(stmts); } catch (e) {
    // The same puppy sent twice at once: the unique index refused this one, and the other saved it.
    const had = await find();
    if (had) return answer(had, { created: false, linked: false, changed: false });
    throw e;
  }
  return answer(await find(), { created: true, linked: false, changed: true }, 201);
}

// ------------------------------------------------------------------ going live on a plan

/**
 * POST /api/auto/puppies/<source id>/publish. The editor asks this once a puppy and its photos have
 * arrived. Whether it goes live with no checkout is lib/plans.js's answer and nobody else's: this
 * calls its functions and touches nothing on the publish and payment path. A kennel listed free goes
 * live at once. One with no plan, or no room on it, gets { published: false, reason } and waits unpaid.
 */
export async function autoPublish(request, env, ctx, source) {
  const breeder = await keyBreeder(request, env);
  const src = sourceId(source);
  const find = () => env.DB.prepare('SELECT * FROM puppies WHERE breeder_id = ? AND source_id = ?').bind(breeder.id, src).first();
  const p = await find();
  if (!p) throw notFound();
  if (p.publication_state === 'archived') throw new HttpError(409, `${p.name} was removed on Puppy Connection.`, { removed: true });
  const s = await settings(env);
  if (p.publication_state === 'published') return json({ ...(await puppyState(env, p, s)), published: true, reason: null });
  const free = await listsFree(env, breeder.id);
  const can = free ? { ok: breeder.status === 'approved', reason: 'not_approved' } : await canPublishWithoutCheckout(env, breeder.id, 1);
  if (!can.ok) return json({ ...(await puppyState(env, p, s)), published: false, reason: can.reason });
  let went = false, reason = null, problems = null;
  try {
    const r = await (free ? publishFree : publishOnPlan)(env, breeder.id, [p.id], { type: EDITOR_ACTOR[0], email: EDITOR_ACTOR[1] });
    went = r.ids.includes(p.id);
    if (!went) reason = 'at_limit';
  } catch (e) {
    // Not ready (a photo sent back, say) or the last place went a moment ago. Either way it waits.
    if (!(e instanceof HttpError) || (e.status !== 400 && e.status !== 409)) throw e;
    reason = (e.extra && e.extra.reason) || 'not_ready';
    problems = (e.extra && e.extra.problems) || null;
  }
  return json({ ...(await puppyState(env, await find(), s)), published: went, reason, ...(problems ? { problems } : {}) });
}

// ------------------------------------------------------------------ photos

const unit = (v) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) && n >= 0 && n <= 1 ? Math.round(n * 1000) / 1000 : null; };

/**
 * POST /api/auto/puppies/<source id>/photos?source=<the editor's name for the file>. The body is the
 * photo. It is stored as an upload is: location data stripped, display and card copies made, and the
 * usual photo check run before the answer, so the editor can say at once when a photo was sent back.
 * A photo already here under that name is answered as it stands and nothing is stored again.
 */
/**
 * The editor lets go of a listing. Puppy Connection forgets the editor's id for the puppy and her
 * photos, so nothing follows the editor any more and the listing stays exactly as it is. With
 * `remove` the listing is also taken off the site, the same as Remove in the portal: it cannot
 * be brought back, and a payment already made for it is not returned.
 */
export async function autoUnlist(request, env, ctx, source) {
  const breeder = await keyBreeder(request, env);
  const src = sourceId(source);
  const body = await request.json().catch(() => ({}));
  const p = await env.DB.prepare('SELECT * FROM puppies WHERE breeder_id = ? AND source_id = ?').bind(breeder.id, src).first();
  if (!p) throw notFound();
  const remove = !!(body && body.remove === true) && p.publication_state !== 'archived';
  const wasPublic = remove && !!(await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').bind(p.id).first());
  const t = now();
  const stmts = [
    env.DB.prepare('UPDATE photos SET source_id = NULL WHERE puppy_id = ? AND source_id IS NOT NULL').bind(p.id),
    env.DB.prepare(
      `UPDATE puppies SET source_id = NULL, source_status = NULL${remove ? ", publication_state = 'archived'" : ''}, updated_at = ?, version = version + 1
        WHERE id = ? AND breeder_id = ?`,
    ).bind(t, p.id, breeder.id),
    auditStmt(env, ...EDITOR_ACTOR, 'puppy.unlink', 'puppy', p.id, { source_id: src }, null),
  ];
  if (remove) stmts.push(auditStmt(env, ...EDITOR_ACTOR, 'puppy.archive', 'puppy', p.id, null, null));
  if (wasPublic) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, removed: remove, name: p.name });
}

/**
 * A payment page for the puppies the editor sent that are waiting for payment. This starts the
 * same checkout the portal's Pay screen starts (createCheckout in lib/payments.js) and changes
 * nothing about it. A puppy that cannot be paid for yet is left out and named with its reason.
 */
export async function autoCheckout(request, env) {
  const breeder = await keyBreeder(request, env);
  requireApproved(breeder);
  const s = await settings(env);
  const t = now();
  const { results } = await env.DB.prepare(
    `SELECT * FROM puppies WHERE breeder_id = ? AND source_id IS NOT NULL AND publication_state = 'draft'
        AND payment_state = 'unpaid' AND availability = 'available' ORDER BY created_at LIMIT 200`,
  ).bind(breeder.id).all();
  const ready = [];
  const waiting = [];
  for (const p of results) {
    const photos = (await env.DB.prepare("SELECT COUNT(*) AS n FROM photos WHERE puppy_id = ? AND (quality IS NULL OR quality IN ('pass','pending'))").bind(p.id).first()).n;
    const hold = await env.DB.prepare('SELECT checkout_id FROM puppy_holds WHERE puppy_id = ? AND expires_at > ?').bind(p.id, t).first();
    const why = await payability(env, p, s, photos, hold && hold.checkout_id);
    if (why) waiting.push({ puppy: p.name, reason: why }); else if (ready.length < 50) ready.push(p);
  }
  if (!ready.length) throw bad(results.length ? 'None of the sent puppies can be paid for yet.' : 'No sent puppy is waiting for payment.', { problems: waiting });
  const origin = String(env.PORTAL_ORIGIN || new URL(request.url).origin).replace(/\/+$/, '');
  // Sent before the kennel was listed free, so these go up now and nobody is charged. The address is the
  // portal's, for an editor that opens whatever it is given.
  if (await listsFree(env, breeder.id)) {
    const r = await publishFree(env, breeder.id, ready.map((p) => p.id), { type: EDITOR_ACTOR[0], email: EDITOR_ACTOR[1] });
    return json({ url: `${origin}/#/litters`, free: true, count: r.listed, fee_cents: 0, total_cents: 0, puppies: ready.map((p) => p.name), left_out: waiting });
  }
  const out = await createCheckout(env, breeder, ready.map((p) => p.id), origin);
  return json({
    url: new URL(out.url, origin).toString(), count: ready.length, fee_cents: s.feeCents, total_cents: ready.length * s.feeCents,
    puppies: ready.map((p) => p.name), left_out: waiting,
  }, 201);
}

export async function autoPhoto(request, env, ctx, source, { sim = null } = {}) {
  const breeder = await keyBreeder(request, env);
  const puppy = await env.DB.prepare('SELECT * FROM puppies WHERE breeder_id = ? AND source_id = ?').bind(breeder.id, sourceId(source)).first();
  if (!puppy) throw notFound();
  if (puppy.publication_state === 'archived') throw new HttpError(409, `${puppy.name} was removed on Puppy Connection.`, { removed: true });
  const url = new URL(request.url);
  const file = fileSource(url.searchParams.get('source'));
  const s = await settings(env);
  const shape = (ph) => ({ id: ph.id, source_id: file, quality: ph.quality, messages: ph.quality === 'sent_back' || ph.quality === 'review' ? reasonText(ph.quality_reasons) : [] });
  const had = () => env.DB.prepare('SELECT id, quality, quality_reasons FROM photos WHERE puppy_id = ? AND source_id = ?').bind(puppy.id, file).first();
  const before = await had();
  if (before) return json({ ...shape(before), repeated: true });
  const count = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) + 1 AS next FROM photos WHERE puppy_id = ?').bind(puppy.id).first();
  if (count.n >= s.maxPhotos) throw new HttpError(409, `A puppy can have up to ${s.maxPhotos} photos on Puppy Connection.`, { full: true });

  const raw = new Uint8Array(await request.arrayBuffer());
  const img = cleanImage(raw);
  const id = ulid();
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[img.type];
  const key = `uploads/${breeder.id}/${id}.${ext}`;
  await env.FILES.put(key, img.bytes, { httpMetadata: { contentType: img.type } });
  const aspect = img.size && img.size.h ? Math.round((img.size.w / img.size.h) * 1000) / 1000 : null;
  const quality = photoCheckMode(env) === 'off' ? null : 'pending';
  // Nobody is there to ask, so a photo another puppy already has is kept and Puppy Connection is told (lib/checks.js).
  const twin = await samePhoto(env, breeder.id, puppy.id, img);
  // The editor sends several photos at once, so it says where each one goes. Worked out here, two
  // arriving together would take the same place and the cover could change.
  const at = /^\d{1,3}$/.test(url.searchParams.get('at') || '') ? Number(url.searchParams.get('at')) : count.next;
  const fx = unit(url.searchParams.get('fx')), fy = unit(url.searchParams.get('fy'));
  const focus = fx != null && fy != null;
  const t = now();
  const stmts = [
    env.DB.prepare(
      `INSERT INTO photos (id, breeder_id, puppy_id, r2_key, content_type, bytes, position, aspect, width, height, focus_x, focus_y, created_at, quality, source_id, shared_with)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, breeder.id, puppy.id, key, img.type, img.bytes.length, at, aspect, img.size ? img.size.w : null, img.size ? img.size.h : null,
      focus ? fx : null, focus ? fy : null, t, quality, file, twin ? twin.id : null),
    auditStmt(env, ...EDITOR_ACTOR, 'photo.add', 'puppy', puppy.id, null, { photo: id, source_id: file, bytes: img.bytes.length, stripped: raw.length - img.bytes.length }),
  ];
  if (!quality) stmts.push(...await photoPassedStmts(env, puppy.id, t, { type: EDITOR_ACTOR[0], email: EDITOR_ACTOR[1] }));
  if (await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').bind(puppy.id).first()) stmts.push(dirtyStmt(env));
  try { await env.DB.batch(stmts); } catch (e) {
    // The same photo sent twice at once. The other request stored it, so this file is not needed.
    const other = await had();
    if (!other) throw e;
    await env.FILES.delete(key);
    return json({ ...shape(other), repeated: true });
  }
  await saveWebpCopies(env, key, img.bytes, img.type);
  if (quality) {
    const row = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
    const r = await checkPhoto(env, row, s.photoCheckRoute, { sim });
    if (r.judged && r.quality !== 'pass') {
      await auditStmt(env, 'system', 'photo check', `photo.${r.quality}`, 'puppy', puppy.id, null, { photo: id, reasons: r.reasons }).run();
    }
    // The point the kennel tapped on the face in its editor stands over the detector's.
    if (focus) await env.DB.prepare('UPDATE photos SET focus_x = ?, focus_y = ? WHERE id = ?').bind(fx, fy, id).run();
  }
  return json(shape(await had()), 201);
}

/**
 * POST /api/auto/puppies/<source id>/order { first: [...], last: [...] }, both lists of the editor's
 * photo names. The first list leads the listing in that order, then every photo not named, in the order
 * it has here, then the last list. A photo the kennel loaded here by hand is never named, so new photos
 * the kennel put in front in its editor go in front here and its own photos keep their order.
 */
export async function autoOrder(request, env, ctx, source) {
  const breeder = await keyBreeder(request, env);
  const p = await env.DB.prepare('SELECT id, name, publication_state FROM puppies WHERE breeder_id = ? AND source_id = ?').bind(breeder.id, sourceId(source)).first();
  if (!p) throw notFound();
  if (p.publication_state === 'archived') throw new HttpError(409, `${p.name} was removed on Puppy Connection.`, { removed: true });
  const body = await request.json().catch(() => null);
  const names = (v) => (Array.isArray(v) ? v.slice(0, 200).map(fileSource) : []);
  const first = names(body && body.first), last = names(body && body.last);
  const { results } = await env.DB.prepare('SELECT id, source_id, position FROM photos WHERE puppy_id = ? ORDER BY position, created_at').bind(p.id).all();
  const pick = (list) => [...new Set(list)].map((n) => results.find((x) => x.source_id === n)).filter(Boolean);
  const lead = pick(first);
  const tail = pick(last).filter((x) => !lead.includes(x));
  const next = [...lead, ...results.filter((x) => !lead.includes(x) && !tail.includes(x)), ...tail];
  if (next.every((x, i) => x === results[i])) return json({ ok: true, changed: false });
  const stmts = next.map((x, i) => env.DB.prepare('UPDATE photos SET position = ? WHERE id = ? AND puppy_id = ?').bind(i, x.id, p.id));
  stmts.push(auditStmt(env, ...EDITOR_ACTOR, 'photo.order', 'puppy', p.id, { photos: results.map((x) => x.id) }, { photos: next.map((x) => x.id) }));
  if (await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').bind(p.id).first()) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, changed: true });
}

// ------------------------------------------------------------------ a new parent's photo and health papers

async function editorParent(env, breeder, id) {
  const p = await env.DB.prepare('SELECT * FROM parent_dogs WHERE id = ? AND breeder_id = ?').bind(String(id || ''), breeder.id).first();
  if (!p) throw notFound();
  // Only a parent a send made. One the kennel saved by hand keeps what the kennel gave it.
  if (!p.source_id) throw new HttpError(409, `${p.name} was saved on Puppy Connection by the kennel, so the editor does not change it.`);
  return p;
}
const publicParent = async (env, id) => !!(await env.DB.prepare('SELECT 1 AS x FROM public_parents WHERE id = ?').bind(id).first());

/** POST /api/auto/parents/<id>/photo. The first photo of a parent a send made, through the usual check. */
export async function autoParentPhoto(request, env, ctx, id, { sim = null } = {}) {
  const breeder = await keyBreeder(request, env);
  const p = await editorParent(env, breeder, id);
  if (p.photo_key) return json({ ok: true, repeated: true });
  const raw = new Uint8Array(await request.arrayBuffer());
  const r = await storeParentPhoto(env, p, raw, (action, after) => auditStmt(env, ...EDITOR_ACTOR, action, 'parent', p.id, null, after), { sim });
  if (r.refused) {
    await auditStmt(env, ...EDITOR_ACTOR, 'parent.photo.sent_back', 'parent', p.id, null, { reasons: r.refused.reasons }).run();
    return json({ ok: false, sent_back: true, messages: r.refused.messages }, 200);
  }
  if (await publicParent(env, p.id)) r.stmts.push(dirtyStmt(env));
  await env.DB.batch(r.stmts);
  // The card copy the browser makes for a parent in the portal, made here instead.
  const img = cleanImage(raw);
  await saveWebpCopies(env, r.key, img.bytes, img.type);
  return json({ ok: true }, 201);
}

/**
 * POST /api/auto/parents/<id>/documents?source=<the editor's name for the file>&title=<what it is>. One
 * health certificate scan of a parent a send made, stored as a health record families can see, as the
 * kennel's own website already shows it.
 */
export async function autoParentDocument(request, env, ctx, id) {
  const breeder = await keyBreeder(request, env);
  const p = await editorParent(env, breeder, id);
  const url = new URL(request.url);
  const file = fileSource(url.searchParams.get('source'));
  const had = await env.DB.prepare('SELECT id FROM documents WHERE parent_id = ? AND source_id = ?').bind(p.id, file).first();
  if (had) return json({ id: had.id, repeated: true });
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM documents WHERE parent_id = ?').bind(p.id).first();
  if (n.n >= MAX_DOCS) throw new HttpError(409, `Each mom or dad can have up to ${MAX_DOCS} documents.`, { full: true });
  if (Number(request.headers.get('content-length') || 0) > MAX_DOC_BYTES) throw bad('Documents can be up to 10 MB.');
  const params = new URLSearchParams({ kind: 'health', visibility: 'public', title: clean(url.searchParams.get('title'), 120) || 'Health certificate' });
  const { row, stmt } = await storeDocument(env, { breederId: breeder.id, parentId: p.id, raw: new Uint8Array(await request.arrayBuffer()), params, fileName: 'Health certificate' });
  const stmts = [
    stmt,
    env.DB.prepare('UPDATE documents SET source_id = ? WHERE id = ?').bind(file, row.id),
    auditStmt(env, ...EDITOR_ACTOR, 'document.add', 'parent', p.id, null, { document: row.id, kind: row.kind, visibility: row.visibility, bytes: row.bytes, source_id: file }),
  ];
  if (await publicParent(env, p.id)) stmts.push(dirtyStmt(env));
  try { await env.DB.batch(stmts); } catch (e) {
    const other = await env.DB.prepare('SELECT id FROM documents WHERE parent_id = ? AND source_id = ?').bind(p.id, file).first();
    if (!other) throw e;
    await env.FILES.delete(row.r2_key);
    return json({ id: other.id, repeated: true });
  }
  return json({ id: row.id }, 201);
}
