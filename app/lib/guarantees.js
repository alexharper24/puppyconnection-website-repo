// Health guarantees families sign (Alex, 2026-11-27, approved by the client 2026-11-28).
//
// Puppy Connection does not sell puppies. Each kennel keeps one health guarantee on its profile, the
// breeder's own document, which covers every puppy it lists (breeder_guarantees). Once a family has
// agreed to buy a puppy, the breeder sends them a private link from that puppy in the portal. The
// guarantee is copied as it is at that moment, with its SHA-256, so replacing it later never changes
// what a family read. The family reads it, types their full name and ticks that they agree, and the
// family and the breeder each get an emailed copy. The breeder and their kennel members see the
// record in the portal, and Puppy Connection's owner and staff see it, and can print it, in the admin.
//
// What is kept about the family is the name and email the breeder entered, the name they typed and
// when they signed. Nothing about where they signed from is kept, and the audit log names only the
// signing's id. An unsigned link stops working after SIGN_DAYS and is deleted then (lib/retention.js),
// a canceled one is deleted at once, and a signed one stays until the kennel's account is removed.
// The wording of the guarantee is always the breeder's own, and nothing here writes or changes terms.

import { now, addDays, ulid, randomToken, sha256hex, clean, bad, esc } from './util.js';
import { cleanDocument } from './parents.js';
import { addSignaturePage } from './pdfsign.js';

export const SIGN_DAYS = 30;
export const MAX_GUARANTEE_BYTES = 10 * 1024 * 1024;
export const SIGNED_TITLE = 'Signed health guarantee';
// The site's own wording about the sale (build/generate.mjs, the seller statement on puppy pages).
export const NOT_THE_SELLER = 'Puppy Connection does not sell puppies. This puppy is sold by its breeder, and the sale is agreed between you and the breeder.';

