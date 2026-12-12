// A monthly report for each breeder (Amber via Alex, 2026-12-12). Amber reads any breeder's month
// in the admin without signing in as them, prints it and mails it with photos of the puppies they
// have listed, so the breeder sees plainly what Puppy Connection did for them and what is missing.
//
// What is counted, read from lib/stats.js and build/generate.mjs on 2026-12-12:
//   - A view is one opening of a page, by anyone but Puppy Connection's own browsers and the robots
//     that announce themselves. A repeat from one address within a minute counts once.
//   - A click is one tap on the breeder's website, phone, email or Facebook link in the Contact box,
//     the Call, Email or Visit their website button on their kennel page, or a puppy's button to the
//     breeder's own page, to reserve or to place a deposit. These are stored as one number per page
//     per day, so the report never splits them by kind.
// Puppy pages count from 2026-11-01, after migrations/0088 took out the team's own testing, and the
// kennel pages from the same day. Nothing here reads a family's details, a payment or a sign-up.
//
// The whole report for every breeder comes from five queries, because a Worker on the free plan may
// run 50 D1 queries a request and Print all covers every approved breeder at once.

import { esc } from './util.js';

export const REPORT_FROM = '2026-11';
const MONTH_RX = /^\d{4}-(0[1-9]|1[0-2])$/;
// A puppy still marked available this many days after her ready date is flagged (Could do more).
export const LATE_DAYS = 28;

