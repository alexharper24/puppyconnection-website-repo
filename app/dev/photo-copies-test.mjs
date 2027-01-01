// The WebP copies the server makes of a JPEG or PNG upload (lib/images.js saveWebpCopies, site audit 2026-12-16).
//
//   node app/dev/photo-copies-test.mjs
//
// Part 1 runs on Node with a stand-in Images binding and file store: which copies are kept, that a WebP upload is
// left alone, and that a failing binding never fails the upload. Part 2 needs pc-portal and pc-admin running (PORTAL
// and ADMIN name them, 8787 and 8788 by default) and uploads a JPEG the way Safari does, as a breeder and as staff.
// Wrangler's local Images binding is a stand-in that resizes and writes WebP, so the sizes here are not production's.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { saveWebpCopies, hasWebpCard, sniff, dimensions } from '../lib/images.js';
import { serveMedia } from '../lib/media.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
const JPG = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test-1200.jpg')));
const SMALL_JPG = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg')));

let fails = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (!ok) fails += 1;
}

// A WebP file header followed by filler, of a chosen length, which is all sniff() reads.
const fakeWebp = (n) => { const b = new Uint8Array(n); b.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]); return b; };
function standIn({ sizes = {}, fail = false } = {}) {
  const files = new Map();
  const asked = [];
  return {
    files, asked,
    FILES: {
      put: async (k, v, o) => { files.set(k, { bytes: v, type: o?.httpMetadata?.contentType }); },
      head: async (k) => (files.has(k) ? { httpMetadata: { contentType: files.get(k).type } } : null),
    },
    IMAGES: {
      input: () => ({
        transform: (t) => ({
          output: async (o) => {
            asked.push({ ...t, ...o });
            if (fail) throw new Error('IMAGES_TRANSFORM_ERROR 9422');
            return { response: () => new Response(fakeWebp(sizes[t.width] || 100), { headers: { 'content-type': 'image/webp' } }) };
          },
        }),
      }),
    },
  };
}

async function unit() {
  const upload = new Uint8Array(5000);
  let env = standIn({ sizes: { 1600: 2000, 640: 500 } });
  let r = await saveWebpCopies(env, 'uploads/b/p.jpg', upload, 'image/jpeg');
  check('a JPEG upload gets a display copy and a card copy, both WebP', r.display === 2000 && r.card === 500
    && env.files.get('uploads/b/p.jpg.display')?.type === 'image/webp' && env.files.get('uploads/b/p.jpg.card')?.type === 'image/webp');
  check('the copies are asked for at 1600 and 640 px, never enlarged, WebP quality 82',
    env.asked.length === 2 && env.asked.every((a) => a.fit === 'scale-down' && a.format === 'image/webp' && a.quality === 82 && a.width === a.height)
    && env.asked[0].width === 1600 && env.asked[1].width === 640, JSON.stringify(env.asked));

  env = standIn({ sizes: { 1600: 6000, 640: 500 } });
  r = await saveWebpCopies(env, 'uploads/b/p.png', upload, 'image/png');
  check('a display copy that is not smaller than the upload is not kept, and the card still is',
    r.display === null && r.card === 500 && !env.files.has('uploads/b/p.png.display') && env.files.has('uploads/b/p.png.card'));

  env = standIn();
  r = await saveWebpCopies(env, 'uploads/b/p.webp', upload, 'image/webp');
  check('a WebP upload keeps the browser\'s own copies', r.display === null && r.card === null && env.asked.length === 0 && env.files.size === 0);

  env = standIn({ fail: true });
  r = await saveWebpCopies(env, 'uploads/b/p.jpg', upload, 'image/jpeg');
  check('a failing Images binding stores nothing and does not throw', r.display === null && r.card === null && env.files.size === 0);
  r = await saveWebpCopies({ FILES: env.FILES }, 'uploads/b/p.jpg', upload, 'image/jpeg');
  check('a Worker without the binding stores nothing and does not throw', r.display === null && r.card === null);

  env = standIn();
  env.IMAGES = { input: () => ({ transform: () => ({ output: () => new Promise(() => {}) }) }) };
  const t0 = Date.now();
  r = await saveWebpCopies(env, 'uploads/b/p.jpg', upload, 'image/jpeg', { timeoutMs: 150 });
  check('an Images binding that never answers is given up on, and the upload goes on', r.display === null && r.card === null && Date.now() - t0 < 2000);

  env = standIn();
  await env.FILES.put('k.card', fakeWebp(50), { httpMetadata: { contentType: 'image/webp' } });
  await env.FILES.put('j.card', new Uint8Array(50), { httpMetadata: { contentType: 'image/jpeg' } });
  check('a JPEG card from the browser does not replace the server\'s WebP card', await hasWebpCard(env, 'k', 'image/jpeg') === true);
  check('a WebP card from the browser is still accepted', await hasWebpCard(env, 'k', 'image/webp') === false);
  check('a JPEG card replaces an older JPEG card, and lands when there is none',
    await hasWebpCard(env, 'j', 'image/jpeg') === false && await hasWebpCard(env, 'none', 'image/jpeg') === false);

  // The thumbnail the site Worker makes on first request (lib/media.js, 2026-12-27).
  const site = async (o) => {
    const e = standIn(o);
    e.gets = [];
    e.FILES.get = async (k) => { e.gets.push(k); const f = e.files.get(k); return f ? { body: f.bytes, httpMetadata: { contentType: f.type }, arrayBuffer: async () => f.bytes.slice().buffer } : null; };
    e.DB = { prepare: () => ({ bind: () => ({ first: async () => ({ r2_key: 'u/p.jpg', content_type: 'image/jpeg' }) }) }) };
    await e.FILES.put('u/p.jpg', new Uint8Array(9000), { httpMetadata: { contentType: 'image/jpeg' } });
    await e.FILES.put('u/p.jpg.card', new Uint8Array(3000), { httpMetadata: { contentType: 'image/jpeg' } });
    return e;
  };
  const size = async (res) => (await res.arrayBuffer()).byteLength;
  env = await site({ sizes: { 320: 700 } });
  let t = await serveMedia(env, 'x', { thumb: true });
  check('a thumbnail is made at 320 px from the card, kept, and cached for a year', await size(t) === 700 && env.asked.length === 1 && env.asked[0].width === 320
    && env.files.get('u/p.jpg.thumb')?.type === 'image/webp' && t.headers.get('content-type') === 'image/webp' && /31536000/.test(t.headers.get('cache-control')) && !env.gets.includes('u/p.jpg'));
  t = await serveMedia(env, 'x', { thumb: true });
  check('the second request is served from the kept copy with nothing made', await size(t) === 700 && env.asked.length === 1);
  env = await site({ fail: true });
  t = await serveMedia(env, 'x', { thumb: true });
  check('when a thumbnail cannot be made the card is served for an hour', await size(t) === 3000 && t.headers.get('content-type') === 'image/jpeg' && t.headers.get('cache-control') === 'public, max-age=3600' && !env.files.has('u/p.jpg.thumb'));
  env = await site({ sizes: { 320: 5000 } });
  t = await serveMedia(env, 'x', { thumb: true });
  check('a thumbnail no smaller than the card is not kept', await size(t) === 3000 && !env.files.has('u/p.jpg.thumb'));
  t = await serveMedia(env, 'x', { card: true });
  check('the card and the full photo are served as before', await size(t) === 3000 && await size(await serveMedia(env, 'x')) === 9000);
}

