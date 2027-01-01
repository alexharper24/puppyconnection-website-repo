// The public site generator (spec section 9, plan P4.3). It builds every public page from the
// data files the publish commits (lib/shape.js), in the concept site's look: the concept's head,
// header, footer, css/style.css and js/main.js, with one static page per puppy, breed and breeder.
// Node only, no npm.
//
// It runs in two places. The site repository (alexharper24/puppyconnection-site, decision D10)
// carries a copy at build/generate.mjs, beside the concept's files in templates/, and Cloudflare
// Workers Builds runs it there through build/ci-build.sh after each publish, over the data that
// build/fetch-data.mjs fetches from the portal, then check_site.py as a gate, then deploys the
// pages with the site Worker. This file is the source of that copy:
// change it here, test it here, and send it across with app/build/sync-site-repo.mjs.
//
//   node build/generate.mjs --data <folder holding data/*.json> --out <folder>
//        [--templates <folder>] [--base https://site.puppyconnection.workers.dev/]
//        [--portal https://portal...] [--indexable]
//
// --templates is the folder holding the concept's index.html, puppies.html, list-with-us.html,
// css/, img/ and js/main.js. It defaults to ../templates beside this file when that exists (the
// site repository) and to the repository root otherwise (this repository, where the concept is).
//
// No photo is copied or committed (decision D11). The data names each photo as media/<id> or
// brand/<breeder id>/<kind>, which the site Worker serves from R2, or as a Wix address for a
// photo not imported yet.
//
// Without --indexable (or SITE_INDEXABLE=1) every page carries noindex and robots.txt turns
// crawlers away, which is right for staging and for review. Launch turns it on (launch L-list).
//
// Addresses never change once published, so links and search results keep working:
//   puppy-<puppy slug>.html, breed-<breed slug>.html, breeder-<breeder slug>.html
// beside the concept's index.html, puppies.html, breeds.html, breeders.html and
// list-with-us.html. They are flat at the root so check_site.py, which reads the root, checks
// every page. The concept's old puppy.html?slug= style addresses become small pages that send
// the visitor on, and each imported Wix /product-page/<slug> gets a 301 in _redirects.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { INFO_PAGES, PHOTO_SLOTS, photoImg } from './info-pages.mjs';
import { stateMap } from './state-map.mjs';
import { loadGuides, loadHighlights, loadTopics } from './guides.mjs';
import { MERGED_BREEDS } from '../lib/merged-breeds.js';
import { ALERT_PLACES, alertForm } from './alert-form.mjs';
import { fingerprint, indianaDate, nextRecord } from './page-dates.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '../..');
/** The concept's files: ../templates in the site repository, the repository root here. */
export function templatesDir(given) {
  if (given) return path.resolve(given);
  const beside = path.resolve(HERE, '../templates');
  return fs.existsSync(path.join(beside, 'index.html')) ? beside : REPO;
}
// The outline beside each state breeder page's opening (Alex, 2026-12-26), every state by name. Drawn from the
// US Census Bureau's cartographic boundary files, 2017, which are in the public domain, through us-atlas 3.
const STATE_SHAPES = JSON.parse(fs.readFileSync(path.join(HERE, 'state-shapes.json'), 'utf8'));
const stateShape = (S) => {
  const v = STATE_SHAPES[S];
  return v ? `<svg class="state-shape" viewBox="-3 -3 ${v.w + 6} ${v.h + 6}" aria-hidden="true" focusable="false"><path d="${v.d}"/></svg>` : '';
};
// The photo beside the opening of a state's two pages, chosen by Alex 2026-12-28 and cut by ops/state_photos.py. A state
// with no photo keeps its outline. Wide screens only, so a phone reaches the puppies sooner and never downloads it.
// Each caption names the real place, so nobody takes it for a breeder's farm. Sources, checked 2026-12-28:
//   indiana       loc.gov/item/2016632025, Highsmith collection, no known restrictions (colors matched to the brighter copy Alex saw)
//   illinois      Commons "Fall Colors 2019 (20190920-FS-Midewin-WS-09).jpg", U.S. Forest Service, public domain
//   michigan      Commons "Lake Michigan Sleeping Bear Dunes.jpg", CC BY 2.0
//   missouri      Commons "Alley Spring mill cfriese1.jpg", CC BY 2.0
//   pennsylvania  Commons "US Route 222 (4) (20192946586).jpg", CC BY 2.0
// The caption names the place only, with no link to anyone's site (Alex, 2026-12-29). CC BY still asks for the author, the
// license and a note that the photo was changed, so those three states carry a closed "Photo credit" line in plain text.
const CC_BY = 'CC BY 2.0 (creativecommons.org/licenses/by/2.0), cropped';
const STATE_PHOTOS = {
  Indiana: { place: "The Red Barn at St. Patrick's Farm in South Bend, Indiana" },
  Illinois: { place: 'Wildflowers at Midewin National Tallgrass Prairie, Illinois' },
  Michigan: { place: 'Lake Michigan from Empire Bluffs, Sleeping Bear Dunes, Michigan', by: 'Rachel Kramer', license: CC_BY },
  Missouri: { place: 'Alley Mill in the Ozarks, Missouri', by: 'Christopher Friese', license: CC_BY },
  Pennsylvania: { place: 'Farm in West Earl Township, Lancaster County, Pennsylvania', by: 'Nicholas A. Tonelli', license: CC_BY },
  // Carol M. Highsmith Archive, Library of Congress, no known restrictions (items 2016632520, 2011635771 and 2016631246).
  Ohio: { place: "Covered bridge at Lanterman's Mill, Youngstown, Ohio" },
  Kentucky: { place: 'Horse farm in Lexington, Kentucky' },
  Wisconsin: { place: 'Dairy farm near Westby, Wisconsin' },
};
const statePicture = (S) => {
  const v = STATE_PHOTOS[S];
  if (!v) return stateShape(S);
  const src = (w) => {
    const f = `img/states/${S.toLowerCase()}-${w}.webp`;
    return `${f}?v=${createHash('sha1').update(fs.readFileSync(path.join(templatesDir(), f))).digest('hex').slice(0, 8)}`;
  };
  const place = v.place.replace(/'/g, '&#39;');
  return `<figure class="state-photo"><picture><source media="(max-width:940px)" srcset="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="><img src="${src(720)}" srcset="${src(720)} 720w, ${src(1360)} 1360w" sizes="(max-width:1650px) 43vw, 690px" width="1360" height="906" alt="${place}" decoding="async"></picture><figcaption>${place}${v.license ? `<details><summary>Photo credit</summary>${v.by}, ${v.license}</details>` : ''}</figcaption></figure>`;
};
const stateTop = (S) => (STATE_PHOTOS[S] ? 'state-top has-photo' : 'state-top');
const CONCEPT_BASE = 'https://alexharper24.github.io/puppyconnection-website-repo/';
const FOOTER_ANCHOR = '<li><a href="list-with-us.html#pricing">Pricing</a></li>';

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Whole dollars as $1,500, and cents only when there are some, always two digits, so 258750 cents reads $2,587.50 (Alex, 2026-12-12).
const money = (n) => (n == null ? '' : `$${Number(n).toLocaleString('en-US', Number(n) % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})}`);
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 8);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : null; };
const shortDate = (iso) => (longDate(iso) || '').replace(/,? \d{4}$/, '');
// Amber, 2026-10-31. A card says Ready now once the ready date is today or past, and the date while
// it is still ahead. The site script redoes this on each visit, so a card never goes stale between builds.
// 2026-12-24. A puppy under 49 days old is never Ready now, whatever its ready date says. Twelve listed
// puppies under seven weeks had a ready date already past, most from a wrong year. A ready date still
// ahead keeps its wording, and one that is today or past says nothing until the puppy is 49 days old.
const TOO_YOUNG_DAYS = 49;
const localDay = (nowMs) => { const t = new Date(nowMs); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const dayNumber = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d\d)-(\d\d)/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 : null; };
const tooYoung = (born, nowMs) => { const b = dayNumber(born); return b != null && dayNumber(localDay(nowMs)) - b < TOO_YOUNG_DAYS; };
/** True when the litter's ready date may be shown as it stands: ahead of today, or the puppy is 49 days old or more. */
const readyHolds = (l, nowMs) => !!l.ready_on && (String(l.ready_on).slice(0, 10) > localDay(nowMs) || !tooYoung(l.born_on, nowMs));
const readyLabel = (iso, nowMs, born) => {
  if (String(iso).slice(0, 10) > localDay(nowMs)) return `Ready ${shortDate(iso)}`;
  return tooYoung(born, nowMs) ? '' : 'Ready now';
};
// The three dots count toward n, so a clipped meta description stays within its limit (audit 2026-10-31).
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length <= n ? t : `${t.slice(0, t.lastIndexOf(' ', n - 4) > 40 ? t.lastIndexOf(' ', n - 4) : n - 3)}...`; };
// Amber, 2026-11-01: descriptions close on the designated representative sentence, which is long, so it is
// added only when the whole description still fits in n characters, rather than cutting it off with an ellipsis.
const SHORT_TAILS = ['Connect with the breeder or their designated representative.', 'Connect with the breeder or their representative.', 'Connect with the breeder.'];
// A closing line on a meta description, the longest of the given lines that fits n, so a description is not cut short of
// the 110 characters search results want (Ahrefs found 94 under 110 on 2026-11-07, all where the one line did not fit).
// A title past 60 characters is cut short in results, so the brand suffix goes first and the search words stay
// (site audit 2026-12-16: 63 titles over 60). A puppy whose name and breed alone pass 60 drops "for Sale" too.
const SUFFIX = ' | Puppy Connection';
const fitTitle = (t) => (t.length > 60 && t.endsWith(SUFFIX) ? t.slice(0, -SUFFIX.length) : t);
// Two puppies with the same name and breed from different breeders shared one title ("Denver, Miniature
// Schnauzer Puppy for Sale", 2026-12-20 review). clashTag() in the puppy loop gives each such puppy its
// color, or its breeder's name when the colors do not tell them apart, and the title keeps it.
const puppyTitle = (p) => {
  const head = `${p.name}, ${p.clashColor ? `${p.clashColor} ` : ''}${p.b.name} Puppy`;
  const from = p.clashFrom ? ` from ${p.clashFrom}` : '';
  const t = fitTitle(`${head}${p.placed ? '' : ' for Sale'}${from}${SUFFIX}`);
  return t.length <= 60 ? t : `${head}${from}`;
};
const withTail = (s, tail, n) => {
  for (const t of [].concat(tail, SHORT_TAILS)) { const out = `${String(s || '').trim()} ${t}`; if (out.length <= n) return out; }
  return clip(s, n);
};

// The concept's image helpers, for photos still on Wix. A photo in R2 is served by the site Worker
// at media/<id>, and a slot 640 px wide or less takes its card copy at media/<id>/card.
const isWix = (u) => /wixstatic\.com/.test(u || '');
function wix(base, w, h) { return `${base}/v1/fill/w_${w},h_${h},al_t,q_82,usm_0.66_1.00_0.01,enc_auto/i.jpg`; }
function wixFit(base, w, h) { return `${base}/v1/fit/w_${w},h_${h},q_85,enc_auto/i.jpg`; }
// A measured photo (ops/measure_photos.py) is cropped to the slot's shape around its focus point,
// the part of the frame that holds the puppy, and then scaled. Anchoring to the top edge instead
// kept empty wall above a puppy sitting low in a tall photo.
function wixCrop(photo, w, h) {
  const t = w / h;
  const [cw, ch] = photo.w / photo.h < t ? [photo.w, Math.round(photo.w / t)] : [Math.round(photo.h * t), photo.h];
  const x = Math.min(Math.max(Math.round(photo.fx * photo.w - cw / 2), 0), photo.w - cw);
  const y = Math.min(Math.max(Math.round(photo.fy * photo.h - ch / 2), 0), photo.h - ch);
  return `${photo.src}/v1/crop/x_${x},y_${y},w_${cw},h_${ch}/fill/w_${w},h_${h},al_c,q_82,usm_0.66_1.00_0.01,enc_auto/i.jpg`;
}
function fill(photo, w, h) {
  if (!photo) return '';
  if (isWix(photo.src)) return photo.w && photo.h ? wixCrop(photo, w, h) : wix(photo.src, w, h);
  return w <= 640 && photo.card ? photo.card : photo.src;
}

// The photo that stands for a breed or a breeder on a card. It is chosen from every photo of the
// puppies still available, preferring a landscape photo, which fills a 3:2 card with little crop,
// and one wide enough not to be enlarged. Unmeasured photos rank below measured good ones.
function photoScore(ph, i) {
  const a = ph.aspect || (ph.w && ph.h ? ph.w / ph.h : null);
  const shape = a == null ? 0.4 : a >= 1.25 && a <= 1.8 ? 1 : a >= 1 ? 0.65 : 0.3;
  const width = ph.w ? Math.min(ph.w, a && a < 1.5 ? ph.w : ph.h * 1.5, 900) / 900 : 0.5;
  return shape * 0.6 + width * 0.4 + (i === 0 ? 0.05 : 0);
}
// A photo in R2 is served whole at its card size, so the browser crops it with object-fit. The
// position puts the focus point where wixCrop() would, rather than the stylesheet's top edge.
function objectPosition(photo, w, h) {
  if (!photo || isWix(photo.src) || photo.fx == null || !photo.w || !photo.h) return null;
  const t = w / h, a = photo.w / photo.h;
  const at = (f, v) => (v >= 1 ? 50 : Math.round(Math.min(Math.max((f - v / 2) / (1 - v), 0), 1) * 1000) / 10);
  return a > t ? `${at(photo.fx, t / a)}% 50%` : `50% ${at(photo.fy, a / t)}%`;
}
// The src attribute of a cropped photo, with the R2 photo's position beside it.
// The blurred fill behind a whole photo, as a CSS url() for the --fill property. A url() in a custom
// property resolves against the stylesheet that uses it, css/style.css, so a photo the site serves
// (media/<id>) is named from the site root, or it would be looked for under css/ (found 2026-11-01:
// every card fill of a photo in R2 answered 404).
function fillUrl(photo, small = false) {
  const u = small ? thumbSrc(photo) : fill(photo, 60, 40);
  return `url(${/^[a-z]+:|^\//i.test(u) ? u : `/${u}`})`;
}
// A puppy page's thumbnail takes the 320 px copy at media/<id>/thumb (lib/media.js), and so does the blurred fill behind
// a whole photo there, where the 640 px card came down for a blur (Alex, 2026-12-27).
const thumbSrc = (photo) => (photo && /^media\/[\w-]+$/.test(photo.src || '') ? `${photo.src}/thumb` : fill(photo, 160, 160));
function fillAttrs(photo, w, h) {
  const pos = objectPosition(photo, w, h);
  return `src="${esc(fill(photo, w, h))}"${pos ? ` style="object-position:${pos}"` : ''}`;
}
// og:image for a photo in R2 is its JPEG share copy, which the site Worker serves at
// media/<id>/share, or the photo itself where it has none (lib/media.js).
const shareSrc = (src) => (/^media\/[\w-]+$/.test(src || '') ? `${src}/share` : src);
function fit(photo, w, h) { if (!photo) return ''; return isWix(photo.src) ? wixFit(photo.src, w, h) : (w <= 640 && photo.card ? photo.card : photo.src); }
// The src, srcset and sizes of a photo in the puppy page's 3:2 frame (slide below). A photo in R2 has its card copy,
// at most 640 px on its longest edge, and the copy at media/<id>, at most 1,600 px (lib/media.js, ops/photo_copies.py,
// portal.js CARD_EDGE and FULL_EDGE). A photo with no card copy is answered whole at /card, so naming it is never worse
// than before. The widths are the real ones, from the photo's shape and never above its own width. The frame shows a
// portrait or square photo whole, narrower than the frame, so sizes shrinks with the shape. On a wide screen sizes
// says 1,200 px, wider than the column, so a desktop takes the 1,600 px copy rather than enlarging the card a little.
const PHONE_EDGE = 1200;
function slideSources(photo) {
  const src = fit(photo, 1200, 800);
  if (!photo) return { src };
  const a = photo.aspect || (photo.w && photo.h ? photo.w / photo.h : 1.5);
  const across = (edge) => Math.min(photo.w || Infinity, Math.round(a >= 1 ? edge : edge * a));
  const small = fit(photo, 640, 427);
  const [sw, lw] = isWix(photo.src) ? [across(640), across(1200)] : [across(640), across(1600)];
  if (!small || small === src || !(sw < lw)) return { src };
  const k = Math.min(1, a / 1.5);
  // A sharp phone wants about 1,200 px (a 390 px phone at 3x across the full width is 1,170), between the card and the
  // 1,600 px copy, so a photo in R2 also names a 1,200 px copy that Cloudflare Image Transformations makes from media/<id> on first request (Alex, 2026-11-22, Free plan).
  // onerror=redirect sends the browser to media/<id> itself if a resize is refused, such as past the Free plan's 5,000
  // a month, so the worst case is the photo a phone downloaded before.
  const mw = across(PHONE_EDGE);
  if (/^media\/[\w-]+$/.test(src) && sw < mw && mw < lw) {
    const mid = `/cdn-cgi/image/width=${mw},format=auto,onerror=redirect/${src}`;
    return { src, srcset: `${small} ${sw}w, ${mid} ${mw}w, ${src} ${lw}w`, sizes: `(max-width: 940px) ${Math.round(100 * k)}vw, ${Math.round(1200 * k)}px` };
  }
  return { src, srcset: `${small} ${sw}w, ${src} ${lw}w`, sizes: `(max-width: 940px) ${Math.round(100 * k)}vw, ${Math.round(1200 * k)}px` };
}

// A side photo that the stylesheet hides on a phone (.breed-photo at 940 px and below). An img under display:none still
// downloads, so a phone-width <source> names a one-pixel GIF and the photo itself loads only where it shows, and the
// photo names its smaller copies so a computer takes the one its column needs (site audit 2026-12-16: 123 KB loaded
// unseen on every phone visit to a breed or guide page). Widths are the files' real ones, never above the photo's own.
const BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
function sidePhoto(photo, w, h, alt, { sizes = '40vw', style = null, lcp = false, wh = false } = {}) {
  // A breeder's own kennel photo is stored as uploaded, up to 820 KB, so Cloudflare makes a 1,200 px copy of it the
  // first time it is asked for, as slideSources does (performance audit 2026-12-29).
  const kennel = /^brand\/[\w-]+\/kennel/.test(photo.src || '') ? `/cdn-cgi/image/width=1200,format=auto,onerror=redirect/${photo.src}` : '';
  const W = photo.w || 1600;
  let cands = [];
  if (photo.local) cands = [[photo.small, Math.min(400, W)], [photo.card, Math.min(800, W)], [photo.src, Math.min(1600, W)]];
  else if (/^media\/[\w-]+$/.test(photo.src || '') && photo.w) {
    const a = photo.aspect || photo.w / photo.h;
    const across = (edge) => Math.min(photo.w, Math.round(a >= 1 ? edge : edge * a));
    cands = [[photo.card, across(640)], [photo.src, across(1600)]];
  }
  cands = cands.filter(([u], i) => u && cands.findIndex(([, x]) => x === cands[i][1]) === i);
  const set = cands.length > 1 ? ` srcset="${esc(cands.map(([u, x]) => `${u} ${x}w`).join(', '))}" sizes="${sizes}"` : '';
  const pos = style == null ? (objectPosition(photo, w, h) ? `object-position:${objectPosition(photo, w, h)}` : '') : style;
  return `<picture><source media="(max-width:940px)" srcset="${BLANK_GIF}"><img src="${esc(kennel || fill(photo, w, h))}"${set}${pos ? ` style="${pos}"` : ''} alt="${esc(alt)}"${wh ? ` width="${w}" height="${h}"` : ''}${lcp ? ' fetchpriority="high"' : ''} decoding="async"></picture>`;
}

export const pageFor = { puppy: (s) => `puppy-${s}.html`, breed: (s) => `breed-${s}.html`, breeder: (s) => `breeder-${s}.html`, guide: (s) => `guide-${s}.html` };

// Whether a breed page names the breeders behind its puppies in its body copy (SEO plan P13).
// On since 2026-10-18 (Alex), once migrations 0023 and 0024 paired the Wix listings with the
// kennels they name. Puppies under the unassigned breeder are never named.
export const SHOW_BREED_BREEDERS = true;

// js/main.js is copied with these changes, each of which must still match the concept's file.
const MAIN_PATCHES = [
  // Photos in R2 are served by the site Worker at media/<id>, and narrow slots take the card copy.
  ["  function wix(base, w, h) {\n    if (!base) return '';", "  function wix(base, w, h) {\n    if (!base) return '';\n    if (base.indexOf('wixstatic.com') < 0) return pcLocal(base, w);\n    if (base.indexOf('/v1/') > 0) return base;"],
  ["  function wixFit(base, w, h) {\n    if (!base) return '';", "  function wixFit(base, w, h) {\n    if (!base) return '';\n    if (base.indexOf('wixstatic.com') < 0) return pcLocal(base, w);"],
  ["  /* \"fit\" letterboxes", "  function pcLocal(base, w) {\n    return w <= 640 && /^media\\/[\\w-]+$/.test(base) ? base + '/card' : base;\n  }\n  /* \"fit\" letterboxes"],
  // Breeder pages are named by the breeder's own slug, not their website.
  ['function breederSlug(l) { return l.breeder_domain ?', 'function breederSlug(l) { return l.breeder_slug || null; } function pcOldSlug(l) { return l.breeder_domain ?'],
  // A breeder with no website gets a stand-in domain for grouping, never shown as a website.
  ["if (!seen[s]) seen[s] = { slug: s, name: breederLabel(l), domain: l.breeder_domain, listings: [] };",
    "if (!seen[s]) seen[s] = { slug: s, name: breederLabel(l), domain: /\\.puppyconnection$/.test(l.breeder_domain) ? (l.breeder_place || '') : l.breeder_domain, listings: [] };"],
  // The static pages carry the concept's ids for its styles, so these renderers only run where
  // the page loads the listing data (the home page and the puppy browser).
  // A breed card on the home page crops around the breed photo's focus point (photo_pos), not the middle.
  ["esc(PHONE.matches ? wix(b.photo_tall || b.photo, 480, 600) : wix(b.photo, 600, 400)) +\n            '\" alt=\"' + esc(b.name)",
    "esc(PHONE.matches ? wix(b.photo_tall || b.photo, 480, 600) : wix(b.photo, 600, 400)) +\n            '\"' + (b.photo_pos ? ' style=\"object-position:' + esc(PHONE.matches ? b.photo_pos_tall : b.photo_pos) + '\"' : '') + ' alt=\"' + esc(b.name)"],
  // The puppy cards crop around the focus point (lead_card, lead_pos), not from the top edge.
  [" : wix(img(l), 600, 400)) + '\" alt=\"' + esc(l.puppy_name)",
    " : (l.lead_card || wix(img(l), 600, 400))) + '\"' + (l.lead_pos && (phone || !tall) ? ' style=\"object-position:' + esc(phone ? l.lead_pos_tall : l.lead_pos) + '\"' : '') + ' alt=\"' + esc(l.puppy_name)"],
  ["if (document.querySelector('#detail')) {", "if (document.querySelector('#detail') && L.length) {"],
  ["if (document.querySelector('#breederIndex')) {", "if (document.querySelector('#breederIndex') && L.length) {"],
  ["if (document.querySelector('#profile')) {", "if (document.querySelector('#profile') && L.length) {"],
  ["if (document.querySelector('#breedPage')) {", "if (document.querySelector('#breedPage') && L.length) {"],
  ["if (document.querySelector('#breedIndex')) {", "if (document.querySelector('#breedIndex') && L.length) {"],
];

function patchMain(js) {
  js = js.replace(/\r\n/g, '\n');
  for (const [a, b] of MAIN_PATCHES) {
    if (!js.includes(a)) throw new Error(`generate.mjs: a js/main.js patch no longer matches:\n${a}`);
    js = js.replace(a, b);
  }
  // The search links through pageHref(), which the flag switches to the static pages.
  if (!js.includes('var STATIC_PAGES = false;')) throw new Error('generate.mjs: js/main.js no longer has the STATIC_PAGES flag');
  js = js.replace('var STATIC_PAGES = false;', 'var STATIC_PAGES = true;');
  // Every query-string address becomes the static page's address.
  js = js.replace(/(puppy|breed|breeder)\.html\?slug=' \+ esc\((.+?)\) \+(\s*)'"/g, "$1-' + esc($2) +$3'.html\"")
    .replace("'breed.html?slug=' + encodeURIComponent(heroSel.value)", "'breed-' + encodeURIComponent(heroSel.value) + '.html'");
  // The concept's written-profile examples are not part of the generated site.
  js = js.replace("breeder.html?profile=' + esc(x.slug) + '\"", 'breeders.html"');
  const left = js.match(/(puppy|breed|breeder)\.html\?/g);
  if (left) throw new Error(`generate.mjs: js/main.js still links to a query-string page (${left.join(', ')})`);
  return js;
}

// The small script every generated page loads: the gallery and the view and click counts (plan
// P2.5). The counts go to /api/beacon on the site Worker, carry only the kind and the puppy's
// slug, set no cookie, and a failure is silent.
// Workplan A4. The browse page counts a breed when a family picks it in the breed filter or
// arrives with ?breed= from the home page search. Only the breed is sent, and each breed once
// per page load. Nothing about the visitor is kept (lib/stats.js).
const SEARCH_JS = `/* Puppy Connection breed search counts. Written by app/build/generate.mjs. */
(function () {
  'use strict';
  var sent = {};
  function slugOf(name) {
    var b = (window.PC_BREEDS || []).filter(function (x) { return x.name === name || x.slug === name; })[0]; // a filtered address carries the slug
    return b && b.slug;
  }
  function count(name) {
    var s = slugOf(name);
    if (!s || sent[s]) return;
    if (/(?:^|; )pc_staff=1(?:;|$)/.test(document.cookie)) return; // Puppy Connection's own browsers are not counted (Alex, 2026-11-01)
    sent[s] = 1;
    try {
      var body = JSON.stringify({ k: 'search', s: s });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/beacon', new Blob([body], { type: 'text/plain' }));
      else fetch('/api/beacon', { method: 'POST', body: body, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(function () {});
    } catch (e) { /* counting never gets in the way of the page */ }
  }
  var asked = new URLSearchParams(location.search).get('breed');
  if (asked) count(asked);
  document.addEventListener('click', function (e) {
    var chip = e.target.closest && e.target.closest('[data-k="breed"][data-v]');
    if (chip && chip.getAttribute('data-v')) count(chip.getAttribute('data-v'));
  }, true);
})();
`;

// The delivery band under the Raised by box on every puppy still for sale (Alex, 2026-10-17). A van
// mark, since the Furry Freight logo does not read at this size.
const DELIVERY_BAND = '<div class="dv-band"><svg viewBox="0 0 48 28" aria-hidden="true"><path d="M2 4h28v16H2zM30 10h9l6 6v4H30z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><circle cx="10" cy="22" r="3.6" fill="#262626" stroke="currentColor" stroke-width="2.2"/><circle cx="37" cy="22" r="3.6" fill="#262626" stroke="currentColor" stroke-width="2.2"/></svg><p><span><b>Not local?</b> Furry Freight delivers puppies by ground or air.</span> <a class="dv-quote" href="https://www.furryfreightdelivery.com/schedule-a-delivery" target="_blank" rel="noopener">Get a quote</a></p></div>';

// The Puppy Connection Rewards card under the delivery band on every puppy page, including
// adopted puppies (option B of the December 5, 2026 review, chosen 2026-12-05). The form offers a gift to the
// first 25 families, so once those are claimed set REWARDS_FORM to '' and publish, and the card
// leaves every page.
const REWARDS_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSdK78g28rmK26w3zPmjPK8Pfp0DhwJCOVlmDzj93KzD2zuEKg/viewform';
const GIFT_SVG = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="4" y="12" width="24" height="16" fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="2.5" y="8" width="27" height="5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M16 8v20" stroke="currentColor" stroke-width="2.2"/><path d="M16 8c-2-4-7-5-7-2s4 2 7 2zM16 8c2-4 7-5 7-2s-4 2-7 2z" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const REWARDS_CARD = REWARDS_FORM ? `<div class="rw-card"><div class="rw-top"><img src="img/brand/r/logo-white-420.webp" alt="Puppy Connection" width="91" height="44">${GIFT_SVG}</div><div class="rw-body"><h2>Found your puppy through us?</h2><p>Bring your puppy home, tell us how you found them, and the first 25 families get a $10 gift card.</p><a class="rw-btn" href="${REWARDS_FORM}" target="_blank" rel="noopener">Claim your welcome gift</a></div></div>` : '';
// Opens the For families menu on hover on a wide screen, closes it on a click outside or on Escape.
const NAV_DROP_JS = `
(function () {
  var drops = [].slice.call(document.querySelectorAll('details.nav-drop'));
  if (!drops.length) return;
  var wide = window.matchMedia('(min-width:901px) and (hover:hover)');
  drops.forEach(function (d) {
    var t;
    d.addEventListener('mouseenter', function () { if (wide.matches) { clearTimeout(t); d.open = true; } });
    d.addEventListener('mouseleave', function () { if (wide.matches) t = setTimeout(function () { d.open = false; }, 250); });
  });
  document.addEventListener('click', function (e) { drops.forEach(function (d) { if (d.open && !d.contains(e.target)) d.open = false; }); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') drops.forEach(function (d) { if (d.open) { d.open = false; d.querySelector('summary').focus(); } }); });
})();
`;

// Where the visit began (Alex, 2026-11-19), for the Reports filter. Worked out in the browser
// from the landing address and the referring site, and sent with each count as one word
// (lib/stats.js SOURCES). Paid means an ad tag or ad click id on the landing address, which is how
// the Meta ads arrive (utm_medium=paid, checked in Google Analytics 2026-11-19). A visit keeps its
// source for 30 minutes after its last page, as Google Analytics keeps a session, in
// localStorage under pc_src, which holds only that word and a time and is not a cookie. A new
// tagged or outside arrival starts a new source. Meta adds fbclid to every Facebook link, paid or
// not, so fbclid alone counts as social and only the ad tags count as paid.
const SOURCE_JS = `
window.pcSource = (function () {
  var cached;
  return function () {
    if (cached) return cached;
    var q = new URLSearchParams(location.search), m = (q.get('utm_medium') || '').toLowerCase(), s = (q.get('utm_source') || '').toLowerCase();
    var ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname.toLowerCase() : ''; } catch (e) {}
    if (ref === location.hostname) ref = '';
    var c = null;
    if (q.get('gclid') || q.get('gbraid') || q.get('wbraid') || q.get('msclkid') || q.get('ttclid') || /^(paid|cpc|ppc|cpm|cpv|paidsocial|paid[-_ ]social|paid[-_ ]search|display|ads?|banner)$/.test(m)) c = 'paid';
    else if (/(^|\\.)(chatgpt\\.com|openai\\.com|perplexity\\.ai|claude\\.ai|gemini\\.google\\.com|copilot\\.microsoft\\.com|you\\.com|meta\\.ai)$/.test(ref) || /chatgpt|openai|perplexity|claude|gemini|copilot/.test(s)) c = 'ai';
    else if (m === 'organic' || /(^|\\.)(google|bing|yahoo|duckduckgo|ecosia|baidu|yandex|brave|startpage|aol|qwant)\\.[a-z.]+$/.test(ref)) c = 'search';
    else if (m === 'social' || q.get('fbclid') || /^(fb|ig|facebook|instagram|threads|pinterest|tiktok|twitter|x|youtube|snapchat|nextdoor)$/.test(s) ||
      /(^|\\.)(facebook\\.com|fb\\.com|fb\\.me|instagram\\.com|messenger\\.com|threads\\.net|pinterest\\.[a-z.]+|tiktok\\.com|twitter\\.com|x\\.com|t\\.co|linkedin\\.com|lnkd\\.in|reddit\\.com|youtube\\.com|snapchat\\.com|nextdoor\\.com)$/.test(ref)) c = 'social';
    else if (ref) c = 'referral';
    var now = Date.now(), kept = null;
    try { kept = JSON.parse(localStorage.getItem('pc_src') || 'null'); } catch (e) {}
    if (!c) c = kept && kept.c && now - kept.t < 1800000 ? kept.c : 'direct';
    try { localStorage.setItem('pc_src', JSON.stringify({ c: c, t: now })); } catch (e) {}
    return (cached = c);
  };
})();
`;