const pad = (n) => String(n).padStart(2, '0');
export function shiftMonth(m, by) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
export function monthDays(m) {
  const [y, mo] = m.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m}-01`, to: `${m}-${pad(last)}` };
}
export function monthName(m) {
  return new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
const shortMonth = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
const longDay = (d) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Every month a report can show, newest first, from November 2026 to this month. */
export function reportMonths(today) {
  const out = [];
  for (let m = today.slice(0, 7); m >= REPORT_FROM; m = shiftMonth(m, -1)) out.push(m);
  return out;
}

/** The month asked for, or last month by default. Never before counting began or after this month. */
export function pickMonth(asked, today) {
  const now = today.slice(0, 7);
  if (asked && MONTH_RX.test(asked) && asked >= REPORT_FROM && asked <= now) return asked;
  const last = shiftMonth(now, -1);
  return last < REPORT_FROM ? REPORT_FROM : last;
}

/**
 * The month's report for the breeders named, or for every approved breeder when ids is null.
 * Returns one object per breeder in business-name order.
 */
export async function breederReports(env, ids, month, today) {
  const cur = monthDays(month);
  const prevMonth = shiftMonth(month, -1);
  const prev = monthDays(prevMonth);
  const to = cur.to < today ? cur.to : today;
  const prevCounted = prevMonth >= REPORT_FROM;
  const only = ids ? ` AND b.id IN (${ids.map(() => '?').join(',')})` : " AND b.status = 'approved'";
  const binds = ids || [];

  const breeders = (await env.DB.prepare(
    `SELECT b.id, b.status, bp.business_name, bp.contact_name, bp.city, bp.state, bp.slug
       FROM breeders b JOIN breeder_profiles bp ON bp.breeder_id = b.id
      WHERE 1 = 1${only} ORDER BY bp.business_name COLLATE NOCASE`,
  ).bind(...binds).all()).results;
  if (!breeders.length) return [];
  const want = breeders.map((b) => b.id);
  const inList = `(${want.map(() => '?').join(',')})`;

  const puppyRows = (await env.DB.prepare(
    `SELECT p.id, p.breeder_id, p.name, p.sex, p.availability, p.publication_state, p.payment_state, p.operator_hold,
            p.inactive_stage, p.stage_at, p.hold_kind, p.expires_at, p.published_at, p.placed_at, l.ready_on, br.name AS breed,
            p.id IN (SELECT id FROM public_puppies) AS is_public,
            (SELECT COUNT(*) FROM photos ph WHERE ph.puppy_id = p.id AND (ph.quality IS NULL OR ph.quality = 'pass')) AS photos,
            (SELECT ph.id || '|' || COALESCE(ph.r2_key, '') || '|' || COALESCE(ph.external_url, '') || '|' || COALESCE(ph.focus_x, '') || '|' || COALESCE(ph.focus_y, '')
               FROM photos ph WHERE ph.puppy_id = p.id AND (ph.quality IS NULL OR ph.quality = 'pass') ORDER BY ph.position LIMIT 1) AS cover
       FROM puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id
      WHERE p.breeder_id IN ${inList} AND p.publication_state != 'archived'
      ORDER BY p.name COLLATE NOCASE`,
  ).bind(...want).all()).results;

  const statRows = (await env.DB.prepare(
    `SELECT s.puppy_id, p.breeder_id,
            SUM(CASE WHEN s.day >= ? THEN s.views ELSE 0 END) AS views, SUM(CASE WHEN s.day >= ? THEN s.clicks ELSE 0 END) AS clicks,
            SUM(CASE WHEN s.day <= ? THEN s.views ELSE 0 END) AS prev_views, SUM(CASE WHEN s.day <= ? THEN s.clicks ELSE 0 END) AS prev_clicks
       FROM puppy_stats s JOIN puppies p ON p.id = s.puppy_id
      WHERE s.day BETWEEN ? AND ? AND p.breeder_id IN ${inList} GROUP BY s.puppy_id`,
  ).bind(cur.from, cur.from, prev.to, prev.to, prev.from, to, ...want).all()).results;

  const slugs = breeders.filter((b) => b.slug).map((b) => `breeder-${b.slug}`);
  const pageRows = slugs.length ? (await env.DB.prepare(
    `SELECT page, SUM(CASE WHEN day >= ? THEN views ELSE 0 END) AS views, SUM(CASE WHEN day >= ? THEN clicks ELSE 0 END) AS clicks,
            SUM(CASE WHEN day <= ? THEN views ELSE 0 END) AS prev_views, SUM(CASE WHEN day <= ? THEN clicks ELSE 0 END) AS prev_clicks
       FROM page_stats WHERE day BETWEEN ? AND ? AND page IN (${slugs.map(() => '?').join(',')}) GROUP BY page`,
  ).bind(cur.from, cur.from, prev.to, prev.to, prev.from, to, ...slugs).all()).results : [];

  const ret = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mailing_address'").first();
  const returnAddress = ret ? String(ret.value).trim() : '';

  const statsBy = Object.fromEntries(statRows.map((r) => [r.puppy_id, r]));
  const pageBy = Object.fromEntries(pageRows.map((r) => [r.page, r]));
  const lateBefore = new Date(Date.parse(`${today}T00:00:00Z`) - LATE_DAYS * 86400000).toISOString().slice(0, 10);
  const zero = { views: 0, clicks: 0, prev_views: 0, prev_clicks: 0 };

  return breeders.map((b) => {
    const mine = puppyRows.filter((p) => p.breeder_id === b.id).map((p) => {
      const s = statsBy[p.id] || zero;
      const [photoId, r2, ext, fx, fy] = (p.cover || '').split('|');
      return { ...p, cover: undefined, is_public: !!p.is_public, views: s.views, clicks: s.clicks, prev_views: s.prev_views, prev_clicks: s.prev_clicks,
        photo: p.cover ? { url: r2 ? `/media/${photoId}/card` : ext, fx: fx === '' ? null : Number(fx), fy: fy === '' ? null : Number(fy) } : null };
    });
    const page = (b.slug && pageBy[`breeder-${b.slug}`]) || zero;
    const pups = { views: 0, clicks: 0, prev_views: 0, prev_clicks: 0 };
    for (const r of statRows.filter((x) => x.breeder_id === b.id)) for (const k of Object.keys(pups)) pups[k] += r[k];
    const listed = mine.filter((p) => p.is_public && p.availability !== 'placed')
      .sort((x, y) => (x.availability === y.availability ? 0 : x.availability === 'available' ? -1 : 1) || y.views - x.views || x.name.localeCompare(y.name));
    const goneHome = mine.filter((p) => p.is_public && p.availability === 'placed');
    // Puppies no longer on the site that families still opened this month, so the totals add up.
    const offSite = mine.filter((p) => !p.is_public && (p.views || p.clicks));
    return {
      id: b.id, status: b.status, business_name: b.business_name, contact_name: b.contact_name || null,
      city: b.city || null, state: b.state || null, return_address: returnAddress,
      month, prev_month: prevMonth, prev_counted: prevCounted, partial: to < cur.to ? to : null,
      kennel: { views: page.views, clicks: page.clicks, prev_views: page.prev_views, prev_clicks: page.prev_clicks, has_page: !!b.slug },
      puppies: pups,
      total: { views: page.views + pups.views, clicks: page.clicks + pups.clicks, prev_views: page.prev_views + pups.prev_views, prev_clicks: page.prev_clicks + pups.prev_clicks },
      listed, gone_home: { count: goneHome.length, views: goneHome.reduce((n, p) => n + p.views, 0), clicks: goneHome.reduce((n, p) => n + p.clicks, 0) },
      off_site: { count: offSite.length, views: offSite.reduce((n, p) => n + p.views, 0), clicks: offSite.reduce((n, p) => n + p.clicks, 0) },
      drafts: mine.filter((p) => p.publication_state === 'draft').length,
      more: couldDoMore(mine, { from: cur.from, lateBefore }),
    };
  });
}

const her = (p) => (p.sex === 'male' ? 'him' : p.sex === 'female' ? 'her' : 'them');
const she = (p) => (p.sex === 'male' ? 'he is' : p.sex === 'female' ? 'she is' : 'they are');

/** Names in a sentence: "Abel", "Abel and Andre", "Abel, Andre and Axel". */
const names = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const shortDay = (d) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

/**
 * The Could do more list: what would help families find this breeder's puppies, each with what to
 * do in the portal. It reads the puppies as they stand today, since that is what the breeder can fix.
 * Puppies that need the same thing share one item, so a large kennel's list stays short on paper.
 */
export function couldDoMore(pups, { from, lateBefore }) {
  const out = [];
  const item = (kind, list, one, many) => { if (list.length) out.push({ kind, puppies: list.map((p) => p.name), text: list.length === 1 ? one(list[0]) : many(list) }); };
  const drafts = pups.filter((x) => x.publication_state === 'draft');
  item('draft', drafts.filter((p) => !p.photos),
    (p) => `${p.name} is saved but not listed, so families cannot see ${her(p)} yet. In the portal, add photos of ${her(p)} under Litters and puppies, then list ${her(p)} under Pay to list.`,
    (l) => `${names(l.map((p) => p.name))} are saved but not listed, so families cannot see them yet. In the portal, add their photos under Litters and puppies, then list them under Pay to list.`);
  item('draft', drafts.filter((p) => p.photos),
    (p) => `${p.name} is saved with photos but not listed, so families cannot see ${her(p)} yet. In the portal, list ${her(p)} under Pay to list.`,
    (l) => `${names(l.map((p) => p.name))} are saved with photos but not listed, so families cannot see them yet. In the portal, list them under Pay to list.`);
  const shown = pups.filter((x) => x.publication_state !== 'draft');
  item('photo', shown.filter((p) => p.inactive_stage === 'offline' || (p.operator_hold && p.hold_kind === 'photos')),
    (p) => `${p.name} is off the site until a new photo is added. In the portal, open ${p.name} under Litters and puppies and add a recent photo.`,
    (l) => `${names(l.map((p) => p.name))} are off the site until each has a new photo. In the portal, open each one under Litters and puppies and add a recent photo.`);
  item('photo', shown.filter((p) => p.inactive_stage === 'reminded_1' || p.inactive_stage === 'reminded_2'),
    (p) => `${p.name} needs a new photo to stay on the site. In the portal, open ${p.name} under Litters and puppies and add a recent photo.`,
    (l) => `${names(l.map((p) => p.name))} each need a new photo to stay on the site. In the portal, open each one under Litters and puppies and add a recent photo.`);
  item('late', pups.filter((x) => x.is_public && x.availability === 'available' && x.ready_on && x.ready_on < lateBefore && !x.inactive_stage)
    .sort((x, y) => (x.ready_on < y.ready_on ? -1 : 1)),
    (p) => `${p.name} was ready to go home on ${longDay(p.ready_on)} and still shows as available. If ${she(p)} home with a family, press Mark placed beside ${her(p)} in the portal. If not, a recent photo shows families how ${she(p)} growing.`,
    (l) => `These puppies were ready to go home more than four weeks ago and still show as available: ${names(l.map((p) => `${p.name} (${shortDay(p.ready_on)})`))}. For any that are home with a family, press Mark placed in the portal. For the rest, a recent photo shows families how they are growing.`);
  const ended = pups.filter((x) => !x.is_public && x.publication_state !== 'draft' && x.availability !== 'placed').map((p) => ({ ...p,
    ended: p.inactive_stage === 'removed' ? p.stage_at : p.publication_state === 'expired' ? p.expires_at : null })).filter((p) => p.ended && p.ended.slice(0, 10) >= from);
  item('ended', ended,
    (p) => `${p.name}'s listing ended on ${longDay(p.ended)}. If ${she(p)} still looking for a home, add a recent photo in the portal and list ${her(p)} again.`,
    (l) => `The listings for ${names(l.map((p) => p.name))} have ended. For any still looking for a home, add a recent photo in the portal and list them again.`);
  return out;
}

