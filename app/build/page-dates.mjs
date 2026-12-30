// The date each page last changed, for <lastmod> in the sitemap (Alex, 2026-12-27).
//
// Google uses <lastmod> only while it matches real changes to a page's main text, structured data or
// links. A record's updated_at does not, because the inactivity, expiry and plan jobs move it with
// nothing on the page changing. So the build takes a fingerprint of each page's own content and moves
// a page's date only when its fingerprint differs from the one the live site was built with.
//
// Where the record lives. Nothing persists between Workers Builds runs, so page-dates.json ships with
// the pages and the next build reads it back from the live site (build/ci-build.sh). It is deployed
// with the pages it describes, so a build that fails, or a rollback, leaves pages and dates in step.
//
// A page with no entry in an existing record is new today. With no record at all, every page is taken
// as it stands with no date, because nobody knows when it last changed, and it gains one at its next
// real change. The build date is never stamped on a page that did not change.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Raise this when fingerprint() itself changes. The next build then keeps every date and only takes
// the new fingerprints, so a change to this file never looks like 340 changed pages.
export const RECORD_VERSION = 1;

const DATE = /^\d{4}-\d\d-\d\d$/;

/** The day in Indiana, YYYY-MM-DD, wherever the build runs. */
export const indianaDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Indiana/Indianapolis', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

/**
 * What a page says, without the header, footer, styling, ?v= numbers, or anything that changes with
 * the calendar alone: the home page's breeders of the day, the daily order of the puppies (data-daily, where
 * "all" lists every puppy and "some" only the day's first ones), and the "Ready now" wording, which stands
 * for a ready date. A puppy page's description carries that wording too, so the page passes facts, what its
 * description is written from, to stand in for it.
 */
export function pageContent(html, facts = '') {
  const head = html.slice(0, html.indexOf('</head>'));
  const pick = (re) => (head.match(re) || ['', ''])[1];
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const a = html.indexOf('<main'), z = html.lastIndexOf('</main>');
  if (a < 0 || z < a) throw new Error('page-dates.mjs: a page in the sitemap has no <main>');
  let main = html.slice(a, z);
  const strip = main.indexOf('id="breederStrip"');
  if (strip >= 0) {
    const end = main.indexOf('</section>', strip);
    main = main.slice(0, main.lastIndexOf('<', strip)) + main.slice(end);
  }
  main = main.replace(/(<div\b[^>]*\bdata-daily="(all|some)"[^>]*>)((?:\s*<a\b[^>]*\bclass="card[\s\S]*?<\/a>)*)/g,
    (m, tag, which, cards) => tag + (which === 'all' ? (cards.match(/<a\b[\s\S]*?<\/a>/g) || []).map((c) => c.replace(/ data-fair="[^"]*"/, '')).sort().join('') : ''));
  // The guides' phone button repeats the side column's link to the breed page, so it is not new content (2026-12-30).
  main = main
    .replace(/<p class="guide-cta">[\s\S]*?<\/p>/g, '')
    .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/(<span class="card-ready"(?: data-ready="([^"]*)")?[^>]*>)[^<]*/g, (m, tag, ready) => ` ${ready || ''} `)
    .replace(/<div><dt>Ready to go home<\/dt><dd>[^<]*<\/dd><\/div>/g, ' ')
    // Links and photo descriptions count, and the rest of the markup does not.
    .replace(/<[^>]+>/g, (t) => ['href', 'alt'].map((n) => (t.match(new RegExp(` ${n}="([^"]*)"`)) || ['', ''])[1]).filter(Boolean).map((v) => ` [${v}] `).join('') || ' ');
  return [pick(/<title>([\s\S]*?)<\/title>/), facts || pick(/<meta name="description" content="([^"]*)"/), ...ld, main]
    .join('\n').replace(/([?&](?:amp;)?)v=[\w.-]+/g, '$1').replace(/\s+/g, ' ').trim();
}

export const fingerprint = (html, facts) => createHash('sha256').update(pageContent(html, facts)).digest('hex').slice(0, 16);

/**
 * The new record. prints is { file: fingerprint }, prev the record the live site was built with or
 * null, and today the day the build runs. Returns { version, pages: { file: [fingerprint, date or null] } }.
 */
export function nextRecord(prints, prev, today) {
  if (!DATE.test(today)) throw new Error(`page-dates.mjs: ${today} is not a date`);
  const known = prev && prev.pages && typeof prev.pages === 'object' ? prev.pages : null;
  const sameWay = known && prev.version === RECORD_VERSION;
  const pages = {};
  for (const file of Object.keys(prints).sort()) {
    const was = known && Array.isArray(known[file]) ? known[file] : null;
    const date = was && DATE.test(was[1] || '') ? was[1] : null;
    pages[file] = [prints[file], !known ? null : !was ? today : sameWay && was[0] !== prints[file] ? today : date];
  }
  return { version: RECORD_VERSION, pages };
}

/** The live record, or null when the site has none yet or it cannot be read. */
export async function fetchRecord(url, { tries = 4, wait = 2000 } = {}) {
  let why = '';
  for (let i = 0; i < tries; i += 1) {
    if (i) await new Promise((r) => setTimeout(r, wait * i));
    try {
      const res = await fetch(`${url}?at=${Date.now()}`, { headers: { accept: 'application/json', 'user-agent': 'puppyconnection-site-build' } });
      if (res.status === 404) return { record: null, why: 'the live site has no record yet' };
      if (!res.ok) { why = `answered ${res.status}`; continue; }
      const r = await res.json();
      if (r && r.pages && typeof r.pages === 'object') return { record: r, why: '' };
      why = 'is not a page date record';
    } catch (e) { why = e.message; }
  }
  return { record: null, why: `${url} ${why}`, failed: true };
}

//   node build/page-dates.mjs <file to write> <record url> [another url for the same record] [starting record]
// The starting record is a file used only when the live site answers that it has no record.
// Writes nothing when there is no record to read, so the build goes on and a listing is never held up by a date.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, ...rest] = process.argv.slice(2);
  const urls = rest.filter((x) => /^https?:/.test(x)), start = rest.find((x) => !/^https?:/.test(x));
  if (!file || !urls.length) { console.error('usage: node build/page-dates.mjs <file to write> <record url> [another url] [starting record]'); process.exit(2); }
  let got = null;
  for (const u of urls) { got = await fetchRecord(u); if (!got.failed) break; }
  if (got.record) {
    fs.writeFileSync(file, JSON.stringify(got.record));
    console.log(`page dates: read the live record of ${Object.keys(got.record.pages).length} pages`);
  } else if (got.failed) console.log(`WARNING: page dates: ${got.why}. Every page starts again with no date and gains one at its next change.`);
  else if (start && fs.existsSync(start)) { fs.copyFileSync(start, file); console.log(`page dates: ${got.why}, so ${start} is used`); }
  else console.log(`page dates: ${got.why}`);
}
