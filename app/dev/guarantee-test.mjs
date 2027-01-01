// Health guarantees families sign (migrations/0105, Alex 2026-11-27, approved by the client 2026-11-28).
//
//   PORTAL=http://localhost:8787 ADMIN=http://localhost:8788 node app/dev/guarantee-test.mjs
//
// Part 1 runs in this process: the signature page added to the three sample PDFs, a page tree whose
// Kids is its own object, an encrypted file refused, and the text escaping. Part 2 drives the running
// local portal and admin: a breeder uploads one guarantee on the profile, sends a family a signing
// link from a puppy, the family opens and signs it, both get an emailed copy, the copy is the
// breeder's file as it was sent with the signature page after it, a replaced guarantee never changes
// what was sent, another breeder can reach none of it, an operator can print it, an image guarantee
// gets a printable page, links run out and can be canceled, and only a guarantee marked for families
// reaches the export and the generated pages. Part 3 runs the retention job over an in-memory copy.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client, signUp } from './e2e.mjs';
import { d1, r2, freshSchema } from './node-env.mjs';
import { addSignaturePage, pageCount, pdfString } from '../lib/pdfsign.js';
import { PdfError } from '../lib/pdfrotate.js';
import { retentionJob } from '../lib/retention.js';
import { build } from '../build/generate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
const fixture = (f) => new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures', f)));
const PDF_A = fixture('doc-sample-registration.pdf');
const PDF_B = fixture('doc-sample-xrefstream.pdf');
const JPG = fixture('gps-test.jpg');
const latin = (b) => Buffer.from(b).toString('latin1');

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}

function sql(command) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to',
    path.join(APP, '.state'), '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command],
  { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}

/** A small PDF built here, with the cross-reference worked out, for the cases the samples do not cover. */
function makePdf(objects, trailerExtra = '') {
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => { offsets.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${trailerExtra} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, 'latin1'));
}

// ---------------------------------------------------------------- part 1, the signature page
async function pdfChecks() {
  const blocks = [{ label: 'Signed by', value: 'Zoë O’Brien (Smith)' }, { text: 'A note long enough to wrap onto a second line of the page, so the wrapping is exercised as well as the label.' }];
  for (const [name, bytes] of [['registration', PDF_A], ['xref stream', PDF_B], ['rotated', fixture('doc-sample-rotated.pdf')]]) {
    const out = await addSignaturePage(bytes, 'Signed health guarantee', blocks);
    const before = await pageCount(bytes), after = await pageCount(out);
    check(`the ${name} sample gets one page more, with its own bytes kept at the start`, after === before + 1 && Buffer.from(out.subarray(0, bytes.length)).equals(Buffer.from(bytes)), `${before} -> ${after}`);
    check(`the ${name} sample's new page carries the title and the name`, latin(out).includes('(Signed health guarantee)') && latin(out).includes('(Zo\\353 O\\222Brien \\(Smith\\))'));
  }
  const kidsRef = makePdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids 3 0 R /Count 1 >>', '[4 0 R]', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>']);
  const kOut = await addSignaturePage(kidsRef, 'Signed health guarantee', blocks);
  check('a page tree whose Kids is its own object gets the page added there', (await pageCount(kOut)) === 2 && /3 0 obj\n\[4 0 R \d+ 0 R\]/.test(latin(kOut)));
  const enc = makePdf(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>', '<< /Filter /Standard /V 1 >>'], ' /Encrypt 4 0 R');
  let refused = false;
  try { await addSignaturePage(enc, 'Signed health guarantee', blocks); } catch (e) { refused = e instanceof PdfError; }
  check('an encrypted PDF is refused, so the printable page stands in', refused);
  check('text is escaped for a PDF string, and a character it cannot show becomes ?', pdfString('a(b)c\\ 中') === '(a\\(b\\)c\\\\ ?)');
}

