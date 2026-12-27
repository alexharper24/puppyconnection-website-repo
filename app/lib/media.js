// Photos and brand images served from R2 (plan P2.3, decision D11).
//
// Every puppy photo, whether a breeder uploaded it or the Wix import brought it in, lives in R2
// under uploads/<breeder id>/<photo id>.<ext>, with a small ".card" copy beside it when the
// browser made one. The public site serves it at /media/<photo id> and /media/<photo id>/card,
// and only while its puppy is public. A logo or kennel photo lives under brand/<breeder id>/ and
// is served at /brand/<breeder id>/logo or /kennel, to anyone only while the breeder is public.
// A saved parent's photo and a public document (migrations/0050) are served at /media/parent/<id>
// and /media/doc/<id>, only while the parent is on a public litter or the document is public.
//
// Imported only by small Workers, so this file imports nothing heavier than lib/images.js.
// The site repository (alexharper24/puppyconnection-site) carries a copy, made by
// app/build/sync-site-repo.mjs.

import { saveThumb } from './images.js';

export const BRAND = { logo: 'logo_key', kennel: 'kennel_key' };

const PHOTO_CACHE = 'public, max-age=31536000, immutable';

/**
 * A puppy photo by its id, or null when it should answer 404. A photo id never changes its
 * photo, so browsers keep it for a year (site audit 2026-12-16; a day before). The site Worker
 * keeps its own edge copy for an hour, so a photo taken down stops being served within the hour.
 * Older uploads have no card copy and are served whole.
 * A photo copied from Wix keeps its original at r2_key as the record and is served from the
 * copies beside it (ops/photo_copies.py): ".display", 1600 px WebP, for the photo itself, and
 * ".share", 1200 px JPEG, for og:image. A breeder's JPEG or PNG upload gets ".display" and a WebP
 * ".card" from the server at upload (lib/images.js saveWebpCopies), and a WebP upload was drawn
 * at 1600 px by the browser and is served whole.
 * ".thumb", 320 px WebP, is made from the card the first time it is asked for. When it cannot be made
 * the card is served for an hour rather than a year, so a later visit gets the thumbnail.
 */
export async function serveMedia(env, id, { card = false, share = false, thumb = false } = {}) {
  const photo = await env.DB.prepare(
    // A photo the quality check sent back or is holding is never public (migrations/0018).
    // EXISTS on the one puppy lets D1 look it up by key, 4 rows read, where "puppy_id IN (SELECT id
    // FROM public_puppies)" built the whole view for every photo, 853 rows (measured 2026-10-24, B13).
    "SELECT p.r2_key, p.content_type FROM photos p WHERE p.id = ? AND EXISTS (SELECT 1 FROM public_puppies pp WHERE pp.id = p.puppy_id) AND (p.quality IS NULL OR p.quality = 'pass')",
  ).bind(id).first();
  if (!photo?.r2_key) return null;
  const k = photo.r2_key;
  if (thumb) {
    const kept = await env.FILES.get(`${k}.thumb`);
    if (kept) return new Response(kept.body, { headers: { 'content-type': 'image/webp', 'cache-control': PHOTO_CACHE } });
    const from = await env.FILES.get(`${k}.card`) || await env.FILES.get(`${k}.display`) || await env.FILES.get(k);
    if (!from) return null;
    const bytes = new Uint8Array(await from.arrayBuffer());
    const made = await saveThumb(env, k, bytes);
    return new Response(made || bytes, {
      headers: { 'content-type': made ? 'image/webp' : from.httpMetadata?.contentType || photo.content_type, 'cache-control': made ? PHOTO_CACHE : 'public, max-age=3600' },
    });
  }
  const obj = (card && await env.FILES.get(`${k}.card`))
    || (share && await env.FILES.get(`${k}.share`))
    || (!card && await env.FILES.get(`${k}.display`))
    || await env.FILES.get(k);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: { 'content-type': obj.httpMetadata?.contentType || photo.content_type, 'cache-control': PHOTO_CACHE },
  });
}

/**
 * A logo or kennel photo. Anyone may have it while the breeder is public; otherwise only a
 * caller that allowPrivate() says may see it (the breeder themselves, or an operator).
 * Returns null when it should answer 404.
 */