function sql(command) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to', path.join(APP, '.state'),
    '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
function stored(key) {
  const tmp = path.join(APP, '.state', `copy-test-${process.pid}.bin`);
  try {
    execFileSync(process.execPath, [WRANGLER, 'r2', 'object', 'get', `puppyconnection-files/${key}`, '--local', '--persist-to', path.join(APP, '.state'),
      '--config', path.join(APP, 'portal/wrangler.jsonc'), '--file', tmp], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] });
    return new Uint8Array(fs.readFileSync(tmp));
  } catch { return null; } finally { fs.rmSync(tmp, { force: true }); }
}

async function live() {
  const { Client, mailLink, usePasswordLink } = await import('./e2e.mjs');
  const PORTAL = process.env.PORTAL || 'http://localhost:8787';
  const ADMIN = process.env.ADMIN || 'http://localhost:8788';
  const admin = new Client(ADMIN);
  const stamp = `copies-${Date.now().toString(36)}`;
  const email = `${stamp}@breeders.test`;
  const c = new Client(PORTAL);
  await c.req('POST', '/auth/signup', { email, business_name: `Copies Kennel ${stamp}` });
  await usePasswordLink(c, await mailLink(email));
  const me = (await c.get('/api/me')).data;
  await c.put('/api/profile', { version: me.profile.version, business_name: `Copies Kennel ${stamp}`, public_phone: '555-0103', city: 'Goshen', state: 'IN' });
  await c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  await admin.post(`/api/breeders/${me.id}/approve`, {});
  const litter = (await c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-11-01' })).data.id;
  const puppy = (await c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: litter, name: 'Copy', price: 1500 })).data.id;
  const jpeg = { headers: { 'content-type': 'image/jpeg' } };

  for (const [who, cl] of [['a breeder', c], ['staff', admin]]) {
    const up = await cl.req('POST', `/api/puppies/${puppy}/photos`, JPG, jpeg);
    const id = up.data?.id;
    const key = id && sql(`SELECT r2_key FROM photos WHERE id = '${id}'`)[0]?.r2_key;
    const orig = key && stored(key), display = key && stored(`${key}.display`), card = key && stored(`${key}.card`);
    check(`${who}: the JPEG upload is stored as the original`, up.status === 201 && !!orig && sniff(orig) === 'image/jpeg');
    const cd = card && dimensions(card, 'image/webp');
    check(`${who}: the server made a WebP card no larger than 640 px`, !!card && sniff(card) === 'image/webp' && !!cd && Math.max(cd.w, cd.h) <= 640,
      card ? `${sniff(card)} ${JSON.stringify(cd)}` : 'no card stored');
    const dd = display && dimensions(display, 'image/webp');
    check(`${who}: a display copy, when kept, is WebP, smaller than the upload and no larger than 1600 px`,
      !display || (sniff(display) === 'image/webp' && display.length < orig.length && !!dd && Math.max(dd.w, dd.h) <= 1600),
      display ? `${sniff(display)} ${display.length} of ${orig.length}` : '');
    check(`${who}: a card over the size limit is still refused`, (await cl.req('POST', `/api/photos/${id}/card`, JPG, jpeg)).status === 400);
    // Safari's card, a JPEG at card size. It is accepted, and the server's WebP card stays.
    const sent = await cl.req('POST', `/api/photos/${id}/card`, SMALL_JPG, jpeg);
    const after = stored(`${key}.card`);
    check(`${who}: a JPEG card from the browser leaves the server's WebP card in place`,
      sent.status === 201 && sent.data?.kept === 'server' && !!after && sniff(after) === 'image/webp', JSON.stringify(sent.data));
    const del = await cl.req('DELETE', `/api/photos/${id}`);
    check(`${who}: removing the photo removes the original and its copies`, del.status === 200 && !stored(key) && !stored(`${key}.card`) && !stored(`${key}.display`));
  }
}

await unit();
if (process.argv.includes('--unit')) console.log('skipped the running Workers (--unit)');
else await live();
console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
