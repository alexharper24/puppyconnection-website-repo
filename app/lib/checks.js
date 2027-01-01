// Checks that ask before a likely mistake is saved (Alex, 2026-12-30). Each one comes from an error found
// in the records on that date: a go-home date a year late, a description that names another puppy, the same
// photos on three puppies, a puppy marked adopted here while the kennel's own editor said reserved, and one
// mom with two litters 99 days apart.
//
// A check answers 409 with { confirm: '<name>' }. The page shows the message, and when the person goes on it
// sends the same request again with that name in body.confirm, or in ?confirm= for a photo. The rule stays
// on the server, so the portal, the admin and any older page meet the same one.

import { HttpError, bad } from './util.js';
import { slips, colorDisagrees } from './words.js';

const DAY = 86400000;
export const OLDEST_GO_HOME_DAYS = 26 * 7;

/** The names of the checks this request has already been told about and wants to pass. */
export const confirmed = (v) => new Set((Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean));

const ask = (name, message, extra) => new HttpError(409, message, { confirm: name, ...extra });

/**
 * A go-home date more than 26 weeks after the birth date, which is nearly always a wrong year. A breeder is
 * stopped. Puppy Connection can say the dates are right, for an older dog. A litter whose dates did not
 * change is left alone, so its other details can still be edited.
 */
export function checkDates(f, before, { staff = false, confirm } = {}) {
  if (!f.born_on || !f.ready_on) return;
  if (before && before.born_on === f.born_on && before.ready_on === f.ready_on) return;
  const weeks = Math.round((Date.parse(f.ready_on) - Date.parse(f.born_on)) / DAY / 7);
  if ((Date.parse(f.ready_on) - Date.parse(f.born_on)) / DAY <= OLDEST_GO_HOME_DAYS) return;
  const what = `The go-home date is ${weeks} weeks after the birth date. Check the year on both dates.`;
  if (!staff) throw bad(`${what} If both are right, ask Puppy Connection to save them for you.`);
  if (!confirmed(confirm).has('dates')) throw ask('dates', what, { yes: 'The dates are right' });
}


/**
 * A litter's birth date more than a year ago, which on 2027-01-01 was a wrong year on two of the three litters that had one
 * (Alex, 2027-01-01). Asked of everybody, because an older dog is listed now and then, and only when the date changes.
 */
export function checkOldBirth(f, before, { confirm, at = Date.now() } = {}) {
  if (!f.born_on || (before && before.born_on === f.born_on) || confirmed(confirm).has('old')) return;
  const limit = new Date(at); limit.setUTCFullYear(limit.getUTCFullYear() - 1);
  if (f.born_on >= limit.toISOString().slice(0, 10)) return;
  throw ask('old', `The birth date is ${longDay(f.born_on)}, more than a year ago. Check the year.`, { yes: 'The date is right', no: 'Change the date' });
}

const said = (x) => (x.meant === 'nothing' ? `"${x.word}" in "${x.near}" looks left over` : `"${x.word}" in "${x.near}" may be meant as ${x.meant}`);

/** Ask about likely spelling slips in words that were just written. names are right whatever they look like. */
export function checkSpelling(f, before, { confirm, names = [] } = {}) {
  if (!f.description || (before && before.description === f.description) || confirmed(confirm).has('spelling')) return;
  const found = slips(f.description, names);
  if (!found.length) return;
  throw ask('spelling', `Check the spelling before this is saved. ${found.slice(0, 4).map((x) => `${said(x)}.`).join(' ')}`, { yes: 'Save it as written', no: 'Fix it' });
}

/** Ask when the description gives a puppy a coat color its record does not have. */
export function checkColor(f, before, { confirm } = {}) {
  if (!f.description || !f.color || confirmed(confirm).has('color')) return;
  if (before && before.description === f.description && before.color === f.color) return;
  const words = colorDisagrees(f.description, f.color);
  if (words) throw ask('color', `The description says "${words}", and the color on the record is ${f.color}. Check which one is right.`, { yes: 'Both are right', no: 'Change one' });
}

/** What a puppy needs on its record before it is listed, besides a birth date (Alex, 2027-01-01). */
export const missingFacts = (p) => [...(p.sex ? [] : ['male or female']), ...(p.color ? [] : ['a color'])];

/** A birth date is not taken off a litter that has a puppy on the site. */
export function checkBirthKept(f, before, isPublic) {
  if (before.born_on && !f.born_on && isPublic) throw bad('A litter with a puppy on the site needs its birth date.');
}

export const CLOSE_LITTER_DAYS = 150;
/** A litter taken off sooner than this after its birth date was a mistake, not a litter that went home. */
const WENT_HOME_DAYS = 56;
const longDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });

