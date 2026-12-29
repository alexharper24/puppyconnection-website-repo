// Plan P2.5. Views of a puppy page and clicks through to its breeder.
//
// The public site sends a small beacon when a puppy page opens and when a visitor follows the
// breeder's website, phone or email link. Each one adds 1 to that puppy's count for the UTC
// day. Nothing about the visitor is stored, no cookie is set, and the request's address is
// used only as a rate-limit key that the limiter forgets within a minute.
//
// Since 2026-11-01 every other public page counts the same way in page_stats, a view when it
// opens and a click when a visitor follows a phone, email or off-site link, and each count also
// adds to the day's total for its kind of page in traffic_daily, which the admin's chart reads.

import { now } from './util.js';

// Automated visitors that announce themselves. A beacon from one of these is dropped.
const BOT_RX = /bot\b|bot\/|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|preview|headless|phantom|lighthouse|pagespeed|python|curl|wget|httpclient|okhttp|go-http|java\/|node-fetch|axios|monitor|uptime/i;

export function isStaff(request, env) {
  if (/(?:^|;\s*)pc_staff=1(?:;|$)/.test(request.headers.get('cookie') || '')) return true;
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (!ip || !env || !env.STAFF_IPS) return false;
  return String(env.STAFF_IPS).split(',').map((x) => x.trim()).filter(Boolean)
    .some((x) => (x.endsWith(':') ? ip.toLowerCase().startsWith(x.toLowerCase()) : ip === x));
}

export function isBot(request) {
  const ua = request.headers.get('user-agent') || '';
  if (ua.length < 10 || BOT_RX.test(ua)) return true;
  // Cloudflare marks verified crawlers where bot management data is present.
  if (request.cf && request.cf.botManagement && request.cf.botManagement.verifiedBot) return true;
  return false;
}

const KINDS = { view: 'views', click: 'clicks', page: 'views', pclick: 'clicks' };

// Where the visit began (Alex, 2026-11-19), worked out in the visitor's browser by SOURCE_JS in
// build/generate.mjs and sent as one word. A beacon from a page still holding the older script
// sends none and counts as 'unknown'. Paid is an ad tag or click id on the landing address,
// such as Meta's utm_medium=paid or Google's gclid.
export const SOURCES = ['paid', 'search', 'social', 'ai', 'referral', 'direct', 'unknown'];