// Every page but a puppy page counts a view when it opens and a click when a visitor follows one of
// a breeder's own links, which only a breeder profile page has (Alex, 2026-11-27, in place of any
// phone, email or off-site link from 2026-11-01), by its file name only and the same cookieless
// way as the puppy pages, which keep their own count in PAGES_JS. Appended to js/main.js, which
// every page loads.
const PAGE_COUNT_JS = `
(function () {
  if (document.querySelector('[data-puppy]')) return;
  if (/(?:^|; )pc_staff=1(?:;|$)/.test(document.cookie)) return; // Puppy Connection's own browsers are not counted (Alex, 2026-11-01)
  var page = location.pathname.replace(/^\\//, '').replace(/\\.html$/, '') || 'index';
  if (!/^[a-z0-9-]{1,120}$/.test(page)) return;
  function send(k, t) {
    try {
      var body = JSON.stringify({ k: k, s: page, c: window.pcSource ? window.pcSource() : undefined, t: t });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/beacon', new Blob([body], { type: 'text/plain' }));
      else fetch('/api/beacon', { method: 'POST', body: body, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(function () {});
    } catch (e) { /* counting never gets in the way of the page */ }
  }
  send('page');
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.contact-list a[href], .profile-actions a[href]');
    if (!a) return;
    if (/^(tel|mailto|sms):/i.test(a.getAttribute('href')) || (/^https?:$/.test(a.protocol) && a.host !== location.host)) send('pclick', a.getAttribute('data-k') || undefined);
  }, true);
})();
`;

const PAGES_JS = `/* Puppy Connection generated pages. Written by app/build/generate.mjs. */
(function () {
  'use strict';
  function beacon(k, s, t) {
    // A browser marked by the admin or by ?internal=1 is Puppy Connection's own and is not counted (Alex, 2026-11-01).
    if (/(?:^|; )pc_staff=1(?:;|$)/.test(document.cookie)) return;
    try {
      var body = JSON.stringify({ k: k, s: s, c: window.pcSource ? window.pcSource() : undefined, t: t });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/beacon', new Blob([body], { type: 'text/plain' }));
      else fetch('/api/beacon', { method: 'POST', body: body, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(function () {});
    } catch (e) { /* counting never gets in the way of the page */ }
  }
  // The six breed pages (Alex, 2026-12-27). See more opens the rest of the puppies in place. Opening a fold slides
  // the one already open shut, and the page does not scroll under the reader (Alex, 2026-12-27).
  var more = document.querySelector('.bp-more');
  if (more) more.addEventListener('click', function () {
    var pups = document.querySelector('#bpPups'), all = pups.querySelectorAll('a'), first = 0;
    while (first < all.length && all[first].offsetHeight) first++;
    pups.classList.add('is-all'); more.remove();
    if (all[first]) all[first].focus({ preventScroll: true });
  });
  var folds = [].slice.call(document.querySelectorAll('.bp-q')), foldFrame = 0;
  // The browser would otherwise scroll to hold the footer still as the answers change the page's height.
  if (folds.length) document.documentElement.style.overflowAnchor = 'none';
  folds.forEach(function (d) {
    // The shared name keeps one open without this script. Here the old answer has to stay open while it slides shut.
    d.removeAttribute('name');
    d.querySelector('summary').addEventListener('click', function (e) {
      e.preventDefault();
      cancelAnimationFrame(foldFrame);
      var head = this, y0 = window.scrollY, opening = !d.open || d.classList.contains('is-closing');
      var moving = folds.filter(function (x) { return x === d || x.open; }).map(function (x) { return { el: x, from: x.offsetHeight, open: x === d && opening }; });
      // Lay out the end state once to learn each height and where the pressed heading lands, then go back to the start.
      moving.forEach(function (m) { m.el.style.height = ''; m.el.open = m.open; });
      moving.forEach(function (m) { m.to = m.el.offsetHeight; });
      var lands = head.getBoundingClientRect().top + window.scrollY - y0;
      moving.forEach(function (m) { m.el.open = true; m.el.classList.toggle('is-closing', !m.open); m.el.style.height = m.from + 'px'; });
      if (window.scrollY !== y0) window.scrollTo({ top: y0, behavior: 'instant' });
      // The page stays where it is, unless the pressed heading would end up under the header.
      var bar = document.querySelector('header'), least = (bar ? bar.offsetHeight : 0) + 16, by = opening && lands < least ? lands - least : 0;
      var ms = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260, t0 = performance.now();
      (function step(now) {
        var t = ms ? Math.min(Math.max((now - t0) / ms, 0), 1) : 1, k = 1 - Math.pow(1 - t, 3);
        moving.forEach(function (m) { m.el.style.height = m.from + (m.to - m.from) * k + 'px'; });
        if (by) window.scrollTo({ top: y0 + by * k, behavior: 'instant' });
        if (t < 1) { foldFrame = requestAnimationFrame(step); return; }
        moving.forEach(function (m) { m.el.open = m.open; m.el.classList.remove('is-closing'); m.el.style.height = ''; });
      })(t0);
    });
  });
  var page = document.querySelector('[data-puppy]');
  if (page) {
    var slug = page.getAttribute('data-puppy');
    beacon('view', slug);
    var box = document.querySelector('#detail');
    // Which link it was, kept for later (Alex, 2026-12-12). The breeder report still shows one number.
    if (box) box.addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('.contact-list a, .puppy-out'); if (a) beacon('click', slug, a.getAttribute('data-k') || undefined); });
  }
  var gal = document.querySelector('#dGallery');
  var frame = document.querySelector('#dMain');
  if (gal && frame) {
    // Workplan G8, as on Bless Your Paws: the photos are stacked in the frame and crossfade every
    // 4 seconds. It pauses on hover and focus, while the tab is hidden and while the gallery is
    // off screen, and never runs for anyone who asked for reduced motion. A thumbnail or an arrow
    // restarts the wait.
    var slides = [].slice.call(frame.querySelectorAll('.slide'));
    var thumbs = [].slice.call(gal.querySelectorAll('button'));
    var prev = document.querySelector('.thumb-nav.prev');
    var next = document.querySelector('.thumb-nav.next');
    var strip = document.querySelector('.thumb-strip');
    var i = 0;
    var load = function (k) {
      var s = slides[k], im = s && s.querySelector('img');
      if (im && !im.getAttribute('src') && im.getAttribute('data-src')) {
        if (im.getAttribute('data-srcset')) im.setAttribute('srcset', im.getAttribute('data-srcset'));
        im.setAttribute('src', im.getAttribute('data-src'));
      }
      if (s && s.getAttribute('data-fill')) { s.style.setProperty('--fill', s.getAttribute('data-fill')); s.removeAttribute('data-fill'); }
    };
    var arrows = function () {
      if (!prev || !next) return;
      var over = gal.scrollWidth - gal.clientWidth;
      prev.hidden = over < 8 || gal.scrollLeft < 8;
      next.hidden = over < 8 || gal.scrollLeft > over - 8;
    };
    var show = function (n) {
      i = (n + slides.length) % slides.length;
      load(i); load((i + 1) % slides.length);
      slides.forEach(function (s, k) { s.classList.toggle('is-on', k === i); s.setAttribute('aria-hidden', k === i ? 'false' : 'true'); });
      thumbs.forEach(function (t, k) { if (k === i) t.setAttribute('aria-current', 'true'); else t.removeAttribute('aria-current'); });
      // Keep the active thumbnail in view with scrollLeft, since scrollIntoView also moves the page.
      var act = thumbs[i];
      if (act) {
        var ar = act.getBoundingClientRect(), sr = gal.getBoundingClientRect();
        if (ar.left < sr.left) gal.scrollLeft -= (sr.left - ar.left) + 8;
        else if (ar.right > sr.right) gal.scrollLeft += (ar.right - sr.right) + 8;
      }
      arrows();
    };
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    var timer = null, paused = false, inView = true;
    var stop = function () { if (timer) { clearInterval(timer); timer = null; } };
    // ready waits for the first photo, so the crossfade never moves on from a photo nobody has seen yet.
    var ready = false;
    var canPlay = function () { return ready && slides.length > 1 && !frame.classList.contains('is-video') && !reduce.matches && !paused && inView && !document.hidden; };
    var start = function () { if (!timer && canPlay()) timer = setInterval(function () { show(i + 1); }, 4000); };
    var sync = function () { if (canPlay()) start(); else stop(); };
    var restart = function () { stop(); start(); };
    thumbs.forEach(function (t, k) { t.addEventListener('click', function () { frame.dispatchEvent(new Event('pc-stop-video')); show(k); restart(); }); });
    var go = function (dir) { gal.scrollLeft += dir * Math.max(gal.clientWidth - 84, 84); arrows(); restart(); };
    if (prev && next) {
      prev.addEventListener('click', function () { go(-1); });
      next.addEventListener('click', function () { go(1); });
    }
    gal.addEventListener('scroll', arrows);
    addEventListener('resize', arrows);
    [frame, strip].forEach(function (el) {
      if (!el) return;
      el.addEventListener('mouseenter', function () { paused = true; sync(); });
      el.addEventListener('mouseleave', function () { paused = false; sync(); });
      el.addEventListener('focusin', function () { paused = true; sync(); });
      el.addEventListener('focusout', function () { paused = false; sync(); });
    });
    document.addEventListener('visibilitychange', sync);
    if (reduce.addEventListener) reduce.addEventListener('change', sync);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) { inView = entries[0].isIntersecting; sync(); }, { threshold: 0.25 }).observe(frame);
    }
    arrows();
    // Alex, 2026-11-22. Nothing else in the gallery downloads until the first photo is in, so on a phone it has the
    // connection to itself: then the thumbnails, the next photo and the crossfade start.
    var first = slides[0] && slides[0].querySelector('img');
    var afterFirst = function () {
      if (ready) return;
      ready = true;
      thumbs.forEach(function (t) { var im = t.querySelector('img[data-src]'); if (im) { im.setAttribute('src', im.getAttribute('data-src')); im.removeAttribute('data-src'); } });
      load(1);
      start();
    };
    if (!first || first.complete) afterFirst();
    else { first.addEventListener('load', afterFirst); first.addEventListener('error', afterFirst); setTimeout(afterFirst, 8000); }
  }
  // Amber, 2026-11-27. The Watch button under the gallery plays the puppy's video in the main photo's
  // place, never in a pop-up, and only when it is pressed: nothing of the player loads before that.
  // Back to photos, or a photo thumbnail, stops it and shows the photos again.
  var watch = document.querySelector('.watch-video');
  var vFrame = document.querySelector('#dMain');
  if (watch && vFrame) {
    var stage = null;
    var stopVideo = function () {
      if (!vFrame.classList.contains('is-video')) return;
      if (stage) stage.innerHTML = '';
      vFrame.classList.remove('is-video');
      watch.setAttribute('aria-pressed', 'false');
      vFrame.dispatchEvent(new Event('mouseleave'));
    };
    watch.addEventListener('click', function () {
      if (vFrame.classList.contains('is-video')) { stopVideo(); return; }
      if (!stage) { stage = document.createElement('div'); stage.className = 'video-stage'; vFrame.appendChild(stage); }
      var f = document.createElement('iframe');
      f.src = watch.getAttribute('data-video');
      f.title = watch.getAttribute('data-title') || 'Video';
      f.setAttribute('allow', 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen');
      f.setAttribute('allowfullscreen', '');
      var back = document.createElement('button');
      back.type = 'button';
      back.className = 'video-back';
      back.textContent = 'Back to photos';
      back.addEventListener('click', function (e) { e.stopPropagation(); stopVideo(); });
      stage.innerHTML = '';
      stage.appendChild(f);
      stage.appendChild(back);
      vFrame.classList.add('is-video');
      watch.setAttribute('aria-pressed', 'true');
      var r = vFrame.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) vFrame.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    vFrame.addEventListener('pc-stop-video', stopVideo);
  }
  // Alex, 2026-11-20. Tap the main photo, or its Enlarge button, to see each photo large. The arrows,
  // the arrow keys and a swipe move between photos, and Escape, the close button or a tap outside
  // the photo closes it. On closing, the gallery shows the photo that was open.
  var zoomFrame = document.querySelector('#dMain');
  if (zoomFrame && window.HTMLDialogElement) {
    var zSlides = [].slice.call(zoomFrame.querySelectorAll('.slide'));
    var zThumbs = [].slice.call(document.querySelectorAll('#dGallery button'));
    var many = zSlides.length > 1;
    var box = document.createElement('dialog');
    box.className = 'lightbox';
    box.setAttribute('aria-label', 'Photos');
    box.innerHTML = '<figure class="lb-fig"><img class="lb-img" alt=""><figcaption class="lb-count"></figcaption></figure>'
      + '<button type="button" class="lb-close" aria-label="Close">&times;</button>'
      + (many ? '<button type="button" class="lb-nav lb-prev" aria-label="Previous photo">&#8249;</button><button type="button" class="lb-nav lb-next" aria-label="Next photo">&#8250;</button>' : '');
    document.body.appendChild(box);
    var lbImg = box.querySelector('.lb-img'), lbCount = box.querySelector('.lb-count'), at = 0;
    var bigOf = function (s) { var im = s.querySelector('img'); return s.getAttribute('data-large') || im.getAttribute('src') || im.getAttribute('data-src'); };
    var view = function (n) {
      at = (n + zSlides.length) % zSlides.length;
      var s = zSlides[at];
      lbImg.src = bigOf(s);
      lbImg.alt = s.querySelector('img').alt;
      lbCount.textContent = many ? (at + 1) + ' of ' + zSlides.length : '';
      if (many) { var nx = new Image(); nx.src = bigOf(zSlides[(at + 1) % zSlides.length]); }
    };
    var open = function () {
      var on = zoomFrame.querySelector('.slide.is-on');
      view(Math.max(0, zSlides.indexOf(on)));
      box.showModal();
    };
    var zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'photo-zoom';
    zoomBtn.setAttribute('aria-label', 'Enlarge photo');
    zoomBtn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"/></svg>';
    zoomFrame.appendChild(zoomBtn);
    zoomFrame.classList.add('can-zoom');
    zoomFrame.addEventListener('click', function () { if (!zoomFrame.classList.contains('is-video')) open(); });
    box.querySelector('.lb-close').addEventListener('click', function () { box.close(); });
    box.addEventListener('click', function (e) { if (e.target === box || e.target.classList.contains('lb-fig')) box.close(); });
    if (many) {
      box.querySelector('.lb-prev').addEventListener('click', function () { view(at - 1); });
      box.querySelector('.lb-next').addEventListener('click', function () { view(at + 1); });
      box.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowLeft') { e.preventDefault(); view(at - 1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); view(at + 1); }
      });
      var x0 = null;
      box.addEventListener('touchstart', function (e) { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
      box.addEventListener('touchend', function (e) {
        if (x0 === null) return;
        var dx = e.changedTouches[0].clientX - x0; x0 = null;
        if (Math.abs(dx) > 40) view(dx < 0 ? at + 1 : at - 1);
      });
    }
    box.addEventListener('close', function () { if (zThumbs[at]) zThumbs[at].click(); });
  }
  // Workplan G6: on a wide screen the notes (the breed guides) go under
  // whichever column leaves the two ends closest, since a long description makes the photo
  // column the long one. They sit under the photo without script, and on a phone they come last.
  var grid = document.querySelector('.detail-grid');
  var notes = document.querySelector('.d-notes');
  var mediaCol = document.querySelector('.d-media');
  var detailCol = document.querySelector('.d-detail');
  if (grid && notes && mediaCol && detailCol) {
    var wide = window.matchMedia('(min-width: 941px)');
    var balance = function () {
      grid.classList.remove('notes-right');
      if (!wide.matches) return;
      var gap = parseFloat(getComputedStyle(notes).marginTop) || 0;
      var nh = notes.getBoundingClientRect().height + gap;
      var m = mediaCol.getBoundingClientRect().bottom, d = detailCol.getBoundingClientRect().bottom;
      if (Math.abs(m - (d + nh)) < Math.abs(m + nh - d)) grid.classList.add('notes-right');
    };
    var t = null;
    addEventListener('resize', function () { clearTimeout(t); t = setTimeout(balance, 150); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(balance);
    balance();
  }

  // The search box on the breeds and breeders pages (Alex, 2026-10-30). Each card carries data-q, its
  // searchable words, and a card shows while every typed word starts a word in data-q, so "frenchie"
  // finds the French Bulldog and "poodle indiana" finds the Indiana kennels that list Poodles.
  var ls = document.querySelector('[data-list-search]');
  var lsGrid = ls && document.querySelector(ls.getAttribute('data-list-search'));
  if (ls && lsGrid) {
    var lsCards = [].slice.call(lsGrid.children);
    var lsNoun = ls.getAttribute('data-noun') || 'results';
    var lsClear = document.querySelector('.list-search-clear');
    var lsNone = document.querySelector('.list-search-none');
    var lsCount = document.querySelector('.list-search-count');
    var lsHead = document.querySelector('.list-count-h');
    var lsHeadText = lsHead ? lsHead.textContent : '';
    var lsNorm = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); };
    var lsText = lsCards.map(function (c) { return ' ' + lsNorm(c.getAttribute('data-q')); });
    var lsRun = function () {
      var raw = ls.value;
      var words = lsNorm(raw) ? lsNorm(raw).split(' ') : [];
      var shown = 0;
      lsCards.forEach(function (c, n) {
        var ok = words.every(function (w) { return lsText[n].indexOf(' ' + w) >= 0; });
        c.classList.toggle('is-filtered', !ok);
        if (ok) shown += 1;
      });
      if (lsClear) lsClear.hidden = !raw;
      // No page says how many breeders or breeds there are, in a search either (Amber and Alex, 2026-12-25).
      var lsFound = !words.length ? '' : shown ? lsNoun.charAt(0).toUpperCase() + lsNoun.slice(1) + ' matching \u201c' + raw.trim() + '\u201d' : 'No matching ' + lsNoun;
      if (lsCount) lsCount.textContent = lsFound;
      if (lsHead) lsHead.textContent = lsFound || lsHeadText;
      if (lsNone) {
        lsNone.hidden = !(words.length && !shown);
        var q = lsNone.querySelector('.list-search-q');
        if (q) q.textContent = raw.trim();
      }
    };
    ls.addEventListener('input', lsRun);
    ls.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ls.value) { ls.value = ''; lsRun(); } });
    [].slice.call(document.querySelectorAll('.list-search-clear, .list-search-none button')).forEach(function (b) {
      b.addEventListener('click', function () { ls.value = ''; lsRun(); ls.focus(); });
    });
    var pre = new URLSearchParams(location.search).get('q');
    if (pre) { ls.value = pre; lsRun(); }
  }
})();
`;