// ---------------------------------------------------------------- part 2, the portal and the admin
const admin = new Client(ADMIN);
const anon = new Client(PORTAL);
const raw = (c, url, bytes, type) => c.req('POST', url, bytes, { headers: { 'content-type': type } });
const form = (o) => ({ headers: { 'content-type': 'application/x-www-form-urlencoded' } });

async function makeBreeder(tag) {
  const stamp = `${tag}-${Date.now().toString(36)}`;
  const email = `${stamp}@breeders.test`;
  const { c } = await signUp(email, `Kennel ${stamp}`);
  const me = (await c.get('/api/me')).data;
  await c.put('/api/profile', { version: me.profile.version, business_name: `Kennel ${stamp}`, public_phone: '555-0101', city: 'Elkhart', state: 'IN' });
  await c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  await admin.post(`/api/breeders/${me.id}/approve`, {});
  return { c, id: me.id, email, name: `Kennel ${stamp}` };
}

async function listPuppy(c, id) {
  const co = (await c.post('/api/checkouts', { puppy_ids: [id] })).data;
  const sp = new URL(co.url).pathname;
  const pay = await c.req('POST', `${sp}/pay`, new URLSearchParams({ webhook: '1' }), form());
  await c.get(new URL(pay.location).pathname + new URL(pay.location).search);
}

async function mail(to) {
  const r = await anon.get(`/dev/mail.json?to=${encodeURIComponent(to)}`);
  return Array.isArray(r.data) ? r.data : [];
}

async function fetchBytes(url) {
  const res = await fetch(url, { redirect: 'manual' });
  return { status: res.status, type: res.headers.get('content-type') || '', bytes: new Uint8Array(await res.arrayBuffer()) };
}

const sign = (token, fields) => anon.req('POST', `/guarantee/${token}`, new URLSearchParams(fields), form());