const extOf = (type) => ({ 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[type] || 'bin');
export const guaranteeKey = (breederId, id, type) => `guarantee/${breederId}/${id}.${extOf(type)}`;
export const signedKey = (breederId, id, type) => `signed/${breederId}/${id}.${extOf(type)}`;
/** The v= a file's address carries, which changes whenever the file is replaced. */
export const guaranteeVersion = (key) => String(key || '').split('/').pop().split('.')[0].slice(-10).toLowerCase();

async function sha256bytes(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** The kennel's guarantee row, or null. */
export async function loadGuarantee(env, breederId) {
  return env.DB.prepare('SELECT * FROM breeder_guarantees WHERE breeder_id = ?').bind(breederId).first();
}

/** What the portal and the admin show about the guarantee. fileBase is where its file is served. */
export function guaranteeView(row, fileBase) {
  if (!row) return null;
  return {
    title: row.title, visibility: row.visibility, content_type: row.content_type, bytes: row.bytes,
    pdf: row.content_type === 'application/pdf', updated_at: row.updated_at,
    file: `${fileBase}?v=${guaranteeVersion(row.r2_key)}`,
  };
}

/** Whether families may see it, from the request. */
export function visibilityOf(v, fallback) {
  const s = v == null || v === '' ? fallback : String(v);
  if (!['public', 'private'].includes(s)) throw bad('Choose whether families can read your guarantee on the site.');
  return s;
}

/**
 * Store a new or replacement guarantee. The file is checked by its first bytes, as any document is,
 * and a photo of a page has its metadata stripped. Returns the statement to run and the old file's
 * key, which the caller deletes once the statement has run. Signing links already sent keep their
 * own copies.
 */
export async function storeGuarantee(env, breederId, raw, { title, visibility }) {
  if (raw.length > MAX_GUARANTEE_BYTES) throw bad('Your guarantee can be up to 10 MB. A scan at a lower resolution will fit.');
  const file = cleanDocument(raw);
  const old = await loadGuarantee(env, breederId);
  const key = guaranteeKey(breederId, ulid(), file.type);
  await env.FILES.put(key, file.bytes, { httpMetadata: { contentType: file.type } });
  const t = now();
  const vis = visibilityOf(visibility, old ? old.visibility : 'private');
  const name = clean(title, 120) || (old && old.title) || 'Health guarantee';
  return {
    old,
    oldKey: old ? old.r2_key : null,
    row: { breeder_id: breederId, title: name, visibility: vis, r2_key: key, content_type: file.type, bytes: file.bytes.length },
    stmt: env.DB.prepare(
      `INSERT INTO breeder_guarantees (breeder_id, title, visibility, r2_key, content_type, bytes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (breeder_id) DO UPDATE SET title = excluded.title, visibility = excluded.visibility, r2_key = excluded.r2_key,
         content_type = excluded.content_type, bytes = excluded.bytes, updated_at = excluded.updated_at`,
    ).bind(breederId, name, vis, key, file.type, file.bytes.length, t, t),
  };
}

/** The file of a kennel's guarantee as a response, for the breeder's own copy or an operator. */
export async function guaranteeFile(env, row, { cache = 'private, no-store' } = {}) {
  if (!row) return null;
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return null;
  return new Response(obj.body, { headers: fileHeaders(row.content_type, row.title, row.r2_key, cache) });
}

function fileHeaders(type, title, key, cache) {
  const name = `${String(title || 'Health guarantee').replace(/[^\w .()-]+/g, '').trim().slice(0, 80) || 'Health guarantee'}.${String(key).split('.').pop()}`;
  return {
    'content-type': type, 'x-content-type-options': 'nosniff', 'content-disposition': `inline; filename="${name}"`, 'cache-control': cache,
    // The signing page shows the guarantee in a frame of its own origin.
    'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
  };
}

// ------------------------------------------------------------------ signing links

/** Where a signing stands: 'signed', 'waiting' or 'expired'. */
export function signingStatus(row, t = now()) {
  if (row.signed_at) return 'signed';
  return row.expires_at > t ? 'waiting' : 'expired';
}

/** A signing as the portal and the admin show it, never with its token hash or file keys. */
export function signingView(row, copyBase) {
  return {
    id: row.id, puppy_id: row.puppy_id, puppy_name: row.puppy_name, family_name: row.family_name, family_email: row.family_email,
    sent_at: row.sent_at, expires_at: row.expires_at, signed_name: row.signed_name, signed_at: row.signed_at,
    status: signingStatus(row), copy: row.signed_at ? `${copyBase}/${row.id}/copy` : null,
  };
}

export async function signingsFor(env, breederId) {
  return (await env.DB.prepare('SELECT * FROM guarantee_signings WHERE breeder_id = ? ORDER BY sent_at DESC').bind(breederId).all()).results;
}

/** The family's name and email from the breeder's form. */
export function familyFields(body) {
  const name = clean(body.family_name, 120);
  const email = (clean(body.family_email, 254) || '').toLowerCase();
  if (!name) throw bad('Enter the name of the family buying the puppy.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('Enter the family\'s email address.');
  return { name, email };
}

/**
 * A new signing link for one puppy. Copies the kennel's guarantee as it is now and returns the row,
 * the token for the link (shown once, never stored) and the statement to run.
 */
export async function createSigning(env, { breeder, puppy, guarantee, family, sentBy }) {
  const obj = await env.FILES.get(guarantee.r2_key);
  if (!obj) throw bad('Your guarantee file could not be read. Upload it again on your profile.');
  const bytes = new Uint8Array(await obj.arrayBuffer());
  const id = ulid();
  const key = signedKey(breeder.id, id, guarantee.content_type);
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: guarantee.content_type } });
  const token = randomToken();
  const t = now();
  const row = {
    id, breeder_id: breeder.id, puppy_id: puppy.id, puppy_name: puppy.name, business_name: breeder.business_name || 'The breeder',
    family_name: family.name, family_email: family.email, token_hash: await sha256hex(token), r2_key: key,
    content_type: guarantee.content_type, bytes: bytes.length, sha256: await sha256bytes(bytes),
    sent_at: t, sent_by: sentBy, expires_at: addDays(t, SIGN_DAYS), signed_name: null, signed_at: null, signed_copy_key: null,
  };
  const cols = Object.keys(row);
  return {
    row, token,
    stmt: env.DB.prepare(`INSERT INTO guarantee_signings (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((c) => row[c])),
  };
}

/** The signing a link's token names, or null. */
export async function signingByToken(env, token) {
  if (!/^[\w-]{30,60}$/.test(String(token || ''))) return null;
  return env.DB.prepare('SELECT * FROM guarantee_signings WHERE token_hash = ?').bind(await sha256hex(token)).first();
}

/** A time as "November 28, 2026 at 3:14 PM Eastern Time", Puppy Connection being in Indiana. */
export function longTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  const tz = 'America/Indiana/Indianapolis';
  const day = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: tz });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  return `${day} at ${time} Eastern Time`;
}

/** The details a signed copy carries, for the signature page and the printable page. */
export function signatureBlocks(row) {
  return [
    { label: 'Puppy', value: row.puppy_name },
    { label: 'Breeder', value: row.business_name },
    { label: 'Signed by', value: row.signed_name },
    { label: 'Agreed to', value: 'I have read this health guarantee and agree to it.' },
    { label: 'Signed', value: longTime(row.signed_at) },
    { label: 'Signing link sent to', value: `${row.family_name}, ${row.family_email}, on ${longTime(row.sent_at)}` },
    { label: 'Guarantee file fingerprint (SHA-256)', value: row.sha256 },
    { text: `This is ${row.business_name}'s own health guarantee, exactly as it was when the signing link was sent. The guarantee is between the family and the breeder. ${NOT_THE_SELLER}` },
  ];
}

