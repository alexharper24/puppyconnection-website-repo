// Amber's operator screens (spec sections 6.4 and 7). Behind Cloudflare Access when deployed,
// and behind DEV_IDENTITY on localhost in the simulation. Everything an operator does to a
// breeder's record keeps that record's breeder_id and is written to the audit log (test 8).

import {
  now, addDays, slugify, clean, cents, HttpError, notFound, forbidden, bad, json, readJson,
  requireSameOrigin, SECURITY_HEADERS, withHeaders, gate, showTestNotices, ulid, isLocal,
} from '../lib/util.js';
import {
  loadBreeder, settings, auditStmt, dirtyStmt, checkVersion, littersWithPuppies, photoUrl,
  profileFields, profileStmt, profileBefore, noticeContactChange, profileMissing, extrasFields, breederBreeds, brandUrl, serveBrand,
  litterFields, puppyFields, litterInput, puppyInput, currentTerms, contactChanges, puppySet, puppyValues, loadReference, puppySlugStmts,
} from '../lib/store.js';
import { sendMail } from '../lib/mail.js';
import { videoUrls, removeVideo, streamMode, createUpload, refreshVideo, hostOf, MAX_UPLOAD_BYTES } from '../lib/stream.js';
import { listReports, closeReport } from '../lib/reports.js';
import { pageKind, SOURCES } from '../lib/stats.js';
import { reasonText, photoCheckMode, checkPhoto } from '../lib/photocheck.js';
import { photoPassedStmts } from '../lib/inactivity.js';
import { identify } from './identity.js';
import {
  kennelPeople, checkNewPerson, addPersonStmts, removePersonStmts, makeMainStmts, sendInvitation, resetAuthenticatorStmts,
  accessStmts, ACCESS_HOW, newAuthToken, signInsEndStmts, HANDOFF_MINUTES, checkMakeMain, onKennel, EMAIL_RX,
} from '../lib/accounts.js';
import { checkLitterParents, parentsFor, documentsFor, storeParentPhoto, storeParentCard } from '../lib/parents.js';
import { serveParentPhoto, serveDocument } from '../lib/media.js';
import { loadGuarantee, guaranteeView, guaranteeFile, signingsFor, signingView, signedCopy, sentFile } from '../lib/guarantees.js';
import { buildExport } from '../lib/export.js';
import { runJob, JOBS } from '../lib/jobs.js';
import { KEEP } from '../lib/retention.js';
import { provider, handleEvent } from '../lib/payments.js';
import { siteStatus, publishNow } from '../lib/publish.js';
import { csvResponse } from '../lib/csv.js';
import { alertReport, alertSettings } from '../lib/breed-alerts.js';
import { clearAlertStmts, addSubscriber, parseSubscriberCsv, readSubscriberRows, EMAIL_OK, FAMILY_LIST, mailingLists, listById, resolveList } from '../lib/subscribers.js';
import { mailingAddress, startCampaign, runCampaigns, sendCampaignTest, audienceCount, audienceOf, renderCampaign, unknownFields, pictureIds, ADDRESS_NOT_SET, campaignList,
  isBreederAudience, breederRecipients, campaignKennel, startBreederCampaign } from '../lib/campaigns.js';
import { emailLogoUrl } from '../lib/email-html.js';
import { cleanImage, saveWebpCopies, hasWebpCard } from '../lib/images.js';
import { randomToken } from '../lib/util.js';
import { resetDemo, demoResetAllowed, RESET_PHRASE } from '../lib/demo.js';
import {
  checklist, checklistSummary, checklistItem, addChecklistItem, editChecklistItem, tickChecklistItem, moveChecklistItem,
  archiveChecklistItem, commentChecklistItem, addChecklistPart, editChecklistPart, tickChecklistPart, moveChecklistPart, archiveChecklistPart,
} from '../lib/checklist.js';
import { focusBody, focusStmt, focusBinds, parentFocusStmt } from '../lib/focusedit.js';
import { listWithoutPayment, litterCompIds } from '../lib/listing.js';
import { checkDates, checkOldBirth, checkSpelling, checkColor, checkBirthKept, checkLitterGap, checkDescription, checkPhotoShared, checkEditorStatus, recordQuestions } from '../lib/checks.js';
import { keyInfo, issueKey, revokeKey } from '../lib/autolist.js';
import { adminPlans, adminKennelPlan, setPlanSettings, plansOn, planRow, setPlanStopping } from '../lib/plans.js';
import { breederReports, pickMonth, reportMonths, reportPage, monthName } from '../lib/breeder-report.js';

/** The scheduled jobs, their last run, and a way to run one now (lib/jobs.js). */
async function listJobs(req, env) {
  const { results } = await env.DB.prepare('SELECT * FROM job_runs').all();
  const by = Object.fromEntries(results.map((r) => [r.job, r]));
  // Breed alerts show once sending is on (migrations/0131).
  const { send } = await alertSettings(env);
  return json(Object.keys(JOBS).filter((j) => j !== 'breed_alerts' || send).map((job) => ({ job, ...(by[job] || {}), last_result: by[job]?.last_result ? JSON.parse(by[job].last_result) : null })));
}
async function runJobNow(req, env, ctx, name, who) {
  requireSameOrigin(req);
  if (!JOBS[name]) throw notFound();
  const r = await runJob(env, name);
  await auditStmt(env, 'operator', who.email, 'job.run', 'job', name, null, r).run();
  return json(r, r.ok ? 200 : 500);
}

async function whoami(req, env, ctx, id, who) {
  return json({ email: who.email, name: who.person.name, role: who.person.role, dev: who.dev,
    payments_mode: env.PAYMENTS_MODE || 'off', email_mode: env.EMAIL_MODE || 'off', portal: env.PORTAL_ORIGIN,
    // Workplan A11. The public site, for the Visit site link.
    site: String(env.SITE_ORIGIN || '').replace(/\/+$/, '') || null,
    // Plan P7.3. Staging shows no test-copy notice, but the mailbox link stays while EMAIL_MODE is log.
    notices: showTestNotices(env),
    // Plan P5.1. Reset demo data shows its button only where the server allows it.
    demo_reset: demoResetAllowed(env), demo_phrase: RESET_PHRASE });
}

async function stats(req, env) {
  const one = (sql, ...b) => env.DB.prepare(sql).bind(...b).first().then((r) => r.n);
  const t = now();
  const site = await env.DB.prepare('SELECT * FROM site_state WHERE id = 1').first();
  return json({
    queue: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'pending' AND profile_submitted_at IS NOT NULL"),
    open_reports: await one("SELECT COUNT(*) AS n FROM listing_reports WHERE status = 'open'"),
    photo_review: await one("SELECT COUNT(*) AS n FROM photos WHERE quality = 'review'"),
    signing_up: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'pending' AND profile_submitted_at IS NULL"),
    approved: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'approved'"),
    suspended: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'suspended'"),
    declined: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'declined'"),
    public_puppies: await one('SELECT COUNT(*) AS n FROM public_puppies'),
    drafts: await one("SELECT COUNT(*) AS n FROM puppies WHERE publication_state = 'draft'"),
    held: await one('SELECT COUNT(*) AS n FROM puppies WHERE operator_hold = 1'),
    open_checkouts: await one("SELECT COUNT(*) AS n FROM checkouts WHERE status = 'open' AND expires_at > ?", t),
    needs_review: await one("SELECT COUNT(*) AS n FROM checkouts WHERE status = 'needs_review'"),
    // Subscription plans. Kennels whose plan card failed, shown before any listing comes down.
    plan_failed: await one("SELECT COUNT(*) AS n FROM breeder_plans WHERE status = 'past_due'"),
    unpublished_changes: site.generation - site.published_generation,
    // Plan P2.7. Breeders who asked to close their account and have not been followed up yet.
    close_requests: await one('SELECT COUNT(DISTINCT breeder_id) AS n FROM account_requests WHERE withdrawn_at IS NULL AND resolved_at IS NULL'),
  });
}

// ------------------------------------------------------------------ overview figures
// The overview Alex approved on 2026-12-21 (hs-seo-data/puppyconnection/2026-12-21-admin-overview).
// Every figure is a live query, sent as one batch. Traffic and contacts read traffic_daily, a row a
// day per kind of page, so a week costs a few dozen rows rather than every puppy's counts. A week is
// the last 7 whole UTC days, because today is still counting. Staff get the figures and the nudges;
// the last 30 days of growth and money go to owners only (Alex, 2026-12-21), decided here and not in
// the browser.
const CLICK_KINDS_FROM = '2026-12-12'; // migrations/0116, when click_kinds began counting.
const CONTACT_KINDS = ['website', 'phone', 'email', 'facebook', 'breeder_page', 'apply', 'reserve'];
// A puppy a family can still ask about: on the site and not yet placed.
const FOR_SALE = "pp.availability <> 'placed'";
const NUDGE_SQL = {
  // Approved breeders with nothing on the site a family could still ask about.
  no_live: `b.status = 'approved' AND NOT EXISTS (SELECT 1 FROM public_puppies pp WHERE pp.breeder_id = b.id AND ${FOR_SALE})`,
  // Live, not placed, on the site for over 7 days, and not one view in the last 7 whole days.
  no_views: (since, before) => `${FOR_SALE} AND (pp.published_at IS NULL OR pp.published_at < '${before}')
    AND NOT EXISTS (SELECT 1 FROM puppy_stats s WHERE s.puppy_id = pp.id AND s.day >= '${since}' AND s.views > 0)`,
};
const dayOf = (iso) => iso.slice(0, 10);
function overviewDays() {
  const today = dayOf(now());
  const back = (n) => dayOf(addDays(`${today}T00:00:00Z`, -n));
  return { today, week: back(7), prev: back(14), month: back(30), moving: back(29), monthIso: `${back(30)}T00:00:00Z`, weekIso: `${back(7)}T00:00:00Z` };
}

async function overviewFigures(req, env, ctx, id, who) {
  const d = overviewDays();
  const owner = who.person.role === 'owner';
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b);
  const stmts = [
    q(`SELECT day, SUM(views) AS visits, SUM(CASE WHEN kind = 'puppy' THEN views ELSE 0 END) AS puppy, SUM(clicks) AS contacts
         FROM traffic_daily WHERE day >= ? AND day < ? GROUP BY day ORDER BY day`, d.prev, d.today),
    q(`SELECT COALESCE(SUM(placed_at >= ?), 0) AS placed, COALESCE(SUM(published_at >= ?), 0) AS listed FROM puppies`, d.monthIso, d.monthIso),
    q(`SELECT COUNT(*) AS n FROM breeders b WHERE ${NUDGE_SQL.no_live}`),
    q(`SELECT COUNT(*) AS n FROM public_puppies pp WHERE ${NUDGE_SQL.no_views(d.week, d.weekIso)}`),
    q("SELECT COUNT(*) AS n FROM puppies WHERE publication_state = 'draft'"),
    q("SELECT COUNT(*) AS n FROM breeders WHERE status = 'pending' AND profile_submitted_at IS NULL"),
    // What is moving, over the same 30 days Reports opens on: today and the 29 days before (Alex, 2026-12-29).
    q(`SELECT br.name, COUNT(*) AS n FROM puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id
        WHERE p.availability = 'placed' AND p.placed_at >= ? GROUP BY br.id ORDER BY n DESC, br.name LIMIT 3`, d.moving),
    q(`SELECT bp.business_name AS name, COUNT(*) AS n FROM puppies p JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id
        WHERE p.availability = 'placed' AND p.placed_at >= ? GROUP BY p.breeder_id ORDER BY n DESC, bp.business_name LIMIT 3`, d.moving),
    q(`SELECT p.name, br.name AS breed, SUM(s.views) AS n FROM puppy_stats s JOIN puppies p ON p.id = s.puppy_id JOIN litters l ON l.id = p.litter_id
         JOIN breeds br ON br.id = l.breed_id WHERE s.day >= ? AND p.availability NOT IN ('placed', 'pending') AND EXISTS (SELECT 1 FROM public_puppies pp WHERE pp.id = p.id)
        GROUP BY p.id ORDER BY n DESC, p.name LIMIT 3`, d.moving),
  ];
  const clickFrom = d.month > CLICK_KINDS_FROM ? d.month : CLICK_KINDS_FROM;
  if (owner) stmts.push(
    q("SELECT COUNT(*) AS n FROM breeders WHERE status = 'approved' AND decided_at >= ?", d.monthIso),
    // A payment refunded in full or lost to a dispute is not counted as money in.
    q("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM payments WHERE created_at >= ? AND status NOT IN ('refunded', 'dispute_lost')", d.monthIso),
    q("SELECT (SELECT COUNT(*) FROM public_puppies) AS puppies, (SELECT COUNT(*) FROM breeders WHERE status = 'approved') AS breeders"),
    q(`SELECT kind, SUM(clicks) AS n FROM click_kinds WHERE day >= ? AND day < ? AND kind IN (${CONTACT_KINDS.map(() => '?').join(',')})
         GROUP BY kind ORDER BY n DESC`, clickFrom, d.today, ...CONTACT_KINDS),
  );
  const r = (await env.DB.batch(stmts)).map((x) => x.results);
  // Every day of the two weeks, including a day with no row, so the bars never skip a day.
  const byDay = Object.fromEntries(r[0].map((x) => [x.day, x]));
  const days = [];
  for (let i = 14; i >= 1; i--) {
    const day = dayOf(addDays(`${d.today}T00:00:00Z`, -i));
    const x = byDay[day] || {};
    days.push({ day, visits: x.visits || 0, puppy: x.puppy || 0, contacts: x.contacts || 0 });
  }
  const sum = (list, k) => list.reduce((t, x) => t + x[k], 0);
  const prevWeek = days.slice(0, 7), thisWeek = days.slice(7);
  const pair = (k) => ({ now: sum(thisWeek, k), before: sum(prevWeek, k) });
  const out = {
    week: { from: d.week, to: dayOf(addDays(`${d.today}T00:00:00Z`, -1)) },
    visits: { ...pair('visits'), daily: thisWeek.map((x) => ({ day: x.day, n: x.visits })) },
    puppy_views: pair('puppy'),
    contacts: pair('contacts'),
    placed_30: r[1][0].placed, listed_30: r[1][0].listed,
    nudge: { no_live: r[2][0].n, no_views: r[3][0].n, drafts: r[4][0].n, signing_up: r[5][0].n },
    moving: { breeds: r[6], breeders: r[7], puppies: r[8] },
  };
  if (owner) {
    out.owner = {
      approved_30: r[9][0].n,
      payments_30: { count: r[10][0].n, cents: r[10][0].cents },
      puppies_live: r[11][0].puppies, breeders_approved: r[11][0].breeders,
      contact_kinds: r[12], contact_kinds_from: clickFrom, contact_kinds_partial: clickFrom > d.month,
    };
  }
  return json(out);
}

// ------------------------------------------------------------------ breeders