// ------------------------------------------------------------------ the printed page

const num = (n) => Number(n || 0).toLocaleString('en-US');

function compare(r, key) {
  if (!r.prev_counted) return `<span class="was">Counting began November 1, 2026</span>`;
  return `<span class="was">${esc(shortMonth(r.prev_month))}: ${num(r.total[`prev_${key}`])}</span>`;
}

function puppyCard(p) {
  const pos = p.photo && p.photo.fx != null ? ` style="object-position:${Math.round(p.photo.fx * 100)}% ${Math.round(p.photo.fy * 100)}%"` : '';
  const img = p.photo ? `<img src="${esc(p.photo.url)}" alt="${esc(p.name)}" loading="eager"${pos}>` : '<span class="nophoto">No photo yet</span>';
  return `<li class="pup">${img}<b>${esc(p.name)}</b><span class="pup-sub">${esc(p.breed)}${p.availability === 'pending' ? ', pending' : ''}</span>`
    + `<span class="pup-num">${plural(p.views, 'view')}, ${plural(p.clicks, 'click')}</span></li>`;
}
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : (many || `${one}s`)}`;

/** One breeder's report as an HTML fragment, a page or two on paper. */
export function reportHtml(r, opts = {}) {
  const portal = (opts.portal || '').replace(/^https?:\/\//, '');
  const greet = r.contact_name ? `Hi ${esc(r.contact_name.split(/\s+/)[0])},` : `Hello from Puppy Connection,`;
  const month = monthName(r.month);
  const town = [r.city, r.state].filter(Boolean).join(', ');
  const lines = [r.contact_name, r.business_name, town].filter(Boolean).map(esc);
  const row = (label, s) => `<tr><th scope="row">${label}</th><td>${num(s.views)}</td><td>${num(s.clicks)}</td>`
    + `<td class="prev">${r.prev_counted ? `${num(s.prev_views)} views, ${num(s.prev_clicks)} clicks` : 'Not counted yet'}</td></tr>`;
  const extra = [
    r.gone_home.count ? `${plural(r.gone_home.count, 'puppy', 'puppies')} you marked placed ${r.gone_home.count === 1 ? 'is' : 'are'} still on the site, with ${plural(r.gone_home.views, 'view')} this month.` : '',
    r.off_site.count ? `${plural(r.off_site.count, 'puppy', 'puppies')} no longer listed had ${plural(r.off_site.views, 'view')} before leaving the site.` : '',
  ].filter(Boolean).join(' ');
  return `<article class="report" data-breeder="${esc(r.id)}">