/** The typed name, checked. */
export function typedName(v) {
  const name = clean(v, 120) || '';
  if (name.length < 2) throw bad('Type your full name to sign.');
  return name;
}

/**
 * Record the signature. For a PDF the signed copy is the file with the signature page added, stored
 * beside it. A file the page cannot be added to keeps no copy, and the printable page stands in.
 * Returns the row as signed, or null when it was signed or expired in the meantime.
 */
export async function recordSignature(env, row, name) {
  const t = now();
  const signed = { ...row, signed_name: name, signed_at: t };
  let copyKey = null;
  if (row.content_type === 'application/pdf') {
    const obj = await env.FILES.get(row.r2_key);
    if (obj) {
      try {
        const out = await addSignaturePage(new Uint8Array(await obj.arrayBuffer()), SIGNED_TITLE, signatureBlocks(signed));
        copyKey = row.r2_key.replace(/\.pdf$/, '-signed.pdf');
        await env.FILES.put(copyKey, out, { httpMetadata: { contentType: 'application/pdf' } });
      } catch (e) {
        console.error('signature page', String(e.message || e).slice(0, 120));
        copyKey = null;
      }
    }
  }
  const r = await env.DB.prepare(
    'UPDATE guarantee_signings SET signed_name = ?, signed_at = ?, signed_copy_key = ? WHERE id = ? AND signed_at IS NULL AND expires_at > ?',
  ).bind(name, t, copyKey, row.id, t).run();
  if (!r.meta.changes) {
    if (copyKey) await env.FILES.delete(copyKey);
    return null;
  }
  return { ...signed, signed_copy_key: copyKey };
}

/** The guarantee as it was sent, for the signing page and the copy. */
export async function sentFile(env, row) {
  const obj = await env.FILES.get(row.r2_key);
  if (!obj) return null;
  return new Response(obj.body, { headers: fileHeaders(row.content_type, 'Health guarantee', row.r2_key, 'private, no-store') });
}

/**
 * The signed copy. A PDF with its signature page is served as the file, ready to save or print. An
 * image, or a PDF the page could not be added to, gets a printable page with the guarantee and the
 * details. docUrl is where that page loads the guarantee as sent.
 */