async function listBreeders(req, env) {
  const status = new URL(req.url).searchParams.get('status');
  const where = status === 'closing' ? 'WHERE b.id IN (SELECT breeder_id FROM account_requests WHERE withdrawn_at IS NULL AND resolved_at IS NULL)'
    : status === 'queue' ? "WHERE b.status = 'pending' AND b.profile_submitted_at IS NOT NULL"
    : status === 'signing_up' ? "WHERE b.status = 'pending' AND b.profile_submitted_at IS NULL"
    // The overview's nudge and growth lines (2026-12-21): approved with nothing for sale on the site,
    // and approved in the last 30 days.
    : status === 'no_live' ? `WHERE ${NUDGE_SQL.no_live}`
    : status === 'new' ? `WHERE b.status = 'approved' AND b.decided_at >= '${overviewDays().monthIso}'`
      : status ? 'WHERE b.status = ?' : '';
  const binds = status && !['queue', 'signing_up', 'closing', 'no_live', 'new'].includes(status) ? [status] : [];
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.email, b.status, b.created_at, b.profile_submitted_at, b.decided_at, b.legacy,
            p.business_name, p.city, p.state, p.slug, p.logo_key,
            (SELECT COUNT(*) FROM puppies x WHERE x.breeder_id = b.id AND x.publication_state != 'archived') AS puppies,
            (SELECT COUNT(*) FROM public_puppies x WHERE x.breeder_id = b.id) AS public_puppies
       FROM breeders b LEFT JOIN breeder_profiles p ON p.breeder_id = b.id ${where}
      ORDER BY b.profile_submitted_at IS NULL, b.profile_submitted_at, b.created_at DESC`,
  ).bind(...binds).all();
  // Alex, 2026-11-12. The logo for the phone row, by the same address as the breeder drawer's.
  for (const r of results) { r.logo_url = brandUrl('', r.id, 'logo', r.logo_key); delete r.logo_key; }
  return json(results);
}

async function breederDetail(req, env, ctx, id) {
  const b = await loadBreeder(env, id);
  if (!b) throw notFound();
  const litters = await littersWithPuppies(env, id);
  const pub = new Set((await env.DB.prepare('SELECT id FROM public_puppies WHERE breeder_id = ?').bind(id).all()).results.map((r) => r.id));
  // Workplan A3. Each puppy's videos, with the player address once Stream has finished.
  const vids = {};
  for (const v of (await env.DB.prepare('SELECT id, puppy_id, stream_uid, status FROM puppy_videos WHERE breeder_id = ? ORDER BY position, created_at').bind(id).all()).results) {
    (vids[v.puppy_id] ||= []).push({ id: v.id, status: v.status, ...(v.status === 'ready' ? videoUrls(env, v.stream_uid, env.PORTAL_ORIGIN || '') : {}) });
  }
  // Workplan A19 and A20. The saved moms and dads, and every document with the private ones, which
  // only operators can open (/media/doc/<id> below).
  const parents = await parentsFor(env, id);
  const docs = {};
  for (const d of await documentsFor(env, id)) if (d.puppy_id) (docs[d.puppy_id] ||= []).push(d);
  for (const l of litters) for (const p of l.puppies) {
    p.photos = p.photos.map((ph) => ({ id: ph.id, url: photoUrl(ph), w: ph.width, h: ph.height, fx: ph.focus_x, fy: ph.focus_y }));
    p.videos = vids[p.id] || [];
    p.documents = docs[p.id] || [];
    p.is_public = pub.has(p.id);
  }
  const checkouts = (await env.DB.prepare('SELECT * FROM checkouts WHERE breeder_id = ? ORDER BY created_at DESC LIMIT 50').bind(id).all()).results;
  const audit = (await env.DB.prepare(
    `SELECT at, actor_type, actor, action, entity, entity_id FROM audit_log
      WHERE (entity = 'breeder' AND entity_id = ?)
         OR entity_id IN (SELECT id FROM puppies WHERE breeder_id = ?)
         OR entity_id IN (SELECT id FROM litters WHERE breeder_id = ?)
         OR entity_id IN (SELECT id FROM checkouts WHERE breeder_id = ?)
      ORDER BY id DESC LIMIT 60`,
  ).bind(id, id, id, id).all()).results;
  // Plan P2.3 and P2.7. The optional profile extras, and an open request to close the account.
  const extras = {
    facebook_url: b.facebook_url || null, breeds: await breederBreeds(env, id),
    logo_url: brandUrl('', id, 'logo', b.logo_key), kennel_url: brandUrl('', id, 'kennel', b.kennel_key),
  };
  const closeRequest = await env.DB.prepare(
    'SELECT id, reason, created_at FROM account_requests WHERE breeder_id = ? AND withdrawn_at IS NULL AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 1',
  ).bind(id).first();
  // A close already marked closed, with when the retention job removes or removed the account (lib/retention.js).
  const closed = await env.DB.prepare(
    'SELECT resolved_at, resolved_by, removed_at FROM account_requests WHERE breeder_id = ? AND withdrawn_at IS NULL AND resolved_at IS NOT NULL ORDER BY resolved_at LIMIT 1',
  ).bind(id).first();
  // Plan P3.2 and P3.4. The private notes, newest first, and which terms version they accepted.
  const terms = await currentTerms(env);
  const breeds = (await env.DB.prepare('SELECT id, name FROM breeds ORDER BY name').all()).results;
  const members = (await env.DB.prepare('SELECT email, name, added_at, joined_at FROM breeder_members WHERE breeder_id = ? ORDER BY added_at').bind(id).all()).results;
  // Workplan A24 to A26. Everyone who signs in to the kennel with where their invitation and
  // authenticator stand, and whether Puppy Connection may open the portal as them.
  const people = await kennelPeople(env, id);
  const access = { on: !!b.manage_access, by: b.manage_access_by, at: b.manage_access_at, how: b.manage_access_how };
  // Workplan A13. The reference they named before submitting, shown beside Approve.
  const reference = await loadReference(env, id);
  // Alex, 2026-11-09. A kennel added in the breeder portal, who added it and how many approved kennels they run.
  const addedRow = await env.DB.prepare("SELECT actor, at FROM audit_log WHERE action = 'breeder.add' AND entity = 'breeder' AND entity_id = ? ORDER BY id LIMIT 1").bind(id).first();
  const added = addedRow ? { by: addedRow.actor, at: addedRow.at,
    runs: (await env.DB.prepare("SELECT COUNT(*) AS n FROM breeders WHERE email = ? AND status = 'approved' AND id != ?").bind(addedRow.actor, id).first()).n } : null;
  // migrations/0105. The kennel's health guarantee and every signing link sent, which operators can
  // print to give the breeder a paper copy (the client, 2026-11-28).
  const guarantee = guaranteeView(await loadGuarantee(env, id), `/guarantees/${id}/file`);
  const signings = (await signingsFor(env, id)).map((r) => signingView(r, '/guarantee-signings'));
  // migrations/0130. Whether the kennel's owner editor has a key for automated listing. The key itself is never stored.
  const listingKey = await keyInfo(env, id);
  return json({ breeder: b, plan: await adminKennelPlan(env, id), listing_key: listingKey, litters, added, parents, checkouts, audit, extras, members, people, access, portal: !!env.PORTAL_ORIGIN, reference, close_request: closeRequest || null, guarantee, signings,
    closed: closed ? { ...closed, remove_after: new Date(Date.parse(closed.resolved_at) + KEEP.closeDays * 86400000).toISOString().slice(0, 19) + 'Z' } : null, notes: await notesFor(env, id),
    terms: { current: terms.version, accepted: b.terms_version || null }, breeds, registries: (await settings(env)).registries });
}

// ------------------------------------------------------------------ operator notes (plan P3.2)

// Private to operators. The breeder never sees them, and neither the site export nor a report
// reads this table. The audit row records that a note was added, never what it says.
const notesFor = async (env, breederId) => (await env.DB.prepare(
  'SELECT id, author, body, created_at FROM operator_notes WHERE breeder_id = ? ORDER BY created_at DESC, id DESC',
).bind(breederId).all()).results;

async function addNote(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const text = clean((await readJson(req)).body, 4000);
  if (!text) throw bad('Write the note first.');
  if (!(await env.DB.prepare('SELECT 1 AS x FROM breeders WHERE id = ?').bind(id).first())) throw notFound();
  const noteId = ulid();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO operator_notes (id, breeder_id, author, body, created_at) VALUES (?, ?, ?, ?, ?)').bind(noteId, id, who.email, text, now()),
    auditStmt(env, 'operator', who.email, 'breeder.note', 'breeder', id, null, { note: noteId }),
  ]);
  return json(await notesFor(env, id), 201);
}

/**
 * Mark a breeder's request to close their account as closed. Nothing is deleted here. The daily
 * retention job removes the account's information 30 days later (lib/retention.js, workplan D1).
 */
async function resolveClose(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const t = now();
  const r = await env.DB.batch([
    env.DB.prepare('UPDATE account_requests SET resolved_at = ?, resolved_by = ? WHERE breeder_id = ? AND withdrawn_at IS NULL AND resolved_at IS NULL').bind(t, who.email, id),
    auditStmt(env, 'operator', who.email, 'account.close_handled', 'breeder', id, null, null),
  ]);
  if (!r[0].meta.changes) throw notFound();
  // A closed account's plan stops at the end of the paid month, so the card is not charged again.
  const plan = plansOn(env) ? await planRow(env, id) : null;
  if (plan && ['active', 'past_due'].includes(plan.status) && !plan.cancel_at_period_end) {
    try { await setPlanStopping(env, { id }, true, ctx); }
    catch (e) { console.error('the plan of a closed account could not be stopped', id, e); }
  }
  return breederDetail(req, env, ctx, id);
}

async function uniqueSlug(env, name, breederId) {
  const base = slugify(name) || 'breeder';
  for (let i = 0; i < 50; i += 1) {
    const s = i ? `${base}-${i + 1}` : base;
    const taken = await env.DB.prepare('SELECT breeder_id FROM breeder_profiles WHERE slug = ? AND breeder_id != ?').bind(s, breederId).first();
    if (!taken) return s;
  }
  throw bad('Could not make a unique address for this breeder.');
}

async function decide(req, env, ctx, id, who, action) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const b = await loadBreeder(env, id);
  if (!b) throw notFound();
  const t = now();
  const rules = {
    approve: { from: ['pending'], to: 'approved', mail: 'approved' },
    decline: { from: ['pending'], to: 'declined', mail: 'declined' },
    suspend: { from: ['approved'], to: 'suspended', mail: 'suspended' },
    reinstate: { from: ['suspended'], to: 'approved', mail: 'reinstated' },
    reopen: { from: ['declined'], to: 'pending', mail: null },
  }[action];
  if (!rules.from.includes(b.status)) throw bad(`A ${b.status} breeder cannot be ${action}d.`);
  if (action === 'approve' && !b.profile_submitted_at) throw bad('This breeder has not submitted their profile yet.');
  const reason = clean(body.reason, 1000);
  if ((action === 'decline' || action === 'suspend') && !reason) throw bad('Add a private reason, for the record.');

  const stmts = [
    env.DB.prepare(
      `UPDATE breeders SET status = ?, decided_at = ?, decided_by = ?, status_reason = ?, updated_at = ?, version = version + 1
         ${action === 'reopen' ? ', profile_submitted_at = NULL' : ''}
       WHERE id = ? AND status = ?`,
    ).bind(rules.to, t, who.email, reason, t, id, b.status),
    auditStmt(env, 'operator', who.email, `breeder.${action}`, 'breeder', id, { status: b.status }, { status: rules.to, reason }),
  ];
  if (action === 'approve' && !b.slug) {
    stmts.push(env.DB.prepare('UPDATE breeder_profiles SET slug = ? WHERE breeder_id = ?').bind(await uniqueSlug(env, b.business_name, id), id));
  }
  if (action !== 'decline' && action !== 'reopen') stmts.push(dirtyStmt(env));
  const res = await env.DB.batch(stmts);
  checkVersion(res[0], 'breeder');
  if (rules.mail) {
    // Alex, 2026-11-09. A kennel added in the portal by someone who runs an approved kennel (drafts_ok)
    // gets the wording for an added kennel rather than a first application.
    ctx.waitUntil(sendMail(env, b.email, rules.mail, {
      business: b.business_name, portalUrl: env.PORTAL_ORIGIN || '', message: clean(body.message, 2000), added: !!b.drafts_ok,
    }).catch((e) => console.error(e)));
  }
  return breederDetail(req, env, ctx, id);
}

/**
 * Add a breeder from the admin (Alex, 2026-11-05), so Amber or Hope can set up a kennel and list for it
 * the same day. The profile is checked by the portal's own rules, and the kennel starts approved with
 * Puppy Connection access recorded as the existing management arrangement, so Manage as this breeder
 * works at once. The breeder accepts the listing terms and confirms they are the seller themselves on
 * first sign-in. An address may already be the main contact of other kennels (migrations/0085). The
 * invitation goes only when the operator ticks it, and a second kennel with the same name is refused
 * once with its name, so a double click does not make two.
 */
async function createBreeder(req, env, ctx, unused, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const email = String(body.email || '').trim().toLowerCase();
  if (!EMAIL_RX.test(email) || email.length > 200) throw bad('Enter a valid email address for the main contact.');
  const f = profileFields(body);
  const missing = profileMissing(f);
  if (missing.length) throw bad(`The profile still needs ${missing.join(', ')}.`);
  const x = await extrasFields(env, body);
  if (body.invite === true) needPortal(env);
  const same = await env.DB.prepare('SELECT b.id, p.business_name FROM breeder_profiles p JOIN breeders b ON b.id = p.breeder_id WHERE p.business_name = ? COLLATE NOCASE LIMIT 1')
    .bind(f.business_name).first();
  if (same && body.allow_duplicate !== true) {
    throw new HttpError(409, `A kennel named ${same.business_name} already exists. Add this one anyway only if it is a different kennel.`, { duplicate: same.id });
  }
  const id = ulid();
  const t = now();
  const slug = await uniqueSlug(env, f.business_name, id);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO breeders (id, email, status, profile_submitted_at, decided_at, decided_by, created_at, updated_at)
       VALUES (?, ?, 'approved', ?, ?, ?, ?, ?)`,
    ).bind(id, email, t, t, who.email, t, t),
    env.DB.prepare(
      `INSERT INTO breeder_profiles (breeder_id, business_name, slug, contact_name, public_phone, public_email, website_url, city, state, description, facebook_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, f.business_name, slug, f.contact_name, f.public_phone, f.public_email, f.website_url, f.city, f.state, f.description, x.facebook_url, t),
    ...x.breed_ids.map((bid) => env.DB.prepare('INSERT INTO breeder_breeds (breeder_id, breed_id) VALUES (?, ?)').bind(id, bid)),
    auditStmt(env, 'operator', who.email, 'breeder.create', 'breeder', id, null, { email, status: 'approved', ...f, ...x }),
    ...accessStmts(env, id, true, { by: who.email, how: ACCESS_HOW.existing, actor: opActor(who), before: 0 }),
    dirtyStmt(env),
  ]);
  // The kennel exists once the batch lands, so an invitation that fails is reported, not thrown.
  let invited = false, inviteError = null;
  if (body.invite === true) {
    try {
      await sendInvitation(env, { breeder: { id, email, business_name: f.business_name }, email, by: 'Puppy Connection', actor: opActor(who), portalOrigin: env.PORTAL_ORIGIN });
      invited = true;
    } catch (e) { console.error(e); inviteError = e.message || 'The invitation could not be sent.'; }
  }
  const out = await (await breederDetail(req, env, ctx, id)).json();
  return json({ ...out, invited, invite_error: inviteError }, 201);
}

async function changeEmail(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const { email } = await readJson(req);
  const addr = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) throw bad('Enter a valid email address.');
  const b = await loadBreeder(env, id);
  if (!b) throw notFound();
  if (addr === String(b.email).toLowerCase()) return breederDetail(req, env, ctx, id);
  // Workplan A25. A person already on this kennel is moved with Make main contact instead. Since
  // migrations/0085 any address may become the main contact here, including the main contact of
  // other kennels, who then signs in to this one with the password they already have.
  if (await env.DB.prepare('SELECT 1 AS x FROM breeder_members WHERE breeder_id = ? AND email = ?').bind(id, addr).first()) {
    throw bad('That address is a person on this kennel. To make them the main contact, use Make main contact.');
  }
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE breeders SET email = ?, updated_at = ? WHERE id = ?').bind(addr, t, id),
    env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE breeder_id = ? AND revoked_at IS NULL').bind(t, id),
    // The old address's links, password and authenticator go with it. The new one gets an invitation.
    ...signInsEndStmts(env, id, b.email, { mainNull: true }),
    auditStmt(env, 'operator', who.email, 'breeder.email', 'breeder', id, { email: b.email }, { email: addr }),
  ]);
  return breederDetail(req, env, ctx, id);
}

// ------------------------------------------------------------------ people, access and Manage as this breeder (workplan A24 to A26)

// Every route here is owner-only, because STAFF_ALLOWED does not name it, except Manage as this breeder,
// which staff have too (Alex, 2026-11-05). The rules for who can be
// added are the portal's own (lib/accounts.js), so the two can never accept different things.

const opActor = (who) => ['operator', who.email];

async function breederOr404(env, id) {
  const b = await loadBreeder(env, id);
  if (!b) throw notFound();
  return b;
}

/** The person on this kennel with this address, or a 400. */
async function personOn(env, b, email) {
  const e = String(email || '').trim().toLowerCase();
  if (e && e === String(b.email).toLowerCase()) return { email: e, main: true };
  const m = await env.DB.prepare('SELECT id, email FROM breeder_members WHERE breeder_id = ? AND email = ?').bind(b.id, e).first();
  if (!m) throw bad('That address does not sign in to this kennel.');
  return { email: m.email.toLowerCase(), main: false, id: m.id };
}

function needPortal(env) {
  if (!env.PORTAL_ORIGIN) throw bad('PORTAL_ORIGIN is not set, so a link to the portal cannot be made.');
  return env.PORTAL_ORIGIN;
}

/**
 * Add a person to a kennel, with the portal's limits, and send them an invitation unless asked not to.
 * Alex, 2026-10-31: `also` names more kennels to give the same person in the same step, such as the
 * Responsible Dog Breeder Network's kennels, and one email covers every kennel added. A kennel added
 * here opens at once, so someone who already has a password gets a notice rather than a link to confirm.
 */
async function addPersonAdmin(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  const body = await readJson(req);
  const email = await checkNewPerson(env, b, body.email);
  const kennels = [b];
  const also = [...new Set((Array.isArray(body.also) ? body.also : []).map(String))].filter((x) => x !== b.id);
  if (also.length > 60) throw bad('Choose at most 60 kennels at once.');
  for (const oid of also) {
    const o = await breederOr404(env, oid);
    if (await onKennel(env, email, o.id, { awaiting: true })) continue;
    try { await checkNewPerson(env, o, email); } catch (e) { throw bad(`${o.business_name || o.email}: ${e.message}`); }
    kennels.push(o);
  }
  await env.DB.batch(kennels.flatMap((k) => addPersonStmts(env, k.id, email, body.name, who.email, opActor(who), { immediate: true }).stmts));
  if (body.invite !== false) {
    await sendInvitation(env, { breeder: b, email, by: 'Puppy Connection', actor: opActor(who), portalOrigin: needPortal(env),
      added: kennels.map((k) => k.business_name || 'a kennel') });
  }
  return breederDetail(req, env, ctx, id);
}

/** Remove a person. Their sessions end at once, and their links, password and authenticator go. */
async function removePersonAdmin(req, env, ctx, id, who, memberId) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  const m = await env.DB.prepare('SELECT id, email FROM breeder_members WHERE id = ? AND breeder_id = ?').bind(memberId, b.id).first();
  if (!m) throw notFound();
  await env.DB.batch(removePersonStmts(env, b.id, m, opActor(who)));
  return breederDetail(req, env, ctx, id);
}

/** Send, or send again, an invitation. A new one stops the earlier link working. */
async function invitePerson(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  const p = await personOn(env, b, (await readJson(req)).email);
  await sendInvitation(env, { breeder: b, email: p.email, by: 'Puppy Connection', actor: opActor(who), portalOrigin: needPortal(env) });
  return breederDetail(req, env, ctx, id);
}

/** Make a person the main contact. The operator says whether the old main address stays on as a person. */
async function makeMainAdmin(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  const body = await readJson(req);
  if (!['keep', 'remove'].includes(body.old)) throw bad('Choose whether the current main email stays on as a person or is removed.');
  const m = await env.DB.prepare('SELECT id, email FROM breeder_members WHERE id = ? AND breeder_id = ?').bind(String(body.member_id || ''), b.id).first();
  if (!m) throw bad('Choose one of the people on this kennel.');
  await checkMakeMain(env, b, m);
  await env.DB.batch(makeMainStmts(env, b, m, { keepOld: body.old === 'keep', addedBy: who.email, actor: opActor(who) }));
  return breederDetail(req, env, ctx, id);
}

/** Turn a person's authenticator off so they set it up again, for example after losing a phone. */
async function resetAuthenticator(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  const p = await personOn(env, b, (await readJson(req)).email);
  await env.DB.batch(resetAuthenticatorStmts(env, b.id, p.email, opActor(who)));
  return breederDetail(req, env, ctx, id);
}

/**
 * Automated listing (lib/autolist.js, migrations/0130). Make the key a kennel's owner editor lists with. The
 * answer is the only place the key ever appears, because only its SHA-256 is stored, and making a new
 * one switches off the one before. Owners only.
 */
async function issueListingKey(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  if (b.status !== 'approved') throw bad('Approve the kennel first. Automated listing is for approved kennels.');
  return json({ key: await issueKey(env, b.id, who.email), listing_key: await keyInfo(env, b.id) }, 201);
}

/** Switch a kennel's key off. Its editor can no longer list or change anything from that moment. */
async function revokeListingKey(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  await revokeKey(env, b.id, who.email);
  return json({ listing_key: await keyInfo(env, b.id) });
}

/**
 * Record the management arrangement that existed before launch, which turns access on with no new
 * consent asked (Alex, 2026-10-24), or turn access off. Off ends every operator session at once.
 */
async function setAccessAdmin(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  const on = (await readJson(req)).on === true;
  if (on !== !!b.manage_access) {
    await env.DB.batch(accessStmts(env, b.id, on, { by: who.email, how: on ? ACCESS_HOW.existing : ACCESS_HOW.operator_off, actor: opActor(who), before: b.manage_access }));
  }
  return breederDetail(req, env, ctx, id);
}

/** Subscription plans. Turn Premier on or off for a kennel, or set a limit of your own for it. Owners only. */
async function setPlanAdmin(req, env, ctx, id, who) {
  requireSameOrigin(req);
  await breederOr404(env, id);
  await setPlanSettings(env, id, await readJson(req), { type: 'operator', email: who.email });
  return breederDetail(req, env, ctx, id);
}

/**
 * Manage as this breeder. Mints a one-time hand-over that lasts two minutes, bound to the operator
 * Access identified and to this breeder, and gives the portal address that spends it. Only its
 * SHA-256 is stored, in the D1 both Workers share. The portal checks access again when it is spent.
 */
async function manageAs(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await breederOr404(env, id);
  if (!b.manage_access) throw forbidden('This breeder has not turned on Puppy Connection access, so the portal cannot be opened for them.');
  const origin = needPortal(env);
  const { token, stmts } = await newAuthToken(env, { purpose: 'handoff', breederId: b.id, operatorEmail: who.email, createdBy: who.email, minutes: HANDOFF_MINUTES });
  stmts.push(auditStmt(env, 'operator', who.email, 'operator.handoff', 'breeder', b.id, null, null));
  await env.DB.batch(stmts);
  return json({ url: `${origin}/auth/handoff?t=${encodeURIComponent(token)}` });
}

/**
 * An operator edits a breeder's profile on their behalf. The write is checked exactly as the
 * portal checks it, recorded in the audit as done by the operator, and a change to the public
 * phone, email or website is emailed to the breeder (plan P6.6). P3.1 gives it a screen.
 */
async function editProfile(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const b = await loadBreeder(env, id);
  if (!b) throw notFound();
  const body = await readJson(req);
  const f = profileFields(body);
  const stmts = [
    profileStmt(env, id, f, body.version),
    auditStmt(env, 'operator', who.email, 'profile.update', 'breeder', id, profileBefore(b), f),
  ];
  if (b.status === 'approved') stmts.push(dirtyStmt(env));
  checkVersion((await env.DB.batch(stmts))[0], 'profile');
  noticeContactChange(env, ctx, b, f, 'operator');
  return breederDetail(req, env, ctx, id);
}

// ------------------------------------------------------------------ listings

async function listListings(req, env) {
  const u = new URL(req.url).searchParams;
  const filter = u.get('filter') || 'public';
  const where = {
    public: 'p.id IN (SELECT id FROM public_puppies)',
    drafts: "p.publication_state = 'draft'",
    expired: "p.publication_state = 'expired'",
    held: 'p.operator_hold = 1',
    all: "p.publication_state != 'archived'",
    // The overview's nudge (2026-12-21): live, not placed, older than a week and not viewed in it.
    no_views: (() => { const d = overviewDays(); return `p.id IN (SELECT pp.id FROM public_puppies pp WHERE ${NUDGE_SQL.no_views(d.week, d.weekIso)})`; })(),
  }[filter];
  if (!where) throw bad('Unknown filter.');
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.slug, p.name, p.breeder_id, p.price_cents, p.payment_state, p.comp_basis, p.publication_state, p.availability,
            p.operator_hold, p.hold_kind, p.hold_reason, p.expires_at, p.version, br.name AS breed, bp.business_name,
            (SELECT COUNT(*) FROM photos ph WHERE ph.puppy_id = p.id) AS photos,
            (SELECT ph.id FROM photos ph WHERE ph.puppy_id = p.id ORDER BY ph.position LIMIT 1) AS cover_id,
            (SELECT COALESCE(ph.external_url, '') FROM photos ph WHERE ph.puppy_id = p.id ORDER BY ph.position LIMIT 1) AS cover_ext,
            p.id IN (SELECT id FROM public_puppies) AS is_public,
            cv.width AS cover_w, cv.height AS cover_h, cv.focus_x AS cover_fx, cv.focus_y AS cover_fy
       FROM puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id
       JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id
       -- Alex, 2026-11-12. The cover's size and face point place the phone row's 4:5 photo.
       LEFT JOIN photos cv ON cv.id = (SELECT ph.id FROM photos ph WHERE ph.puppy_id = p.id ORDER BY ph.position LIMIT 1)
      WHERE ${where} ORDER BY p.updated_at DESC LIMIT 400`,
  ).all();
  for (const r of results) r.cover = r.cover_ext ? `${r.cover_ext}/v1/fill/w_120,h_90,al_t,q_80/i.jpg` : r.cover_id ? `/media/${r.cover_id}` : null;
  return json(results);
}

