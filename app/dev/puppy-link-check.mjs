// Every puppy link names the puppy it opens (Amber, 2026-12-11: a link reading Aurora opened
// Ainsley's page).
//
// A puppy's page address is built from a slug saved when the puppy was created. Duplicate names
// the copy "<name> copy" and Add puppies names them "Girl 1", so before 2026-12-11 a breeder who
// copied Aurora and renamed the copy Ainsley got Ainsley's page at puppy-aurora-copy-....html. This
// script checks, across every page the site serves:
//
//   address   a puppy page's address names the puppy on the page (the slug starts with her name)
//   text      a link to a puppy page whose text or image alt names a different puppy
//   shared    two puppies at one address, or one puppy at two
//   data      with --data, each puppy record's site address (what the portal's View on site and the
//             admin's page list link to) is a page that shows that puppy, and each old address
//             answers with a 301 to her current page
//   email     the email modules build no puppy page link of their own
//
// Links out to a breeder's own page for a puppy ("See Axel on the breeder's website") are fetched
// too, on a live run, and any that open a page not naming the puppy are listed apart, because the
// breeder sets that address in the portal. --no-outside skips them.
//
//   node app/dev/puppy-link-check.mjs --site https://www.puppy-connection.com [--data <url or file>]
//   node app/dev/puppy-link-check.mjs --dir <built site folder> [--data <data folder>]
//
// It prints every problem and exits 1 when there is any. --json <file> writes the full result.
// Node only, no packages.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');

export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
}

/** True when a puppy page's slug starts with the puppy's own name. */
export function slugNamesPuppy(slug, name) {
  const n = slugify(name);
  return !!n && (slug === n || slug.startsWith(`${n}-`));
}

