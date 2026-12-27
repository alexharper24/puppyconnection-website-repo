// Uploaded photos (spec section 7, Uploads).
//
// The type is decided from the file's first bytes, never from its name or the header the
// browser sent. Then metadata is stripped before anything is stored, because phone photos
// carry GPS coordinates, the publish commits photos into the public site repository, and an
// unstripped file can publish a home-based breeder's location.

import { bad } from './util.js';

export const MAX_BYTES = 15 * 1024 * 1024;

export function sniff(bytes) {
  const b = bytes;
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
      && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/** JPEG: drop APP1 (EXIF, XMP), APP13 (IPTC) and comments; keep everything else. */
function stripJpeg(b) {
  const out = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw bad('That JPEG is damaged.');
    const marker = b[i + 1];
    if (marker === 0xda) { out.push(b.subarray(i)); return concat(out); }   // start of scan: the rest is image data
    if (marker >= 0xd0 && marker <= 0xd9) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    const seg = b.subarray(i, i + 2 + len);
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) out.push(seg);
    i += 2 + len;
  }
  throw bad('That JPEG is incomplete.');
}

/** PNG: drop eXIf and the text chunks. */
function stripPng(b) {
  const out = [b.subarray(0, 8)];
  let i = 8;
  const drop = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const end = i + 12 + len;
    if (!drop.has(type)) out.push(b.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return concat(out);
}

/** WebP: drop the EXIF and XMP chunks and clear their flags in VP8X. */
function stripWebp(b) {
  const chunks = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
    const len = b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24);
    const end = i + 8 + len + (len & 1);
    if (type !== 'EXIF' && type !== 'XMP ') {
      const c = b.slice(i, end);
      if (type === 'VP8X') c[8] &= ~(0x08 | 0x04);   // EXIF and XMP present flags
      chunks.push(c);
    }
    i = end;
  }
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 12));
  const size = body.length + 4;
  header[4] = size & 0xff; header[5] = (size >> 8) & 0xff; header[6] = (size >> 16) & 0xff; header[7] = (size >> 24) & 0xff;
  return concat([header, body]);
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Read dimensions so the site can reserve the right box before the image loads. */
export function dimensions(bytes, type) {
  const b = bytes;
  try {
    if (type === 'image/png') return { w: (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0, h: (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0 };
    if (type === 'image/jpeg') {
      let i = 2;
      while (i < b.length) {
        const m = b[i + 1];
        const len = (b[i + 2] << 8) | b[i + 3];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
        }
        i += 2 + len;
      }
    }
    if (type === 'image/webp') {
      const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (kind === 'VP8X') return { w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
      if (kind === 'VP8 ') return { w: (b[26] | b[27] << 8) & 0x3fff, h: (b[28] | b[29] << 8) & 0x3fff };
      if (kind === 'VP8L') {
        const n = b[21] | b[22] << 8 | b[23] << 16 | b[24] << 24;
        return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 };
      }
    }
  } catch { /* fall through */ }
  return null;
}

export function cleanImage(bytes) {
  if (bytes.length > MAX_BYTES) throw bad('Photos can be up to 15 MB.');
  const type = sniff(bytes);
  if (!type) throw bad('Photos must be JPEG, PNG or WebP.');
  const clean = type === 'image/jpeg' ? stripJpeg(bytes) : type === 'image/png' ? stripPng(bytes) : stripWebp(bytes);
  return { bytes: clean, type, size: dimensions(clean, type) };
}

// WebP copies made on the server (site audit 2026-12-16). The portal and the admin draw a 1600 px photo and a 640 px
// card in the browser, but Safari cannot write WebP, so an iPhone upload arrived as JPEG and was served as uploaded,
// about 350 KB a photo against about 80 KB as WebP. The Images binding now makes both copies after the upload is
// stored, whatever the device:
//   <key>.display  at most 1600 px, WebP quality 82, kept only when smaller than the upload (/media/<id>)
//   <key>.card     at most 640 px, WebP quality 82 (/media/<id>/card)
// The upload stays at its key as the original. An upload that is already WebP keeps the browser's own copies.
// Nothing here can fail an upload: without the binding, or when a copy cannot be made (the free plan stops new
// transformations past 5,000 a month without charging), the photo is served as before and the browser's card stands.
export const DISPLAY_EDGE = 1600;
export const CARD_EDGE = 640;
const COPY_QUALITY = 82;
// The upload waits for its copies, so a copy that gets no answer is given up on. Measured against the real service on
// 2026-12-16: 0.6 to 1.1 seconds for both copies of a 190 to 480 KB upload.
const COPY_TIMEOUT_MS = 8000;
const within = (promise, ms) => {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

async function webpCopy(env, bytes, edge, quality = COPY_QUALITY) {
  const made = await env.IMAGES.input(new Blob([bytes]).stream())
    .transform({ width: edge, height: edge, fit: 'scale-down' })
    .output({ format: 'image/webp', quality });
  const out = new Uint8Array(await made.response().arrayBuffer());
  return sniff(out) === 'image/webp' ? out : null;
}

/** Make and store the copies of a stored upload. Returns the bytes of each copy stored, null where none was. */
export async function saveWebpCopies(env, key, bytes, type, { timeoutMs = COPY_TIMEOUT_MS } = {}) {
  const done = { display: null, card: null };
  if (!env.IMAGES || !key || type === 'image/webp') return done;
  for (const [name, edge] of [['display', DISPLAY_EDGE], ['card', CARD_EDGE]]) {
    try {
      const copy = await within(webpCopy(env, bytes, edge), timeoutMs);
      if (!copy || (name === 'display' && copy.length >= bytes.length)) continue;
      await env.FILES.put(`${key}.${name}`, copy, { httpMetadata: { contentType: 'image/webp' } });
      done[name] = copy.length;
    } catch (e) {
      console.error(`webp ${name} copy failed`, key, e && e.message);
    }
  }
  return done;
}

// The thumbnail copy (Alex, 2026-12-27). A puppy page's thumbnails show at about 111 px and each downloaded the 640 px
// card, about 30 KB apiece on a page with a dozen or more. <key>.thumb is at most 320 px, WebP, at /media/<id>/thumb.
// The site Worker makes it from the card the first time a photo is asked for and keeps it (lib/media.js), so every way
// a photo arrives is covered and each photo costs one transformation. ops/thumb_copies.py made the ones from before.
export const THUMB_EDGE = 320;
const THUMB_QUALITY = 75;
const THUMB_TIMEOUT_MS = 4000;

/** Make and store the thumbnail copy from a photo's bytes. Returns its bytes, or null when none could be made. */
export async function saveThumb(env, key, bytes, { timeoutMs = THUMB_TIMEOUT_MS } = {}) {
  if (!env.IMAGES || !key) return null;
  try {
    const thumb = await within(webpCopy(env, bytes, THUMB_EDGE, THUMB_QUALITY), timeoutMs);
    if (!thumb || thumb.length >= bytes.length) return null;
    await env.FILES.put(`${key}.thumb`, thumb, { httpMetadata: { contentType: 'image/webp' } });
    return thumb;
  } catch (e) {
    console.error('thumb copy failed', key, e && e.message);
    return null;
  }
}

/** True when the card beside this key is the server's WebP, so a JPEG or PNG card from the browser must not replace it. */
export async function hasWebpCard(env, key, incomingType) {
  if (incomingType === 'image/webp') return false;
  const head = await env.FILES.head(`${key}.card`);
  return !!head && head.httpMetadata?.contentType === 'image/webp';
}