// A hold takes a listing off the site until an operator releases it. Workplan A14 adds a second
// kind, photos: take offline until new photos, with a short reason the breeder sees in the portal
// and by email. That kind lifts itself when the breeder uploads a photo that passes the photo
// check (photoPassedStmts in lib/inactivity.js), and Release still lifts either kind.
async function holdPuppy(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const on = !!body.on;
  const photos = on && body.kind === 'photos';
  const reason = photos ? clean(body.reason, 200) : null;
  if (photos && !reason) throw bad('Say in a few words what is wrong with the photos. The breeder sees it.');
  const p = await env.DB.prepare('SELECT * FROM puppies WHERE id = ?').bind(id).first();
  if (!p) throw notFound();
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE puppies SET operator_hold = ?, hold_kind = ?, hold_reason = ?, hold_at = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .bind(on ? 1 : 0, photos ? 'photos' : null, reason, on ? t : null, t, id),
    auditStmt(env, 'operator', who.email, photos ? 'puppy.photo_hold' : on ? 'puppy.hold' : 'puppy.release', 'puppy', id,
      { operator_hold: p.operator_hold, hold_kind: p.hold_kind || null }, { operator_hold: on ? 1 : 0, breeder_id: p.breeder_id, ...(photos ? { reason } : {}) }),
    dirtyStmt(env),
  ]);
  if (photos) {
    const b = await env.DB.prepare('SELECT email FROM breeders WHERE id = ?').bind(p.breeder_id).first();
    ctx.waitUntil(sendMail(env, b.email, 'photo_hold', { puppy: p.name, reason, link: `${env.PORTAL_ORIGIN || ''}/#/litters?photos=${id}` }).catch((e) => console.error(e)));
  }
  return json({ ok: true });
}

/**
 * A listing Amber grants without payment, which the Wix migration needs (spec 5). Staff may too, and a whole
 * litter at once (Alex, 2026-11-07), choosing 'package' for the listing package the breeder bought or 'free'.
 * lib/listing.js holds the rules, shared with the portal's Manage as session.
 */
async function compPuppy(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  return json({ ok: true, ...(await listWithoutPayment(env, [id], { type: 'operator', email: who.email }, body.basis || 'free')) });
}

async function compLitter(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const ids = await litterCompIds(env, id);
  return json({ ok: true, ...(await listWithoutPayment(env, ids, { type: 'operator', email: who.email }, body.basis)) });
}

/**
 * Acting on a breeder's behalf (plan P3.1). The body may carry only the fields that change; the
 * rest come from the stored row, and the whole result passes the same puppyFields() rules the
 * portal uses. The row keeps its breeder_id, and the audit names the operator.
 */
async function editPuppy(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const p = await env.DB.prepare('SELECT * FROM puppies WHERE id = ?').bind(id).first();
  if (!p) throw notFound();
  if (p.publication_state === 'archived') throw bad('The breeder removed that puppy.');
  const f = puppyFields({ ...puppyInput(p), ...body }, [...(await settings(env)).registries, p.registry]);
  await checkDescription(env, { breederId: p.breeder_id, puppyId: id, litterId: p.litter_id, f, before: p, confirm: body.confirm });
  checkColor(f, p, { confirm: body.confirm });
  checkSpelling(f, p, { confirm: body.confirm, names: [f.name] });
  await checkEditorStatus(env, p, f.availability, body.confirm);
  const res = await env.DB.batch([
    env.DB.prepare(
      `UPDATE puppies SET ${puppySet()}, updated_at = ?, version = version + 1
       WHERE id = ? AND version = ?`,
    ).bind(...puppyValues(f), now(), id, Number(body.version)),
    auditStmt(env, 'operator', who.email, 'puppy.update', 'puppy', id, { ...puppyInput(p), breeder_id: p.breeder_id }, { ...f, breeder_id: p.breeder_id }),
    ...(await puppySlugStmts(env, p, f.name)),
    dirtyStmt(env),
  ]);
  checkVersion(res[0], 'puppy');
  return json({ ok: true });
}

/** A litter edited on the breeder's behalf (plan P3.1), under the portal's litterFields() rules. */
async function editLitter(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const l = await env.DB.prepare('SELECT * FROM litters WHERE id = ?').bind(id).first();
  if (!l) throw notFound();
  if (l.archived_at) throw bad('The breeder removed that litter.');
  // The mom and dad must be the litter's own breeder's (workplan A19), whoever makes the edit.
  const f = await checkLitterParents(env, l.breeder_id, litterFields({ ...litterInput(l), ...body }), l);
  if (!(await env.DB.prepare('SELECT 1 AS x FROM breeds WHERE id = ?').bind(f.breed_id).first())) throw bad('Choose a breed from the list.');
  const live = !!(await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE litter_id = ? LIMIT 1').bind(id).first());
  checkBirthKept(f, l, live);
  checkDates(f, l, { staff: true, confirm: body.confirm });
  checkOldBirth(f, l, { confirm: body.confirm });
  checkSpelling(f, l, { confirm: body.confirm });
  await checkLitterGap(env, { breederId: l.breeder_id, litterId: id, f, before: l, confirm: body.confirm });
  const stmts = [
    env.DB.prepare(
      `UPDATE litters SET breed_id = ?, born_on = ?, ready_on = ?, mom_weight_lb = ?, dad_weight_lb = ?, description = ?, mom_id = ?, dad_id = ?,
         updated_at = ?, version = version + 1 WHERE id = ? AND version = ?`,
    ).bind(f.breed_id, f.born_on, f.ready_on, f.mom_weight_lb, f.dad_weight_lb, f.description, f.mom_id, f.dad_id, now(), id, Number(body.version)),
    auditStmt(env, 'operator', who.email, 'litter.update', 'litter', id, { ...litterInput(l), breeder_id: l.breeder_id }, { ...f, breeder_id: l.breeder_id }),
  ];
  if (live) stmts.push(dirtyStmt(env));
  checkVersion((await env.DB.batch(stmts))[0], 'litter');
  return json({ ok: true });
}

// ------------------------------------------------------------------ money, audit, settings

async function listCheckouts(req, env) {
  const status = new URL(req.url).searchParams.get('status');
  const { results } = await env.DB.prepare(
    `SELECT c.*, COALESCE(bp.business_name, b.email || ' (closed)') AS business_name,
            (SELECT group_concat(COALESCE(p.name, i.puppy_name), ', ') FROM checkout_items i LEFT JOIN puppies p ON p.id = i.puppy_id WHERE i.checkout_id = c.id) AS puppies,
            (SELECT status FROM payments pay WHERE pay.checkout_id = c.id) AS payment_status,
            (SELECT d.status FROM disputes d WHERE d.checkout_id = c.id ORDER BY d.opened_at DESC LIMIT 1) AS dispute_status,
            (SELECT COUNT(*) FROM disputes d WHERE d.checkout_id = c.id AND d.closed_at IS NULL) AS dispute_open
       FROM checkouts c JOIN breeders b ON b.id = c.breeder_id LEFT JOIN breeder_profiles bp ON bp.breeder_id = c.breeder_id
      ${status ? 'WHERE c.status = ?' : ''} ORDER BY c.created_at DESC LIMIT 200`,
  ).bind(...(status ? [status] : [])).all();
  return json(results);
}

/**
 * Stripe Connect (lib/connect.js). Deposits families paid into breeders' own Stripe accounts, and which
 * kennels take them. No family details: Stripe keeps those in the breeder's account.
 */
async function listFamilyPayments(req, env) {
  const { results: rows } = await env.DB.prepare(
    `SELECT f.id, f.kind, f.puppy_name, f.status, f.amount_cents, f.fee_cents, f.refunded_cents, f.dispute_status, f.reserved, f.review_reason,
            f.created_at, f.paid_at, COALESCE(bp.business_name, b.email) AS business_name
       FROM family_payments f JOIN breeders b ON b.id = f.breeder_id LEFT JOIN breeder_profiles bp ON bp.breeder_id = f.breeder_id
      WHERE f.status IN ('paid','needs_review') ORDER BY f.created_at DESC LIMIT 200`,
  ).all().catch(() => ({ results: [] }));
  const { results: accounts } = await env.DB.prepare(
    `SELECT a.how, a.charges_enabled, a.connected_at, substr(a.account_id, -4) AS ending, COALESCE(bp.business_name, b.email) AS business_name
       FROM breeder_stripe_accounts a JOIN breeders b ON b.id = a.breeder_id LEFT JOIN breeder_profiles bp ON bp.breeder_id = a.breeder_id
      ORDER BY business_name`,
  ).all().catch(() => ({ results: [] }));
  return json({ rows, accounts });
}

async function auditList(req, env) {
  const { results } = await env.DB.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all();
  return json(results);
}

async function getSettings(req, env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings ORDER BY key').all();
  return json(results);
}

const EDITABLE = {
  // 0 means listings stay up until removed (D8), so 0 is allowed.
  listing_days: (v) => /^\d{1,3}$/.test(v),
  warn_days: (v) => /^\d{1,2}$/.test(v),
  suspended_listings_visible: (v) => v === '0' || v === '1',
  min_photos: (v) => /^\d$/.test(v),
  max_photos: (v) => /^\d{1,2}$/.test(v) && Number(v) >= 1,
  // Workplan A3. The registry list breeders pick from, comma-separated, and the video limits.
  registries: (v) => v.length <= 400 && v.split(',').every((x) => x.trim() && x.trim().length <= 40),
  max_videos: (v) => /^\d$/.test(v),
  video_max_seconds: (v) => /^\d{2,3}$/.test(v) && Number(v) >= 10 && Number(v) <= 600,
  // Workplan A9. A photo that fails the quality check goes back to the breeder, or to Photo review.
  photo_check_route: (v) => v === 'breeder' || v === 'review',
  // Workplan A8. Days after adoption that a puppy page leaves the sitemap and becomes noindex.
  adopted_index_days: (v) => /^\d{1,3}$/.test(v) && Number(v) >= 1,
  // Workplan A12. The go-live date the photo clock waits for, as YYYY-MM-DD, or empty for no wait.
  photo_clock_start: (v) => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))),
  // migrations/0084. 1 stops the photo clock at the first warning, so nothing goes offline or is removed.
  photo_clock_stop: (v) => v === '0' || v === '1',
  // Workplan A12. Days with no new photo to the two warnings, offline and removed, rising.
  inactivity_days: (v) => /^\d{1,3},\d{1,3},\d{1,3},\d{1,3}$/.test(v) && v.split(',').map(Number).every((n, i, a) => n >= 1 && (i === 0 || n > a[i - 1])),
  // migrations/0107. Puppy Connection's share of each family deposit, in whole percent, 0 to 50.
  family_fee_percent: (v) => /^\d{1,2}$/.test(v) && Number(v) <= 50,
  // migrations/0115. The draft reminder emails: on or off, days before the first, and days between the rest.
  draft_reminder_on: (v) => v === '0' || v === '1',
  draft_reminder_first_days: (v) => /^\d{1,2}$/.test(v) && Number(v) >= 1,
  draft_reminder_repeat_days: (v) => /^\d{1,2}$/.test(v) && Number(v) >= 1,
  // terms_version is no longer typed in here. Publishing on the Terms screen sets it (plan P3.4).
};

async function putSettings(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const stmts = [];
  for (const [k, v] of Object.entries(body)) {
    const ok = EDITABLE[k];
    if (!ok) throw bad(`${k} is not editable here.`);
    if (!ok(String(v))) throw bad(`${k} has an invalid value.`);
    stmts.push(env.DB.prepare('UPDATE settings SET value = ? WHERE key = ?').bind(String(v), k));
    stmts.push(auditStmt(env, 'operator', who.email, 'settings.update', 'settings', k, null, { value: String(v) }));
  }
  if (!stmts.length) throw bad('Nothing to change.');
  stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return getSettings(req, env);
}

// ------------------------------------------------------------------ export for the site

async function exportData(req, env) {
  return json(await buildExport(env, `${env.PORTAL_ORIGIN || ''}/media`));
}

async function markPublished(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const { generation } = await readJson(req);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE site_state SET published_generation = ?, last_publish_at = ?, last_publish_sha = 'local-preview',
         dirty = CASE WHEN generation = ? THEN 0 ELSE 1 END, dirty_since = CASE WHEN generation = ? THEN NULL ELSE dirty_since END
       WHERE id = 1`,
    ).bind(Number(generation), now(), Number(generation), Number(generation)),
    auditStmt(env, 'operator', who.email, 'site.publish', 'site', 'preview', null, { generation }),
  ]);
  return json({ ok: true });
}

// ------------------------------------------------------------------ breeds (plan P3.3)

async function listBreedsAdmin(req, env) {
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.slug, b.name, b.guide, b.guide_updated_at, b.colors, b.coats,
            (SELECT COUNT(*) FROM public_puppies pp JOIN litters l ON l.id = pp.litter_id WHERE l.breed_id = b.id) AS live,
            (SELECT COUNT(*) FROM puppies p JOIN litters l ON l.id = p.litter_id WHERE l.breed_id = b.id AND p.publication_state != 'archived') AS puppies,
            (SELECT COUNT(*) FROM breeder_breeds bb WHERE bb.breed_id = b.id) AS breeders
       FROM breeds b ORDER BY b.name`,
  ).all();
  return json(results);
}

/** A comma-separated suggestion list, tidied: each entry trimmed, blanks and repeats dropped. */
function listText(v) {
  const seen = new Set();
  const out = String(v || '').split(',').map((x) => clean(x, 40)).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
  return out.length ? out.slice(0, 30).join(', ') : null;
}

async function breedClash(env, name, slug, exceptId) {
  const r = await env.DB.prepare('SELECT name, slug FROM breeds WHERE (lower(name) = lower(?) OR slug = ?) AND id != ?').bind(name, slug || '', exceptId || '').first();
  if (!r) return null;
  return r.name.toLowerCase() === name.toLowerCase() ? `There is already a breed called ${r.name}.` : `The address ${slug} is already used by ${r.name}.`;
}

/** Add a breed. Its slug is the address of its page on the site, so it must be unique. */
async function addBreed(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const name = clean(body.name, 60);
  if (!name) throw bad('Give the breed a name.');
  const slug = slugify(body.slug || name);
  if (!slug) throw bad('The breed needs a web address made of letters and numbers.');
  const clash = await breedClash(env, name, slug, null);
  if (clash) throw bad(clash);
  let newId = `breed-${slug}`;
  if (await env.DB.prepare('SELECT 1 AS x FROM breeds WHERE id = ?').bind(newId).first()) newId = `breed-${slug}-${ulid().slice(-6).toLowerCase()}`;
  const guide = clean(body.guide, 20000);
  const colors = listText(body.colors), coats = listText(body.coats);
  const t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO breeds (id, slug, name, guide, guide_updated_at, colors, coats) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(newId, slug, name, guide, guide ? t : null, colors, coats),
    auditStmt(env, 'operator', who.email, 'breed.add', 'breed', newId, null, { name, slug, guide_chars: guide ? guide.length : 0 }),
  ]);
  return json({ id: newId, slug, name }, 201);
}

/**
 * Rename a breed or edit its guide text. The slug stays as it was, because it is the address
 * of the breed's page and changing it would break links to it.
 */
async function editBreed(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const b = await env.DB.prepare('SELECT * FROM breeds WHERE id = ?').bind(id).first();
  if (!b) throw notFound();
  const name = body.name === undefined ? b.name : clean(body.name, 60);
  if (!name) throw bad('Give the breed a name.');
  const clash = name.toLowerCase() !== b.name.toLowerCase() ? await breedClash(env, name, null, id) : null;
  if (clash) throw bad(clash);
  const guide = body.guide === undefined ? b.guide : clean(body.guide, 20000);
  const colors = body.colors === undefined ? b.colors : listText(body.colors);
  const coats = body.coats === undefined ? b.coats : listText(body.coats);
  const t = now();
  const guideChanged = (guide || null) !== (b.guide || null);
  await env.DB.batch([
    env.DB.prepare('UPDATE breeds SET name = ?, guide = ?, guide_updated_at = ?, colors = ?, coats = ? WHERE id = ?').bind(name, guide, guideChanged ? t : b.guide_updated_at, colors, coats, id),
    auditStmt(env, 'operator', who.email, 'breed.update', 'breed', id, { name: b.name, guide_chars: (b.guide || '').length }, { name, guide_chars: (guide || '').length }),
    dirtyStmt(env),
  ]);
  return json({ ok: true });
}

// ------------------------------------------------------------------ listing terms (plan P3.4)

async function termsState(req, env) {
  const current = await currentTerms(env);
  const draft = await env.DB.prepare("SELECT body, updated_at, updated_by FROM terms_versions WHERE version = 'draft'").first();
  const { results: versions } = await env.DB.prepare(
    "SELECT version, published_at, published_by, length(body) AS chars FROM terms_versions WHERE version != 'draft' ORDER BY published_at DESC",
  ).all();
  const counts = await env.DB.prepare(
    `SELECT SUM(CASE WHEN terms_version = ? THEN 1 ELSE 0 END) AS accepted, SUM(CASE WHEN terms_version = ? THEN 0 ELSE 1 END) AS waiting
       FROM breeders WHERE profile_submitted_at IS NOT NULL AND status != 'declined' AND legacy = 0`,
  ).bind(current.version, current.version).first();
  return json({ current, draft: draft || { body: current.body, updated_at: null, updated_by: null }, versions,
    accepted: counts.accepted || 0, waiting: counts.waiting || 0 });
}

async function saveTermsDraft(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = String((await readJson(req)).body ?? '').replace(/\r\n/g, '\n').trim().slice(0, 60000);
  if (!body) throw bad('The terms cannot be empty.');
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO terms_versions (version, body, updated_at, updated_by) VALUES ('draft', ?, ?, ?)
       ON CONFLICT (version) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).bind(body, t, who.email),
    auditStmt(env, 'operator', who.email, 'terms.draft', 'terms', 'draft', null, { chars: body.length }),
  ]);
  return termsState(req, env);
}

/**
 * Publish the draft as a new version. It becomes the version every new sign-up accepts, and
 * every breeder who accepted an older one is asked to accept it on their next visit.
 */
async function publishTerms(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const draft = await env.DB.prepare("SELECT body FROM terms_versions WHERE version = 'draft'").first();
  if (!draft || !draft.body.trim()) throw bad('Write the terms and save the draft first.');
  const current = await currentTerms(env);
  if (draft.body === current.body) throw bad('The draft is the same as the terms already published.');
  const t = now();
  const base = t.slice(0, 10);
  let version = base;
  for (let i = 2; await env.DB.prepare('SELECT 1 AS x FROM terms_versions WHERE version = ?').bind(version).first(); i += 1) version = `${base}-${i}`;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO terms_versions (version, body, updated_at, updated_by, published_at, published_by) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(version, draft.body, t, who.email, t, who.email),
    env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'terms_version'").bind(version),
    auditStmt(env, 'operator', who.email, 'terms.publish', 'terms', version, { version: current.version }, { version, chars: draft.body.length }),
  ]);
  return termsState(req, env);
}

// ------------------------------------------------------------------ publish (plan P3.5)

async function siteScreen(req, env) {
  const { results: recent } = await env.DB.prepare(
    "SELECT at, actor, action, after_json FROM audit_log WHERE action IN ('site.publish', 'site.publish_failed') ORDER BY id DESC LIMIT 10",
  ).all();
  return json({ ...(await siteStatus(env)), recent: recent.map((r) => ({ at: r.at, actor: r.actor, ok: r.action === 'site.publish', detail: r.after_json ? JSON.parse(r.after_json) : null })) });
}