<header class="letterhead">
  <div class="from"><img class="logo" src="/logo-charcoal.webp?v=1" alt="Puppy Connection" width="600" height="314">${r.return_address ? `<p>${esc(r.return_address)}</p>` : ''}</div>
  <div class="dated"><b>Your month on Puppy Connection</b><span>${esc(month)}${r.partial ? `, through ${esc(longDay(r.partial))}` : ''}</span></div>
</header>
<address class="to">${lines.join('<br>')}</address>
<section class="lead">
  <p>${greet}</p>
  <p>Here is how families found ${esc(r.business_name)} on puppy-connection.com in ${esc(month)}${r.partial ? ' so far' : ''}. Thank you for listing your puppies with us.</p>
</section>
<section class="figures" aria-label="This month in numbers">
  <div class="fig"><b>${num(r.total.views)}</b><span>Page views</span>${compare(r, 'views')}</div>
  <div class="fig"><b>${num(r.total.clicks)}</b><span>Clicks to reach you</span>${compare(r, 'clicks')}</div>
  <div class="fig"><b>${num(r.listed.length)}</b><span>Puppies listed now</span><span class="was">Available or pending today</span></div>
</section>
<section class="where keep">
  <h2>Where families found you</h2>
  <table><thead><tr><th scope="col">Page</th><th scope="col">Views</th><th scope="col">Clicks</th><th scope="col" class="prev">${esc(shortMonth(r.prev_month))}</th></tr></thead>
  <tbody>${r.kennel.has_page ? row('Your kennel page', r.kennel) : ''}${row("Your puppies' pages", r.puppies)}</tbody></table>
  ${extra ? `<p class="small">${esc(extra)}</p>` : ''}