export async function serveBrand(env, breederId, kind, { card = false, allowPrivate = async () => false } = {}) {
  const col = BRAND[kind];
  if (!col || !breederId) return null;
  const row = await env.DB.prepare(
    `SELECT p.${col} AS k, EXISTS (SELECT 1 FROM public_breeders pb WHERE pb.breeder_id = p.breeder_id) AS pub
       FROM breeder_profiles p WHERE p.breeder_id = ?`,
  ).bind(breederId).first();
  if (!row || !row.k) return null;
  if (!row.pub && !(await allowPrivate())) return null;
  const obj = (card && await env.FILES.get(`${row.k}.card`)) || await env.FILES.get(row.k);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType || 'application/octet-stream',
      'cache-control': row.pub ? 'public, max-age=86400' : 'private, no-store',
    },
  });
}

/**
 * A saved mom or dad's photo (migrations/0050), under parents/<breeder id>/ with a ".card" copy.
 * Anyone may have it while the parent is on a public litter (public_parents); otherwise only a
 * caller that allowPrivate(row) says may see it. Returns null when it should answer 404.
 */
export async function serveParentPhoto(env, id, { card = false, allowPrivate = async () => false } = {}) {
  const row = await env.DB.prepare(
    'SELECT d.photo_key, d.breeder_id, EXISTS (SELECT 1 FROM public_parents pp WHERE pp.id = d.id) AS pub FROM parent_dogs d WHERE d.id = ?',
  ).bind(id).first();
  if (!row || !row.photo_key) return null;
  if (!row.pub && !(await allowPrivate(row))) return null;
  const obj = (card && await env.FILES.get(`${row.photo_key}.card`)) || await env.FILES.get(row.photo_key);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: { 'content-type': obj.httpMetadata?.contentType || 'application/octet-stream', 'cache-control': row.pub ? 'public, max-age=86400' : 'private, no-store' },
  });
}

/**
 * A health record, guarantee or pedigree (migrations/0050). The site gives anyone only what
 * public_documents names, a public document of a public puppy or parent, kept under docs/ in R2.
 * The admin passes allowPrivate for operators, so a private one is served only to signed-in staff.
 * The file was checked by its first bytes at upload, and nosniff keeps the browser to that type.
 */
export async function serveDocument(env, id, { allowPrivate = async () => false } = {}) {
  const row = await env.DB.prepare(
    'SELECT d.*, EXISTS (SELECT 1 FROM public_documents pd WHERE pd.id = d.id) AS pub FROM documents d WHERE d.id = ?',
  ).bind(id).first();
  if (!row) return null;
  if (!row.pub && !(await allowPrivate(row))) return null;
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return null;
  const ext = String(row.r2_key).split('.').pop();
  const name = `${String(row.title || 'document').replace(/[^\w .()-]+/g, '').trim().slice(0, 80) || 'document'}.${ext}`;
  return new Response(obj.body, {
    headers: {
      'content-type': row.content_type, 'x-content-type-options': 'nosniff',
      'content-disposition': `inline; filename="${name}"`,
      // A document marked private later must not stay in a cache for long.
      'cache-control': row.pub ? 'public, max-age=300' : 'private, no-store',
    },
  });
}

/**
 * A kennel's health guarantee (migrations/0105), only while it is marked for families and the kennel
 * is on the site, as public_guarantees names it. Returns null when it should answer 404.
 */
export async function serveGuarantee(env, breederId) {
  if (!/^[\w-]{1,64}$/.test(String(breederId || ''))) return null;
  const row = await env.DB.prepare('SELECT * FROM public_guarantees WHERE breeder_id = ?').bind(breederId).first();
  if (!row) return null;
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return null;
  const name = `${String(row.title || 'Health guarantee').replace(/[^\w .()-]+/g, '').trim().slice(0, 80) || 'Health guarantee'}.${String(row.r2_key).split('.').pop()}`;
  return new Response(obj.body, {
    headers: { 'content-type': row.content_type, 'x-content-type-options': 'nosniff', 'content-disposition': `inline; filename="${name}"`, 'cache-control': 'public, max-age=300' },
  });
}

/**
 * A picture in a list email (Alex, 2026-11-05), stored by the admin under email/<id>. Anyone may
 * have it, because it went out in an email, and its id never changes its file, so it is cached for
 * a year. Returns null when it should answer 404.
 */
export async function serveEmailPicture(env, id) {
  if (!/^[0-9A-Za-z]{10,40}$/.test(String(id || ''))) return null;
  const obj = await env.FILES.get(`email/${id}`);
  if (!obj) return null;
  return new Response(obj.body, {
    headers: { 'content-type': obj.httpMetadata?.contentType || 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' },
  });
}
