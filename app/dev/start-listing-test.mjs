// Start listing opens account creation (Alex, 2026-12-24: a new breeder who pressed Start listing
// landed on Sign in, and 15 accounts came from 38 presses).
//
//   1. On List with us, Start listing and Create my breeder account open the portal with ?signup=1,
//      and Sign in to your account opens it without, in the template and in the generated page.
//   2. The site script still sends list_with_us_click for all three, under the same name, and says
//      which kind was pressed.
//   3. The portal reads ?signup=1 once, only for a signed-out visitor.
//
//   node app/dev/start-listing-test.mjs
//
// No server is needed. The screens themselves are checked in a browser against the local portal.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { d1, r2, freshSchema, APP } from './node-env.mjs';
import { exportSite } from '../lib/shape.js';
import { build } from '../build/generate.mjs';

let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`); if (!ok) fails += 1; };
const ROOT = path.resolve(APP, '..');
const links = (html) => Object.fromEntries([...html.matchAll(/<a [^>]*href="(https:\/\/portal\.[^"]*)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2].trim(), m[1]]));

// ---- 1. The template and the generated page
const tpl = links(fs.readFileSync(path.join(ROOT, 'list-with-us.html'), 'utf8'));
const STAGING = 'https://portal.puppyconnection.workers.dev';
check('template: Start listing and Create my breeder account open account creation', tpl['Start listing'] === `${STAGING}/?signup=1` && tpl['Create my breeder account'] === `${STAGING}/?signup=1`, JSON.stringify(tpl));
check('template: Sign in to your account opens sign-in', tpl['Sign in to your account'] === `${STAGING}/`, JSON.stringify(tpl));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-start-'));
const db = d1();
await freshSchema(db);
const { files } = await exportSite({ DB: db, FILES: r2(), DEV_MODE: 'local', EMAIL_MODE: 'log' });
const dataDir = path.join(TMP, 'data'), out = path.join(TMP, 'out');
for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dataDir, f)), { recursive: true }); fs.writeFileSync(path.join(dataDir, f), text); }
const none = path.join(TMP, 'none'); fs.mkdirSync(none, { recursive: true });
const PORTAL = 'https://portal.puppy-connection.com';
build({ dataDir, out, guides: path.join(APP, 'dev/fixtures/guides'), topics: none, highlights: none, portal: PORTAL, base: 'https://www.puppy-connection.com/' });
const built = links(fs.readFileSync(path.join(out, 'list-with-us.html'), 'utf8'));
check('generated page: the two buttons open account creation on the real portal', built['Start listing'] === `${PORTAL}/?signup=1` && built['Create my breeder account'] === `${PORTAL}/?signup=1`, JSON.stringify(built));
check('generated page: Sign in to your account opens sign-in', built['Sign in to your account'] === `${PORTAL}/`, JSON.stringify(built));

// ---- 2. The counter
const main = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
const line = main.split(/\r?\n/).find((l) => l.includes("send('list_with_us_click'")) || '';
const hostRe = (line.match(/if \((\/.*?\/)\.test\(href\)\)/) || [])[1];
const kindRe = (line.match(/link_type: (\/.*?\/)\.test\(href\)/) || [])[1];
const re = (src) => new RegExp(src.slice(1, -1));
check('the site script still sends list_with_us_click', !!hostRe && !!kindRe, line);
if (hostRe && kindRe) {
  const counted = (h) => re(hostRe).test(h), kind = (h) => (re(kindRe).test(h) ? 'create_account' : 'sign_in');
  check('all three links are counted', [built['Start listing'], built['Create my breeder account'], built['Sign in to your account']].every(counted));
  check('a press says which kind it was', kind(built['Start listing']) === 'create_account' && kind(built['Sign in to your account']) === 'sign_in' && kind(`${PORTAL}/?plan=litter&signup=1`) === 'create_account' && kind(`${PORTAL}/?signupx=1`) === 'sign_in');
  check('a privacy, terms, report or reserve link is not counted as a press', ![`${PORTAL}/privacy`, `${PORTAL}/terms`, `${PORTAL}/report?puppy=x`, `${PORTAL}/reserve/x`].some(counted));
}

// ---- 3. The portal
const portal = fs.readFileSync(path.join(APP, 'portal/public/portal.js'), 'utf8');
check('the portal opens account creation for ?signup=1, once, for a signed-out visitor', /var startSignup = \/\[\?&\]signup/.test(portal) && portal.includes('var asSignup = startSignup && !state.me;') && portal.includes('startSignup = false;') && portal.includes("renderSignIn(asSignup ? 'signup' : undefined)"));
check('account creation offers Sign in to someone who has an account', portal.includes('Already have an account? <a href="/" data-mode="signin">Sign in</a>'));

fs.rmSync(TMP, { recursive: true, force: true });
console.log(fails ? `\n${fails} failed` : '\nAll passed');
process.exit(fails ? 1 : 0);