async function publishSite(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const r = await publishNow(env, { type: 'operator', email: who.email });
  return json({ ...r, site: await siteStatus(env) }, r.ok ? 200 : r.off ? 503 : 502);
}

// ------------------------------------------------------------------ email log (plan P3.6)

const EMAIL_LOG_MAX = 1000;

/** The newest sends, searched on the server when q is given, so older mail can still be found. */
async function emailLog(req, env) {
  const q = clean(new URL(req.url).searchParams.get('q'), 200);
  const where = q ? 'WHERE to_addr LIKE ? OR template LIKE ? OR status LIKE ?' : '';
  const like = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const { results } = await env.DB.prepare(`SELECT id, to_addr, template, sent_at, provider_id, status FROM email_log ${where} ORDER BY id DESC LIMIT ${EMAIL_LOG_MAX}`).bind(...like).all();
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM email_log ${where}`).bind(...like).first();
  return json({ rows: results, total: total.n, limit: EMAIL_LOG_MAX });
}

// ------------------------------------------------------------------ reports (plan P3.7)

async function reportData(env) {
  const paid = (await env.DB.prepare(
    `SELECT substr(c.paid_at, 1, 7) AS month, SUM(c.quantity) AS paid_listings, SUM(c.amount_total_cents) AS revenue_cents,
            SUM(CASE WHEN pay.status = 'refunded' THEN pay.amount_cents ELSE 0 END) AS refunded_cents
       FROM checkouts c LEFT JOIN payments pay ON pay.checkout_id = c.id
      WHERE c.status = 'paid' AND c.paid_at IS NOT NULL GROUP BY 1`,
  ).all()).results;
  const comped = (await env.DB.prepare(
    // Alex, 2026-11-07. Listings the breeder's listing package covers (paid outside Puppy Connection) count apart
    // from comped ones. Rows comped before migrations/0094 have no basis and count as comped.
    `SELECT substr(published_at, 1, 7) AS month, SUM(CASE WHEN comp_basis = 'package' THEN 0 ELSE 1 END) AS comped,
            SUM(CASE WHEN comp_basis = 'package' THEN 1 ELSE 0 END) AS package
       FROM puppies WHERE payment_state = 'comped' AND published_at IS NOT NULL GROUP BY 1`,
  ).all()).results;
  const byMonth = {};
  for (const r of paid) byMonth[r.month] = { month: r.month, paid_listings: r.paid_listings, package_listings: 0, comped_listings: 0, revenue_cents: r.revenue_cents, refunded_cents: r.refunded_cents };
  for (const r of comped) {
    const m = (byMonth[r.month] ||= { month: r.month, paid_listings: 0, package_listings: 0, comped_listings: 0, revenue_cents: 0, refunded_cents: 0 });
    m.comped_listings = r.comped;
    m.package_listings = r.package;
  }
  const months = Object.values(byMonth).sort((a, b) => (a.month < b.month ? 1 : -1));

  const breeds = (await env.DB.prepare(
    `SELECT br.name AS breed,
            SUM(CASE WHEN p.id IN (SELECT id FROM public_puppies) THEN 1 ELSE 0 END) AS live,
            SUM(CASE WHEN p.availability = 'placed' THEN 1 ELSE 0 END) AS placed,
            SUM(CASE WHEN p.publication_state = 'draft' THEN 1 ELSE 0 END) AS draft
       FROM puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id
      WHERE p.publication_state != 'archived' GROUP BY br.id ORDER BY live DESC, br.name`,
  ).all()).results;
  const one = (sql) => env.DB.prepare(sql).first().then((r) => r.n);
  const summary = {
    live: await one('SELECT COUNT(*) AS n FROM public_puppies'),
    placed: await one("SELECT COUNT(*) AS n FROM puppies WHERE availability = 'placed' AND publication_state != 'archived'"),
    draft: await one("SELECT COUNT(*) AS n FROM puppies WHERE publication_state = 'draft'"),
    held: await one('SELECT COUNT(*) AS n FROM puppies WHERE operator_hold = 1'),
    approved_breeders: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'approved'"),
    // Workplan A4.
    pending: await one("SELECT COUNT(*) AS n FROM public_puppies WHERE availability = 'pending'"),
    reminded: await one("SELECT COUNT(*) AS n FROM puppies WHERE inactive_stage IN ('reminded_1','reminded_2')"),
    offline: await one("SELECT COUNT(*) AS n FROM puppies WHERE inactive_stage = 'offline'"),
    removed: await one("SELECT COUNT(*) AS n FROM puppies WHERE inactive_stage = 'removed'"),
    new_breeders_30: await one(`SELECT COUNT(*) AS n FROM breeders WHERE legacy = 0 AND created_at >= '${addDays(now(), -30)}'`),
    waiting_approval: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'pending' AND profile_submitted_at IS NOT NULL"),
  };
  // New breeders by the month they signed up, and how many of those are approved now.
  const newBreeders = (await env.DB.prepare(
    `SELECT substr(created_at, 1, 7) AS month, COUNT(*) AS signed_up, SUM(status = 'approved') AS approved
       FROM breeders WHERE legacy = 0 GROUP BY 1 ORDER BY 1 DESC`,
  ).all()).results;
  // Sales the breeders reported by marking puppies placed, kept apart from paid listings because
  // Puppy Connection does not see the sale itself.
  const sales = (await env.DB.prepare(
    `SELECT substr(p.placed_at, 1, 7) AS month, COUNT(*) AS placed, SUM(b.legacy = 1) AS imported
       FROM puppies p JOIN breeders b ON b.id = p.breeder_id
      WHERE p.availability = 'placed' AND p.placed_at IS NOT NULL GROUP BY 1 ORDER BY 1 DESC`,
  ).all()).results;
  // Breed searches on the browse page over the last 30 days.
  const searches = (await env.DB.prepare(
    `SELECT br.name AS breed, SUM(s.searches) AS searches FROM breed_searches s JOIN breeds br ON br.id = s.breed_id
      WHERE s.day >= ? GROUP BY br.id ORDER BY searches DESC, br.name`,
  ).bind(addDays(now(), -30).slice(0, 10)).all()).results;
  // Alex, 2026-11-27. Today and the 29 days before, the same 30 days the breeder portal shows (lib/stats.js).
  const since = addDays(now(), -29).slice(0, 10);
  const views = (await env.DB.prepare(
    `SELECT p.id, p.name, br.name AS breed, bp.business_name,
            SUM(s.views) AS views, SUM(s.clicks) AS clicks,
            SUM(CASE WHEN s.day >= ? THEN s.views ELSE 0 END) AS views_30, SUM(CASE WHEN s.day >= ? THEN s.clicks ELSE 0 END) AS clicks_30,
            p.id IN (SELECT id FROM public_puppies) AS is_public
       FROM puppy_stats s JOIN puppies p ON p.id = s.puppy_id JOIN litters l ON l.id = p.litter_id JOIN breeds br ON br.id = l.breed_id
       JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id
      GROUP BY p.id ORDER BY views DESC, clicks DESC LIMIT 25`,
  ).bind(since, since).all()).results;
  return { months, breeds, summary, views, new_breeders: newBreeders, sales, searches };
}

async function reports(req, env) {
  return json(await reportData(env));
}

const dollars = (c) => (c == null ? null : (c / 100).toFixed(2));
const REPORT_CSV = {
  months: (d) => [['Month', 'Paid listings', 'Listing package listings', 'Comped listings', 'Revenue (USD)', 'Refunded (USD)', 'Net (USD)'],
    d.months.map((m) => [m.month, m.paid_listings, m.package_listings, m.comped_listings, dollars(m.revenue_cents), dollars(m.refunded_cents), dollars(m.revenue_cents - m.refunded_cents)])],
  breeds: (d) => [['Breed', 'Live on the site', 'Marked placed', 'Drafts'], d.breeds.map((b) => [b.breed, b.live, b.placed, b.draft])],
  summary: (d) => [['Measure', 'Count'], [['Live on the site', d.summary.live], ['Marked placed', d.summary.placed], ['Drafts', d.summary.draft],
    ['On hold', d.summary.held], ['Approved breeders', d.summary.approved_breeders], ['Marked pending', d.summary.pending],
    ['Emailed for a new photo', d.summary.reminded], ['Off the site for no new photo', d.summary.offline], ['Removed for no new photo', d.summary.removed],
    ['New breeders, last 30 days', d.summary.new_breeders_30], ['Waiting for approval', d.summary.waiting_approval]]],
  new_breeders: (d) => [['Month', 'Signed up', 'Approved now'], d.new_breeders.map((m) => [m.month, m.signed_up, m.approved])],
  sales: (d) => [['Month', 'Marked placed by breeders', 'Of which imported Wix listings'], d.sales.map((m) => [m.month, m.placed, m.imported])],
  searches: (d) => [['Breed', 'Searches, last 30 days'], d.searches.map((s) => [s.breed, s.searches])],
  views: (d) => [['Puppy', 'Breed', 'Breeder', 'Views', 'Clicks', 'Views, last 30 days', 'Clicks, last 30 days', 'Live'],
    d.views.map((v) => [v.name, v.breed, v.business_name, v.views, v.clicks, v.views_30, v.clicks_30, v.is_public ? 'yes' : 'no'])],
};

async function reportCsv(req, env, ctx, name) {
  const make = REPORT_CSV[name];
  if (!make) throw notFound();
  const [header, rows] = make(await reportData(env));
  return csvResponse(`puppy-connection-${name}-${now().slice(0, 10)}.csv`, header, rows);
}

// Views and clicks over time (Alex, 2026-11-01). Puppy pages count from launch day, after
// migrations/0088 took out the team's own testing, and every other page from the deploy that
// began counting it. The chart reads traffic_daily, a row a day for each kind of page.
const TRAFFIC_FROM = '2026-11-01';
const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
// Days before the site counted sources hold an estimate (Alex, 2026-11-19): our own counts split in
// the proportions Google Analytics saw for each page and day, written by migration 0102 from
// app/.state/source-backfill/build_backfill.py.
const SOURCES_ESTIMATED_TO = '2026-11-18';

const dayNo = (day) => Math.round((Date.parse(day) - Date.parse(TRAFFIC_FROM)) / 86400000);

/**
 * Everything the Reports screen filters, for the days asked for (Alex, 2026-12-29): each page's views and
 * clicks by day and source, with the breed and breeder the page belongs to, the puppies for sale and
 * placed, and the breeds searched for. The browser filters and groups these rows, so any mix of kinds of
 * page, sources, breeds and breeders comes from one load. Days are numbers counted from TRAFFIC_FROM.
 */
async function activity(req, env) {
  const q = new URL(req.url).searchParams;
  const today = now().slice(0, 10);
  let from = q.get('from') || TRAFFIC_FROM, to = q.get('to') || today;
  if (!DAY_RX.test(from) || !DAY_RX.test(to) || from > to) throw bad('Choose a from and to day.');
  if (from < TRAFFIC_FROM) from = TRAFFIC_FROM;
  if (to > today) to = today;
  const [bySource, totals, pups, breedRows, kennelRows, searchRows] = (await env.DB.batch([
    env.DB.prepare('SELECT page, day, source, views, clicks FROM page_source_stats WHERE day BETWEEN ? AND ?').bind(from, to),
    env.DB.prepare(`SELECT 'puppy:' || puppy_id AS page, day, views, clicks FROM puppy_stats WHERE day BETWEEN ?1 AND ?2
      UNION ALL SELECT page, day, views, clicks FROM page_stats WHERE day BETWEEN ?1 AND ?2`).bind(from, to),
    env.DB.prepare(`SELECT p.id, p.name, p.slug, p.availability, p.placed_at, p.breeder_id, l.breed_id, p.id IN (SELECT id FROM public_puppies) AS live
        FROM puppies p JOIN litters l ON l.id = p.litter_id`),
    env.DB.prepare('SELECT id, name, slug FROM breeds ORDER BY name'),
    env.DB.prepare('SELECT breeder_id AS id, business_name AS name, slug FROM breeder_profiles ORDER BY business_name'),
    env.DB.prepare('SELECT breed_id, day, searches FROM breed_searches WHERE day BETWEEN ? AND ?').bind(from, to),
  ])).map((r) => r.results);
  const index = (rows) => new Map(rows.map((r, i) => [r.id, i]));
  const breedAt = index(breedRows), kennelAt = index(kennelRows), pupAt = new Map(pups.map((p) => [p.id, p]));
  const at = (map, id) => (map.has(id) ? map.get(id) : null);
  const status = (p) => (p.availability === 'placed' ? 'Adopted' : !p.live ? 'Off the site' : p.availability === 'pending' ? 'Pending' : 'For sale');
  const pages = [], pageAt = new Map();
  const pageNo = (key) => {
    if (pageAt.has(key)) return pageAt.get(key);
    let o;
    if (key.startsWith('puppy:')) {
      const p = pupAt.get(key.slice(6));
      o = p ? { k: 'puppy', n: p.name, b: at(breedAt, p.breed_id), e: at(kennelAt, p.breeder_id), s: status(p), u: p.live ? `puppy-${p.slug}` : null }
        : { k: 'puppy', n: 'A removed puppy', b: null, e: null, s: '', u: null };
    } else {
      o = { k: pageKind(key), n: PAGE_NAMES[key] || pageTitle(key), b: null, e: null, s: '', u: key };
      if (key.startsWith('breed-')) { const i = breedRows.findIndex((r) => r.slug === key.slice(6)); if (i >= 0) { o.b = i; o.n = `${breedRows[i].name} breed page`; } }
      if (key.startsWith('breeder-')) { const i = kennelRows.findIndex((r) => r.slug === key.slice(8)); if (i >= 0) { o.e = i; o.n = `${kennelRows[i].name} kennel page`; } }
      if (key.startsWith('guide-')) {
        // guide-havanese-size belongs to Havanese. The longest breed that fits wins, so Mini Goldendoodle is not Goldendoodle.
        let best = -1;
        breedRows.forEach((r, i) => { if (key.startsWith(`guide-${r.slug}-`) && (best < 0 || r.slug.length > breedRows[best].slug.length)) best = i; });
        if (best >= 0) o.b = best;
      }
    }
    pageAt.set(key, pages.length); pages.push(o);
    return pages.length - 1;
  };
  // A count with no source recorded goes to Not recorded, so the sources always add up to the total.
  const left = new Map(totals.map((t) => [`${t.page}|${t.day}`, { ...t }]));
  const rows = [], missing = new Map();
  for (const r of bySource) {
    const t = left.get(`${r.page}|${r.day}`);
    if (t) { t.views -= r.views; t.clicks -= r.clicks; }
    const row = [pageNo(r.page), dayNo(r.day), SOURCES.indexOf(r.source), r.views, r.clicks];
    if (r.source === 'unknown') missing.set(`${r.page}|${r.day}`, row);
    rows.push(row);
  }
  for (const [key, t] of left) {
    const v = Math.max(0, t.views), c = Math.max(0, t.clicks);
    if (!v && !c) continue;
    const row = missing.get(key);
    if (row) { row[3] += v; row[4] += c; } else rows.push([pageNo(t.page), dayNo(t.day), SOURCES.indexOf('unknown'), v, c]);
  }
  return json({ start: TRAFFIC_FROM, today, from, to, sources: SOURCES, sources_estimated_to: SOURCES_ESTIMATED_TO, site: env.SITE_ORIGIN || null,
    breeds: breedRows.map((r) => r.name), breeders: kennelRows.map((r) => r.name || 'No name yet'), pages, rows,
    // Placements before launch day carry the date of the Wix import, not of a sale.
    pups: pups.map((p) => [at(breedAt, p.breed_id), at(kennelAt, p.breeder_id), status(p) === 'For sale' ? 1 : 0,
      p.availability === 'placed' && p.placed_at && p.placed_at.slice(0, 10) >= TRAFFIC_FROM ? dayNo(p.placed_at.slice(0, 10)) : null]),
    searches: searchRows.map((r) => [at(breedAt, r.breed_id), dayNo(r.day), r.searches]) });
}

// ------------------------------------------------------------------ monthly breeder reports

// Amber via Alex, 2026-12-12. Each breeder's month, read without signing in as them, printed and
// mailed (lib/breeder-report.js). Owners and staff. Nothing here names a family or a payment.

/** Every approved breeder's month in one table, for the overview Amber sorts. */
async function breederReportList(req, env) {
  const today = now().slice(0, 10);
  const month = pickMonth(new URL(req.url).searchParams.get('month'), today);
  const all = await breederReports(env, null, month, today);
  return json({ month, months: reportMonths(today), prev_counted: all.length ? all[0].prev_counted : false,
    breeders: all.map((r) => ({ id: r.id, business_name: r.business_name, city: r.city, state: r.state,
      views: r.total.views, clicks: r.total.clicks, prev_views: r.total.prev_views, prev_clicks: r.total.prev_clicks,
      kennel_views: r.kennel.views, puppy_views: r.puppies.views, listed: r.listed.length, drafts: r.drafts, more: r.more.length })) });
}

/** The printable report for one breeder, or for every approved breeder with a page break between them. */
async function breederReportPage(req, env, ctx, id) {
  const today = now().slice(0, 10);
  const month = pickMonth(new URL(req.url).searchParams.get('month'), today);
  let list;
  if (id) {
    if (!(await env.DB.prepare('SELECT 1 FROM breeder_profiles WHERE breeder_id = ?').bind(id).first())) throw notFound();
    list = await breederReports(env, [id], month, today);
  } else {
    list = await breederReports(env, null, month, today);
  }
  const html = reportPage(list, {
    month, months: reportMonths(today), portal: env.PORTAL_ORIGIN || '',
    title: id ? `${list[0].business_name}, ${monthName(month)} report` : `Breeder reports, ${monthName(month)}`,
    action: id ? `/reports/breeders/${encodeURIComponent(id)}` : '/reports/breeders',
    allHref: id ? `/reports/breeders?month=${month}` : null,
    back: `/#/breeder-reports?month=${month}`,
  });
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' } });
}