</section>
<section class="pups">
  <h2>Your puppies on the site now</h2>
  ${r.listed.length ? `<ul class="pup-grid">${r.listed.map(puppyCard).join('')}</ul>`
    : '<p>You have no puppies listed right now. Families keep looking every day, so add your next litter in the portal whenever you are ready.</p>'}
</section>
<section class="more">
  <h2>Could do more</h2>
  ${r.more.length ? `<ul class="todo">${r.more.map((m) => `<li>${esc(m.text)}</li>`).join('')}</ul>`
    : r.listed.length ? '<p>Everything we can see is up to date. Thank you for keeping your listings current.</p>' : '<p>Nothing on your past listings needs attention.</p>'}
  ${portal ? `<p class="small">Sign in to the portal at <b>${esc(portal)}</b>.</p>` : ''}
</section>
<footer class="how">A view is one opening of a page, not counting Puppy Connection's own visits or search engine robots. A click is a tap on your website, phone, email or Facebook link, or on a puppy's button to your own page, to reserve or to place a deposit. These are counted together, so the report shows one number for them.</footer>
</article>`;
}

/** The printable page around one or more reports, with the month picker and Print button on screen. */
export function reportPage(reports, opts) {
  const { month, months, title, action, allHref, back } = opts;
  const picker = `<form class="bar no-print" method="get" action="${esc(action)}">
  <a class="btn btn-quiet" href="${esc(back)}">Back to the admin</a>
  <label for="month">Month</label><select id="month" name="month">${months.map((m) => `<option value="${m}"${m === month ? ' selected' : ''}>${esc(monthName(m))}</option>`).join('')}</select>
  <button class="btn" type="submit">Show</button>
  <button class="btn btn-primary" type="button" id="print">Print</button>
  ${allHref ? `<a class="btn btn-quiet" href="${esc(allHref)}">Print all breeders</a>` : `<span class="muted">${reports.length} ${reports.length === 1 ? 'breeder' : 'breeders'}, each starting on a new page</span>`}
</form>`;
  const missing = reports.length === 1 && reports[0].status !== 'approved'
    ? '<p class="note no-print">This breeder is not approved, so they are not on the site.</p>' : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title><link rel="stylesheet" href="/report.css?v=1"></head>
<body>${picker}${missing}<p class="note no-print">No street address is stored for breeders, so the address block shows the name and town only.</p>
<main>${reports.map((r) => reportHtml(r, opts)).join('\n') || '<p class="note">No approved breeders.</p>'}</main>
<script src="/report-print.js?v=1"></script></body></html>`;
}