/** The mom's other litter born nearest to this date and inside 150 days of it, or null. */
async function closeLitter(env, breederId, litterId, momId, bornOn) {
  if (!momId || !bornOn) return null;
  return env.DB.prepare(
    `SELECT l.id, l.born_on, d.name AS mom, CAST(ABS(julianday(l.born_on) - julianday(?1)) AS INTEGER) AS days
       FROM litters l JOIN parent_dogs d ON d.id = l.mom_id
      WHERE l.breeder_id = ?2 AND l.mom_id = ?3 AND l.id != ?4 AND l.born_on IS NOT NULL
        AND ABS(julianday(l.born_on) - julianday(?1)) < ${CLOSE_LITTER_DAYS}
        AND (l.archived_at IS NULL OR julianday(l.archived_at) - julianday(l.born_on) >= ${WENT_HOME_DAYS})
      ORDER BY days, l.archived_at IS NOT NULL, l.id LIMIT 1`,
  ).bind(bornOn, breederId, momId, litterId).first();
}

/**
 * Ask when a mom already has a litter within 150 days, which is nearly always the wrong mom or a wrong date
 * (Alex, 2026-12-30, from Kallie's two litters 99 days apart). before is null for a new litter. A litter that
 * was already that close to the same one is left alone, so its other details can still be edited.
 */
export async function checkLitterGap(env, { breederId, litterId = '', f, before = null, confirm }) {
  if (confirmed(confirm).has('litters')) return;
  if (before && before.mom_id === f.mom_id && before.born_on === f.born_on) return;
  const near = await closeLitter(env, breederId, litterId, f.mom_id, f.born_on);
  if (!near) return;
  const was = before && await closeLitter(env, breederId, litterId, before.mom_id, before.born_on);
  if (was && was.id === near.id) return;
  throw ask('litters', near.days
    ? `${near.mom} already has a litter born ${longDay(near.born_on)}, ${near.days} ${near.days === 1 ? 'day' : 'days'} from this one. Check the mom and the birth date.`
    : `${near.mom} already has a litter born the same day, ${longDay(near.born_on)}. Check that this is not the same litter.`,
  { yes: near.days ? 'Both are right' : 'It is a separate litter', no: 'Go back' });
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const says = (text, name, flags = 'u') => new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, flags).exec(text);
/** "Girl 1" and "Bella copy" are the portal's own stand-in names, not names a description would carry. */
const STAND_IN = /^(girl|boy|puppy) \d+$| copy$/i;

/**
 * The other puppy a description names, or null. It speaks up only when the description names another of the
 * kennel's puppies and never this one, so "raised with her brother Duke" in Bella's own words stays quiet.
 * Case matters, because Joy and Hope are also words. skip holds the parents' names and the kennel's own.
 */
export function otherPuppyNamed(description, name, others, skip = []) {
  let text = String(description || '');
  for (const s of skip) if (s) text = text.replace(new RegExp(esc(s), 'giu'), ' ');
  const own = String(name || '').trim();
  const words = own.split(/\s+/).filter((w) => w.length > 1);
  if (!text.trim() || words.some((w) => says(text, w, 'iu'))) return null;
  for (const o of others) {
    const other = String(o || '').trim();
    if (other.length < 4 || STAND_IN.test(other) || words.some((w) => w.toLowerCase() === other.toLowerCase())) continue;
    const m = says(text, other);
    if (!m) continue;
    const from = Math.max(text.lastIndexOf('.', m.index), text.lastIndexOf('!', m.index), text.lastIndexOf('?', m.index), text.lastIndexOf('\n', m.index)) + 1;
    const rest = text.slice(m.index).search(/[.!?\n]/);
    const sentence = text.slice(from, rest < 0 ? undefined : m.index + rest + 1).replace(/\s+/g, ' ').trim();
    return { name: other, sentence: sentence.length > 160 ? `${sentence.slice(0, 157)}...` : sentence };
  }
  return null;
}

/** Ask when a saved description names another of the kennel's puppies. before is null for a new puppy. */
export async function checkDescription(env, { breederId, puppyId = '', litterId = null, parentIds = [], f, before = null, confirm }) {
  if (!f.description || confirmed(confirm).has('name')) return;
  if (before && before.description === f.description && before.name === f.name) return;
  const { results: others } = await env.DB.prepare(
    "SELECT DISTINCT name FROM puppies WHERE breeder_id = ? AND id != ? AND publication_state != 'archived'",
  ).bind(breederId, puppyId).all();
  if (!others.length) return;
  const skip = (await env.DB.prepare(
    `SELECT business_name AS n FROM breeder_profiles WHERE breeder_id = ?1 UNION SELECT contact_name FROM breeder_profiles WHERE breeder_id = ?1
     UNION SELECT d.name FROM parent_dogs d WHERE d.breeder_id = ?1
       AND (d.id IN (?2, ?3) OR d.id IN (SELECT mom_id FROM litters WHERE id = ?4 UNION SELECT dad_id FROM litters WHERE id = ?4))`,
  ).bind(breederId, parentIds[0] || null, parentIds[1] || null, litterId).all()).results.map((r) => r.n);
  const hit = otherPuppyNamed(f.description, f.name, others.map((o) => o.name), skip);
  if (hit) throw ask('name', `The description names ${hit.name}, another of this kennel's puppies, and not ${f.name}. It says "${hit.sentence}"`, { yes: 'Save it as written', no: 'Fix the description' });
}