// Names for the pages that are not a breed, breeder or puppy. Any other page, such as a guide or a
// state page, shows its file name as words.
const PAGE_NAMES = {
  index: 'Home', puppies: 'Puppies for sale', breeds: 'All breeds', breeders: 'All breeders', guides: 'Breed guides',
  'list-with-us': 'List with us', 'how-it-works': 'How it works',
};
const pageTitle = (p) => { const s = p.replace(/^guide-/, '').replace(/-/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };

// ------------------------------------------------------------------ refunds and disputes (plan P3.8)

async function paymentFor(env, checkoutId) {
  const co = await env.DB.prepare('SELECT * FROM checkouts WHERE id = ?').bind(checkoutId).first();
  if (!co) throw notFound();
  const pay = await env.DB.prepare('SELECT * FROM payments WHERE checkout_id = ?').bind(checkoutId).first();
  if (!pay) throw bad('This checkout has no payment.');
  return { co, pay };
}

// Only the practice provider is driven from here for now. The Stripe provider's refund() is
// written to the same interface, and Stripe's own charge.refunded and dispute events already
// take the same path through handleEvent. P4.5 proves it in test mode and lifts this check.
function practiceOnly(env) {
  const p = provider(env);
  if (p.name !== 'sim') throw new HttpError(503, 'Refunds and disputes are handled in the Stripe Dashboard until the Stripe provider is proven. Its refund and dispute events still take listings down and show here.');
  return p;
}

/** Refund a whole listing payment. The puppies it paid for come off the site, and the breeder is emailed. */
async function refundCheckout(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const reason = clean((await readJson(req)).reason, 500);
  if (!reason) throw bad('Add a private reason, for the record.');
  const p = practiceOnly(env);
  const { pay } = await paymentFor(env, id);
  if (pay.status === 'refunded') throw bad('This payment was already refunded.');
  const event = await p.refund(env, pay.stripe_payment_intent_id);
  const result = event ? await handleEvent(env, event, ctx, { type: 'operator', email: who.email, reason }) : 'sent to the payment provider';
  return json({ ok: true, result });
}

/** Record a practice dispute opening, or closing as won or lost. Listings are not changed. */
async function disputeCheckout(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const action = String(body.action || '');
  if (!['open', 'won', 'lost'].includes(action)) throw bad('A dispute is opened, won or lost.');
  const p = practiceOnly(env);
  const { pay } = await paymentFor(env, id);
  const event = await p.dispute(env, pay.stripe_payment_intent_id, action, clean(body.reason, 200));
  const result = await handleEvent(env, event, ctx, { type: 'operator', email: who.email });
  return json({ ok: true, result });
}

// ------------------------------------------------------------------ needs attention (plan P3.9)

async function attention(req, env) {
  const one = (sql, ...b) => env.DB.prepare(sql).bind(...b).first().then((r) => r.n);
  const site = await siteStatus(env);
  const { results: failedJobs } = await env.DB.prepare('SELECT job, last_run_at, last_error FROM job_runs WHERE last_error IS NOT NULL').all();
  // Public contact details changed in the last week, after the breeder first submitted their
  // profile (before that nothing is public, so every sign-up would show here).
  const { results: rows } = await env.DB.prepare(
    `SELECT a.at, a.actor_type, a.action, a.entity_id, a.before_json, a.after_json, bp.business_name, b.email
       FROM audit_log a JOIN breeders b ON b.id = a.entity_id LEFT JOIN breeder_profiles bp ON bp.breeder_id = b.id
      WHERE a.entity = 'breeder' AND a.action IN ('profile.update', 'profile.extras') AND a.at > ?
        AND b.profile_submitted_at IS NOT NULL
        -- After the submit by audit order, not by the clock, because an edit in the same second as
        -- the submit has an equal timestamp (2026-10-17).
        -- An imported breeder has no submit row, so for them the time alone decides.
        AND a.at >= b.profile_submitted_at
        AND a.id > COALESCE((SELECT MAX(s.id) FROM audit_log s WHERE s.entity = 'breeder' AND s.entity_id = b.id AND s.action = 'profile.submit'), 0)
      ORDER BY a.id DESC`,
  ).bind(addDays(now(), -7)).all();
  const contact = {};
  for (const r of rows) {
    const before = JSON.parse(r.before_json || '{}'), after = JSON.parse(r.after_json || '{}');
    const labels = r.action === 'profile.extras'
      ? ((before.facebook_url || null) !== (after.facebook_url || null) ? ['Facebook page'] : [])
      : contactChanges(before, after).map((c) => c.label);
    if (!labels.length) continue;
    const c = (contact[r.entity_id] ||= { breeder_id: r.entity_id, business_name: r.business_name || r.email, at: r.at, fields: [], by: [] });
    for (const l of labels) if (!c.fields.includes(l)) c.fields.push(l);
    if (!c.by.includes(r.actor_type)) c.by.push(r.actor_type);
  }
  return json({
    queue: await one("SELECT COUNT(*) AS n FROM breeders WHERE status = 'pending' AND profile_submitted_at IS NOT NULL"),
    needs_review: await one("SELECT COUNT(*) AS n FROM checkouts WHERE status = 'needs_review'"),
    open_reports: await one("SELECT COUNT(*) AS n FROM listing_reports WHERE status = 'open'"),
    photo_review: await one("SELECT COUNT(*) AS n FROM photos WHERE quality = 'review'"),
    open_disputes: await one('SELECT COUNT(*) AS n FROM disputes WHERE closed_at IS NULL'),
    publish_error: site.last_error ? { error: site.last_error, at: site.last_error_at } : null,
    failed_jobs: failedJobs,
    close_requests: await one('SELECT COUNT(DISTINCT breeder_id) AS n FROM account_requests WHERE withdrawn_at IS NULL AND resolved_at IS NULL'),
    contact_changes: Object.values(contact),
    held: await one('SELECT COUNT(*) AS n FROM puppies WHERE operator_hold = 1'),
    unpublished_changes: site.waiting,
    ...(await recordQuestions(env)),
    // The breeder link check (lib/jobs.js, links): live links that fail or now land on a home page.
    broken_links: (await env.DB.prepare(
      `SELECT lc.url, lc.verdict, lc.failing_since, p.name AS puppy, bp.business_name, p.breeder_id
         FROM link_checks lc JOIN public_puppies p ON p.breeder_url = lc.url
         LEFT JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id WHERE lc.verdict <> 'ok'
       UNION ALL
       SELECT lc.url, lc.verdict, lc.failing_since, NULL, pb.business_name, pb.breeder_id
         FROM link_checks lc JOIN public_breeders pb ON pb.website_url = lc.url WHERE lc.verdict <> 'ok'
       ORDER BY failing_since`,
    ).all()).results,
  });
}

async function media(req, env, ctx, id, card) {
  const photo = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
  if (!photo?.r2_key) throw notFound();
  // The small card copy the portal makes at upload, or the full photo when there is none.
  const obj = (card && await env.FILES.get(`${photo.r2_key}.card`)) || await env.FILES.get(photo.r2_key);
  if (!obj) throw notFound();
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType || photo.content_type || 'application/octet-stream', 'cache-control': 'private, no-store' } });
}

/** A saved parent's photo (workplan A19). Operators see it whether or not it is on the site. */
async function parentPhotoAdmin(req, env, id, card) {
  const res = await serveParentPhoto(env, id, { card, allowPrivate: async () => true });
  if (!res) throw notFound();
  res.headers.set('cache-control', 'private, no-store');
  return res;
}

const isPublicParent = async (env, id) => !!(await env.DB.prepare('SELECT 1 AS x FROM public_parents WHERE id = ?').bind(id).first());
async function parentRow(env, id) {
  const p = await env.DB.prepare('SELECT * FROM parent_dogs WHERE id = ?').bind(id).first();
  if (!p) throw notFound();
  return p;
}

/**
 * A mom or dad photo added by Puppy Connection (Alex, 2026-11-10). The same size floor and quality
 * check as the breeder's own upload in the portal (lib/parents.js storeParentPhoto), so a photo
 * that fails is never stored and staff are told why. ?override=1 stores it without the check, when
 * staff choose to use it anyway (Alex, 2026-11-20), and the audit row says so.
 */
async function adminUploadParentPhoto(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const p = await parentRow(env, id);
  // A local test can ask the stand-in for a verdict. Nothing else can choose one.
  const sim = isLocal(req, env) ? req.headers.get('x-sim-photo-check') : null;
  const override = new URL(req.url).searchParams.get('override') === '1';
  const r = await storeParentPhoto(env, p, new Uint8Array(await req.arrayBuffer()),
    (action, after) => auditStmt(env, 'operator', who.email, action, 'parent', id, null, { ...after, breeder_id: p.breeder_id, ...(override ? { photo_check: 'overridden' } : {}) }),
    { sim, skipCheck: override });
  if (r.refused) {
    await auditStmt(env, 'operator', who.email, 'parent.photo.sent_back', 'parent', id, null, { reasons: r.refused.reasons, breeder_id: p.breeder_id }).run();
    throw new HttpError(422, `${r.refused.messages.join(' ')} The photo was not added.`, { photo_check: r.refused.reasons });
  }
  if (await isPublicParent(env, id)) r.stmts.push(dirtyStmt(env));
  await env.DB.batch(r.stmts);
  if (p.photo_key) await env.FILES.delete([p.photo_key, `${p.photo_key}.card`]);
  return json({ ok: true }, 201);
}

async function adminUploadParentCard(req, env, ctx, id) {
  requireSameOrigin(req);
  await storeParentCard(env, await parentRow(env, id), new Uint8Array(await req.arrayBuffer()));
  return json({ ok: true }, 201);
}

/** Tap the face on a mom or dad photo, set by Puppy Connection (Alex, 2026-11-10). */
async function adminSetParentFocus(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const p = await parentRow(env, id);
  if (!p.photo_key) throw bad('Add the photo first.');
  const f = focusBody(await readJson(req), 'dog');
  const stmts = [
    parentFocusStmt(env, p, f),
    auditStmt(env, 'operator', who.email, 'parent.photo.focus', 'parent', id, { focus_x: p.focus_x, focus_y: p.focus_y }, { focus_x: f.fx, focus_y: f.fy, breeder_id: p.breeder_id }),
  ];
  if (await isPublicParent(env, id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, focus_x: f.fx, focus_y: f.fy });
}

/** Any document, public or private, to a signed-in operator (workplan A20). The router has already checked who they are. */
async function documentAdmin(req, env, ctx, id) {
  const res = await serveDocument(env, id, { allowPrivate: async () => true });
  if (!res) throw notFound();
  res.headers.set('cache-control', 'private, no-store');
  return res;
}

/** A breeder's logo or kennel photo. Operators see them whether or not the breeder is public. */
async function brand(req, env, id, kind) {
  const res = await serveBrand(env, id, kind, { card: new URL(req.url).searchParams.get('size') === 'card', allowPrivate: async () => true });
  if (!res) throw notFound();
  res.headers.set('cache-control', 'private, no-store');
  return res;
}

/** Every test email, for the operator. Only in a test mode, behind the admin's own gate. */
// Plan P5.1. Staging only, after a backup, with the phrase typed (lib/demo.js).
async function demoReset(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  return json(await resetDemo(env, who.email, body.confirm));
}

async function devMail(req, env) {
  if (env.EMAIL_MODE !== 'log' || !['local', 'hosted-test', 'hosted-access', 'staging'].includes(env.DEV_MODE)) throw notFound();
  const { results } = await env.DB.prepare('SELECT * FROM dev_mailbox ORDER BY id DESC LIMIT 60').all();
  const e = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rows = results.map((m) => `<article class="mail"><header><b>${e(m.subject)}</b><span>${e(m.to_addr)} at ${e(m.sent_at)}</span></header><pre>${e(m.body)}</pre></article>`).join('');
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>All test mail | Puppy Connection</title><meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/portal.css?v=64"></head>
<body class="plain"><main class="plain-card"><p class="sim-flag">Every test email, newest first. Nothing is really sent.</p><h1>All test mail</h1>${rows || '<p>No mail yet.</p>'}<p><a href="/">Back to the admin</a></p></main></body></html>`,
  { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

// ------------------------------------------------------------------ the mailing list
// migrations/0011_mailing_list.sql. Sending waits on real email (launch checklist L4).

const LIST_STATES = ['subscribed', 'contact', 'unsubscribed'];
// How many rows the Mailing list screen loads for one tab: the newest 200 unless the operator
// picks more. "all" is capped well above the Wix list, so one request can never grow without end.
const LIST_SHOW = { 200: 200, 1000: 1000, all: 20000 };

// Named mailing lists (migrations/0109, Alex 2026-12-09). The screen shows one list at a time, the family list
// unless another is chosen, or every list at once.
async function listScope(env, v) {
  if (v === 'all') return { list: 'all', where: '1 = 1', bind: [] };
  const l = await listById(env, v || FAMILY_LIST);
  const id = l ? l.id : FAMILY_LIST;
  return { list: id, where: 'list_id = ?', bind: [id] };
}

async function listSubscribers(req, env) {
  const url = new URL(req.url);
  const status = LIST_STATES.includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'subscribed';
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
  const show = LIST_SHOW[url.searchParams.get('show')] ? url.searchParams.get('show') : '200';
  const scope = await listScope(env, url.searchParams.get('list'));
  const counts = (await env.DB.prepare(`SELECT status, source, COUNT(*) AS n FROM subscribers WHERE ${scope.where} GROUP BY status, source`).bind(...scope.bind).all()).results;
  const where = q ? 'AND (email LIKE ? OR lower(name) LIKE ?)' : '';
  const bind = q ? [status, ...scope.bind, `%${q}%`, `%${q}%`] : [status, ...scope.bind];
  const { results } = await env.DB.prepare(
    `SELECT id, email, name, source, created_at, unsubscribed_at, list_id, import_batch FROM subscribers WHERE status = ? AND ${scope.where} ${where} ORDER BY created_at DESC, email LIMIT ?`,
  ).bind(...bind, LIST_SHOW[show]).all();
  // Each import still holding people, newest first, so a whole import can be moved at once. An unsubscribed
  // address loses its import (lib/retention.js), so these count the people a move would carry.
  const { results: batches } = await env.DB.prepare(
    `SELECT import_batch AS batch, MIN(created_at) AS at, COUNT(*) AS n, MIN(list_id) AS list_id, COUNT(DISTINCT list_id) AS lists
       FROM subscribers WHERE import_batch IS NOT NULL GROUP BY import_batch ORDER BY at DESC LIMIT 50`,
  ).all();
  return json({ counts, rows: results, status, q, show, list: scope.list, lists: await mailingLists(env), batches });
}

/** A new list from the Mailing list screen, with nobody on it yet. */
async function createMailingList(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  if (!String(body.name || '').trim()) throw bad('Name the list.');
  let l;
  try { l = await resolveList(env, { new_list: body.name }, who.email); } catch (e) { throw bad(e.message); }
  if (!l.created) throw bad(`There is already a list called ${l.name}.`);
  await auditStmt(env, 'operator', who.email, 'mailing_list.create', 'mailing_list', l.id, null, { name: l.name }).run();
  return json({ ok: true, id: l.id, name: l.name }, 201);
}

/**
 * Move people to another list, or to a new list named here (Alex, 2026-12-09). Takes { ids } for the people ticked or
 * { batch } for a whole import, and { list_id } or { new_list }. Only the list changes, so each person's state,
 * name and unsubscribe link stay as they were, and someone who unsubscribed stays unsubscribed on the new list.
 */
const MOVE_MAX = 5000;
async function moveSubscribers(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req, 300_000);
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)))] : [];
  const batch = /^[0-9A-Z]{26}$/.test(String(body.batch || '')) ? body.batch : '';
  if (!ids.length && !batch) throw bad('Tick the people to move, or choose an import.');
  if (ids.length > MOVE_MAX) throw bad(`Move up to ${MOVE_MAX.toLocaleString('en-US')} people at a time.`);
  if (!body.list_id && !String(body.new_list || '').trim()) throw bad('Choose the list to move them to, or name a new one.');
  let l;
  try { l = await resolveList(env, body, who.email); } catch (e) { throw bad(e.message); }
  const t = now();
  let moved = 0;
  if (batch) {
    const r = await env.DB.prepare('UPDATE subscribers SET list_id = ? WHERE import_batch = ? AND list_id != ?').bind(l.id, batch, l.id).run();
    moved = r.meta.changes;
  } else {
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      const r = await env.DB.prepare(`UPDATE subscribers SET list_id = ? WHERE list_id != ? AND id IN (${part.map(() => '?').join(',')})`).bind(l.id, l.id, ...part).run();
      moved += r.meta.changes;
    }
  }
  await env.DB.batch([
    ...(l.created ? [auditStmt(env, 'operator', who.email, 'mailing_list.create', 'mailing_list', l.id, null, { name: l.name })] : []),
    auditStmt(env, 'operator', who.email, 'subscriber.move', 'mailing_list', l.id, null, { list: l.name, moved, batch: batch || null, ticked: ids.length || null, at: t }),
  ]);
  return json({ ok: true, moved, list: { id: l.id, name: l.name, created: l.created } });
}

async function addSubscriberAdmin(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const r = await addSubscriber(env, { email: body.email, name: body.name, source: 'admin' });
  if (!r.ok) throw bad('Enter a valid email address.');
  if (r.result === 'kept_unsubscribed') throw bad('That person unsubscribed, so they stay off the list. They can sign up again from the site themselves.');
  if (r.result === 'already') throw bad('That address is already on the list.');
  await auditStmt(env, 'operator', who.email, 'subscriber.add', 'subscriber', r.id, null, { email: String(body.email).trim().toLowerCase() }).run();
  return json({ ok: true, id: r.id }, 201);
}

/**
 * Import a CSV such as the Wix contacts export, keeping each contact's Wix email state
 * (lib/subscribers.js). Subscribed contacts join the list, unsubscribed ones are stored
 * unsubscribed, and never-subscribed ones are stored as contacts who get no list email.
 *
 * For a row already held, an unsubscribe always wins and nobody who unsubscribed is put back, a
 * contact who subscribed in Wix joins, and anyone else is left as they are. The same rule settles
 * an address that appears twice in the file. Done in a few batched queries rather than one per
 * row. The admin screen splits a large file into parts of a few hundred rows, sent as
 * { cells, batch, part }, so each request stays inside the free plan's CPU, and the counts from
 * each part add up to the file's. A short file can still come whole, as { csv }.
 */
const IMPORT_PART_ROWS = 500;
async function importSubscribers(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req, 1_000_000);
  let parsed;
  if (Array.isArray(body.cells)) {
    if (body.cells.length > IMPORT_PART_ROWS + 1) throw bad(`Send at most ${IMPORT_PART_ROWS} rows at a time.`);
    const cells = body.cells.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').slice(0, 500)) : []));
    parsed = readSubscriberRows(cells, { repeatedHead: Number(body.part) > 0 });
  } else {
    const text = String(body.csv || '');
    if (!text.trim()) throw bad('Choose a CSV file first.');
    parsed = parseSubscriberCsv(text);
    if (parsed.rows.length > IMPORT_PART_ROWS) throw bad('That file is too large to send whole. Import it from the Mailing list screen, which sends it in parts.');
  }
  if (!parsed.rows.length && !parsed.blank) throw bad('No email column was found in that file.');
  const batchId = /^[0-9A-Z]{26}$/.test(String(body.batch || '')) ? body.batch : ulid();
  // The list the file goes into (migrations/0109), the family mailing list unless another is chosen or named. A new
  // list is made by the first part, and the screen sends its id with the parts after it.
  let list;
  try { list = await resolveList(env, body, who.email); } catch (e) { throw bad(e.message); }
  const rank = { contact: 1, subscribed: 2, unsubscribed: 3 };
  const seen = new Map();
  let invalid = 0, dupes = 0;
  for (const r of parsed.rows) {
    const e = r.email.trim().toLowerCase();
    if (!EMAIL_OK.test(e) || e.length > 200) { invalid += 1; continue; }
    const had = seen.get(e);
    if (had) { dupes += 1; if (rank[r.state] > rank[had.state]) had.state = r.state; } else seen.set(e, { name: r.name, state: r.state });
  }
  const emails = [...seen.keys()];
  const have = new Map();
  for (let i = 0; i < emails.length; i += 90) {
    const part = emails.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT id, lower(email) AS email, status, import_batch, list_id FROM subscribers WHERE lower(email) IN (${part.map(() => '?').join(',')})`).bind(...part).all();
    for (const x of results) have.set(x.email, x);
  }
  const t = now();
  const added = { subscribed: 0, unsubscribed: 0, contact: 0 };
  const out = { added, already: 0, kept_unsubscribed: 0, joined: 0, unsubscribed_now: 0, other_list: 0 };
  const stmts = [];
  for (const [e, r] of seen) {
    const x = have.get(e);
    if (!x) {
      added[r.state] += 1;
      stmts.push(env.DB.prepare(
        "INSERT OR IGNORE INTO subscribers (id, email, name, source, status, unsub_token, created_at, unsubscribed_at, import_batch, list_id) VALUES (?, ?, ?, 'import', ?, ?, ?, ?, ?, ?)",
      ).bind(ulid(), e, clean(r.name, 120), r.state, randomToken(), t, r.state === 'unsubscribed' ? t : null, batchId, list.id));
      continue;
    }
    // A repeat of an address an earlier part of this same file added counts as a duplicate row.
    if (x.import_batch === batchId) dupes += 1;
    // An address already held stays on its own list, because a move is the owner's choice on the screen.
    else if (x.list_id !== list.id) out.other_list += 1;
    if (x.status === 'unsubscribed') { if (x.import_batch !== batchId) out.kept_unsubscribed += 1; continue; }
    const to = r.state === 'unsubscribed' ? 'unsubscribed' : r.state === 'subscribed' && x.status === 'contact' ? 'subscribed' : null;
    if (to) stmts.push(to === 'unsubscribed'
      ? env.DB.prepare("UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE id = ?").bind(t, x.id)
      : env.DB.prepare("UPDATE subscribers SET status = 'subscribed' WHERE id = ?").bind(x.id));
    // Within one file the added counts move with the row, so they always say where its rows ended up.
    if (x.import_batch === batchId) { if (to) { added[x.status] -= 1; added[to] += 1; } } else if (to === 'unsubscribed') out.unsubscribed_now += 1;
    else if (to) out.joined += 1;
    else out.already += 1;
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  Object.assign(out, { invalid, no_address: parsed.blank, duplicates_in_file: dupes, status_column: parsed.statusColumn, batch: batchId, list: { id: list.id, name: list.name } });
  if (list.created) await auditStmt(env, 'operator', who.email, 'mailing_list.create', 'mailing_list', list.id, null, { name: list.name }).run();
  await auditStmt(env, 'operator', who.email, 'subscriber.import', 'subscriber', batchId, null, { ...out, part: Number(body.part) || 0 }).run();
  return json(out);
}