export async function signedCopy(env, row, docUrl) {
  if (!row || !row.signed_at) return null;
  if (row.signed_copy_key) {
    const obj = await env.FILES.get(row.signed_copy_key);
    if (obj) {
      const name = `Signed health guarantee, ${row.puppy_name}`.replace(/[^\w .,()-]+/g, '').slice(0, 80);
      return new Response(obj.body, { headers: { ...fileHeaders('application/pdf', name, row.signed_copy_key, 'private, no-store') } });
    }
  }
  const pdf = row.content_type === 'application/pdf';
  const details = signatureBlocks(row).map((b) => (b.label
    ? `<div class="sg-row"><dt>${esc(b.label)}</dt><dd>${esc(b.value)}</dd></div>`
    : `<p class="sg-note">${esc(b.text)}</p>`)).join('');
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="robots" content="noindex,nofollow"><title>${esc(SIGNED_TITLE)}, ${esc(row.puppy_name)}</title>
<style>
:root{color-scheme:light only}
body{margin:0;background:#fff;color:#262626;font:16px/1.5 "Segoe UI",system-ui,sans-serif}
main{max-width:46rem;margin:0 auto;padding:2rem 1rem}
h1{font:600 1.7rem/1.2 Georgia,serif;margin:0 0 1rem}
.doc img{display:block;max-width:100%;height:auto;margin:0 auto;border:1px solid #ddd}
.doc a{font-weight:600}
.sign{margin-top:2rem}
dl{margin:0}
.sg-row{padding:.5rem 0;border-bottom:1px solid #e2ddd1}
dt{font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:#6f6a60;font-weight:600}
dd{margin:.15rem 0 0;overflow-wrap:anywhere}
.sg-note{font-size:.9rem;color:#4a4740;margin-top:1rem}
.bar{display:flex;gap:.6rem;margin-bottom:1.5rem}
.bar button{font:inherit;font-weight:600;padding:.55rem 1.2rem;border:0;border-radius:4px;background:#262626;color:#fff;cursor:pointer}
@media print{.bar{display:none}main{padding:0}.sign{break-before:page}}
</style></head><body><main>
<div class="bar"><button type="button" id="print">Print or save as PDF</button></div>
<section class="doc">${pdf
    ? `<h1>${esc(row.business_name)}'s health guarantee</h1><p>The guarantee is a PDF. <a href="${esc(docUrl)}" target="_blank" rel="noopener">Open the guarantee as it was sent</a> to print it with this page.</p>`
    : `<img src="${esc(docUrl)}" alt="${esc(row.business_name)}'s health guarantee">`}</section>
<section class="sign"><h1>${esc(SIGNED_TITLE)}</h1><dl>${details}</dl></section>
</main><script src="/guarantee-print.js?v=1"></script></body></html>`;
  return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' } });
}

/**
 * Delete signings and their files: unsigned ones whose link has run out (all of a kennel's when
 * breederId is given), with the family emails' send records. Returns how many went.
 */
export async function deleteSignings(env, where, binds) {
  const rows = (await env.DB.prepare(`SELECT id, family_email, r2_key, signed_copy_key FROM guarantee_signings WHERE ${where}`).bind(...binds).all()).results;
  if (!rows.length) return 0;
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => '?').join(', ');
  const emails = [...new Set(rows.map((r) => r.family_email))];
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM email_log WHERE template LIKE 'guarantee_%' AND to_addr IN (${emails.map(() => '?').join(', ')})`).bind(...emails),
    env.DB.prepare(`DELETE FROM guarantee_signings WHERE id IN (${marks})`).bind(...ids),
  ]);
  const keys = rows.flatMap((r) => [r.r2_key, r.signed_copy_key]).filter(Boolean);
  for (let i = 0; i < keys.length; i += 1000) await env.FILES.delete(keys.slice(i, i + 1000));
  return rows.length;
}

/** The daily job's part: unsigned links past their 30 days. */
export async function expireSignings(env, t = now()) {
  return deleteSignings(env, 'signed_at IS NULL AND expires_at <= ? LIMIT 200', [t]);
}