// The source counts, written after the main count and apart from it, so a failure here never
// loses the view or click itself.
async function countSource(env, day, kind, page, source, col) {
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO traffic_source_daily (day, kind, source, ${col}) VALUES (?, ?, ?, 1)
         ON CONFLICT (day, kind, source) DO UPDATE SET ${col} = ${col} + 1`,
      ).bind(day, kind, source),
      env.DB.prepare(
        `INSERT INTO page_source_stats (page, day, source, ${col}) VALUES (?, ?, ?, 1)
         ON CONFLICT (page, day, source) DO UPDATE SET ${col} = ${col} + 1`,
      ).bind(page, day, source),
    ]);
    return true;
  } catch { return false; }
}
// Which link a click was (Alex, 2026-12-12), sent as data-k on each counted link by build/generate.mjs
// and kept in click_kinds (migrations/0116). The admin and the breeder report still show one click
// number; this keeps the split so it can be shown later. A page still holding the older script sends
// none and counts as 'unknown'.
export const CLICK_KINDS = ['website', 'phone', 'email', 'facebook', 'breeder_page', 'apply', 'reserve', 'deposit', 'unknown'];

// Written after the main count and apart from it, so a failure here never loses the click itself.
async function countKind(env, day, page, kind) {
  try {
    await env.DB.prepare(
      `INSERT INTO click_kinds (page, day, kind, clicks) VALUES (?, ?, ?, 1)
       ON CONFLICT (page, day, kind) DO UPDATE SET clicks = clicks + 1`,
    ).bind(page, day, kind).run();
    return true;
  } catch { return false; }
}
const SLUG_RX = /^[a-z0-9-]{1,120}$/;

// The kind of page a file name is, for the day's totals in traffic_daily and the admin's chart.
// Puppy pages are counted in puppy_stats and never as a page.
export function pageKind(page) {
  if (page === 'index') return 'home';
  if (page.startsWith('puppy-')) return 'puppy';
  if (page === 'breeds' || page.startsWith('breed-')) return 'breed';
  if (page === 'breeders' || page.startsWith('breeder-')) return 'breeder';
  if (page === 'guides' || page.startsWith('guide-')) return 'guide';
  return 'other';
}

const dailyStmt = (env, day, kind, col) => env.DB.prepare(
  `INSERT INTO traffic_daily (day, kind, ${col}) VALUES (?, ?, 1)
   ON CONFLICT (day, kind) DO UPDATE SET ${col} = ${col} + 1`,
).bind(day, kind);

/**
 * Count one beacon. Always answers 204 with no body, so a caller learns nothing about which
 * slugs exist or whether it was counted. Returns the response and, for tests and logs, why.
 */
export async function recordBeacon(request, env) {
  const done = (why) => ({ why, response: new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }) });
  if (request.method !== 'POST') return done('method');
  // Only the site's own pages may count. A browser always sends Origin on a POST beacon.
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) return done('origin');
  if (isBot(request)) return done('bot');
  // Staff and breeders (Alex, 2026-12-21). The admin and the portal set pc_staff on the whole domain, and
  // STAFF_IPS, a Worker secret listing staff addresses (comma separated, an entry ending in ':' is an IPv6
  // prefix), covers a staff phone that never opens either. Both were meant to stop these counts since
  // 2026-11-27 and only the Google Analytics side did.
  if (isStaff(request, env)) return done('staff');
  let body;
  try {
    const text = await request.text();
    if (text.length > 400) return done('size');
    body = JSON.parse(text);
  } catch { return done('shape'); }
  const search = body && body.k === 'search';
  const isPage = body && (body.k === 'page' || body.k === 'pclick');
  const col = search ? 'searches' : KINDS[body && body.k];
  const slug = String((body && body.s) || '');
  if (!col || !SLUG_RX.test(slug)) return done('shape');
  const source = SOURCES.includes(body.c) ? body.c : 'unknown';
  const linkKind = CLICK_KINDS.includes(body.t) ? body.t : 'unknown';
  if (isPage && pageKind(slug) === 'puppy') return done('shape');

  const ip = request.headers.get('cf-connecting-ip') || 'local';
  // At most BEACON_LIMITER's allowance per address a minute across every puppy, and one view
  // and one click per address per puppy a minute, so a reload or a double click counts once.
  if (env.BEACON_LIMITER) {
    const { success } = await env.BEACON_LIMITER.limit({ key: ip });
    if (!success) return done('rate');
  }
  if (env.BEACON_ONCE) {
    const { success } = await env.BEACON_ONCE.limit({ key: `${ip}|${body.k}|${slug}` });
    if (!success) return done('repeat');
  }
  const day = now().slice(0, 10);
  // Workplan A4. A breed chosen in the browse page's filter, counted per breed per day.
  if (search) {
    const breed = await env.DB.prepare('SELECT id FROM breeds WHERE slug = ?').bind(slug).first();
    if (!breed) return done('unknown');
    await env.DB.prepare(
      `INSERT INTO breed_searches (breed_id, day, searches) VALUES (?, ?, 1)
       ON CONFLICT (breed_id, day) DO UPDATE SET searches = searches + 1`,
    ).bind(breed.id, day).run();
    return done('counted');
  }
  // Every other page (2026-11-01). The page must be one the site serves, which the assets answer
  // without touching the database, so a made-up name never becomes a row.
  if (isPage) {
    if (env.ASSETS) {
      const r = await env.ASSETS.fetch(new Request(new URL(`/${slug}.html`, request.url), { method: 'HEAD' }));
      if (!r.ok) return done('unknown');
    }
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO page_stats (page, day, ${col}) VALUES (?, ?, 1)
         ON CONFLICT (page, day) DO UPDATE SET ${col} = ${col} + 1`,
      ).bind(slug, day),
      dailyStmt(env, day, pageKind(slug), col),
    ]);
    await countSource(env, day, pageKind(slug), slug, source, col);
    if (col === 'clicks') await countKind(env, day, slug, linkKind);
    return done('counted');
  }
  const pup = await env.DB.prepare('SELECT id FROM public_puppies WHERE slug = ?').bind(slug).first();
  if (!pup) return done('unknown');
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO puppy_stats (puppy_id, day, ${col}) VALUES (?, ?, 1)
       ON CONFLICT (puppy_id, day) DO UPDATE SET ${col} = ${col} + 1`,
    ).bind(pup.id, day),
    dailyStmt(env, day, 'puppy', col),
  ]);
  await countSource(env, day, 'puppy', `puppy:${pup.id}`, source, col);
  if (col === 'clicks') await countKind(env, day, `puppy:${pup.id}`, linkKind);
  return done('counted');
}

/** One breeder's counts per puppy, for the last `days` days and for all time. */
export async function breederStats(env, breederId, days = 30) {
  const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.slug, br.name AS breed, p.publication_state,
            COALESCE(SUM(CASE WHEN s.day >= ? THEN s.views END), 0) AS views,
            COALESCE(SUM(CASE WHEN s.day >= ? THEN s.clicks END), 0) AS clicks,
            COALESCE(SUM(s.views), 0) AS views_all, COALESCE(SUM(s.clicks), 0) AS clicks_all
       FROM puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id
       LEFT JOIN puppy_stats s ON s.puppy_id = p.id
      WHERE p.breeder_id = ? AND (p.publication_state != 'draft' OR s.puppy_id IS NOT NULL)
      GROUP BY p.id ORDER BY views_all DESC, p.name`,
  ).bind(since, since, breederId).all();
  const total = { views: 0, clicks: 0, views_all: 0, clicks_all: 0 };
  for (const r of results) for (const k of Object.keys(total)) total[k] += r[k];
  // Alex, 2026-11-27. The breeder's own profile page, breeder-<slug>, counted in page_stats.
  const prof = await env.DB.prepare(
    `SELECT COALESCE(SUM(CASE WHEN s.day >= ? THEN s.views END), 0) AS views, COALESCE(SUM(CASE WHEN s.day >= ? THEN s.clicks END), 0) AS clicks,
            COALESCE(SUM(s.views), 0) AS views_all, COALESCE(SUM(s.clicks), 0) AS clicks_all
       FROM breeder_profiles bp JOIN page_stats s ON s.page = 'breeder-' || bp.slug
      WHERE bp.breeder_id = ? AND bp.slug IS NOT NULL`,
  ).bind(since, since, breederId).first();
  return { days, since, total, puppies: results, profile: prof || { views: 0, clicks: 0, views_all: 0, clicks_all: 0 } };
}