const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');

/**
 * Another of the kennel's puppies for sale with this exact photo file, or null. The size and dimensions on the row
 * narrow it to a file or two, and storage already keeps the MD5 of each one, so photos added before this
 * check are covered with nothing to fill in. An imported photo has no stored file and is not compared.
 */
export async function samePhoto(env, breederId, puppyId, img) {
  const { results } = await env.DB.prepare(
    `SELECT ph.r2_key, p.id, p.name FROM photos ph JOIN puppies p ON p.id = ph.puppy_id
      WHERE ph.breeder_id = ? AND ph.puppy_id != ? AND ph.bytes = ? AND ph.width IS ? AND ph.height IS ? AND ph.r2_key IS NOT NULL
        AND p.publication_state != 'archived' AND p.availability != 'placed' ORDER BY ph.created_at LIMIT 10`,
  ).bind(breederId, puppyId, img.bytes.length, img.size ? img.size.w : null, img.size ? img.size.h : null).all();
  if (!results.length) return null;
  const md5 = hex(await crypto.subtle.digest('MD5', img.bytes));
  for (const r of results) {
    const o = await env.FILES.head(r.r2_key);
    if (o && ((o.checksums && o.checksums.md5 && hex(o.checksums.md5) === md5) || o.etag === md5)) return { id: r.id, name: r.name };
  }
  return null;
}

/** The upload's half of samePhoto: ask once, then return the puppy it is shared with to keep on the row. */
export async function checkPhotoShared(env, breederId, puppy, img, confirm) {
  const other = await samePhoto(env, breederId, puppy.id, img);
  if (other && !confirmed(confirm).has('photo')) {
    throw ask('photo', `This photo is already on ${other.name}. Add it to ${puppy.name} as well?`, { yes: 'Add it anyway', no: 'Leave it out' });
  }
  return other ? other.id : null;
}

const SAID = { available: 'available', pending: 'reserved' };

/**
 * A puppy the kennel's own website editor sent, marked adopted here by hand while that editor says
 * otherwise. The editor is the main record, so the answer points to it.
 */
export async function checkEditorStatus(env, before, availability, confirm) {
  if (availability !== 'placed' || before.availability === 'placed') return;
  if (!before.source_id || !SAID[before.source_status] || confirmed(confirm).has('status')) return;
  const k = await env.DB.prepare('SELECT editor_url FROM listing_keys WHERE breeder_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1').bind(before.breeder_id).first();
  throw ask('status', `The kennel's website editor still says ${before.name} is ${SAID[before.source_status]}, and that is the main record. Mark ${before.name} adopted there and this listing follows on its own.`,
    { yes: 'Only mark it here', link: (k && k.editor_url) || null, link_text: 'Open the editor' });
}

/** What the admin's Waiting on you shows from these checks. */
export async function recordQuestions(env) {
  const shared = (await env.DB.prepare(
    `SELECT p.id AS puppy_id, p.name AS puppy, o.name AS other, p.breeder_id, bp.business_name, COUNT(*) AS photos
       FROM photos ph JOIN puppies p ON p.id = ph.puppy_id JOIN puppies o ON o.id = ph.shared_with
       LEFT JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id
      WHERE ph.shared_with IS NOT NULL AND p.publication_state != 'archived' AND p.availability != 'placed'
        AND o.publication_state != 'archived' AND o.availability != 'placed'
      GROUP BY p.id, o.id ORDER BY MIN(ph.created_at)`,
  ).all()).results;
  const status = (await env.DB.prepare(
    `SELECT p.id AS puppy_id, p.name AS puppy, p.availability, p.source_status, p.breeder_id, bp.business_name
       FROM puppies p LEFT JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id
      WHERE p.source_id IS NOT NULL AND p.source_status IS NOT NULL AND p.source_status != p.availability AND p.publication_state = 'published'
      ORDER BY p.updated_at`,
  ).all()).results;
  return { shared_photos: shared, status_differs: status };
}