const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ');
const textOf = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const wordIn = (hay, word) => new RegExp(`(^|[^a-z0-9])${word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(hay.toLowerCase());
const puppySlugOf = (href) => { const m = /^(?:\/|\.\/)?puppy-([^/?#]+)\.html(?:[?#]|$)/.exec(href); return m ? decodeURIComponent(m[1]) : null; };

/** Reads pages from a live site or a built folder. */
function source(opts) {
  if (opts.dir) {
    return {
      list: async () => fs.readdirSync(opts.dir).filter((f) => f.endsWith('.html')),
      get: async (p) => { const f = path.join(opts.dir, p); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; },
      redirect: async (p) => {
        const r = fs.existsSync(path.join(opts.dir, '_redirects')) ? fs.readFileSync(path.join(opts.dir, '_redirects'), 'utf8') : '';
        const line = r.split('\n').find((l) => l.split(' ')[0] === `/${p}`);
        return line ? { status: Number(line.split(' ')[2] || 302), to: line.split(' ')[1].replace(/^\//, '') } : null;
      },
    };
  }
  const base = opts.site.replace(/\/?$/, '/');
  const ua = { 'user-agent': 'Mozilla/5.0 (puppyconnection link check)' };
  const fetchText = async (u) => {
    let last = '';
    for (let i = 0; i < 8; i += 1) {
      try { const r = await fetch(u, { headers: ua }); if (r.status === 404) return null; if (r.ok) return r.text(); last = r.status;
        if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 1000 * (Number(r.headers.get('retry-after')) || 10 * (i + 1)))); continue; } } catch (e) { last = e.message; }
      await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
    }
    throw new Error(`could not fetch ${u} (${last})`);
  };
  return {
    list: async () => {
      const xml = await fetchText(`${base}sitemap.xml`) || '';
      return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/^https?:\/\/[^/]+\//, '')).map((p) => p || 'index.html');
    },
    get: (p) => fetchText(base + p),
    redirect: async (p) => {
      let r;
      for (let i = 0; i < 6; i += 1) { r = await fetch(base + p, { headers: ua, redirect: 'manual' }); if (r.status !== 429) break; await new Promise((ok) => setTimeout(ok, 10000 * (i + 1))); }
      if (r.status < 300 || r.status > 399) return { status: r.status, to: null };
      return { status: r.status, to: new URL(r.headers.get('location'), base + p).pathname.replace(/^\//, '').replace(/\.html$/, '') + '.html' };
    },
  };
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

async function loadData(where) {
  if (!where) return null;
  if (/^https?:/.test(where)) {
    const r = await fetch(where, { headers: { 'user-agent': 'puppyconnection-site-build', accept: 'application/json' } });
    if (!r.ok) throw new Error(`${where} answered ${r.status}`);
    const body = await r.json();
    return { puppies: JSON.parse(body.files['data/puppies.json']), breeds: JSON.parse(body.files['data/breeds.json']) };
  }
  if (where.endsWith('.json')) {
    const body = JSON.parse(fs.readFileSync(where, 'utf8'));
    return { puppies: JSON.parse(body.files['data/puppies.json']), breeds: JSON.parse(body.files['data/breeds.json']) };
  }
  return { puppies: JSON.parse(fs.readFileSync(path.join(where, 'data/puppies.json'), 'utf8')), breeds: JSON.parse(fs.readFileSync(path.join(where, 'data/breeds.json'), 'utf8')) };
}

/** The email modules must not build a puppy page link, since none should need one. */
function emailCheck() {
  const files = ['lib/mail.js', 'lib/email-html.js', 'lib/inactivity.js', 'lib/report-daily.js', 'lib/campaigns.js', 'lib/jobs.js', 'lib/email-results.js'];
  const found = [];
  for (const f of files) {
    const p = path.join(APP, f);
    if (!fs.existsSync(p)) continue;
    fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => { if (/puppy-\$\{|puppy-' *\+|\/puppy-[a-z]/.test(line)) found.push(`${f}:${i + 1}`); });
  }
  return found;
}

export async function check(opts) {
  const src = source(opts);
  const pages = new Map(); // page -> html
  const queue = [...new Set(await src.list())];
  const seen = new Set(queue);
  // Follow links so a page left out of the sitemap is still read.
  while (queue.length) {
    const batch = queue.splice(0, queue.length);
    await pool(batch, opts.site ? 2 : 8, async (p) => {
      const html = await src.get(p);
      if (html == null) return;
      pages.set(p, html);
      for (const m of html.matchAll(/href="([^"#?]+\.html)/g)) {
        let h = m[1];
        if (/^https?:/.test(h)) { if (!opts.site || !h.startsWith(new URL(opts.site).origin)) continue; h = new URL(h).pathname; }
        h = h.replace(/^\//, '');
        if (h.includes('/') || seen.has(h)) continue;
        seen.add(h); queue.push(h);
      }
    });
  }

  // Every record's own page, including those of placed litters that no page links to.
  const data = await loadData(opts.data);
  if (data) {
    const missing = data.puppies.map((p) => `puppy-${p.slug}.html`).filter((f) => !pages.has(f));
    await pool(missing, opts.site ? 2 : 8, async (f) => { const html = await src.get(f); if (html != null) pages.set(f, html); });
  }

  // Every puppy page and the name it shows.
  const puppyPage = new Map(); // slug -> { name, canonical, key }
  for (const [p, html] of pages) {
    const slug = puppySlugOf(p);
    if (!slug) continue;
    const h1 = /<h1 id="dName">([\s\S]*?)<\/h1>/.exec(html);
    if (!h1) continue; // a page that forwards
    const key = (/data-puppy="([^"]+)"/.exec(html) || [])[1] || slug;
    puppyPage.set(slug, { name: textOf(h1[1]), canonical: (/rel="canonical" href="([^"]+)"/.exec(html) || [])[1] || '', key });
  }
  const names = [...new Set([...puppyPage.values()].map((x) => x.name))];

  const problems = { address: [], text: [], shared: [], data: [], email: [] };
  for (const [slug, x] of puppyPage) if (!slugNamesPuppy(slug, x.name)) problems.address.push({ page: `puppy-${slug}.html`, shows: x.name });

  // Links to puppy pages, on every page.
  let links = 0;
  const outside = [];
  for (const [p, html] of pages) {
    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
      const href = (/href="([^"]+)"/.exec(m[1]) || [])[1];
      if (!href) continue;
      const own = opts.site && href.startsWith(new URL(opts.site).origin) ? new URL(href).pathname : href;
      const slug = puppySlugOf(own);
      if (!slug) {
        // A link out to the breeder's own page for this puppy, which the breeder sets in the portal.
        if (/^https?:/.test(href) && /\bon the breeder's website\b/i.test(textOf(m[2]))) outside.push({ on: p, href, label: textOf(m[2]) });
        continue;
      }
      links += 1;
      const target = puppyPage.get(slug);
      if (!target) { problems.text.push({ on: p, href, label: textOf(m[2]), problem: 'opens no puppy page' }); continue; }
      const label = [textOf(m[2]), ...[...m[2].matchAll(/alt="([^"]*)"/g)].map((a) => decode(a[1])), (/aria-label="([^"]*)"/.exec(m[1]) || [])[1] || ''].join(' | ');
      if (wordIn(label, target.name)) continue;
      // The label names another puppy and not this one.
      const other = names.find((n) => n !== target.name && n.length > 2 && wordIn(label, n));
      if (other) problems.text.push({ on: p, href, label: label.slice(0, 120), opens: target.name, names: other });
    }
  }

  // One address per puppy, and one puppy per address.
  const byKey = {};
  for (const [slug, x] of puppyPage) (byKey[x.key] ||= []).push(slug);
  for (const [key, slugs] of Object.entries(byKey)) if (slugs.length > 1) problems.shared.push({ puppy: key, pages: slugs });
  const byCanon = {};
  for (const [slug, x] of puppyPage) if (x.canonical) (byCanon[x.canonical] ||= []).push(slug);
  for (const [c, slugs] of Object.entries(byCanon)) if (slugs.length > 1) problems.shared.push({ canonical: c, pages: slugs });

  // The records the portal and admin link from.
  let oldChecked = 0;
  if (data) {
    const slugs = {};
    for (const p of data.puppies) (slugs[p.slug] ||= []).push(p.name);
    for (const [s, n] of Object.entries(slugs)) if (n.length > 1) problems.shared.push({ slug: s, puppies: n });
    const listed = data.puppies.filter((p) => p.photos && p.photos.length);
    for (const p of data.puppies) {
      const page = puppyPage.get(p.slug);
      if (!slugNamesPuppy(p.slug, p.name)) problems.data.push({ slug: p.slug, name: p.name, problem: 'address names another puppy' });
      if (page && page.name !== p.name) problems.data.push({ slug: p.slug, name: p.name, problem: `page shows ${page.name}` });
      if (!page && listed.includes(p)) problems.data.push({ slug: p.slug, name: p.name, problem: 'no page' });
      for (const old of p.old_slugs || []) {
        if (!page) continue;
        oldChecked += 1;
        const r = await src.redirect(`puppy-${old}.html`);
        if (!r || r.status !== 301 || r.to !== `puppy-${p.slug}.html`) problems.data.push({ slug: old, name: p.name, problem: `old address answers ${r ? `${r.status} ${r.to || ''}` : 'nothing'}, not a 301 to puppy-${p.slug}.html` });
      }
    }
  }
  problems.email = emailCheck().map((at) => ({ at, problem: 'an email builds a puppy page link' }));

  // Links out to a breeder's own puppy page. The breeder types these in the portal, so a mismatch
  // here is theirs to correct and is listed apart, without failing the check.
  const breederLinks = [];
  if (opts.site && opts.outside !== false) {
    const seenOut = new Map();
    await pool(outside, 2, async (x) => {
      const name = (/^See (.+) on the breeder's website$/i.exec(x.label) || [])[1];
      if (!name) return;
      if (!seenOut.has(x.href)) {
        seenOut.set(x.href, (async () => {
          try { const r = await fetch(x.href, { headers: { 'user-agent': 'Mozilla/5.0 (puppyconnection link check)' } }); return r.ok ? await r.text() : `HTTP ${r.status}`; } catch (e) { return `ERR ${e.message}`; }
        })());
      }
      const html = await seenOut.get(x.href);
      const title = textOf(((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html) || /<title>([\s\S]*?)<\/title>/.exec(html) || [])[1]) || html.slice(0, 40));
      if (!wordIn(title, name)) breederLinks.push({ on: x.on, href: x.href, says: name, opens: title.slice(0, 80) });
    });
  }

  const total = Object.values(problems).reduce((n, a) => n + a.length, 0);
  return { pages: pages.size, puppyPages: puppyPage.size, links, outsideLinks: outside.length, breederLinks, oldChecked, records: data ? data.puppies.length : 0, problems, total };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const opts = { site: opt('--site'), dir: opt('--dir') && path.resolve(opt('--dir')), data: opt('--data'), outside: !a.includes('--no-outside') };
  if (!opts.site === !opts.dir) { console.error('usage: node app/dev/puppy-link-check.mjs (--site <url> | --dir <folder>) [--data <url, export.json or folder>] [--json <file>]'); process.exit(2); }
  check(opts).then((r) => {
    console.log(`${r.pages} pages read, ${r.puppyPages} puppy pages, ${r.links} links to puppy pages${r.records ? `, ${r.records} puppy records, ${r.oldChecked} old addresses` : ''}`);
    for (const [kind, list] of Object.entries(r.problems)) {
      console.log(`${kind}: ${list.length}`);
      for (const x of list) console.log(`  ${JSON.stringify(x)}`);
    }
    if (r.breederLinks.length) {
      console.log(`breeder's own pages (set by the breeder, listed apart, not counted): ${r.breederLinks.length} of ${r.outsideLinks}`);
      for (const x of r.breederLinks) console.log(`  ${JSON.stringify(x)}`);
    }
    if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(r, null, 2));
    console.log(r.total ? `FAIL: ${r.total} problems` : 'PASS: every puppy link names the puppy it opens');
    process.exit(r.total ? 1 : 0);
  }).catch((e) => { console.error(e.stack || e.message); process.exit(2); });
}