async function portalChecks() {
  const A = await makeBreeder('ga');
  const B = await makeBreeder('gb');
  const litter = (await A.c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-09-01' })).data.id;
  const pup = (await A.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: litter, name: 'Biscuit', price: '1800', description: 'Biscuit is gentle.' })).data.id;
  await raw(A.c, `/api/puppies/${pup}/photos`, JPG, 'image/jpeg');
  const family = `family-${Date.now().toString(36)}@families.test`;

  const early = await A.c.post(`/api/puppies/${pup}/guarantee-signings`, { family_name: 'The Rivera family', family_email: family });
  check('a link cannot be sent before the kennel has a guarantee', early.status === 400 && /profile/.test(early.data.error), JSON.stringify(early.data));
  const asDoc = await raw(A.c, `/api/puppies/${pup}/documents?kind=guarantee&visibility=private`, PDF_A, 'application/pdf');
  check('a puppy document can no longer be a health guarantee', asDoc.status === 400, JSON.stringify(asDoc.data));

  const up = await raw(A.c, '/api/profile/guarantee?visibility=private', PDF_A, 'application/pdf');
  const me = (await A.c.get('/api/me')).data;
  check('the breeder uploads one guarantee on the profile, private by default', up.status === 201 && me.extras.guarantee && me.extras.guarantee.visibility === 'private' && me.extras.guarantee.pdf, JSON.stringify(up.data));
  const own = await A.c.get('/api/profile/guarantee/file');
  check('the breeder opens their own guarantee', own.status === 200);
  const bad = await raw(A.c, '/api/profile/guarantee', new TextEncoder().encode('<html>no</html>'), 'application/pdf');
  check('a file that is not a PDF or an image is refused', bad.status === 400);

  const noEmail = await A.c.post(`/api/puppies/${pup}/guarantee-signings`, { family_name: 'The Rivera family', family_email: 'not-an-address' });
  check('a link needs the family\'s email address', noEmail.status === 400);
  const sent = await A.c.post(`/api/puppies/${pup}/guarantee-signings`, { family_name: 'The Rivera family', family_email: family });
  const token = sent.data && sent.data.link ? sent.data.link.split('/guarantee/')[1] : '';
  check('the breeder sends a link from the puppy, and it is emailed', sent.status === 201 && sent.data.emailed && /^[\w-]{30,}$/.test(token) && sent.data.signing.status === 'waiting', JSON.stringify(sent.data));
  const req = (await mail(family)).find((m) => /sent you their health guarantee for Biscuit to sign/.test(m.subject));
  check('the family\'s email carries the same link', req && req.link === sent.data.link, JSON.stringify(req));
  const sid = sent.data.signing.id;
  const row = sql(`SELECT token_hash, sha256, r2_key FROM guarantee_signings WHERE id = '${sid}'`)[0];
  check('only the token\'s hash is stored, never the token', row && row.token_hash !== token && row.token_hash.length === 64);
  const auditText = JSON.stringify(sql(`SELECT * FROM audit_log WHERE action LIKE 'guarantee.%' AND (entity_id = '${pup}' OR entity_id = '${A.id}')`));
  check('the audit log names the signing and never the family', auditText.includes(sid) && !auditText.includes(family) && !auditText.includes('Rivera'));

  check('another breeder cannot cancel it or open its copy',
    (await B.c.post(`/api/guarantee-signings/${sid}/cancel`, {})).status === 404 && (await B.c.get(`/api/guarantee-signings/${sid}/file`)).status === 404);
  check('another breeder cannot send a link for this puppy', (await B.c.post(`/api/puppies/${pup}/guarantee-signings`, { family_name: 'X', family_email: 'x@families.test' })).status === 404);

  const pageHtml = (await anon.get(`/guarantee/${token}`)).data;
  check('the family opens the link and sees the puppy, the kennel and the agreement', typeof pageHtml === 'string' && pageHtml.includes('Biscuit') && pageHtml.includes(A.name) &&
    pageHtml.includes('I have read this health guarantee and agree to it.') && pageHtml.includes('Puppy Connection does not sell puppies'));
  const doc1 = await fetchBytes(`${PORTAL}/guarantee/${token}/document`);
  check('the guarantee as sent is the breeder\'s file, byte for byte', doc1.status === 200 && doc1.type === 'application/pdf' && Buffer.from(doc1.bytes).equals(Buffer.from(PDF_A)));
  check('opening the link signs nothing', sql(`SELECT signed_at FROM guarantee_signings WHERE id = '${sid}'`)[0].signed_at === null);

  await raw(A.c, '/api/profile/guarantee', PDF_B, 'application/pdf');
  const doc2 = await fetchBytes(`${PORTAL}/guarantee/${token}/document`);
  check('replacing the guarantee leaves the link\'s copy as it was sent', Buffer.from(doc2.bytes).equals(Buffer.from(PDF_A)));

  const noTick = await sign(token, { name: 'Maria Rivera' });
  const noName = await sign(token, { agree: '1' });
  check('signing needs the tick and a typed name', noTick.status === 400 && /Tick the box/.test(noTick.data) && noName.status === 400 && /full name/.test(noName.data));
  const done = await sign(token, { name: 'Maria Rivera', agree: '1' });
  const signedRow = sql(`SELECT signed_name, signed_at, signed_copy_key FROM guarantee_signings WHERE id = '${sid}'`)[0];
  check('the family signs, and the page says so', done.status === 200 && /is signed/.test(done.data) && signedRow.signed_name === 'Maria Rivera' && !!signedRow.signed_at && !!signedRow.signed_copy_key, JSON.stringify(signedRow));
  const again = await sign(token, { name: 'Someone Else', agree: '1' });
  check('signing again changes nothing', again.status === 200 && sql(`SELECT signed_name FROM guarantee_signings WHERE id = '${sid}'`)[0].signed_name === 'Maria Rivera');

  const copy = await fetchBytes(`${PORTAL}/guarantee/${token}/copy`);
  const copyText = latin(copy.bytes);
  check('the signed copy is the file as sent with a signature page after it', copy.status === 200 && copy.type === 'application/pdf' &&
    Buffer.from(copy.bytes.subarray(0, PDF_A.length)).equals(Buffer.from(PDF_A)) && (await pageCount(copy.bytes)) === (await pageCount(PDF_A)) + 1);
  check('the signature page names the signer, the puppy, the email and the file\'s fingerprint', copyText.includes('(Maria Rivera)') && copyText.includes('(Biscuit)') && copyText.includes(family) && copyText.includes(row.sha256));
  const famCopy = (await mail(family)).find((m) => /Your signed health guarantee for Biscuit/.test(m.subject));
  const brCopy = (await mail(A.email)).find((m) => /Maria Rivera signed your health guarantee for Biscuit/.test(m.subject));
  check('the family and the breeder each get an emailed copy', famCopy && brCopy && famCopy.link === `${PORTAL}/guarantee/${token}/copy` && brCopy.link === famCopy.link, JSON.stringify([famCopy, brCopy]));

  const cancelSigned = await A.c.post(`/api/guarantee-signings/${sid}/cancel`, {});
  check('a signed guarantee cannot be canceled', cancelSigned.status === 400);
  const L = (await A.c.get('/api/listings')).data;
  const P = L.litters.flatMap((l) => l.puppies).find((p) => p.id === pup);
  check('the puppy in the portal shows it signed, with its copy', P.signings.length === 1 && P.signings[0].status === 'signed' && P.signings[0].copy === `/api/guarantee-signings/${sid}/copy` && !('token_hash' in P.signings[0]));
  check('the breeder opens the signed copy', (await A.c.get(`/api/guarantee-signings/${sid}/copy`)).status === 200);

  const detail = (await admin.get(`/api/breeders/${A.id}`)).data;
  check('the admin lists the signing with a copy to print', detail.signings.length === 1 && detail.signings[0].copy === `/guarantee-signings/${sid}/copy` && detail.guarantee && detail.guarantee.visibility === 'private');
  const adminCopy = await fetchBytes(`${ADMIN}/guarantee-signings/${sid}/copy`);
  check('an operator opens the signed copy to print', adminCopy.status === 200 && adminCopy.type === 'application/pdf' && Buffer.from(adminCopy.bytes).equals(Buffer.from(copy.bytes)));

  // An image guarantee gets a printable page in place of the PDF.
  await raw(B.c, '/api/profile/guarantee', JPG, 'image/jpeg');
  const bl = (await B.c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-09-01' })).data.id;
  const bp = (await B.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: bl, name: 'Pepper', price: '1500', description: 'Pepper is bold.' })).data.id;
  const bSent = (await B.c.post(`/api/puppies/${bp}/guarantee-signings`, { family_name: 'The Chen family', family_email: `chen-${Date.now().toString(36)}@families.test` })).data;
  const bToken = bSent.link.split('/guarantee/')[1];
  await sign(bToken, { name: 'Wei Chen', agree: '1' });
  const bCopy = await anon.get(`/guarantee/${bToken}/copy`);
  check('an image guarantee\'s signed copy is a printable page with the image and the details', bCopy.status === 200 && typeof bCopy.data === 'string' &&
    bCopy.data.includes(`/guarantee/${bToken}/document`) && bCopy.data.includes('Wei Chen') && bCopy.data.includes('Pepper') && bCopy.data.includes('guarantee-print.js'));
  const bDoc = await fetchBytes(`${PORTAL}/guarantee/${bToken}/document`);
  check('the image as sent has had its location metadata taken out', bDoc.status === 200 && bDoc.type === 'image/jpeg' && !latin(bDoc.bytes).includes('GPS'));

  // A link that ran out, and one canceled.
  const late = (await A.c.post(`/api/puppies/${pup}/guarantee-signings`, { family_name: 'Late family', family_email: `late-${Date.now().toString(36)}@families.test` })).data;
  const lateToken = late.link.split('/guarantee/')[1];
  sql(`UPDATE guarantee_signings SET expires_at = '2020-01-01T00:00:00Z' WHERE id = '${late.signing.id}'`);
  check('a link past its 30 days opens nothing and signs nothing', (await anon.get(`/guarantee/${lateToken}`)).status === 404 && (await sign(lateToken, { name: 'Late Person', agree: '1' })).status === 404 &&
    (await anon.get(`/guarantee/${lateToken}/document`)).status === 404);
  const gone = (await A.c.post(`/api/puppies/${pup}/guarantee-signings`, { family_name: 'Changed mind', family_email: `cm-${Date.now().toString(36)}@families.test` })).data;
  const goneKey = sql(`SELECT r2_key FROM guarantee_signings WHERE id = '${gone.signing.id}'`)[0].r2_key;
  const cancel = await A.c.post(`/api/guarantee-signings/${gone.signing.id}/cancel`, {});
  check('a canceled link is deleted at once and stops working', cancel.status === 200 && !sql(`SELECT id FROM guarantee_signings WHERE id = '${gone.signing.id}'`).length &&
    (await anon.get(`/guarantee/${gone.link.split('/guarantee/')[1]}`)).status === 404 && /^signed\//.test(goneKey));
  check('a made-up or cut-short link answers not found', (await anon.get('/guarantee/abc')).status === 404 && (await anon.get(`/guarantee/${token.slice(0, -4)}`)).status === 404);

  // The site: only a guarantee marked for families.
  await listPuppy(A.c, pup);
  let exp = (await anon.get('/data/export.json')).data;
  let br = JSON.parse(exp.files['data/breeders.json']).find((x) => x.name === A.name);
  check('a private guarantee is not in the export and not served', br && !('guarantee' in br) && (await anon.get(`/media/guarantee/${A.id}`)).status === 404);
  await A.c.put('/api/profile/guarantee', { visibility: 'public' });
  exp = (await anon.get('/data/export.json')).data;
  br = JSON.parse(exp.files['data/breeders.json']).find((x) => x.name === A.name);
  const pubFile = await fetchBytes(`${PORTAL}/media/guarantee/${A.id}`);
  check('a guarantee marked for families is in the export and served to anyone', br && br.guarantee && br.guarantee.src.startsWith(`media/guarantee/${A.id}?v=`) && br.guarantee.pdf &&
    pubFile.status === 200 && Buffer.from(pubFile.bytes).equals(Buffer.from(PDF_B)));
  check('the export never names a signing, a family or a file key', !/guarantee_signings|families\.test|signed\/|"r2_key"/.test(JSON.stringify(exp.files)));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-guarantee-'));
  fs.mkdirSync(path.join(tmp, 'data'));
  for (const [f, body] of Object.entries(exp.files)) fs.writeFileSync(path.join(tmp, f), body);
  // No cross-breed topics, which name breeds the local seed does not have.
  fs.mkdirSync(path.join(tmp, 'topics'));
  build({ dataDir: tmp, out: path.join(tmp, 'out'), guides: path.join(APP, 'dev/fixtures/guides'), topics: path.join(tmp, 'topics') });
  const pp = JSON.parse(exp.files['data/puppies.json']).find((x) => x.name === 'Biscuit' && x.litter === litter);
  const puppyPage = fs.readFileSync(path.join(tmp, 'out', `puppy-${pp.slug}.html`), 'utf8');
  const breederPage = fs.readFileSync(path.join(tmp, 'out', `breeder-${br.slug}.html`), 'utf8');
  check('the puppy page and the breeder page link the guarantee', puppyPage.includes(br.guarantee.src) && puppyPage.includes(`${A.name} health guarantee`) &&
    breederPage.includes(br.guarantee.src) && breederPage.includes('Read their health guarantee'));
  const other = JSON.parse(exp.files['data/breeders.json']).find((x) => x.name === B.name);
  check('a kennel whose guarantee is private carries no key', other && !('guarantee' in other));

  const rm = await A.c.req('DELETE', '/api/profile/guarantee');
  check('removing the guarantee leaves the signed copy in place', rm.status === 200 && (await fetchBytes(`${PORTAL}/guarantee/${token}/copy`)).status === 200 &&
    (await anon.get(`/media/guarantee/${A.id}`)).status === 404);
  const priv = await anon.get('/privacy');
  check('the privacy page covers families who sign', typeof priv.data === 'string' && priv.data.includes("Signing a breeder's health guarantee") && priv.data.includes('signed health guarantees'));
}