async function unsubscribeAdmin(req, env, ctx, id, who) {
  requireSameOrigin(req);
  // Only what keeps the address from being emailed again stays (lib/retention.js).
  const t = now();
  const r = await env.DB.prepare("UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ?, name = NULL, source = NULL, import_batch = NULL, created_at = ? WHERE id = ? AND status IN ('subscribed', 'contact')").bind(t, t, id).run();
  if (r.meta.changes !== 1) throw notFound();
  // Unsubscribing stops everything, so the breeds picked for alerts go too (migrations/0131).
  const { email } = await env.DB.prepare('SELECT email FROM subscribers WHERE id = ?').bind(id).first();
  await env.DB.batch(clearAlertStmts(env, email));
  await auditStmt(env, 'operator', who.email, 'subscriber.unsubscribe', 'subscriber', id, null, null).run();
  return json({ ok: true });
}

async function subscribersCsv(req, env) {
  const scope = await listScope(env, new URL(req.url).searchParams.get('list'));
  const { results } = await env.DB.prepare(`SELECT s.email, s.name, s.source, s.created_at, l.name AS list FROM subscribers s LEFT JOIN mailing_lists l ON l.id = s.list_id
    WHERE s.status = 'subscribed' AND ${scope.where.replace('list_id', 's.list_id')} ORDER BY s.created_at`).bind(...scope.bind).all();
  return csvResponse('puppy-connection-mailing-list.csv', ['Email', 'Name', 'List', 'Joined from', 'Joined'], results.map((r) => [r.email, r.name, r.list, r.source, r.created_at]));
}

// ------------------------------------------------------------------ sending to the mailing list

async function listCampaigns(req, env) {
  // Alex, 2026-12-07. Breeder emails (migrations/0108) are written here too, so their drafts are listed with the list's.
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.subject, c.body, c.status, c.audience, c.created_by, c.created_at, c.updated_at, c.send_started_at, c.sent_at, c.total, c.sent_count, c.failed_count, c.list_id,
            (SELECT l.name FROM mailing_lists l WHERE l.id = COALESCE(c.list_id, 'family')) AS list_name,
            k.breeder_id, k.kennel,
            -- What happened after sending (migrations/0111). No row means the email went before results were kept.
            r.campaign_id IS NOT NULL AS has_results, r.delivered, r.bounced, r.complained, r.opened, r.clicked, r.unsubscribed
       FROM campaigns c LEFT JOIN campaign_kennel k ON k.campaign_id = c.id LEFT JOIN campaign_results r ON r.campaign_id = c.id
      ORDER BY c.created_at DESC LIMIT 50`,
  ).all();
  // The count for each audience on each list, shown on the send button before anything is sent (launch workplan C5,
  // and migrations/0109 for the lists). A list email goes to the list on its draft, the family list unless another is chosen.
  const lists = await mailingLists(env);
  const byList = Object.fromEntries(lists.map((l) => [l.id, { subscribers: l.subscribed, all: l.subscribed + l.contact }]));
  const fam = byList[FAMILY_LIST] || { subscribers: 0, all: 0 };
  // A send to selected people (Alex, 2026-11-05). Each draft carries the ids ticked on it and how many of them on its list a send would reach.
  for (const c of results) {
    if (c.status !== 'draft') continue;
    c.list_id = campaignList(c);
    c.picked = (await env.DB.prepare('SELECT subscriber_id FROM campaign_picks WHERE campaign_id = ?').bind(c.id).all()).results.map((r) => r.subscriber_id);
    c.audiences = { ...(byList[c.list_id] || { subscribers: 0, all: 0 }), selected: await audienceCount(env, 'selected', c.id, c.list_id) };
  }
  // How many of everyone reachable have a name stored, so the editor can say how many get the {first name} fallback.
  const { named } = await env.DB.prepare("SELECT COUNT(*) AS named FROM subscribers WHERE status IN ('subscribed', 'contact') AND TRIM(COALESCE(name, '')) != ''").first();
  return json({ campaigns: results, subscribed: fam.subscribers, audiences: fam, by_list: byList, lists: lists.map((l) => ({ id: l.id, name: l.name })),
    named, address: await mailingAddress(env), email_mode: env.EMAIL_MODE || 'off' });
}

/** Tick or untick people on a draft for a send to selected people. Someone who unsubscribed cannot be ticked. */
async function pickCampaign(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await draftOf(env, id);
  if (c.status !== 'draft') throw bad('That email has been sent, so its people can no longer be changed.');
  const body = await readJson(req);
  const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)) : []);
  const add = list(body.add), remove = list(body.remove);
  if (add.length + remove.length > 5000) throw bad('Pick up to 5,000 people at a time.');
  const t = now();
  const stmts = [];
  if (body.clear === true) stmts.push(env.DB.prepare('DELETE FROM campaign_picks WHERE campaign_id = ?').bind(id));
  for (const sid of add) {
    stmts.push(env.DB.prepare("INSERT OR IGNORE INTO campaign_picks (campaign_id, subscriber_id, picked_at) SELECT ?, id, ? FROM subscribers WHERE id = ? AND status != 'unsubscribed'").bind(id, t, sid));
  }
  for (const sid of remove) stmts.push(env.DB.prepare('DELETE FROM campaign_picks WHERE campaign_id = ? AND subscriber_id = ?').bind(id, sid));
  stmts.push(auditStmt(env, 'operator', who.email, 'campaign.picks', 'campaign', id, null, { added: add.length, removed: remove.length, cleared: body.clear === true }));
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return json({ ok: true, selected: await audienceCount(env, 'selected', id, campaignList(c)) });
}

function campaignInput(body) {
  const subject = clean(body.subject, 150);
  const text = String(body.body || '').replace(/\r\n/g, '\n').trim().slice(0, 20000);
  if (!subject) throw bad('Give the email a subject.');
  if (!text) throw bad('Write the email before saving it.');
  return { subject, text };
}

async function createCampaign(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const { subject, text } = campaignInput(body);
  const l = await listById(env, body.list_id || FAMILY_LIST);
  if (!l) throw bad('That list no longer exists. Reload the page and choose again.');
  const cid = ulid(), t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, list_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(cid, subject, text, who.email, t, t, l.id === FAMILY_LIST ? null : l.id),
    auditStmt(env, 'operator', who.email, 'campaign.create', 'campaign', cid, null, { subject, list: l.id }),
  ]);
  return json({ id: cid }, 201);
}

/** Choose the list a draft list email goes to (migrations/0109). Ticks on people from another list stay, and are not counted. */
async function setCampaignList(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await draftOf(env, id);
  if (c.status !== 'draft') throw bad('That email has been sent, so its list can no longer be changed.');
  const body = await readJson(req);
  const l = await listById(env, body.list_id);
  if (!l) throw bad('That list no longer exists. Reload the page and choose again.');
  await env.DB.batch([
    env.DB.prepare("UPDATE campaigns SET list_id = ?, updated_at = ? WHERE id = ? AND status = 'draft'").bind(l.id === FAMILY_LIST ? null : l.id, now(), id),
    auditStmt(env, 'operator', who.email, 'campaign.list', 'campaign', id, { list: campaignList(c) }, { list: l.id }),
  ]);
  return json({ ok: true, list_id: l.id });
}

/** A mailing list email. A breeder email is not one, so no list route can change, test or send it. */
async function draftOf(env, id) {
  const c = await env.DB.prepare('SELECT * FROM campaigns WHERE id = ?').bind(id).first();
  if (!c || isBreederAudience(c.audience)) throw notFound();
  return c;
}

async function updateCampaign(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await draftOf(env, id);
  if (c.status !== 'draft') throw bad('That email has been sent, so it can no longer be changed.');
  const { subject, text } = campaignInput(await readJson(req));
  await env.DB.batch([
    env.DB.prepare('UPDATE campaigns SET subject = ?, body = ?, updated_at = ? WHERE id = ?').bind(subject, text, now(), id),
    auditStmt(env, 'operator', who.email, 'campaign.update', 'campaign', id, { subject: c.subject }, { subject }),
  ]);
  return json({ ok: true });
}

async function deleteCampaign(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await draftOf(env, id);
  if (c.status !== 'draft') throw bad('A sent email stays in the list as a record.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM campaign_picks WHERE campaign_id = ?').bind(id),
    env.DB.prepare("DELETE FROM campaigns WHERE id = ? AND status = 'draft'").bind(id),
    auditStmt(env, 'operator', who.email, 'campaign.delete', 'campaign', id, { subject: c.subject }, null),
  ]);
  return json({ ok: true });
}

/**
 * What stops an email going out as written (Alex, 2026-11-05): a field in braces the send cannot
 * fill in, or a picture whose file is not in R2. Checked before a test and before a send.
 */
async function readyToSend(env, c) {
  const unknown = unknownFields(c.subject, c.body);
  if (unknown.length) throw bad(`${unknown.join(', ')} cannot be filled in. Use {first name}, or take the braces out.`);
  for (const pid of pictureIds(c.body)) {
    if (!(await env.FILES.head(`email/${pid}`))) throw bad('A picture in the email is missing. Remove its line and add the picture again.');
  }
}

async function testCampaign(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await draftOf(env, id);
  await readyToSend(env, c);
  await sendCampaignTest(env, c, who.email, who.person && who.person.name);
  return json({ ok: true, to: who.email });
}

async function sendCampaign(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await draftOf(env, id);
  if (c.status !== 'draft') throw bad('That email has already been sent or is sending.');
  if (!(await mailingAddress(env))) throw bad('Add the mailing address first. The law on marketing email requires one in every email.');
  await readyToSend(env, c);
  const body = await readJson(req);
  let audience;
  try { audience = audienceOf(body.audience); } catch { throw bad('Choose subscribers only, all contacts, or selected people.'); }
  // The list the operator saw on the send button must still be the draft's list (migrations/0109).
  const listId = campaignList(c);
  if (body.list_id && body.list_id !== listId) throw bad('The list for this email changed since the page loaded. Check the list and send again.');
  const n = await audienceCount(env, audience, id, listId);
  if (!n) throw bad(audience === 'all' ? 'There are no contacts to send to.' : audience === 'selected' ? 'Tick the people to send to in the list first.' : 'Nobody is on the list yet.');
  // The count the operator saw must still be the count, so a send never reaches more people than they confirmed.
  if (Number(body.confirm_count) !== n) throw bad(`${audience === 'all' ? 'All contacts come' : audience === 'selected' ? 'The people ticked come' : 'The list comes'} to ${n} people now. Check the number and send again.`);
  const total = await startCampaign(env, id, audience, listId);
  await auditStmt(env, 'operator', who.email, 'campaign.send', 'campaign', id, null, { subject: c.subject, audience, list: listId, total }).run();
  ctx.waitUntil(runCampaigns(env).catch((e) => console.error('campaign run failed', e)));
  return json({ ok: true, total });
}

/**
 * A picture for a list email (Alex, 2026-11-05). The browser draws it as a JPEG up to 1200 px wide,
 * because Outlook for Windows shows no WebP. It is stored in R2 under email/<id> with no table row,
 * since the email's own text names it, and the portal serves it to mail clients at /email-image/<id>.
 */
const EMAIL_PICTURE_BYTES = 4 * 1024 * 1024;
const EMAIL_PICTURE_EDGE = 2400;
async function uploadEmailPicture(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.length > EMAIL_PICTURE_BYTES) throw bad('A picture for an email can be up to 4 MB.');
  const img = cleanImage(raw);
  if (img.type === 'image/webp') throw bad('Pictures in an email must be JPEG or PNG, because Outlook cannot show WebP.');
  if (img.size && Math.max(img.size.w, img.size.h) > EMAIL_PICTURE_EDGE) throw bad(`A picture for an email can be up to ${EMAIL_PICTURE_EDGE} pixels on its longest side.`);
  const pid = ulid();
  await env.FILES.put(`email/${pid}`, img.bytes, { httpMetadata: { contentType: img.type } });
  await auditStmt(env, 'operator', who.email, 'campaign.picture', 'email_picture', pid, null, { bytes: img.bytes.length, type: img.type }).run();
  return json({ id: pid, url: `${String(env.PORTAL_ORIGIN || '').replace(/\/+$/, '')}/email-image/${pid}`, width: img.size ? img.size.w : null, height: img.size ? img.size.h : null }, 201);
}

/**
 * The live preview beside the editor. It runs the same renderCampaign a send runs, with a sample
 * name or none, so what Amber sees is what the list gets. Nothing is saved or sent.
 */
async function previewCampaign(req, env) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const c = { subject: String(body.subject || '').slice(0, 150) || '(no subject yet)', body: String(body.body || '').slice(0, 20000) };
  const address = await mailingAddress(env);
  const msg = renderCampaign(c, { token: 'preview', portalOrigin: env.PORTAL_ORIGIN || '', address: address || ADDRESS_NOT_SET,
    status: body.status === 'contact' ? 'contact' : 'subscribed', logoUrl: emailLogoUrl(env), name: String(body.name || '').slice(0, 100),
    // A breeder email (migrations/0108) is drawn with the breeder footer, and a sample kennel name for the greeting.
    kind: body.kind === 'breeder' ? 'breeder' : 'list', kennel: String(body.kennel || '').slice(0, 120) });
  return json({ subject: msg.subject, html: msg.html, text: msg.text, unknown: unknownFields(c.subject, c.body) });
}

async function putMailingAddress(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const address = String((await readJson(req)).address || '').replace(/\r\n/g, '\n').trim().slice(0, 300);
  if (address.length < 10 || !/\d/.test(address)) throw bad('Enter a full postal address, such as a street address or a PO box with its city, state and ZIP.');
  const before = await mailingAddress(env);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('mailing_address', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(address),
    auditStmt(env, 'operator', who.email, 'settings.update', 'settings', 'mailing_address', { value: before || null }, { value: address }),
  ]);
  return json({ ok: true, address });
}

// ------------------------------------------------------------------ breeder emails (migrations/0108)
// Alex, 2026-12-05. Staff and owners email every approved kennel, or one kennel from its drawer, in the same editor
// as the mailing list. A breeder email's audience is fixed when its draft is made, the list routes refuse it (draftOf),
// and these routes refuse a list email, so staff can reach breeders and never the mailing list.

/** A breeder email, or 404. */
async function breederDraftOf(env, id) {
  const c = await env.DB.prepare('SELECT * FROM campaigns WHERE id = ?').bind(id).first();
  if (!c || !isBreederAudience(c.audience)) throw notFound();
  const k = c.audience === 'breeder' ? await campaignKennel(env, id) : null;
  return { ...c, breeder_id: k ? k.breeder_id : null, kennel: k ? k.kennel : null };
}

/** Who an audience reaches now, for the editor: how many, how many have a name, how many turned announcements off. */
async function breederReach(env, breederId) {
  const r = await breederRecipients(env, breederId || null);
  return { count: r.people.length, named: r.people.filter((p) => p.name).length, opted_out: r.opted_out };
}

async function kennelOf(env, breederId) {
  const b = await env.DB.prepare('SELECT b.id, b.status, p.business_name FROM breeders b LEFT JOIN breeder_profiles p ON p.breeder_id = b.id WHERE b.id = ?').bind(breederId).first();
  if (!b) throw notFound();
  return { id: b.id, status: b.status, name: b.business_name || 'This kennel' };
}

/** The Breeder emails screen: every breeder email, newest first, and who the chosen audience reaches now. */
async function listBreederEmails(req, env) {
  const q = new URL(req.url).searchParams;
  const breederId = q.get('breeder') || '';
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.subject, c.body, c.status, c.audience, c.created_by, c.created_at, c.updated_at, c.send_started_at, c.sent_at, c.total, c.sent_count, c.failed_count,
            k.breeder_id, k.kennel
       FROM campaigns c LEFT JOIN campaign_kennel k ON k.campaign_id = c.id
      WHERE c.audience IN ('breeders', 'breeder') ORDER BY c.created_at DESC LIMIT 100`,
  ).all();
  const kennel = breederId ? await kennelOf(env, breederId) : null;
  const reach = await breederReach(env, kennel ? kennel.id : null);
  // reach_all is every approved breeder, which the Mailing list shows beside one kennel's count.
  return json({ campaigns: results, kennel, reach, reach_all: kennel ? await breederReach(env, null) : reach,
    address: await mailingAddress(env), email_mode: env.EMAIL_MODE || 'off' });
}

async function createBreederEmail(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const { subject, text } = campaignInput(body);
  const kennel = body.breeder_id ? await kennelOf(env, String(body.breeder_id)) : null;
  const cid = ulid(), t = now(), audience = kennel ? 'breeder' : 'breeders';
  await env.DB.batch([
    env.DB.prepare('INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, audience) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(cid, subject, text, who.email, t, t, audience),
    ...(kennel ? [env.DB.prepare('INSERT INTO campaign_kennel (campaign_id, breeder_id, kennel) VALUES (?, ?, ?)').bind(cid, kennel.id, kennel.name)] : []),
    auditStmt(env, 'operator', who.email, 'campaign.create', 'campaign', cid, null, { subject, audience, breeder_id: kennel ? kennel.id : null }),
  ]);
  return json({ id: cid }, 201);
}

async function updateBreederEmail(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await breederDraftOf(env, id);
  if (c.status !== 'draft') throw bad('That email has been sent, so it can no longer be changed.');
  const { subject, text } = campaignInput(await readJson(req));
  await env.DB.batch([
    env.DB.prepare("UPDATE campaigns SET subject = ?, body = ?, updated_at = ? WHERE id = ? AND status = 'draft'").bind(subject, text, now(), id),
    auditStmt(env, 'operator', who.email, 'campaign.update', 'campaign', id, { subject: c.subject }, { subject }),
  ]);
  return json({ ok: true });
}

async function deleteBreederEmail(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await breederDraftOf(env, id);
  if (c.status !== 'draft') throw bad('A sent email stays in the list as a record.');
  await env.DB.batch([
    env.DB.prepare("DELETE FROM campaign_kennel WHERE campaign_id = ? AND EXISTS (SELECT 1 FROM campaigns WHERE id = ? AND status = 'draft')").bind(id, id),
    env.DB.prepare("DELETE FROM campaigns WHERE id = ? AND status = 'draft'").bind(id),
    auditStmt(env, 'operator', who.email, 'campaign.delete', 'campaign', id, { subject: c.subject }, null),
  ]);
  return json({ ok: true });
}

async function testBreederEmail(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await breederDraftOf(env, id);
  await readyToSend(env, c);
  await sendCampaignTest(env, c, who.email, who.person && who.person.name, { kennel: c.kennel || '' });
  await auditStmt(env, 'operator', who.email, 'campaign.test', 'campaign', id, null, { subject: c.subject, audience: c.audience, to: 'self' }).run();
  return json({ ok: true, to: who.email });
}

async function sendBreederEmail(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const c = await breederDraftOf(env, id);
  if (c.status !== 'draft') throw bad('That email has already been sent or is sending.');
  if (!(await mailingAddress(env))) throw bad('An owner has to add the mailing address on the Mailing list screen first.');
  await readyToSend(env, c);
  const { count } = await breederReach(env, c.breeder_id);
  if (!count) throw bad(c.kennel ? `Nobody who signs in for ${c.kennel} can get this email.` : 'No approved breeder can get this email.');
  // The count the operator saw must still be the count, so a send never reaches more people than they confirmed.
  if (Number((await readJson(req)).confirm_count) !== count) throw bad(`This email would reach ${count} ${count === 1 ? 'person' : 'people'} now. Check the number and send again.`);
  let total;
  try { total = await startBreederCampaign(env, id); } catch (e) { throw bad(e.message); }
  const after = { subject: c.subject, audience: c.audience, total, kennel: c.kennel || null };
  await env.DB.batch([
    auditStmt(env, 'operator', who.email, 'campaign.send', 'campaign', id, null, after),
    // The kennel's own Activity shows the email (Alex, 2026-12-05).
    ...(c.breeder_id ? [auditStmt(env, 'operator', who.email, 'breeder.email', 'breeder', c.breeder_id, null, { campaign: id, subject: c.subject, total })] : []),
  ]);
  ctx.waitUntil(runCampaigns(env).catch((e) => console.error('campaign run failed', e)));
  return json({ ok: true, total });
}

/** Alex, 2026-12-07. The Mailing list writes to subscribers, every approved breeder or one kennel, so a draft moves
    between them here. Staff move a breeder email between all breeders and one kennel, and only an owner moves an email
    to or from the list, because staff never reach the list. Ticked people go when a draft becomes a breeder email. */
async function setEmailAudience(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const owner = who.person.role === 'owner';
  const c = await env.DB.prepare('SELECT id, subject, status, audience FROM campaigns WHERE id = ?').bind(id).first();
  if (!c || (!owner && !isBreederAudience(c.audience))) throw notFound();
  if (c.status !== 'draft') throw bad('That email has been sent, so who it goes to can no longer change.');
  const body = await readJson(req);
  const to = ['subscribers', 'breeders', 'breeder'].includes(body.audience) ? body.audience : '';
  if (!to) throw bad('Choose who the email goes to.');
  if (to === 'subscribers' && !owner) throw bad('Only an owner can send to the mailing list.');
  if (to === 'breeder' && !body.breeder_id) throw bad('Choose the kennel.');
  const kennel = to === 'breeder' ? await kennelOf(env, String(body.breeder_id)) : null;
  const was = await campaignKennel(env, id);
  const t = now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM campaign_kennel WHERE campaign_id = ? AND EXISTS (SELECT 1 FROM campaigns WHERE id = ? AND status = 'draft')").bind(id, id),
    ...(isBreederAudience(to) ? [env.DB.prepare("DELETE FROM campaign_picks WHERE campaign_id = ? AND EXISTS (SELECT 1 FROM campaigns WHERE id = ? AND status = 'draft')").bind(id, id)] : []),
    ...(kennel ? [env.DB.prepare('INSERT INTO campaign_kennel (campaign_id, breeder_id, kennel) VALUES (?, ?, ?)').bind(id, kennel.id, kennel.name)] : []),
    env.DB.prepare("UPDATE campaigns SET audience = ?, updated_at = ? WHERE id = ? AND status = 'draft'").bind(to, t, id),
    auditStmt(env, 'operator', who.email, 'campaign.audience', 'campaign', id,
      { audience: c.audience, breeder_id: was ? was.breeder_id : null }, { audience: to, breeder_id: kennel ? kennel.id : null }),
  ]);
  return json({ ok: true, audience: to, breeder_id: kennel ? kennel.id : null, kennel: kennel ? kennel.name : null });
}