// Workplan A19. A saved parent on a puppy page: the photo, name, breed, registration, the health
// tests the breeder ticked and any other testing, the pedigree, and the parent's public documents.
const plist = (list) => (list || []).map((t) => `<p>${esc(t)}</p>`).join('');
// A saved parent shows its name only, because its card further down gives the weight (Alex, 2026-11-01).
// With no saved parent the weight is all there is, so it stays.
function parentFact(par, weight) {
  if (par) return par.name;
  return weight != null ? `${weight} lbs adult weight` : null;
}
function docList(docs) {
  return `<ul class="doc-links">${docs.map((d) => `<li><a href="${esc(d.src)}" target="_blank" rel="noopener">${esc(d.title)}</a> <span class="doc-kind">${esc(d.kind)}${d.pdf ? ', PDF' : ''}</span></li>`).join('')}</ul>`;
}
// The parent card is 4:3 at every width (css/style.css .parent-card img), cut around the photo's
// focus point from the upload's detector or the breeder's Face (Alex, 2026-11-10).
function parentPos(photo) {
  const pos = objectPosition(photo, 4, 3);
  return pos ? ` style="object-position:${pos}"` : '';
}
// Each part of the card carries its own class because the stylesheet gives every part a fixed row
// that both cards share, so the mother's and father's facts, health testing and health record line
// up side by side even when one name wraps or one part is missing (Alex, 2026-11-11).
function parentCard(role, par, weight, puppyName) {
  const facts = [['breed', 'Breed', par.breed], ['reg', 'Registration', [par.registry, par.registration].filter(Boolean).join(' ') || null], ['weight', 'Adult weight', weight != null ? `${weight} lbs` : null]].filter((f) => f[2]);
  return `<article class="parent-card">
        ${par.photo ? `<img src="${esc(par.photo.card)}"${parentPos(par.photo)} alt="${esc(par.name)}, ${role === 'Mother' ? 'mother' : 'father'} of ${esc(puppyName)}" loading="lazy" decoding="async">` : ''}
        <div class="parent-body">
          <p class="parent-role">${esc(role)}</p>
          <h2>${esc(par.name)}</h2>
          ${facts.length ? `<dl class="parent-facts">${facts.map((f) => `<div class="pf-${f[0]}"><dt>${esc(f[1])}</dt><dd>${esc(f[2])}</dd></div>`).join('')}</dl>` : ''}
          ${par.tests.length || par.other_tests.length ? `<p class="parent-sub parent-health">Health testing</p>${par.tests.length ? `<ul class="parent-tests">${par.tests.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}${par.other_tests.length ? `<div class="parent-other">${plist(par.other_tests)}</div>` : ''}` : ''}
          ${par.pedigree.length ? `<div class="parent-pedigree"><p class="parent-sub">Pedigree</p>${plist(par.pedigree)}</div>` : ''}
          ${par.documents.length ? docList(par.documents) : ''}
        </div>
      </article>`;
}

// Breeds that share one page (Alex, 2026-12-20). lib/merged-breeds.js holds the list, which the breed alerts read too.
export { MERGED_BREEDS };

/** Read the data files and join them into what the pages need. */
export function loadData(dataDir) {
  const read = (f) => {
    const file = path.join(dataDir, 'data', f);
    if (!fs.existsSync(file)) throw new Error(`generate.mjs: ${file} is missing. The publish writes data/*.json, so nothing can be built until it has run once.`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };
  const breeds = read('breeds.json'), breeders = read('breeders.json'), litters = read('litters.json'), puppies = read('puppies.json');
  const breedBy = Object.fromEntries(breeds.map((b) => [b.slug, b]));
  const breederBy = Object.fromEntries(breeders.map((b) => [b.slug, b]));
  const litterBy = Object.fromEntries(litters.map((l) => [l.id, l]));
  const perLitter = {};
  for (const p of puppies) perLitter[p.litter] = (perLitter[p.litter] || 0) + 1;
  for (const p of puppies) {
    p.l = litterBy[p.litter] || {};
    const own = breedBy[p.l.breed] || { slug: p.l.breed, name: p.l.breed };
    // A merged breed's puppies sit on the page they were merged into and keep their own breed name.
    p.b = MERGED_BREEDS[own.slug] && breedBy[MERGED_BREEDS[own.slug]] ? { ...breedBy[MERGED_BREEDS[own.slug]], name: own.name } : own;
    p.br = breederBy[p.breeder] || null;
    p.placed = p.availability === 'placed';
    p.mates = perLitter[p.litter] || 1;
  }
  {
    const groups = {};
    for (const p of puppies) (groups[`${p.name}|${p.b.name}`.toLowerCase()] ||= []).push(p);
    for (const g of Object.values(groups)) {
      if (g.length < 2) continue;
      const colors = g.map((p) => String(p.color || '').trim());
      const byColor = colors.every(Boolean) && new Set(colors.map((c) => c.toLowerCase())).size === g.length;
      for (const [i, p] of g.entries()) {
        if (byColor) p.clashColor = colors[i];
        else if (realBreeder(p.br)) p.clashFrom = p.br.name;
      }
    }
  }
  // Alex, 2026-10-31. An adopted puppy shows as Adopted while its litter still has a puppy to offer.
  // Once every puppy of a litter is adopted the litter has nothing left, so its puppies leave every
  // list, the search and the sitemap. Their pages stay at their addresses, marked noindex, so the
  // Wix redirects, shared links and old search results still land rather than 404.
  const open = new Set(puppies.filter((p) => p.availability !== 'placed').map((p) => p.litter));
  for (const p of puppies) p.litterDone = p.placed && !open.has(p.litter);
  return { breeds, breeders, litters, puppies: puppies.filter((p) => !p.litterDone), allPuppies: puppies, breedBy, breederBy };
}

const realBreeder = (b) => b && b.slug !== 'unassigned';
// A logo drawn on a solid square of color shows as a box inside its tile, so the tile takes that color instead
// (Alex, 2026-10-31). The color is the logo file's own edge, sampled from the uploaded file.
// Gold Paw, Kingdom and Pine Acres added 2026-12-18, read from each logo's corner pixels (Alex: "the black background could be
// extended to the whole tile").
const LOGO_FILL = { preciouspawscompanions: '#8fa17b', goldpawcanine: '#000000', kingdomfamilycompanions: '#4f3732', pineacrespuppies: '#4c6052',
  // Added 2026-12-26 for the home page's breeder cards: both files have a cream ground.
  marlorhomesteadcompanions: '#fdf8ee', rockytopbulldogs: '#fcfaf6' };
// An uploaded picture that is a dog photo with the name typed over it, not a logo, so the home page shows a puppy
// photo instead (Alex, 2026-12-26). Named by the file's own version, so a new upload is used straight away.
const NOT_A_LOGO = /[?&]v=1zz4p4mp4q\b/; // Sunset Maple Poodles
const logoFill = (b) => (LOGO_FILL[b.slug] ? ` style="background:${LOGO_FILL[b.slug]}" data-fill` : '');
// A breeder with a state and no town shows the state's name, since a bare "IN" under the name reads
// as a stray mark (Alex, 2026-10-19).
const STATE_NAMES = { IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KY: 'Kentucky', MI: 'Michigan', MO: 'Missouri', NY: 'New York', OH: 'Ohio', PA: 'Pennsylvania', TN: 'Tennessee', WI: 'Wisconsin' };
// Words a family may type for a breed that its name does not hold (Alex, 2026-10-30). Added to a card's search text only.
const BREED_NICKNAMES = {
  'french-bulldog': 'frenchie french', 'english-bulldog': 'bulldog british bulldog', 'victorian-bulldog': 'bulldog victorian',
  'miniature-dachshund': 'doxie dachshund wiener dog weiner dog', 'bernese-mountain-dog': 'berner bernese',
  'cavalier-king-charles-spaniel': 'cavalier ckcs king charles', 'pembroke-welsh-corgi': 'corgi', 'yorkshire-terrier': 'yorkie',
  'miniature-schnauzer': 'schnauzer mini schnauzer', 'saint-bernard': 'st bernard st. bernard', 'labrador-retriever': 'lab labrador',
  'golden-retriever': 'golden', 'shih-tzu': 'shihtzu', 'doberman-pinscher': 'doberman dobie', 'great-dane': 'dane',
  'miniature-poodle': 'mini poodle poodle', 'toy-poodle': 'poodle', 'boston-terrier': 'boston', 'cocker-spaniel': 'cocker',
  'pomeranian': 'pom', 'basset-hound': 'basset', 'f1b-mini-goldendoodle': 'goldendoodle doodle f1b', 'mini-goldendoodle': 'goldendoodle doodle f1b mini doodle', 'mini-aussiedoodle': 'aussiedoodle doodle',
  'mini-bernedoodle': 'bernedoodle doodle', 'munchkin-bernedoodle': 'bernedoodle doodle', 'shih-poo': 'shihpoo shipoo', 'teddy-bear-shihchon': 'shichon zuchon teddy bear',
  'cavapoo': 'cavoodle cavapoo', 'basenji': 'barkless', 'goldador': 'golden lab goldador golden retriever labrador mix',
};
// Some breeders typed the state's name and others its code, so a town always shows the code (Alex, 2026-12-26).
const stateCode = (s) => (Object.entries(STATE_NAMES).find(([, n]) => n === s) || [s])[0];
const place = (b) => (b.city ? [b.city, stateCode(b.state)].filter(Boolean).join(', ') : (STATE_NAMES[b.state] || b.state || ''));
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
// Available first, then pending, then placed, and newest first within each.
const order = { available: 0, pending: 1, placed: 2 };
const byStanding = (a, b) => (order[a.availability] - order[b.availability]) || String(b.published_at).localeCompare(String(a.published_at)) || a.slug.localeCompare(b.slug);

// The breed page tests of 2027 (see breedTestsOn in build).
const BREED_TESTS_FROM = '2027-02-16';
const INDIANA_LINK_BREEDS = ['miniature-dachshund', 'yorkshire-terrier', 'shih-tzu', 'miniature-schnauzer'];

export function build({ now = Date.now(), pageDates = null, dataDir, out, templates, guides = path.resolve(HERE, '../content/guides'), highlights = path.resolve(HERE, '../content/breeds'), topics = path.resolve(HERE, '../content/topics'), base = 'https://site.puppyconnection.workers.dev/', portal = 'https://portal.puppyconnection.workers.dev', indexable = false, strictCopy = false, alertPlaces = ALERT_PLACES }) {
  const buildNow = now;
  if (!base.endsWith('/')) base += '/';
  const T = templatesDir(templates);
  const D = loadData(dataDir);
  // Breed alerts (migrations/0131). features.json comes from the portal with the data (fetch-data.mjs), so the form
  // shows only while breed_alert_form_on is 1.
  const featuresFile = path.join(dataDir, 'features.json');
  const alertsOn = fs.existsSync(featuresFile) && JSON.parse(fs.readFileSync(featuresFile, 'utf8')).breed_alerts === true;
  const alertBreeds = D.breeds.filter((b) => !MERGED_BREEDS[b.slug]);
  const alertBox = (place, opts = {}) => (alertsOn && alertPlaces[place] ? alertForm(place, { esc, portal, breeds: alertBreeds, ...opts }) : '');
  // A breeder link that several puppies share is the breeder's listings page, not one puppy's own
  // page, so it is labeled that way (Alex, 2026-10-11: each puppy's own page as a button).
  const urlUses = {};
  for (const p of D.puppies) if (p.breeder_url) urlUses[p.breeder_url] = (urlUses[p.breeder_url] || 0) + 1;
  const ownPage = (p) => !!p.breeder_url && urlUses[p.breeder_url] === 1;
  // The hints to connect early to Wix go once no photo is served from Wix (workplan C2).
  const onWix = /wixstatic\.com/.test(JSON.stringify([D.puppies, D.breeds, D.breeders]));
  const wixHint = /<link rel="(?:preconnect|dns-prefetch)" href="https:\/\/static\.wixstatic\.com"[^>]*>\n?/g;
  const concept = (f) => { const s = fs.readFileSync(path.join(T, f), 'utf8').replace(/\r\n/g, '\n'); return onWix ? s : s.replace(wixHint, ''); };
  const idx = concept('index.html');
  const cssV = (idx.match(/css\/style\.css\?v=(\d+)/) || [])[1];
  const head0 = idx.slice(0, idx.indexOf('<title>'));
  // About and Contact join the main menu on the generated site only (Alex, 2026-10-25), for the
  // same reason as the footer's site-pages column below: the concept at the repository root is
  // served on its own and has no about.html or contact.html, so the links would be broken there.
  const FAMILIES_MENU = '<details class="nav-drop"><summary>For families</summary><div class="nav-drop-menu">'
    + [['new-puppies.html', 'New arrivals'], ['how-it-works.html', 'How it works'], ['transportation.html', 'Transportation'], ['tips-on-buying-a-puppy.html', 'Tips on buying a puppy'], ['reviews.html', 'Reviews']]
      .map(([f, n]) => `<a href="${f}">${n}</a>`).join('') + '</div></details>';
  const NAV_AFTER = /(\n([ \t]*)<a href="breeds\.html"[^>]*>Breeds<\/a>)/;
  const withNav = (s) => {
    if (!NAV_AFTER.test(s)) throw new Error('generate.mjs: the header menu no longer has the Breeds link that About and Contact follow');
    // For families gathers the guide pages that were only in the footer (Alex and Amber, 2026-10-31), so the menu
    // gains one item rather than four. A details element opens it by click or tap; on a wide screen it also opens
    // on hover, and NAV_DROP_JS closes it on a click elsewhere or Escape.
    return s.replace(NAV_AFTER, (m, link, ind) => `${link}\n${ind}${FAMILIES_MENU}\n${ind}<a href="about.html">About</a>\n${ind}<a href="contact.html">Contact</a>`);
  };
  const hdr = withNav(idx.slice(idx.indexOf('<a class="skip-link"'), idx.indexOf('<main id="home">')));
  let ftr = idx.slice(idx.indexOf('<footer class="site-footer">'), idx.indexOf('</footer>') + '</footer>'.length);
  // The footer's base line carries the copyright, this year's, and the Privacy and Listing terms
  // links, which live on the portal (Alex, 2026-10-11: "where is the copyright info").
  const legalLinks = `<p class="foot-legal"><a href="${portal}/privacy">Privacy</a><a href="${portal}/terms">Listing terms</a></p>`;
  const withLegal = (h) => {
    if (!h.includes('<p class="foot-legal"></p>')) throw new Error('generate.mjs: the footer base line is missing its legal-links slot');
    return h.replace('<p class="foot-legal"></p>', legalLinks).replace(/&copy; \d{4}/, `&copy; ${new Date().getFullYear()}`);
  };
  ftr = withLegal(ftr);
  // The site's own pages get a footer column on the generated site only, because the concept at the
  // repository root does not have them and check_site.py would find the links broken there.
  // Puppy Connection's own accounts, as its Business Profile lists them (read 2026-12-18). The same three
  // are the home page Organization's sameAs in the concept index.html, so search engines tie them together.
  const SOCIAL_LINKS = [
    ['https://www.facebook.com/puppyconnectionUSA', 'Facebook'],
    ['https://www.instagram.com/puppy_connection_in/', 'Instagram'],
    ['https://search.google.com/local/reviews?placeid=ChIJkfPWTL6XFogRqYXvz4YXd0c', 'Google reviews'],
  ];
  const FOOTER_END = '    </div>\n    <div class="foot-base">';
  const chev = (ftr.match(/<span class="foot-more">.*?<\/span>/) || [''])[0];
  const infoCol = `      <details class="foot-sec" open>
        <summary><h2 class="foot-h">Puppy Connection${chev}</h2></summary>
        <ul>
${INFO_PAGES.map((pg) => `          <li><a href="${pg.file}">${pg.name}</a></li>`).join('\n')}
${SOCIAL_LINKS.map(([href, name]) => `          <li><a href="${href}" target="_blank" rel="noopener">${name}</a></li>`).join('\n')}
        </ul>
      </details>
`;
  const withInfo = (s) => { if (!s.includes(FOOTER_END)) throw new Error('generate.mjs: the footer no longer ends as the site-pages column expects'); return s.replace(FOOTER_END, infoCol + FOOTER_END); };
  ftr = withInfo(ftr);
  // The mailing list sign-up (migrations/0011_mailing_list.sql). A plain form posting to the
  // portal, so it needs no script. "website" is a honeypot that people never see.
  const BLURB_END = 'never by us.</p>\n      </div>';
  const signup = `never by us.</p>\n        <form class="foot-signup" method="post" action="${portal}/subscribe">\n          <label for="foot-email">Hear about new puppies and news</label>\n`
    + '          <div class="foot-signup-row"><input id="foot-email" name="email" type="email" autocomplete="email" placeholder="Your email" required maxlength="200"><button class="btn btn-gold" type="submit">Sign up</button></div>\n'
    + '          <div class="hp" aria-hidden="true"><label for="foot-website">Leave this empty</label><input id="foot-website" name="website" type="text" tabindex="-1" autocomplete="off"></div>\n'
    + '        </form>\n      </div>';
  const withSignup = (s) => { if (!s.includes(BLURB_END)) throw new Error('generate.mjs: the footer blurb the sign-up box follows has changed'); return s.replace(BLURB_END, signup); };
  ftr = withSignup(ftr);
  const withAlerts = (s) => (alertBox('footer') ? s.replace('<form class="foot-signup"', `${alertBox('footer')}\n        <form class="foot-signup"`) : s);
  ftr = withAlerts(ftr);
  const robots = indexable ? '' : '<meta name="robots" content="noindex, nofollow">\n';
  const headBase = head0.replace(/<meta name="robots"[^>]*>\n/, '') + robots;
  if (!/color-scheme" content="light only"/.test(headBase)) throw new Error('generate.mjs: the concept head lost its light-mode lock');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const dir of ['css', 'img', 'fonts']) fs.cpSync(path.join(T, dir), path.join(out, dir), { recursive: true });
  // The favicon sits at the root, where browsers look for it whatever the page says (option X, 2026-10-11).
  if (fs.existsSync(path.join(T, 'favicon.ico'))) fs.copyFileSync(path.join(T, 'favicon.ico'), path.join(out, 'favicon.ico'));
  fs.mkdirSync(path.join(out, 'js'), { recursive: true });
  fs.mkdirSync(path.join(out, 'data'), { recursive: true });
  const mainJs = patchMain(concept('js/main.js')) + NAV_DROP_JS + SOURCE_JS + PAGE_COUNT_JS;
  fs.writeFileSync(path.join(out, 'js/main.js'), mainJs);
  fs.writeFileSync(path.join(out, 'js/pages.js'), PAGES_JS);
  fs.writeFileSync(path.join(out, 'js/search-count.js'), SEARCH_JS);
  const mainV = hash(mainJs), pagesV = hash(PAGES_JS);

  // ---- the listing data the home page and the puppy browser render with js/main.js
  const breedCounts = {};
  for (const p of D.allPuppies) breedCounts[p.b.slug] = (breedCounts[p.b.slug] || 0) + 1;
  const leadOf = (list) => {
    const pool = list.some((x) => !x.placed && x.photos.length) ? list.filter((x) => !x.placed) : list;
    let best = null; let top = -1;
    for (const p of pool) p.photos.forEach((ph, i) => { const sc = photoScore(ph, i); if (sc > top) { top = sc; best = ph; } });
    return best;
  };
  // A breed's own photo, chosen in the database from the professional-looking listing photos
  // (Alex, 2026-10-19), while one of its puppies still shows it. Otherwise the best-shaped photo.
  // The breed photos Alex chose (2026-10-30), kept in img/breeds/ as 800 and 1600 px WebP by ops/breed_photos.py.
  // They come before any puppy photo, so each breed's page, cards and guides show the same picture. fx and fy are
  // where the subject sits as a fraction of the saved photo, so every slot crops around it.
  const CHOSEN_BREED_PHOTO = {
    'doberman-pinscher': { w: 1600, h: 1129, fx: 0.38, fy: 0.55 },
    'french-bulldog': { w: 1600, h: 1215, fx: 0.52, fy: 0.55 },
    'toy-poodle': { w: 1600, h: 1067, fx: 0.45, fy: 0.55 },
    'miniature-poodle': { w: 1600, h: 1067, fx: 0.5, fy: 0.55 },
    'yorkshire-terrier': { w: 1600, h: 1066, fx: 0.55, fy: 0.55 },
    'pomeranian': { w: 1024, h: 1021, fx: 0.5, fy: 0.5 },
    'basset-hound': { w: 1600, h: 1144, fx: 0.45, fy: 0.5 },
    'cavalier-king-charles-spaniel': { w: 1600, h: 1066, fx: 0.5, fy: 0.55 },
    'pembroke-welsh-corgi': { w: 1600, h: 1067, fx: 0.6, fy: 0.55 },
    'miniature-dachshund': { w: 1600, h: 1066, fx: 0.55, fy: 0.6 },
    'great-dane': { w: 1600, h: 1067, fx: 0.47, fy: 0.5 },
    'shih-tzu': { w: 604, h: 402, fx: 0.55, fy: 0.6 },
    'cocker-spaniel': { w: 1448, h: 1086, fx: 0.55, fy: 0.5 },
    'english-bulldog': { w: 1448, h: 1086, fx: 0.53, fy: 0.55 },
    'bernese-mountain-dog': { w: 1600, h: 634, fx: 0.52, fy: 0.45 },
    'boston-terrier': { w: 1600, h: 1067, fx: 0.5, fy: 0.5 },
    'golden-retriever': { w: 1600, h: 1067, fx: 0.5, fy: 0.5 },
    'papillon': { w: 1600, h: 1066, fx: 0.55, fy: 0.5 },
    'miniature-schnauzer': { w: 1600, h: 1948, fx: 0.5, fy: 0.36 },
    'saint-bernard': { w: 1600, h: 1409, fx: 0.58, fy: 0.45 },
    'labrador-retriever': { w: 587, h: 881, fx: 0.5, fy: 0.25 },
    'f1b-mini-goldendoodle': { w: 1600, h: 1200, fx: 0.5, fy: 0.5 },
    'havanese': { w: 1600, h: 1067, fx: 0.53, fy: 0.55 },
    'basenji': { w: 768, h: 1024, fx: 0.44, fy: 0.4 },
    'goldador': { w: 1152, h: 864, fx: 0.48, fy: 0.4 },
    // Picked from each breed's own listings by Alex on 2026-12-18, so these breeds keep one photo between litters too.
    'boxer': { w: 1080, h: 720, fx: 0.52, fy: 0.42 },
    'cavapoo': { w: 1600, h: 1067, fx: 0.55, fy: 0.44 },
    'maltese': { w: 1600, h: 1600, fx: 0.47, fy: 0.47 },
    'mini-goldendoodle': { w: 1600, h: 1280, fx: 0.54, fy: 0.49 },
    'munchkin-bernedoodle': { w: 1600, h: 1067, fx: 0.47, fy: 0.51 },
    'standard-poodle': { w: 1433, h: 1098, fx: 0.54, fy: 0.42 },
    'teddy-bear-shihchon': { w: 1600, h: 1600, fx: 0.48, fy: 0.49 },
    'victorian-bulldog': { w: 1600, h: 1067, fx: 0.49, fy: 0.59 },
    'west-highland-white-terrier': { w: 1600, h: 1280, fx: 0.51, fy: 0.53 },
    'mini-bernedoodle': { w: 1600, h: 1067, fx: 0.55, fy: 0.34 },
    'shih-poo': { w: 1080, h: 720, fx: 0.56, fy: 0.48 },
  };
  // A breed's tile photo, where Alex chose a different one for the tile from the one on its page (2026-12-15, the
  // Basenji). The tile is the breed's card on the breeds page, the home page and the Other breeds row, kept in
  // img/breeds/<slug>-tile-*.webp by ops/breed_photos.py (TILES). A breed not named here shows its page photo on its tile.
  const CHOSEN_BREED_TILE = {
    'basenji': { w: 1024, h: 768, fx: 0.32, fy: 0.45 },
  };
  const breedTile = (slug) => {
    const t = CHOSEN_BREED_TILE[slug];
    if (!t) return null;
    const v = (w) => `img/breeds/${slug}-tile-${w}.webp?v=${hash(fs.readFileSync(path.join(T, `img/breeds/${slug}-tile-${w}.webp`)))}`;
    return { src: v(1600), card: v(800), small: v(400), w: t.w, h: t.h, aspect: t.w / t.h, fx: t.fx, fy: t.fy, local: true };
  };
  const breedPhoto = (slug) => {
    const t = CHOSEN_BREED_PHOTO[slug];
    if (!t) return null;
    // A v= from each file's bytes, because a replaced photo keeps its name and browsers kept showing the old one (Alex, 2026-10-30).
    const v = (w) => `img/breeds/${slug}-${w}.webp?v=${hash(fs.readFileSync(path.join(T, `img/breeds/${slug}-${w}.webp`)))}`;
    return { src: v(1600), card: v(800), small: v(400), w: t.w, h: t.h, aspect: t.w / t.h, fx: t.fx, fy: t.fy, local: true };
  };
  // A breed whose picture is a puppy's photo can name a better focus point than the detector found, where the
  // photo's own record is not the place to change it (Alex, 2026-10-30: the Maltese head was cut off at the top).
  const BREED_LEAD_FOCUS = { maltese: { fy: 0.3 } };
  // The photo a breeder's card and page show in place of a puppy's (Alex, 2026-10-30), kept in img/breeders/ by
  // ops/breed_photos.py. Same focus-point rules as the breed photos above.
  const CHOSEN_BREEDER_PHOTO = {
    'teapup': { w: 1600, h: 2135, fx: 0.5, fy: 0.36 },
    'sweetpuppypaws': { w: 1600, h: 1772, fx: 0.45, fy: 0.4 },
  };
  const breederPhoto = (slug) => {
    const t = CHOSEN_BREEDER_PHOTO[slug];
    if (!t) return null;
    const v = (w) => `img/breeders/${slug}-photo-${w}.webp?v=${hash(fs.readFileSync(path.join(T, `img/breeders/${slug}-photo-${w}.webp`)))}`;
    return { src: v(1600), card: v(800), w: t.w, h: t.h, aspect: t.w / t.h, fx: t.fx, fy: t.fy, local: true };
  };
  // The photo on a breeder's card and home page tile stays the one chosen, and never follows the puppies listed that day
  // (Alex, 2026-12-29, after Bless Your Paws changed when its other puppies went home). ops/breeder_cards.py keeps a copy
  // in img/breeders/, because a puppy's own photo leaves the site with its listing. A breeder with none saved yet
  // takes the best photo of their earliest puppy, which holds still as new ones are listed.
  const SAVED_CARDS = JSON.parse(fs.readFileSync(path.join(HERE, 'breeder-cards.json'), 'utf8'));
  const breederCardPhoto = (slug, list) => {
    if (breederPhoto(slug)) return breederPhoto(slug);
    const t = SAVED_CARDS[slug];
    if (t) {
      const f = `img/breeders/${slug}-card.webp`, v = `${f}?v=${hash(fs.readFileSync(path.join(T, f)))}`;
      return { src: v, card: v, w: t.w, h: t.h, aspect: t.w / t.h, fx: t.fx, fy: t.fy, local: true };
    }
    const first = [...list].filter((p) => p.photos.length).sort((x, y) => String(x.published_at || '9').localeCompare(String(y.published_at || '9')) || x.slug.localeCompare(y.slug))[0];
    return first ? leadOf([first]) : null;
  };
  const breedLead = (b, list) => {
    if (breedPhoto(b.slug)) return breedPhoto(b.slug);
    let ph = null;
    if (b.photo) for (const p of list) { ph = p.photos.find((x) => x.src === b.photo) || null; if (ph) break; }
    ph = ph || leadOf(list);
    // A breed whose last litter has all gone home keeps a photo: the most recently placed of its puppies, marked recent
    // so its caption says so, rather than a blank tile (Alex, 2026-12-18, Shih-Poo and Mini Bernedoodle).
    if (!ph) {
      const when = (p) => String(p.placed_at || p.published_at || '');
      const last = D.allPuppies.filter((p) => p.b.slug === b.slug && p.photos.length).sort((x, y) => when(y).localeCompare(when(x)))[0];
      const best = last && leadOf([last]);
      ph = best ? { ...best, recent: true } : null;
    }
    return ph && BREED_LEAD_FOCUS[b.slug] ? { ...ph, ...BREED_LEAD_FOCUS[b.slug] } : ph;
  };
  // A breed with no photo of its own stays off the site until one of its puppies is listed (Alex, 2026-10-31).
  const HOLD_BREEDS = new Set(['mini-aussiedoodle']);
  const forSale = (slug) => D.allPuppies.some((p) => p.b.slug === slug && !p.placed);
  const listedBreeds = D.breeds.filter((b) => !MERGED_BREEDS[b.slug] && (breedCounts[b.slug] || b.guide.length) && !(HOLD_BREEDS.has(b.slug) && !forSale(b.slug)));
  const breedName = (b) => listedBreeds.some((x) => x.slug === b.slug) ? `<a href="${pageFor.breed(b.slug)}" style="color:inherit">${esc(b.name)}</a>` : esc(b.name);
  const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
  const stateName = (s) => { const t = String(s || '').trim(); return STATES[t.toUpperCase()] || (Object.values(STATES).includes(t) ? t : null); };
  const stateOf = (b) => (realBreeder(b) ? stateName(b.state) : null);
  const statesListed = [...new Set(D.puppies.map((p) => stateOf(p.br)).filter(Boolean))].sort();
  // Search review 2026-12-10: before this, no page linked to a "puppies for sale in <state>" page
  // except its own breeders page, and Google never showed the Indiana page for Indiana searches.
  // The home page, the puppies page, and every breeder and puppy page in a listed state now link
  // to it with the state's name in the link. States follow Alex's order (2026-11-22), then A to Z.
  const STATE_ORDER = ['Indiana', 'Illinois', 'Ohio', 'Michigan', 'California', 'Florida'];
  const stateRank = (s) => { const i = STATE_ORDER.indexOf(s); return i < 0 ? STATE_ORDER.length : i; };
  const statesInOrder = [...statesListed].sort((a, c) => stateRank(a) - stateRank(c) || a.localeCompare(c));
  const pcListings = D.puppies.map((p) => ({
    slug: p.slug, name: `${p.name} - ${p.b.name}`, price: p.price, in_stock: !p.placed, listed: p.published_at || null,
    birthdate: longDate(p.l.born_on), ready_date: longDate(p.l.ready_on), deposit: p.deposit,
    mom_weight: p.l.mom_weight_lb != null ? `${p.l.mom_weight_lb} lbs` : null, dad_weight: p.l.dad_weight_lb != null ? `${p.l.dad_weight_lb} lbs` : null,
    color: p.color || null, coat: p.coat || null,
    breeder_phone: p.br && p.br.phone, breeder_email: p.br && p.br.email, hypoallergenic: p.hypoallergenic, includes: p.includes,
    description: p.about.join('\n\n'), images: p.photos.map((x) => x.src),
    breeder_domain: realBreeder(p.br) ? (host(p.br.website) || `${p.br.slug}.puppyconnection`) : null,
    breeder_slug: realBreeder(p.br) ? p.br.slug : null, breeder_place: p.br ? place(p.br) : '', state: stateOf(p.br),
    puppy_name: p.name, breed: p.b.name, litter: p.mates > 1 ? p.litter : null, status: p.placed ? 'adopted' : p.availability,
    breeder_name: realBreeder(p.br) ? p.br.name : null, breeder_url: p.breeder_url, breeder_url_tier: p.breeder_url ? (ownPage(p) ? 'puppy' : 'available') : null,
    lead_aspect: (p.photos[0] && p.photos[0].aspect) || 1.5,
    // The phone card's 4:5 photo, cut around the puppy rather than from the top edge. A top
    // anchor kept only the middle of a landscape photo and cut off heads (Alex, 2026-10-07).
    lead_tall: p.photos[0] && isWix(p.photos[0].src) && p.photos[0].w ? fill(p.photos[0], 480, 600) : null,
    // The desktop card's 3:2 crop around the same point. js/main.js anchored it to the top edge.
    lead_card: p.photos[0] && isWix(p.photos[0].src) && p.photos[0].w ? fill(p.photos[0], 600, 400) : null,
    lead_pos: objectPosition(p.photos[0], 600, 400), lead_pos_tall: objectPosition(p.photos[0], 480, 600),
  }));
  // A breed's saved picture, shown only while none of its puppies has a photo, so its page and its cards keep a
  // picture when its last listings are archived (Alex, 2026-10-25). The Bernese one is the photo the
  // page showed until Brady was archived that day, Wix 8d80ac_50df93ce, in img/breeds/ as 800 and
  // 1600 px WebP, with the crop it had.
  const BREED_FALLBACK = { 'bernese-mountain-dog': { file: 'img/breeds/archive/bernese-mountain-dog-brady', w: 1600, pos: '54.5% 20%' } };
  const pcBreeds = listedBreeds.map((b) => {
    const lead = breedTile(b.slug) || breedLead(b, D.puppies.filter((p) => p.b.slug === b.slug));
    return { name: b.name, slug: b.slug, live_count: breedCounts[b.slug] || 0, demo_count: breedCounts[b.slug] || 0, guide: [], photo: lead ? (isWix(lead.src) ? fill(lead, 600, 400) : lead.local ? lead.card : lead.src) : BREED_FALLBACK[b.slug] ? `${BREED_FALLBACK[b.slug].file}-800.webp` : null,
      // The phone home page shows breed cards at portrait 4:5 (Alex, 2026-10-07), cropped around the same focus point.
      photo_tall: lead && isWix(lead.src) ? fill(lead, 480, 600) : null,
      // A 400 px copy for the home page's phone grid, two across (Alex, 2026-11-01, PageSpeed).
      photo_small: lead && lead.small ? lead.small : null,
      photo_pos: lead && lead.local ? objectPosition(lead, 600, 400) : null, photo_pos_tall: lead && lead.local ? objectPosition(lead, 480, 600) : null };
  });
  // A breeder with no logo of their own keeps the one the concept took from their website, where
  // js/main.js lists it (LOGOS), with a dark card for a white mark.
  const conceptLogos = Object.fromEntries([...concept('js/main.js').matchAll(/^\s+(\w+): \{ light: (true|false) \}/gm)].map((m) => [m[1], m[2] === 'true']));
  for (const b of D.breeders.filter(realBreeder)) {
    if (!b.logo && b.slug in conceptLogos && fs.existsSync(path.join(T, `img/breeders/${b.slug}.webp`))) {
      b.logo = { src: `img/breeders/${b.slug}.webp`, card: `img/breeders/${b.slug}.webp`, dark: conceptLogos[b.slug] };
    }
  }
  const initials = (name) => String(name).replace(/[^A-Za-z ]/g, '').split(/\s+/).filter((w) => w && !/^(and|of|the)$/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  // The home page's breeder cards: a logo, else the photo on their breeder card, else initials.
  const breederTiles = {};
  for (const b of D.breeders.filter(realBreeder)) {
    const open = D.puppies.filter((p) => p.br === b && !p.placed);
    if (!open.length) continue;
    const t = { place: place(b) || host(b.website) || '', initials: initials(b.name) };
    const ph = breederCardPhoto(b.slug, D.puppies.filter((p) => p.br === b));
    if (b.logo && !NOT_A_LOGO.test(b.logo.src + b.logo.card)) {
      t.img = b.logo.card; t.logo = true;
      if (LOGO_FILL[b.slug] || b.logo.dark) t.fill = LOGO_FILL[b.slug] || 'var(--ink)';
    } else if (ph) {
      t.img = ph.local ? ph.card : isWix(ph.src) ? fill(ph, 240, 240) : /^media\/[\w-]+$/.test(ph.src) ? `${ph.src}/card` : ph.src;
      if (!isWix(ph.src)) t.pos = objectPosition(ph, 240, 240);
    }
    breederTiles[b.slug] = t;
  }
  const dataJs = `// Written by app/build/generate.mjs from data/*.json. Do not edit.\nwindow.PC_LISTINGS=${JSON.stringify(pcListings)};\nwindow.PC_BREEDS=${JSON.stringify(pcBreeds)};\nwindow.PC_BREEDERS=[];\nwindow.PC_STATES=${JSON.stringify(statesInOrder)};\nwindow.PC_BREEDER_TILES=${JSON.stringify(breederTiles)};\n`;
  fs.writeFileSync(path.join(out, 'data/data.js'), dataJs);
  const dataV = hash(dataJs);

  // ---- page assembly
  const pages = [];
  const social = (title, desc, url, image) => [
    `<link rel="canonical" href="${url}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Puppy Connection">',
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:image" content="${esc(image || `${base}img/brand/og-card.jpg`)}">`,
    ...(image ? [] : ['<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">']),
    '<meta name="twitter:card" content="summary_large_image">',
  ].join('\n');
  const crumbs = (trail) => `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [['Home', base], ...trail].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
  })}</script>`;
  const fonts = [
    ...(onWix ? ['<link rel="preconnect" href="https://static.wixstatic.com" crossorigin>'] : []),
    // The fonts are this site's own files in fonts/, named in css/style.css (Alex, 2026-11-01). They are not
    // preloaded, because a preload queued them ahead of the hero photo and put about 0.75 s on its load.
    `<link rel="stylesheet" href="css/style.css?v=${cssV}">`,
  ].join('\n');
  const absolute = (src) => (!src ? null : /^https?:/.test(src) ? src : base + src);

  // Photos each page shows, by page, for the sitemap's image entries (SEO plan P15). Google Images
  // answers searches such as "havanese puppy", and the generator owns the sitemap.
  const pageImages = {};
  const imageUrl = (ph) => (!ph ? null : isWix(ph.src) ? wixFit(ph.src, 1200, 1200) : absolute(ph.src));

  // Workplan A8. Pages kept out of the sitemap and marked noindex, such as a puppy adopted more
  // than adopted_index_days ago. The page stays up so its litter can still be seen.
  const unlisted = new Set();
  // What a page's calendar wording stands for, for its fingerprint (build/page-dates.mjs).
  const pageFacts = {};
  // A page whose content follows the calendar gives what stands for it instead.
  const pageStamps = {};
  function write(file, { title, desc, body, trail, current, image, scripts = 'pages', ld = [], images = [], noindex = false, facts = '', stamp = '' }) {
    if (stamp) pageStamps[file] = stamp;
    if (facts) pageFacts[file] = facts;
    const url = file === 'index.html' ? base : base + file;
    if (noindex) unlisted.add(file);
    let h = hdr;
    if (current) h = h.replace(`href="${current}"`, `href="${current}" aria-current="page"`);
    const tail = scripts === 'data'
      ? `<script src="data/data.js?v=${dataV}"></script>\n<script src="js/main.js?v=${mainV}"></script>\n`
      : `<script src="js/main.js?v=${mainV}"></script>\n<script src="js/pages.js?v=${pagesV}"></script>\n`;
    const extra = ld.map((o) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o })}</script>\n`).join('');
    const head = noindex && indexable ? `${headBase}<meta name="robots" content="noindex, follow">
` : headBase;
    title = fitTitle(title);
    const htmlOut = `${head}<title>${esc(title)}</title>\n<meta name="description" content="${esc(desc)}">\n${social(title, desc, url, image)}\n`
      + `${trail ? `${crumbs(trail)}\n` : ''}${extra}${fonts}\n</head>\n<body>\n\n${h}${body}\n\n${ftr}\n${tail}</body>\n</html>\n`;
    fs.writeFileSync(path.join(out, file), htmlOut);
    pages.push(file);
    const imgs = [...new Set(images.filter(Boolean))];
    if (imgs.length) pageImages[url] = imgs;
  }

  // The place a page may name. Breeders list from more than Indiana as the directory grows (Alex,
  // 2026-10-07), so a breed page names a state only when every breeder listing that breed has
  // the same state on record, and names none otherwise.
  const sharedState = (list) => {
    const states = new Set(list.map((p) => (realBreeder(p.br) ? stateName(p.br.state) : null)));
    return states.size === 1 && !states.has(null) ? [...states][0] : null;
  };
  // Two page tests approved by Alex on 2026-12-31 (hs-seo-data, puppyconnection/experiments, e11 and e12). They start
  // with the first build on this day in Indiana, after the 2027-02-11 breed page reading. Move the day here to hold them.
  const breedTestsOn = indianaDate(now) >= BREED_TESTS_FROM;
  // Test two (e12): a breed whose puppies are in exactly two states names both, the one with more puppies first.
  const twoStates = (list) => {
    const n = {};
    for (const p of list) { const s = realBreeder(p.br) ? stateName(p.br.state) : null; if (!s) return null; n[s] = (n[s] || 0) + 1; }
    const names = Object.keys(n).sort((a, c) => n[c] - n[a] || a.localeCompare(c));
    return breedTestsOn && names.length === 2 ? names.join(' and ') : null;
  };
  // Test one (e11): the home page and the Indiana puppies page link these breed pages by the words buyers search, each only
  // while it has an available puppy and its title names Indiana.
  const indianaBreedLinks = () => {
    if (!breedTestsOn) return '';
    const links = INDIANA_LINK_BREEDS.map((slug) => {
      const b = D.breeds.find((x) => x.slug === slug);
      const open = D.puppies.filter((p) => p.b.slug === slug && !p.placed);
      const hl = HIGHLIGHTS[slug];
      return b && open.length && sharedState(open) === 'Indiana' ? `<a href="${pageFor.breed(slug)}">${esc((hl && hl.searched) || b.name)} puppies in Indiana</a>` : '';
    }).filter(Boolean);
    return links.length ? `See ${andList(links)}.` : '';
  };
  const priceRange = (list) => {
    const v = list.map((p) => p.price).filter((x) => x != null && x > 0);
    if (!v.length) return '';
    const lo = Math.min(...v), hi = Math.max(...v);
    return lo === hi ? `, priced at ${money(lo)}` : `, priced ${money(lo)} to ${money(hi)}`;
  };
  const priceSpan = (list) => {
    const v = list.map((p) => p.price).filter((x) => x != null && x > 0);
    if (!v.length) return '';
    const lo = Math.min(...v), hi = Math.max(...v);
    return lo === hi ? money(lo) : `${money(lo)} to ${money(hi)}`;
  };
  // Whole dollars for a search description, rounded up so no price reads lower than the listing's own (Alex, 2026-12-28).
  const wholePrices = (list) => {
    const v = list.map((p) => p.price).filter((x) => x != null && x > 0).map(Math.ceil);
    if (!v.length) return '';
    const lo = Math.min(...v), hi = Math.max(...v);
    return lo === hi ? `, priced at ${money(lo)}` : `, priced ${money(lo)} to ${money(hi)}`;
  };
  // A guide's description can open with {{listed_prices}}, the whole-dollar prices of the puppies listed now, so the
  // search result answers a price question and follows the listings (Alex, 2026-12-28). It drops out when none are listed.
  const guideDescription = (g, b, open) => {
    const prices = wholePrices(open);
    const text = g.description.replace(/\{\{listed_prices\}\}/g, prices ? `${b.name} puppies here are${prices.slice(1)}.` : '').replace(/\s+/g, ' ').trim();
    if (text.includes('{{') || text.length > 158) throw new Error(`guides: ${g.file} description is ${text.length} characters or holds an unknown figure: ${text}`);
    return text;
  };
  // Breeds whose search description opens with the breeders and shows whole-dollar prices, approved for the
  // English Bulldog first (Alex, 2026-12-28).
  const BREEDERS_FIRST = new Set(['english-bulldog']);
  const breedersFirst = (b, open, by, where) => {
    const one = by.length === 1;
    return `${one ? 'A small family breeder' : 'Small family breeders'}${where ? ` in ${where}` : ''} ${one ? 'has' : 'have'} ${open.length === 1 ? `one ${b.name} puppy` : `${b.name} puppies`} for sale${wholePrices(open)}.`;
  };
  const span = (vals, unit = '') => {
    const v = vals.filter((x) => x != null && x > 0);
    if (!v.length) return '';
    const lo = Math.min(...v), hi = Math.max(...v), f = (n) => (unit ? `${n}` : money(n));
    return lo === hi ? `${f(lo)}${unit}` : `${f(lo)} to ${f(hi)}${unit}`;
  };
  // The listing figures a breed guide can carry (keyword research 2026-10-07: families search a
  // breed's price, size and what comes home with it). Guides are written in the admin, where
  // {{count}}, {{price_range}}, {{deposit_range}}, {{includes}} and {{parent_weights}} stand for
  // a sentence computed from the breed's listings, so no price is ever typed into copy and each
  // figure follows the listings on every publish. An empty figure drops out of its paragraph.
  const guideTokens = (b, pups) => {
    const open = pups.filter((p) => !p.placed);
    const pool = open.length ? open : pups;
    const now = open.length ? 'listed on Puppy Connection right now' : 'listed on Puppy Connection recently';
    const n = open.length;
    const price = priceSpan(pool), deposit = span(pool.map((p) => p.deposit));
    const has = (...w) => pool.filter((p) => { const t = p.includes.join(' ').toLowerCase(); return w.some((x) => t.includes(x)); }).length;
    const inc = [['a vet exam', has('examination', 'vet exam')], ['a microchip', has('microchip')], ['a health record', has('health record')], ['AKC registration', has('akc regist')], ['a written health guarantee', has('guarantee')]].filter((x) => x[1]);
    const moms = span(pool.map((p) => p.l.mom_weight_lb), ' pounds'), dads = span(pool.map((p) => p.l.dad_weight_lb), ' pounds');
    return {
      count: n ? `${b.name} puppies are listed on Puppy Connection right now.` : `No ${b.name} puppies are listed right now, and new litters appear here as breeders add them.`,
      price_range: price ? `${b.name} puppies ${now} are priced ${price.includes(' to ') ? 'from' : 'at'} ${price}.` : '',
      deposit_range: deposit ? `Breeders who take a deposit ask ${deposit} to hold a puppy.` : '',
      includes: inc.length && pool.length ? includesLine(pool.length, inc) : '',
      colors_listed: (() => { const c = [...new Set(open.map((p) => p.color).filter(Boolean).map((x) => x.trim()))]; return c.length ? `${b.name} colors listed on Puppy Connection right now include ${andList(c.slice(0, 8).map((x) => x.toLowerCase()))}.` : ''; })(),
      parent_weights: moms || dads ? `Where breeders have given the parents' adult weights, ${[moms && `the mothers weigh ${moms}`, dads && `the fathers weigh ${dads}`].filter(Boolean).join(' and ')}.` : '',
    };
  };
  // "Every puppy here comes with a vet exam and a microchip, and some come with AKC registration." No totals (Alex, 2026-12-25).
  const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const includesLine = (n, inc) => {
    const all = inc.filter(([, c]) => c === n).map(([w]) => w), some = inc.filter(([, c]) => c < n);
    const parts = [];
    if (all.length) parts.push(n === 1 ? `The listing here comes with ${andList(all)}` : `Every puppy here comes with ${andList(all)}`);
    const most = some.filter(([, c]) => c * 2 > n).map(([w]) => w), few = some.filter(([, c]) => c * 2 <= n).map(([w]) => w);
    const lead = (word) => (parts.length ? word.toLowerCase() : `${word} of the puppies here`);
    if (most.length) parts.push(`${lead('Most')} come with ${andList(most)}`);
    if (few.length) parts.push(`${lead('Some')} come with ${andList(few)}`);
    return `${parts.join(', and ')}. Each listing says what that puppy goes home with.`;
  };
  // A highlight can carry the listing figures a guide does, such as {{parent_weights}}, so a cross with no
  // standard gives a grown size from its own listed parents (Alex, 2026-12-20, page-map item 10). An empty
  // figure drops out and the rest of the sentence stands.
  const fillHighlight = (text, b) => (/\{\{\w+\}\}/.test(text)
    ? (() => { const tk = guideTokens(b, D.puppies.filter((p) => p.b.slug === b.slug)); return String(text).replace(/\{\{(\w+)\}\}/g, (m, k) => (k in tk ? tk[k] : m)).replace(/\s+/g, ' ').trim(); })()
    : text);
  // A guide paragraph that starts with "## " is a section heading. Everything else is a paragraph.
  const guideHtml = (paragraphs, tokens) => paragraphs.map((t) => {
    const filled = String(t).replace(/\{\{(\w+)\}\}/g, (m, k) => (k in tokens ? tokens[k] : m)).replace(/\s+/g, ' ').trim();
    if (!filled) return '';
    const h = filled.match(/^##\s+(.+)$/);
    return h ? `<h2>${esc(h[1])}</h2>` : `<p>${esc(filled)}</p>`;
  }).join('');
  // Pages that name each other because families compare them (the Munchkin page keeps its own
  // name and never calls itself Mini, per the 2026-09-28 keyword plan, but points to the Mini page).
  const SEE_ALSO = { 'munchkin-bernedoodle': ['mini-bernedoodle'], 'mini-bernedoodle': ['munchkin-bernedoodle'] };
  // Breeds whose main picture is one of Amber's photos (img/amber/) instead of a listed puppy, in the
  // same slot and crop, with no caption because the photo is not of a listed puppy (Alex, 2026-10-25).
  // The Miniature Schnauzer used photo 4 here until Alex chose its breed photo (CHOSEN_BREED_PHOTO, 2026-10-30).
  const BREED_PHOTO = {};
  const fallbackImg = (b, sizes) => {
    const f = BREED_FALLBACK[b.slug];
    return `<picture><source media="(max-width:940px)" srcset="${BLANK_GIF}"><img src="${f.file}-1600.webp" srcset="${f.file}-800.webp 800w, ${f.file}-1600.webp ${f.w}w" sizes="${sizes}" style="object-position:${f.pos}" alt="${esc(b.name)}" decoding="async"></picture>`;
  };

  // A sentence of links, "A, B and C", for links inside body copy (SEO plan P13).
  const linkList = (items) => {
    const a = items.map(([href, name]) => `<a href="${href}">${esc(name)}</a>`);
    return a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  };

  // A card, as js/main.js draws it, so a static grid and a rendered one look the same.
  let cardN = 0;
  function card(p) {
    const eager = cardN++ < 2;
    const lead = p.photos[0];
    const tall = ((lead && lead.aspect) || 9) < 1.2;
    const label = p.placed ? 'Adopted' : p.availability === 'pending' ? 'Pending' : '';
    return `<a class="card${p.placed ? ' is-sold' : ''}" href="${pageFor.puppy(p.slug)}">`
      + `<div class="card-media${tall ? ' is-whole' : ''}"${tall && lead ? ` style="--fill:${esc(fillUrl(lead))}"` : ''}>`
      + (lead ? `<img ${tall ? `src="${esc(fit(lead, 600, 400))}"${objectPosition(lead, 480, 600) ? ` style="--pos-tall:${objectPosition(lead, 480, 600)}"` : ''}` : fillAttrs(lead, 600, 400).replace(/ style="([^"]*)"$/, (m, st) => { const t = objectPosition(lead, 480, 600); return ` style="${st}${t ? `;--pos-tall:${t}` : ''}"`; })} alt="${esc(p.name)}, ${esc(p.b.name)}" ${eager ? 'decoding="async"' : 'loading="lazy" decoding="async"'} width="600" height="400">` : '')
      + (label ? `<span class="tag ${p.placed ? 'tag-sold' : 'tag-pending'}">${label}</span>` : '')
      + (p.mates > 1 ? `<span class="tag tag-litter">Litter of ${p.mates}</span>` : '')
      + `</div><div class="card-body"><div class="card-name">${esc(p.name)}</div><div class="card-breed">${esc(p.b.name)}</div>`
      + `<div class="card-foot"><span class="price">${money(p.price)}</span><span class="card-ready"${p.l.ready_on && !p.placed ? ` data-ready="${esc(String(p.l.ready_on).slice(0, 10))}"${dayNumber(p.l.born_on) != null ? ` data-born="${esc(String(p.l.born_on).slice(0, 10))}"` : ''}>${esc(readyLabel(p.l.ready_on, buildNow, p.l.born_on))}` : '>'}</span></div></div></a>`;
  }
  // One photo in the puppy page's frame. A square or portrait photo stays whole over a blurred fill of
  // itself, as the cards do (Alex, 2026-11-01), and the fill of a later photo loads with that photo.
  // The first photo is a plain src with high priority so it starts with the page, and the later ones wait for the
  // script (PAGES_JS), which loads each just before it shows. Both name the phone copy beside the full one, so a
  // phone downloads the 640 px card (about a fifth of the bytes) where that is sharp enough (Alex, 2026-11-22: the
  // main photo took 10.8 s on a throttled phone, behind the 1,600 px copies of photos not yet on screen).
  // The thumbnails under it are the 320 px copies and take data-src and PAGES_JS gives them
  // src once the main photo is in.
  function slide(ph, i, p) {
    const whole = ((ph && ph.aspect) || 9) < 1.2;
    const url = esc(fillUrl(ph, true));
    const alt = `${esc(p.name)}, ${esc(p.b.name)} puppy${p.photos.length > 1 ? `, photo ${i + 1} of ${p.photos.length}` : ''}`;
    const r = slideSources(ph);
    const pick = r.srcset ? (i === 0 ? ` srcset="${esc(r.srcset)}" sizes="${r.sizes}"` : ` data-srcset="${esc(r.srcset)}" sizes="${r.sizes}"`) : '';
    // data-large is the copy the enlarged view shows (PAGES_JS), the breeder's 1,600 px upload or Wix at that size.
    return `<div class="slide${i === 0 ? ' is-on' : ''}${whole ? ' is-whole' : ''}"${whole ? (i === 0 ? ` style="--fill:${url}"` : ` data-fill="${url}"`) : ''}${i === 0 ? '' : ' aria-hidden="true"'} data-large="${esc(fit(ph, 1600, 1600))}">`
      + `<img ${i === 0 ? 'src' : 'data-src'}="${esc(r.src)}"${pick} alt="${alt}" width="1200" height="800" decoding="async"${i === 0 ? ' fetchpriority="high" elementtiming="main-photo"' : ''}></div>`;
  }
  // eager: false for a grid that sits below the fold, such as a puppy page's littermates, so its first two cards do not
  // compete with the main photo on a phone (Alex, 2026-11-22).
  const grid = (list, empty, cls = 'grid grid-4 two-up', eager = true) => { cardN = eager ? 0 : 2; return list.length ? `<div class="${cls}">${list.map(card).join('')}</div>` : `<p class="empty">${empty}</p>`; };
  // js/main.js's own fairOrder, so a page as built and as painted agree on the day it is built. On a later day the
  // script moves a state page's cards into that day's order, from the data-fair on each card.
  const fairJs = ['breeders-for-day', 'fair-order'].map((k) => {
    const m = concept('js/main.js').match(new RegExp(`/\\*${k}\\*/([\\s\\S]*?)/\\*end-${k}\\*/`));
    if (!m) throw new Error(`generate.mjs: js/main.js no longer has the ${k} function`);
    return m[1];
  }).join('\n');
  const { fairOrder, indianaDay: fairDayOf } = new Function(`${fairJs}\nreturn { fairOrder, indianaDay };`)();
  const fairDay = fairDayOf(new Date(buildNow));
  const listingOf = new Map(pcListings.map((l) => [l.slug, l]));
  const fairPuppies = (list) => { const of = new Map(list.map((p) => [p.slug, p])); return fairOrder(list.map((p) => listingOf.get(p.slug)), fairDay).map((l) => of.get(l.slug)); };
  // A page read on a later day than it was built draws its cards in a new order. Until js/main.js has done that the
  // cards stay out of the layout, so a phone never downloads the photos of the old first screens as well as the new
  // ones (performance audit 2026-12-29). They show anyway after 4 seconds if the script never runs.
  const staleDay = `<script>(function(d){if(Math.round(Date.parse(new Date().toLocaleDateString('en-CA',{timeZone:'America/Indiana/Indianapolis'}))/864e5)===${fairDay})return;var c=d.documentElement.classList;c.add('fair-stale');setTimeout(function(){c.remove('fair-stale')},4000)})(document)</script>`;
  const fairGrid = (list, empty) => {
    if (!list.length) return grid(list, empty);
    cardN = 2;
    return `${staleDay}<div class="grid grid-4 two-up" data-more="20" data-daily="all" data-fair-day="${fairDay}">${fairPuppies(list).map((p) => {
      const l = listingOf.get(p.slug);
      return card(p).replace('<a class="card', `<a data-fair="${esc([l.slug, l.breeder_slug || '', l.breed, l.status, l.listed || ''].join('|'))}" class="card`);
    }).join('')}</div>`;
  };
  const paras = (list) => list.map((t) => `<p>${esc(t)}</p>`).join('');
  const tel = (s) => String(s).replace(/[^\d+]/g, '');
  // An email address may break only after its @, so a long one fits a phone row without splitting mid-word.
  const mailBreak = (s) => esc(s).replace('@', '@<wbr>');

  // ---- breed guides (build/guides.mjs). Only published guides for a breed that is listed.
  const GUIDES = loadGuides(guides).filter((g) => g.published && listedBreeds.some((b) => b.slug === g.breed));
  const guidesFor = (slug) => GUIDES.filter((g) => g.breed === slug);
  const HIGHLIGHTS = loadHighlights(highlights);
  const guideList = (slug, cls = 'guide-list') => `<ul class="${cls}">${guidesFor(slug).map((g) => `<li><a href="${pageFor.guide(g.slug)}">${esc(g.question)}</a></li>`).join('')}</ul>`;
  // The 2026-09-28 one-page guide drafts in breeds.guide (migration 0008) are off the breed pages
  // since the guide pages landed (D3, Alex 2026-10-17): the four highlights carry the folded
  // topics, and each topic with real search demand has its own guide page.
  // The footer's Browse list names the city pages, starting with Fort Wayne, so it can grow into a "Puppies near" list
  // (Alex, 2026-12-18, from the review of Luke's report).
  const FOOTER_BREEDS = '<li><a href="breeds.html">Breeds</a></li>';
  // States whose page is made of puppies a drive away, with the states those puppies come from, nearest first. Ohio came
  // first (Alex, 2027-01-01), then Wisconsin and Kentucky the same day, so each page can be read on its own in Search Console.
  const NEAR_FROM = { Ohio: ['Indiana', 'Michigan'], Kentucky: ['Indiana', 'Illinois'], Wisconsin: ['Illinois', 'Indiana'] };
  const nearPage = (S) => D.puppies.some((p) => !p.placed && ['Indiana', S].includes(stateOf(p.br)));
  const FOOTER_CITIES = '<li><a href="puppies-for-sale-near-fort-wayne-indiana.html">Puppies near Fort Wayne</a></li>'
    // Joins on January 19, 2027, because the footer is on the three pages in the search test read the day before.
    + (buildNow >= Date.parse('2027-01-19') ? Object.keys(NEAR_FROM).filter(nearPage).map((S) => `<li><a href="puppies-for-sale-in-${S.toLowerCase()}.html">Puppies near ${S}</a></li>`).join('') : '');
  // The New arrivals page (Alex, 2026-12-27). It sits in the footer only until the January 18, 2027 search reading,
  // because the menu and the home page are under test until then.
  const FOOTER_NEW = '<li><a href="new-puppies.html">New arrivals</a></li>';
  ftr = ftr.replace(FOOTER_BREEDS, FOOTER_NEW + FOOTER_BREEDS + FOOTER_CITIES);
  if (GUIDES.length) {
    const hubItem = '<li><a href="guides.html">Breed guides</a></li>';
    const breedsItem = '<li><a href="breeds.html">Breeds</a></li>';
    if (ftr.includes(breedsItem)) ftr = ftr.replace(breedsItem, breedsItem + hubItem);
  }

  // ---- state helpers, used by the puppy, breeder, state and concept pages
  const stateSlug = (s) => s.toLowerCase().replace(/[^a-z]+/g, '-');
  pageFor.statePuppies = (s) => `puppies-for-sale-in-${stateSlug(s)}.html`;
  pageFor.stateBreeders = (s) => `dog-breeders-in-${stateSlug(s)}.html`;
  pageFor.nearFortWayne = 'puppies-for-sale-near-fort-wayne-indiana.html';
  const listedStateOf = (b) => { const S = stateOf(b); return S && statesListed.includes(S) ? S : null; };
  // A drop-down of plain links, all states and each state, under the opening of every state page, so a family can step
  // back or across, and it looks like the State filter on the Puppies page (Alex, 2026-12-29). It opens without a script.
  const statePick = (kind, S = null) => {
    // Ohio's page is made of puppies a drive away when nobody there lists one, so the puppies menu names it too (Alex, 2027-01-01). The Indiana page is in a search test read on January 18, so its menu waits.
    // Kentucky and Wisconsin join the Puppies page's own menu that day too, for the same test, and show on the other state pages now.
    const tested = buildNow < Date.parse('2027-01-19');
    const near = kind === 'puppies' && !(S === 'Indiana' && tested) && statesInOrder.includes('Indiana') ? Object.keys(NEAR_FROM).filter((x) => !statesInOrder.includes(x) && (x === 'Ohio' || S || !tested)) : [];
    const named = [...statesInOrder, ...near];
    const states = S && !named.includes(S) ? [...named, S] : named;
    if (!states.length) return '';
    const [all, to] = kind === 'breeders' ? ['breeders.html', pageFor.stateBreeders] : ['puppies.html', pageFor.statePuppies];
    const link = (href, label, on) => `<li><a href="${href}"${on ? ' aria-current="page"' : ''}>${esc(label)}</a></li>`;
    return `<div class="state-pick" role="navigation" aria-label="${kind === 'breeders' ? 'Breeders' : 'Puppies'} by state"><details><summary class="ft">${S ? `State: ${esc(S)}` : 'Puppies by state'}<svg class="chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></summary><ul>${link(all, 'All states', false)}${states.map((x) => link(to(x), x, x === S)).join('')}</ul></details></div>`;
  };
  const topRow = (S) => `<div class="top-row">${statePick('puppies', S)}<a class="btn btn-primary" href="#within-a-drive">Drive times and delivery</a></div>`;
  const stateLinksLine = (lead) => (statesInOrder.length
    ? `${lead} ${andList(statesInOrder.map((S) => `<a href="${pageFor.statePuppies(S)}">${esc(S)}</a>`))}.` : '');

  // ---- puppies
  const breedersShown = D.breeders.filter(realBreeder);
  // Alex, 2026-10-31. A breeder with no puppy on offer leaves the breeder lists, the state pages and the other
  // breeders on each breeder page, and comes back when they list again. Their own page stays at its address.
  const breedersListing = breedersShown.filter((b) => D.puppies.some((p) => p.br === b && !p.placed));
  // A breeder's hypoallergenic tag stays in the breeder's own words, and links to the low-shedding guide, which
  // explains what the word means for a puppy (Alex, 2026-11-11: let breeders say it the way families understand it).
  const hypoGuide = loadTopics(topics).some((t) => t.published && t.slug === 'low-shedding-puppies');
  const MORE_CARDS = 8;
  const adoptedMore = (p, b, mates) => {
    const live = (x) => !x.placed && x.availability === 'available' && x.photos.length;
    const seen = new Set();
    const take = (xs) => xs.filter((x) => live(x) && !seen.has(x.slug)).map((x) => (seen.add(x.slug), x));
    const own = [...take(mates),
      ...take(b ? D.puppies.filter((x) => x.br === b && x.b.slug === p.b.slug).sort(byStanding) : []),
      ...take(b ? D.puppies.filter((x) => x.br === b).sort(byStanding) : [])].slice(0, MORE_CARDS);
    const home = b ? stateOf(b) : null;
    const others = take(D.puppies.filter((x) => x.br !== b && x.b.slug === p.b.slug)
      .sort((x, y) => (home ? (stateOf(y.br) === home) - (stateOf(x.br) === home) : 0) || byStanding(x, y)))
      .slice(0, MORE_CARDS - own.length);
    // No puppy of this breed is listed anywhere: the newest puppies in the breeder's state, or anywhere.
    if (!own.length && !others.length) {
      const inState = home ? take(D.puppies.filter((x) => stateOf(x.br) === home).sort(byStanding)).slice(0, MORE_CARDS) : [];
      const near = inState.length ? inState : take(D.puppies.slice().sort(byStanding)).slice(0, MORE_CARDS);
      const S = inState.length ? listedStateOf(b) : null;
      return { list: near, eyebrow: `${p.name} has gone home`, title: S ? `Puppies available in ${S}` : 'Puppies available now',
        link: S ? pageFor.statePuppies(S) : 'puppies.html', linkText: S ? `All puppies in ${S}` : 'All puppies' };
    }
    const name = b ? b.name : 'this breeder';
    // The page's own breed, so a merged breed's puppy points at the page it now sits on by that page's name.
    const pb = D.breedBy[p.b.slug] || p.b;
    const title = !others.length ? `More puppies from ${name}`
      : !own.length ? `Available ${pb.name} puppies`
      : `More from ${name} and other ${pb.name} breeders`;
    const toBreed = listedBreeds.some((x) => x.slug === p.b.slug) || !b;
    return { list: [...own, ...others], eyebrow: `${p.name} has gone home`, title,
      link: toBreed ? pageFor.breed(p.b.slug) : pageFor.breeder(b.slug), linkText: toBreed ? `All ${pb.name} puppies` : `All puppies from ${b.name}` };
  };
  for (const p of D.allPuppies) {
    const b = realBreeder(p.br) ? p.br : null;
    const mates = D.allPuppies.filter((x) => x.litter === p.litter && x.slug !== p.slug).sort(byStanding);
    // An adopted puppy's page leads on to puppies a family can still ask about (Alex, 2026-12-12): its
    // available littermates, then the breeder's other puppies, then the same breed from other breeders in
    // the breeder's state and then elsewhere, up to MORE_CARDS. The breeder's own fill the row first.
    // Its adopted littermates follow in their own section.
    const more = p.placed ? adoptedMore(p, b, mates) : { list: [] };
    const shownMates = p.placed ? mates.filter((x) => x.placed) : mates;
    const facts = [['Breed', p.b.name], ['Sex', p.sex ? p.sex[0].toUpperCase() + p.sex.slice(1) : null], ['Color', p.color], ['Coat type', p.coat],
      ['Born', longDate(p.l.born_on)], ['Ready to go home', p.placed || readyHolds(p.l, buildNow) ? longDate(p.l.ready_on) : null], ['Deposit', p.deposit ? money(p.deposit) : null],
      ['Mother', parentFact(p.l.mom, p.l.mom_weight_lb)], ['Father', parentFact(p.l.dad, p.l.dad_weight_lb)],
      ['Coat', p.hypoallergenic ? 'Hypoallergenic' : null, p.hypoallergenic && hypoGuide ? '<a href="guide-low-shedding-puppies.html">Hypoallergenic</a>' : null], ['Registration', p.registry], ['Markings', p.markings]].filter((f) => f[1]);
    // Workplan A3. The health details the breeder wrote, each optional, in one block.
    const health = [['Health', p.health], ['Vaccinations', p.vaccinations], ['Deworming', p.deworming], ['Breeder disclosures', p.disclosures]]
      .filter((h) => h[1] && h[1].length);
    const videos = (p.videos || []).filter((v) => v.iframe);
    // Amber, 2026-11-27. The player opens only when Watch is pressed, so it starts at once, with its cover frame.
    const videoSrc = (v) => `${v.iframe}?autoplay=true${v.poster ? `&poster=${encodeURIComponent(v.poster)}` : ''}`;
    // Workplan A19 and A20. Both saved parents, and the documents the breeder chose to show families.
    const parents = [['Mother', p.l.mom, p.l.mom_weight_lb], ['Father', p.l.dad, p.l.dad_weight_lb]].filter((x) => x[1]);
    // migrations/0105. The kennel's health guarantee, when the breeder shows it to families, comes first.
    const docs = [...(b && b.guarantee ? [{ title: `${b.name} health guarantee`, kind: 'Health guarantee', src: b.guarantee.src, pdf: b.guarantee.pdf }] : []), ...(p.documents || [])];
    // The buttons under the price (Alex, 2026-10-11): the puppy's own page on the breeder's site
    // when there is one, otherwise their listings page, and a jump to the contact details.
    // No name in it, since the name is the page's heading just above (Alex, 2026-12-30).
    const outLabel = ownPage(p) ? "See on the breeder's website" : "See the breeder's available puppies";
    // Links from a puppy page go out from a paid listing, so they carry rel="sponsored" as Google asks for paid placements (Alex, 2026-12-14). The breeder profile's website link stays a plain link, because the profile itself is free.
    // A breeder who takes an application first gets that as the main button, and nothing here takes a payment.
    // Their own site takes the family on to the puppy's page to pay the deposit (Alex, 2026-12-29).
    const applyBtn = p.apply_url && !p.placed ? `<a class="btn btn-primary puppy-out" data-k="apply" href="${esc(p.apply_url)}" target="_blank" rel="sponsored noopener">Apply for ${esc(p.name)}</a>` : '';
    const outBtn = applyBtn + (p.breeder_url && !p.placed ? `<a class="btn ${applyBtn ? 'btn-ghost' : 'btn-primary'} puppy-out" data-k="breeder_page" href="${esc(p.breeder_url)}" target="_blank" rel="sponsored noopener">${esc(outLabel)}</a>` : '')
      // Stripe Connect (lib/connect.js). A breeder who takes payments online gets the Reserve button,
      // which replaces their own deposit link so the family sees one way to pay. No amount on the
      // button, which Stripe's own page shows with any card fee and tax (Alex, 2026-11-28).
      + (p.reserve && !p.placed ? `<a class="btn btn-gold puppy-out puppy-reserve" data-k="reserve" href="${esc(p.reserve)}">Reserve ${esc(p.name)}</a>`
        : p.deposit_url && !p.placed && !applyBtn ? `<a class="btn btn-ghost puppy-out" data-k="deposit" href="${esc(p.deposit_url)}" target="_blank" rel="sponsored noopener">Place a deposit with the breeder</a>` : '');
    const contact = [
      b && b.website ? `<li><a data-k="website" href="${esc(b.website)}" target="_blank" rel="sponsored noopener"><b>Website</b> ${esc(host(b.website))}</a></li>` : '',
      b && b.phone ? `<li><a data-k="phone" href="tel:${esc(tel(b.phone))}"><b>Call</b> ${esc(b.phone)}</a></li>` : '',
      b && b.email ? `<li><a data-k="email" href="mailto:${esc(b.email)}"><b>Email</b> ${mailBreak(b.email)}</a></li>` : '',
      b && b.facebook ? `<li><a data-k="facebook" href="${esc(b.facebook)}" target="_blank" rel="sponsored noopener"><b>Facebook</b> ${esc(b.name)}</a></li>` : '',
    ].join('');
    const lead = p.photos[0];
    const body = `<main id="detail" data-puppy="${esc(p.slug)}">\n<span id="content" tabindex="-1"></span>
<section class="band">
  <div class="wrap detail-grid">
    <div class="d-title">
      <p class="eyebrow" id="dBreed">${breedName(p.b)}</p>
      <div class="name-row"><h1 id="dName">${esc(p.name)}</h1><span class="price-side">${p.availability === 'pending' ? '<span class="tag tag-pending">Pending</span>' : ''}<span class="price${p.placed ? ' is-adopted' : ''}" id="dPrice">${p.placed ? 'Adopted' : money(p.price)}</span></span></div>
      ${p.availability === 'pending' ? '<p class="pending-note">A family is already in line for this puppy. Ask the breeder about their other puppies.</p>' : ''}
      ${outBtn || (b && !p.placed) ? `<div class="btn-row d-actions">${outBtn}${b && !p.placed ? `<a class="btn btn-ghost" href="#dBreeder">Contact the breeder</a>` : ''}</div>` : ''}
      ${p.placed ? '<p class="meta">Adopted. This puppy has gone home and stays here so its litter can be seen.</p>' : ''}
    </div>
    <div class="d-media">
      <div class="gallery-main" id="dMain">${p.photos.map((ph, i) => slide(ph, i, p)).join('')}</div>
      ${p.photos.length > 1 ? `<div class="thumb-strip">
        <button class="thumb-nav prev" type="button" aria-label="Earlier photos" hidden>&#8249;</button>
        <div class="thumbs" id="dGallery">${p.photos.map((ph, i) => `<button type="button" aria-label="Show photo ${i + 1} of ${p.photos.length}"${i === 0 ? ' aria-current="true"' : ''} data-full="${esc(fit(ph, 1200, 800))}"><img data-src="${esc(thumbSrc(ph))}"${objectPosition(ph, 160, 160) ? ` style="object-position:${objectPosition(ph, 160, 160)}"` : ''} alt="" loading="lazy" decoding="async" width="160" height="160"></button>`).join('')}</div>
        <button class="thumb-nav next" type="button" aria-label="More photos" hidden>&#8250;</button>
      </div>` : ''}
      ${videos.length ? `<button type="button" class="watch-video" aria-pressed="false" data-video="${esc(videoSrc(videos[0]))}" data-title="${esc(`Video of ${p.name}`)}"><span class="wv-main"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10 8.5v7l6-3.5z" fill="currentColor"/></svg><span>Watch ${esc(p.name)}'s video</span></span><span class="wv-sub">A little glimpse of ${p.sex === 'male' ? 'his' : p.sex === 'female' ? 'her' : 'their'} personality</span></button>` : ''}
      ${p.about.length ? `<section class="about-block"><p class="eyebrow">About this puppy</p>${paras(p.about)}</section>` : ''}
      ${(p.socialization || []).length ? `<section class="about-block puppy-social"><h2 class="eyebrow">Socialization</h2>${paras(p.socialization)}</section>` : ''}
      ${parents.length ? `<section class="about-block puppy-parents"><p class="eyebrow">${parents.length === 2 ? 'The parents' : 'Parent'}</p><div class="parent-grid">${parents.map((x) => parentCard(x[0], x[1], x[2], p.name)).join('')}</div></section>` : ''}
      ${health.length ? `<section class="about-block puppy-health"><h2 class="eyebrow">Health and care</h2>${health.map((h) => `<h3>${esc(h[0])}</h3>${paras(h[1])}`).join('')}</section>` : ''}
      ${docs.length ? `<section class="about-block puppy-docs"><p class="eyebrow">Documents from the breeder</p>${docList(docs)}</section>` : ''}
    </div>
    <div class="d-detail">
      <dl class="facts">${facts.map((f) => `<div><dt>${esc(f[0])}</dt><dd>${f[2] || esc(f[1])}</dd></div>`).join('')}</dl>
      ${p.includes.length ? `<section><p class="eyebrow">Goes home with</p><ul class="includes">${p.includes.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></section>` : ''}
      <div class="breeder-box" id="dBreeder">
        <div class="eyebrow">Raised by</div>
        <h2 class="breeder-name">${esc(b ? b.name : 'Breeder to be confirmed')}</h2>
        <p class="breeder-note seller-statement">Puppy Connection does not sell puppies. This puppy is sold by its breeder, and the sale is agreed between you and the breeder.</p>
        ${contact ? `<ul class="contact-list">${contact}</ul>` : '<p class="disclaimer">Contact details for this breeder are being confirmed.</p>'}
        ${b && (!p.placed || D.puppies.some((x) => x.br === b && !x.placed)) ? `<p style="margin:.9rem 0 0"><a href="${pageFor.breeder(b.slug)}">See all puppies from ${esc(b.name)}</a></p>` : ''}
        ${b && listedStateOf(b) ? `<p style="margin:.4rem 0 0"><a href="${pageFor.statePuppies(listedStateOf(b))}">More puppies for sale in ${esc(listedStateOf(b))}</a></p>` : ''}
        ${b ? `<p class="small" style="margin:.6rem 0 0"><a href="${esc(`${portal}/report?puppy=${encodeURIComponent(p.slug)}`)}" rel="nofollow">Report this listing</a></p>` : ''}
      </div>
      ${p.placed ? '' : DELIVERY_BAND}
      ${REWARDS_CARD}
    </div>
    ${guidesFor(p.b.slug).length ? `<div class="d-notes">
      <section class="guide-panel" aria-label="${esc(p.b.name)} guides"><p class="eyebrow">About the ${esc(p.b.name)}</p>${guideList(p.b.slug)}</section>
    </div>` : ''}
  </div>
</section>
${p.placed && more.list.length ? `<section class="band adopted-more">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">${esc(more.eyebrow)}</p><h2>${esc(more.title)}</h2></div><a class="link-more" href="${more.link}">${esc(more.linkText)}</a></div>
    ${grid(more.list, '', undefined, false)}
  </div>
</section>` : ''}
${shownMates.length ? `<section class="band band-warm">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Same litter</p><h2>${p.placed ? `${shownMates.length === 1 ? 'Littermate' : 'Littermates'} who ${shownMates.length === 1 ? 'has' : 'have'} gone home` : `${shownMates.length} ${shownMates.length === 1 ? 'littermate' : 'littermates'}`}</h2></div><a class="link-more" href="puppies.html">All puppies</a></div>
    ${grid(shownMates, '', undefined, false)}
  </div>
</section>` : ''}${alertBox('puppy', { breed: { slug: p.b.slug, name: p.b.name } })}
</main>`;
    const who = b ? ` from ${b.name}${place(b) ? ` in ${place(b)}` : ''}` : '';
    const when = p.placed ? 'Adopted.' : readyHolds(p.l, buildNow) ? `Ready to go home ${longDate(p.l.ready_on)}.` : tooYoung(p.l.born_on, buildNow) ? '' : p.l.ready_on ? `Ready to go home ${longDate(p.l.ready_on)}.` : 'Available now.';
    write(pageFor.puppy(p.slug), {
      noindex: p.litterDone || (p.placed && !!p.unlist_after && Date.parse(p.unlist_after) <= now),
      // SEO plan P11. "for sale" only while the puppy is, since an adopted puppy's page stays up.
      // "for Sale" stays unless the title would run past 70 characters (six Cavalier titles did, Ahrefs 2026-11-07).
      title: puppyTitle(p),
      desc: withTail(`${p.name} is a ${p.sex ? `${p.sex} ` : ''}${p.b.name} puppy${who}. ${when}`, 'Connect with the breeder or their designated representative.', 155),
      body, trail: [['Available puppies', `${base}puppies.html`], ...(b && listedStateOf(b) ? [[`Puppies in ${listedStateOf(b)}`, `${base}${pageFor.statePuppies(listedStateOf(b))}`]] : []), [p.name, `${base}${pageFor.puppy(p.slug)}`]], image: absolute(lead && (isWix(lead.src) ? wix(lead.src, 1200, 630) : shareSrc(lead.src))),
      // Product snippet markup (Alex, 2026-10-11). Puppy Connection is not the seller, so this
      // is not merchant listing markup: the Offer names the breeder as seller, and a puppy with
      // no price carries none, since Google requires an offer price.
      ld: p.price ? [{ '@type': 'Product', name: `${p.name}, ${p.b.name} puppy`, category: `${p.b.name} puppies`,
        image: p.photos.slice(0, 6).map(imageUrl).filter(Boolean),
        ...(p.about.length ? { description: clip(p.about.join(' '), 300) } : {}),
        offers: { '@type': 'Offer', url: `${base}${pageFor.puppy(p.slug)}`, price: p.price, priceCurrency: 'USD',
          availability: p.placed ? 'https://schema.org/SoldOut' : p.availability === 'available' ? 'https://schema.org/InStock' : 'https://schema.org/Reserved',
          ...(b ? { seller: { '@type': 'Organization', name: b.name, url: `${base}${pageFor.breeder(b.slug)}` } } : {}) } }] : [],
      images: p.photos.map(imageUrl), facts: `${p.sex || ''} ${p.b.name}${who} ${p.placed ? 'adopted' : p.l.ready_on || ''}`,
    });
  }

  // ---- breeds
  const breedCard = (b, w = 600, hh = 400) => {
    const lead = breedTile(b.slug) || breedLead(b, D.puppies.filter((p) => p.b.slug === b.slug));
    const open = D.puppies.filter((p) => p.b.slug === b.slug && !p.placed).length;
    return `<a class="card" href="${pageFor.breed(b.slug)}" data-q="${esc(`${b.name} ${BREED_NICKNAMES[b.slug] || ''}`)}"><div class="card-media">${lead ? `<img ${fillAttrs(lead, w, hh).replace(/ style="([^"]*)"$/, (m, st) => ` style="${st};--pos-tall:${objectPosition(lead, 480, 600) || '50% 50%'}"`)}${tileSet(lead, 1.5, [[`${Math.round(46 * Math.max(1, (lead.aspect || 1.5) / 0.8) / Math.max(1, (lead.aspect || 1.5) / 1.5))}vw`, '(max-width:760px)'], ['31vw', '(max-width:1100px)'], ['375px', '']])} alt="${esc(b.name)}" loading="lazy" decoding="async" width="${w}" height="${hh}">`
      : BREED_FALLBACK[b.slug] ? `<img src="${BREED_FALLBACK[b.slug].file}-800.webp" style="object-position:${BREED_FALLBACK[b.slug].pos}" alt="${esc(b.name)}" loading="lazy" decoding="async" width="${w}" height="${hh}">` : ''}</div>`
      + `<div class="card-body"><div class="card-name">${esc(b.name)}</div><div class="card-foot"><span class="card-ready">${open ? 'Available now' : 'Between litters'}</span><span class="card-ready">${guidesFor(b.slug).length ? 'Guides' : ''}</span></div></div></a>`;
  };
  // ---- the breed push (Alex, 2026-12-23): figures worked out from the live listings on every publish.
  // The typical ready age is the middle half of the listed litters, birth to ready date in whole weeks. An age
  // outside 6 to 26 weeks is left out as a likely typing slip, such as a ready date in the wrong year.
  const readyAge = (list) => {
    const litters = [...new Map(list.map((p) => [p.l.id, p.l])).values()];
    const w = litters.map((l) => (Date.parse(l.ready_on) - Date.parse(l.born_on)) / 6048e5).filter((x) => x >= 6 && x <= 26).map(Math.round).sort((a, c) => a - c);
    if (!w.length) return '';
    const at = (q) => w[Math.round((w.length - 1) * q)];
    return at(0.25) === at(0.75) ? `${at(0.25)} weeks` : `${at(0.25)} to ${at(0.75)} weeks`;
  };
  // No page gives a count of breeders or a running total of puppies (Amber and Alex, 2026-12-25), so the answers say
  // what is here in words.
  const pushFigures = (b, open, shown, by) => {
    const n = open.length, age = readyAge(shown);
    const sexes = ['male', 'female'].map((x) => open.filter((p) => p.sex === x).length);
    const per = {};
    for (const p of open) { const st = stateOf(p.br); if (st) per[st] = (per[st] || 0) + 1; }
    const states = Object.keys(per).sort((a, c) => per[c] - per[a] || a.localeCompare(c));
    const elsewhere = states.filter((s) => s !== 'Indiana');
    return {
      tokens: { ...guideTokens(b, shown),
        ready_age: age ? `The typical age for going home, across the litters listed here, is ${age}.` : '',
        sexes: sexes[0] && sexes[1] ? `Both male and female ${b.name} puppies are listed right now.` : sexes[0] + sexes[1] === n && n > 1 ? `The ${b.name} puppies listed right now are all ${sexes[0] ? 'male' : 'female'}.` : '',
        in_indiana: per.Indiana ? `Indiana breeders have ${b.name} puppies listed on Puppy Connection right now${elsewhere.length ? `, and more come from ${andList(elsewhere)}` : ''}.`
          : `No ${b.name} puppies are listed by Indiana breeders right now${elsewhere.length ? `, and the ones here come from ${andList(elsewhere)}` : ''}.` },
      age,
    };
  };
  const LINK = /\[([^\]]+)\]\(([a-z0-9-]+\.html)\)/g;
  // A guide can be unpublished and a state page goes when its last breeder does, so a sentence linking a page
  // this build does not write drops out. A broken link would fail site-checks and stop the publish.
  // A breed page goes too when nobody lists the breed and it has no guide text (2026-12-28).
  const TOPIC_FILES = loadTopics(topics).filter((t) => t.published).map((t) => pageFor.guide(t.slug));
  const linkBuilt = (file) => (/^guide-/.test(file) ? GUIDES.some((g) => pageFor.guide(g.slug) === file) || TOPIC_FILES.includes(file)
    : /^breed-/.test(file) ? listedBreeds.some((b) => pageFor.breed(b.slug) === file)
    : /^puppies-for-sale-in-/.test(file) ? statesListed.some((st) => pageFor.statePuppies(st) === file) : true);
  const pushFill = (t, tokens) => String(t).replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!(k in tokens)) throw new Error(`breed page: unknown figure ${m}`);
    return tokens[k];
  }).replace(/\s+/g, ' ').trim().split(/(?<=[.?!]) (?=[A-Z])/).filter((x) => [...x.matchAll(LINK)].every((m) => linkBuilt(m[2]))).join(' ');
  const pushHtml = (t, tokens) => { const s = esc(pushFill(t, tokens)).replace(LINK, '<a href="$2">$1</a>'); return s ? `<p>${s}</p>` : ''; };
  const pushText = (t, tokens) => pushFill(t, tokens).replace(LINK, '$1');
  // Similar breeds by size and type, for a breed whose content file does not name its own. Only listed breeds show.
  const SIMILAR = {
    'basenji': 'miniature-dachshund boston-terrier pembroke-welsh-corgi french-bulldog miniature-schnauzer cocker-spaniel boxer havanese'.split(' '),
    'bernese-mountain-dog': 'saint-bernard great-dane mini-bernedoodle golden-retriever munchkin-bernedoodle labrador-retriever goldador standard-poodle'.split(' '),
    'boston-terrier': 'french-bulldog english-bulldog victorian-bulldog boxer miniature-schnauzer pembroke-welsh-corgi basenji cavalier-king-charles-spaniel'.split(' '),
    'boxer': 'doberman-pinscher great-dane english-bulldog labrador-retriever victorian-bulldog goldador boston-terrier golden-retriever'.split(' '),
    'cavalier-king-charles-spaniel': 'cavapoo cocker-spaniel papillon havanese shih-tzu maltese teddy-bear-shihchon miniature-poodle'.split(' '),
    'cocker-spaniel': 'cavalier-king-charles-spaniel cavapoo miniature-poodle golden-retriever havanese miniature-schnauzer mini-goldendoodle pembroke-welsh-corgi'.split(' '),
    'doberman-pinscher': 'boxer great-dane labrador-retriever standard-poodle golden-retriever goldador bernese-mountain-dog saint-bernard'.split(' '),
    'english-bulldog': 'victorian-bulldog french-bulldog boston-terrier boxer basenji pembroke-welsh-corgi saint-bernard great-dane'.split(' '),
    'french-bulldog': 'boston-terrier english-bulldog victorian-bulldog boxer pembroke-welsh-corgi miniature-dachshund cavalier-king-charles-spaniel shih-tzu'.split(' '),
    'goldador': 'golden-retriever labrador-retriever mini-goldendoodle bernese-mountain-dog standard-poodle boxer saint-bernard cocker-spaniel'.split(' '),
    'great-dane': 'saint-bernard bernese-mountain-dog doberman-pinscher boxer labrador-retriever golden-retriever standard-poodle goldador'.split(' '),
    'havanese': 'maltese shih-tzu maltipoo teddy-bear-shihchon cavapoo shih-poo cavalier-king-charles-spaniel yorkshire-terrier'.split(' '),
    'labrador-retriever': 'golden-retriever goldador boxer standard-poodle doberman-pinscher bernese-mountain-dog mini-goldendoodle cocker-spaniel'.split(' '),
    'maltese': 'maltipoo havanese yorkshire-terrier shih-tzu teddy-bear-shihchon toy-poodle pomeranian papillon'.split(' '),
    'maltipoo': 'maltese toy-poodle cavapoo shih-poo teddy-bear-shihchon havanese miniature-poodle yorkshire-terrier'.split(' '),
    'mini-bernedoodle': 'munchkin-bernedoodle mini-goldendoodle bernese-mountain-dog miniature-poodle cavapoo standard-poodle cocker-spaniel maltipoo'.split(' '),
    'mini-goldendoodle': 'mini-bernedoodle golden-retriever miniature-poodle cavapoo munchkin-bernedoodle goldador standard-poodle cocker-spaniel'.split(' '),
    'miniature-poodle': 'toy-poodle standard-poodle cavapoo maltipoo shih-poo mini-goldendoodle miniature-schnauzer havanese'.split(' '),
    'munchkin-bernedoodle': 'mini-bernedoodle mini-goldendoodle cavapoo miniature-poodle bernese-mountain-dog maltipoo shih-poo teddy-bear-shihchon'.split(' '),
    'papillon': 'pomeranian cavalier-king-charles-spaniel yorkshire-terrier maltese toy-poodle havanese shih-tzu miniature-dachshund'.split(' '),
    'pembroke-welsh-corgi': 'miniature-dachshund basenji cocker-spaniel miniature-schnauzer french-bulldog boston-terrier cavalier-king-charles-spaniel golden-retriever'.split(' '),
    'saint-bernard': 'bernese-mountain-dog great-dane golden-retriever labrador-retriever goldador boxer doberman-pinscher standard-poodle'.split(' '),
    'shih-poo': 'shih-tzu toy-poodle miniature-poodle maltipoo cavapoo teddy-bear-shihchon havanese maltese'.split(' '),
    'shih-tzu': 'teddy-bear-shihchon shih-poo havanese maltese yorkshire-terrier cavalier-king-charles-spaniel pomeranian maltipoo'.split(' '),
    'standard-poodle': 'miniature-poodle toy-poodle mini-goldendoodle golden-retriever labrador-retriever mini-bernedoodle bernese-mountain-dog goldador'.split(' '),
    'teddy-bear-shihchon': 'shih-tzu maltipoo shih-poo havanese maltese cavapoo cavalier-king-charles-spaniel toy-poodle'.split(' '),
    'toy-poodle': 'miniature-poodle maltipoo shih-poo yorkshire-terrier maltese pomeranian cavapoo standard-poodle'.split(' '),
    'victorian-bulldog': 'english-bulldog french-bulldog boston-terrier boxer basenji pembroke-welsh-corgi saint-bernard great-dane'.split(' '),
  };
  // The breed page's photo frame is wider (1.82) than the 3:2 frames the chosen photos were placed for, so a dog high
  // in its photo lost an ear or the top of its head. These heights keep the whole head, checked by eye per photo
  // (Alex, 2026-12-28). They apply to a breed's own chosen photo only, never to a listed puppy standing in for it.
  const WIDE_POS = { 'basenji': 17, 'boston-terrier': 40, 'cavalier-king-charles-spaniel': 10, 'cocker-spaniel': 26, 'doberman-pinscher': 41, 'english-bulldog': 40, 'french-bulldog': 42, 'goldador': 5, 'great-dane': 0, 'havanese': 0, 'labrador-retriever': 5, 'maltese': 33, 'mini-goldendoodle': 35, 'miniature-poodle': 40, 'miniature-schnauzer': 16, 'munchkin-bernedoodle': 34, 'papillon': 0, 'pembroke-welsh-corgi': 10, 'pomeranian': 26, 'saint-bernard': 0, 'shih-poo': 8, 'shih-tzu': 62, 'standard-poodle': 11, 'teddy-bear-shihchon': 33, 'toy-poodle': 55, 'victorian-bulldog': 29, 'yorkshire-terrier': 29 };
  const wideCrop = (slug, lead, html) => lead && lead.local && WIDE_POS[slug] != null
    ? html.replace(/object-position:[^;"]+/, `object-position:50% ${WIDE_POS[slug]}%`) : html;
  // Every breed page's layout (Alex, 2026-12-27, from Amber's own design): photo and About, two rows of puppies with
  // the rest behind See more, then similar breeds. A breed with questions (the six push pages) also has the breed at a
  // glance, what to know on the left and the questions on the right. The others keep their intro, four points and
  // guides until their full profile is written.
  // One fold is open at a time across both boxes, through the shared details name and PAGES_JS.
  const plainLinks = (t) => esc(t).replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const knowHtml = (blocks) => blocks.map((x) => (x.list ? `<ul>${x.list.map((l) => `<li><b>${esc(l.lead)}.</b> ${esc(l.text)}</li>`).join('')}</ul>`
    : x.table ? `<table><thead><tr>${x.table[0].map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${x.table.slice(1).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      : x.source ? `<p class="bp-src">${plainLinks(x.source)}</p>` : `<p>${plainLinks(x.text)}</p>`)).join('');
  const fold = (heading, html) => `<details class="bp-q" name="breed"><summary><h3>${esc(heading)}</h3></summary><div class="bp-a">${html}</div></details>`;
  // A small tile names the smaller copy beside the usual one, so a computer showing eight across takes the 320 px file
  // rather than the 640 px one (performance audit 2026-12-29). A wide photo cropped to a narrower tile needs more
  // pixels across than the tile, so sizes grows by that much. slots is [css width, media] from narrow to wide.
  const tileSet = (photo, shape, slots) => {
    const r2 = photo && /^media\/[\w-]+$/.test(photo.src || '') && photo.w && photo.h;
    if (!photo || !(r2 || (photo.local && photo.small))) return '';
    const a = photo.aspect || photo.w / photo.h, k = Math.max(1, a / shape);
    const across = (edge) => Math.min(photo.w, Math.round(a >= 1 ? edge : edge * a));
    const [s, l] = r2 ? [[thumbSrc(photo), across(320)], [photo.card, across(640)]] : [[photo.small, Math.min(400, photo.w)], [photo.card, Math.min(800, photo.w)]];
    if (!s[0] || !l[0] || !(s[1] < l[1])) return '';
    const grow = (w) => w.replace(/^[\d.]+/, (n) => String(Math.ceil(n * k)));
    return ` srcset="${esc(`${s[0]} ${s[1]}w, ${l[0]} ${l[1]}w`)}" sizes="${slots.map(([w, m]) => `${m ? `${m} ` : ''}${grow(w)}`).join(', ')}"`;
  };
  // The puppies on a breed page, on a computer (Alex chose this, 2026-12-29). They stay on one row while each photo is at
  // least 138px wide, then split into two rows that are even or one apart, and never a third row before See more. A tier
  // is the most columns that fit, 4 to 8, and css/style.css picks it by the list's width, which is 1280px at most.
  const ROW_TIERS = [4, 5, 6, 7, 8], ROW_GAP = 12.8;
  const rowCols = (n, m) => (n <= m ? m : Math.ceil(Math.min(n, 2 * m) / 2));
  const rowVars = (n) => ROW_TIERS.map((m) => `--c${m}:${rowCols(n, m)}`).join(';');
  const rowFits = (n) => ROW_TIERS.filter((m) => n <= 2 * m).map((m) => ` fits-${m}`).join('');
  // Each tier's photo width at its widest, for the browser to choose a copy by. The page's side margins are 40px at most.
  const rowSlots = (n) => ROW_TIERS.map((m) => {
    const w = m < 8 ? 138 * (m + 1) + ROW_GAP * m : 1280, c = rowCols(n, m);
    return [`${Math.ceil((w - ROW_GAP * (c - 1)) / c)}px`, m < 8 ? `(max-width:${Math.floor(Math.min(w / 0.92, w + 80))}px)` : ''];
  });
  const smallCard = (p, i, list) => {
    const lead = p.photos[0], born = dayNumber(p.l.born_on) != null ? ` data-born="${esc(String(p.l.born_on).slice(0, 10))}"` : '';
    const ready = p.placed ? '<small>Adopted</small>' : p.availability === 'pending' ? '<small>Pending</small>'
      : p.l.ready_on ? `<small class="card-ready" data-ready="${esc(String(p.l.ready_on).slice(0, 10))}"${born}>${esc(readyLabel(p.l.ready_on, buildNow, p.l.born_on))}</small>` : '';
    return `<a href="${pageFor.puppy(p.slug)}">${lead ? `<img ${fillAttrs(lead, 400, 400)}${tileSet(lead, 1, [['47vw', '(max-width:700px)'], ...rowSlots(list.length)])} alt="${esc(p.name)}, ${esc(p.b.name)}" loading="lazy" decoding="async" width="400" height="400">` : '<i class="bp-none"></i>'}<b>${esc(p.name)}</b><span>${money(p.price)}</span>${ready}</a>`;
  };
  const smallBreed = (x) => {
    const lead = breedTile(x.slug) || breedLead(x, D.puppies.filter((p) => p.b.slug === x.slug));
    // The Basenji's tile is its own photo, so it takes its own height, not the page photo's.
    const img = lead ? (breedTile(x.slug) ? fillAttrs(lead, 480, 280).replace(/object-position:[^;"]+/, 'object-position:50% 5%') : wideCrop(x.slug, lead, fillAttrs(lead, 480, 280))) : BREED_FALLBACK[x.slug] ? `src="${BREED_FALLBACK[x.slug].file}-800.webp" style="object-position:${BREED_FALLBACK[x.slug].pos}"` : '';
    return `<a href="${pageFor.breed(x.slug)}">${img ? `<img ${img}${tileSet(lead, 1.72, [['47vw', '(max-width:700px)'], ['24vw', '(max-width:1100px)'], ['185px', '']])} alt="${esc(x.name)}" loading="lazy" decoding="async" width="480" height="280">` : '<i class="bp-none"></i>'}<b>${esc(x.name)}</b></a>`;
  };
  const breedPage = ({ b, hl, push, open, shown, lead, where, by, mainState, figures, listed, seeAlso }) => {
    const short = (hl && hl.short) || b.name, similarTo = hl && hl.similar.length ? hl.similar : SIMILAR[b.slug] || [];
    const price = priceSpan(shown), stateHas = mainState && D.allPuppies.some((p) => stateOf(p.br) === mainState);
    const sub = [price, readyAge(shown) ? `Usually ready at ${readyAge(shown)}` : '', '<a href="transportation.html">Delivery available</a>'].filter(Boolean).join(' <span>&middot;</span> ');
    const similar = [...similarTo.map((x) => listed.find((y) => y.slug === x)).filter(Boolean), ...listed].filter((x, i, a) => x.slug !== b.slug && a.indexOf(x) === i).slice(0, 8);
    const guides = guidesFor(b.slug);
    return `<main id="breedPage" class="bp">
<span id="content" tabindex="-1"></span>
<section class="band bp-head"><div class="wrap">
  <p class="eyebrow"><a href="breeds.html" style="color:inherit">Breeds</a></p>
  <h1>${esc(b.name)} puppies for sale${where ? ` in ${esc(where)}` : ''}</h1>
  <nav class="bp-jump" aria-label="On this page"><a href="#available">Puppies</a><a href="#about-breed">About the breed</a>${push ? '<a href="#questions">Questions</a>' : guides.length ? '<a href="#guides">Guides</a>' : ''}</nav>
</div></section>
<section class="band bp-intro"${push ? '' : ' id="about-breed"'}><div class="wrap bp-top">
  ${lead ? `<figure class="bp-photo">${wideCrop(b.slug, lead, sidePhoto(lead, 910, 500, b.name, { sizes: '(max-width:700px) 94vw, 47vw', wh: true }).replace(/<source[^>]*>/, ''))}${lead.local ? '' : `<figcaption>A ${esc(b.name)} ${lead.recent ? 'recently placed' : 'currently listed'}</figcaption>`}</figure>`
    : BREED_FALLBACK[b.slug] ? `<figure class="bp-photo">${fallbackImg(b, '(max-width:700px) 94vw, 47vw').replace(/<source[^>]*>/, )}</figure>` : ''}
  <div class="bp-about">${push ? `<h2>${esc(hl.about.heading)}</h2>${hl.about.paragraphs.map((t) => pushHtml(t, figures.tokens)).join('')}`
    : `<h2>About the ${esc(b.name)}</h2>${hl ? `<p>${esc(hl.intro)}</p><ul>${hl.points.map((x) => `<li><b>${esc(x.lead)}</b> ${esc(fillHighlight(x.text, b))}</li>`).join('')}</ul>`
      : `<p>Every ${esc(b.name)} listed here is raised by the breeder named on the puppy's page, and each listing has that breeder's own description and contact details.</p>`}${seeAlso}`}</div>
</div></section>
<section class="band bp-list" id="available"><div class="wrap">
  <h2>${open.length || !shown.length ? 'Available' : 'Recently listed'} ${esc(short)} puppies</h2>
  ${open.length ? '' : `<p class="bp-sub">No ${esc(short)} puppies are listed today. New litters appear here as soon as a breeder lists them.</p>`}
  ${shown.length ? `<p class="bp-sub">${sub}</p>` : ''}
  <p class="bp-sub">Puppy Connection is a listing service, and each puppy is sold by its breeder.</p>
  ${shown.length ? `<div class="bp-pups" id="bpPups" style="${rowVars(shown.length)}">${shown.map(smallCard).join('')}</div>` : ''}
  ${shown.length > 8 ? `<button class="bp-more${rowFits(shown.length)}${shown.length > 20 ? '' : ' is-few'}" type="button" aria-controls="bpPups">See more ${esc(short)} puppies</button>` : ''}
  <div class="bp-under"><div>${SHOW_BREED_BREEDERS && by.length ? `<p>From ${linkList(by.map((x) => [pageFor.breeder(x.slug), x.name]))}.</p>` : ''}${shown.length ? `<p>${!push && priceSpan(shown) ? 'Each breeder sets their own price. ' : ''}Select a puppy to see the full listing and connect with the breeder or their designated representative.</p>` : ''}</div>${stateHas ? `<a href="${pageFor.statePuppies(mainState)}">All puppies for sale in ${esc(mainState)}</a>` : '<a href="puppies.html">All puppies for sale</a>'}</div>
</div></section>
${push ? `<section class="band band-warm bp-know"><div class="wrap">
  <dl class="bp-facts">${hl.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
  <div class="bp-two">
    <section id="about-breed"><h2>Get to know the ${esc(short)}</h2><div class="bp-box">${hl.know.map((x) => fold(x.heading, knowHtml(x.blocks))).join('')}${guides.length ? `<div class="bp-guides"><p>${guides.length > 1 ? 'Guides' : 'Guide'}</p>${guides.map((g) => `<a href="${pageFor.guide(g.slug)}">${esc(g.question)}</a>`).join('')}</div>` : ''}</div></section>
    <section id="questions"><h2>Questions families ask</h2><div class="bp-box">${hl.faq.map((x) => fold(x.heading, x.paragraphs.map((t) => pushHtml(t, figures.tokens)).join(''))).join('')}</div></section>
  </div>
</div></section>` : guides.length ? `<section class="band band-warm bp-know" id="guides"><div class="wrap">
  <div class="bp-hd"><h2>${esc(b.name)} guides</h2><a class="link-more" href="guides.html#${esc(b.slug)}">All breed guides</a></div>
  <div class="bp-gl">${guides.map((g) => `<a href="${pageFor.guide(g.slug)}">${esc(g.question)}</a>`).join('')}</div>
</div></section>` : ''}
${alertBox('breed', { breed: b })}<section class="band"><div class="wrap">
  <div class="bp-hd"><h2>Similar breeds</h2><a class="link-more" href="breeds.html">All breeds</a></div>
  <div class="bp-sim">${similar.map(smallBreed).join('')}</div>
</div></section>
</main>`;
  };
  for (const b of listedBreeds) {
    const pups = D.puppies.filter((p) => p.b.slug === b.slug).sort(byStanding);
    const open = pups.filter((p) => !p.placed);
    const lead = breedLead(b, pups);
    const shown = open.length ? open : pups;
    const where = sharedState(open.length ? open : pups);
    // SEO plan P13: the breeders listing this breed, linked from a sentence rather than only a card.
    const titleWhere = where || twoStates(open.length ? open : pups);
    const by = [...new Map(shown.filter((p) => realBreeder(p.br)).map((p) => [p.br.slug, p.br])).values()];
    // Off from 2026-10-07 while the import's guessed breeders were wrong, and on again since the
    // 2026-10-18 pairing (SHOW_BREED_BREEDERS).
    // Each breed page links its state page: the one state its title names, or else the state holding most of its
    // puppies, or all puppies when none has a state (Alex, 2026-12-18, from the review of Luke's report).
    const stateCount = {};
    for (const p of shown) { const st = stateOf(p.br); if (st) stateCount[st] = (stateCount[st] || 0) + 1; }
    const mainState = where || Object.keys(stateCount).sort((a, c) => stateCount[c] - stateCount[a] || a.localeCompare(c))[0] || null;
    const alsoBreeds = (SEE_ALSO[b.slug] || []).map((s) => listedBreeds.find((x) => x.slug === s)).filter(Boolean);
    const hl = HIGHLIGHTS[b.slug];
    const push = !!(hl && hl.faq.length);
    const figures = push ? pushFigures(b, open, shown, by) : null;
    const seeAlso = alsoBreeds.length ? `<p>Comparing sizes? See ${linkList(alsoBreeds.map((x) => [pageFor.breed(x.slug), `${x.name} puppies`]))} too, since breeders draw the line between Bernedoodle sizes in different places.</p>` : '';
    const body = breedPage({ b, hl, push, open, shown, lead, where: titleWhere, by, mainState, figures, listed: listedBreeds, seeAlso });
    // SEO plan P5. The breed page is the money page for "<breed> puppies for sale". Its description
    // comes from the live listings, never the guide's first sentence cut off mid-word.
    // The title takes the name buyers type where the breed's content file gives one (searched), and the main heading
    // keeps the formal name (Alex, 2026-12-28).
    const n = open.length;
    write(pageFor.breed(b.slug), {
      title: `${(hl && hl.searched) || b.name} Puppies for Sale${titleWhere ? ` in ${titleWhere}` : ''} | Puppy Connection`,
      desc: n && BREEDERS_FIRST.has(b.slug) ? withTail(breedersFirst(b, open, by, where), 'See each puppy and connect with its breeder or their designated representative.', 155) : n
        ? withTail(`${n} ${b.name} ${n === 1 ? 'puppy' : 'puppies'} for sale from ${by.length === 1 ? 'a small family breeder' : 'small family breeders'}${where ? ` in ${where}` : ''}${priceRange(open)}.`, 'See each puppy and connect with its breeder or their designated representative.', 155)
        : clip(`${b.name} puppies from small family breeders. None are listed right now, so see recent litters here or browse the other breeds.`, 155),
      body, trail: [['Breeds', `${base}breeds.html`], [b.name, `${base}${pageFor.breed(b.slug)}`]], image: absolute(lead && (isWix(lead.src) ? wix(lead.src, 1200, 630) : shareSrc(lead.src))),
      // SEO plan P14. The puppies the page lists, in the order it shows them.
      ld: [{ '@type': 'ItemList', name: `${b.name} puppies`, numberOfItems: shown.length,
        itemListElement: shown.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.puppy(p.slug)}`, name: `${p.name}, ${p.b.name}` })) },
        ...(push ? [{ '@type': 'FAQPage', mainEntity: hl.faq.map((x) => ({ '@type': 'Question', name: x.heading, acceptedAnswer: { '@type': 'Answer', text: x.paragraphs.map((t) => pushText(t, figures.tokens)).filter(Boolean).join(' ') } })) }] : [])],
      images: [imageUrl(lead)],
    });
  }

  // ---- guide pages: one topic for one breed, handing families to the breed page and its puppies
  for (const g of GUIDES) {
    const b = listedBreeds.find((x) => x.slug === g.breed);
    const pups = D.puppies.filter((p) => p.b.slug === b.slug).sort(byStanding);
    const open = pups.filter((p) => !p.placed);
    const lead = breedLead(b, pups);
    const description = guideDescription(g, b, open);
    const siblings = guidesFor(b.slug).filter((x) => x.slug !== g.slug);
    // On a phone the side column falls below the whole guide, so its button sat almost four screens
    // down. This one follows the opening answer there and is hidden beside the side column (Alex, 2026-12-30).
    const phoneCta = open.length ? `<p class="guide-cta"><a class="btn btn-primary" href="${pageFor.breed(b.slug)}">See available ${esc(b.name)} puppies</a></p>` : '';
    const body = `<main id="guidePage">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem">
  <div class="wrap">
    <p class="eyebrow"><a href="${pageFor.breed(b.slug)}" style="color:inherit">${esc(b.name)}</a></p>
    <h1>${esc(g.h1)}</h1>
  </div>
</section>
<section class="band" style="padding-top:0">
  <div class="wrap split">
    <div class="guide">${guideHtml(g.paragraphs, guideTokens(b, pups)).replace('</p>', () => `</p>${phoneCta}`)}</div>
    <aside class="aside-still">
      ${lead ? `<figure class="breed-photo gp-photo">${sidePhoto(lead, 900, 600, b.name, { style: `--pos:${objectPosition(lead, 900, 600) || '50% 50%'};--pos-sq:${objectPosition(lead, 600, 600) || '50% 50%'}` })}<span class="photo-cap">A ${esc(b.name)} listed on Puppy Connection</span></figure>`
        : BREED_FALLBACK[b.slug] ? `<figure class="breed-photo gp-photo">${fallbackImg(b, '(max-width:940px) 92vw, 40vw')}</figure>` : ''}
      <div class="breeder-box">
        <p class="eyebrow">${open.length ? 'Available now' : 'Listings'}</p>
        <p class="breeder-note">${open.length ? `See every ${esc(b.name)} puppy listed now, then connect with its breeder or their designated representative.` : `No ${esc(b.name)} puppies are listed right now. New litters appear on the breed page as breeders add them.`}</p>
        <div class="btn-row"><a class="btn btn-primary" href="${pageFor.breed(b.slug)}">${esc(b.name)} puppies for sale</a></div>
      </div>
      ${siblings.length ? `<section class="guide-panel" aria-label="More ${esc(b.name)} guides"><p class="eyebrow">More ${esc(b.name)} guides</p><ul class="guide-list">${siblings.map((x) => `<li><a href="${pageFor.guide(x.slug)}">${esc(x.question)}</a></li>`).join('')}</ul></section>` : ''}
    </aside>
  </div>
</section>
${open.length ? `<section class="band band-warm">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Available now</p><h2>${esc(b.name)} puppies</h2></div><a class="link-more" href="${pageFor.breed(b.slug)}">See all ${esc(b.name)} puppies</a></div>
    ${grid(open.slice(0, 4), '')}
  </div>
</section>` : ''}
</main>`;
    write(pageFor.guide(g.slug), {
      title: g.title || `${g.h1} | Puppy Connection`, desc: description, body,
      trail: [['Breeds', `${base}breeds.html`], [b.name, `${base}${pageFor.breed(b.slug)}`], [g.h1, `${base}${pageFor.guide(g.slug)}`]],
      image: absolute(lead && (isWix(lead.src) ? wix(lead.src, 1200, 630) : shareSrc(lead.src))),
      ld: [{ '@type': 'Article', headline: g.h1, description, about: { '@type': 'Thing', name: b.name }, mainEntityOfPage: `${base}${pageFor.guide(g.slug)}`, publisher: { '@type': 'Organization', name: 'Puppy Connection', url: base } }],
      images: [imageUrl(lead)],
    });
  }
  // ---- guides across breeds (build/guides.mjs loadTopics, Alex 2026-11-11). Each group walks
  // through its breeds with the puppies listed now, so the page follows the listings on every publish.
  const TOPICS = loadTopics(topics).filter((t) => t.published);
  const slugify = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  for (const t of TOPICS) {
    const named = t.groups.flatMap((g) => g.breeds);
    for (const slug of named) if (!D.breeds.some((b) => b.slug === slug)) throw new Error(`topics: ${t.slug} names the breed "${slug}", which is not in breeds.json`);
    const openOf = (slug) => D.puppies.filter((p) => p.b.slug === slug && !p.placed).sort(byStanding);
    const hasPage = (slug) => listedBreeds.some((b) => b.slug === slug);
    // The side photo is the lead photo of the named breed with the most puppies listed now.
    const top = [...named].sort((a, b) => openOf(b).length - openOf(a).length)[0];
    const topBreed = D.breeds.find((b) => b.slug === top);
    const lead = topBreed && breedLead(topBreed, D.puppies.filter((p) => p.b.slug === top));
    const shown = [];
    const breedRow = (g, slug) => {
      const b = D.breeds.find((x) => x.slug === slug), open = openOf(slug), page = hasPage(slug);
      const name = page ? `<a href="${pageFor.breed(slug)}">${esc(b.name)}</a>` : esc(b.name);
      const note = g.notes[slug] ? `<p class="ls-note">${esc(g.notes[slug])}</p>` : '';
      shown.push(...open.slice(0, 4).map((p) => imageUrl(p.photos[0])));
      return `<section class="ls-breed" id="${esc(slug)}" aria-label="${esc(b.name)}">
      <div class="sec-head"><div><h3>${name}</h3>${note}</div>${open.length && page ? `<a class="link-more" href="${pageFor.breed(slug)}">See them all</a>` : ''}</div>
      ${open.length ? grid(open.slice(0, 4), '', 'grid grid-4 cols-4 ls-grid')
        : `<p class="ls-none">No ${esc(b.name)} puppies are listed right now.${page ? ` New litters appear on the <a href="${pageFor.breed(slug)}">${esc(b.name)} page</a> as breeders add them.` : ''}</p>`}
    </section>`;
    };
    const jump = `<section class="guide-panel" aria-label="In this guide"><p class="eyebrow">In this guide</p><ul class="guide-list">${t.groups.map((g) => `<li><a href="#${esc(slugify(g.heading))}">${esc(g.heading)}</a></li>`).join('')}</ul></section>`;
    const body = `<main id="guidePage" class="topic-guide">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem">
  <div class="wrap">
    <p class="eyebrow"><a href="guides.html" style="color:inherit">Breed guides</a></p>
    <h1>${esc(t.h1)}</h1>
  </div>
</section>
<section class="band" style="padding-top:0">
  <div class="wrap split">
    <div class="guide">${guideHtml(t.intro, {})}</div>
    <aside class="aside-still">
      ${lead ? `<figure class="breed-photo gp-photo">${sidePhoto(lead, 900, 600, topBreed.name, { style: `--pos:${objectPosition(lead, 900, 600) || '50% 50%'};--pos-sq:${objectPosition(lead, 600, 600) || '50% 50%'}` })}<span class="photo-cap">A ${esc(topBreed.name)} listed on Puppy Connection</span></figure>` : ''}
      ${jump}
    </aside>
  </div>
</section>
${t.groups.map((g, i) => `<section class="band${i % 2 === 0 ? ' band-warm' : ''} ls-group" id="${esc(slugify(g.heading))}">
  <div class="wrap">
    <h2>${esc(g.heading)}</h2>
    <div class="guide ls-intro">${guideHtml(g.paragraphs, {})}</div>
    ${g.breeds.map((slug) => breedRow(g, slug)).join('\n    ')}
  </div>
</section>`).join('\n')}
${t.close.length ? `<section class="band"><div class="wrap"><div class="guide ls-close">${guideHtml(t.close, {})}</div>
  <div class="btn-row"><a class="btn btn-primary" href="breeds.html">See every breed</a></div></div></section>` : ''}
</main>`;
    write(`guide-${t.slug}.html`, {
      title: t.title || `${t.h1} | Puppy Connection`, desc: t.description, body,
      trail: [['Breed guides', `${base}guides.html`], [t.h1, `${base}guide-${t.slug}.html`]],
      image: absolute(lead && (isWix(lead.src) ? wix(lead.src, 1200, 630) : shareSrc(lead.src))),
      ld: [{ '@type': 'Article', headline: t.h1, description: t.description, mainEntityOfPage: `${base}guide-${t.slug}.html`, publisher: { '@type': 'Organization', name: 'Puppy Connection', url: base } }],
      images: [imageUrl(lead), ...shown],
    });
  }
  if (GUIDES.length) {
    const withGuides = listedBreeds.filter((b) => guidesFor(b.slug).length);
    write('guides.html', {
      title: 'Breed Guides | Puppy Connection',
      desc: 'Guides to the breeds listed on Puppy Connection: how big each gets, how long it lives, whether it sheds and more, with the puppies listed now.',
      trail: [['Breed guides', `${base}guides.html`]],
      body: `<main id="guideHub">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem"><div class="wrap"><p class="eyebrow">Breed guides</p><h1>Guides to the breeds listed here</h1>
<p class="lede">Answers to what families ask most about each breed, with the puppies listed now one click away.</p></div></section>
${TOPICS.length ? `<section class="band" style="padding-top:0;padding-bottom:1.4rem"><div class="wrap"><section class="guide-panel" aria-label="Guides across breeds" style="margin-top:0"><p class="eyebrow">Across breeds</p><ul class="guide-list">${TOPICS.map((t) => `<li><a href="guide-${t.slug}.html">${esc(t.question)}</a></li>`).join('')}</ul></section></div></section>` : ''}
<section class="band" style="padding-top:0"><div class="wrap guide-cards">
${withGuides.map((b) => {
  // Option A (Alex, 2026-10-11): a card per breed with its photo and its guides.
  const bp = D.puppies.filter((p) => p.b.slug === b.slug);
  const lead = breedLead(b, bp), n = bp.filter((p) => !p.placed).length, pr = priceSpan(bp.filter((p) => !p.placed));
  return `<article class="gc" id="${esc(b.slug)}"><a class="gc-photo" href="${pageFor.breed(b.slug)}" tabindex="-1" aria-hidden="true">${lead ? `<img src="${esc(fill(lead, 600, 400))}" style="--pos:${objectPosition(lead, 600, 450) || '50% 50%'};--pos-tall:${objectPosition(lead, 480, 600) || '50% 50%'}" alt="" loading="lazy" decoding="async" width="600" height="400">`
    : BREED_FALLBACK[b.slug] ? `<img src="${BREED_FALLBACK[b.slug].file}-800.webp" style="--pos:${BREED_FALLBACK[b.slug].pos};--pos-tall:${BREED_FALLBACK[b.slug].pos}" alt="" loading="lazy" decoding="async" width="600" height="400">` : ''}</a>
<div class="gc-body"><h2><a href="${pageFor.breed(b.slug)}">${esc(b.name)}</a></h2><p class="gc-meta">${n ? `Available now${pr ? `, ${pr}` : ''}` : 'Between litters'}</p>${guideList(b.slug, 'gc-list')}</div></article>`;
}).join('\n')}
</div></section>
</main>`,
    });
  }

  // ---- breeders
  // A breeder with no photo and no logo shows their initials on the site's sage, rather than an empty tile (Alex,
  // 2026-12-18). The tile becomes their logo or a puppy photo as soon as they have one.
  const monogram = (b) => `<span aria-hidden="true" style="position:absolute;inset:0;display:grid;place-items:center;background:var(--sage);color:var(--gold);font-family:var(--serif);font-size:3.2rem;letter-spacing:.04em">${esc(initials(b.name))}</span>`;
  const breederCard = (b) => {
    const theirs = D.puppies.filter((p) => p.br === b);
    const lead = breederCardPhoto(b.slug, theirs);
    // Whether they have puppies, never how many (Alex, 2026-12-27), as the breed tiles say it.
    const open = theirs.some((p) => !p.placed);
    const bslugs = new Set([...(b.breeds || []), ...theirs.map((p) => p.b.slug)]);
    const bq = [b.name, b.city, b.state, STATE_NAMES[b.state], ...[...bslugs].map((x) => `${(D.breeds.find((y) => y.slug === x) || {}).name || x} ${BREED_NICKNAMES[x] || ''}`)].filter(Boolean).join(' ');
    return `<a class="card" href="${pageFor.breeder(b.slug)}" data-q="${esc(bq)}"><div class="card-media${!lead && b.logo ? ' is-logo' : ''}"${!lead && b.logo ? logoFill(b) : ''}>${lead ? `<img ${fillAttrs(lead, 600, 400)} alt="${esc(b.name)}" loading="lazy" decoding="async" width="600" height="400">` : b.logo ? `<img src="${esc(b.logo.card)}" alt="${esc(b.name)} logo" loading="lazy" decoding="async" width="600" height="400">` : monogram(b)}</div>`
      + `<div class="card-body"><div class="card-name">${esc(b.name)}</div><div class="card-breed">${esc(place(b) || host(b.website))}</div>`
      + `<div class="card-foot"><span class="card-ready">${open ? 'Available now' : 'All placed'}</span></div></div></a>`;
  };
  for (const b of breedersShown) {
    const theirs = D.puppies.filter((p) => p.br === b).sort(byStanding);
    const raised = [...new Set(b.breeds.map((s) => MERGED_BREEDS[s] || s))].map((s) => D.breedBy[s]).filter(Boolean);
    const contact = [
      b.website ? `<li><a data-k="website" href="${esc(b.website)}" target="_blank" rel="noopener"><b>Website</b> ${esc(host(b.website))}</a></li>` : '',
      b.phone ? `<li><a data-k="phone" href="tel:${esc(tel(b.phone))}"><b>Call</b> ${esc(b.phone)}</a></li>` : '',
      b.email ? `<li><a data-k="email" href="mailto:${esc(b.email)}"><b>Email</b> ${mailBreak(b.email)}</a></li>` : '',
      b.facebook ? `<li><a data-k="facebook" href="${esc(b.facebook)}" target="_blank" rel="noopener"><b>Facebook</b> ${esc(b.name)}</a></li>` : '',
    ].join('');
    const others = breedersListing.filter((x) => x !== b).slice(0, 6);
    // SEO plan P13: the breeds this breeder lists, from their own listings, linked from a sentence.
    const listedBreedsOf = [...new Map(theirs.filter((p) => !p.placed).map((p) => [p.b.slug, p.b])).values()];
    const listedLine = listedBreedsOf.length
      ? `<p>${esc(b.name)} currently lists ${linkList(listedBreedsOf.map((x) => [pageFor.breed(x.slug), x.name]))} puppies on Puppy Connection.</p>`
      : '';
    const crumb = `<p class="eyebrow"><a href="breeders.html" style="color:inherit">Breeders</a></p>`;
    const head = `<div class="profile-head"><h1>${esc(b.name)}</h1>${place(b) ? `<p class="meta">${esc(place(b))}</p>` : ''}</div>
    ${b.phone || b.email || b.website ? `<div class="btn-row profile-actions">${b.phone ? `<a class="btn btn-primary" data-k="phone" href="tel:${esc(tel(b.phone))}">Call ${esc(b.phone)}</a>` : ''}${b.email ? `<a class="btn btn-ghost" data-k="email" href="mailto:${esc(b.email)}">Email</a>` : ''}${b.website ? `<a class="btn btn-ghost" data-k="website" href="${esc(b.website)}" target="_blank" rel="noopener">Visit their website</a>` : ''}<a class="btn btn-ghost" href="#their">See their puppies</a></div>` : ''}`;
    const kennelPhoto = breederPhoto(b.slug) || b.kennel_photo;
    const story = `<div class="prose">${paras(b.about)}${listedLine}</div>
      ${kennelPhoto ? `<figure class="breed-photo">${sidePhoto(kennelPhoto, 900, 600, b.name, { sizes: '50vw', style: kennelPhoto.local ? null : '', lcp: true, wh: true })}</figure>` : ''}
      ${raised.length ? `<p class="eyebrow">Breeds they raise</p><ul class="includes">${raised.map((r) => `<li>${listedBreeds.includes(r) ? `<a href="${pageFor.breed(r.slug)}">${esc(r.name)}</a>` : esc(r.name)}</li>`).join('')}</ul>` : ''}`;
    const aside = `<aside>
      ${b.logo ? `<figure class="breeder-logo${b.logo.dark ? ' on-dark' : ''}"${logoFill(b)}><img src="${esc(b.logo.card)}" alt="${esc(b.name)} logo" decoding="async"></figure>` : ''}
      <div class="breeder-box">
        <p class="eyebrow">Connect with this breeder</p>
        ${contact ? `<ul class="contact-list">${contact}</ul>` : '<p class="disclaimer">Contact details for this breeder are being confirmed.</p>'}
        ${b.guarantee ? `<p style="margin:.9rem 0 0"><a href="${esc(b.guarantee.src)}" target="_blank" rel="noopener">Read their health guarantee</a>${b.guarantee.pdf ? ' <span class="doc-kind">PDF</span>' : ''}</p>` : ''}
        <p class="disclaimer">Puppy Connection is not part of the sale.</p>
        <p class="small" style="margin:.6rem 0 0"><a href="${esc(`${portal}/report?breeder=${encodeURIComponent(b.slug)}`)}" rel="nofollow">Report this breeder</a></p>
      </div>
    </aside>`;
    // A breeder with a logo has the logo and contact column start level with the name (Alex,
    // 2026-10-19), so the two columns run side by side instead of the right one starting low.
    // Without a logo the name and buttons keep the full width above both columns.
    const top = b.logo
      ? `<section class="band">
  <div class="wrap">${crumb}</div>
  <div class="wrap split profile-top">
    <div>
    ${head}
      ${story}
    </div>
    ${aside}
  </div>
</section>`
      : `<section class="band" style="padding-bottom:1.6rem">
  <div class="wrap">
    ${crumb}
    ${head}
  </div>
</section>
<section class="band" style="padding-top:0">
  <div class="wrap split">
    <div>
      ${story}
    </div>
    ${aside}
  </div>
</section>`;
    const body = `<main id="profile">\n<span id="content" tabindex="-1"></span>
${top}
<section class="band band-warm" id="their">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Currently listed</p><h2>${theirs.length ? 'Puppies from this breeder' : 'No puppies listed right now'}</h2></div>${listedStateOf(b) ? `<a class="link-more" href="${pageFor.statePuppies(listedStateOf(b))}">More puppies for sale in ${esc(listedStateOf(b))}</a>` : '<a class="link-more" href="puppies.html">All puppies</a>'}</div>
    ${grid(theirs, 'Their next puppies will appear here once they are listed.', 'grid grid-4 two-up" data-more="20')}
  </div>
</section>
${others.length ? `<section class="band">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Directory</p><h2>Other breeders</h2></div><a class="link-more" href="breeders.html">All breeders</a></div>
    <div class="grid grid-3 two-wide">${others.map((b) => breederCard(b)).join('')}</div>
  </div>
</section>` : ''}
</main>`;
    write(pageFor.breeder(b.slug), {
      title: `${b.name} | Puppy Connection`,
      desc: b.about[0] && b.about[0].length >= 70 ? clip(b.about[0], 155) : withTail(`Puppies listed by ${b.name}${place(b) ? ` in ${place(b)}` : ''}.`, 'Connect with the breeder or their designated representative.', 155),
      body, trail: [['Breeders', `${base}breeders.html`], [b.name, `${base}${pageFor.breeder(b.slug)}`]], image: absolute(kennelPhoto && kennelPhoto.src),
      images: [kennelPhoto && absolute(kennelPhoto.src)],
    });
  }

  // ---- state pages (keyword research 2026-10-08). Every "puppies for sale <state>" search we read
  // is led by a marketplace page listing every puppy in that state, and "dog breeders in <state>"
  // is easy to win in all six states read. A state gets its two pages once a breeder with that
  // state on record has a puppy listed, so no page goes up empty. The state helpers are defined
  // above the puppy pages, which link to them.
  // A state whose puppies are all in fully adopted litters keeps its two pages, noindex and unlinked, so the addresses still answer.
  const statePages = [...new Set(D.allPuppies.map((p) => stateOf(p.br)).filter(Boolean))].sort();
  // What the listings in a state say about deposits and what comes home with a puppy, the same
  // figures the breed guides carry, so a state page says something a family can use.
  const factParts = (list) => {
    const dep = span(list.map((p) => p.deposit));
    const has = (...w) => list.filter((p) => { const t = p.includes.join(' ').toLowerCase(); return w.some((x) => t.includes(x)); }).length;
    const inc = [['a vet exam', has('examination', 'vet exam')], ['a microchip', has('microchip')], ['a health record', has('health record')], ['AKC registration', has('akc regist')], ['a written health guarantee', has('guarantee')]].filter((x) => x[1]);
    return [dep ? `<p>Breeders here who take a deposit ask ${dep} to hold a puppy, and the deposit is paid to the breeder, never to Puppy Connection.</p>` : '',
      inc.length && list.length ? `<p>${esc(includesLine(list.length, inc))}</p>` : ''];
  };
  const stateFacts = (list) => factParts(list).join('');
  // ---- families who drive across a state line (Alex, 2027-01-01). Families buy from a breeder a few hours away, so the
  // pages for the three states around most of our breeders also show what is within a drive of them. Ohio has the most
  // searches of the three and no puppies listed, so its page is made of puppies a drive away, one from each breed, and
  // says so. Once a breeder in Ohio has a puppy listed, the ordinary page takes over and keeps the drive section.
  // Miles and times are the middle of two route planners (OSRM and Valhalla, 2027-01-01) from Goshen, Indiana, which
  // sits among most of the Indiana breeders. The license rules were read the same day at codes.ohio.gov (955.02, 955.05)
  // and legislature.mi.gov (MCL 287.266).
  const DRIVES = {
    Ohio: { lawTitle: 'Your Ohio dog license', over: 'Toledo and Lima are about two and a half hours from Goshen, so a family in northwest Ohio can often visit and be home the same day. From Columbus, Cleveland or Cincinnati, allow more than four hours each way.',
      meet: 'Ask the breeder whether they deliver or meet families along the route, which can take hours off the trip from Columbus or Cleveland.',
      rows: [['Lima', 126, '2 hr 30 min'], ['Toledo', 139, '2 hr 30 min'], ['Dayton', 185, '3 hr 30 min'], ['Columbus', 220, '4 hr 15 min'], ['Cleveland', 241, '4 hr 15 min'], ['Cincinnati', 223, '4 hr 30 min']],
      law: '<p>Ohio families register a dog with the auditor in the county where they live. A puppy from another state needs to be registered right away, and the county adds a penalty after 30 days. The rule is in <a href="https://codes.ohio.gov/ohio-revised-code/section-955.05" target="_blank" rel="noopener">Ohio Revised Code section 955.05</a>.</p>' },
    Michigan: { lawTitle: 'Your Michigan dog license', over: 'Kalamazoo is a little over an hour from Goshen and Grand Rapids about two, close enough to visit and drive home the same day. Detroit is about three and a half hours away.',
      meet: 'Some families would rather not drive the whole way. Ask the breeder whether they deliver or can meet you between their town and yours.',
      rows: [['Kalamazoo', 58, '1 hr 15 min'], ['Grand Rapids', 103, '2 hr'], ['Lansing', 133, '2 hr 30 min'], ['Detroit', 182, '3 hr 30 min']],
      law: '<p>Michigan dogs need a license from 4 months old. You apply to the treasurer for your county, township or city with a current rabies certificate. The rule is in <a href="https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-287-266" target="_blank" rel="noopener">Michigan\'s Dog Law</a>.</p>' },
    Illinois: { lawTitle: 'The time difference', over: 'Chicago and Joliet are about two and a half hours from Goshen or less, so you can often see the puppy and be home that evening. From Rockford or Champaign, allow about four hours.',
      meet: 'If the breeder is willing to drive, a stop between Goshen and Chicago shortens the trip for both of you, so it is worth asking.',
      rows: [['Chicago', 120, '2 hr 15 min'], ['Joliet', 127, '2 hr 30 min'], ['Rockford', 208, '4 hr'], ['Champaign', 218, '4 hr']],
      law: '<p>Most of Indiana is on Eastern Time, an hour ahead of Illinois, so allow for that when you set a time to visit.</p>' },
  };
  Object.assign(DRIVES, {
    // Wisconsin Statutes 174.05 read 2027-01-01.
    // Wisconsin and Kentucky each say these parts in their own words, so their pages do not read like Ohio's.
    Wisconsin: { lawTitle: 'Your Wisconsin dog license',
      intro: (from) => `These puppies come from small family breeders in ${from}, south and southeast of you. Visit the breeder, meet somewhere between, or book a ride for your puppy.`,
      place: 'Each dot is a town with a puppy for sale today. Open a puppy to see which town it is in, because one in northern Illinois can save you hours.',
      deliver: 'If the drive is too long, Furry Freight will bring a puppy to Wisconsin. They are a pet transportation company in Pierceton, Indiana, and you arrange and pay for the trip with them.',
      popular: 'Labs, Goldens, Dachshunds, Chihuahuas and Cavapoos are the breeds people in Wisconsin search for most, so we show any that are listed first.',
      tips: 'New to buying from another state? Our <a href="tips-on-buying-a-puppy.html">buying tips</a> explain what to ask and how to do a video call before you travel. The breeder named on the puppy\'s page raises and sells it.', over: 'Milwaukee is about four hours from Goshen and Madison about five, and breeders in Illinois can be closer. Green Bay is about six hours away, so you may want to stay a night.',
      meet: 'The road from northern Indiana to Wisconsin passes Chicago, which makes it a natural place to meet. Ask the breeder whether they can.',
      rows: [['Milwaukee', 208, '4 hr'], ['Madison', 270, '5 hr'], ['Green Bay', 324, '6 hr']],
      law: '<p>A dog in Wisconsin needs a license by 5 months old. Buy it from your city, village or town with proof of a rabies vaccination. The rule is in <a href="https://docs.legis.wisconsin.gov/statutes/statutes/174/05" target="_blank" rel="noopener">Wisconsin Statutes section 174.05</a>.</p>' },
    Kentucky: { lawTitle: 'Two time zones',
      intro: (from) => `Kentucky borders Indiana, where most of our breeders live. The puppies here are in ${from}, close enough to visit in a day or a weekend, and delivery is available if you would rather stay home.`,
      place: 'Most of these towns sit at the top of Indiana, so the drive is nearly the length of the state. Check the town on a puppy\'s page before you set out.',
      deliver: 'You can have your puppy driven to Kentucky by Furry Freight, a pet transportation company in Pierceton, Indiana. Ask them for a price, then tell the breeder the pickup day.',
      popular: 'Dachshunds, Goldens, Labs and German Shepherds top the list of breeds searched for in Kentucky. Those we have are at the front of this page.',
      tips: 'You deal directly with the breeder or their designated representative from the first question to the sale. Read <a href="tips-on-buying-a-puppy.html">how to choose a puppy and a breeder</a> before you call.', over: 'Covington is about four and a half hours from Goshen and Louisville about five. Lexington is closer to six, and from Bowling Green the drive takes about seven.',
      meet: 'Indianapolis is on the way for most of Kentucky. A breeder who delivers may be glad to meet you there, so ask before you plan the trip.',
      rows: [['Covington', 225, '4 hr 30 min'], ['Louisville', 264, '5 hr'], ['Lexington', 305, '6 hr'], ['Bowling Green', 376, '7 hr']],
      law: '<p>Louisville, Lexington and Covington are on Eastern Time, the same as Goshen. Bowling Green and western Kentucky are on Central Time, an hour behind, so agree on whose clock you mean when you set a visit.</p>' },
  });
  // Breed pages in the February to April 2027 search tests get no new links until the tests are read on April 1, so
  // these sections name those breeds without a link (Alex's tests, approved 2026-12-31).
  const NO_NEW_LINK = new Set([...INDIANA_LINK_BREEDS, 'pomeranian', 'miniature-poodle', 'boston-terrier']);
  const TESTS_READ = Date.parse('2027-04-02');
  // Families search for the Yorkie by its short name far more than by its full one (keyword pull 2027-01-01).
  const alsoCalled = (x) => (x.slug === 'yorkshire-terrier' ? 'Yorkshire Terrier (Yorkie)' : x.name);
  // The same names as small square links, easier to scan than a sentence of twenty breeds (Alex, 2027-01-01).
  // A breed that takes no new link yet is named in a line below them.
  const breedChips = (bs) => {
    const plain = bs.filter((x) => buildNow < TESTS_READ && NO_NEW_LINK.has(x.slug));
    const linked = bs.filter((x) => !plain.includes(x));
    return `${linked.length ? `<ul class="chips">${linked.map((x) => `<li><a href="${pageFor.breed(x.slug)}">${esc(alsoCalled(x))}</a></li>`).join('')}</ul>` : ''}${plain.length ? `<p class="chips-also">${linked.length ? 'Also listed: ' : ''}${andList(plain.map((x) => esc(alsoCalled(x))))}.</p>` : ''}`;
  };
  const box = (h, inner) => `<div class="st-box"><h3>${h}</h3>${inner}</div>`;
  // Furry Freight is the delivery company the transportation page shares, so each state page names it too (Alex, 2027-01-01).
  const deliveryBox = (S, h) => box(h, `<p>Furry Freight is a pet transportation company in Pierceton, Indiana, that we are happy to share with families. They deliver puppies throughout the United States, ${esc(S)} included, and you book and pay them directly.</p><p><a href="https://www.furryfreightdelivery.com/schedule-a-delivery" target="_blank" rel="noopener"><b>Get a quote from Furry Freight</b></a> or read about <a href="transportation.html">bringing your puppy home</a>. You can also ask the breeder whether they deliver or meet families part of the way.</p>`);
  const indianaOpen = D.puppies.filter((p) => !p.placed && stateOf(p.br) === 'Indiana');
  const breedsOf = (list) => [...new Map(list.map((p) => [p.b.slug, p.b])).values()].sort((a, c) => a.name.localeCompare(c.name));
  // Ohio's page is made of puppies a drive away, with any listed in Ohio first. It becomes an ordinary state page once
  // eight are listed there, so a first Ohio breeder never shrinks it to one puppy (Alex, 2027-01-01).
  const acrossTheLine = new Set(Object.keys(NEAR_FROM).filter((S) => indianaOpen.length && D.puppies.filter((p) => !p.placed && stateOf(p.br) === S).length < 8));
  const breedNames = (bs) => andList(bs.map((x) => (buildNow < TESTS_READ && NO_NEW_LINK.has(x.slug) ? esc(alsoCalled(x)) : `<a href="${pageFor.breed(x.slug)}">${esc(alsoCalled(x))}</a>`)));
  // The breeds these states search for most that nobody here has listed now. Each page shows a puppy the day one is listed.
  const asked = D.breeds.filter((x) => ['french-bulldog', 'doberman-pinscher', 'boxer', 'great-dane', 'cocker-spaniel', 'maltese'].includes(x.slug) && !D.puppies.some((p) => !p.placed && p.b.slug === x.slug));
  const notListed = asked.length ? `<p>Looking for a ${andList(asked.map((x) => `<a href="${pageFor.breed(x.slug)}">${esc(x.name)}</a>`)).replace(/ and (?=<a[^>]*>[^<]*<\/a>$)/, ' or ')}? None is listed today, and ${asked.length > 1 ? 'their pages show' : 'its page shows'} new puppies as they arrive.</p>` : '';
  // Ohio, Michigan and Illinois: the map, then the ways home, then the facts, each on its own color (Alex, 2027-01-01).
  const openTowns = D.puppies.filter((p) => !p.placed && stateOf(p.br)).map((p) => [p.br.city, stateOf(p.br)]);
  const hasDrive = (S) => !!DRIVES[S] && indianaOpen.length > 0;
  const driveSection = (S, list, own) => {
    if (!hasDrive(S)) return '';
    const map = stateMap(S, DRIVES[S].rows, openTowns, STATE_SHAPES);
    const [dep, health] = factParts(list);
    const col = (h, inner) => (inner ? `<div><h3>${h}</h3>${inner}</div>` : '');
    return `
<section class="band band-warm" id="within-a-drive">
  <div class="wrap map-split">
    <div>${map.html}<p class="map-key"><i></i>Towns where breeders have puppies listed now. Drive times are to Goshen, Indiana.</p></div>
    <div><h2>Getting your puppy home to ${esc(S)}</h2>
      <p>${map.nearGoshen ? `Our breeders are in small towns, most of them around Goshen in northern Indiana.` : `Our breeders are in small towns across ${andList(['Indiana', ...statesListed.filter((x) => x !== 'Indiana' && ['Ohio', 'Michigan', 'Illinois'].includes(x))])}.`} ${DRIVES[S].place || 'Pick a puppy, then see how far its town is from you.'}</p></div>
  </div>
</section>
<section class="band ways-home">
  <div class="wrap three-up">
    ${col('Drive over', `<p>${DRIVES[S].over}</p>`)}
    ${col('Have your puppy delivered', `<p>${DRIVES[S].deliver || `Furry Freight delivers puppies throughout the United States, ${esc(S)} included. You book and pay them directly.`}</p><p><a class="btn btn-gold" href="https://www.furryfreightdelivery.com/schedule-a-delivery" target="_blank" rel="noopener">Get a quote from Furry Freight</a></p>`)}
    ${col('Meet part of the way', `<p>${DRIVES[S].meet} Read more about <a href="transportation.html">bringing your puppy home</a>.</p>`)}
  </div>
</section>
<section class="band band-warm good-to-know">
  <div class="wrap three-up">
    ${col('Deposits', dep)}
    ${col('Health', health)}
    ${col(DRIVES[S].lawTitle, DRIVES[S].law)}
  </div>
</section>`;
  };
  for (const S of statePages) {
    const pups = D.puppies.filter((p) => stateOf(p.br) === S).sort(byStanding);
    const open = pups.filter((p) => !p.placed);
    const shown = open.length ? open : pups;
    const brs = breedersListing.filter((b) => stateOf(b) === S);
    const breedsHere = [...new Map(shown.map((p) => [p.b.slug, p.b])).values()].sort((a, c) => a.name.localeCompare(c.name));
    const towns = [...new Set(brs.map((b) => String(b.city || '').trim()).filter(Boolean))];
    const lead = leadOf(shown);
    const price = priceSpan(shown);
    // The opening is one paragraph, then the puppies, then the rest, so a phone reaches the puppies on its first
    // screen (Alex, 2026-12-28).
    // Indiana keeps its earlier layout until its search tests are read on April 1, 2027.
    const aboutAsBefore = `<section class="band" id="about-these-puppies">
  <div class="wrap">
    <h2>Breeds and buying tips</h2>
    <div class="prose no-cap" style="margin-top:1rem">
      ${breedsHere.length ? `<p>Breeds listed in ${esc(S)} right now: ${linkList(breedsHere.map((x) => [pageFor.breed(x.slug), x.name]))}.</p>` : ''}${S === 'Indiana' && indianaBreedLinks() ? `\n      <p>${indianaBreedLinks()}</p>` : ''}
      ${stateFacts(shown)}
      <p>Before you choose, read our <a href="tips-on-buying-a-puppy.html">tips on buying a puppy</a>, and ask the breeder about the parents, their health testing and what the puppy goes home with.</p>
      <p>See the <a href="${pageFor.stateBreeders(S)}">dog breeders in ${esc(S)}</a> who list here, or <a href="puppies.html">every puppy on Puppy Connection</a>.${S === 'Indiana' ? ` Coming from the Fort Wayne area? See the <a href="${pageFor.nearFortWayne}">puppies near Fort Wayne</a>.` : ''}</p>
    </div>
  </div>
</section>`;
    const aboutCards = `<section class="band" id="about-these-puppies">
  <div class="wrap">
    <h2>Breeds and buying tips</h2>
    ${breedsHere.length ? `<p class="st-lead">Breeds listed in ${esc(S)} right now${buildNow < TESTS_READ && breedsHere.every((x) => NO_NEW_LINK.has(x.slug)) ? ':' : ''}</p>\n    ${breedChips(breedsHere)}` : ''}
    <div class="st-pair">
      ${stateFacts(shown) ? box('Deposits and health', stateFacts(shown)) : ''}
      ${box('Before you choose', `<p>Read our <a href="tips-on-buying-a-puppy.html">tips on buying a puppy</a>, and ask the breeder about the parents, their health testing and what the puppy goes home with.</p><p>See the <a href="${pageFor.stateBreeders(S)}">dog breeders in ${esc(S)}</a> who list here, or <a href="puppies.html">every puppy on Puppy Connection</a>.</p>`)}
    </div>
    <div class="st-wide">${deliveryBox(S, 'Have your puppy delivered')}</div>
  </div>
</section>`;
    // A state with a map keeps its breeds last, on white, and names what breeders in Indiana have as well.
    const moreNear = hasDrive(S) ? breedsOf(indianaOpen).filter((x) => !open.some((p) => p.b.slug === x.slug)) : [];
    const aboutPlain = `
<section class="band breeds-near" id="about-these-puppies">
  <div class="wrap">
    <h2>Breeds in ${esc(S)} and nearby</h2>
    ${open.length ? `<p>Listed in ${esc(S)} right now: ${breedNames(breedsHere)}.</p>` : ''}
    ${moreNear.length ? `<p>Breeders in Indiana also have ${breedNames(moreNear)}. See the <a href="${pageFor.statePuppies('Indiana')}">puppies for sale in Indiana</a>.</p>` : ''}
    ${notListed}
    <p>Before you choose, read our <a href="tips-on-buying-a-puppy.html">tips on buying a puppy</a>, and ask the breeder about the parents and their health testing. See the <a href="${pageFor.stateBreeders(S)}">dog breeders in ${esc(S)}</a> who list here.</p>
  </div>
</section>`;
    const pupBody = `<main id="statePuppies">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem">
  <div class="wrap ${stateTop(S)}">
    <div>
    <h1>Puppies for sale in ${esc(S)}</h1>
    <div class="prose" style="margin-top:1rem">
      <p>These are the puppies listed by breeders in ${esc(S)}${towns.length ? `, from ${esc(towns.slice(0, 6).join(', ').replace(/, ([^,]*)$/, ' and $1'))}` : ''}. Each one is raised and sold by the breeder named on its page, and you connect with that breeder or their designated representative.</p>
      ${hasDrive(S) ? '' : '<p><a href="#about-these-puppies">Breeds and buying tips</a></p>'}
    </div>
    ${hasDrive(S) ? topRow(S) : statePick('puppies', S)}
    </div>
    ${statePicture(S)}
  </div>
</section>
<section class="band${hasDrive(S) ? '' : ' band-warm'}" id="available"${hasDrive(S) ? ' style="padding-top:1.4rem"' : ''}>
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">${open.length ? 'Available now' : 'Recently listed'}</p><h2>Puppies in ${esc(S)}</h2></div><a class="link-more" href="puppies.html">All puppies</a></div>
    ${fairGrid(shown, `No puppies are listed in ${esc(S)} at the moment.`)}
  </div>
</section>
${hasDrive(S) ? driveSection(S, shown) + aboutPlain : S === 'Indiana' && buildNow < TESTS_READ ? aboutAsBefore : aboutCards}
</main>`;
    if (!acrossTheLine.has(S)) write(pageFor.statePuppies(S), {
      noindex: !pups.length,
      title: `Puppies for Sale in ${S} | Puppy Connection`,
      desc: withTail(`${open.length} ${open.length === 1 ? 'puppy' : 'puppies'} for sale from small family breeders in ${S}${price ? `, priced ${price}` : ''}.`, 'See each puppy and connect with its breeder or their designated representative.', 155),
      body: pupBody, trail: [['Available puppies', `${base}puppies.html`], [`Puppies in ${S}`, `${base}${pageFor.statePuppies(S)}`]],
      image: absolute(lead && (isWix(lead.src) ? wix(lead.src, 1200, 630) : shareSrc(lead.src))),
      ld: [{ '@type': 'ItemList', name: `Puppies for sale in ${S}`, numberOfItems: shown.length,
        itemListElement: shown.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.puppy(p.slug)}`, name: `${p.name}, ${p.b.name}` })) }],
      images: shown.slice(0, 20).map((p) => imageUrl(p.photos[0])),
    });
    // Amber's wording, 2026-12-26 (Alex approved the layout the same day). Her first two paragraphs sit above the
    // breeders and the other three below them, so the breeders stay near the top on a phone. A state with more than
    // eight breeds names the six with the most puppies, and the breeds question lists them all. The deposit and
    // goes-home figures sit in the answers, so each state's page says something the others do not.
    const breedCount = (b) => shown.filter((p) => p.b.slug === b.slug).length;
    const named = breedsHere.length > 8
      ? [...breedsHere].sort((a, c) => breedCount(c) - breedCount(a) || a.name.localeCompare(c.name)).slice(0, 6).sort((a, c) => a.name.localeCompare(c.name))
      : breedsHere;
    const breedLinks = named.map((x) => `<a href="${pageFor.breed(x.slug)}">${esc(x.name)}</a>`);
    const heartSet = breedLinks.length ? `${/^[AEIOU]/.test(named[0].name) ? 'an' : 'a'} ${breedLinks.length > 2 ? `${breedLinks.slice(0, -1).join(', ')}, or ${breedLinks.at(-1)}` : breedLinks.join(' or ')}` : '';
    const breederFaq = [
      [`How do I find a reputable dog breeder in ${S}?`,
        ['<p>Look for a breeder who puts health, temperament and responsible breeding first, and who is happy to answer your questions. Visit in person when you can and see where the puppies are raised. If you live too far away, ask for a video call so you can watch the puppy play.</p>',
          `<p>Each breeder on this page has a profile with their town, their breeds and their puppies, so you can learn about them before you get in touch. Our <a href="tips-on-buying-a-puppy.html">tips on buying a puppy</a> cover what to look for.</p>`]],
      ['What questions should I ask a dog breeder before buying a puppy?',
        ['<p>Ask how the puppies are raised and socialized, what the parents are like, and whether you can meet them. Ask what health testing the parents have had, which vaccinations, deworming and vet checkups the puppy has had, and what goes home with the puppy. Ask what the health guarantee covers and whether a deposit can be refunded, and get both in writing.</p>']],
      [`What dog breeds are available in ${S}?`,
        [breedsHere.length ? `<p>${open.length ? `Breeders in ${esc(S)} have these breeds listed right now` : `Breeders in ${esc(S)} have recently listed these breeds`}: ${linkList(breedsHere.map((x) => [pageFor.breed(x.slug), x.name]))}.</p>` : `<p>No breeds are listed in ${esc(S)} right now.</p>`, stateFacts(shown)]],
      ['What health testing should I look for when choosing a puppy?',
        ['<p>It depends on the breed. Ask whether the parents have been tested for the conditions common to their breed, such as hip dysplasia, heart issues and eye disorders, and ask to see the results. When a breeder has added the parents\' health testing, it shows on the puppy\'s page. Your vet can tell you which tests matter most for the breed you choose.</p>']],
      ['How do I contact a breeder through Puppy Connection?',
        ['<p>Open a puppy\'s page or the breeder\'s page and use the contact details there, such as a phone number, an email address or a website. You will talk with the breeder or their designated representative, and you buy the puppy from the breeder, not from Puppy Connection.</p>']],
    ];
    const faqText = (h) => h.replace(/<\/p><p>/g, ' ').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
    const brBody = `<main id="stateBreeders">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem">
  <div class="wrap ${stateTop(S)}">
    <div>
    <h1>Dog breeders in ${esc(S)}</h1>
    <div class="prose" style="margin-top:1rem">
      <p>Finding the right puppy starts with finding the right breeder. If you're looking for dog breeders in ${esc(S)}, we'd love to introduce you to some of the small, family breeders who share their puppies here on Puppy Connection.</p>
      <p>${heartSet ? `Whether you have your heart set on ${heartSet}, or you're still discovering which breed might be the best fit for your family, this is a wonderful place to start.` : `If you're still discovering which breed might be the best fit for your family, this is a wonderful place to start.`}</p>
    </div>
    ${statePick('breeders', S)}
    </div>
    ${statePicture(S)}
  </div>
</section>
<section class="band band-warm">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Listing now</p><h2>Breeders in ${esc(S)}</h2></div><a class="link-more" href="breeders.html">All breeders</a></div>
    <div class="grid grid-4 two-wide">${brs.map((b) => breederCard(b)).join('')}</div>
  </div>
</section>
<section class="band" id="questions">
  <div class="wrap">
    <div class="two-thirds">
    <h2>Get to know your breeder</h2>
    <div class="prose no-cap">
      <p>We believe that getting to know the people behind your puppy is an important part of welcoming a new four-legged family member. Take some time to explore our ${esc(S)} breeder profiles, learn about their breeding programs, meet their available puppies, and ask questions about personality, parent dogs, health testing, and how their puppies are raised.</p>
      <p>One of the things we love about Puppy Connection is that you get to connect with the breeder or their designated representative. It's your opportunity to build a relationship, have meaningful conversations, and make an informed decision without unnecessary complications.</p>
      <p>Ready to meet your new best friend? Explore our available <a href="${pageFor.statePuppies(S)}">puppies for sale in ${esc(S)}</a>, get to know the breeders above, or browse our <a href="breeds.html">breed information</a> and <a href="tips-on-buying-a-puppy.html">helpful resources for bringing home a new puppy</a>. We're glad you're here!</p>
    </div>
    <h2 class="stack-title">Questions families ask</h2>
    ${breederFaq.map(([q, a]) => `<div class="stack-q"><h3>${esc(q)}</h3><div class="prose no-cap">${a.join('')}</div></div>`).join('\n    ')}
    </div>
  </div>
</section>
</main>`;
    write(pageFor.stateBreeders(S), {
      noindex: !pups.length,
      title: `Dog Breeders in ${S} | Puppy Connection`,
      desc: withTail(`The small family dog breeders in ${S} who list puppies on Puppy Connection.`, 'See each breeder\'s puppies and connect with the breeder or their designated representative.', 155),
      body: brBody, trail: [['Breeders', `${base}breeders.html`], [`Breeders in ${S}`, `${base}${pageFor.stateBreeders(S)}`]],
      ld: [{ '@type': 'ItemList', name: `Dog breeders in ${S}`, numberOfItems: brs.length,
        itemListElement: brs.map((b, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.breeder(b.slug)}`, name: b.name })) },
      { '@type': 'FAQPage', mainEntity: breederFaq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: faqText(a.filter(Boolean).join('')) } })) }],
    });
  }
  for (const S of acrossTheLine) {
    const nearby = D.puppies.filter((p) => !p.placed && p.availability === 'available' && [...NEAR_FROM[S], S].includes(stateOf(p.br)));
    const inState = fairPuppies(nearby.filter((p) => stateOf(p.br) === S && p.photos.length));
    const seen = new Set(inState.map((p) => p.b.slug));
    // Each state starts at its own place in the list, so the pages show different puppies of the same breed.
    const all = fairPuppies(nearby).filter((p) => p.photos.length), k = Math.round(all.length * { Ohio: 0, Kentucky: .34, Wisconsin: .67 }[S]);
    const shown = [...all.slice(k), ...all.slice(0, k)].filter((p) => !seen.has(p.b.slug) && seen.add(p.b.slug));
    const from = [...new Set(nearby.map((p) => stateOf(p.br)))].sort();
    // The breeds each state searches for by name most often (keyword pull 2027-01-01), shown first where they are listed.
    const WANTED = {
      Ohio: ['miniature-dachshund', 'english-bulldog', 'pembroke-welsh-corgi', 'yorkshire-terrier', 'boston-terrier', 'mini-bernedoodle'],
      Wisconsin: ['labrador-retriever', 'golden-retriever', 'miniature-dachshund', 'chihuahua', 'cavapoo', 'german-shepherd', 'shih-tzu', 'pug', 'pembroke-welsh-corgi', 'english-bulldog'],
      Kentucky: ['miniature-dachshund', 'golden-retriever', 'labrador-retriever', 'german-shepherd', 'chihuahua', 'cane-corso', 'yorkshire-terrier', 'english-bulldog', 'maltipoo', 'cavapoo'],
    }[S];
    shown.sort((a, c) => ((WANTED.indexOf(a.b.slug) + 1) || 99) - ((WANTED.indexOf(c.b.slug) + 1) || 99));
    shown.unshift(...inState);
    write(pageFor.statePuppies(S), {
      title: `Puppies for Sale Near ${S} | Puppy Connection`,
      desc: withTail(`Puppies for ${S} families from small family breeders in ${andList(from)}, with prices, drive times and delivery options.`, 'Connect with the breeder.', 155),
      trail: [['Available puppies', `${base}puppies.html`], [`Puppies near ${S}`, `${base}${pageFor.statePuppies(S)}`]],
      ld: [{ '@type': 'ItemList', name: `Puppies for sale near ${S}`, numberOfItems: shown.length,
        itemListElement: shown.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.puppy(p.slug)}`, name: `${p.name}, ${p.b.name}` })) }],
      images: shown.slice(0, 20).map((p) => imageUrl(p.photos[0])),
      body: `<main id="nearPuppies">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem">
  <div class="wrap ${stateTop(S)}">
    <div>
    <h1>Puppies for sale near ${esc(S)}</h1>
    <div class="prose" style="margin-top:1rem">
      <p>${(!inState.length && DRIVES[S].intro || ((x) => `These puppies are with small family breeders in ${x}, and they can go home to ${esc(S)}. You can drive over to meet the puppy or have it delivered.`))(andList(from.map((x) => (x === S ? esc(x) : `<a href="${pageFor.statePuppies(x)}">${esc(x)}</a>`))))}</p>
    </div>
    ${topRow(S)}
    </div>
    ${statePicture(S)}
  </div>
</section>
<section class="band" id="available" style="padding-top:1.4rem">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Available now</p><h2>A puppy from each breed</h2></div><a class="link-more" href="puppies.html">All puppies</a></div>
    ${grid(shown, '')}
  </div>
</section>${driveSection(S, nearby)}
<section class="band breeds-near" id="about-these-puppies">
  <div class="wrap">
    <h2>Breeds a drive from ${esc(S)}</h2>${DRIVES[S].popular ? `
    <p>${DRIVES[S].popular}</p>` : ''}
    <p>${breedNames(breedsOf(nearby))}.${wholePrices(nearby) ? ` Prices run from${wholePrices(nearby).replace(', priced', '')}.` : ''}</p>
    ${notListed}
    <p>${DRIVES[S].tips || `Before you choose, read our <a href="tips-on-buying-a-puppy.html">tips on buying a puppy</a>. Each puppy is raised and sold by the breeder named on its page, and you connect with that breeder or their designated representative.`}</p>
  </div>
</section>
</main>`,
    });
  }
  // ---- the first city page, puppies near Fort Wayne (Alex, 2026-12-18; the first city test chosen in the strategy
  // review of 2026-12-10). Families search from the city, while the breeders are in the small towns northwest of it.
  // TOWN_AT holds each Indiana town's center. A breeder in a town missing from it is left off the page and named in
  // the build log, so add the town here when one appears. Miles are straight-line distance times 1.25, an estimate
  // of road distance, and the page says "about".
  {
    const TOWN_AT = {
      syracuse: [41.4278, -85.7525], lagrange: [41.6417, -85.4167], milford: [41.4095, -85.8458], goshen: [41.5823, -85.8345],
      shipshewana: [41.6731, -85.5803], millersburg: [41.5276, -85.6961], topeka: [41.5392, -85.5397], pierceton: [41.2006, -85.7055],
      'rome city': [41.4961, -85.3766], 'new paris': [41.5, -85.8283], nappanee: [41.4428, -86.0014], wakarusa: [41.5361, -86.0208],
      warsaw: [41.2381, -85.853], ligonier: [41.4656, -85.5875], rochester: [41.0647, -86.2158], 'greens fork': [39.8925, -85.0411],
      elkhart: [41.682, -85.9767], middlebury: [41.6753, -85.7061], bristol: [41.7214, -85.8175], 'fort wayne': [41.0793, -85.1394],
      kendallville: [41.4414, -85.2650], auburn: [41.3667, -85.0589], angola: [41.6348, -84.9994], columbia: [41.1573, -85.4883],
    };
    const FW = TOWN_AT['fort wayne'], WITHIN = 90;
    const rad = (x) => x * Math.PI / 180;
    const miles = (a, c) => 3959 * 2 * Math.asin(Math.sqrt(Math.sin(rad(c[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(c[0])) * Math.sin(rad(c[1] - a[1]) / 2) ** 2));
    const unplaced = new Set();
    const roadMiles = (b) => {
      if (stateOf(b) !== 'Indiana') return null;
      const t = TOWN_AT[String(b.city || '').trim().toLowerCase()];
      if (!t) { if (String(b.city || '').trim()) unplaced.add(String(b.city).trim()); return null; }
      return Math.round(miles(FW, t) * 1.25);
    };
    const near = (b) => { const m = roadMiles(b); return m !== null && m <= WITHIN; };
    const open = D.puppies.filter((p) => !p.placed && near(p.br)).sort(byStanding).sort((a, c) => roadMiles(a.br) - roadMiles(c.br));
    // The puppies page's own filter bar and phone sheet, so families can narrow the list by breed, price or name. js/main.js
    // limits it to the slugs on #results and keeps them closest first (Alex, 2026-12-18).
    const pt = fs.readFileSync(path.join(T, 'puppies.html'), 'utf8').replace(/\r\n/g, '\n');
    const fbar = pt.slice(pt.indexOf('    <div class="avail-head"'), pt.indexOf('    <div class="grid grid-4 cols-4" data-daily="some" id="results">')).replace('New listings first', 'Closest first')
      .replace(/ *<span class="ft-wrap" data-wrap="state">.*\n/, '');
    const fs0 = pt.indexOf('  <div class="f-scrim"'), fsheet = pt.slice(fs0, pt.indexOf('</section>', fs0));
    if (fbar.includes('data-wrap="state"') || !fbar.includes('id="availHead"') || !fsheet.includes('f-sheet-body')) throw new Error('Fort Wayne page: the filter bar was not found in puppies.html');
    const brs = breedersListing.filter(near).sort((a, c) => roadMiles(a) - roadMiles(c));
    const towns = [...new Map(brs.map((b) => [String(b.city).trim(), roadMiles(b)])).entries()].sort((a, c) => a[1] - c[1]);
    const breedsHere = [...new Map(open.map((p) => [p.b.slug, p.b])).values()].sort((a, c) => a.name.localeCompare(c.name));
    if (unplaced.size) console.log(`Fort Wayne page: no map point for ${[...unplaced].join(', ')}, so their breeders are left off it (add them to TOWN_AT)`);
    const v = (w) => `img/places/fort-wayne-${w}.webp?v=${hash(fs.readFileSync(path.join(T, `img/places/fort-wayne-${w}.webp`)))}`;
    // Photo: aerial of downtown Fort Wayne on Unsplash (unsplash.com/photos/CDKAIH4Ud7c), free under the Unsplash
    // License, chosen by Alex 2026-12-18.
    const photo = `<figure class="breed-photo" style="margin:0"><img src="${v(1200)}" srcset="${v(800)} 800w, ${v(1200)} 1200w" sizes="(max-width:940px) 1px, 40vw" alt="Downtown Fort Wayne seen from above, with tree-lined streets in front of the skyline" width="1200" height="900" decoding="async" style="width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;display:block"></figure>`;
    const list = (xs) => xs.join(', ').replace(/, ([^,]*)$/, ' and $1');
    write(pageFor.nearFortWayne, {
      scripts: 'data',
      noindex: !open.length,
      title: 'Puppies for Sale near Fort Wayne, Indiana | Puppy Connection',
      desc: withTail(`${open.length} puppies from small family breeders within about an hour and a half of Fort Wayne, Indiana.`, 'Meet the puppy and its parents, and connect with the breeder.', 155),
      trail: [['Puppies', `${base}puppies.html`], ['Near Fort Wayne', `${base}${pageFor.nearFortWayne}`]],
      ld: [{ '@type': 'ItemList', name: 'Puppies for sale near Fort Wayne, Indiana', numberOfItems: open.length,
        itemListElement: open.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.puppy(p.slug)}`, name: `${p.name}, ${p.b.name}` })) }],
      images: open.slice(0, 20).map((p) => imageUrl(p.photos[0])),
      body: `<main id="cityPuppies">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem">
  <div class="wrap">
    <h1>Puppies for sale near Fort Wayne, Indiana</h1>
    <div class="split" style="margin-top:1rem">
      <div class="prose">
        <p>Most of the breeders on Puppy Connection raise their puppies in the small towns northwest of Fort Wayne. Every puppy on this page comes from a small family breeder within about an hour and a half of the city.</p>
        ${towns.length ? `<p>The nearest towns are ${esc(list(towns.slice(0, 6).map(([t, m]) => `${t} (about ${m} miles)`)))}. You visit the breeder, meet the puppy and its parents, and agree the sale with the breeder or their designated representative.</p>` : ''}
        ${breedsHere.length ? `<p>Breeds available near Fort Wayne right now: ${linkList(breedsHere.map((x) => [pageFor.breed(x.slug), x.name]))}.</p>` : ''}
        <p>Before you visit, read our <a href="tips-on-buying-a-puppy.html">tips on buying a puppy</a>. See the <a href="${pageFor.stateBreeders('Indiana')}">dog breeders in Indiana</a> or <a href="puppies.html">every puppy on Puppy Connection</a>.</p>
        ${statePick('puppies')}
      </div>
      ${photo}
    </div>
  </div>
</section>
<section class="band band-warm" id="available">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">${open.length ? 'Available now' : 'Recently listed'}</p><h2>Puppies near Fort Wayne</h2></div><a class="link-more" href="puppies.html">All puppies</a></div>
    ${open.length ? `${fbar}${grid(open, '', `grid grid-4 cols-4" id="results" data-only="${open.map((p) => p.slug).join(' ')}`)}
    <div class="more-row" id="moreRow"></div>` : grid(open, 'No puppies are listed near Fort Wayne at the moment.')}
  </div>
${open.length ? fsheet : ''}</section>
${brs.length ? `<section class="band">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Closest first</p><h2>Breeders near Fort Wayne</h2></div><a class="link-more" href="breeders.html">All breeders</a></div>
    <div class="grid grid-4 two-wide">${brs.map((b) => breederCard(b)).join('')}</div>
  </div>
</section>` : ''}
</main>`,
    });
  }
  // The state pages need a link from the hub. With one state, a "By state" line read oddly (Alex,
  // 2026-10-10), so the state is named in the opening sentence, with "all" or "most" only when the
  // breeders' own records say so. A list of states returns once a second state lists.
  const inState = statesListed.length === 1 ? breedersListing.filter((b) => stateName(b.state) === statesListed[0]).length : 0;
  const stateLink = (S) => `<a href="${pageFor.stateBreeders(S)}">${esc(S)}</a>`;
  const hubLede = statesListed.length === 1 && inState
    ? `Every puppy on this site is raised and sold by one of these breeders, ${inState === breedersListing.length ? 'all of them' : inState * 2 > breedersListing.length ? 'most of them' : 'including breeders'} in ${stateLink(statesListed[0])}. They list their puppies on our site and they handle the sale and the paperwork. For some of them, we also manage their listings and handle conversations with families.`
    : 'Every puppy on this site is raised and sold by one of these breeders. They list their puppies on our site and they handle the sale and the paperwork. For some of them, we also manage their listings and handle conversations with families.';
  const byState = statesListed.length > 1
    ? `<p class="lede" style="margin-top:.8rem">Find breeders by state: ${linkList(statesListed.map((S) => [pageFor.stateBreeders(S), S]))}.</p>`
    : '';

  // ---- the two directory pages, static
  const listSearch = (noun, placeholder, grid) => `<div class="list-search" role="search"><label for="listQ" class="list-search-label">${esc(placeholder)}</label>
<div class="list-search-row"><input id="listQ" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(placeholder)}" data-list-search="#${grid}" data-noun="${noun}"><button type="button" class="list-search-clear" aria-label="Clear search" hidden>&times;</button></div>
<p class="list-search-count" role="status" aria-live="polite"></p></div>`;
  const listNone = (noun) => `<p class="list-search-none" role="status" hidden>No ${noun} match &ldquo;<span class="list-search-q"></span>&rdquo;. <button type="button">Clear the search</button> to see them all.</p>`;
  // Breeds with a puppy available come first, and the rest sit under Between litters, so the list leads with what a
  // family can buy today while every breed page and its guides keep a link (Alex, 2026-12-18).
  const openIn = (b) => D.puppies.some((p) => p.b.slug === b.slug && !p.placed);
  const breedsOpen = listedBreeds.filter(openIn), breedsBetween = listedBreeds.filter((b) => !openIn(b));
  write('breeds.html', {
    title: 'Breeds | Puppy Connection', current: 'breeds.html',
    desc: 'Every breed currently listed on Puppy Connection, with breed guides on size and price, and the puppies available now from family breeders.',
    trail: [['Breeds', `${base}breeds.html`]],
    // Ahrefs crawl 2026-10-28: list pages should carry ItemList data.
    ld: [{ '@type': 'ItemList', name: 'Breeds on Puppy Connection', numberOfItems: listedBreeds.length,
      itemListElement: listedBreeds.map((b, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.breed(b.slug)}`, name: b.name })) }],
    body: `<main id="breedIndex-page">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem"><div class="wrap"><p class="eyebrow">Breeds</p><h1>Find the breed that suits your family</h1>
<p class="lede">Read all about your favorite breeds, find out which one best matches your family and lifestyle, then check out available puppies of that breed!</p></div></section>
<section class="band" style="padding-top:0"><div class="wrap">
<div class="sec-head"><div><p class="eyebrow">Browse by breed</p><h2 class="list-count-h">Breeds available now</h2></div><div class="sec-tools">${listSearch('breeds', 'Search breeds, e.g. Frenchie', 'breedGrid')}<a class="link-more" href="puppies.html">Browse all puppies</a></div></div>
${listNone('breeds')}
<div class="grid grid-4 two-up" id="breedGrid">${breedsOpen.map((b) => breedCard(b)).join('')}</div></div></section>
${breedsBetween.length ? `<section class="band band-warm" id="between-litters"><div class="wrap">
<div class="sec-head"><div><p class="eyebrow">Between litters</p><h2>More breeds to get to know</h2></div></div>
<p class="lede" style="max-width:70ch">Breeders on Puppy Connection have raised these breeds and will list them again. Each breed's page has its guides and the breeders who raise it.</p>
<div class="grid grid-4 two-up" style="margin-top:1.4rem">${breedsBetween.map((b) => breedCard(b)).join('')}</div></div></section>` : ''}
</main>`,
  });
  // Breeders between litters keep a link from the directory, so families and search engines still reach their pages
  // (Alex, 2026-12-18), as one line of names, because most have only a logo to show (Alex, 2026-12-25). They stay out of the main list and the ItemList, which name the breeders listing now.
  const betweenLitters = breedersShown.filter((b) => !breedersListing.includes(b)).sort((a, c) => a.name.localeCompare(c.name));
  // No page says how many breeders there are, on the site, in a state or near a city, so it reads as families and not a
  // tally (Amber, 2026-12-25). Puppy counts stay.
  write('breeders.html', {
    // SEO plan P7. "dog breeders in indiana" is the breeder search, and the network starts in
    // Indiana and the Midwest and grows from there (Alex, 2026-10-07).
    title: 'Dog Breeders in Indiana and the Midwest | Puppy Connection', current: 'breeders.html',
    desc: 'Small family dog breeders in Indiana and the Midwest who list puppies on Puppy Connection. Connect with each breeder or their designated representative.',
    ld: [{ '@type': 'ItemList', name: 'Dog breeders on Puppy Connection', numberOfItems: breedersListing.length,
      itemListElement: breedersListing.map((b, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.breeder(b.slug)}`, name: b.name })) }],
    trail: [['Breeders', `${base}breeders.html`]],
    body: `<main id="breederIndex-page">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem"><div class="wrap"><p class="eyebrow">Directory</p><h1>Dog breeders in Indiana and the Midwest</h1>
<p class="lede">${hubLede}</p>${byState}</div></section>
<section class="band" style="padding-top:0"><div class="wrap">
<div class="sec-head"><div><p class="eyebrow">Currently listing</p><h2 class="list-count-h">Meet the breeders</h2></div><div class="sec-tools">${listSearch('breeders', 'Search by name, town or breed', 'breederGrid')}<a class="link-more" href="puppies.html">Browse all puppies</a></div></div>
${listNone('breeders')}
<div class="grid grid-4 two-wide" id="breederGrid">${breedersListing.map((b) => breederCard(b)).join('')}</div></div></section>
${betweenLitters.length ? `<section class="band" id="between-litters" style="padding-top:0"><div class="wrap">
<p style="max-width:80ch;line-height:1.9;margin:0"><strong>Also on Puppy Connection, between litters:</strong> ${linkList(betweenLitters.map((b) => [pageFor.breeder(b.slug), b.name]))}.</p></div></section>` : ''}
</main>`,
  });

  // ---- the site's own pages (About, How it works, Tips, Reviews, Contact), from build/info-pages.mjs
  // A page's optional photo goes at the top of its side column or under its lead paragraph.
  const withPhoto = (pg) => {
    if (!pg.photo) return pg.body;
    const slot = PHOTO_SLOTS[pg.photo.slot];
    if (!slot) throw new Error(`generate.mjs: ${pg.file} names an unknown photo slot ${pg.photo.slot}`);
    // phoneTop: on a phone the side column falls to the end of the page, so the photo also sits under the
    // opening paragraph there and the side copy is hidden (Amber, 2026-10-30, About and Tips).
    const top = pg.photo.phoneTop;
    const fig = `<figure class="photo-fig ${slot.cls}${top ? ' photo-wide-only' : ''}">${photoImg(pg.photo.n, slot.sizes, { lazy: !!top })}</figure>`;
    const mark = pg.photo.slot === 'aside' ? '<aside' : '<p class="lede">';
    const i = pg.body.indexOf(mark);
    if (i < 0) throw new Error(`generate.mjs: ${pg.file} has no ${mark} for its photo`);
    const at = pg.photo.slot === 'aside' ? pg.body.indexOf('>', i) + 1 : pg.body.indexOf('</p>', i) + '</p>'.length;
    let body = pg.body.slice(0, at) + fig + pg.body.slice(at);
    if (top) {
      const l = body.indexOf('<p class="lede">');
      if (l < 0) throw new Error(`generate.mjs: ${pg.file} has no opening paragraph for its phone photo`);
      const e = body.indexOf('</p>', l) + '</p>'.length;
      body = body.slice(0, e) + `<figure class="photo-fig photo-narrow photo-phone-only">${photoImg(pg.photo.n, '92vw', { lazy: true })}</figure>` + body.slice(e);
    }
    return body;
  };
  for (const pg of INFO_PAGES) {
    write(pg.file, { title: pg.title, desc: pg.desc, trail: [[pg.name, `${base}${pg.file}`]], current: pg.file,
      // Ahrefs crawl 2026-10-28: the buying tips page is an article and says so in its data.
      ld: pg.file === 'tips-on-buying-a-puppy.html' ? [{ '@type': 'Article', headline: pg.name, description: pg.desc, mainEntityOfPage: `${base}${pg.file}`, publisher: { '@type': 'Organization', name: 'Puppy Connection', url: base } }]
        // Amber's questions on How it works, as FAQ data (2026-10-31).
        : pg.faq ? [{ '@type': 'FAQPage', mainEntity: pg.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a.join(' ') } })) }] : [],
      body: `<main id="info-page">
<span id="content" tabindex="-1"></span>
${withPhoto(pg).replaceAll('{{PORTAL}}', portal)}
</main>` });
  }

  // ---- new arrivals (Alex, 2026-12-27). The home row shows one puppy of each breed, so littermates and a breed's
  // other new puppies appear nowhere as new. This lists every available puppy first listed in the last 14 days.
  // published_at is set once, when a listing first goes live, so an edit or a relisting never makes a puppy new.
  // It is named for new arrivals so it does not compete with the home page for "puppies for sale".
  {
    const DAYS = 14, FALLBACK = 12;
    const newest = D.puppies.filter((p) => p.availability === 'available' && Date.parse(p.published_at || ''))
      .sort((x, y) => String(y.published_at).localeCompare(String(x.published_at)) || x.slug.localeCompare(y.slug));
    const recent = newest.filter((p) => Date.parse(p.published_at) > buildNow - DAYS * 864e5);
    const shown = recent.length ? recent : newest.slice(0, FALLBACK);
    const listedOn = (p) => `<span class="card-ready">Listed ${longDate(indianaDate(Date.parse(p.published_at)))}</span>`;
    cardN = 0;
    const cards = shown.map((p) => card(p).replace('<div class="card-foot">', `${listedOn(p)}<div class="card-foot">`)).join('');
    const lede = recent.length ? 'Every available puppy listed in the last 14 days, newest first, with the date its breeder listed it.'
      : shown.length ? 'No breeder has listed a new puppy in the last 14 days. These are the most recent available puppies, newest first, with the date each was listed.'
        : 'No puppies are available right now. New litters appear here as breeders add them.';
    const lead = shown.length ? shown[0].photos[0] : null;
    write('new-puppies.html', {
      title: 'New Arrivals, Just Listed | Puppy Connection',
      desc: recent.length ? 'See the puppies breeders added to Puppy Connection in the last 14 days, newest first, each with its breed, price, ready date and the date it was listed.'
        : 'See the most recent puppies breeders added to Puppy Connection, newest first, each with its breed, price, ready date and the date it was listed.',
      trail: [['New arrivals', `${base}new-puppies.html`]],
      image: absolute(lead && (isWix(lead.src) ? wix(lead.src, 1200, 630) : shareSrc(lead.src))),
      body: `<main id="newPuppies">\n<span id="content" tabindex="-1"></span>
<section class="band" style="padding-bottom:1.4rem">
  <div class="wrap">
    <p class="eyebrow">Just listed</p>
    <h1>New arrivals</h1>
    <p class="lede">${lede}</p>
  </div>
</section>
<section class="band band-warm" id="available">
  <div class="wrap">
    <div class="sec-head"><div><h2>${recent.length ? 'Listed in the last 14 days' : 'Most recently listed'}</h2></div><a class="link-more" href="puppies.html">All puppies</a></div>
    ${cards ? `<div class="grid grid-4 two-up" data-more="20">${cards}</div>` : ''}
  </div>
</section>${alertBox('arrivals', { listed: alertBreeds.filter((b) => listedBreeds.some((x) => x.slug === b.slug)) })}
</main>`,
      ld: shown.length ? [{ '@type': 'ItemList', name: 'New arrivals', numberOfItems: shown.length,
        itemListElement: shown.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.puppy(p.slug)}`, name: `${p.name}, ${p.b.name}` })) }] : [],
      images: shown.slice(0, 20).map((p) => imageUrl(p.photos[0])),
      // Puppies age off this page with the calendar, which is not a change a breeder made. Its date follows the
      // newest listings themselves.
      stamp: `new arrivals ${newest.slice(0, 60).map((p) => `${p.slug} ${p.price}`).join(' ')}`,
    });
  }

  // ---- the concept's own pages, carried over with this site's address, scripts and footer
  for (const f of ['index.html', 'puppies.html', 'list-with-us.html']) {
    let s = withNav(concept(f).split(CONCEPT_BASE).join(base));
    // The home breed grid's placeholder cards carried the first twelve breed names (Alex, 2026-11-01,
    // PageSpeed) until the build wrote the real cards in their place (below, 2026-12-16).
    if (f === 'index.html') {
      // Audit review 2026-12-14: the featured puppies were placeholders until js/main.js drew them, so AI
      // assistants, which read the page without running its script, saw no puppies on the home page. The build
      // now writes the same picks js/main.js makes (the first available puppy with a photo of each breed, in
      // the day's order, twelve as on a computer) in place of the placeholders, and the script still replaces
      // them when it paints. They stay lazy, as the home grids sit below the hero photo (2026-11-01).
      const fa = s.indexOf('id="homeFeatured">');
      const fz = s.indexOf('data-reveal-more="homeFeatured"', fa);
      const skel = '<div class="card is-skel" aria-hidden="true"><div class="card-media"></div><div class="card-body"><div class="card-name">&nbsp;</div><div class="card-breed">&nbsp;</div><div class="card-foot"><span class="price">&nbsp;</span><span class="card-ready">&nbsp;</span></div></div></div>';
      const fseg = fa < 0 || fz < 0 ? '' : s.slice(fa, fz);
      const nSkel = fseg.split(skel).length - 1;
      if (!nSkel) throw new Error('generate.mjs: the home page no longer has the featured puppy placeholders');
      const seenBreed = new Set();
      const picks = fairPuppies(D.puppies).filter((p) => {
        if (p.availability !== 'available' || !p.photos[0] || !p.b.name || seenBreed.has(p.b.name)) return false;
        seenBreed.add(p.b.name);
        return true;
      }).slice(0, nSkel);
      cardN = 2;
      s = s.slice(0, fa) + fseg.replace(skel.repeat(nSkel), picks.map(card).join('')) + s.slice(fz);
      // Site audit 2026-12-16: the breed grid and the breeder strip were also filled only by js/main.js, so the
      // served home page had no link to any breed page. The build now writes the cards js/main.js draws on a
      // computer (every breed in data.js order, and the day's six breeders), and the script
      // still replaces them when it paints, with the phone crop on a phone.
      const ba = s.indexOf('id="breedList">') + 'id="breedList">'.length;
      const bz = s.indexOf('<div class="btn-row reveal-row">', ba);
      const bEnd = s.lastIndexOf('</div>', bz);
      if (ba < 'id="breedList">'.length || bz < 0 || bEnd < ba) throw new Error('generate.mjs: the home page no longer has the breed grid');
      const tileSrc = (u) => (/^media\/[\w-]+$/.test(u) ? `${u}/card` : u);
      const breedTiles = pcBreeds.map((b) => `<a class="card" href="${pageFor.breed(b.slug)}"><div class="card-media">${b.photo ? `<img src="${esc(tileSrc(b.photo))}"${b.photo_pos ? ` style="object-position:${esc(b.photo_pos)}"` : ''} alt="${esc(b.name)}" loading="lazy" decoding="async" ${b.photo_small ? `srcset="${esc(b.photo_small)} 400w, ${esc(b.photo)} 800w" sizes="(max-width:760px) 46vw, 25vw" ` : ''}width="600" height="400">` : ''}</div>`
        + `<div class="card-body"><div class="card-name">${esc(b.name)}</div><div class="card-breed">${pcListings.some((l) => l.breed === b.name && l.status !== 'adopted') ? 'Available now' : 'Between litters'}</div></div></a>`).join('');
      s = s.slice(0, ba) + breedTiles + s.slice(bEnd);
      const strip = '<div class="grid grid-3" id="breederStrip"></div>';
      if (!s.includes(strip)) throw new Error('generate.mjs: the home page no longer has the empty breeder strip');
      const seenBr = new Map();
      for (const l of pcListings) {
        if (!l.breeder_domain || !l.breeder_slug || l.status === 'adopted') continue;
        if (!seenBr.has(l.breeder_slug)) seenBr.set(l.breeder_slug, { slug: l.breeder_slug, name: l.breeder_name || l.breeder_domain, domain: /\.puppyconnection$/.test(l.breeder_domain) ? (l.breeder_place || '') : l.breeder_domain });
      }
      // The day's six come from js/main.js's own function, so the page as built and as painted agree.
      const rotate = (concept('js/main.js').match(/\/\*breeders-for-day\*\/([\s\S]*?)\/\*end-breeders-for-day\*\//) || [])[1];
      if (!rotate) throw new Error('generate.mjs: js/main.js no longer has the breeders-for-day function');
      const { breedersForDay, indianaDay, breederTile } = new Function(`${rotate}\nreturn { breedersForDay, indianaDay, breederTile };`)();
      const topBreeders = breedersForDay([...seenBr.values()], indianaDay(new Date()), 6);
      s = s.replace(strip, `<div class="grid grid-3" id="breederStrip">${topBreeders.map((b) => breederTile(breederTiles[b.slug] || { place: b.domain }, b.name, `href="${pageFor.breeder(b.slug)}"`, esc)).join('')}</div>`);
    }
    // Search review 2026-12-10: the home page and the puppies page link every listed state's
    // puppies page, and the puppies page writes its first 20 cards into the HTML in the order
    // js/main.js draws them (the day's order, fairOrder), so the page carries its listings before
    // the script runs. The script replaces them when it paints, so nothing shows twice.
    const linksLine = f === 'index.html' ? stateLinksLine('See puppies for sale in') : stateLinksLine('See all the puppies for sale in');
    s = s.replace('<!--STATE-LINKS-->', !linksLine ? '' : f === 'index.html'
      ? `<p style="margin:-.8rem 0 1.6rem">${linksLine}${indianaBreedLinks() ? ` ${indianaBreedLinks()}` : ''}</p>` : `<p class="by-state">${linksLine}</p>`);
    if (f === 'puppies.html') {
      // A pending puppy is left out here and in the home row, as an adopted one is (Alex, 2026-12-28).
      const firstCards = fairPuppies(D.puppies.filter((p) => p.availability === 'available')).slice(0, 20);
      cardN = 2;
      s = s.replace('<!--FIRST-CARDS-->', firstCards.map(card).join(''));
      if (!s.includes('    <div class="grid grid-4 cols-4" data-daily="some" id="results">')) throw new Error('generate.mjs: puppies.html no longer has its results grid');
      s = s.replace('    <div class="grid grid-4 cols-4" data-daily="some" id="results">', `    ${staleDay}<div class="grid grid-4 cols-4" data-daily="some" id="results">`);
    }
    s = s.replace(/<meta name="robots"[^>]*>\n/, robots);
    // The concept pages name the staging portal, so the build swaps in the real one (launch, 2026-10-31).
    s = s.split('https://portal.puppyconnection.workers.dev').join(portal);
    s = s.replace(/<script src="data\/data\.js\?v=\d+"><\/script>\n?/, f === 'list-with-us.html' ? '' : `<script src="data/data.js?v=${dataV}"></script>\n`);
    s = s.replace(/js\/main\.js\?v=\d+/, `js/main.js?v=${mainV}`);
    if (f === 'puppies.html') s = s.replace(/(<script src="js\/main\.js\?v=\w+"><\/script>\n?)/, `$1<script src="js/search-count.js?v=${hash(SEARCH_JS)}"></script>\n`);
    // Ahrefs crawl 2026-10-28: the puppy list is drawn in the browser, so its ItemList data names the 50 newest available puppies here.
    if (f === 'puppies.html') {
      const first = D.puppies.filter((p) => p.availability === 'available').sort(byStanding).slice(0, 50);
      s = s.replace('</head>', `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'ItemList', name: 'Available puppies', numberOfItems: first.length,
        itemListElement: first.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}${pageFor.puppy(p.slug)}`, name: `${p.name}, ${p.b.name}` })) })}</script>\n</head>`);
    }
    s = withLegal(s);
    s = withAlerts(withSignup(withInfo(s)));
    s = s.replace(FOOTER_BREEDS, FOOTER_NEW + FOOTER_BREEDS + FOOTER_CITIES);
    if (GUIDES.length) s = s.replace('<li><a href="breeds.html">Breeds</a></li>', '<li><a href="breeds.html">Breeds</a></li><li><a href="guides.html">Breed guides</a></li>');
    fs.writeFileSync(path.join(out, f), s);
    pages.push(f);
  }

  // ---- the old query-string addresses send visitors to the new pages
  const stub = (name, kind) => `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="color-scheme" content="light only">\n<meta name="robots" content="noindex">\n<title>Puppy Connection</title>\n<meta name="description" content="This address has moved.">\n<script>(function(){var s=new URLSearchParams(location.search).get('slug');if(s&&/^[a-z0-9-]+$/.test(s))location.replace('${kind}-'+s+'.html');})();</script>\n<meta http-equiv="refresh" content="1; url=${name}">\n</head>\n<body><p><a href="${name}">Continue to Puppy Connection</a></p></body>\n</html>\n`;
  fs.writeFileSync(path.join(out, 'puppy.html'), stub('puppies.html', 'puppy'));
  fs.writeFileSync(path.join(out, 'breed.html'), stub('breeds.html', 'breed'));
  fs.writeFileSync(path.join(out, 'breeder.html'), stub('breeders.html', 'breeder'));

  // ---- 404, served from any depth, so its links are absolute
  const nf = `${headBase.replace(/<meta name="robots"[^>]*>\n/, '')}<meta name="robots" content="noindex">\n<title>Page not found | Puppy Connection</title>\n<meta name="description" content="That page is not on Puppy Connection.">\n`
    + `${fonts.split('href="css/').join('href="/css/')}\n</head>\n<body>\n<main id="content"><section class="band"><div class="wrap"><h1>That page is not here</h1>`
    + '<p class="lede">The puppy may have gone home, or the address may have changed.</p><div class="btn-row"><a class="btn btn-primary" href="/puppies.html">See available puppies</a> <a class="btn" href="/breeds.html">Browse breeds</a></div></div></section></main>\n</body>\n</html>\n';
  fs.writeFileSync(path.join(out, '404.html'), nf);

  // ---- sitemap, robots and the Wix 301 map
  const urls = pages.filter((f) => !unlisted.has(f)).map((f) => (f === 'index.html' ? base : base + f)).sort();
  const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // <lastmod> is the day a page's own content last changed (build/page-dates.mjs), and is left out where nobody knows it.
  const listed = pages.filter((f) => !unlisted.has(f));
  const record = nextRecord(Object.fromEntries(listed.map((f) => [f, pageStamps[f] ? hash(pageStamps[f]) : fingerprint(fs.readFileSync(path.join(out, f), 'utf8'), pageFacts[f])])), pageDates, indianaDate(now));
  fs.writeFileSync(path.join(out, 'page-dates.json'), `${JSON.stringify(record)}\n`);
  const urlEntry = (u) => {
    const changed = (record.pages[u === base ? 'index.html' : u.slice(base.length)] || [])[1];
    const imgs = (pageImages[u] || []).slice(0, 20).map((i) => `\n    <image:image><image:loc>${xml(i)}</image:loc></image:image>`).join('');
    return `  <url><loc>${xml(u)}</loc>${changed ? `<lastmod>${changed}</lastmod>` : ''}${imgs}${imgs ? '\n  ' : ''}</url>`;
  };
  fs.writeFileSync(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.map(urlEntry).join('\n')}\n</urlset>\n`);
  fs.writeFileSync(path.join(out, 'robots.txt'), indexable ? `User-agent: *\nAllow: /\n\nSitemap: ${base}sitemap.xml\n` : 'User-agent: *\nDisallow: /\n');
  const redirects = D.allPuppies.filter((p) => p.legacy_slug).map((p) => `/product-page/${p.legacy_slug} /${pageFor.puppy(p.slug)} 301`).sort();
  // migrations/0113 (Amber, 2026-12-11). A puppy's address follows her name, so each address she had
  // before a rename forwards to her page, and an old address of one taken off the site goes where
  // her current one does. An old address that is some puppy's page now is never forwarded.
  const current = new Set(D.allPuppies.map((p) => p.slug));
  const renamed = D.allPuppies.filter((p) => fs.existsSync(path.join(out, pageFor.puppy(p.slug))))
    .flatMap((p) => (p.old_slugs || []).filter((o) => !current.has(o)).map((o) => `/${pageFor.puppy(o)} /${pageFor.puppy(p.slug)} 301`));
  // The old Wix pages other than puppies (build/legacy-pages.tsv), after the per-puppy lines so a
  // specific puppy wins over the /product-page/* fallback. A breed page is only built while the
  // breed has listings, so a target this build did not write falls back to the breeds index rather
  // than stopping a publish.
  const legacy = fs.readFileSync(path.join(HERE, 'legacy-pages.tsv'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => {
    const [from, to] = l.split('\t');
    let target = to.replace('{portal}', portal.replace(/\/$/, ''));
    if (target.startsWith('/') && !fs.existsSync(path.join(out, target.slice(1)))) target = /^\/breeder-/.test(target) ? '/breeders.html' : '/breeds.html';
    return `${from} ${target} 301`;
  });
  // Workplan A2. A puppy the inactivity schedule took off the site forwards to its breed page, or to
  // the breeds index while that breed has no page, and so does its old Wix address.
  const gone = D.breeds.flatMap((b) => (b.gone || []).map((g) => ({ ...g, to: fs.existsSync(path.join(out, pageFor.breed(MERGED_BREEDS[b.slug] || b.slug))) ? `/${pageFor.breed(MERGED_BREEDS[b.slug] || b.slug)}` : '/breeds.html' })))
    .flatMap((g) => [`/${pageFor.puppy(g.slug)} ${g.to} 301`, ...(g.old_slugs || []).filter((o) => !current.has(o)).map((o) => `/${pageFor.puppy(o)} ${g.to} 301`), ...(g.legacy_slug ? [`/product-page/${g.legacy_slug} ${g.to} 301`] : [])]).sort();
  // Old Wix puppy addresses Google still holds for puppies Wix took down before the import
  // (build/legacy-products.txt, from Search Console 2026-11-14). Each goes to the breed named at the
  // end of its address, so a buyer who searched for a Great Dane lands on Great Danes rather than on
  // every puppy. Wix shortened some breed names, hence the aliases.
  const breedAlias = { 'mini-schnauzer': 'miniature-schnauzer', 'mini-dachshund': 'miniature-dachshund', 'tweenie-dachshund': 'miniature-dachshund', 'english-golden-retriever': 'golden-retriever' };
  const breedPages = fs.readdirSync(out).filter((f) => /^breed-[a-z0-9-]+\.html$/.test(f)).map((f) => f.slice(6, -5));
  const breedFor = (slug) => {
    const alias = Object.keys(breedAlias).find((a) => slug.endsWith(`-${a}`));
    if (alias) return breedPages.includes(breedAlias[alias]) ? breedAlias[alias] : null;
    return breedPages.filter((b) => slug.endsWith(`-${b}`)).sort((a, b) => b.length - a.length)[0] || null;
  };
  const known = new Set([...D.allPuppies, ...D.breeds.flatMap((x) => x.gone || [])].map((p) => p.legacy_slug).filter(Boolean));
  const retired = fs.readFileSync(path.join(HERE, 'legacy-products.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !known.has(l))
    .map((s) => { const b = breedFor(s); return `/product-page/${s} ${b ? `/${pageFor.breed(b)}` : '/breeds.html'} 301`; }).sort();
  // Cloudflare matches a _redirects source exactly, so /about-us/ missed the /about-us rule and
  // answered 404 while 25 linking domains pointed at it (Moz, 2026-11-22). Every old Wix address
  // also answers with a trailing slash, straight to the same page with no second hop. Our own .html
  // pages and the wildcard fallback need no twin. Cloudflare allows 2,000 static rules.
  const withSlash = (lines) => lines.flatMap((l) => {
    const from = l.split(' ')[0];
    return /\*|:|\/$|\.html$/.test(from) ? [l] : [l, `${from}/${l.slice(from.length)}`];
  });
  // A merged breed's page and guides forward to the page and guides it was merged into (MERGED_BREEDS).
  const merged = Object.entries(MERGED_BREEDS).flatMap(([from, to]) => [
    `/${pageFor.breed(from)} /${pageFor.breed(to)} 301`,
    ...['price', 'size'].filter((t) => fs.existsSync(path.join(out, pageFor.guide(`${to}-${t}`)))).map((t) => `/${pageFor.guide(`${from}-${t}`)} /${pageFor.guide(`${to}-${t}`)} 301`),
  ]);
  const allRedirects = [...withSlash([...merged, ...redirects, ...renamed.sort(), ...gone, ...retired]), ...withSlash(legacy)];
  if (allRedirects.filter((l) => !/[*:]/.test(l.split(' ')[0])).length > 2000) console.warn('WARNING: _redirects holds more than the 2,000 static rules Cloudflare allows, so the rules past it are ignored.');
  fs.writeFileSync(path.join(out, '_redirects'), `# Written by build/generate.mjs. Old Wix product pages and a renamed puppy's old addresses go to the puppy's page, puppies taken off the site go to their breed page, old Wix puppies never imported go to their breed (build/legacy-products.txt), then the old Wix pages (build/legacy-pages.tsv). Each old address also answers with a trailing slash.\n${allRedirects.join('\n')}\n`);
  // Stylesheets, scripts and the listing data are linked with ?v= and the number changes with the
  // file, so they keep for a year. The concept's images keep their names when replaced, so a week.
  // Photos from R2 get their headers from the site Worker.
  const forever = '  Cache-Control: public, max-age=31536000, immutable';
  // Security headers (2026-12-20) for every file the asset layer serves. The site Worker sets the
  // same ones on what it answers itself (the home page, /media, /brand, /api), from SECURITY_HEADERS
  // in app/site/static-worker.js, so change both together.
  const security = "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Strict-Transport-Security: max-age=31536000\n  X-Frame-Options: SAMEORIGIN\n  Content-Security-Policy: frame-ancestors 'self'; base-uri 'self'; object-src 'none'; upgrade-insecure-requests\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), usb=(), interest-cohort=()\n";
  fs.writeFileSync(path.join(out, '_headers'), `# Written by build/generate.mjs.\n${security}/css/*\n${forever}\n/js/*\n${forever}\n/data/*\n${forever}\n/img/*\n  Cache-Control: public, max-age=604800\n/fonts/*\n${forever}\n/page-dates.json\n  X-Robots-Tag: noindex\n`);

  // Breeders write their own descriptions, and many use em dashes. Those are their words and are
  // published as written, so check_site.py's dash check is off for the generated site. The site's
  // own wording is checked with it on: dev/publish-test.mjs builds once from data with the
  // breeders' dashes taken out and strictCopy set, and runs every check.
  if (!strictCopy) fs.writeFileSync(path.join(out, '.sitecheck.json'), `${JSON.stringify({ ignore_checks: ['dashes'] }, null, 2)}\n`);

  return { pages: pages.length, puppies: D.allPuppies.length, finished: D.allPuppies.length - D.puppies.length, breeds: listedBreeds.length, breeders: breedersListing.length, breederPages: breedersShown.length, states: statesListed.length, guides: GUIDES.length, topics: TOPICS.length, cities: pages.filter((f) => f.startsWith('puppies-for-sale-near-')).length, unlisted: unlisted.size, redirects: redirects.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataDir = arg('data'), out = arg('out'), datesFile = arg('page-dates');
  if (!dataDir || !out) { console.error('usage: node build/generate.mjs --data <folder> --out <folder> [--templates <folder>] [--base URL] [--portal URL] [--page-dates <record of the live site>] [--indexable]'); process.exit(2); }
  const r = build({
    dataDir: path.resolve(dataDir), out: path.resolve(out), templates: arg('templates', process.env.PC_TEMPLATES),
    base: arg('base', process.env.SITE_URL || 'https://site.puppyconnection.workers.dev/'),
    portal: arg('portal', process.env.PORTAL_ORIGIN || 'https://portal.puppyconnection.workers.dev'),
    pageDates: datesFile && fs.existsSync(datesFile) ? JSON.parse(fs.readFileSync(datesFile, 'utf8')) : null,
    indexable: process.argv.includes('--indexable') || process.env.SITE_INDEXABLE === '1',
  });
  console.log(`generated ${r.pages} pages: ${r.puppies} puppies (${r.finished} in fully adopted litters, unlisted), ${r.breeds} breeds, ${r.breeders} breeders, ${r.redirects} Wix redirects`);
}