// ---------------------------------------------------------------- part 3, retention
async function retentionChecks() {
  const db = d1();
  await freshSchema(db);
  const env = { DB: db, FILES: r2(fs.mkdtempSync(path.join(os.tmpdir(), 'pc-guarantee-r2-'))), DEV_MODE: 'local', EMAIL_MODE: 'log' };
  const t = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 19) + 'Z';
  const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 19) + 'Z';
  const past = new Date(Date.now() - 86400000).toISOString().slice(0, 19) + 'Z';
  const put = (k) => env.FILES.put(k, new Uint8Array([1]), { httpMetadata: { contentType: 'application/pdf' } });
  await db.batch([
    db.prepare("INSERT INTO breeds (id, slug, name) VALUES ('breed-x', 'x', 'X')"),
    db.prepare("INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES ('rb', 'rb@breeders.test', 'approved', ?, ?)").bind(t, t),
    db.prepare("INSERT INTO litters (id, breeder_id, breed_id, created_at, updated_at) VALUES ('rl', 'rb', 'breed-x', ?, ?)").bind(t, t),
    db.prepare("INSERT INTO puppies (id, breeder_id, litter_id, slug, name, created_at, updated_at) VALUES ('rp', 'rb', 'rl', 'rp', 'Rex', ?, ?)").bind(t, t),
  ]);
  const ins = (id, signedAt, expires) => db.prepare(`INSERT INTO guarantee_signings (id, breeder_id, puppy_id, puppy_name, business_name, family_name, family_email, token_hash, r2_key, content_type, bytes, sha256, sent_at, sent_by, expires_at, signed_name, signed_at)
    VALUES (?, 'rb', 'rp', 'Rex', 'K', 'F', ?, ?, ?, 'application/pdf', 1, 'x', ?, 'rb@breeders.test', ?, ?, ?)`).bind(id, `${id}@families.test`, `h-${id}`, `signed/rb/${id}.pdf`, t, expires, signedAt ? 'F' : null, signedAt);
  await db.batch([ins('ran-out', null, past), ins('waiting', null, future), ins('signed', past, past),
    db.prepare("INSERT INTO email_log (to_addr, template, sent_at, status) VALUES ('ran-out@families.test', 'guarantee_request', ?, 'logged')").bind(t)]);
  for (const id of ['ran-out', 'waiting', 'signed']) await put(`signed/rb/${id}.pdf`);
  const r = await retentionJob(env);
  const left = (await db.prepare('SELECT id FROM guarantee_signings ORDER BY id').all()).results.map((x) => x.id).join();
  check('the daily job deletes an unsigned link that ran out, and keeps a waiting one and a signed one', r.unsigned_links_deleted === 1 && left === 'signed,waiting', `${r.unsigned_links_deleted} ${left}`);
  check('it deletes the ran-out link\'s file and the send record of its email', !(await env.FILES.get('signed/rb/ran-out.pdf')) && !!(await env.FILES.get('signed/rb/signed.pdf')) &&
    !(await db.prepare("SELECT 1 AS x FROM email_log WHERE to_addr = 'ran-out@families.test'").first()));
}

await pdfChecks();
await portalChecks();
await retentionChecks();
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