// ------------------------------------------------------------------ the people who sign in here

async function listPeople(req, env) {
  const { results } = await env.DB.prepare('SELECT email, name, role, added_at FROM people ORDER BY role, name').all();
  return json(results);
}

async function addPerson(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const body = await readJson(req);
  const email = String(body.email || '').trim().toLowerCase();
  const name = clean(body.name, 120);
  const role = body.role === 'owner' ? 'owner' : 'staff';
  if (!EMAIL_OK.test(email)) throw bad('Enter a valid email address.');
  if (!name) throw bad('Enter their name.');
  if (await env.DB.prepare('SELECT 1 AS x FROM people WHERE email = ?').bind(email).first()) throw bad('That person can already sign in here.');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO people (email, name, role, added_at) VALUES (?, ?, ?, ?)').bind(email, name, role, now()),
    auditStmt(env, 'operator', who.email, 'person.add', 'person', email, null, { name, role }),
  ]);
  return listPeople(req, env);
}

async function ownersLeft(env, excluding) {
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM people WHERE role = 'owner' AND email != ?").bind(excluding).first();
  return n;
}

async function setPersonRole(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const email = decodeURIComponent(id).toLowerCase();
  const p = await env.DB.prepare('SELECT * FROM people WHERE email = ?').bind(email).first();
  if (!p) throw notFound();
  const role = (await readJson(req)).role === 'owner' ? 'owner' : 'staff';
  if (p.role === 'owner' && role === 'staff' && !(await ownersLeft(env, email))) throw bad('There has to be at least one owner.');
  await env.DB.batch([
    env.DB.prepare('UPDATE people SET role = ? WHERE email = ?').bind(role, email),
    auditStmt(env, 'operator', who.email, 'person.role', 'person', email, { role: p.role }, { role }),
  ]);
  return listPeople(req, env);
}

async function removePerson(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const email = decodeURIComponent(id).toLowerCase();
  const p = await env.DB.prepare('SELECT * FROM people WHERE email = ?').bind(email).first();
  if (!p) throw notFound();
  if (email === String(who.email).toLowerCase()) throw bad('Ask another owner to remove you.');
  if (p.role === 'owner' && !(await ownersLeft(env, email))) throw bad('There has to be at least one owner.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM people WHERE email = ?').bind(email),
    auditStmt(env, 'operator', who.email, 'person.remove', 'person', email, { name: p.name, role: p.role }, null),
  ]);
  return listPeople(req, env);
}

// ------------------------------------------------------------------ photos, managed for a breeder
// The same rules as the portal's photo upload: a puppy holds up to the photo limit, camera and
// location details are removed before storing, and the browser sends a small card copy after.

const CARD_MAX_EDGE = 1000;
const cardKeyOf = (key) => `${key}.card`;
const isPublicPuppy = async (env, id) => !!(await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').bind(id).first());

async function adminPuppyPhotos(req, env, ctx, id) {
  const { results } = await env.DB.prepare('SELECT id, position, aspect, r2_key, external_url, focus_x, focus_y, quality, quality_reasons FROM photos WHERE puppy_id = ? ORDER BY position').bind(id).all();
  // Uploaded photos come from R2 through /media; imported ones still live at their Wix address.
  return json(results.map((r) => ({ id: r.id, position: r.position, aspect: r.aspect, url: photoUrl(r), card: r.r2_key ? `/media/${r.id}/card` : r.external_url, focus_x: r.focus_x, focus_y: r.focus_y,
    quality: r.quality, messages: reasonText(r.quality_reasons) })));
}

/** Tap the face (Alex, 2026-11-04), set by Puppy Connection on a breeder's photo. */
async function adminSetPhotoFocus(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const photo = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
  if (!photo) throw notFound();
  const f = focusBody(await readJson(req));
  const stmts = [
    focusStmt(env, photo, f).bind(...focusBinds(photo, f), id),
    auditStmt(env, 'operator', who.email, 'photo.focus', 'puppy', photo.puppy_id, { photo: id, focus_x: photo.focus_x, focus_y: photo.focus_y }, { photo: id, focus_x: f.fx, focus_y: f.fy }),
  ];
  if (await isPublicPuppy(env, photo.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, focus_x: f.fx, focus_y: f.fy });
}

async function adminUploadPhoto(req, env, ctx, puppyId, who) {
  requireSameOrigin(req);
  const p = await env.DB.prepare('SELECT * FROM puppies WHERE id = ?').bind(puppyId).first();
  if (!p) throw notFound();
  if (p.publication_state === 'archived') throw bad('The breeder removed that puppy.');
  const s = await settings(env);
  const count = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MIN(position), 1) - 1 AS first FROM photos WHERE puppy_id = ?').bind(puppyId).first();
  if (count.n >= s.maxPhotos) throw bad(`A puppy can have up to ${s.maxPhotos} photos.`);
  const raw = new Uint8Array(await req.arrayBuffer());
  const img = cleanImage(raw);
  const sharedWith = await checkPhotoShared(env, p.breeder_id, p, img, new URL(req.url).searchParams.get('confirm'));
  const id = ulid();
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[img.type];
  const key = `uploads/${p.breeder_id}/${id}.${ext}`;
  await env.FILES.put(key, img.bytes, { httpMetadata: { contentType: img.type } });
  const aspect = img.size && img.size.h ? Math.round((img.size.w / img.size.h) * 1000) / 1000 : null;
  // Alex, 2026-11-10. A photo staff add waits for the same quality check as the breeder's own
  // (POST /api/photos/<id>/check, which the admin calls once the card copy is up, or the portal's
  // job every 15 minutes), so it reaches the site only when it passes. With the check off it counts at once.
  const quality = photoCheckMode(env) === 'off' ? null : 'pending';
  const stmts = [
    env.DB.prepare(`INSERT INTO photos (id, breeder_id, puppy_id, r2_key, content_type, bytes, position, aspect, width, height, created_at, quality, shared_with)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, p.breeder_id, puppyId, key, img.type, img.bytes.length, count.first, aspect,
      img.size ? img.size.w : null, img.size ? img.size.h : null, now(), quality, sharedWith),
    auditStmt(env, 'operator', who.email, 'photo.add', 'puppy', puppyId, null, { photo: id, bytes: img.bytes.length, breeder_id: p.breeder_id }),
  ];
  if (!quality) stmts.push(...await photoPassedStmts(env, puppyId, now(), { type: 'operator', email: who.email }));
  if (await isPublicPuppy(env, puppyId)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  // The WebP display and card copies, as the portal makes them (lib/images.js).
  await saveWebpCopies(env, key, img.bytes, img.type);
  return json({ id, url: `/media/${id}` }, 201);
}

/** The quality check on a photo staff added, as the portal runs it for the breeder's own (lib/photocheck.js). */
async function adminCheckPhoto(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const photo = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
  if (!photo) throw notFound();
  // A local test can ask the stand-in for a verdict. Nothing else can choose one.
  const sim = isLocal(req, env) ? req.headers.get('x-sim-photo-check') : null;
  const s = await settings(env);
  const r = await checkPhoto(env, photo, s.photoCheckRoute, { sim });
  if (r.judged && r.quality !== 'pass') {
    await auditStmt(env, 'operator', who.email, `photo.${r.quality}`, 'puppy', photo.puppy_id, null, { photo: id, reasons: r.reasons, breeder_id: photo.breeder_id }).run();
  }
  return json({ quality: r.quality, reasons: r.reasons, messages: r.messages, route: s.photoCheckRoute });
}

/**
 * Put a photo on the listing although the photo check did not pass it, for staff uploading on a
 * breeder's behalf (Alex, 2026-11-20). It counts as a passed photo for the schedule and a photo
 * hold, as Keep in Photo review does, and no email goes to the breeder.
 */
async function adminUsePhoto(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const ph = await env.DB.prepare("SELECT * FROM photos WHERE id = ? AND quality IN ('sent_back', 'review', 'pending')").bind(id).first();
  if (!ph) throw bad('That photo is already on the listing or was removed.');
  const stmts = [
    env.DB.prepare("UPDATE photos SET quality = 'pass', quality_note = ? WHERE id = ? AND quality IN ('sent_back', 'review', 'pending')")
      .bind(`used anyway by ${who.email}`, id),
    auditStmt(env, 'operator', who.email, 'photo.override', 'puppy', ph.puppy_id, { photo: id, quality: ph.quality, reasons: ph.quality_reasons }, { photo: id, quality: 'pass', breeder_id: ph.breeder_id }),
    ...await photoPassedStmts(env, ph.puppy_id, ph.created_at, { type: 'operator', email: who.email }),
  ];
  if (await isPublicPuppy(env, ph.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, quality: 'pass' });
}

/** The photos a puppy shares with another are right as they are, so they leave Waiting on you (lib/checks.js). */
async function sharedPhotosRight(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const p = await env.DB.prepare('SELECT id, breeder_id FROM puppies WHERE id = ?').bind(id).first();
  if (!p) throw notFound();
  await env.DB.batch([
    env.DB.prepare('UPDATE photos SET shared_with = NULL WHERE puppy_id = ? AND shared_with IS NOT NULL').bind(id),
    auditStmt(env, 'operator', who.email, 'photo.shared_right', 'puppy', id, null, { breeder_id: p.breeder_id }),
  ]);
  return json({ ok: true });
}

async function adminUploadCard(req, env, ctx, id) {
  requireSameOrigin(req);
  const photo = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
  if (!photo || !photo.r2_key) throw notFound();
  const img = cleanImage(new Uint8Array(await req.arrayBuffer()));
  if (!img.size || Math.max(img.size.w, img.size.h) > CARD_MAX_EDGE) throw bad(`A card copy can be up to ${CARD_MAX_EDGE} pixels on its longest side.`);
  if (await hasWebpCard(env, photo.r2_key, img.type)) return json({ ok: true, kept: 'server' }, 201);
  await env.FILES.put(cardKeyOf(photo.r2_key), img.bytes, { httpMetadata: { contentType: img.type } });
  return json({ ok: true }, 201);
}

async function adminDeletePhoto(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const photo = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
  if (!photo) throw notFound();
  const stmts = [
    env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(id),
    auditStmt(env, 'operator', who.email, 'photo.remove', 'puppy', photo.puppy_id, { photo: id, breeder_id: photo.breeder_id }, null),
  ];
  if (await isPublicPuppy(env, photo.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  if (photo.r2_key) await env.FILES.delete([photo.r2_key, cardKeyOf(photo.r2_key), `${photo.r2_key}.display`, `${photo.r2_key}.thumb`]);
  return json({ ok: true });
}

// ------------------------------------------------------------------ photo review (workplan A9)

// Photos the quality check held back while photo_check_route is review. Keep puts one on the
// listing; Send back tells the breeder what is wrong, as the breeder route does on its own.
async function photoReview(req, env) {
  const { results } = await env.DB.prepare(
    `SELECT ph.id, ph.puppy_id, ph.breeder_id, ph.quality_reasons, ph.created_at, p.name AS puppy, bp.business_name
       FROM photos ph JOIN puppies p ON p.id = ph.puppy_id LEFT JOIN breeder_profiles bp ON bp.breeder_id = ph.breeder_id
      WHERE ph.quality = 'review' ORDER BY ph.created_at LIMIT 200`,
  ).all();
  return json(results.map((r) => ({ ...r, url: `/media/${r.id}`, messages: reasonText(r.quality_reasons) })));
}

async function decidePhoto(req, env, ctx, id, who, outcome) {
  requireSameOrigin(req);
  const ph = await env.DB.prepare("SELECT * FROM photos WHERE id = ? AND quality = 'review'").bind(id).first();
  if (!ph) throw bad('That photo is no longer waiting for review.');
  const quality = outcome === 'keep' ? 'pass' : 'sent_back';
  const stmts = [
    env.DB.prepare("UPDATE photos SET quality = ?, quality_note = ? WHERE id = ? AND quality = 'review'").bind(quality, `${outcome} by ${who.email}`, id),
    auditStmt(env, 'operator', who.email, `photo.${quality}`, 'puppy', ph.puppy_id, null, { photo: id }),
  ];
  if (quality === 'pass' && await isPublicPuppy(env, ph.puppy_id)) stmts.push(dirtyStmt(env));
  // Workplan A12 and A14. A kept photo counts as a new photo for the schedule and a photo hold.
  if (quality === 'pass') stmts.push(...await photoPassedStmts(env, ph.puppy_id, ph.created_at, { type: 'operator', email: who.email }));
  await env.DB.batch(stmts);
  if (quality === 'sent_back') {
    const b = await loadBreeder(env, ph.breeder_id);
    const pup = await env.DB.prepare('SELECT name FROM puppies WHERE id = ?').bind(ph.puppy_id).first();
    ctx.waitUntil(sendMail(env, b.email, 'photo_sent_back', { puppy: pup.name, messages: reasonText(ph.quality_reasons), portalUrl: `${env.PORTAL_ORIGIN || ''}/#/litters` })
      .catch((e) => console.error(e)));
  }
  return json({ ok: true, quality });
}

// ------------------------------------------------------------------ reported listings (workplan A5)

async function listingReports(req, env) {
  return json(await listReports(env, new URL(req.url).searchParams.get('status')));
}

async function closeListingReport(req, env, ctx, id, who, outcome) {
  requireSameOrigin(req);
  const body = await readJson(req);
  if (!(await closeReport(env, id, outcome, body.note, who))) throw bad('That report is already closed.');
  return json({ ok: true });
}

/* Alex, 2026-12-08. Staff add and remove a puppy's videos from the admin, as they do its photos. The
   upload is the portal's own: Stream gives a one-time address and the browser sends the file there. */
async function adminPuppyVideos(req, env, ctx, id) {
  const s = await settings(env);
  const { results } = await env.DB.prepare('SELECT id, stream_uid, status FROM puppy_videos WHERE puppy_id = ? ORDER BY position, created_at').bind(id).all();
  return json({
    on: !!streamMode(env), max: s.maxVideos, max_seconds: s.videoMaxSeconds, max_bytes: MAX_UPLOAD_BYTES,
    videos: results.map((v) => ({ id: v.id, status: v.status, ...(v.status === 'ready' ? videoUrls(env, v.stream_uid, env.PORTAL_ORIGIN || '') : {}) })),
  });
}

async function adminStartVideo(req, env, ctx, puppyId, who) {
  requireSameOrigin(req);
  if (!streamMode(env)) throw bad('Video uploads are not switched on yet.');
  const p = await env.DB.prepare('SELECT * FROM puppies WHERE id = ?').bind(puppyId).first();
  if (!p) throw notFound();
  if (p.publication_state === 'archived') throw bad('The breeder removed that puppy.');
  const s = await settings(env);
  const have = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS last FROM puppy_videos WHERE puppy_id = ? AND status != 'error'").bind(puppyId).first();
  if (have.n >= s.maxVideos) throw bad(s.maxVideos ? `A puppy can have up to ${s.maxVideos} ${s.maxVideos === 1 ? 'video' : 'videos'}.` : 'Videos are not open for listings.');
  // The sim provider takes the file at the portal, so a local test sends it there.
  const up = await createUpload(env, { maxSeconds: s.videoMaxSeconds, breederId: p.breeder_id, puppyId, portalOrigin: env.PORTAL_ORIGIN || new URL(req.url).origin });
  const id = ulid();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO puppy_videos (id, breeder_id, puppy_id, stream_uid, status, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, p.breeder_id, puppyId, up.uid, 'uploading', have.last + 1, now()),
    auditStmt(env, 'operator', who.email, 'video.add', 'puppy', puppyId, null, { video: id, breeder_id: p.breeder_id, host: hostOf(up.uploadURL) }),
  ]);
  return json({ id, upload_url: up.uploadURL, max_bytes: MAX_UPLOAD_BYTES, max_seconds: s.videoMaxSeconds }, 201);
}

/** Called once the file is sent, and again while Stream is still working on it. */
async function adminCheckVideo(req, env, ctx, id) {
  requireSameOrigin(req);
  const row = await env.DB.prepare('SELECT * FROM puppy_videos WHERE id = ?').bind(id).first();
  if (!row) throw notFound();
  return json({ status: await refreshVideo(env, row) });
}

async function adminDeleteVideo(req, env, ctx, id, who) {
  requireSameOrigin(req);
  const v = await env.DB.prepare('SELECT * FROM puppy_videos WHERE id = ?').bind(id).first();
  if (!v) throw notFound();
  await removeVideo(env, v.stream_uid);
  const stmts = [
    env.DB.prepare('DELETE FROM puppy_videos WHERE id = ?').bind(id),
    auditStmt(env, 'operator', who.email, 'video.remove', 'puppy', v.puppy_id, { video: id, breeder_id: v.breeder_id }, null),
  ];
  if (v.status === 'ready' && await isPublicPuppy(env, v.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

async function adminOrderPhotos(req, env, ctx, puppyId, who) {
  requireSameOrigin(req);
  const { ids } = await readJson(req);
  const { results } = await env.DB.prepare('SELECT id FROM photos WHERE puppy_id = ?').bind(puppyId).all();
  const have = new Set(results.map((r) => r.id));
  if (!Array.isArray(ids) || ids.length !== have.size || !ids.every((x) => have.has(x))) throw bad('That photo order does not match this puppy.');
  const stmts = ids.map((pid, i) => env.DB.prepare('UPDATE photos SET position = ? WHERE id = ? AND puppy_id = ?').bind(i, pid, puppyId));
  stmts.push(auditStmt(env, 'operator', who.email, 'photo.order', 'puppy', puppyId, null, { ids }));
  if (await isPublicPuppy(env, puppyId)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ------------------------------------------------------------------ health guarantees (migrations/0105)
// Owners and staff open a kennel's guarantee and print a signed copy for the breeder.

async function guaranteeAdmin(req, env, ctx, breederId) {
  const res = await guaranteeFile(env, await loadGuarantee(env, breederId));
  if (!res) throw notFound();
  return res;
}

async function signingRow(env, id) {
  const row = await env.DB.prepare('SELECT * FROM guarantee_signings WHERE id = ?').bind(id).first();
  if (!row) throw notFound();
  return row;
}

async function signedCopyAdmin(req, env, ctx, id) {
  const res = await signedCopy(env, await signingRow(env, id), `/guarantee-signings/${id}/file`);
  if (!res) throw notFound();
  return res;
}

async function sentFileAdmin(req, env, ctx, id) {
  const res = await sentFile(env, await signingRow(env, id));
  if (!res) throw notFound();
  return res;
}

// ------------------------------------------------------------------ staff
// Owners can do everything. Staff manage listings for breeders and nothing more (the draft
// Amber marks up, hs-proposals/puppyconnection/staff-permissions.html). This is an allow list,
// so a route added later is owner-only until someone decides staff should have it.
const STAFF_ALLOWED = [
  // The email log is owner-only (Alex, 2026-10-24), because list emails name the people on the mailing list.
  // The overview (Alex, 2026-12-21). Staff see the figures and nudges; overviewFigures leaves the owner block out for them.
  ['GET', /^\/api\/(whoami|stats|attention|overview|listings|breeds|site|audit)$/],
  ['GET', /^\/api\/breed-alerts$/],
  ['GET', /^\/api\/breeders(\/[\w-]+)?$/],
  // Alex, 2026-11-05. Staff add a breeder, because Hope is staff, and open one with Manage as this breeder to
  // add its litters and puppies. Turning access on or off and the people on a kennel stay with the owners.
  ['POST', /^\/api\/breeders$/],
  ['POST', /^\/api\/breeders\/[\w-]+\/manage$/],
  ['GET', /^\/(media|brand)\//],
  // migrations/0105. Staff print signed guarantees for breeders.
  ['GET', /^\/(guarantees|guarantee-signings)\//],
  ['GET', /^\/dev\/mail$/],
  ['GET', /^\/api\/puppies\/[\w-]+\/photos$/],
  ['POST', /^\/api\/breeders\/[\w-]+\/notes$/],
  ['PUT', /^\/api\/breeders\/[\w-]+\/profile$/],
  ['POST', /^\/api\/puppies\/[\w-]+\/(hold|photos|shared-photos-right)$/],
  ['PUT', /^\/api\/puppies\/[\w-]+(\/photo-order)?$/],
  ['PUT', /^\/api\/litters\/[\w-]+$/],
  // Alex, 2026-11-07. Hope lists puppies without payment for the breeders she manages, one at a time or a litter.
  ['POST', /^\/api\/(puppies|litters)\/[\w-]+\/comp$/],
  ['POST', /^\/api\/site\/publish$/],
  ['POST', /^\/api\/photos\/[\w-]+\/(card|check|use)$/],
  ['PUT', /^\/api\/photos\/[\w-]+\/focus$/],
  ['DELETE', /^\/api\/photos\/[\w-]+$/],
  // Alex, 2026-11-10. A mom or dad photo and its face, as staff already do for puppy photos.
  ['POST', /^\/api\/parents\/[\w-]+\/photo(\/card)?$/],
  ['PUT', /^\/api\/parents\/[\w-]+\/photo\/focus$/],
  ['DELETE', /^\/api\/videos\/[\w-]+$/],
  // Alex, 2026-12-08. Staff add a puppy's videos, as they add its photos.
  ['GET', /^\/api\/puppies\/[\w-]+\/videos$/],
  ['POST', /^\/api\/puppies\/[\w-]+\/videos$/],
  ['POST', /^\/api\/videos\/[\w-]+\/check$/],
  // Workplan A5. Staff read and close reports. Suspending the breeder stays with the owners.
  ['GET', /^\/api\/listing-reports$/],
  ['GET', /^\/api\/photo-review$/],
  ['POST', /^\/api\/photo-review\/[\w-]+\/(keep|send_back)$/],
  ['POST', /^\/api\/listing-reports\/[\w-]+\/(handled|dismissed)$/],
  // Alex, 2026-12-05 (migrations/0108). Staff email breeders, all of them or one kennel, with the editor's preview and
  // pictures. The mailing list routes stay with the owners, and a list email cannot be reached through these.
  ['GET', /^\/api\/breeder-emails$/],
  ['POST', /^\/api\/breeder-emails$/],
  ['PUT', /^\/api\/breeder-emails\/[\w-]+$/],
  ['DELETE', /^\/api\/breeder-emails\/[\w-]+$/],
  ['POST', /^\/api\/breeder-emails\/[\w-]+\/(test|send)$/],
  ['POST', /^\/api\/(campaign-preview|email-pictures)$/],
  // Alex, 2026-12-07. Staff write breeder emails on the Mailing list screen, moving a draft between all breeders and one
  // kennel. The handler keeps list emails and the subscriber list with the owners.
  ['PUT', /^\/api\/campaigns\/[\w-]+\/audience$/],
  // Amber via Alex, 2026-12-12. Owners and staff read and print each breeder's monthly report.
  ['GET', /^\/api\/breeder-reports$/],
  ['GET', /^\/reports\/breeders(\/[\w-]+)?$/],
];
// The admin's pages may show pictures from the portal and the email logo from the public site,
// because the list email preview loads both from the same public addresses the email uses (Alex,
// 2026-11-05). Only a clean origin is added.
function pageHeaders(env) {
  const extra = [];
  for (const u of [env.PORTAL_ORIGIN, emailLogoUrl(env)]) {
    let origin = '';
    try { origin = new URL(u || '').origin; } catch { /* not set */ }
    if (/^https?:\/\/[\w.:-]+$/.test(origin) && !extra.includes(origin)) extra.push(origin);
  }
  // Alex, 2026-12-08. A video staff add goes from the browser straight to Stream's upload host, or
  // to the portal's stand-in when testing locally.
  const csp = SECURITY_HEADERS['content-security-policy'].replace("img-src 'self'", `img-src 'self' ${extra.join(' ')}`.trimEnd())
    .replace("default-src 'self';", `default-src 'self'; connect-src 'self' https://upload.videodelivery.net https://upload.cloudflarestream.com https://*.cloudflarestream.com${env.PORTAL_ORIGIN && extra.length ? ' ' + extra[0] : ''};`);
  return { ...SECURITY_HEADERS, 'content-security-policy': csp };
}
const staffMay = (method, pathname) => STAFF_ALLOWED.some(([m, rx]) => m === method && rx.test(pathname));

const ROUTES = [
  // Workplan A17. The launch checklist (lib/checklist.js). Owners only, like every route staff are not given.
  ['GET', /^\/api\/checklist$/, checklist],
  ['GET', /^\/api\/checklist\/summary$/, checklistSummary],
  ['POST', /^\/api\/checklist\/items$/, addChecklistItem],
  ['GET', /^\/api\/checklist\/items\/([\w-]+)$/, checklistItem],
  ['PUT', /^\/api\/checklist\/items\/([\w-]+)$/, editChecklistItem],
  ['POST', /^\/api\/checklist\/items\/([\w-]+)\/tick$/, tickChecklistItem],
  ['POST', /^\/api\/checklist\/items\/([\w-]+)\/move$/, moveChecklistItem],
  ['POST', /^\/api\/checklist\/items\/([\w-]+)\/(archive|restore)$/, archiveChecklistItem],
  ['POST', /^\/api\/checklist\/items\/([\w-]+)\/comments$/, commentChecklistItem],
  ['POST', /^\/api\/checklist\/items\/([\w-]+)\/parts$/, addChecklistPart],
  ['PUT', /^\/api\/checklist\/parts\/([\w-]+)$/, editChecklistPart],
  ['POST', /^\/api\/checklist\/parts\/([\w-]+)\/tick$/, tickChecklistPart],
  ['POST', /^\/api\/checklist\/parts\/([\w-]+)\/move$/, moveChecklistPart],
  ['POST', /^\/api\/checklist\/parts\/([\w-]+)\/(archive|restore)$/, archiveChecklistPart],
  ['GET', /^\/api\/photo-review$/, photoReview],
  ['POST', /^\/api\/photo-review\/([\w-]+)\/(keep|send_back)$/, decidePhoto],
  ['GET', /^\/api\/listing-reports$/, listingReports],
  ['POST', /^\/api\/listing-reports\/([\w-]+)\/(handled|dismissed)$/, closeListingReport],
  ['DELETE', /^\/api\/videos\/([\w-]+)$/, adminDeleteVideo],
  ['GET', /^\/api\/puppies\/([\w-]+)\/videos$/, adminPuppyVideos],
  ['POST', /^\/api\/puppies\/([\w-]+)\/videos$/, adminStartVideo],
  ['POST', /^\/api\/videos\/([\w-]+)\/check$/, adminCheckVideo],
  ['GET', /^\/api\/campaigns$/, listCampaigns],
  ['POST', /^\/api\/campaigns$/, createCampaign],
  ['PUT', /^\/api\/campaigns\/([\w-]+)$/, updateCampaign],
  ['DELETE', /^\/api\/campaigns\/([\w-]+)$/, deleteCampaign],
  ['POST', /^\/api\/campaigns\/([\w-]+)\/test$/, testCampaign],
  ['POST', /^\/api\/campaigns\/([\w-]+)\/send$/, sendCampaign],
  ['PUT', /^\/api\/campaigns\/([\w-]+)\/picks$/, pickCampaign],
  ['PUT', /^\/api\/campaigns\/([\w-]+)\/audience$/, setEmailAudience],
  ['PUT', /^\/api\/campaigns\/([\w-]+)\/list$/, setCampaignList],
  ['POST', /^\/api\/campaign-preview$/, previewCampaign],
  ['GET', /^\/api\/breeder-emails$/, listBreederEmails],
  ['POST', /^\/api\/breeder-emails$/, createBreederEmail],
  ['PUT', /^\/api\/breeder-emails\/([\w-]+)$/, updateBreederEmail],
  ['DELETE', /^\/api\/breeder-emails\/([\w-]+)$/, deleteBreederEmail],
  ['POST', /^\/api\/breeder-emails\/([\w-]+)\/test$/, testBreederEmail],
  ['POST', /^\/api\/breeder-emails\/([\w-]+)\/send$/, sendBreederEmail],
  ['POST', /^\/api\/email-pictures$/, uploadEmailPicture],
  ['PUT', /^\/api\/mailing-address$/, putMailingAddress],
  ['GET', /^\/api\/people$/, listPeople],
  ['POST', /^\/api\/people$/, addPerson],
  ['PUT', /^\/api\/people\/([^/]+)$/, setPersonRole],
  ['DELETE', /^\/api\/people\/([^/]+)$/, removePerson],
  ['GET', /^\/api\/puppies\/([\w-]+)\/photos$/, adminPuppyPhotos],
  ['POST', /^\/api\/puppies\/([\w-]+)\/photos$/, adminUploadPhoto],
  ['POST', /^\/api\/puppies\/([\w-]+)\/shared-photos-right$/, sharedPhotosRight],
  ['PUT', /^\/api\/puppies\/([\w-]+)\/photo-order$/, adminOrderPhotos],
  ['PUT', /^\/api\/photos\/([\w-]+)\/focus$/, adminSetPhotoFocus],
  ['POST', /^\/api\/parents\/([\w-]+)\/photo$/, adminUploadParentPhoto],
  ['POST', /^\/api\/parents\/([\w-]+)\/photo\/card$/, adminUploadParentCard],
  ['PUT', /^\/api\/parents\/([\w-]+)\/photo\/focus$/, adminSetParentFocus],
  ['POST', /^\/api\/photos\/([\w-]+)\/card$/, adminUploadCard],
  ['POST', /^\/api\/photos\/([\w-]+)\/check$/, adminCheckPhoto],
  ['POST', /^\/api\/photos\/([\w-]+)\/use$/, adminUsePhoto],
  ['DELETE', /^\/api\/photos\/([\w-]+)$/, adminDeletePhoto],
  ['GET', /^\/api\/subscribers$/, listSubscribers],
  // migrations/0131. Families waiting for each breed, as counts with no address, so staff see it too.
  ['GET', /^\/api\/breed-alerts$/, async (r, e) => json(await alertReport(e))],
  ['POST', /^\/api\/subscribers$/, addSubscriberAdmin],
  ['POST', /^\/api\/subscribers\/import$/, importSubscribers],
  ['POST', /^\/api\/subscribers\/move$/, moveSubscribers],
  ['POST', /^\/api\/mailing-lists$/, createMailingList],
  ['GET', /^\/api\/subscribers\.csv$/, subscribersCsv],
  ['POST', /^\/api\/subscribers\/([\w-]+)\/unsubscribe$/, unsubscribeAdmin],
  ['GET', /^\/dev\/mail$/, devMail],
  ['GET', /^\/api\/whoami$/, whoami],
  ['GET', /^\/api\/stats$/, stats],
  ['GET', /^\/api\/breeders$/, listBreeders],
  ['POST', /^\/api\/breeders$/, createBreeder],
  ['GET', /^\/api\/breeders\/([\w-]+)$/, breederDetail],
  ['POST', /^\/api\/breeders\/([\w-]+)\/(approve|decline|suspend|reinstate|reopen)$/, null],
  ['PUT', /^\/api\/breeders\/([\w-]+)\/email$/, changeEmail],
  ['POST', /^\/api\/breeders\/([\w-]+)\/people$/, addPersonAdmin],
  ['DELETE', /^\/api\/breeders\/([\w-]+)\/people\/([\w-]+)$/, (r, e, c, id, who, mid) => removePersonAdmin(r, e, c, id, who, mid)],
  ['POST', /^\/api\/breeders\/([\w-]+)\/people\/invite$/, invitePerson],
  ['POST', /^\/api\/breeders\/([\w-]+)\/people\/main$/, makeMainAdmin],
  ['POST', /^\/api\/breeders\/([\w-]+)\/people\/reset-authenticator$/, resetAuthenticator],
  ['PUT', /^\/api\/breeders\/([\w-]+)\/access$/, setAccessAdmin],
  ['POST', /^\/api\/breeders\/([\w-]+)\/listing-key$/, issueListingKey],
  ['DELETE', /^\/api\/breeders\/([\w-]+)\/listing-key$/, revokeListingKey],
  ['PUT', /^\/api\/breeders\/([\w-]+)\/plan$/, setPlanAdmin],
  ['GET', /^\/api\/plans$/, async (r, e) => json(await adminPlans(e))],
  ['POST', /^\/api\/breeders\/([\w-]+)\/manage$/, manageAs],
  ['PUT', /^\/api\/breeders\/([\w-]+)\/profile$/, editProfile],
  ['POST', /^\/api\/breeders\/([\w-]+)\/notes$/, addNote],
  ['POST', /^\/api\/breeders\/([\w-]+)\/close-request\/resolve$/, resolveClose],
  ['GET', /^\/brand\/([\w-]+)\/logo$/, (r, e, c, id) => brand(r, e, id, 'logo')],
  ['GET', /^\/brand\/([\w-]+)\/kennel$/, (r, e, c, id) => brand(r, e, id, 'kennel')],
  ['GET', /^\/api\/listings$/, listListings],
  ['POST', /^\/api\/puppies\/([\w-]+)\/hold$/, holdPuppy],
  ['POST', /^\/api\/puppies\/([\w-]+)\/comp$/, compPuppy],
  ['POST', /^\/api\/litters\/([\w-]+)\/comp$/, compLitter],
  ['PUT', /^\/api\/puppies\/([\w-]+)$/, editPuppy],
  ['PUT', /^\/api\/litters\/([\w-]+)$/, editLitter],
  ['GET', /^\/api\/breeds$/, listBreedsAdmin],
  ['POST', /^\/api\/breeds$/, addBreed],
  ['PUT', /^\/api\/breeds\/([\w-]+)$/, editBreed],
  ['GET', /^\/api\/terms$/, termsState],
  ['PUT', /^\/api\/terms\/draft$/, saveTermsDraft],
  ['POST', /^\/api\/terms\/publish$/, publishTerms],
  ['GET', /^\/api\/site$/, siteScreen],
  ['POST', /^\/api\/site\/publish$/, publishSite],
  ['GET', /^\/api\/email-log$/, emailLog],
  ['GET', /^\/api\/reports$/, reports],
  ['GET', /^\/api\/reports\/activity$/, activity],
  ['GET', /^\/api\/breeder-reports$/, breederReportList],
  ['GET', /^\/reports\/breeders$/, (r, e, c) => breederReportPage(r, e, c, null)],
  ['GET', /^\/reports\/breeders\/([\w-]+)$/, breederReportPage],
  ['GET', /^\/api\/reports\/(months|breeds|summary|views|searches|new_breeders|sales)\.csv$/, reportCsv],
  ['POST', /^\/api\/checkouts\/([\w-]+)\/refund$/, refundCheckout],
  ['POST', /^\/api\/checkouts\/([\w-]+)\/dispute$/, disputeCheckout],
  ['GET', /^\/api\/attention$/, attention],
  ['GET', /^\/api\/overview$/, overviewFigures],
  ['GET', /^\/api\/checkouts$/, listCheckouts],
  ['GET', /^\/api\/family-payments$/, listFamilyPayments],
  ['GET', /^\/api\/audit$/, auditList],
  ['GET', /^\/api\/settings$/, getSettings],
  ['GET', /^\/api\/jobs$/, listJobs],
  ['POST', /^\/api\/jobs\/(\w+)\/run$/, runJobNow],
  ['POST', /^\/api\/demo\/reset$/, demoReset],
  ['PUT', /^\/api\/settings$/, putSettings],
  ['GET', /^\/api\/export$/, exportData],
  ['POST', /^\/api\/site\/published$/, markPublished],
  ['GET', /^\/media\/parent\/([\w-]+)$/, (r, e, c, id) => parentPhotoAdmin(r, e, id, false)],
  ['GET', /^\/media\/parent\/([\w-]+)\/card$/, (r, e, c, id) => parentPhotoAdmin(r, e, id, true)],
  ['GET', /^\/media\/doc\/([\w-]+)$/, documentAdmin],
  ['GET', /^\/guarantees\/([\w-]+)\/file$/, guaranteeAdmin],
  ['GET', /^\/guarantee-signings\/([\w-]+)\/copy$/, signedCopyAdmin],
  ['GET', /^\/guarantee-signings\/([\w-]+)\/file$/, sentFileAdmin],
  ['GET', /^\/media\/([\w-]+)$/, media],
  ['GET', /^\/media\/([\w-]+)\/card$/, (r, e, c, id, who) => media(r, e, c, id, true)],
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const locked = gate(request, env);
    if (locked) return locked;
    try {
      const who = await identify(request, env, ctx);
      if (!who.ok) {
        const wantsHtml = (request.headers.get('accept') || '').includes('text/html');
        if (wantsHtml) {
          return new Response(`<!doctype html><meta charset="utf-8"><title>Not signed in</title><p style="font:16px system-ui;margin:3rem">${who.reason}</p>`,
            { status: who.status, headers: { 'content-type': 'text/html; charset=utf-8', ...SECURITY_HEADERS } });
        }
        return json({ error: who.reason }, who.status);
      }
      if (who.person.role !== 'owner' && !staffMay(request.method, url.pathname)) {
        if (url.pathname.startsWith('/api/')) return withHeaders(json({ error: 'Only an owner can do that.' }, 403), SECURITY_HEADERS);
      }
      for (const [method, rx, fn] of ROUTES) {
        const m = url.pathname.match(rx);
        if (!m || request.method !== method) continue;
        const res = fn ? await fn(request, env, ctx, m[1], who, m[2]) : await decide(request, env, ctx, m[1], who, m[2]);
        // A save that changed the site asks the portal, which holds the deploy hook, to publish about
        // 15 seconds later (lib/publish.js, publishSoon). The portal does nothing when no change waits.
        if (request.method !== 'GET' && request.method !== 'HEAD' && res.status < 400 && env.PORTAL && typeof env.PORTAL.fetch === 'function') {
          ctx.waitUntil(env.PORTAL.fetch('https://portal.internal/internal/publish-soon', { method: 'POST' }).catch((e) => console.error('publish soon failed', e)));
        }
        return withHeaders(res, SECURITY_HEADERS);
      }
      if (url.pathname.startsWith('/api/')) throw notFound();
      const asset = await env.ASSETS.fetch(new Request(new URL(url.pathname === '/' ? '/index.html' : url.pathname, url), request));
      const out = withHeaders(asset, pageHeaders(env));
      // Alex, 2026-11-01. An operator's browser is Puppy Connection's own: the public site reads this cookie
      // to keep its visits out of Google Analytics reports and the breeders' view and click counts.
      if (url.hostname.endsWith('puppy-connection.com') && (url.pathname === '/' || url.pathname.endsWith('.html'))) {
        out.headers.append('set-cookie', 'pc_staff=1; Domain=puppy-connection.com; Path=/; Max-Age=34560000; Secure; SameSite=Lax');
      }
      return out;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.extra || {}) }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong.' }, 500);
    }
  },
};
