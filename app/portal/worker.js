// The breeder portal (spec sections 6, 7 and 8). Breeders sign up and sign in here with a
// one-time emailed link, manage their kennel, litters, puppies and photos, and pay to list.
// It also carries the Stripe webhook and, in the local simulation, a stand-in Checkout page.

import {
  now, addDays, addMinutes, ulid, randomToken, sha256hex, slugify, esc, clean, cents,
  HttpError, notFound, forbidden, bad, json, html, redirect, readJson, requireSameOrigin,
  parseCookies, sessionCookieName, setCookie, isLocal, PORTAL_SECURITY_HEADERS as SECURITY_HEADERS, withHeaders, gate,
  showTestNotices, isOpenHosted, timingSafeEqual,
} from '../lib/util.js';
import { privacyPage, termsPage } from './legal.js';
import { addSubscriber, unsubscribeToken } from '../lib/subscribers.js';
import { alertSettings, alertBreeds, addAlerts, alertPerson, setAlerts, unsubscribeAlertToken, MAX_BREEDS } from '../lib/breed-alerts.js';
import { verifyResendSignature, recordResendEvent, recordUnsubscribe, recordBreederStop } from '../lib/email-results.js';
import {
  owned, loadBreeder, requireApproved, requireDrafting, settings, auditStmt, dirtyStmt, checkVersion,
  littersWithPuppies, photoUrl, profileFields, profileStmt, profileBefore, noticeContactChange,
  BRAND, extrasFields, profileMissing, breederBreeds, brandUrl, serveBrand, litterFields, litterInput, puppyFields, currentTerms, termsNeedAccept,
  PUPPY_EDIT_COLS, puppySet, puppyValues, referenceFields, referenceStmt, loadReference, REFERENCE_ROLES, puppySlug, puppySlugStmts,
} from '../lib/store.js';
import { sendMail, noticeTo, noticeOps, alertOps, alertOnce, failTest } from '../lib/mail.js';
import { siteBreederSlug } from '../lib/export.js';
import { breederStats } from '../lib/stats.js';
import { scheduled as runScheduled } from '../lib/jobs.js';
import { publishSite, publishSoon } from '../lib/publish.js';
import { exportSite } from '../lib/shape.js';
import {
  provider, sim, createCheckout, releaseCheckout, fulfillCheckout, handleEvent, verifyStripe, payability,
} from '../lib/payments.js';
import {
  plansOn, canPublishWithoutCheckout, publishOnPlan, listsFree, publishFree, placeGuard, planOverview, startPlan, finishPlanCheckout, changePlan, setPlanStopping, planCardUrl,
  simPlans, planRow, PLANS,
} from '../lib/plans.js';
import {
  connectStatus, startLink, finishLink, startNew, afterOnboarding, unlink, reserveTarget, reserveProblem, startDeposit, startPayment, releaseOwnHold, payChoices, balanceTarget, balanceProblem, balanceDue, startBalance,
  kennelPayments, issueBalanceLink, kindWord, saveKennelPaySettings,
  fulfillDeposit, cancelDeposit, handleConnectEvent,
} from '../lib/connect.js';
import { cleanImage, saveWebpCopies, hasWebpCard } from '../lib/images.js';
import { reportTarget, reportForm, saveReport } from '../lib/reports.js';
import { photoCheckMode, checkPhoto, reasonText } from '../lib/photocheck.js';
import { photoPassedStmts, scheduleFor, inactivitySettings } from '../lib/inactivity.js';
import { draftRemindersOn, setDraftReminders } from '../lib/drafts.js';
import {
  streamMode, createUpload, refreshVideo, hostOf, removeVideo, videoUrls, simUpload, simServe, MAX_UPLOAD_BYTES,
} from '../lib/stream.js';
import { googleEnabled, startUrl, exchangeCode, verifyWithGoogle, randomString } from '../lib/google.js';
import {
  parentFields, PARENT_EDIT_COLS, storeParentPhoto, storeParentCard, PARENT_PHOTO_CLEAR, checkLitterParents, parentsFor, documentsFor, storeDocument, moveDocument, DOC_KINDS, MAX_DOCS, MAX_DOC_BYTES,
  healthCatalog, cleanDocument, replaceDocumentFile, docVersion,
} from '../lib/parents.js';
import { extractFromDocument, extractRefusal, nameDocument, tidyFileName } from '../lib/docextract.js';
import { rotatePdf } from '../lib/pdfrotate.js';
import { focusBody, focusStmt, focusBinds, parentFocusStmt } from '../lib/focusedit.js';
import { listWithoutPayment, litterCompIds } from '../lib/listing.js';
import { checkDates, checkOldBirth, checkSpelling, checkColor, missingFacts, checkBirthKept, checkLitterGap, checkDescription, checkPhotoShared, checkEditorStatus } from '../lib/checks.js';
import { autoListings, autoPuppy, autoPublish, autoUnlist, autoCheckout, autoPhoto, autoOrder, autoParentPhoto, autoParentDocument } from '../lib/autolist.js';
import { serveParentPhoto, serveDocument, serveEmailPicture, serveGuarantee } from '../lib/media.js';
import {
  loadGuarantee, guaranteeView, storeGuarantee, guaranteeFile, visibilityOf, MAX_GUARANTEE_BYTES, SIGN_DAYS,
  familyFields, createSigning, signingView, signingsFor, signingByToken, signingStatus, typedName, recordSignature, sentFile, signedCopy,
  deleteSignings, longTime, NOT_THE_SELLER,
} from '../lib/guarantees.js';
import {
  personFor, kennelsFor, onKennel, checkMakeMain, acceptKennelStmts, credentialFor, kennelPeople, checkNewPerson, addPersonStmts, removePersonStmts, makeMainStmts, newAuthToken,
  spendAuthToken, peekAuthToken, sendInvitation, hashPassword, checkPassword, passwordProblem, useSecondFactor, failureState,
  failureStmt, sealSecret, openSecret, base32, otpauthUri, matchTotp, newRecoveryCodes, accessStmts, ACCESS_HOW, MAX_MEMBERS,
  RESET_MINUTES, VERIFY_HOURS, MFA_MINUTES, OPERATOR_SESSION_HOURS, INVITE_DAYS, otherKennelNames,
} from '../lib/accounts.js';

/// Plan P6.3. A session lasts 60 days from its last renewal. Using it more than a day into
// its current window pushes the end out to 60 days from now and refreshes the cookie, so an
// active breeder stays signed in and an idle one is signed out after 60 days.
const SESSION_DAYS = 60;
// Launch workplan A26. Emails (sign-up confirmations and password resets) one address gets an hour.
const LINKS_PER_HOUR = 5;
// Wrong authenticator codes allowed on one sign-in or one set-password link before it is spent.
const CODE_TRIES = 5;
const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ipOf = (request) => request.headers.get('cf-connecting-ip') || 'local';

// ------------------------------------------------------------------ sessions

// The refreshed session cookie for a request whose session was renewed, added to the
// response by the router (fetch, below) unless the handler set the session cookie itself.
const RENEWED = new WeakMap();

/**
 * The session in this browser, or null: { hash, breeder, email, operator }. breeder is null while a
 * person on more than one kennel has not picked one yet on Choose a kennel (workplan A27), and
 * email is then the person's address. breeder.actor is who the audit log names for a write made in
 * this session: the signed-in person's own address, or, in a session an operator opened through the
 * admin's Manage as this breeder (workplan A24), "<operator> acting for <business>" as an operator.
 */
async function readSession(request, env) {
  const token = parseCookies(request)[sessionCookieName(request)];
  if (!token) return null;
  const hash = await sha256hex(token);
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE token_hash = ?').bind(hash).first();
  const t = now();
  if (!s || s.revoked_at || s.expires_at <= t) return null;
  if (!s.breeder_id) {
    if (s.operator_email || !s.email) return null;
    await renewSession(request, env, s, token, hash, t);
    return { hash, breeder: null, email: s.email.toLowerCase(), operator: null };
  }
  const breeder = await loadBreeder(env, s.breeder_id);
  if (!breeder) return null;
  if (s.operator_email) {
    // An operator's session lasts while the breeder's access stays on and the operator is still one.
    // Turning access off also revokes it (lib/accounts.js accessStmts), so this is the second lock.
    if (!breeder.manage_access) return null;
    const person = await env.DB.prepare('SELECT name FROM people WHERE email = ?').bind(s.operator_email).first();
    if (!person) return null;
    breeder.actor = ['operator', `${s.operator_email} acting for ${breeder.business_name || breeder.email}`];
    const until = await renewOperator(request, env, s, token, hash, t);
    return { hash, breeder, email: breeder.email, operator: { email: s.operator_email, name: person.name, until } };
  }
  // Workplan A27. The person must still be on this kennel. Removing them ends these sessions too
  // (lib/accounts.js signInsEndStmts), so this is the second lock, checked on every request.
  const email = String(s.email || breeder.email).toLowerCase();
  if (email !== String(breeder.email).toLowerCase() && !(await onKennel(env, email, breeder.id))) return null;
  await renewSession(request, env, s, token, hash, t);
  breeder.actor = ['breeder', email];
  return { hash, breeder, email, operator: null };
}

async function renewSession(request, env, s, token, hash, t) {
  if (s.expires_at < addDays(t, SESSION_DAYS - 1)) {
    const r = await env.DB.prepare('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .bind(addDays(t, SESSION_DAYS), t, hash).run();
    if (r.meta.changes === 1) RENEWED.set(request, setCookie(request, sessionCookieName(request), token, SESSION_DAYS * 86400));
  } else if (s.last_seen_at < addMinutes(t, -5)) {
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').bind(t, hash).run();
  }
}

/** An operator's session runs OPERATOR_SESSION_HOURS from the last use, renewed at most once a day. */
async function renewOperator(request, env, s, token, hash, t) {
  const hours = OPERATOR_SESSION_HOURS;
  if (s.expires_at >= addMinutes(t, (hours - 24) * 60)) return s.expires_at;
  const until = addMinutes(t, hours * 60);
  const r = await env.DB.prepare('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ? AND revoked_at IS NULL').bind(until, t, hash).run();
  if (r.meta.changes === 1) RENEWED.set(request, setCookie(request, sessionCookieName(request), token, hours * 3600));
  return until;
}

/** The signed-in kennel, or null. A session still on Choose a kennel has none, so it counts as null. */
async function currentSession(request, env) {
  const s = await readSession(request, env);
  return s && s.breeder ? s : null;
}

/** Who the audit log names for a write, [actor_type, actor]. */
const who = (breeder) => breeder.actor || ['breeder', breeder.email];

const CHOOSE = '/choose';

async function needSession(request, env) {
  const s = await readSession(request, env);
  if (!s) throw new HttpError(401, 'Please sign in.');
  // Workplan A27. Signed in, with more than one kennel and none picked yet.
  if (!s.breeder) throw new HttpError(409, 'Choose a kennel first.', { choose: CHOOSE });
  return s;
}

/**
 * A session the breeder opened themselves. Passwords, the authenticator, Puppy Connection access,
 * the people on the kennel and closing the account are the breeder's own, so an operator session
 * cannot change them (workplan A24). The admin has its own screens for people and access.
 */
async function needOwnSession(request, env) {
  const s = await needSession(request, env);
  if (s.operator) throw forbidden('Only the breeder can change this, signed in as themselves. Use the admin for people and access.');
  return s;
}

/**
 * Start a session. breederId is the kennel it opens on, or null for a person on more than one
 * kennel, who picks one on Choose a kennel next (workplan A27).
 */
async function startSession(request, env, breederId, email = null, { operator = null } = {}) {
  const token = randomToken();
  const t = now();
  if (!breederId && !operator) {
    await env.DB.prepare('INSERT INTO sessions (token_hash, breeder_id, created_at, expires_at, last_seen_at, email) VALUES (?, NULL, ?, ?, ?, ?)')
      .bind(await sha256hex(token), t, addDays(t, SESSION_DAYS), t, email).run();
    return setCookie(request, sessionCookieName(request), token, SESSION_DAYS * 86400);
  }
  if (operator) {
    // Workplan A24. OPERATOR_SESSION_HOURS, renewed on use (renewOperator), and it neither counts as
    // the breeder's first sign-in nor starts an imported breeder's inactivity clock.
    const hours = OPERATOR_SESSION_HOURS;
    await env.DB.prepare('INSERT INTO sessions (token_hash, breeder_id, created_at, expires_at, last_seen_at, email, operator_email) VALUES (?, ?, ?, ?, ?, NULL, ?)')
      .bind(await sha256hex(token), breederId, t, addMinutes(t, hours * 60), t, operator).run();
    return setCookie(request, sessionCookieName(request), token, hours * 3600);
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (token_hash, breeder_id, created_at, expires_at, last_seen_at, email) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(await sha256hex(token), breederId, t, addDays(t, SESSION_DAYS), t, email),
    // Workplan A2. The first sign-in starts the inactivity clock for an imported Wix breeder.
    env.DB.prepare('UPDATE breeders SET first_signin_at = ? WHERE id = ? AND first_signin_at IS NULL').bind(t, breederId),
  ]);
  return setCookie(request, sessionCookieName(request), token, SESSION_DAYS * 86400);
}

// ------------------------------------------------------------------ sign-in (launch workplan A26)

async function verifyTurnstile(request, env, token, action = 'auth') {
  if (!env.TURNSTILE_SECRET) {
    if (isLocal(request, env)) return;   // local simulation without a widget
    throw new HttpError(503, 'Sign-up is not set up yet.');
  }
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token || '');
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) body.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const out = await res.json().catch(() => ({}));
  const hostOk = !env.TURNSTILE_HOSTNAME || out.hostname === env.TURNSTILE_HOSTNAME;
  if (!out.success || !hostOk || (out.action && out.action !== action)) {
    throw bad('The security check did not pass. Please try again.');
  }
}

async function limit(env, key, message = 'Too many requests. Please wait a minute and try again.') {
  if (!env.AUTH_LIMITER) return;
  const { success } = await env.AUTH_LIMITER.limit({ key });
  if (!success) throw new HttpError(429, message);
}

/** Test only: tie an address to this browser, so the test mailbox shows its mail to this browser alone. */
async function claimMailbox(request, env, email, res) {
  if (env.EMAIL_MODE !== 'log' || !isLocal(request, env)) return;
  let box = parseCookies(request).pc_mailbox;
  if (!box || !/^[\w-]{40,50}$/.test(box)) box = randomToken();
  await env.DB.prepare('INSERT OR IGNORE INTO dev_mailbox_owners (token, email, created_at) VALUES (?, ?, ?)').bind(box, email, now()).run();
  res.headers.append('set-cookie', setCookie(request, 'pc_mailbox', box, 30 * 86400));
}

const readEmail = (v) => {
  const email = String(v || '').trim().toLowerCase();
  if (!EMAIL_RX.test(email) || email.length > 200) throw bad('Enter a valid email address.');
  return email;
};

/** At most LINKS_PER_HOUR sign-up and reset emails to one address an hour, answered the same way. */
async function tooManyLinks(env, email) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM auth_tokens WHERE email = ? AND purpose IN ('verify','reset') AND created_at > ?")
    .bind(email, addMinutes(now(), -60)).first();
  return r.n >= LINKS_PER_HOUR;
}

async function emailLink(request, env, ctx, { email, purpose, breederId = null, signupName = null, minutes, template }) {
  const { token, stmts } = await newAuthToken(env, { purpose, email, breederId, signupName, ip: ipOf(request), minutes });
  await env.DB.batch(stmts);
  const link = `${new URL(request.url).origin}/auth/set-password?t=${encodeURIComponent(token)}`;
  ctx.waitUntil(sendMail(env, email, template, { link }).catch((e) => console.error(`${template} mail failed`, e)));
}

/**
 * Sign-up. A new address gets a link that proves it is theirs and opens the page that sets the
 * password, and the account is made only when that page is used, so nobody can claim an address
 * they cannot read. An address that already signs in gets a password link instead. The answer is
 * the same either way, so the form never says whether an address has an account.
 */
async function authSignup(request, env, ctx) {
  const body = await readJson(request);
  const email = readEmail(body.email);
  await verifyTurnstile(request, env, body.turnstile_token);
  await limit(env, `signup:${ipOf(request)}`);
  const res = json({ ok: true, message: 'Check your email. We sent a link to confirm the address and choose your password. It works once and stops working after 24 hours.' });
  if (!(await tooManyLinks(env, email))) {
    const person = await personFor(env, email);
    if (person) await emailLink(request, env, ctx, { email, purpose: 'reset', breederId: person.breeder_id, minutes: RESET_MINUTES, template: 'password_reset' });
    else await emailLink(request, env, ctx, { email, purpose: 'verify', signupName: clean(body.business_name, 120), minutes: VERIFY_HOURS * 60, template: 'signup_verify' });
  }
  await claimMailbox(request, env, email, res);
  return res;
}

/** Forgot password, and the way an existing breeder with no password sets their first one. */
async function authForgot(request, env, ctx) {
  requireSameOrigin(request);
  const body = await readJson(request);
  const email = readEmail(body.email);
  await limit(env, `forgot:${ipOf(request)}`);
  const res = json({ ok: true, message: 'If that address signs in to Puppy Connection, we sent it a link to set a password. The link works once and stops working after 1 hour.' });
  if (!(await tooManyLinks(env, email))) {
    const person = await personFor(env, email);
    if (person) await emailLink(request, env, ctx, { email, purpose: 'reset', breederId: person.breeder_id, minutes: RESET_MINUTES, template: 'password_reset' });
  }
  await claimMailbox(request, env, email, res);
  return res;
}

/** A wrong password or code: counted for the address and the network address. */
async function lockedOut(env, email, ip) {
  const f = await failureState(env, email, ip);
  return f.email || f.ip;
}
const LOCKED = 'Too many wrong tries. Wait 15 minutes and try again, or use Forgot password to set a new password.';

/**
 * Sign in with an email and password. With an authenticator set up, a right password returns a
 * five-minute ticket and the code is asked for next (authTotp). An address with no password, or
 * none at all, still costs one hash, so the answer takes as long either way.
 */
async function authPassword(request, env) {
  requireSameOrigin(request);
  const body = await readJson(request);
  const email = readEmail(body.email);
  const ip = ipOf(request);
  if (await lockedOut(env, email, ip)) throw new HttpError(429, LOCKED);
  const person = await personFor(env, email);
  const cred = person ? await credentialFor(env, email) : null;
  const r = await checkPassword(env, String(body.password || '').slice(0, 200), cred && cred.password_hash);
  if (!person || !r.ok) {
    await failureStmt(env, email, ip, 'password').run();
    throw bad('That email and password do not match. If you have never set a password, use Forgot password and we will email you a link to set one.');
  }
  const stmts = [];
  if (r.rehash) stmts.push(env.DB.prepare('UPDATE credentials SET password_hash = ?, updated_at = ? WHERE email = ?').bind(await hashPassword(env, String(body.password)), now(), email));
  if (cred.totp_enabled_at) {
    const { token, stmts: mint } = await newAuthToken(env, { purpose: 'mfa', email, breederId: person.breeder_id, ip, minutes: MFA_MINUTES });
    await env.DB.batch([...stmts, ...mint]);
    return json({ need_code: true, ticket: token });
  }
  if (stmts.length) await env.DB.batch(stmts);
  const kennels = await verifiedKennels(env, email, { method: 'password' });
  const s = await signInPerson(request, env, email, kennels);
  return json({ ok: true, choose: s.choose }, 200, { 'set-cookie': s.cookie });
}

/** The second step: the authenticator code, or one recovery code, for a ticket from authPassword. */
async function authTotp(request, env) {
  requireSameOrigin(request);
  const body = await readJson(request);
  const gone = 'That sign-in took too long. Enter your email and password again.';
  const row = await peekAuthToken(env, body.ticket, ['mfa']);
  if (!row) throw bad(gone);
  const ip = ipOf(request);
  if (await lockedOut(env, row.email, ip)) throw new HttpError(429, LOCKED);
  const person = await personFor(env, row.email);
  const cred = await credentialFor(env, row.email);
  // Workplan A27. The ticket is for the person, who may be on several kennels, so it names no one kennel.
  if (!person || !cred || !cred.totp_enabled_at) throw bad(gone);
  const used = await useSecondFactor(env, cred, body.code);
  if (!used.ok) {
    await env.DB.batch([
      failureStmt(env, row.email, ip, 'code'),
      env.DB.prepare('UPDATE auth_tokens SET tries = tries + 1, used_at = CASE WHEN tries + 1 >= ? THEN ? ELSE used_at END WHERE token_hash = ?').bind(CODE_TRIES, now(), row.token_hash),
    ]);
    if (row.tries + 1 >= CODE_TRIES) throw new HttpError(429, 'That was too many wrong codes. Enter your email and password again.');
    throw bad('That code is not right. Use the six numbers your authenticator app shows now, or one of your recovery codes.');
  }
  if (!(await spendAuthToken(env, body.ticket, ['mfa']))) throw bad(gone);
  const kennels = await verifiedKennels(env, row.email, { method: used.how === 'recovery' ? 'recovery_code' : 'authenticator' });
  const left = used.how === 'recovery'
    ? (await env.DB.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE email = ? AND used_at IS NULL').bind(row.email).first()).n : null;
  const s = await signInPerson(request, env, row.email, kennels);
  return json({ ok: true, recovery_left: left, choose: s.choose }, 200, { 'set-cookie': s.cookie });
}

// Emailed sign-in codes and links are switched off (A26). An old link or a cached page gets a plain answer.
const NO_EMAIL_SIGNIN = 'Emailed sign-in codes and links are no longer used. Sign in with your password or with Google. If you have not set a password yet, use Forgot password on the sign-in page.';
const emailSigninGone = () => json({ error: NO_EMAIL_SIGNIN }, 410);
function oldLinkPage() {
  return html(page('Sign in', `<h1>Sign-in links are no longer used</h1><p>${esc(NO_EMAIL_SIGNIN)}</p><p><a class="btn btn-primary" href="/">Go to sign in</a></p>`), 410);
}

/** A plain server-rendered page. wide is for reading pages such as the privacy policy. */
// Workplan A11. The public site's address for the Visit site link on server pages, set from
// SITE_ORIGIN at the start of each request. It is the same for every request a deployment serves.
let PAGE_SITE = '';
const siteLink = () => (PAGE_SITE ? `<a class="plain-site" href="${esc(PAGE_SITE)}/">Visit site</a>` : '');

export function page(title, inner, { wide = false } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)} | Puppy Connection</title><link rel="icon" href="/favicon.ico?v=1" sizes="any"><link rel="icon" type="image/png" href="/favicon-32.png?v=1"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=1"><link rel="stylesheet" href="/portal.css?v=64"></head>
<body class="plain">${siteLink()}<main class="plain-card${wide ? ' plain-wide' : ''}"><a class="plain-mark" href="/"><img src="/logo-white.webp?v=1" alt="Puppy Connection" width="420" height="203"></a>${inner}</main>
<footer class="plain-foot"><a href="/privacy">Privacy</a><a href="/terms">Listing terms</a></footer><script src="/show-password.js?v=1"></script></body></html>`;
}

// ------------------------------------------------------------------ set a password (A25, A26)

const SET_PURPOSES = ['invite', 'reset', 'verify'];

function linkGonePage() {
  return html(page('Link expired', `<h1>That link has expired</h1>
<p>Each link works once. An invitation lasts 7 days, a new account link 24 hours and a password link 1 hour. On the <a href="/">sign-in page</a>, use Forgot password for a new one, or ask whoever invited you to send the invitation again.</p>`), 400);
}

async function setPasswordContext(env, row) {
  if (row.purpose === 'verify') return { heading: 'Choose your password', intro: 'Your email address is confirmed. Choose a password to finish creating your breeder account.' };
  const b = row.breeder_id ? await loadBreeder(env, row.breeder_id) : null;
  const name = (b && b.business_name) || 'your kennel';
  if (row.purpose === 'invite') {
    // Alex, 2026-10-31: someone invited to several kennels sets one password for all of them.
    const others = await otherKennelNames(env, row.email, row.breeder_id);
    // Alex, 2026-11-01: the other kennels open with this password, with no invitation of their own to open.
    const list = others.length > 2 ? `${others.slice(0, -1).join(', ')} and ${others[others.length - 1]}` : others.join(' and ');
    const more = others.length ? ` This one password also signs you in to ${list}, and each time you sign in you choose which kennel to open.` : '';
    return { heading: `Manage ${name} on Puppy Connection`, intro: `Choose a password to sign in to ${name} in the breeder portal.${more}`, name };
  }
  // Workplan A27. A reset for a person on several kennels names none of them, because one password signs in to all.
  if (!b) return { heading: 'Choose a new password', intro: 'This sets the password you use to sign in to each of your kennels on Puppy Connection.' };
  return { heading: 'Choose a new password', intro: `This sets the password you use to sign in to ${name}.` };
}

/**
 * Workplan A27. The invitation page for a person who already has a password: it asks for that
 * password, or for their authenticator code when they have one, and sets nothing new.
 */
function acceptForm({ t, email, name, needCode, error }) {
  const ask = needCode
    ? '<div class="field"><label for="code">Code from your authenticator app</label><input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required><p class="hint">Lost your phone? Type one of your recovery codes instead.</p></div>'
    : '<div class="field"><label for="pw">Your current password</label><input id="pw" name="password" type="password" autocomplete="current-password" maxlength="200" required></div><p class="hint">Forgot it? Use Forgot password on the <a href="/">sign-in page</a> first, then open this invitation again.</p>';
  return html(page(`Add ${name}`, `<h1>Add ${esc(name)} to your sign-in</h1>
<p>You already sign in to Puppy Connection as <b>${esc(email)}</b>. ${needCode ? 'Enter the code from your authenticator app' : 'Enter your current password'} to add ${esc(name)}. Your password stays the same, and you choose which kennel to open each time you sign in.</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/auth/set-password" class="set-password"><input type="hidden" name="t" value="${esc(t)}">
<input type="email" name="username" value="${esc(email)}" autocomplete="username" readonly hidden>
${ask}
<button class="btn btn-primary" type="submit">Add the kennel and sign in</button></form>`), error ? 400 : 200);
}

/** Whether an invitation goes to the page that asks for the person's current password (A27). */
const joinsWithExisting = (row, cred) => row.purpose === 'invite' && !!(cred && cred.password_hash);

function passwordForm({ t, email, heading, intro, needCode, error }) {
  return html(page('Choose a password', `<h1>${esc(heading)}</h1><p>${esc(intro)}</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
<form method="post" action="/auth/set-password" class="set-password"><input type="hidden" name="t" value="${esc(t)}">
<input type="email" name="username" value="${esc(email)}" autocomplete="username" readonly hidden>
<p class="muted small">Signing in as <b>${esc(email)}</b></p>
<div class="field"><label for="pw1">New password</label><input id="pw1" name="password" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></div>
<div class="field"><label for="pw2">Confirm password</label><input id="pw2" name="confirm" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></div>
<p class="hint">At least 10 characters.</p>
${needCode ? '<div class="field"><label for="code">Code from your authenticator app</label><input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required><p class="hint">Lost your phone? Type one of your recovery codes instead.</p></div>' : ''}
<button class="btn btn-primary" type="submit">Save password and sign in</button></form>`), error ? 400 : 200);
}

/** GET changes nothing, because mail scanners open links first. */
async function setPasswordPage(request, env) {
  const t = new URL(request.url).searchParams.get('t') || '';
  const row = await peekAuthToken(env, t, SET_PURPOSES);
  if (!row) return linkGonePage();
  const cred = row.purpose === 'verify' ? null : await credentialFor(env, row.email);
  const ctx = await setPasswordContext(env, row);
  if (joinsWithExisting(row, cred)) return acceptForm({ t, email: row.email, name: ctx.name, needCode: !!cred.totp_enabled_at });
  return passwordForm({ t, email: row.email, ...ctx, needCode: !!(cred && cred.totp_enabled_at) });
}

/**
 * Set the password from an invitation, a password link or a new account's confirmation link, and
 * sign in. With an authenticator set up the code is asked for too, so an email account alone
 * cannot take over a kennel. The link is spent only once everything on the page is right.
 */
async function setPassword(request, env) {
  requireSameOrigin(request);
  const form = await request.formData();
  const t = String(form.get('t') || '');
  const row = await peekAuthToken(env, t, SET_PURPOSES);
  if (!row) return linkGonePage();
  // An invitation is for one kennel, and a reset for a person on at least one (workplan A27). If the
  // address has since come off that kennel, or off every kennel, the link is dead.
  if (row.purpose === 'invite' && !(await onKennel(env, row.email, row.breeder_id, { awaiting: true }))) return linkGonePage();
  const person = await personFor(env, row.email);
  if (row.purpose === 'reset' && !person) return linkGonePage();
  const cred = row.purpose === 'verify' ? null : await credentialFor(env, row.email);
  if (joinsWithExisting(row, cred)) return acceptInvite(request, env, form, row, cred);
  const needCode = !!(cred && cred.totp_enabled_at);
  const again = async (error) => passwordForm({ t, email: row.email, ...(await setPasswordContext(env, row)), needCode, error });
  const password = String(form.get('password') || '');
  const problem = passwordProblem(password);
  if (problem) return again(problem);
  if (password !== String(form.get('confirm') || '')) return again('The two passwords are not the same. Type the same password in both boxes.');
  if (needCode) {
    const ip = ipOf(request);
    if (await lockedOut(env, row.email, ip)) return again(LOCKED);
    const used = await useSecondFactor(env, cred, form.get('code'));
    if (!used.ok) {
      await env.DB.batch([
        failureStmt(env, row.email, ip, 'code'),
        env.DB.prepare('UPDATE auth_tokens SET tries = tries + 1, used_at = CASE WHEN tries + 1 >= ? THEN ? ELSE used_at END WHERE token_hash = ?').bind(CODE_TRIES, now(), row.token_hash),
      ]);
      if (row.tries + 1 >= CODE_TRIES) return linkGonePage();
      return again('That code is not right. Use the six numbers your authenticator app shows now, or one of your recovery codes.');
    }
  }
  if (!(await spendAuthToken(env, t, SET_PURPOSES))) return linkGonePage();
  // The invited kennel opens for the person now, if it was waiting for them (A27).
  if (row.purpose === 'invite') await env.DB.batch(acceptKennelStmts(env, row.breeder_id, row.email, 'new_password'));
  const kennels = await verifiedKennels(env, row.email, { businessName: row.signup_name || '', method: `password_${row.purpose}` });
  const breederId = row.breeder_id || kennels[0].breeder_id;
  const tnow = now();
  const stmts = [
    env.DB.prepare(
      `INSERT INTO credentials (email, breeder_id, password_hash, password_set_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, password_set_at = excluded.password_set_at, updated_at = excluded.updated_at`,
    ).bind(row.email, breederId, await hashPassword(env, password), tnow, tnow),
    auditStmt(env, 'breeder', row.email, 'account.password_set', 'breeder', breederId, null, { email: row.email, via: row.purpose }),
  ];
  // A reset ends this person's other sessions on every kennel, in case the password was reset
  // because someone else had it.
  if (row.purpose === 'reset') stmts.push(personSessionsEndStmt(env, row.email, tnow));
  await env.DB.batch(stmts);
  // An invitation opens the kennel it was for. Otherwise the person goes to their one kennel, or to Choose a kennel.
  const s = row.purpose === 'invite'
    ? { cookie: await startSession(request, env, row.breeder_id, row.email), choose: undefined }
    : await signInPerson(request, env, row.email, kennels);
  return redirect(s.choose || '/', 303, { 'set-cookie': s.cookie });
}

/**
 * Every session a person signed in to themselves, on every kennel and on Choose a kennel. A main
 * address's sessions from before migrations/0010 carry no email, so those are found by the kennel.
 * except names the one session that carries on, when a person changes their password.
 */
function personSessionsEndStmt(env, email, t, except = '') {
  const e = String(email).toLowerCase();
  return env.DB.prepare(
    `UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL AND operator_email IS NULL AND token_hash != ?
       AND (email = ? OR (email IS NULL AND breeder_id IN (SELECT id FROM breeders WHERE email = ?)))`,
  ).bind(t, except, e, e);
}

/**
 * Workplan A27. An invitation to a person who already has a password. Their password, or their
 * authenticator code when they have one, proves it is them, and wrong tries count against the
 * address and the link like any other sign-in. Then the kennel opens for them and they are signed
 * in to it, with their password unchanged.
 */
async function acceptInvite(request, env, form, row, cred) {
  const t = String(form.get('t') || '');
  const ctx = await setPasswordContext(env, row);
  const needCode = !!cred.totp_enabled_at;
  const again = (error) => acceptForm({ t, email: row.email, name: ctx.name, needCode, error });
  const ip = ipOf(request);
  if (await lockedOut(env, row.email, ip)) return again(LOCKED);
  let how = 'password';
  if (needCode) {
    const used = await useSecondFactor(env, cred, form.get('code'));
    how = used.how === 'recovery' ? 'recovery_code' : 'authenticator';
    if (!used.ok) return wrongTry(env, row, ip, 'code', again, 'That code is not right. Use the six numbers your authenticator app shows now, or one of your recovery codes.');
  } else {
    const r = await checkPassword(env, String(form.get('password') || '').slice(0, 200), cred.password_hash);
    if (!r.ok) return wrongTry(env, row, ip, 'password', again, 'That password is not right. Use the password you sign in to Puppy Connection with.');
  }
  if (!(await spendAuthToken(env, t, ['invite']))) return linkGonePage();
  await env.DB.batch(acceptKennelStmts(env, row.breeder_id, row.email, how));
  await verifiedKennels(env, row.email, { method: 'invite_existing' });
  return redirect('/', 303, { 'set-cookie': await startSession(request, env, row.breeder_id, row.email) });
}

async function wrongTry(env, row, ip, kind, again, message) {
  await env.DB.batch([
    failureStmt(env, row.email, ip, kind),
    env.DB.prepare('UPDATE auth_tokens SET tries = tries + 1, used_at = CASE WHEN tries + 1 >= ? THEN ? ELSE used_at END WHERE token_hash = ?').bind(CODE_TRIES, now(), row.token_hash),
  ]);
  if (row.tries + 1 >= CODE_TRIES) return linkGonePage();
  return again(message);
}

// ------------------------------------------------------------------ Manage as this breeder (A24)

/**
 * The admin mints a two-minute, one-time hand-over (admin/worker.js manageAs) for an operator
 * Cloudflare Access has identified, and sends their browser here. Only its SHA-256 is in D1, which
 * the two Workers share. The portal spends it once, checks again that the breeder's access is on
 * and that the operator is still in people, and opens a session marked as theirs (OPERATOR_SESSION_HOURS).
 */
async function authHandoff(request, env) {
  const t = new URL(request.url).searchParams.get('t') || '';
  const row = await spendAuthToken(env, t, ['handoff']);
  const refuse = (title, text, status) => html(page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`), status);
  if (!row || !row.operator_email) return refuse('That link has expired', 'Open the breeder in the admin again and press Manage as this breeder. The link works once, for two minutes.', 400);
  const breeder = await loadBreeder(env, row.breeder_id);
  if (!breeder || !breeder.manage_access) return refuse('Puppy Connection access is off', 'This breeder has not turned on Puppy Connection access, so the portal cannot be opened for them.', 403);
  if (!(await env.DB.prepare('SELECT 1 AS x FROM people WHERE email = ?').bind(row.operator_email).first())) return refuse('Not allowed', 'That address is no longer an operator.', 403);
  const cookie = await startSession(request, env, breeder.id, null, { operator: row.operator_email });
  await auditStmt(env, 'operator', row.operator_email, 'operator.session_start', 'breeder', breeder.id, null, { hours: OPERATOR_SESSION_HOURS }).run();
  return redirect('/', 303, { 'set-cookie': cookie });
}

/**
 * The kennels for an email address that has just been proven, by a password, an emailed link or
 * by Google. Since workplan A27 an address may be on several. An existing person is signed in
 * whatever each kennel's status, because approval and suspension are enforced on every request
 * after this. The main address is marked verified and a person marked joined, on every kennel. A
 * new address becomes a pending breeder, so someone a breeder added is never given a new account.
 * Google never makes a new account (Alex, 2026-11-01): an address no kennel has added is refused
 * with GOOGLE_NO_ACCOUNT, and Create an account stays the way in for a new breeder.
 */
async function verifiedKennels(env, email, { businessName = '', contactName = null, method, allowNew = true }) {
  const t = now();
  const kennels = await kennelsFor(env, email);
  if (kennels.length) {
    const one = kennels.length === 1 ? kennels[0] : null;
    await env.DB.batch([
      // A person on several kennels is recorded once, against their address, and each kennel they
      // open is recorded when they choose it (chooseKennel).
      one ? auditStmt(env, 'breeder', email, `breeder.signin.${method}`, 'breeder', one.breeder_id, null, one.main ? null : { member: one.member_id })
        : auditStmt(env, 'breeder', email, `breeder.signin.${method}`, 'person', email, null, { kennels: kennels.map((k) => k.breeder_id) }),
      env.DB.prepare('UPDATE breeders SET email_verified_at = ? WHERE email = ? AND email_verified_at IS NULL').bind(t, email),
      env.DB.prepare('UPDATE breeder_members SET joined_at = ? WHERE email = ? AND joined_at IS NULL AND awaiting_accept = 0').bind(t, email),
    ]);
    return kennels;
  }
  // An address still waiting to confirm its only kennel from an invitation (A27) is not given a new account.
  if (await env.DB.prepare('SELECT 1 AS x FROM breeder_members WHERE email = ?').bind(email).first()) {
    throw bad('That address has an invitation waiting. Open the invitation email to add the kennel.');
  }
  if (!allowNew) throw new HttpError(403, GOOGLE_NO_ACCOUNT);
  const id = ulid();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO breeders (id, email, status, email_verified_at, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?, ?)`)
      .bind(id, email, t, t, t),
    env.DB.prepare('INSERT INTO breeder_profiles (breeder_id, business_name, contact_name, updated_at) VALUES (?, ?, ?, ?)')
      .bind(id, businessName || '', contactName, t),
    auditStmt(env, 'breeder', email, 'breeder.signup', 'breeder', id, null, { email, method }),
  ]);
  return [{ breeder_id: id, business_name: businessName || '', status: 'pending', main: true, member_id: null }];
}

/**
 * Workplan A27. Sign a person in once their address is proven. With one kennel the session opens on
 * it, exactly as before. With more, the session opens on no kennel and they go to Choose a kennel.
 */
async function signInPerson(request, env, email, kennels) {
  if (kennels.length === 1) return { cookie: await startSession(request, env, kennels[0].breeder_id, email), choose: undefined };
  return { cookie: await startSession(request, env, null, email), choose: CHOOSE };
}

// ------------------------------------------------------------------ Choose a kennel (workplan A27)

const KENNEL_STATUS = { pending: 'Waiting for approval', approved: 'Approved', suspended: 'Paused', declined: 'Not approved' };

function choosePageHtml(kennels, currentId, email) {
  const items = kennels.map((k) => {
    const name = k.business_name || 'A kennel with no name yet';
    const role = k.main ? 'You are the main contact' : 'You manage this kennel';
    const here = k.breeder_id === currentId;
    return `<li><form method="post" action="${CHOOSE}"><input type="hidden" name="kennel" value="${esc(k.breeder_id)}">
<button class="kennel-pick${here ? ' is-here' : ''}" type="submit"${here ? ' aria-current="true"' : ''}><span class="kennel-name">${esc(name)}</span>
<span class="kennel-meta">${esc(role)}. ${esc(KENNEL_STATUS[k.status] || '')}.${here ? ' Open now.' : ''}</span></button></form></li>`;
  }).join('');
  return page('Choose a kennel', `<h1>Choose a kennel</h1>
<p>You manage more than one kennel on Puppy Connection. Choose the one to open. You can come back here at any time with Switch kennel at the top of the portal.</p>
<p class="muted small">Signed in as <b>${esc(email)}</b></p>
<ul class="kennel-list">${items}</ul>
<form method="post" action="/auth/signout" class="kennel-signout"><button class="btn btn-quiet" type="submit">Sign out</button></form>`);
}

/** The Choose a kennel page. Only a person's own session has one, because an operator's stays on its kennel. */
async function choosePage(request, env) {
  const s = await readSession(request, env);
  if (!s || s.operator) return redirect('/', 303);
  const kennels = await kennelsFor(env, s.email);
  if (!kennels.length) return redirect('/', 303);
  return html(choosePageHtml(kennels, s.breeder ? s.breeder.id : null, s.email));
}

/**
 * Open the kennel picked on Choose a kennel. The person must be on it, so a forged id for someone
 * else's kennel is refused, and the audit log records each kennel opened and each switch.
 */
async function chooseKennel(request, env) {
  requireSameOrigin(request);
  const s = await readSession(request, env);
  if (!s) return redirect('/', 303);
  if (s.operator) throw forbidden('A Puppy Connection session stays on the kennel it was opened for.');
  const form = await request.formData();
  const id = String(form.get('kennel') || '');
  if (!(await onKennel(env, s.email, id))) {
    return html(page('Not one of your kennels', `<h1>That kennel is not one of yours</h1>
<p>You can open only the kennels you manage. <a href="${CHOOSE}">Choose a kennel</a> from your list.</p>`), 403);
  }
  const from = s.breeder ? s.breeder.id : null;
  if (from !== id) {
    const t = now();
    await env.DB.batch([
      env.DB.prepare('UPDATE sessions SET breeder_id = ?, last_seen_at = ? WHERE token_hash = ? AND revoked_at IS NULL').bind(id, t, s.hash),
      // Workplan A2. The first sign-in starts the inactivity clock for an imported Wix breeder.
      env.DB.prepare('UPDATE breeders SET first_signin_at = ? WHERE id = ? AND first_signin_at IS NULL').bind(t, id),
      auditStmt(env, 'breeder', s.email, from ? 'session.kennel_switch' : 'session.kennel_open', 'breeder', id, from ? { kennel: from } : null, { email: s.email, kennel: id }),
    ]);
  }
  return redirect('/', 303);
}

/**
 * Alex, 2026-11-09. The main contact of an approved kennel adds another kennel from the portal, with
 * its whole profile, and becomes its main contact. It starts pending and submitted, and Puppy
 * Connection approves or declines it in Approvals the same way as a sign-up. No reference is asked,
 * because the person already runs an approved kennel. The session moves to the new kennel, so the
 * logo and kennel photo upload to it next, and its parents, litters and puppies can be drafted while
 * it waits (requireDrafting). A second kennel with the same name is refused once with its name.
 */
async function addKennel(request, env, ctx) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const email = String(s.email).toLowerCase();
  const runs = await env.DB.prepare("SELECT COUNT(*) AS n FROM breeders WHERE email = ? AND status = 'approved'").bind(email).first();
  if (!runs.n) throw forbidden('Only the main contact of an approved kennel can add another kennel.');
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM breeders WHERE email = ? AND status = 'pending'").bind(email).first();
  if (waiting.n >= 10) throw bad('You have 10 kennels waiting for approval. Puppy Connection needs to review those before you add another.');
  const body = await readJson(request);
  if (body.accept_terms !== true) throw bad('Please accept the listing terms first.');
  if (body.confirm_seller !== true) throw bad(SELLER_UNTICKED);
  const f = profileFields(body);
  const missing = profileMissing(f);
  if (missing.length) throw bad(`The kennel still needs ${missing.join(', ')}.`);
  const x = await extrasFields(env, body);
  const same = await env.DB.prepare('SELECT b.id, p.business_name FROM breeder_profiles p JOIN breeders b ON b.id = p.breeder_id WHERE p.business_name = ? COLLATE NOCASE LIMIT 1')
    .bind(f.business_name).first();
  if (same && body.allow_duplicate !== true) {
    throw new HttpError(409, `A kennel named ${same.business_name} already exists. Add this one anyway only if it is a different kennel.`, { duplicate: true });
  }
  const terms = await settings(env);
  const id = ulid();
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO breeders (id, email, status, email_verified_at, profile_submitted_at, terms_version, terms_accepted_at, seller_confirmed_at, first_signin_at, created_at, updated_at)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, email, t, t, terms.termsVersion, t, t, t, t, t),
    env.DB.prepare(
      `INSERT INTO breeder_profiles (breeder_id, business_name, contact_name, public_phone, public_email, website_url, city, state, description, facebook_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, f.business_name, f.contact_name, f.public_phone, f.public_email, f.website_url, f.city, f.state, f.description, x.facebook_url, t),
    ...x.breed_ids.map((bid) => env.DB.prepare('INSERT INTO breeder_breeds (breeder_id, breed_id) VALUES (?, ?)').bind(id, bid)),
    auditStmt(env, 'breeder', email, 'breeder.add', 'breeder', id, null, { email, status: 'pending', from_kennel: s.breeder.id, ...f, ...x }),
    auditStmt(env, 'breeder', email, 'profile.submit', 'breeder', id, null, { terms_version: terms.termsVersion, seller_confirmed_at: t }),
    env.DB.prepare('UPDATE sessions SET breeder_id = ?, last_seen_at = ? WHERE token_hash = ? AND revoked_at IS NULL').bind(id, t, s.hash),
    auditStmt(env, 'breeder', email, 'session.kennel_switch', 'breeder', id, { kennel: s.breeder.id }, { email, kennel: id }),
  ]);
  // The same notice as a sign-up waiting for approval (NOTICE_TO), naming who added it.
  const adminUrl = `${env.ADMIN_ORIGIN || ''}/#/approvals/${id}`;
  for (const addr of await noticeTo(env, 'SELECT email FROM people')) {
    ctx.waitUntil(sendMail(env, addr, 'profile_submitted', { business: f.business_name, adminUrl, addedBy: email, runs: runs.n }).catch((e) => console.error(e)));
  }
  return json({ id }, 201);
}

// ------------------------------------------------------------------ Continue with Google (plan P6.1)

const GOOGLE_COOKIE = 'pc_google';
// The sign-in page shows the same words for ?google=unknown (portal.js renderSignIn).
const GOOGLE_NO_ACCOUNT = 'That Google account is not on Puppy Connection yet. To list with us, choose Create an account and sign up with your email and a password. If you help run a kennel that already lists with us, ask Puppy Connection or the kennel\'s main contact to invite this address.';
const googleRedirect = (request) => `${new URL(request.url).origin}/auth/google/callback`;

async function googleStart(request, env) {
  if (!googleEnabled(env)) throw notFound();
  if (env.AUTH_LIMITER) {
    const { success } = await env.AUTH_LIMITER.limit({ key: `ip:${request.headers.get('cf-connecting-ip') || 'local'}` });
    if (!success) throw new HttpError(429, 'Too many requests. Please wait a minute and try again.');
  }
  const { url, cookie } = await startUrl(env, googleRedirect(request));
  // state, nonce and the PKCE verifier stay in this browser for ten minutes, never in the URL.
  return redirect(url, 302, { 'set-cookie': setCookie(request, GOOGLE_COOKIE, cookie, 600) });
}

async function googleCallback(request, env) {
  if (!googleEnabled(env)) throw notFound();
  const url = new URL(request.url);
  const clear = setCookie(request, GOOGLE_COOKIE, '', 0);
  const fail = (why) => {
    console.warn('google sign-in refused:', why);
    return redirect('/?google=failed', 303, { 'set-cookie': clear });
  };
  if (url.searchParams.get('error')) return redirect('/?google=cancelled', 303, { 'set-cookie': clear });
  const [state, nonce, verifier] = String(parseCookies(request)[GOOGLE_COOKIE] || '').split('.');
  if (!state || url.searchParams.get('state') !== state) return fail('state does not match this browser');
  let claims;
  try {
    const idToken = await exchangeCode(env, url.searchParams.get('code') || '', verifier, googleRedirect(request));
    claims = await verifyWithGoogle(env, idToken, nonce);
  } catch (e) {
    return fail(e.message);
  }
  const email = String(claims.email).trim().toLowerCase();
  if (!EMAIL_RX.test(email)) return fail('email address not usable');
  let kennels;
  try { kennels = await verifiedKennels(env, email, { contactName: clean(claims.name, 120), method: 'google', allowNew: false }); } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    if (e.message === GOOGLE_NO_ACCOUNT) {
      console.warn('google sign-in refused: no kennel has added this address');
      return redirect('/?google=unknown', 303, { 'set-cookie': clear });
    }
    if (e.status === 400) {
      console.warn('google sign-in refused: invitation waiting');
      return redirect('/?google=invited', 303, { 'set-cookie': clear });
    }
    return fail(e.message);
  }
  const session = await signInPerson(request, env, email, kennels);
  const res = redirect(session.choose || '/', 303, { 'set-cookie': session.cookie });
  res.headers.append('set-cookie', clear);
  return res;
}

// One Tap and Google's in-page button (plan P6.8). The page asks for a nonce, which is also
// kept in an HttpOnly cookie, hands it to Google, and posts back the ID token Google returns.
// The token is checked exactly as the redirect flow checks it, nonce included, so a token
// lifted from another site or another sign-in is refused.
const ONETAP_COOKIE = 'pc_gnonce';

async function oneTapNonce(request, env) {
  if (!googleEnabled(env)) throw notFound();
  const nonce = randomString();
  return json({ nonce, client_id: env.GOOGLE_CLIENT_ID }, 200, { 'set-cookie': setCookie(request, ONETAP_COOKIE, nonce, 600), 'cache-control': 'no-store' });
}

async function oneTapSignIn(request, env) {
  if (!googleEnabled(env)) throw notFound();
  requireSameOrigin(request);
  const { credential } = await readJson(request);
  const nonce = parseCookies(request)[ONETAP_COOKIE];
  const clear = setCookie(request, ONETAP_COOKIE, '', 0);
  if (!nonce) throw new HttpError(400, 'That sign-in took too long. Please try again.');
  let claims;
  try {
    claims = await verifyWithGoogle(env, String(credential || ''), nonce);
  } catch (e) {
    console.warn('one tap refused:', e.message);
    return json({ error: 'Google sign-in did not go through. Please try again.' }, 400, { 'set-cookie': clear });
  }
  const email = String(claims.email).trim().toLowerCase();
  if (!EMAIL_RX.test(email)) return json({ error: 'That Google account has no usable email address.' }, 400, { 'set-cookie': clear });
  let kennels;
  try { kennels = await verifiedKennels(env, email, { contactName: clean(claims.name, 120), method: 'google', allowNew: false }); } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status, { 'set-cookie': clear });
    throw e;
  }
  const session = await signInPerson(request, env, email, kennels);
  const res = json({ ok: true, choose: session.choose }, 200, { 'set-cookie': session.cookie });
  res.headers.append('set-cookie', clear);
  return res;
}

/**
 * Sign out of this browser. A person on several kennels has one session that moves between them
 * (workplan A27), so this ends it on every kennel at once. The Choose a kennel page posts a form
 * here and is sent back to the sign-in page.
 */
async function signOut(request, env) {
  requireSameOrigin(request);
  const s = await readSession(request, env);
  if (s) {
    await env.DB.batch([
      env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').bind(now(), s.hash),
      // Workplan A24. End, on the banner of an operator's session, is recorded as theirs.
      ...(s.operator ? [auditStmt(env, 'operator', s.operator.email, 'operator.session_end', 'breeder', s.breeder.id, null, null)] : []),
    ]);
  }
  const clear = setCookie(request, sessionCookieName(request), '', 0);
  if (/application\/x-www-form-urlencoded|multipart\/form-data/.test(request.headers.get('content-type') || '')) return redirect('/', 303, { 'set-cookie': clear });
  return json({ ok: true, back: s && s.operator && env.ADMIN_ORIGIN ? `${env.ADMIN_ORIGIN}/#/breeders/${encodeURIComponent(s.breeder.id)}` : null }, 200, { 'set-cookie': clear });
}

/** Sign out of every device, this one included (plan P6.3; P2.7 gives it a screen). */
async function signOutAll(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needOwnSession(request, env);
  const r = await env.DB.batch([
    env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE breeder_id = ? AND revoked_at IS NULL').bind(now(), breeder.id),
    auditStmt(env, ...who(breeder), 'breeder.signout_all', 'breeder', breeder.id, null, null),
  ]);
  return json({ ok: true, ended: r[0].meta.changes }, 200, { 'set-cookie': setCookie(request, sessionCookieName(request), '', 0) });
}

// ------------------------------------------------------------------ profile

function publicBreeder(b, s) {
  return {
    id: b.id, email: b.email, status: b.status, profile_submitted_at: b.profile_submitted_at,
    terms_accepted_at: b.terms_accepted_at, seller_confirmed_at: b.seller_confirmed_at || null,
    profile: {
      business_name: b.business_name, slug: b.slug, contact_name: b.contact_name, public_phone: b.public_phone,
      public_email: b.public_email, website_url: b.website_url, city: b.city, state: b.state,
      description: b.description, version: b.profile_version,
    },
    fee_cents: s.feeCents, min_photos: s.minPhotos, max_photos: s.maxPhotos, terms_version: s.termsVersion,
    listing_days: s.listingDays, payments_mode: null,
  };
}

/** The public site's address, with no trailing slash, or '' when it is not set (plan P2.2). */
function siteOrigin(env) { return String(env.SITE_ORIGIN || '').replace(/\/+$/, ''); }

async function isPublicBreeder(env, breederId) {
  return !!(await env.DB.prepare('SELECT 1 AS x FROM public_breeders WHERE breeder_id = ?').bind(breederId).first());
}

async function me(request, env) {
  const sess = await needSession(request, env);
  const { breeder } = sess;
  const s = await settings(env);
  const out = publicBreeder(breeder, s);
  // Workplan A24. An operator's session carries a banner naming the kennel and the operator.
  out.operator = sess.operator;
  // Workplan A26. Recommend an authenticator to a person who has none, until they say Not now.
  const cred = sess.operator ? null : await credentialFor(env, sess.email);
  out.signed_in_as = sess.operator ? null : sess.email;
  out.authenticator_nudge = !sess.operator && !(cred && (cred.totp_enabled_at || cred.totp_nudge_dismissed_at));
  // Workplan A27. How many kennels this person signs in to, so the header offers Switch kennel when it is more than one.
  const kennels = sess.operator ? [] : await kennelsFor(env, sess.email);
  out.kennel_count = sess.operator ? 1 : kennels.length;
  // Alex, 2026-11-01. The header lists them in a drop-down, so it needs each name and state.
  out.kennels = kennels.length > 1
    ? kennels.map((k) => ({ id: k.breeder_id, name: k.business_name, status_label: KENNEL_STATUS[k.status] || '' }))
    : [];
  // Alex, 2026-11-09. The main contact of an approved kennel may add another (addKennel), and a kennel
  // added that way drafts its listings while it waits for approval.
  out.can_add_kennel = !sess.operator && kennels.some((k) => k.main && k.status === 'approved');
  out.drafts_ok = !!breeder.drafts_ok;
  // Alex, 2026-11-01. The walkthrough opens by itself the first time this person is in this kennel
  // once it is approved, the main contact or anyone managing it, until they close it (migrations/0087).
  // Until the table exists (deployed ahead of the migration) it stays shut rather than failing /api/me.
  out.walkthrough = !sess.operator && breeder.status === 'approved'
    && !(await env.DB.prepare('SELECT 1 AS x FROM walkthrough_seen WHERE email = ? AND breeder_id = ?').bind(sess.email, breeder.id).first().catch(() => true));
  out.payments_mode = env.PAYMENTS_MODE || 'off';
  out.test_notices = showTestNotices(env);
  out.mailbox = env.EMAIL_MODE === 'log' && isLocal(request, env);
  // Plan P2.3, the optional extras, and P2.2, the breeder's page on the site once it is public.
  out.extras = {
    facebook_url: breeder.facebook_url || null,
    breeds: await breederBreeds(env, breeder.id),
    logo_url: brandUrl('', breeder.id, 'logo', breeder.logo_key),
    kennel_url: brandUrl('', breeder.id, 'kennel', breeder.kennel_key),
    // migrations/0105. The kennel's one health guarantee, which families sign from a puppy.
    guarantee: await guaranteeState(env, breeder.id),
  };
  // Plan P3.4. The current listing terms, and whether this breeder has accepted that version.
  const terms = await currentTerms(env);
  out.terms = { version: terms.version, body: terms.body, published_at: terms.published_at, accepted_version: breeder.terms_version || null,
    needs_accept: termsNeedAccept(breeder, terms.version), seller_confirmed: !!breeder.seller_confirmed_at };
  out.site_origin = siteOrigin(env) || null;
  // Workplan A13. The reference a breeder names before approval, shown back to them while pending.
  out.reference_roles = REFERENCE_ROLES;
  out.reference = breeder.status === 'pending' ? await loadReference(env, breeder.id) : null;
  out.site_url = siteOrigin(env) && breeder.slug && await isPublicBreeder(env, breeder.id)
    ? sitePage(env, 'breeder', breeder.slug, siteBreederSlug(breeder)) : null;
  return json(out);
}

async function saveProfile(request, env, ctx) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  if (!['pending', 'approved'].includes(breeder.status)) throw forbidden('Your profile cannot be changed right now.');
  const body = await readJson(request);
  const f = profileFields(body);
  const stmts = [
    profileStmt(env, breeder.id, f, body.version),
    auditStmt(env, ...who(breeder), 'profile.update', 'breeder', breeder.id, profileBefore(breeder), f),
  ];
  if (breeder.status === 'approved') stmts.push(dirtyStmt(env));
  const res = await env.DB.batch(stmts);
  checkVersion(res[0], 'profile');
  noticeContactChange(env, ctx, breeder, f, who(breeder)[0]);
  return me(request, env);
}

/**
 * Plan P3.4. Accept the current listing terms, after Puppy Connection publishes a new version.
 * Nothing is blocked while a breeder has not, so this only records the acceptance. A breeder who
 * has not confirmed they are the seller (workplan A6) ticks that box here too, and only once.
 */
// Workplan A6. The box a breeder ticks once, with the listing terms (Amber and Alex, 2026-10-24).
const SELLER_UNTICKED = 'Tick the box to confirm you are the seller of the puppies you list.';

async function acceptTerms(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needOwnSession(request, env);
  const body = await readJson(request);
  const terms = await currentTerms(env);
  if (body.version !== terms.version) throw new HttpError(409, 'The listing terms changed again. Reload to read the latest version.');
  if (!breeder.profile_submitted_at) throw bad('Accept the terms when you submit your profile.');
  if (!breeder.seller_confirmed_at && body.confirm_seller !== true) throw bad(SELLER_UNTICKED);
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE breeders SET terms_version = ?, terms_accepted_at = ?, seller_confirmed_at = COALESCE(seller_confirmed_at, ?), updated_at = ? WHERE id = ?')
      .bind(terms.version, t, t, t, breeder.id),
    auditStmt(env, ...who(breeder), 'terms.accept', 'breeder', breeder.id, { terms_version: breeder.terms_version || null, seller_confirmed_at: breeder.seller_confirmed_at || null },
      { terms_version: terms.version, seller_confirmed_at: breeder.seller_confirmed_at || t }),
  ]);
  return me(request, env);
}

async function submitProfile(request, env, ctx) {
  requireSameOrigin(request);
  const { breeder } = await needOwnSession(request, env);
  if (breeder.status !== 'pending') throw bad('Only a pending account can be submitted.');
  const body = await readJson(request);
  if (body.accept_terms !== true) throw bad('Please accept the listing terms first.');
  if (!breeder.seller_confirmed_at && body.confirm_seller !== true) throw bad(SELLER_UNTICKED);
  const missing = profileMissing(breeder);
  if (missing.length) throw bad(`Your profile still needs ${missing.join(', ')}.`);
  // Workplan A13. Sign-up cannot finish without one reference who can confirm the breeder is real.
  const ref = referenceFields(body.reference);
  const s = await settings(env);
  const t = now();
  const first = !breeder.profile_submitted_at;
  await env.DB.batch([
    referenceStmt(env, breeder.id, ref),
    auditStmt(env, ...who(breeder), 'reference.save', 'breeder', breeder.id, null, { role: ref.role }),
    env.DB.prepare('UPDATE breeders SET terms_version = ?, terms_accepted_at = ?, seller_confirmed_at = COALESCE(seller_confirmed_at, ?), profile_submitted_at = COALESCE(profile_submitted_at, ?), updated_at = ? WHERE id = ?')
      .bind(s.termsVersion, t, t, t, t, breeder.id),
    auditStmt(env, ...who(breeder), 'profile.submit', 'breeder', breeder.id, null, { terms_version: s.termsVersion, seller_confirmed_at: breeder.seller_confirmed_at || t }),
  ]);
  if (first) {
    // Workplan B9. NOTICE_TO (info@puppy-connection.com) when set, otherwise every operator as before.
    const to = await noticeTo(env, 'SELECT email FROM people');
    const adminUrl = `${env.ADMIN_ORIGIN || ''}/#/approvals/${breeder.id}`;
    for (const addr of to) {
      ctx.waitUntil(sendMail(env, addr, 'profile_submitted', { business: breeder.business_name, adminUrl }).catch((e) => console.error(e)));
    }
  }
  return me(request, env);
}

/**
 * Workplan A13. A breeder still waiting for approval adds or corrects their reference. A breeder
 * who submitted before references were asked for adds one here, and the admin sees it at once.
 */
async function saveReference(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  if (breeder.status !== 'pending') throw forbidden('A reference is asked for only while an account waits for approval.');
  const ref = referenceFields(await readJson(request));
  await env.DB.batch([
    referenceStmt(env, breeder.id, ref),
    auditStmt(env, ...who(breeder), 'reference.save', 'breeder', breeder.id, null, { role: ref.role }),
  ]);
  return me(request, env);
}

// ------------------------------------------------------------------ profile extras (plan P2.3)

function requireEditableProfile(breeder) {
  if (!['pending', 'approved'].includes(breeder.status)) throw forbidden('Your profile cannot be changed right now.');
}

/** The breeds they raise and their Facebook page, both optional. */
async function saveExtras(request, env, ctx) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireEditableProfile(breeder);
  const body = await readJson(request);
  const { facebook_url: facebook, breed_ids: ids } = await extrasFields(env, body);
  const before = { facebook_url: breeder.facebook_url || null, breeds: (await breederBreeds(env, breeder.id)).map((b) => b.id) };
  const t = now();
  const stmts = [
    env.DB.prepare('UPDATE breeder_profiles SET facebook_url = ?, updated_at = ? WHERE breeder_id = ?').bind(facebook, t, breeder.id),
    env.DB.prepare('DELETE FROM breeder_breeds WHERE breeder_id = ?').bind(breeder.id),
    ...ids.map((id) => env.DB.prepare('INSERT INTO breeder_breeds (breeder_id, breed_id) VALUES (?, ?)').bind(breeder.id, id)),
    auditStmt(env, ...who(breeder), 'profile.extras', 'breeder', breeder.id, before, { facebook_url: facebook, breeds: ids }),
  ];
  if (breeder.status === 'approved') stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  // A changed Facebook page is a public contact link, so it gets the same notice as P6.6.
  if (breeder.profile_submitted_at && (breeder.facebook_url || null) !== facebook) {
    ctx.waitUntil(sendMail(env, breeder.email, 'contact_changed', {
      business: breeder.business_name, by: who(breeder)[0], portalUrl: env.PORTAL_ORIGIN || '',
      changes: [{ field: 'facebook_url', label: 'Facebook page', from: breeder.facebook_url || null, to: facebook }],
    }).catch((e) => console.error('contact change notice failed', e)));
  }
  return me(request, env);
}

/** Upload or replace the logo or the kennel photo. The old file is removed from R2 afterwards. */
async function uploadBrand(request, env, ctx, kind) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireEditableProfile(breeder);
  const col = BRAND[kind];
  const raw = new Uint8Array(await request.arrayBuffer());
  const img = cleanImage(raw);
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[img.type];
  const key = `brand/${breeder.id}/${kind}-${ulid()}.${ext}`;
  await env.FILES.put(key, img.bytes, { httpMetadata: { contentType: img.type } });
  const old = breeder[col];
  const stmts = [
    env.DB.prepare(`UPDATE breeder_profiles SET ${col} = ?, updated_at = ? WHERE breeder_id = ?`).bind(key, now(), breeder.id),
    auditStmt(env, ...who(breeder), `profile.${kind}.add`, 'breeder', breeder.id, old ? { key: old } : null, { key, bytes: img.bytes.length }),
  ];
  if (breeder.status === 'approved') stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  if (old) await env.FILES.delete([old, cardKey(old)]);
  return json({ ok: true, url: brandUrl('', breeder.id, kind, key) }, 201);
}

async function uploadBrandCard(request, env, ctx, kind) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireEditableProfile(breeder);
  const key = breeder[BRAND[kind]];
  if (!key) throw bad('Upload the image first.');
  const img = cleanImage(new Uint8Array(await request.arrayBuffer()));
  if (!img.size || Math.max(img.size.w, img.size.h) > CARD_MAX_EDGE) throw bad(`A card copy can be up to ${CARD_MAX_EDGE} pixels on its longest side.`);
  await env.FILES.put(cardKey(key), img.bytes, { httpMetadata: { contentType: img.type } });
  return json({ ok: true }, 201);
}

async function removeBrand(request, env, ctx, kind) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireEditableProfile(breeder);
  const col = BRAND[kind];
  const old = breeder[col];
  if (!old) return json({ ok: true });
  const stmts = [
    env.DB.prepare(`UPDATE breeder_profiles SET ${col} = NULL, updated_at = ? WHERE breeder_id = ?`).bind(now(), breeder.id),
    auditStmt(env, ...who(breeder), `profile.${kind}.remove`, 'breeder', breeder.id, { key: old }, null),
  ];
  if (breeder.status === 'approved') stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  await env.FILES.delete([old, cardKey(old)]);
  return json({ ok: true });
}

/** A breeder's logo or kennel photo. Public once the breeder is, and before that only to them. */
async function brandImage(request, env, kind, breederId) {
  const res = await serveBrand(env, breederId, kind, {
    card: new URL(request.url).searchParams.get('size') === 'card',
    allowPrivate: async () => { const s = await currentSession(request, env); return !!s && s.breeder.id === breederId; },
  });
  if (!res) throw notFound();
  return res;
}

const brandLogo = (r, e, c, id) => brandImage(r, e, 'logo', id);
const brandKennel = (r, e, c, id) => brandImage(r, e, 'kennel', id);

/// ------------------------------------------------------------------ account (plan P2.7)

const openRequest = (env, breederId) => env.DB.prepare(
  `SELECT id, kind, reason, created_at FROM account_requests
    WHERE breeder_id = ? AND withdrawn_at IS NULL AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 1`,
).bind(breederId).first();

async function account(request, env) {
  const s = await needSession(request, env);
  const { breeder, email } = s;
  const sessions = await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE breeder_id = ? AND revoked_at IS NULL AND expires_at > ? AND operator_email IS NULL')
    .bind(breeder.id, now()).first();
  const people = await kennelPeople(env, breeder.id);
  // Workplan A26. This person's own password and authenticator. An operator session sees neither.
  let security = null;
  if (!s.operator) {
    const cred = await credentialFor(env, email);
    const left = cred && cred.totp_enabled_at
      ? (await env.DB.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE email = ? AND used_at IS NULL').bind(email.toLowerCase()).first()).n : 0;
    security = { password_set: !!(cred && cred.password_set_at), password_set_at: cred ? cred.password_set_at : null,
      authenticator: !!(cred && cred.totp_enabled_at), authenticator_since: cred ? cred.totp_enabled_at : null, recovery_left: left };
  }
  return json({ email: breeder.email, signed_in_as: email, created_at: breeder.created_at, sessions: sessions.n,
    members: people.filter((p) => !p.main).map((p) => ({ id: p.member_id, email: p.email, name: p.name, added_at: p.added_at, joined_at: p.joined_at,
      invited_at: p.invited_at, invite_open_until: p.invite_open_until, password_set: p.password_set })),
    max_members: MAX_MEMBERS, close_request: await openRequest(env, breeder.id),
    is_main: !s.operator && email.toLowerCase() === String(breeder.email).toLowerCase(),
    operator: s.operator, security,
    // migrations/0115. Whether the person signed in gets the draft reminder emails. An operator session sees none.
    draft_reminders: s.operator ? null : { on: await draftRemindersOn(env, email) },
    // Workplan A24. Whether Puppy Connection may open the portal as this kennel.
    access: { on: !!breeder.manage_access, by: breeder.manage_access_by, at: breeder.manage_access_at, how: breeder.manage_access_how } });
}

// ------------------------------------------------------------------ people in the kennel

// Amber, 2026-10-10: a kennel run by a couple or a family wants a sign-in for each person. Each
// extra person signs in with their own address and has the same access as the first. Since
// workplan A26 they get an invitation link that sets their password (lib/accounts.js).

/** Add a person who can sign in to this kennel with their own address, and email them their link. */
async function addMember(request, env, ctx) {
  requireSameOrigin(request);
  const { breeder, email: by } = await needOwnSession(request, env);
  const body = await readJson(request);
  const email = await checkNewPerson(env, breeder, body.email);
  const { stmts } = addPersonStmts(env, breeder.id, email, body.name, by, who(breeder));
  await env.DB.batch(stmts);
  ctx.waitUntil(sendInvitation(env, { breeder, email, by, actor: who(breeder), portalOrigin: new URL(request.url).origin, template: 'member_added' })
    .catch((e) => console.error('member mail failed', e)));
  return account(request, env);
}

/** Remove a person from the kennel. Their sessions end at once and their links stop working. Their past changes stay in the log. */
async function removeMember(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder, email: by } = await needOwnSession(request, env);
  const m = await env.DB.prepare('SELECT id, email FROM breeder_members WHERE id = ? AND breeder_id = ?').bind(id, breeder.id).first();
  if (!m) throw notFound();
  await env.DB.batch(removePersonStmts(env, breeder.id, m, who(breeder)));
  if (String(by).toLowerCase() === m.email.toLowerCase()) {
    return json({ ok: true, signed_out: true }, 200, { 'set-cookie': setCookie(request, sessionCookieName(request), '', 0) });
  }
  return account(request, env);
}

/**
 * Workplan A25. The main contact hands the kennel's main email to another person on it. The old
 * main address stays on as an extra person, or comes off with its sessions ended.
 */
async function makeMain(request, env, ctx, id) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const { breeder, email } = s;
  if (email.toLowerCase() !== String(breeder.email).toLowerCase()) throw forbidden('Only the main contact can hand the main email to someone else.');
  const m = await env.DB.prepare('SELECT id, email FROM breeder_members WHERE id = ? AND breeder_id = ?').bind(id, breeder.id).first();
  if (!m) throw notFound();
  await checkMakeMain(env, breeder, m);
  const keepOld = (await readJson(request)).keep_old !== false;
  await env.DB.batch(makeMainStmts(env, breeder, m, { keepOld, addedBy: email, actor: who(breeder) }));
  if (!keepOld) return json({ ok: true, signed_out: true }, 200, { 'set-cookie': setCookie(request, sessionCookieName(request), '', 0) });
  return account(request, env);
}

// ------------------------------------------------------------------ Puppy Connection access (A24)

async function setAccess(request, env) {
  requireSameOrigin(request);
  const { breeder, email } = await needOwnSession(request, env);
  const on = (await readJson(request)).on === true;
  if (on !== !!breeder.manage_access) {
    await env.DB.batch(accessStmts(env, breeder.id, on, { by: email, how: ACCESS_HOW.breeder, actor: who(breeder), before: breeder.manage_access }));
  }
  return account(request, env);
}

// ------------------------------------------------------------------ password and authenticator (A26)

const upsertCred = (env, email, breederId) => env.DB.prepare(
  `INSERT INTO credentials (email, breeder_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING`,
).bind(email.toLowerCase(), breederId, now());

/** Change the password, or set a first one for someone who signs in with Google. */
async function changePassword(request, env) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const email = s.email.toLowerCase();
  const body = await readJson(request);
  const cred = await credentialFor(env, email);
  if (cred && cred.password_hash) {
    const ip = ipOf(request);
    if (await lockedOut(env, email, ip)) throw new HttpError(429, LOCKED);
    const r = await checkPassword(env, String(body.current || '').slice(0, 200), cred.password_hash);
    if (!r.ok) { await failureStmt(env, email, ip, 'password').run(); throw bad('Your current password is not right.'); }
  }
  const problem = passwordProblem(body.password);
  if (problem) throw bad(problem);
  const t = now();
  await env.DB.batch([
    upsertCred(env, email, s.breeder.id),
    env.DB.prepare('UPDATE credentials SET password_hash = ?, password_set_at = ?, updated_at = ? WHERE email = ?').bind(await hashPassword(env, String(body.password)), t, t, email),
    // Every other session of this person ends, on every kennel (A27), and this one carries on.
    personSessionsEndStmt(env, email, t, s.hash),
    auditStmt(env, 'breeder', email, 'account.password_change', 'breeder', s.breeder.id, null, { email }),
  ]);
  return account(request, env);
}

/** Start setting up an authenticator app. The secret waits in totp_pending until one code confirms it. */
async function authenticatorStart(request, env) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const email = s.email.toLowerCase();
  const secret = crypto.getRandomValues(new Uint8Array(20));
  await env.DB.batch([
    upsertCred(env, email, s.breeder.id),
    env.DB.prepare('UPDATE credentials SET totp_pending = ?, updated_at = ? WHERE email = ?').bind(await sealSecret(env, secret), now(), email),
  ]);
  const b32 = base32(secret);
  return json({ secret: b32.replace(/(.{4})/g, '$1 ').trim(), uri: otpauthUri(b32, email) });
}

/** Confirm the app with one code, turn the authenticator on and hand back ten recovery codes, once. */
async function authenticatorConfirm(request, env) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const email = s.email.toLowerCase();
  const cred = await credentialFor(env, email);
  if (!cred || !cred.totp_pending) throw bad('Start setting up the authenticator first.');
  const step = await matchTotp(await openSecret(env, cred.totp_pending), (await readJson(request)).code, -1);
  if (step == null) throw bad('That code is not right. Check the app shows Puppy Connection and type the six numbers it shows now.');
  const { codes, hashes } = await newRecoveryCodes();
  const t = now();
  await env.DB.batch([
    env.DB.prepare('UPDATE credentials SET totp_secret = totp_pending, totp_pending = NULL, totp_enabled_at = ?, totp_last_step = ?, updated_at = ? WHERE email = ?').bind(t, step, t, email),
    env.DB.prepare('DELETE FROM recovery_codes WHERE email = ?').bind(email),
    ...hashes.map((h) => env.DB.prepare('INSERT INTO recovery_codes (id, email, code_hash, created_at) VALUES (?, ?, ?, ?)').bind(ulid(), email, h, t)),
    auditStmt(env, 'breeder', email, 'account.authenticator_on', 'breeder', s.breeder.id, null, { email }),
  ]);
  return json({ ok: true, recovery_codes: codes });
}

/** Turn the authenticator off, with a code from it or a recovery code. */
async function authenticatorOff(request, env) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const email = s.email.toLowerCase();
  const cred = await credentialFor(env, email);
  if (!cred || !cred.totp_enabled_at) return account(request, env);
  const ip = ipOf(request);
  if (await lockedOut(env, email, ip)) throw new HttpError(429, LOCKED);
  const used = await useSecondFactor(env, cred, (await readJson(request)).code);
  if (!used.ok) { await failureStmt(env, email, ip, 'code').run(); throw bad('That code is not right. Use the six numbers your authenticator app shows now, or a recovery code.'); }
  await env.DB.batch([
    env.DB.prepare('UPDATE credentials SET totp_secret = NULL, totp_pending = NULL, totp_enabled_at = NULL, totp_last_step = NULL, updated_at = ? WHERE email = ?').bind(now(), email),
    env.DB.prepare('DELETE FROM recovery_codes WHERE email = ?').bind(email),
    auditStmt(env, 'breeder', email, 'account.authenticator_off', 'breeder', s.breeder.id, null, { email }),
  ]);
  return account(request, env);
}

/** Not now, on the recommendation to set up an authenticator. It does not come back for this person. */
async function authenticatorDismiss(request, env) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const email = s.email.toLowerCase();
  await env.DB.batch([
    upsertCred(env, email, s.breeder.id),
    env.DB.prepare('UPDATE credentials SET totp_nudge_dismissed_at = ?, updated_at = ? WHERE email = ?').bind(now(), now(), email),
  ]);
  return json({ ok: true });
}

/** The walkthrough was closed, skipped or watched to the end, so it no longer opens by itself in this kennel for this person. */
async function walkthroughSeen(request, env) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  await env.DB.prepare('INSERT OR IGNORE INTO walkthrough_seen (email, breeder_id, seen_at) VALUES (?, ?, ?)').bind(s.email.toLowerCase(), s.breeder.id, now()).run();
  return json({ ok: true });
}

/** Ask to close the account. This records the request and deletes nothing. */
async function askToClose(request, env, ctx) {
  requireSameOrigin(request);
  const { breeder } = await needOwnSession(request, env);
  if (await openRequest(env, breeder.id)) throw bad('You have already asked to close your account. Puppy Connection will be in touch.');
  const body = await readJson(request);
  const reason = clean(body.reason, 1000);
  const id = ulid();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO account_requests (id, breeder_id, kind, reason, created_at) VALUES (?, ?, 'close', ?, ?)").bind(id, breeder.id, reason, now()),
    auditStmt(env, ...who(breeder), 'account.close_request', 'breeder', breeder.id, null, { request: id }),
  ]);
  ctx.waitUntil(noticeOps(env, `${breeder.business_name || breeder.email} asked to close their account`,
    `${breeder.business_name || breeder.email} asked Puppy Connection to close their breeder account.${reason ? `\n\nTheir reason: ${reason}` : ''}\n\nNothing has been removed. Open the breeder in the admin to follow up:\n${env.ADMIN_ORIGIN || ''}/#/breeders?status=closing`)
    .catch((e) => console.error(e)));
  return account(request, env);
}

async function withdrawClose(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needOwnSession(request, env);
  const open = await openRequest(env, breeder.id);
  if (!open) throw bad('There is no request to close your account.');
  await env.DB.batch([
    env.DB.prepare('UPDATE account_requests SET withdrawn_at = ? WHERE id = ? AND breeder_id = ?').bind(now(), open.id, breeder.id),
    auditStmt(env, ...who(breeder), 'account.close_withdrawn', 'breeder', breeder.id, { request: open.id }, null),
  ]);
  return account(request, env);
}

/** Views and clicks per puppy (plan P2.5), for this breeder only. */
async function myStats(request, env) {
  const { breeder } = await needSession(request, env);
  return json(await breederStats(env, breeder.id, 30));
}

// ------------------------------------------------------------------ litters and puppies

async function listBreeds(env) {
  // The color and coat suggestions travel with each breed for the puppy editor (migrations/0009).
  const { results } = await env.DB.prepare('SELECT id, slug, name, colors, coats FROM breeds ORDER BY name').all();
  const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
  return json(results.map((b) => ({ id: b.id, slug: b.slug, name: b.name, colors: list(b.colors), coats: list(b.coats) })));
}

// litterFields and puppyFields live in lib/store.js, shared with the admin (plan P3.1).

async function createLitter(request, env) {
  requireSameOrigin(request);
  const { breeder, operator } = await needSession(request, env);
  requireDrafting(breeder);
  const body = await readJson(request);
  const f = await checkLitterParents(env, breeder.id, litterFields(body));
  checkDates(f, null, { staff: !!operator, confirm: body.confirm });
  checkOldBirth(f, null, { confirm: body.confirm });
  checkSpelling(f, null, { confirm: body.confirm });
  await checkLitterGap(env, { breederId: breeder.id, f, confirm: body.confirm });
  const breed = await env.DB.prepare('SELECT id FROM breeds WHERE id = ?').bind(f.breed_id).first();
  if (!breed) throw bad('Choose a breed from the list.');
  const id = ulid();
  await env.DB.batch(newLitterStmts(env, breeder, id, f, now()));
  return json({ id }, 201);
}

/** The new litter and its audit row. f is litterFields() already through checkLitterParents(). */
function newLitterStmts(env, breeder, id, f, t) {
  return [
    env.DB.prepare(
      `INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, mom_weight_lb, dad_weight_lb, description, mom_id, dad_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, breeder.id, f.breed_id, f.born_on, f.ready_on, f.mom_weight_lb, f.dad_weight_lb, f.description, f.mom_id, f.dad_id, t, t),
    auditStmt(env, ...who(breeder), 'litter.create', 'litter', id, null, f),
  ];
}

/**
 * Stops the whole batch when a row is no longer at the version the form started from. A D1 batch is
 * one transaction, so breaking a NOT NULL rule here undoes every statement in it, and guarded()
 * turns that into the usual 409. checkVersion() alone reads the result after the batch is saved,
 * which is too late once a batch writes both a litter and a puppy.
 */
const GUARDS = { litter: ['litters', 'at'], puppy: ['puppies', 'actor'] };
function versionGuard(env, kind, id, version) {
  const [table, col] = GUARDS[kind];
  return env.DB.prepare(
    `INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id)
     SELECT ${col === 'at' ? 'NULL' : "'guard'"}, 'system', ${col === 'actor' ? 'NULL' : "'guard'"}, 'guard', ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND version = ?)`,
  ).bind(kind, id, id, Number.isFinite(version) ? version : -1);
}
async function guarded(env, stmts) {
  try { return await env.DB.batch(stmts); } catch (e) {
    for (const [kind, [, col]] of Object.entries(GUARDS)) {
      if (String(e.message || e).includes(`audit_log.${col}`)) checkVersion({ meta: { changes: 0 } }, kind);
    }
    throw e;
  }
}

/**
 * Alex, 2026-12-23, from Hope and Mary. The mom and dad can be changed from a puppy. parents is
 * { mom_id, dad_id, version }, the litter's version when the form opened. Only those two columns
 * change, under the same rules as updateLitter. Returns no statements when nothing changed.
 */
async function litterParentStmts(env, breeder, litter, parents, t, confirm) {
  if (!parents || typeof parents !== 'object') return [];
  if (litter.archived_at) throw bad('That litter has been removed.');
  const f = await checkLitterParents(env, breeder.id, { mom_id: clean(parents.mom_id, 40), dad_id: clean(parents.dad_id, 40) }, litter);
  if (f.mom_id === (litter.mom_id || null) && f.dad_id === (litter.dad_id || null)) return [];
  await checkLitterGap(env, { breederId: breeder.id, litterId: litter.id, f: { ...f, born_on: litter.born_on }, before: litter, confirm });
  const stmts = [
    versionGuard(env, 'litter', litter.id, Number(parents.version)),
    env.DB.prepare('UPDATE litters SET mom_id = ?, dad_id = ?, updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ?')
      .bind(f.mom_id, f.dad_id, t, litter.id, breeder.id),
    auditStmt(env, ...who(breeder), 'litter.update', 'litter', litter.id, litter, { ...litterInput(litter), ...f }),
  ];
  if (await hasPublic(env, 'litter_id = ?', litter.id)) stmts.push(dirtyStmt(env));
  return stmts;
}

/**
 * The id a repeated request also lands on. The form sends one request_id for as long as it is open,
 * so a double press or a retry after a lost answer makes the same ids, and the second is recognized
 * instead of saved again. The kennel is part of it, so one kennel's key never reaches another's row.
 */
async function requestedId(breeder, kind, key) {
  if (key == null || key === '') return ulid();
  if (!/^[\w-]{16,64}$/.test(String(key))) throw bad('That request was not valid. Reload and try again.');
  const hex = await sha256hex(`${breeder.id}:${kind}:${key}`);
  let out = '';
  for (let i = 0; i < 26; i += 1) out += '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[parseInt(hex.slice(i * 2, i * 2 + 2), 16) % 32];
  return out;
}

async function hasPublic(env, whereSql, bind) {
  const r = await env.DB.prepare(`SELECT 1 AS x FROM public_puppies WHERE ${whereSql} LIMIT 1`).bind(bind).first();
  return !!r;
}

async function updateLitter(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder, operator } = await needSession(request, env);
  requireDrafting(breeder);
  const before = await owned(env, 'litter', id, breeder.id);
  const body = await readJson(request);
  const f = await checkLitterParents(env, breeder.id, litterFields(body), before);
  const live = await hasPublic(env, 'litter_id = ?', id);
  checkBirthKept(f, before, live);
  checkDates(f, before, { staff: !!operator, confirm: body.confirm });
  checkOldBirth(f, before, { confirm: body.confirm });
  checkSpelling(f, before, { confirm: body.confirm });
  await checkLitterGap(env, { breederId: breeder.id, litterId: id, f, before, confirm: body.confirm });
  const stmts = [
    env.DB.prepare(
      `UPDATE litters SET breed_id = ?, born_on = ?, ready_on = ?, mom_weight_lb = ?, dad_weight_lb = ?, description = ?, mom_id = ?, dad_id = ?,
         updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ? AND version = ?`,
    ).bind(f.breed_id, f.born_on, f.ready_on, f.mom_weight_lb, f.dad_weight_lb, f.description, f.mom_id, f.dad_id, now(), id, breeder.id, Number(body.version)),
    auditStmt(env, ...who(breeder), 'litter.update', 'litter', id, before, f),
  ];
  if (live) stmts.push(dirtyStmt(env));
  checkVersion((await env.DB.batch(stmts))[0], 'litter');
  return json({ ok: true });
}

async function archiveLitter(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  await owned(env, 'litter', id, breeder.id);
  const t = now();
  const stmts = [
    env.DB.prepare('UPDATE litters SET archived_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ?').bind(t, t, id, breeder.id),
    env.DB.prepare("UPDATE puppies SET publication_state = 'archived', updated_at = ?, version = version + 1 WHERE litter_id = ? AND breeder_id = ?").bind(t, id, breeder.id),
    auditStmt(env, ...who(breeder), 'litter.archive', 'litter', id, null, null),
  ];
  if (await hasPublic(env, 'litter_id = ?', id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

/**
 * A puppy, in a litter the kennel already has (litter_id) or with a new one (new_litter), saved in
 * one batch so a failure never leaves half of it (Alex, 2026-12-23, from Hope and Mary). With an
 * existing litter, parents may also change its mom and dad in that batch.
 */
async function createPuppy(request, env) {
  requireSameOrigin(request);
  const { breeder, operator } = await needSession(request, env);
  requireDrafting(breeder);
  const body = await readJson(request);
  const id = await requestedId(breeder, 'puppy', body.request_id);
  const saved = () => env.DB.prepare('SELECT id, litter_id FROM puppies WHERE id = ? AND breeder_id = ?').bind(id, breeder.id).first();
  const again = (r) => json({ id: r.id, litter_id: r.litter_id, repeated: true });
  if (body.request_id) { const had = await saved(); if (had) return again(had); }
  const t = now();
  const stmts = [];
  let litterId, breedId, parentIds = [], newLitter = null;
  if (body.new_litter) {
    if (typeof body.new_litter !== 'object' || body.litter_id) throw bad('Choose an existing litter or a new one.');
    const lf = await checkLitterParents(env, breeder.id, litterFields(body.new_litter));
    checkDates(lf, null, { staff: !!operator, confirm: body.confirm });
    checkOldBirth(lf, null, { confirm: body.confirm });
    checkSpelling(lf, null, { confirm: body.confirm });
    newLitter = lf;
    parentIds = [lf.mom_id, lf.dad_id];
    litterId = await requestedId(breeder, 'litter', body.request_id);
    breedId = lf.breed_id;
    stmts.push(...newLitterStmts(env, breeder, litterId, lf, t));
  } else {
    const litter = await owned(env, 'litter', String(body.litter_id || ''), breeder.id);
    if (litter.archived_at) throw bad('That litter has been removed.');
    litterId = litter.id;
    breedId = litter.breed_id;
    stmts.push(...(await litterParentStmts(env, breeder, litter, body.parents, t, body.confirm)));
  }
  const breed = await env.DB.prepare('SELECT name FROM breeds WHERE id = ?').bind(breedId).first();
  if (!breed) throw bad('Choose a breed from the list.');
  const f = puppyFields(body, (await settings(env)).registries);
  // litterId is the same on a double press, so the second one is not asked about the litter the first one made.
  if (newLitter) await checkLitterGap(env, { breederId: breeder.id, litterId, f: newLitter, confirm: body.confirm });
  await checkDescription(env, { breederId: breeder.id, litterId, parentIds, f, confirm: body.confirm });
  checkColor(f, null, { confirm: body.confirm });
  checkSpelling(f, null, { confirm: body.confirm, names: [f.name] });
  stmts.push(
    env.DB.prepare(
      `INSERT INTO puppies (id, breeder_id, litter_id, slug, ${PUPPY_EDIT_COLS.join(', ')}, created_at, updated_at)
       VALUES (?, ?, ?, ?, ${PUPPY_EDIT_COLS.map(() => '?').join(', ')}, ?, ?)`,
    ).bind(id, breeder.id, litterId, puppySlug(f.name, breed.name, id), ...puppyValues(f), t, t),
    auditStmt(env, ...who(breeder), 'puppy.create', 'puppy', id, null, f),
  );
  try { await guarded(env, stmts); } catch (e) {
    // Two of the same request at once: the first one saved it, and this batch changed nothing.
    const had = body.request_id ? await saved() : null;
    if (had) return again(had);
    throw e;
  }
  return json({ id, litter_id: litterId }, 201);
}

// Plan P2.4. Faster entry for a whole litter.
const MAX_AT_ONCE = 15;

const newPuppySlug = puppySlug;

/**
 * Add a litter's puppies in one step. The body gives how many girls, boys and puppies whose
 * sex is not set yet, and an optional shared price, deposit and color. Each puppy is named
 * "Girl 1", "Boy 1" or "Puppy 1" and so on, counting on from any already named that way, and
 * every field stays editable afterwards.
 */
async function addPuppies(request, env, ctx, litterId) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const litter = await owned(env, 'litter', litterId, breeder.id);
  if (litter.archived_at) throw bad('That litter has been removed.');
  const body = await readJson(request);
  const count = (v) => { const n = v === '' || v == null ? 0 : Number(v); if (!Number.isInteger(n) || n < 0 || n > MAX_AT_ONCE) throw bad(`Each count is a whole number up to ${MAX_AT_ONCE}.`); return n; };
  const groups = [['female', 'Girl', count(body.girls)], ['male', 'Boy', count(body.boys)], [null, 'Puppy', count(body.unknown)]];
  const total = groups.reduce((n, g) => n + g[2], 0);
  if (!total) throw bad('Say how many puppies to add.');
  if (total > MAX_AT_ONCE) throw bad(`Add up to ${MAX_AT_ONCE} puppies at a time.`);
  const shared = { price_cents: cents(body.price), deposit_cents: cents(body.deposit), color: clean(body.color, 60) };
  // Alex, 2026-11-01. Every puppy needs a price before it can be paid for, as puppyFields() asks.
  if (shared.price_cents == null) throw bad('Give a price for each puppy. You can change it puppy by puppy afterwards.');
  const breed = await env.DB.prepare('SELECT name FROM breeds WHERE id = ?').bind(litter.breed_id).first();
  const { results: names } = await env.DB.prepare("SELECT name FROM puppies WHERE litter_id = ? AND breeder_id = ? AND publication_state != 'archived'")
    .bind(litter.id, breeder.id).all();
  const t = now();
  const ids = [];
  const stmts = [];
  for (const [sex, word, n] of groups) {
    const rx = new RegExp(`^${word} (\\d+)$`);
    let next = names.reduce((m, r) => { const k = rx.exec(r.name); return k ? Math.max(m, Number(k[1])) : m; }, 0);
    for (let i = 0; i < n; i += 1) {
      next += 1;
      const id = ulid();
      const name = `${word} ${next}`;
      ids.push(id);
      stmts.push(env.DB.prepare(
        `INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, color, price_cents, deposit_cents, includes_json, availability, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'available', ?, ?)`,
      ).bind(id, breeder.id, litter.id, newPuppySlug(name, breed.name, id), name, sex, shared.color, shared.price_cents, shared.deposit_cents, t, t));
    }
  }
  stmts.push(auditStmt(env, ...who(breeder), 'puppy.create_many', 'litter', litter.id, null, { ids, ...shared }));
  await env.DB.batch(stmts);
  return json({ ids }, 201);
}

/** A copy of a puppy in the same litter, as a draft with no photos, named "<name> copy". */
async function duplicatePuppy(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const src = await owned(env, 'puppy', id, breeder.id);
  if (src.publication_state === 'archived') throw bad('That puppy has been removed.');
  const litter = await owned(env, 'litter', src.litter_id, breeder.id);
  if (litter.archived_at) throw bad('That litter has been removed.');
  const breed = await env.DB.prepare('SELECT name FROM breeds WHERE id = ?').bind(litter.breed_id).first();
  const newId = ulid();
  const name = `${src.name} copy`.slice(0, 80);
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      // Markings belong to one puppy, so they are not copied. The litter-wide details are.
      `INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, color, coat, price_cents, deposit_cents, description,
         breeder_url, includes_json, hypoallergenic, availability, registry, health_notes, vaccinations, deworming, disclosures,
         deposit_url, socialization, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(newId, breeder.id, litter.id, newPuppySlug(name, breed.name, newId), name, src.sex, src.color, src.coat, src.price_cents, src.deposit_cents,
      src.description, src.breeder_url, src.includes_json, src.hypoallergenic, src.registry, src.health_notes, src.vaccinations,
      src.deworming, src.disclosures, src.deposit_url, src.socialization, t, t),
    auditStmt(env, ...who(breeder), 'puppy.duplicate', 'puppy', newId, null, { from: src.id }),
  ]);
  return json({ id: newId }, 201);
}

/** Mark a puppy available, pending or placed straight from the list. */
async function setAvailability(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const before = await owned(env, 'puppy', id, breeder.id);
  if (before.publication_state === 'archived') throw bad('That puppy has been removed.');
  const body = await readJson(request);
  const availability = String(body.availability || '');
  if (!['available', 'pending', 'placed'].includes(availability)) throw bad('Status is available, pending or placed.');
  await checkEditorStatus(env, before, availability, body.confirm);
  // Subscription plans. A placed puppy takes no place on the plan, so making it available again needs one.
  const guard = await placeGuard(env, before, availability);
  const stmts = [
    env.DB.prepare('UPDATE puppies SET availability = ?, updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ? AND version = ?')
      .bind(availability, now(), id, breeder.id, Number(body.version)),
    auditStmt(env, ...who(breeder), 'puppy.availability', 'puppy', id, { availability: before.availability }, { availability }),
  ];
  if (await hasPublic(env, 'id = ?', id)) stmts.push(dirtyStmt(env));
  stmts.push(...guard.stmts);
  checkVersion((await env.DB.batch(stmts))[0], 'puppy');
  return json({ ok: true, message: guard.message });
}

async function updatePuppy(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const before = await owned(env, 'puppy', id, breeder.id);
  if (before.publication_state === 'archived') throw bad('That puppy has been removed.');
  const body = await readJson(request);
  // A registry since taken off the list stays valid on the puppy that already has it.
  const f = puppyFields(body, [...(await settings(env)).registries, before.registry]);
  await checkDescription(env, { breederId: breeder.id, puppyId: id, litterId: before.litter_id, f, before, confirm: body.confirm });
  checkColor(f, before, { confirm: body.confirm });
  checkSpelling(f, before, { confirm: body.confirm, names: [f.name] });
  await checkEditorStatus(env, before, f.availability, body.confirm);
  // The litter's mom and dad, when the form changed them. The puppy's own version is guarded too,
  // so a conflict on either one saves neither.
  const parents = body.parents ? await litterParentStmts(env, breeder, await owned(env, 'litter', before.litter_id, breeder.id), body.parents, now(), body.confirm) : [];
  const guard = await placeGuard(env, before, f.availability);
  const stmts = [
    env.DB.prepare(
      `UPDATE puppies SET ${puppySet()}, updated_at = ?, version = version + 1
       WHERE id = ? AND breeder_id = ? AND version = ?`,
    ).bind(...puppyValues(f), now(), id, breeder.id, Number(body.version)),
    auditStmt(env, ...who(breeder), 'puppy.update', 'puppy', id, before, f),
    ...(await puppySlugStmts(env, before, f.name)),
  ];
  if (await hasPublic(env, 'id = ?', id)) stmts.push(dirtyStmt(env));
  stmts.push(...guard.stmts);
  if (parents.length) await guarded(env, [versionGuard(env, 'puppy', id, Number(body.version)), ...parents, ...stmts]);
  else checkVersion((await env.DB.batch(stmts))[0], 'puppy');
  return json({ ok: true, message: guard.message });
}

async function archivePuppy(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  await owned(env, 'puppy', id, breeder.id);
  const wasPublic = await hasPublic(env, 'id = ?', id);
  const stmts = [
    env.DB.prepare("UPDATE puppies SET publication_state = 'archived', updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ?")
      .bind(now(), id, breeder.id),
    auditStmt(env, ...who(breeder), 'puppy.archive', 'puppy', id, null, null),
  ];
  if (wasPublic) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

/**
 * Alex, 2026-10-31. Littermates share a mom, a dad and a birth date, so a puppy that was put in the wrong litter
 * moves to another of the kennel's litters of the same breed, or to a new litter of its own with the same breed
 * and dates, where its own mom and dad can then be picked. Photos and documents stay with the puppy.
 */
async function movePuppy(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const puppy = await owned(env, 'puppy', id, breeder.id);
  const from = await owned(env, 'litter', puppy.litter_id, breeder.id);
  const body = await readJson(request);
  const t = now();
  const stmts = [];
  let to, born = true;
  if (body.new_litter) {
    to = ulid();
    stmts.push(env.DB.prepare(
      'INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(to, breeder.id, from.breed_id, from.born_on, from.ready_on, t, t));
    stmts.push(auditStmt(env, ...who(breeder), 'litter.create', 'litter', to, null, { split_from: from.id, for_puppy: id }));
  } else {
    const target = await owned(env, 'litter', body.litter_id, breeder.id);
    if (target.archived_at) throw bad('That litter has been removed.');
    if (target.breed_id !== from.breed_id) throw bad('A puppy can only move to a litter of the same breed.');
    if (target.id === from.id) return json({ ok: true, litter_id: from.id });
    to = target.id;
    // A listed puppy keeps a birth date, unless the litter it leaves had none either.
    born = !!target.born_on || !from.born_on;
  }
  const wasPublic = await hasPublic(env, 'id = ?', id);
  if (wasPublic && !born) throw bad('A puppy on the site needs a litter with a birth date.');
  stmts.push(env.DB.prepare('UPDATE puppies SET litter_id = ?, updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ?').bind(to, t, id, breeder.id));
  stmts.push(auditStmt(env, ...who(breeder), 'puppy.move_litter', 'puppy', id, { litter: from.id }, { litter: to }));
  if (wasPublic) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, litter_id: to });
}

// ------------------------------------------------------------------ photos

async function uploadPhoto(request, env, ctx, puppyId) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const puppy = await owned(env, 'puppy', puppyId, breeder.id);
  if (puppy.publication_state === 'archived') throw bad('That puppy has been removed.');
  const s = await settings(env);
  const count = (await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MIN(position), 1) - 1 AS first FROM photos WHERE puppy_id = ?').bind(puppyId).first());
  if (count.n >= s.maxPhotos) throw bad(`A puppy can have up to ${s.maxPhotos} photos.`);
  const raw = new Uint8Array(await request.arrayBuffer());
  const img = cleanImage(raw);
  const sharedWith = await checkPhotoShared(env, breeder.id, puppy, img, new URL(request.url).searchParams.get('confirm'));
  const id = ulid();
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[img.type];
  const key = `uploads/${breeder.id}/${id}.${ext}`;
  await env.FILES.put(key, img.bytes, { httpMetadata: { contentType: img.type } });
  const aspect = img.size && img.size.h ? Math.round((img.size.w / img.size.h) * 1000) / 1000 : null;
  // Workplan A9. The photo waits for the quality check (POST /api/photos/<id>/check, which the
  // portal calls once the card copy is up, or the job every 15 minutes) unless the check is off.
  const quality = photoCheckMode(env) === 'off' ? null : 'pending';
  const stmts = [
    env.DB.prepare(
      `INSERT INTO photos (id, breeder_id, puppy_id, r2_key, content_type, bytes, position, aspect, width, height, created_at, quality, shared_with)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, breeder.id, puppyId, key, img.type, img.bytes.length, count.first, aspect, img.size ? img.size.w : null, img.size ? img.size.h : null, now(), quality, sharedWith),
    auditStmt(env, ...who(breeder), 'photo.add', 'puppy', puppyId, null, { photo: id, bytes: img.bytes.length, stripped: raw.length - img.bytes.length, ...(sharedWith ? { shared_with: sharedWith } : {}) }),
  ];
  // Workplan A12. With the check off a new photo counts at once. Otherwise it counts when it passes
  // (lib/photocheck.js), so a photo that is sent back keeps nothing on the site.
  if (!quality) stmts.push(...await photoPassedStmts(env, puppyId, now(), { type: who(breeder)[0], email: who(breeder)[1] }));
  if (await hasPublic(env, 'id = ?', puppyId)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  // The WebP display and card copies, made here so the device no longer matters (lib/images.js). Awaited, so the
  // card the browser sends next finds the server's copy already in place.
  await saveWebpCopies(env, key, img.bytes, img.type);
  return json({ id, url: `/media/${id}`, stripped_bytes: raw.length - img.bytes.length }, 201);
}

async function deletePhoto(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const photo = await owned(env, 'photo', id, breeder.id);
  const stmts = [
    env.DB.prepare('DELETE FROM photos WHERE id = ? AND breeder_id = ?').bind(id, breeder.id),
    auditStmt(env, ...who(breeder), 'photo.remove', 'puppy', photo.puppy_id, { photo: id }, null),
  ];
  if (await hasPublic(env, 'id = ?', photo.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  if (photo.r2_key) await env.FILES.delete([photo.r2_key, cardKey(photo.r2_key), `${photo.r2_key}.display`, `${photo.r2_key}.thumb`]);
  return json({ ok: true });
}

/** Tap the face (Alex, 2026-11-04). The breeder sets where the cards are cut, from facepick.js. */
async function setPhotoFocus(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const photo = await owned(env, 'photo', id, breeder.id);
  const f = focusBody(await readJson(request));
  const stmts = [
    focusStmt(env, photo, f).bind(...focusBinds(photo, f), id),
    auditStmt(env, ...who(breeder), 'photo.focus', 'puppy', photo.puppy_id, { photo: id, focus_x: photo.focus_x, focus_y: photo.focus_y }, { photo: id, focus_x: f.fx, focus_y: f.fy }),
  ];
  if (await hasPublic(env, 'id = ?', photo.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, focus_x: f.fx, focus_y: f.fy });
}

// The card copy is a second, smaller file the portal makes in the browser at upload, so a
// listing card or a thumbnail never downloads the full photo. It sits beside the full copy
// in R2, and a photo without one is served at full size.
const CARD_MAX_EDGE = 1000;
function cardKey(key) { return `${key}.card`; }

async function uploadCard(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const photo = await owned(env, 'photo', id, breeder.id);
  if (!photo.r2_key) throw bad('That photo has no uploaded file.');
  const img = cleanImage(new Uint8Array(await request.arrayBuffer()));
  if (!img.size || Math.max(img.size.w, img.size.h) > CARD_MAX_EDGE) throw bad(`A card copy can be up to ${CARD_MAX_EDGE} pixels on its longest side.`);
  // Safari sends a JPEG card. The server's WebP card is the smaller file, so it stays (lib/images.js).
  if (await hasWebpCard(env, photo.r2_key, img.type)) return json({ ok: true, kept: 'server' }, 201);
  await env.FILES.put(cardKey(photo.r2_key), img.bytes, { httpMetadata: { contentType: img.type } });
  return json({ ok: true, bytes: img.bytes.length }, 201);
}

// ------------------------------------------------------------------ the photo-based schedule (workplan A12)

/**
 * The emailed Still available link of the old schedule (A2). Listings now stay up with a new photo,
 * so an old link only says so and opens the portal. It changes nothing.
 */
function stillAvailablePage() {
  return html(page('Add a new photo', `<h1>Listings now stay up with a new photo</h1>
<p>Puppy Connection keeps a listing on the site while it has a new photo at least every four weeks. Sign in to the breeder portal and add a photo to any listing that needs one.</p>
<p><a class="btn btn-primary" href="/#/litters">Breeder portal</a></p>`));
}

/** Workplan A9. Run the quality check on one of the breeder's photos and say what it found. */
async function checkMyPhoto(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  const photo = await owned(env, 'photo', id, breeder.id);
  // A test can ask the local stand-in for a verdict. Nothing else can choose one.
  const sim = isLocal(request, env) ? request.headers.get('x-sim-photo-check') : null;
  const s = await settings(env);
  const r = await checkPhoto(env, photo, s.photoCheckRoute, { sim });
  if (r.judged && r.quality !== 'pass') {
    await auditStmt(env, 'system', 'photo check', `photo.${r.quality}`, 'puppy', photo.puppy_id, null, { photo: id, reasons: r.reasons }).run();
  }
  return json({ quality: r.quality, reasons: r.reasons, messages: r.messages, route: s.photoCheckRoute });
}

/**
 * Staff acting for a breeder can put a photo the check sent back on the listing (Alex, 2026-11-27).
 * Hope works through Manage as this breeder, so the admin's Use anyway (2026-11-25) never reached
 * her. A breeder signed in as themselves cannot, and the audit row names the operator.
 */
async function useMyPhoto(request, env, ctx, id) {
  requireSameOrigin(request);
  const s = await needSession(request, env);
  if (!s.operator) throw forbidden('Only Puppy Connection can use a photo the photo check sent back.');
  requireDrafting(s.breeder);
  const ph = await env.DB.prepare("SELECT * FROM photos WHERE id = ? AND breeder_id = ? AND quality IN ('sent_back', 'review', 'pending')").bind(id, s.breeder.id).first();
  if (!ph) throw bad('That photo is already on the listing or was removed.');
  const stmts = [
    env.DB.prepare("UPDATE photos SET quality = 'pass', quality_note = ? WHERE id = ? AND quality IN ('sent_back', 'review', 'pending')").bind(`used anyway by ${s.operator.email}`, id),
    auditStmt(env, ...who(s.breeder), 'photo.override', 'puppy', ph.puppy_id, { photo: id, quality: ph.quality, reasons: ph.quality_reasons }, { photo: id, quality: 'pass' }),
    ...await photoPassedStmts(env, ph.puppy_id, ph.created_at, { type: 'operator', email: s.operator.email }),
  ];
  if (await hasPublic(env, 'id = ?', ph.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, quality: 'pass' });
}

async function orderPhotos(request, env, ctx, puppyId) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  await owned(env, 'puppy', puppyId, breeder.id);
  const { ids } = await readJson(request);
  const { results } = await env.DB.prepare('SELECT id FROM photos WHERE puppy_id = ? AND breeder_id = ?').bind(puppyId, breeder.id).all();
  const mine = new Set(results.map((r) => r.id));
  if (!Array.isArray(ids) || ids.length !== mine.size || !ids.every((x) => mine.has(x))) throw bad('That photo order does not match this puppy.');
  const stmts = ids.map((pid, i) => env.DB.prepare('UPDATE photos SET position = ? WHERE id = ? AND breeder_id = ?').bind(i, pid, breeder.id));
  if (await hasPublic(env, 'id = ?', puppyId)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

// ------------------------------------------------------------------ puppy videos (workplan A3)

const videoOrigin = (request, env) => env.PORTAL_ORIGIN || new URL(request.url).origin;

/** A one-time Stream upload address for one video. The browser sends the file there itself. */
async function startVideo(request, env, ctx, puppyId) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  if (!streamMode(env)) throw bad('Video uploads are not switched on yet.');
  const puppy = await owned(env, 'puppy', puppyId, breeder.id);
  if (puppy.publication_state === 'archived') throw bad('That puppy has been removed.');
  const s = await settings(env);
  const have = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS last FROM puppy_videos WHERE puppy_id = ? AND status != 'error'").bind(puppyId).first();
  if (have.n >= s.maxVideos) throw bad(s.maxVideos ? `A puppy can have up to ${s.maxVideos} ${s.maxVideos === 1 ? 'video' : 'videos'}.` : 'Videos are not open for listings.');
  const up = await createUpload(env, { maxSeconds: s.videoMaxSeconds, breederId: breeder.id, puppyId, portalOrigin: videoOrigin(request, env) });
  const id = ulid();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO puppy_videos (id, breeder_id, puppy_id, stream_uid, status, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, breeder.id, puppyId, up.uid, 'uploading', have.last + 1, now()),
    auditStmt(env, ...who(breeder), 'video.add', 'puppy', puppyId, null, { video: id, host: hostOf(up.uploadURL) }),
  ]);
  return json({ id, upload_url: up.uploadURL, max_bytes: MAX_UPLOAD_BYTES, max_seconds: s.videoMaxSeconds }, 201);
}

/** Called by the portal once the file is sent, and again while Stream is still working on it. */
async function checkVideo(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  const row = await owned(env, 'video', id, breeder.id);
  return json({ status: await refreshVideo(env, row) });
}

async function deleteVideo(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const row = await owned(env, 'video', id, breeder.id);
  await removeVideo(env, row.stream_uid);
  const stmts = [
    env.DB.prepare('DELETE FROM puppy_videos WHERE id = ? AND breeder_id = ?').bind(id, breeder.id),
    auditStmt(env, ...who(breeder), 'video.remove', 'puppy', row.puppy_id, { video: id }, null),
  ];
  if (row.status === 'ready' && await hasPublic(env, 'id = ?', row.puppy_id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

/** A photo is served to its owner, or to anyone once its puppy is public. */
async function media(request, env, ctx, id, card) {
  const photo = await env.DB.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first();
  if (!photo || !photo.r2_key) throw notFound();
  // A photo the quality check sent back or is holding is served only to its breeder (workplan A9).
  const pub = (!photo.quality || photo.quality === 'pass') && await env.DB.prepare('SELECT 1 AS x FROM public_puppies WHERE id = ?').bind(photo.puppy_id).first();
  if (!pub) {
    const s = await currentSession(request, env);
    if (!s || s.breeder.id !== photo.breeder_id) throw notFound();
  }
  const obj = (card && await env.FILES.get(cardKey(photo.r2_key))) || await env.FILES.get(photo.r2_key);
  if (!obj) throw notFound();
  // A photo id never changes its file, so a public one can sit in the browser for a day.
  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType || photo.content_type || 'application/octet-stream',
      'cache-control': pub ? 'public, max-age=86400' : 'private, no-store',
    },
  });
}

// ------------------------------------------------------------------ moms and dads (workplan A19)

const isPublicParent = async (env, id) => !!(await env.DB.prepare('SELECT 1 AS x FROM public_parents WHERE id = ?').bind(id).first());

/** The breeder's saved moms and dads, with the health test list for each breed. */
async function parentsScreen(request, env) {
  const { breeder } = await needSession(request, env);
  const s = await settings(env);
  const site = (await env.DB.prepare('SELECT slug, name FROM breeds').all()).results;
  return json({ parents: await parentsFor(env, breeder.id), breeds: healthCatalog(site), registries: s.registries,
    doc_kinds: DOC_KINDS, max_doc_bytes: MAX_DOC_BYTES, max_docs: MAX_DOCS });
}

async function createParent(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const f = parentFields(await readJson(request), (await settings(env)).registries);
  const id = ulid();
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO parent_dogs (id, breeder_id, ${PARENT_EDIT_COLS.join(', ')}, created_at, updated_at)
       VALUES (?, ?, ${PARENT_EDIT_COLS.map(() => '?').join(', ')}, ?, ?)`,
    ).bind(id, breeder.id, ...PARENT_EDIT_COLS.map((c) => f[c] ?? null), t, t),
    auditStmt(env, ...who(breeder), 'parent.create', 'parent', id, null, f),
  ]);
  return json({ id }, 201);
}

async function updateParent(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const before = await owned(env, 'parent', id, breeder.id);
  const body = await readJson(request);
  // A registry since taken off the list stays valid on the parent that already has it.
  const f = parentFields(body, [...(await settings(env)).registries, before.registry]);
  if (f.sex !== before.sex && await env.DB.prepare('SELECT 1 AS x FROM litters WHERE mom_id = ? OR dad_id = ? LIMIT 1').bind(id, id).first()) {
    throw bad(`${before.name} is the ${before.sex === 'female' ? 'mom' : 'dad'} of a litter, so that cannot change.`);
  }
  const stmts = [
    env.DB.prepare(
      `UPDATE parent_dogs SET ${PARENT_EDIT_COLS.map((c) => `${c} = ?`).join(', ')}, updated_at = ?, version = version + 1
       WHERE id = ? AND breeder_id = ? AND version = ?`,
    ).bind(...PARENT_EDIT_COLS.map((c) => f[c] ?? null), now(), id, breeder.id, Number(body.version)),
    auditStmt(env, ...who(breeder), 'parent.update', 'parent', id, before, f),
  ];
  if (await isPublicParent(env, id)) stmts.push(dirtyStmt(env));
  checkVersion((await env.DB.batch(stmts))[0], 'mom or dad');
  return json({ ok: true });
}

/** Take a parent out of the litter picker, or put it back. Litters that already name it keep it. */
async function archiveParent(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  await owned(env, 'parent', id, breeder.id);
  const off = (await readJson(request)).archived !== false;
  await env.DB.batch([
    env.DB.prepare('UPDATE parent_dogs SET archived_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ?').bind(off ? now() : null, now(), id, breeder.id),
    auditStmt(env, ...who(breeder), off ? 'parent.archive' : 'parent.restore', 'parent', id, null, null),
  ]);
  return json({ ok: true });
}

/**
 * The parent's photo, shrunk in the browser as puppy photos are, with its metadata stripped here.
 * It must pass the same size floor and quality check as a puppy photo before it is saved, so a
 * photo that does not pass never replaces the one families see (lib/parents.js storeParentPhoto).
 */
async function uploadParentPhoto(request, env, ctx, id) {
  requireSameOrigin(request);
  const sess = await needSession(request, env);
  const { breeder } = sess;
  requireDrafting(breeder);
  const p = await owned(env, 'parent', id, breeder.id);
  // A test can ask the local stand-in for a verdict. Nothing else can choose one.
  const sim = isLocal(request, env) ? request.headers.get('x-sim-photo-check') : null;
  // Staff acting for the breeder can keep a photo the check refused (Alex, 2026-11-27).
  const override = new URL(request.url).searchParams.get('override') === '1';
  if (override && !sess.operator) throw forbidden('Only Puppy Connection can use a photo the photo check sent back.');
  const r = await storeParentPhoto(env, p, new Uint8Array(await request.arrayBuffer()),
    (action, after) => auditStmt(env, ...who(breeder), action, 'parent', id, null, { ...after, ...(override ? { photo_check: 'overridden' } : {}) }),
    { sim, skipCheck: override });
  if (r.refused) {
    await auditStmt(env, ...who(breeder), 'parent.photo.sent_back', 'parent', id, null, { reasons: r.refused.reasons }).run();
    throw new HttpError(422, `${r.refused.messages.join(' ')} The photo was not added${sess.operator ? '' : ', so upload a clearer one'}.`,
      { photo_check: r.refused.reasons, can_override: !!sess.operator });
  }
  if (await isPublicParent(env, id)) r.stmts.push(dirtyStmt(env));
  await env.DB.batch(r.stmts);
  if (p.photo_key) await env.FILES.delete([p.photo_key, `${p.photo_key}.card`]);
  return json({ ok: true }, 201);
}

async function uploadParentCard(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const p = await owned(env, 'parent', id, breeder.id);
  await storeParentCard(env, p, new Uint8Array(await request.arrayBuffer()));
  return json({ ok: true }, 201);
}

/** Tap the face on a mom or dad photo (Alex, 2026-11-10). Only the parent's own breeder. */
async function setParentFocus(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const p = await owned(env, 'parent', id, breeder.id);
  if (!p.photo_key) throw bad('Add the photo first.');
  const f = focusBody(await readJson(request), 'dog');
  const stmts = [
    parentFocusStmt(env, p, f),
    auditStmt(env, ...who(breeder), 'parent.photo.focus', 'parent', id, { focus_x: p.focus_x, focus_y: p.focus_y }, { focus_x: f.fx, focus_y: f.fy }),
  ];
  if (await isPublicParent(env, id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ ok: true, focus_x: f.fx, focus_y: f.fy });
}

async function removeParentPhoto(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const p = await owned(env, 'parent', id, breeder.id);
  if (!p.photo_key) return json({ ok: true });
  const stmts = [
    env.DB.prepare(`UPDATE parent_dogs SET ${PARENT_PHOTO_CLEAR}, updated_at = ?, version = version + 1 WHERE id = ? AND breeder_id = ?`).bind(now(), id, breeder.id),
    auditStmt(env, ...who(breeder), 'parent.photo.remove', 'parent', id, null, null),
  ];
  if (await isPublicParent(env, id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  await env.FILES.delete([p.photo_key, `${p.photo_key}.card`]);
  return json({ ok: true });
}

/** A parent photo is served to its breeder, or to anyone once the parent is on a public litter. */
async function parentPhoto(request, env, ctx, id, card) {
  const res = await serveParentPhoto(env, id, {
    card: !!card, allowPrivate: async (row) => { const s = await currentSession(request, env); return !!s && s.breeder.id === row.breeder_id; },
  });
  if (!res) throw notFound();
  return res;
}

// ------------------------------------------------------------------ documents (workplan A20)

/** Whether a document's puppy or parent is on the site now, so a change to it needs a publish. */
async function docOnSite(env, doc) {
  return doc.puppy_id ? hasPublic(env, 'id = ?', doc.puppy_id) : isPublicParent(env, doc.parent_id);
}

async function addDocument(request, env, breeder, { puppyId = null, parentId = null }) {
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM documents WHERE ${puppyId ? 'puppy_id' : 'parent_id'} = ?`).bind(puppyId || parentId).first();
  if (n.n >= MAX_DOCS) throw bad(`Each ${puppyId ? 'puppy' : 'mom or dad'} can have up to ${MAX_DOCS} documents.`);
  if (Number(request.headers.get('content-length') || 0) > MAX_DOC_BYTES) throw bad('Documents can be up to 10 MB. A scan at a lower resolution, or one page per file, will fit.');
  const url = new URL(request.url);
  const raw = new Uint8Array(await request.arrayBuffer());
  const fileName = tidyFileName(url.searchParams.get('name'));
  // Alex, 2026-11-27. "Read it for me" reads the file for its kind and a plain name. A name the
  // breeder typed is kept, and a file that cannot be read keeps its file name as Other document.
  if (url.searchParams.get('kind') === 'auto') {
    const file = cleanDocument(raw);
    const n = await nameDocument(env, file.bytes, file.type, fileName || 'document');
    url.searchParams.set('kind', n ? n.kind : 'other');
    if (!url.searchParams.get('title') && n && n.title) url.searchParams.set('title', n.title);
  }
  const { row, stmt } = await storeDocument(env, {
    breederId: breeder.id, puppyId, parentId, raw, params: url.searchParams, fileName,
  });
  const stmts = [stmt, auditStmt(env, ...who(breeder), 'document.add', puppyId ? 'puppy' : 'parent', puppyId || parentId, null,
    { document: row.id, kind: row.kind, visibility: row.visibility, bytes: row.bytes })];
  if (row.visibility === 'public' && await docOnSite(env, row)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ id: row.id, visibility: row.visibility }, 201);
}

async function uploadPuppyDocument(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const puppy = await owned(env, 'puppy', id, breeder.id);
  if (puppy.publication_state === 'archived') throw bad('That puppy has been removed.');
  return addDocument(request, env, breeder, { puppyId: id });
}

async function uploadParentDocument(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  await owned(env, 'parent', id, breeder.id);
  return addDocument(request, env, breeder, { parentId: id });
}

/** Rename a document, change what it is, or show it to families or keep it private. */
async function updateDocument(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const doc = await owned(env, 'document', id, breeder.id);
  const body = await readJson(request);
  const kind = body.kind == null ? doc.kind : String(body.kind);
  if (!DOC_KINDS[kind]) throw bad('Choose what the document is: a health record, a pedigree or other.');
  const visibility = body.visibility == null ? doc.visibility : String(body.visibility);
  if (!['public', 'private'].includes(visibility)) throw bad('Choose whether families can see the document.');
  const title = body.title == null ? doc.title : (clean(body.title, 120) || DOC_KINDS[kind]);
  const key = await moveDocument(env, doc, visibility);
  const stmts = [
    env.DB.prepare('UPDATE documents SET kind = ?, title = ?, visibility = ?, r2_key = ?, updated_at = ? WHERE id = ? AND breeder_id = ?')
      .bind(kind, title, visibility, key, now(), id, breeder.id),
    auditStmt(env, ...who(breeder), 'document.update', doc.puppy_id ? 'puppy' : 'parent', doc.puppy_id || doc.parent_id,
      { document: id, kind: doc.kind, title: doc.title, visibility: doc.visibility }, { document: id, kind, title, visibility }),
  ];
  if ((visibility === 'public' || doc.visibility === 'public') && await docOnSite(env, doc)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  if (key !== doc.r2_key) await env.FILES.delete(doc.r2_key);
  return json({ ok: true });
}

async function deleteDocument(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const doc = await owned(env, 'document', id, breeder.id);
  const stmts = [
    env.DB.prepare('DELETE FROM documents WHERE id = ? AND breeder_id = ?').bind(id, breeder.id),
    auditStmt(env, ...who(breeder), 'document.remove', doc.puppy_id ? 'puppy' : 'parent', doc.puppy_id || doc.parent_id, { document: id, title: doc.title }, null),
  ];
  if (doc.visibility === 'public' && await docOnSite(env, doc)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  await env.FILES.delete(doc.r2_key);
  return json({ ok: true });
}

/**
 * A document's file. Families get a public one once its puppy or parent is on the site, and the
 * breeder can open their own public ones before that. A private one is never served here, only
 * to signed-in staff in the admin.
 */
async function documentFile(request, env, ctx, id) {
  const res = await serveDocument(env, id, {
    allowPrivate: async (row) => {
      if (row.visibility !== 'public') return false;
      const s = await currentSession(request, env);
      return !!s && s.breeder.id === row.breeder_id;
    },
  });
  if (!res) throw notFound();
  return res;
}

/**
 * The breeder's own copy of one of their documents, public or private, for the preview in the
 * documents section and for Rotate (Alex, 2026-11-01). Only the signed-in breeder who owns it gets
 * it, and it is never cached, so /media/doc keeps its rule that a private file is served only in
 * the admin.
 */
async function ownDocumentFile(request, env, ctx, id) {
  const { breeder } = await needSession(request, env);
  const doc = await owned(env, 'document', id, breeder.id);
  const obj = await env.FILES.get(doc.r2_key);
  if (!obj) throw notFound();
  return new Response(obj.body, {
    headers: { 'content-type': doc.content_type, 'x-content-type-options': 'nosniff', 'content-disposition': 'inline', 'cache-control': 'private, no-store' },
  });
}

/**
 * Rotate left or right (Alex, 2026-11-01). A breeder who uploaded a sideways or upside-down scan
 * turns it so families see it upright. The document keeps its id, title and visibility. A PDF is
 * turned here, page by page, with no redrawing (lib/pdfrotate.js). An image is turned in the
 * browser on a canvas, which every browser can do and a Worker cannot without an image library,
 * and the turned image comes back as the body, checked like any upload and stripped of metadata.
 * The new file goes under a new key, so its v= changes and no cache keeps the old one.
 */
async function rotateDocument(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const doc = await owned(env, 'document', id, breeder.id);
  const turn = Number(new URL(request.url).searchParams.get('turn'));
  if (![90, 180, 270].includes(turn)) throw bad('Choose Rotate left or Rotate right.');
  let bytes, type = doc.content_type;
  if (doc.content_type === 'application/pdf') {
    const obj = await env.FILES.get(doc.r2_key);
    if (!obj) throw notFound();
    try {
      bytes = await rotatePdf(new Uint8Array(await obj.arrayBuffer()), turn);
    } catch (e) {
      console.error('rotate pdf', String(e.message || e).slice(0, 120));
      throw bad('This PDF could not be turned here. Turn it in a PDF app and upload it again.');
    }
  } else {
    if (Number(request.headers.get('content-length') || 0) > MAX_DOC_BYTES) throw bad('The turned image is larger than 10 MB.');
    const file = cleanDocument(new Uint8Array(await request.arrayBuffer()));
    if (file.type === 'application/pdf') throw bad('Send the turned image.');
    // A browser that cannot write WebP sends a PNG instead, so the type may change with the turn.
    bytes = file.bytes; type = file.type;
  }
  if (bytes.length > MAX_DOC_BYTES) throw bad('The turned file would be larger than 10 MB.');
  const key = await replaceDocumentFile(env, doc, bytes, type);
  const stmts = [
    env.DB.prepare('UPDATE documents SET r2_key = ?, content_type = ?, bytes = ?, updated_at = ? WHERE id = ? AND breeder_id = ? AND r2_key = ?')
      .bind(key, type, bytes.length, now(), id, breeder.id, doc.r2_key),
    auditStmt(env, ...who(breeder), 'document.rotate', doc.puppy_id ? 'puppy' : 'parent', doc.puppy_id || doc.parent_id, null, { document: id, turn }),
  ];
  if (doc.visibility === 'public' && await docOnSite(env, doc)) stmts.push(dirtyStmt(env));
  const [up] = await env.DB.batch(stmts);
  if (!up.meta || !up.meta.changes) {
    // Another turn landed first. Keep that one and drop this file.
    await env.FILES.delete(key);
    throw new HttpError(409, 'This document changed while you were turning it. Please try again.');
  }
  await env.FILES.delete(doc.r2_key);
  return json({ ok: true, file: `/api/documents/${id}/file?v=${docVersion(key)}` });
}

/**
 * Fill a form from a document (Alex, 2026-11-01, lib/docextract.js). Reads the uploaded file with
 * Workers AI and returns the fields the form has, checked against its own lists. Nothing is saved
 * and the file is not kept here: the portal holds it and attaches it as a private document when
 * the breeder saves. No document text is logged or stored, only the form, type and size.
 */
async function extractDocument(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const url = new URL(request.url);
  const form = url.searchParams.get('form');
  if (form !== 'parent' && form !== 'puppy') throw bad('Choose a mom, dad or puppy form.');
  // Ownership first, so another breeder's litter answers 404 like every other id (access tests).
  const litterId = form === 'puppy' ? url.searchParams.get('litter') : null;
  const lit = litterId ? await owned(env, 'litter', litterId, breeder.id) : null;
  if (!env.AI) throw new HttpError(503, 'Filling from a document is not available here.');
  if (Number(request.headers.get('content-length') || 0) > MAX_DOC_BYTES) throw bad('Documents can be up to 10 MB. A scan at a lower resolution, or one page per file, will fit.');
  const refusal = await extractRefusal(env, breeder.id);
  if (refusal) throw new HttpError(429, refusal);
  const file = cleanDocument(new Uint8Array(await request.arrayBuffer()));
  const s = await settings(env);
  let ctx;
  if (form === 'parent') {
    const site = (await env.DB.prepare('SELECT slug, name FROM breeds').all()).results;
    const sex = url.searchParams.get('sex');
    ctx = { registries: s.registries, breeds: healthCatalog(site).map((b) => ({ slug: b.slug, name: b.name })), sex: sex === 'female' || sex === 'male' ? sex : null };
  } else {
    // The litter's breed gives the coat types and color suggestions the puppy form offers.
    // A puppy going into a new litter has no litter yet, so the form names the breed it picked.
    const breedId = lit ? lit.breed_id : url.searchParams.get('breed');
    const breed = breedId ? await env.DB.prepare('SELECT colors, coats FROM breeds WHERE id = ?').bind(breedId).first() : null;
    const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
    ctx = { registries: s.registries, colors: list(breed && breed.colors), coats: list(breed && breed.coats) };
  }
  // Counted before the call, so two at once cannot both slip under the limit.
  await auditStmt(env, ...who(breeder), 'document.extract', 'breeder', breeder.id, null, { form, type: file.type, bytes: file.bytes.length }).run();
  let r;
  try {
    r = await extractFromDocument(env, { bytes: file.bytes, type: file.type, name: file.type === 'application/pdf' ? 'document.pdf' : `document.${file.ext}`, form, ctx });
  } catch (e) {
    console.error('extract failed', String(e.message || e).slice(0, 160));
    throw new HttpError(502, 'The document could not be read just now. Please try again in a minute, or fill the form in by hand.');
  }
  console.log('extract', JSON.stringify({ form, type: file.type, bytes: file.bytes.length, ms: r.ms, chars: r.chars, filled: Object.keys(r.fields), tokens: r.usage && r.usage.total_tokens }));
  return json({ fields: r.fields, includes: r.includes || [], kind: r.kind, title: r.title || null, sex: r.sex || null, empty: r.empty, message: r.reason || null });
}

// ------------------------------------------------------------------ listings and payment

async function listings(request, env) {
  const { breeder } = await needSession(request, env);
  const litters = await littersWithPuppies(env, breeder.id);
  const s = await settings(env);
  const pubIds = new Set((await env.DB.prepare('SELECT id FROM public_puppies WHERE breeder_id = ?').bind(breeder.id).all()).results.map((r) => r.id));
  // Plan P2.5, this breeder's views and clicks per puppy over the last 30 days.
  const counts = Object.fromEntries((await breederStats(env, breeder.id, 30)).puppies.map((r) => [r.id, r]));
  const site = siteOrigin(env);
  const inact = await inactivitySettings(env);
  const docs = {};
  for (const d of await documentsFor(env, breeder.id)) if (d.puppy_id) (docs[d.puppy_id] ||= []).push(d);
  // migrations/0105. The signing links sent for each puppy, newest first.
  const signings = {};
  for (const r of await signingsFor(env, breeder.id)) (signings[r.puppy_id] ||= []).push(signingView(r, SIGNING_BASE));
  const guarantee = await guaranteeState(env, breeder.id);
  const parents = (await env.DB.prepare('SELECT id, name, sex, archived_at FROM parent_dogs WHERE breeder_id = ? ORDER BY name').bind(breeder.id).all()).results;
  const vids = {};
  for (const v of (await env.DB.prepare('SELECT id, puppy_id, stream_uid, status, duration_s FROM puppy_videos WHERE breeder_id = ? ORDER BY position, created_at').bind(breeder.id).all()).results) {
    (vids[v.puppy_id] ||= []).push({ id: v.id, status: v.status, duration: v.duration_s, ...(v.status === 'ready' ? videoUrls(env, v.stream_uid, videoOrigin(request, env)) : {}) });
  }
  for (const l of litters) {
    for (const p of l.puppies) {
      p.videos = vids[p.id] || [];
      p.documents = docs[p.id] || [];
      p.signings = signings[p.id] || [];
      // Workplan A12. Where the puppy is in the photo schedule and by when it needs a new photo.
      p.schedule = scheduleFor(p, breeder, inact);
      p.photos = p.photos.map((ph) => ({ id: ph.id, url: photoUrl(ph), position: ph.position, quality: ph.quality, messages: reasonText(ph.quality_reasons), focus_x: ph.focus_x, focus_y: ph.focus_y, w: ph.width, h: ph.height }));
      // Workplan A9. A photo the check sent back or is holding does not count toward the listing.
      const usable = p.photos.filter((ph) => !ph.quality || ph.quality === 'pass' || ph.quality === 'pending').length;
      p.is_public = pubIds.has(p.id);
      p.pay_block = breeder.status === 'approved' ? await payability(env, { ...p, born_on: l.born_on }, s, usable, p.held_by) : 'Account not approved.';
      // Plan P2.1. Everything a draft is missing, not only the first thing payability() names.
      p.needs = [];
      if (p.price_cents == null) p.needs.push('a price');
      if (!l.born_on) p.needs.push('a birth date on its litter');
      p.needs.push(...missingFacts(p));
      const short = s.minPhotos - usable;
      if (short > 0) p.needs.push(short === 1 ? (usable ? 'one more photo' : 'a photo') : `${short} more photos`);
      // Plan P2.2. Where buyers see this puppy, once it is live.
      p.site_url = site && p.is_public ? sitePage(env, 'puppy', p.slug, p.slug) : null;
      p.views = counts[p.id]?.views || 0;
      p.clicks = counts[p.id]?.clicks || 0;
    }
  }
  // Subscription plans. Whether this kennel can list with no checkout, and how many places are in use.
  const plan = plansOn(env) ? await canPublishWithoutCheckout(env, breeder.id) : null;
  return json({ litters, plan, list_free: await listsFree(env, breeder.id), fee_cents: s.feeCents, listing_days: s.listingDays, warn_days: s.warnDays, min_photos: s.minPhotos,
    registries: s.registries, videos: { on: !!streamMode(env), max: s.maxVideos, max_seconds: s.videoMaxSeconds, max_bytes: MAX_UPLOAD_BYTES },
    parents, doc_kinds: DOC_KINDS, max_doc_bytes: MAX_DOC_BYTES, max_docs: MAX_DOCS, guarantee, sign_days: SIGN_DAYS });
}

async function startCheckout(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireApproved(breeder);
  const body = await readJson(request);
  // A page opened before the switch went on. Nobody is charged for what is free.
  if (await listsFree(env, breeder.id)) throw new HttpError(409, 'Your listings are free. Reload this page and list them with no payment.');
  const out = await createCheckout(env, breeder, body.puppy_ids, new URL(request.url).origin);
  return json(out, 201);
}

/**
 * List without payment (Alex, 2026-11-07). Only an operator's Manage as session may, never the breeder's
 * own sign-in, and only for this kennel's puppies. The rules are lib/listing.js, shared with the admin.
 */
async function compListings(request, env) {
  requireSameOrigin(request);
  const s = await needSession(request, env);
  if (!s.operator) throw forbidden('Only Puppy Connection can list a puppy without payment.');
  const body = await readJson(request);
  const ids = body.litter_id ? await litterCompIds(env, String(body.litter_id), s.breeder.id) : body.puppy_ids;
  return json({ ok: true, ...(await listWithoutPayment(env, ids, { type: 'operator', email: s.operator.email }, body.basis, s.breeder.id)) });
}

// ------------------------------------------------------------------ subscription plans (lib/plans.js)

async function planGet(request, env) {
  const { breeder } = await needSession(request, env);
  return json(await planOverview(env, breeder));
}

/** List puppies on the kennel's plan, or free where Puppy Connection lists the kennel free, with no checkout. A litter lists its drafts and ended listings. */
async function planList(request, env) {
  requireSameOrigin(request);
  const s = await needSession(request, env);
  requireApproved(s.breeder);
  const body = await readJson(request);
  const out = await (await listsFree(env, s.breeder.id) ? publishFree : publishOnPlan)(env, s.breeder.id, body.puppy_ids, s.operator ? { type: 'operator', email: s.operator.email } : { type: 'breeder', email: s.email });
  return json({ ok: true, ...out });
}

async function planStart(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireApproved(breeder);
  const body = await readJson(request);
  return json(await startPlan(env, breeder, body.plan, new URL(request.url).origin), 201);
}

async function planChange(request, env, ctx) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireApproved(breeder);
  return json(await changePlan(env, breeder, (await readJson(request)).plan, ctx));
}

async function planStop(request, env, ctx, stop) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  return json(await setPlanStopping(env, breeder, stop, ctx));
}

async function planCard(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  return json({ url: await planCardUrl(env, breeder, new URL(request.url).origin) });
}

/** Stripe returns here after the plan is paid for. The plan is read from Stripe now, not left to the webhook. */
async function planSuccess(request, env, ctx) {
  const s = await currentSession(request, env);
  if (!s) return redirect('/');
  let ok = false;
  try { ok = /active/.test(await finishPlanCheckout(env, s.breeder, new URL(request.url).searchParams.get('session_id') || '', ctx)); } catch (e) { console.error('plan success page', e); }
  return redirect(`/#/plan?${ok ? 'started=1' : 'pending=1'}`);
}

// The practice checkout for a plan, and the events Stripe would send later. Local simulation only.
async function simPlanSession(request, env, id) {
  if (env.PAYMENTS_MODE !== 'sim' || !isLocal(request, env)) throw notFound();
  const s = await currentSession(request, env);
  const cs = await simPlans.retrieveSession(env, id);
  if (!s || !cs.client_reference_id.startsWith(`plan:${s.breeder.id}:`)) throw notFound();
  return cs;
}

async function simPlanPage(request, env, ctx, id) {
  const cs = await simPlanSession(request, env, id);
  if (cs.status !== 'open') return html(page('Checkout closed', `<h1>This checkout is ${esc(cs.status)}</h1><p><a href="/#/plan">Back to your plan</a></p>`));
  return html(page('Practice checkout', `<p class="sim-flag">Practice checkout. No card is charged.</p>
<h1>${esc(usd(cs.amount_total))} a month</h1><p class="muted">Billed to ${esc(cs.customer_email)} each month until the plan is stopped.</p>
<form method="post" action="/sim/plan/${esc(cs.id)}/pay"><button class="btn btn-gold" type="submit">Pay ${esc(usd(cs.amount_total))} and start the plan</button></form>
<p><a href="${esc(cs.cancel_url)}">Cancel and go back</a></p>`));
}

async function simPlanPay(request, env, ctx, id) {
  await simPlanSession(request, env, id);
  requireSameOrigin(request);
  const event = await simPlans.pay(env, id);
  await handleEvent(env, event, ctx);
  const row = await planRow(env, event.data.object.client_reference_id.split(':')[1]);
  await handleEvent(env, simInvoiceEvent('invoice.paid', row, event.data.object.amount_total), ctx);
  return redirect(event.data.object.success_url.replace('{CHECKOUT_SESSION_ID}', encodeURIComponent(id)));
}

function simSubOf(row, status) {
  return { id: row.stripe_subscription_id, object: 'subscription', livemode: false, status, cancel_at_period_end: !!row.cancel_at_period_end,
    metadata: { breeder_id: row.breeder_id },
    items: { data: [{ id: 'si_sim', price: { id: `price_sim_plan_${row.plan_key}` }, current_period_end: Math.floor(new Date(row.current_period_end).getTime() / 1000) }] } };
}
function simInvoiceEvent(type, row, amount, status = 'active') {
  return { id: `evt_sim_${ulid()}`, type, livemode: false, data: { object: { id: `in_sim_${ulid()}`, object: 'invoice', livemode: false,
    amount_paid: type === 'invoice.paid' ? amount : 0, status_transitions: { paid_at: Math.floor(Date.now() / 1000) },
    parent: { type: 'subscription_details', subscription_details: { subscription: row.stripe_subscription_id } }, sim_subscription: simSubOf(row, status) } } };
}

/** What Stripe would send later: the card failing, the card being paid, or the paid month ending. */
async function simPlanEvent(request, env, ctx) {
  if (env.PAYMENTS_MODE !== 'sim' || !isLocal(request, env)) throw notFound();
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  const row = await planRow(env, breeder.id);
  if (!row?.stripe_subscription_id || row.status === 'canceled') throw bad('This kennel has no plan.');
  const what = String((await readJson(request)).what || '');
  let event;
  if (what === 'fail') event = simInvoiceEvent('invoice.payment_failed', row, 0, 'past_due');
  else if (what === 'paid') event = simInvoiceEvent('invoice.paid', row, (await planOverview(env, breeder)).current.price_cents);
  else if (what === 'end') event = { id: `evt_sim_${ulid()}`, type: 'customer.subscription.deleted', livemode: false, data: { object: simSubOf(row, 'canceled') } };
  else throw bad('what is fail, paid or end.');
  return json({ ok: true, result: await handleEvent(env, event, ctx) });
}

async function myCheckouts(request, env) {
  const { breeder } = await needSession(request, env);
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.status, c.quantity, c.amount_total_cents, c.created_at, c.paid_at,
            (SELECT group_concat(p.name, ', ') FROM checkout_items i JOIN puppies p ON p.id = i.puppy_id WHERE i.checkout_id = c.id) AS puppies
       FROM checkouts c WHERE c.breeder_id = ? ORDER BY c.created_at DESC LIMIT 100`,
  ).bind(breeder.id).all();
  return json(results);
}

/** The success page runs fulfillment too, so a slow webhook never leaves a paid breeder waiting (spec 8.5). */
async function checkoutSuccess(request, env, ctx) {
  const s = await currentSession(request, env);
  if (!s) return redirect('/');
  const sessionId = new URL(request.url).searchParams.get('session_id') || '';
  const co = await env.DB.prepare('SELECT id FROM checkouts WHERE stripe_session_id = ? AND breeder_id = ?').bind(sessionId, s.breeder.id).first();
  if (!co) return redirect('/#/listings');
  const r = await fulfillCheckout(env, sessionId, 'success_page', ctx);
  return redirect(`/#/listings?paid=${encodeURIComponent(co.id)}&result=${encodeURIComponent(r.status)}`);
}

async function checkoutCancel(request, env) {
  const s = await currentSession(request, env);
  if (!s) return redirect('/');
  const id = new URL(request.url).searchParams.get('c') || '';
  const co = await env.DB.prepare('SELECT * FROM checkouts WHERE id = ? AND breeder_id = ?').bind(id, s.breeder.id).first();
  if (co && co.status === 'open' && !co.fulfilled_at) {
    await provider(env).expireSession(env, co.stripe_session_id);
    await releaseCheckout(env, co.id, 'expired');
  }
  return redirect('/#/pay?canceled=1');
}

// ------------------------------------------------------------------ simulated Stripe (local only)

async function simAllowed(request, env, sessionId) {
  if (env.PAYMENTS_MODE !== 'sim' || !isLocal(request, env)) throw notFound();
  const s = await currentSession(request, env);
  const co = await env.DB.prepare('SELECT breeder_id FROM checkouts WHERE stripe_session_id = ?').bind(sessionId).first();
  if (!s || !co || co.breeder_id !== s.breeder.id) throw notFound();
}

async function simCheckoutPage(request, env, ctx, id) {
  await simAllowed(request, env, id);
  const s = await sim.retrieveSession(env, id);
  const money = (c) => `$${(c / 100).toFixed(2)}`;
  const q = s.line_items.data[0].quantity;
  if (s.status !== 'open') {
    return html(page('Checkout closed', `<h1>This checkout is ${esc(s.status)}</h1><p><a href="/#/listings">Back to your listings</a></p>`));
  }
  // The lost-webhook button tests the success-page backstop, so it shows only where the
  // screens admit to being a test copy (not in staging, plan P7.3).
  const lostWebhook = showTestNotices(env) ? `<form method="post" action="/sim/checkout/${esc(s.id)}/pay"><input type="hidden" name="webhook" value="0">
<button class="btn" type="submit">Pay, but lose the webhook (tests the success-page backstop)</button></form>` : '';
  return html(page('Practice checkout', `<p class="sim-flag">Practice checkout. No card is charged.</p>
<h1>Pay to list</h1>
<table class="sim-table"><tr><td>Puppy listing x ${q}</td><td>${money(s.line_items.data[0].price.unit_amount)} each</td></tr>
<tr class="sim-total"><td>Total</td><td>${money(s.amount_total)}</td></tr></table>
<p class="muted">Billed to ${esc(s.customer_email)}. This practice checkout closes ${esc(new Date(s.expires_at * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Indiana/Indianapolis' }))} Indiana time.</p>
<form method="post" action="/sim/checkout/${esc(s.id)}/pay"><input type="hidden" name="webhook" value="1">
<button class="btn btn-primary" type="submit">Pay ${money(s.amount_total)} (practice card)</button></form>
${lostWebhook}<form method="post" action="/sim/checkout/${esc(s.id)}/cancel"><button class="btn btn-quiet" type="submit">Cancel and go back</button></form>`));
}

async function simPay(request, env, ctx, id) {
  await simAllowed(request, env, id);
  requireSameOrigin(request);
  const form = await request.formData();
  const event = await sim.pay(env, id);
  if (form.get('webhook') === '1') await handleEvent(env, event, ctx);
  return redirect(event.data.object.success_url.replace('{CHECKOUT_SESSION_ID}', encodeURIComponent(id)));
}

async function simCancel(request, env, ctx, id) {
  await simAllowed(request, env, id);
  requireSameOrigin(request);
  const s = await sim.retrieveSession(env, id);
  return redirect(s.cancel_url);
}

// ------------------------------------------------------------------ Stripe Connect (lib/connect.js)

// docs/stripe-connect-plan.md (Alex, 2026-11-27). The main contact links the Stripe account they
// already have or sets up a new one, and families pay a deposit straight into it.

async function connectScreen(request, env) {
  const s = await needSession(request, env);
  const out = await connectStatus(env, s.breeder);
  // An operator managing the kennel can connect it, because Amber manages some kennels' Stripe (2026-11-28).
  out.can_manage = !!s.operator || String(s.email).toLowerCase() === String(s.breeder.email).toLowerCase();
  out.payments = await kennelPayments(env, s.breeder.id);
  return json(out);
}

/** The kennel's card fee and sales tax choices for online payments. */
async function connectPaySettings(request, env) {
  requireSameOrigin(request);
  const s = await needSession(request, env);
  return json(await saveKennelPaySettings(env, s, await request.json().catch(() => ({}))));
}

/** A fresh link for the family to pay the balance after their deposit, for the breeder to send them. */
async function connectBalanceLink(request, env) {
  requireSameOrigin(request);
  const s = await needSession(request, env);
  const body = await request.json().catch(() => ({}));
  return json(await issueBalanceLink(env, s, body.id, new URL(request.url).origin));
}

async function connectLink(request, env) {
  requireSameOrigin(request);
  const s = await needSession(request, env);
  requireApproved(s.breeder);
  return json({ url: await startLink(env, s, new URL(request.url).origin) });
}

async function connectNew(request, env) {
  requireSameOrigin(request);
  const s = await needSession(request, env);
  requireApproved(s.breeder);
  return json({ url: await startNew(env, s, new URL(request.url).origin) });
}

async function connectUnlink(request, env) {
  requireSameOrigin(request);
  await unlink(env, await needSession(request, env));
  return json({ ok: true });
}

/** Stripe's OAuth page sends the breeder back here with a code, or with error=access_denied. */
async function connectOauthReturn(request, env) {
  const s = await currentSession(request, env);
  if (!s) return redirect('/');
  try {
    await finishLink(env, s, Object.fromEntries(new URL(request.url).searchParams));
    return redirect('/#/account?stripe=linked');
  } catch (e) {
    if (e instanceof HttpError) return redirect(`/#/account?stripe_error=${encodeURIComponent(e.message)}`);
    throw e;
  }
}

/** Stripe's sign-up for a new account returns here, finished or not. */
async function connectReturn(request, env) {
  const s = await currentSession(request, env);
  if (!s) return redirect('/');
  const r = await afterOnboarding(env, s.breeder.id, new URL(request.url).origin, false);
  return redirect(`/#/account?stripe=${encodeURIComponent(r.status)}`);
}

/** Stripe's sign-up link went stale, so give a fresh one. */
async function connectRefresh(request, env) {
  const s = await currentSession(request, env);
  if (!s) return redirect('/');
  const r = await afterOnboarding(env, s.breeder.id, new URL(request.url).origin, true);
  return r.url ? redirect(r.url) : redirect(`/#/account?stripe=${encodeURIComponent(r.status)}`);
}

const usd = (c) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const practiceFlag = (env) => (env.PAYMENTS_MODE === 'sim' ? '<p class="sim-flag">Practice payments. No card is charged.</p>' : '');

function puppyBack(env, x) {
  return x && x.is_public && siteOrigin(env) ? sitePage(env, 'puppy', x.slug, x.slug) : (siteOrigin(env) || '/');
}

/** The card fee and tax notice for a Reserve or balance page, naming the 3% before Stripe's page does. */
function feeNotice(x, biz, kind) {
  const parts = [];
  if (x.card_fee) parts.push(`${biz} adds a 3% fee to payments by credit card, which helps cover the cost of accepting cards. Debit and prepaid cards are not taken online.`);
  if (x.tax_bp > 0) parts.push(kind === 'balance' ? 'Sales tax is added to the balance.' : 'Sales tax is added to a payment in full, and not to a deposit.');
  return parts.length ? `<p class="small muted">${parts.join(' ')}</p>` : '';
}

/** The family's Reserve page, linked from the puppy page on the site. No amounts until Stripe's own page (Alex, 2026-11-28). */
async function reservePage(request, env, ctx, slug, message = null, status = 200) {
  const x = await reserveTarget(env, slug);
  const why = reserveProblem(env, x);
  const back = puppyBack(env, x);
  if (why) {
    return html(page('Reserve a puppy', `<h1>${x ? `${esc(x.name)} cannot be reserved here` : 'Puppy not found'}</h1><p>${esc(why)}</p>
<p><a class="btn" href="${esc(back)}">Back to Puppy Connection</a></p>`), x ? 200 : 404);
  }
  const biz = esc(x.business_name || 'the breeder');
  const c = payChoices(x);
  const lead = c.deposit && c.full
    ? `Place a deposit with ${biz} to hold ${esc(x.name)} for your family, or pay in full now.`
    : c.deposit ? `Place a deposit with ${biz} to hold ${esc(x.name)} for your family.`
      : `Pay ${biz} in full to reserve ${esc(x.name)} for your family.`;
  const buttons = (c.deposit ? '<button class="btn btn-primary" type="submit" name="kind" value="deposit">Place a deposit</button>' : '')
    + (c.full ? `<button class="btn${c.deposit ? '' : ' btn-primary'}" type="submit" name="kind" value="full">Pay in full</button>` : '');
  return html(page(`Reserve ${x.name}`, `${practiceFlag(env)}<h1>Reserve ${esc(x.name)}</h1>
${message ? `<p class="notice">${esc(message)}</p>` : ''}
<p>${lead} Stripe shows the amount before you pay.</p>
<p>Your payment goes straight to the breeder through Stripe, and Puppy Connection does not hold it. The breeder receives your name, email and phone number with the payment so they can contact you, and questions about the payment, the rest of the price or a refund go to them.${c.deposit && c.full ? ' After a deposit, the breeder can send you a link to pay the rest here too.' : ''}</p>
${feeNotice(x, biz, 'reserve')}<form method="post" action="/reserve/${esc(encodeURIComponent(x.slug))}"><div class="btn-row">${buttons}</div></form>
<p><a href="${esc(back)}">Back to ${esc(x.name)}</a></p>`), status);
}

const PAY_COOKIE = 'pc_pay';
/**
 * Send the family on to Stripe's payment page. The pages here allow a form to go only to this
 * site (form-action 'self'), and a browser applies that to a redirect answering the form too, so
 * a redirect to Stripe was dropped and the button did nothing (Alex, 2026-12-17). This page
 * answers the form itself and then moves on, with a link for a browser that does not.
 */
function toPaymentPage(url, headers = {}) {
  const doc = page('Opening the payment page', `<h1>Opening the payment page</h1><p>Stripe's secure payment page opens in a moment.</p>
<p><a class="btn btn-primary" href="${esc(url)}">Continue to payment</a></p>`).replace('</head>', `<meta http-equiv="refresh" content="0;url=${esc(url)}"></head>`);
  return html(doc, 200, { 'cache-control': 'no-store', ...headers });
}
async function reserveStart(request, env, ctx, slug) {
  requireSameOrigin(request);
  try {
    await limit(env, `reserve:${ipOf(request)}`, 'Too many tries. Please wait a minute and try again.');
    const f = await request.formData().catch(() => null);
    const origin = new URL(request.url).origin, kind = (f && f.get('kind')) || 'deposit';
    let r;
    try { r = await startPayment(env, slug, origin, kind); } catch (e) {
      // The hold may be this family's own earlier try, left with the back button (lib/connect.js, releaseOwnHold).
      if (!(e instanceof HttpError && e.status === 409) || !(await releaseOwnHold(env, slug, parseCookies(request)[PAY_COOKIE], ctx))) throw e;
      r = await startPayment(env, slug, origin, kind);
    }
    // Names the payment this browser started, for as long as its hold on the puppy can last.
    return toPaymentPage(r.url, { 'set-cookie': setCookie(request, PAY_COOKIE, r.id, 40 * 60) });
  } catch (e) {
    if (e instanceof HttpError && e.status < 500) return reservePage(request, env, ctx, slug, e.message, e.status);
    throw e;
  }
}

/** The family's balance page, from the link the breeder sent after their deposit. */
async function balancePage(request, env, ctx, token, message = null, status = 200) {
  const d = await balanceTarget(env, token);
  const why = balanceProblem(env, d);
  const x = d && { slug: d.slug, is_public: 1 };
  const back = puppyBack(env, x);
  if (why) {
    return html(page('Pay the balance', `<h1>${d ? `The balance for ${esc(d.puppy_name)} cannot be paid here` : 'Payment link not found'}</h1><p>${esc(why)}</p>
<p><a class="btn" href="${esc(back)}">Back to Puppy Connection</a></p>`), d ? 200 : 404);
  }
  const biz = esc(d.business_name || 'the breeder');
  return html(page(`Pay the balance for ${d.puppy_name}`, `${practiceFlag(env)}<h1>Pay the balance for ${esc(d.puppy_name)}</h1>
${message ? `<p class="notice">${esc(message)}</p>` : ''}
<p>${biz} has your deposit for ${esc(d.puppy_name)}. Pay the rest of the price here, and Stripe shows the amount before you pay.</p>
<p>Your payment goes straight to the breeder through Stripe, and Puppy Connection does not hold it. Questions about the payment or a refund go to the breeder.</p>
${feeNotice(d, biz, 'balance')}<form method="post" action="/reserve/balance/${esc(encodeURIComponent(token))}"><button class="btn btn-primary" type="submit">Pay the balance</button></form>`), status);
}

async function balanceStart(request, env, ctx, token) {
  requireSameOrigin(request);
  try {
    await limit(env, `reserve:${ipOf(request)}`, 'Too many tries. Please wait a minute and try again.');
    const r = await startBalance(env, token, new URL(request.url).origin);
    return toPaymentPage(r.url);
  } catch (e) {
    if (e instanceof HttpError && e.status < 500) return balancePage(request, env, ctx, token, e.message, e.status);
    throw e;
  }
}

async function reserveDone(request, env, ctx) {
  const id = new URL(request.url).searchParams.get('p') || '';
  const r = await fulfillDeposit(env, id, 'success_page', ctx);
  const fp = r.payment || await env.DB.prepare('SELECT * FROM family_payments WHERE id = ?').bind(id).first();
  if (!fp) return html(page('Payment', '<h1>We could not find that payment</h1><p>If you were charged, the breeder has your payment in their Stripe account. Contact them directly.</p>'), 404);
  const x = await env.DB.prepare('SELECT p.slug, bp.business_name, 1 AS is_public FROM puppies p LEFT JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id WHERE p.id = ?').bind(fp.puppy_id).first();
  const biz = esc((x && x.business_name) || 'The breeder');
  const back = puppyBack(env, x);
  if (r.status === 'paid') {
    const what = fp.kind === 'full' ? 'payment in full' : fp.kind === 'balance' ? 'balance' : 'deposit';
    return html(page('Payment received', `${practiceFlag(env)}<h1>Thank you</h1><p>${biz} has your ${what} for ${esc(fp.puppy_name)}, and Stripe has emailed you a receipt. ${biz} will contact you about the next steps.</p>
<p><a class="btn" href="${esc(back)}">Back to Puppy Connection</a></p>`));
  }
  return html(page('Payment', `<h1>Your payment is still being confirmed</h1><p>Stripe emails you a receipt once it goes through, and ${biz} is told at the same moment. There is no need to pay again.</p>
<p><a class="btn" href="${esc(back)}">Back to Puppy Connection</a></p>`));
}

async function reserveCanceled(request, env) {
  const fp = await cancelDeposit(env, new URL(request.url).searchParams.get('p') || '');
  const x = fp && await env.DB.prepare('SELECT slug, 1 AS is_public FROM puppies WHERE id = ?').bind(fp.puppy_id).first();
  return html(page('No payment taken', `<h1>No payment was taken</h1><p>You left the payment page, so nothing was charged${fp && fp.kind !== 'balance' ? ` and ${esc(fp.puppy_name)} is open to reserve again` : ''}.</p>
<p><a class="btn" href="${esc(puppyBack(env, x))}">Back to Puppy Connection</a></p>`));
}

async function connectWebhook(request, env, ctx) {
  if (env.PAYMENTS_MODE !== 'stripe' || !env.STRIPE_CONNECT_WEBHOOK_SECRET) throw notFound();
  let event;
  try { event = await verifyStripe(request, env.STRIPE_CONNECT_WEBHOOK_SECRET); } catch (e) {
    ctx.waitUntil(alertOnce(env, 'stripe_connect_webhook', 'A Stripe Connect webhook was refused',
      `The portal refused a call to /stripe/connect-webhook: ${e.message}\n\nOne refusal can be a stranger. Repeated refusals mean STRIPE_CONNECT_WEBHOOK_SECRET no longer matches the Connect endpoint's signing secret in Stripe, and paid deposits then mark puppies pending only through the family's thank-you page.`)
      .catch((x) => console.error('alert failed', x)));
    return json({ error: e.message }, 400);
  }
  try {
    return json({ received: true, result: await handleConnectEvent(env, event, ctx) });
  } catch (e) {
    console.error('connect webhook failed', e);
    await alertOnce(env, 'stripe_connect_webhook_failed', 'A Stripe Connect webhook failed', `Event ${event.id} (${event.type}) could not be handled: ${String(e.message || e)}\n\nStripe sends it again over the next three days.`)
      .catch((x) => console.error('alert failed', x));
    return json({ error: 'The event could not be handled.' }, 500);
  }
}

// The practice Stripe pages for Connect, local only (PAYMENTS_MODE sim).
function simConnectAllowed(request, env) {
  if (env.PAYMENTS_MODE !== 'sim' || !isLocal(request, env)) throw notFound();
}

async function simOauthPage(request, env) {
  simConnectAllowed(request, env);
  const state = new URL(request.url).searchParams.get('state') || '';
  return html(page('Practice Stripe', `<p class="sim-flag">Practice Stripe sign-in. Nothing here is real.</p><h1>Link your Stripe account</h1>
<p>On the real site this is Stripe's own page, where the breeder signs in and picks the account they already have.</p>
<form method="post" action="/sim/connect/oauth"><input type="hidden" name="state" value="${esc(state)}"><button class="btn btn-primary" name="do" value="link" type="submit">Link a practice account</button>
<button class="btn" name="do" value="deny" type="submit">Cancel</button></form>`));
}

async function simOauthPost(request, env) {
  simConnectAllowed(request, env);
  const f = await request.formData();
  const state = String(f.get('state') || '');
  if (f.get('do') !== 'link') return redirect(`/stripe/connect/oauth-return?error=access_denied&state=${encodeURIComponent(state)}`);
  const id = `acct_sim_${ulid()}`;
  await env.DB.prepare('INSERT INTO sim_connect_accounts (id, charges_enabled, payouts_enabled, details_submitted) VALUES (?, 1, 1, 1)').bind(id).run();
  return redirect(`/stripe/connect/oauth-return?code=sim_code_${id}&state=${encodeURIComponent(state)}`);
}

async function simOnboardPage(request, env, ctx, id) {
  simConnectAllowed(request, env);
  return html(page('Practice Stripe', `<p class="sim-flag">Practice Stripe sign-up. Nothing here is real.</p><h1>Set up your Stripe account</h1>
<p>On the real site this is Stripe's own sign-up, where the breeder gives their business, identity and bank details to Stripe.</p>
<form method="post" action="/sim/connect/onboard/${esc(id)}"><button class="btn btn-primary" name="do" value="finish" type="submit">Finish sign-up</button>
<button class="btn" name="do" value="later" type="submit">Leave it for later</button></form>`));
}

async function simOnboardPost(request, env, ctx, id) {
  simConnectAllowed(request, env);
  const f = await request.formData();
  if (f.get('do') === 'finish') {
    await env.DB.prepare('UPDATE sim_connect_accounts SET charges_enabled = 1, payouts_enabled = 1, details_submitted = 1 WHERE id = ?').bind(id).run();
  }
  return redirect('/stripe/connect/return');
}

async function simFamilyPage(request, env, ctx, id) {
  simConnectAllowed(request, env);
  const s = await sim.retrieveSession(env, id);
  if (s.status !== 'open') return html(page('Checkout closed', `<h1>This checkout is ${esc(s.status)}</h1>`));
  const fk = await env.DB.prepare('SELECT kind FROM family_payments WHERE stripe_session_id = ?').bind(id).first();
  const lost = showTestNotices(env) ? `<form method="post" action="/sim/family/${esc(id)}/pay"><input type="hidden" name="webhook" value="0">
<button class="btn" type="submit">Pay, but lose the webhook (tests the thank-you page backstop)</button></form>` : '';
  return html(page('Practice checkout', `<p class="sim-flag">Practice checkout. No card is charged.</p><h1>${esc(usd(s.amount_total))} ${esc(kindWord(fk && fk.kind))}</h1>
<form method="post" action="/sim/family/${esc(id)}/pay"><input type="hidden" name="webhook" value="1"><button class="btn btn-primary" type="submit">Pay ${esc(usd(s.amount_total))}</button></form>
${lost}<form method="post" action="/sim/family/${esc(id)}/cancel"><button class="btn btn-quiet" type="submit">Cancel and go back</button></form>`));
}

async function simFamilyPay(request, env, ctx, id) {
  simConnectAllowed(request, env);
  const f = await request.formData();
  const fp = await env.DB.prepare('SELECT id, account_id FROM family_payments WHERE stripe_session_id = ?').bind(id).first();
  if (!fp) throw notFound();
  const event = await sim.pay(env, id);
  event.account = fp.account_id;
  if (f.get('webhook') === '1') await handleConnectEvent(env, event, ctx);
  return redirect(`/reserve/done?p=${encodeURIComponent(fp.id)}`);
}

async function simFamilyCancel(request, env, ctx, id) {
  simConnectAllowed(request, env);
  const fp = await env.DB.prepare('SELECT id FROM family_payments WHERE stripe_session_id = ?').bind(id).first();
  if (!fp) throw notFound();
  return redirect(`/reserve/canceled?p=${encodeURIComponent(fp.id)}`);
}

// ------------------------------------------------------------------ webhook

async function stripeWebhook(request, env, ctx) {
  if (env.PAYMENTS_MODE !== 'stripe' || !env.STRIPE_WEBHOOK_SECRET) throw notFound();
  let event;
  try { event = await verifyStripe(request, env.STRIPE_WEBHOOK_SECRET); } catch (e) {
    // Launch workplan B10. A refused webhook is either a stranger or a signing secret out of step
    // with Stripe, and the second stops every listing payment, so the owners hear of it, once an hour.
    ctx.waitUntil(alertOnce(env, 'stripe_webhook', 'A Stripe webhook was refused',
      `The portal refused a call to /stripe/webhook: ${e.message}\n\nOne refusal can be a stranger. Repeated refusals mean STRIPE_WEBHOOK_SECRET no longer matches the endpoint's signing secret in Stripe, and paid listings then go live only through the success page and the checkout check job.`)
      .catch((x) => console.error('alert failed', x)));
    return json({ error: e.message }, 400);
  }
  try {
    if (failTest(env, 'stripe')) throw new Error('Forced test failure of the webhook handler (FAIL_TEST).');
    const result = await handleEvent(env, event, ctx);
    return json({ received: true, result });
  } catch (e) {
    console.error('webhook failed', e);
    // A 500 makes Stripe send the event again, with backoff, for up to three days.
    await alertOnce(env, 'stripe_webhook_failed', 'A Stripe webhook failed', `Event ${event.id} (${event.type}) could not be handled: ${String(e.message || e)}\n\nStripe sends it again over the next three days. The Payments screen shows the checkout.`)
      .catch((x) => console.error('alert failed', x));
    return json({ error: 'The event could not be handled.' }, 500);
  }
}

// ------------------------------------------------------------------ local mailbox

/** In the open test portal, only the mail for addresses this browser signed up with. */
function mailboxScope(request, env) {
  if (!isOpenHosted(env)) return { where: '', binds: [] };
  const box = parseCookies(request).pc_mailbox || '-';
  return { where: 'WHERE to_addr IN (SELECT email FROM dev_mailbox_owners WHERE token = ?)', binds: [box] };
}

async function devMail(request, env) {
  if (!isLocal(request, env) || env.EMAIL_MODE !== 'log') throw notFound();
  const scope = mailboxScope(request, env);
  const { results } = await env.DB.prepare(`SELECT * FROM dev_mailbox ${scope.where} ORDER BY id DESC LIMIT 50`).bind(...scope.binds).all();
  const rows = results.map((m) => `<article class="mail"><header><b>${esc(m.subject)}</b><span>${esc(m.to_addr)} at ${esc(m.sent_at)}</span></header>
<pre>${esc(m.body)}</pre>${m.link ? `<a class="btn btn-primary" href="${esc(m.link)}">Open the link</a>` : ''}</article>`).join('');
  return html(page('Test mailbox', `<p class="sim-flag">Test mailbox. Nothing is really emailed. This shows the mail for addresses you signed up with in this browser.</p>
<h1>Mail</h1>${rows || '<p>No mail yet. Sign up or ask for a sign-in link first, and it appears here.</p>'}<p><a href="/">Back to the portal</a></p>`));
}

async function devMailJson(request, env) {
  if (!isLocal(request, env) || env.EMAIL_MODE !== 'log') throw notFound();
  const to = new URL(request.url).searchParams.get('to');
  const scope = mailboxScope(request, env);
  const where = [scope.where.replace(/^WHERE /, ''), to ? 'to_addr = ?' : ''].filter(Boolean).join(' AND ');
  const { results } = await env.DB.prepare(`SELECT * FROM dev_mailbox ${where ? `WHERE ${where}` : ''} ORDER BY id DESC LIMIT 20`)
    .bind(...scope.binds, ...(to ? [to] : [])).all();
  return json(results);
}

// ------------------------------------------------------------------ public config for the sign-in page

function config(request, env) {
  return json({
    turnstile_site_key: env.TURNSTILE_SITE_KEY || null,
    // Workplan A11. The public site, for the Visit site link. SITE_ORIGIN in config, never in code.
    site_origin: siteOrigin(env) || null,
    // Subscription plans show once the three plan prices are set (lib/plans.js).
    plans: plansOn(env),
    // The lowest advertised plan, for the line that points a breeder with no plan at the Plan page.
    plan_from: plansOn(env) ? PLANS.filter((p) => p.public).map(({ limit, price_cents }) => ({ limit, price_cents }))[0] : null,
    google: googleEnabled(env),
    local: isLocal(request, env),
    // Plan P7.3. notices is whether to say this is a test copy. mailbox is whether the test
    // mailbox exists, which follows EMAIL_MODE alone, so staging keeps it until real email.
    notices: showTestNotices(env),
    mailbox: env.EMAIL_MODE === 'log' && isLocal(request, env),
    email_mode: env.EMAIL_MODE || 'off',
    payments_mode: env.PAYMENTS_MODE || 'off',
    // Fill a form from a document (lib/docextract.js) needs the Workers AI binding.
    prefill: !!env.AI,
  });
}

// ------------------------------------------------------------------ publish now (plan P4.4)

/**
 * True only for a request from another Worker over a service binding. The admin calls
 * https://portal.internal/internal/publish through its PORTAL binding, and that request carries
 * no cf object and no CF-Connecting-IP. Every request from the internet comes through
 * Cloudflare's edge, which always attaches both (wrangler dev attaches a stand-in cf object), so
 * a forged Host header alone does not get in. Checked locally on 2026-10-06 (dev/publish-test.mjs).
 */
function overBinding(request) {
  return new URL(request.url).hostname === 'portal.internal' && !request.cf && !request.headers.get('cf-connecting-ip');
}

/** The admin's saves ask for the same publish a portal save gets (publishSoon), over the binding. */
// The route answers 202 and the fetch handler's own publishSoon call does the rest.
async function internalPublishSoon(request) {
  if (!overBinding(request)) throw notFound();
  return json({ ok: true }, 202);
}

async function internalPublish(request, env) {
  if (!overBinding(request)) throw notFound();
  const body = await request.json().catch(() => ({}));
  const email = body && body.actor && typeof body.actor.email === 'string' ? body.actor.email.slice(0, 200) : 'admin';
  const r = await publishSite(env, { type: 'operator', email });
  return json(r, r.ok ? 200 : r.off ? 503 : 502);
}

/**
 * The public data the site build reads (hook mode, lib/publish.js). It is exactly what
 * lib/shape.js gives a publish, read from the public views and breeds only, so it holds nothing
 * the site itself does not show. The build in the site repository fetches it, writes each file
 * as data/<name>.json and builds the pages from them. Never cached, so a build always gets the
 * database as it is.
 */
/**
 * The newest generation a build was started for. The site build reads it just before it deploys
 * (build/ci-build.sh) and stops when a newer build has started since it fetched its data, so a
 * slow build never puts older listings back over a newer one (Alex, 2026-12-19). One number,
 * nothing private, never cached.
 */
async function dataPublished(request, env) {
  const s = await env.DB.prepare('SELECT published_generation FROM site_state WHERE id = 1').first();
  return json({ published_generation: s ? s.published_generation : null }, 200, { 'cache-control': 'no-store' });
}

async function dataExport(request, env) {
  const exp = await exportSite(env);
  const { form } = await alertSettings(env);
  return json({ generation: exp.generation, counts: exp.counts, files: exp.files, features: { breed_alerts: form } }, 200, { 'cache-control': 'no-store' });
}

// ------------------------------------------------------------------ the mailing list

// The sign-up box in the site footer posts here as a plain form, so it works with no script on
// the site. The page that comes back links straight back to the site. The hidden "website" field
// is a honeypot that people never see and form-filling bots fill in.
async function subscribe(request, env) {
  const origin = request.headers.get('origin');
  const site = siteOrigin(env);
  if (origin && origin !== new URL(request.url).origin && origin !== site) throw forbidden('Cross-site request refused.');
  const form = await request.formData();
  const back = site ? `${site}/` : '/';
  const done = (title, text, status = 200) => html(page(title, `<h1>${esc(title)}</h1><p>${text}</p><p><a class="btn btn-primary" href="${esc(back)}">Back to Puppy Connection</a></p>`), status);
  if (String(form.get('website') || '')) return done("You're on the list", 'Thanks for signing up.');
  if (env.AUTH_LIMITER) {
    const { success } = await env.AUTH_LIMITER.limit({ key: `sub:${request.headers.get('cf-connecting-ip') || 'local'}` });
    if (!success) return done('Please try again in a minute', 'Too many sign-ups came from here just now.', 429);
  }
  const r = await addSubscriber(env, { email: form.get('email'), name: form.get('name'), source: 'site' });
  if (!r.ok) return done('That address did not look right', 'Go back and check the email address, then try again.', 400);
  return done("You're on the list", 'Thanks for signing up. We will email you about new puppies and news from Puppy Connection, and every email has a link to unsubscribe.');
}

// ------------------------------------------------------------------ breed alerts (lib/breed-alerts.js, migrations/0131)

const TOO_MANY = `You can pick up to ${MAX_BREEDS} breeds. Go back and leave some out.`;

/** The form on the site. The answer is the same whether or not the address had alerts already, so it tells nobody who is signed up. */
async function alertSignup(request, env) {
  const origin = request.headers.get('origin');
  const site = siteOrigin(env);
  if (origin && origin !== new URL(request.url).origin && origin !== site) throw forbidden('Cross-site request refused.');
  const back = site ? `${site}/new-puppies.html` : '/';
  const done = (title, text, status = 200) => html(page(title, `<h1>${esc(title)}</h1><p>${text}</p><p><a class="btn btn-primary" href="${esc(back)}">Back to Puppy Connection</a></p>`), status);
  if (!(await alertSettings(env)).form) return done('Breed alerts are not open yet', 'Please check back soon.', 404);
  const form = await request.formData();
  if (String(form.get('website') || '')) return done('We will email you', 'Thanks for signing up.');
  if (env.AUTH_LIMITER) {
    const { success } = await env.AUTH_LIMITER.limit({ key: `sub:${request.headers.get('cf-connecting-ip') || 'local'}` });
    if (!success) return done('Please try again in a minute', 'Too many sign-ups came from here just now.', 429);
  }
  const r = await addAlerts(env, { email: form.get('email'), slugs: form.getAll('breed').map(String).filter(Boolean) });
  if (!r.ok) {
    return r.reason === 'email' ? done('That address did not look right', 'Go back and check the email address, then try again.', 400)
      : r.reason === 'many' ? done('That is a lot of breeds', TOO_MANY, 400) : done('Pick a breed first', 'Go back and pick at least one breed, then try again.', 400);
  }
  const news = String(form.get('news') || '') === '1';
  if (news) await addSubscriber(env, { email: form.get('email'), source: 'site' });
  const names = r.breeds.map(esc);
  const said = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0];
  return done('We will email you', `We will email you when a breeder lists a new ${said} puppy, once a day at most. Every email has a link to change your breeds and a link to stop.${news ? ' You are on the list for Puppy Connection news as well.' : ''}`);
}

const alertGone = () => html(page('Link not recognized', '<h1>That link no longer works</h1><p>You may have stopped these emails already. You can sign up again on our New arrivals page.</p>'), 400);

/** The change link in every alert. GET changes nothing. */
async function alertPage(request, env) {
  const p = await alertPerson(env, new URL(request.url).searchParams.get('t') || '');
  if (!p) return alertGone();
  const all = await alertBreeds(env);
  const have = all.filter((b) => p.slugs.includes(b.slug)), rest = all.filter((b) => !p.slugs.includes(b.slug));
  const options = rest.map((b) => `<option value="${esc(b.slug)}">${esc(b.name)}</option>`).join('');
  return html(page('Change your breeds', `<h1>Change your breeds</h1>
<p>We email ${esc(p.email)} when a breeder lists a new puppy of these breeds. Untick a breed to stop its emails.</p>
<form method="post" action="/alerts"><input type="hidden" name="t" value="${esc(p.token)}">
${have.map((b) => `<label class="check"><input type="checkbox" name="breed" value="${esc(b.slug)}" checked> ${esc(b.name)}</label>`).join('\n')}
${[1, 2, 3].map((n) => `<div class="field"><label for="add-${n}">${n === 1 ? 'Add a breed' : 'Add another breed'}</label><select id="add-${n}" name="breed"><option value="">Choose a breed</option>${options}</select></div>`).join('\n')}
<button class="btn btn-primary" type="submit">Save my breeds</button></form>
<form method="post" action="/unsubscribe"><input type="hidden" name="t" value="${esc(p.token)}"><input type="hidden" name="a" value="1">
<p>Or stop every email from Puppy Connection.</p><button class="btn" type="submit">Unsubscribe from everything</button></form>`));
}

async function alertSave(request, env) {
  const form = await request.formData();
  const r = await setAlerts(env, String(form.get('t') || ''), form.getAll('breed').map(String).filter(Boolean));
  if (!r.ok) return r.reason === 'many' ? html(page('That is a lot of breeds', `<h1>That is a lot of breeds</h1><p>${TOO_MANY}</p>`), 400) : alertGone();
  if (!r.breeds.length) return html(page('Breed alerts are off', `<h1>Breed alerts are off</h1><p>We will not send ${esc(r.email)} any more breed alerts. If you also get Puppy Connection news, those emails still come and each has its own link to stop.</p>`));
  return html(page('Your breeds are saved', `<h1>Your breeds are saved</h1><p>We will email ${esc(r.email)} about these breeds.</p><ul>${r.breeds.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`));
}

// ------------------------------------------------------------------ report a listing (workplan A5)

async function reportPage(request, env) {
  const q = new URL(request.url).searchParams;
  const target = await reportTarget(env, { puppy: q.get('puppy'), breeder: q.get('breeder') });
  if (!target) return html(page('Report a listing', '<h1>That listing is not on the site</h1><p>It may have been taken down already. Thank you for looking out for families.</p>'), 404);
  return html(page('Report a listing', reportForm(target, { siteKey: env.TURNSTILE_SITE_KEY })));
}

async function reportSubmit(request, env, ctx) {
  requireSameOrigin(request);
  const form = await request.formData();
  const target = await reportTarget(env, { puppy: form.get('puppy'), breeder: form.get('breeder') });
  if (!target) return html(page('Report a listing', '<h1>That listing is not on the site</h1><p>It may have been taken down already.</p>'), 404);
  const back = siteOrigin(env) ? `${siteOrigin(env)}/` : '/';
  const thanks = () => html(page('Thank you', `<h1>Thank you, your report is in</h1><p>Puppy Connection reads every report and follows up with the breeder where it is needed.</p><p><a class="btn btn-primary" href="${esc(back)}">Back to Puppy Connection</a></p>`));
  // A filled honeypot gets the same thanks and stores nothing.
  if (String(form.get('website') || '')) return thanks();
  if (env.AUTH_LIMITER) {
    const { success } = await env.AUTH_LIMITER.limit({ key: `report:${request.headers.get('cf-connecting-ip') || 'local'}` });
    if (!success) return html(page('Please try again in a minute', '<h1>Please try again in a minute</h1><p>Too many reports came from here just now.</p>'), 429);
  }
  const values = { reason: String(form.get('reason') || ''), details: String(form.get('details') || ''), email: String(form.get('email') || '') };
  try {
    await verifyTurnstile(request, env, form.get('cf-turnstile-response'), 'report');
  } catch (e) {
    return html(page('Report a listing', reportForm(target, { siteKey: env.TURNSTILE_SITE_KEY, error: e.message, values })), 400);
  }
  const r = await saveReport(env, ctx, target, form);
  if (r.error) return html(page('Report a listing', reportForm(target, { siteKey: env.TURNSTILE_SITE_KEY, error: r.error, values })), 400);
  return thanks();
}

/** GET changes nothing, because mail scanners open links first. The button posts. */
function unsubscribePage(request) {
  const q = new URL(request.url).searchParams, t = q.get('t') || '', c = q.get('c') || '', a = q.get('a') === '1' ? '1' : '';
  return html(page('Unsubscribe', `<h1>Unsubscribe from Puppy Connection emails</h1>
<p>Press the button and we will stop sending you our emails.</p>
<form method="post" action="/unsubscribe"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="c" value="${esc(c)}"><input type="hidden" name="a" value="${a}">
<button class="btn btn-primary" type="submit">Unsubscribe</button></form>`));
}

/** The button, and the one-click POST mail providers send for List-Unsubscribe-Post (RFC 8058). */
async function unsubscribe(request, env) {
  const url = new URL(request.url);
  let t = url.searchParams.get('t') || '', c = url.searchParams.get('c') || '';
  let a = url.searchParams.get('a') || '';
  if (!t) { const form = await request.formData().catch(() => null); t = String(form?.get('t') || ''); c = String(form?.get('c') || ''); a = String(form?.get('a') || ''); }
  // a=1 marks the link in a breed alert, which stops everything as a list email's link does. The family's row goes
  // with it, so the same link pressed again has nothing left to stop and says so.
  if (a === '1') {
    const gone = await unsubscribeAlertToken(env, t);
    return html(page('Unsubscribed', `<h1>You are unsubscribed</h1><p>${gone ? esc(gone.email) : 'This address'} will not get Puppy Connection emails any more, and the breeds you picked are cleared. If that was a mistake, you can sign up again on the site.</p>`));
  }
  const row = await unsubscribeToken(env, t);
  if (!row) return html(page('Link not recognized', '<h1>That link was not recognized</h1><p>If you still get our emails, reply to one and we will take you off the list.</p>'), 400);
  // The email the link came in counts the unsubscribe, once, and only if this person was still on the list.
  if (row.status !== 'unsubscribed') await recordUnsubscribe(env, c, row.id);
  return html(page('Unsubscribed', `<h1>You are unsubscribed</h1><p>${esc(row.email)} will not get Puppy Connection emails any more. If that was a mistake, you can sign up again from the bottom of any page on the site.</p>`));
}

// ------------------------------------------------------------------ breeder announcement emails (migrations/0108)
// Every email the admin sends to breeders carries a link here. It turns announcement emails off for that address,
// and only those: account, payment and listing emails never read breeder_mail_prefs. The page can turn them back on.

const BREEDER_STILL_LINE = 'Emails about your account, payments and listings still come.';

/** GET changes nothing, because mail scanners open links first. The button posts. */
async function breederStopPage(request, env) {
  const q = new URL(request.url).searchParams, t = q.get('t') || '', c = q.get('c') || '';
  const row = await env.DB.prepare('SELECT email, announcements_off_at FROM breeder_mail_prefs WHERE token = ?').bind(t).first();
  if (!row) return html(page('Link not recognized', '<h1>That link was not recognized</h1><p>If you still get our announcement emails, reply to one and we will stop them.</p>'), 400);
  if (row.announcements_off_at) return breederStopDone(row.email, t, true);
  return html(page('Stop announcement emails', `<h1>Stop announcement emails</h1>
<p>Press the button and we will stop sending announcement emails to ${esc(row.email)}. ${esc(BREEDER_STILL_LINE)}</p>
<form method="post" action="/breeder-emails/stop"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="c" value="${esc(c)}">
<button class="btn btn-primary" type="submit">Stop announcement emails</button></form>`));
}

function breederStopDone(email, t, off) {
  return html(page(off ? 'Announcement emails stopped' : 'Announcement emails back on', off
    ? `<h1>Announcement emails are off</h1><p>${esc(email)} will not get announcement emails from Puppy Connection any more. ${esc(BREEDER_STILL_LINE)}</p>
<form method="post" action="/breeder-emails/stop"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="on" value="1">
<button class="btn" type="submit">Turn them back on</button></form>`
    : `<h1>Announcement emails are on</h1><p>${esc(email)} will get announcement emails from Puppy Connection again.</p>`));
}

/** The button, the Turn them back on button, and the one-click POST mail providers send for List-Unsubscribe-Post (RFC 8058). */
async function breederStop(request, env) {
  const url = new URL(request.url);
  let t = url.searchParams.get('t') || '', c = url.searchParams.get('c') || '', on = false;
  const form = await request.formData().catch(() => null);
  if (!t) t = String(form?.get('t') || '');
  if (!c) c = String(form?.get('c') || '');
  if (form && String(form.get('on') || '') === '1') on = true;
  const row = await env.DB.prepare('SELECT email, announcements_off_at FROM breeder_mail_prefs WHERE token = ?').bind(t).first();
  if (!row) return html(page('Link not recognized', '<h1>That link was not recognized</h1><p>If you still get our announcement emails, reply to one and we will stop them.</p>'), 400);
  if (on ? row.announcements_off_at : !row.announcements_off_at) {
    await env.DB.batch([
      env.DB.prepare('UPDATE breeder_mail_prefs SET announcements_off_at = ? WHERE token = ?').bind(on ? null : now(), t),
      auditStmt(env, 'breeder', row.email, on ? 'breeder_mail.on' : 'breeder_mail.off', 'breeder_mail', row.email, null, null),
    ]);
    if (!on) await recordBreederStop(env, c, row.email);
  }
  return breederStopDone(row.email, t, !on);
}

// ------------------------------------------------------------------ draft reminders (migrations/0115)
// Every draft reminder carries the person's own link here, made from their breeder_mail_prefs token. It turns the
// draft reminders off for that address, and only those. The Account page in the portal has the same switch.

const DRAFT_STILL_LINE = 'Emails about your account, payments and live listings still come.';

/** GET changes nothing, because mail scanners open links first. The button posts. */
async function draftStopPage(request, env) {
  const t = new URL(request.url).searchParams.get('t') || '';
  const row = await env.DB.prepare('SELECT email FROM breeder_mail_prefs WHERE token = ?').bind(t).first();
  if (!row) return html(page('Link not recognized', '<h1>That link was not recognized</h1><p>If you still get draft reminders, reply to one and we will stop them.</p>'), 400);
  if (!(await draftRemindersOn(env, row.email))) return draftStopDone(row.email, t, true);
  return html(page('Stop draft reminders', `<h1>Stop draft reminders</h1>
<p>Press the button and we will stop the reminders about puppies saved as drafts to ${esc(row.email)}. ${esc(DRAFT_STILL_LINE)}</p>
<form method="post" action="/draft-reminders/stop"><input type="hidden" name="t" value="${esc(t)}">
<button class="btn btn-primary" type="submit">Stop draft reminders</button></form>`));
}

function draftStopDone(email, t, off) {
  return html(page(off ? 'Draft reminders stopped' : 'Draft reminders back on', off
    ? `<h1>Draft reminders are off</h1><p>${esc(email)} will not get reminders about puppies saved as drafts any more. ${esc(DRAFT_STILL_LINE)} You can turn them back on here or on the Account page in the breeder portal.</p>
<form method="post" action="/draft-reminders/stop"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="on" value="1">
<button class="btn" type="submit">Turn them back on</button></form>`
    : `<h1>Draft reminders are on</h1><p>${esc(email)} will get reminders about puppies saved as drafts again.</p>`));
}

/** The button, the Turn them back on button, and the one-click POST mail providers send for List-Unsubscribe-Post (RFC 8058). */
async function draftStop(request, env) {
  let t = new URL(request.url).searchParams.get('t') || '', on = false;
  const form = await request.formData().catch(() => null);
  if (!t) t = String(form?.get('t') || '');
  if (form && String(form.get('on') || '') === '1') on = true;
  const row = await env.DB.prepare('SELECT email FROM breeder_mail_prefs WHERE token = ?').bind(t).first();
  if (!row) return html(page('Link not recognized', '<h1>That link was not recognized</h1><p>If you still get draft reminders, reply to one and we will stop them.</p>'), 400);
  await setDraftReminders(env, row.email, on, { type: 'breeder', email: row.email });
  return draftStopDone(row.email, t, !on);
}

/** The switch on the Account page, for the person signed in. */
async function setDraftRemindersRoute(request, env) {
  requireSameOrigin(request);
  const s = await needOwnSession(request, env);
  const body = await readJson(request);
  if (typeof body.on !== 'boolean') throw bad('Say on or off.');
  await setDraftReminders(env, s.email, body.on, { type: 'breeder', email: s.email });
  return json({ on: await draftRemindersOn(env, s.email) });
}

// ------------------------------------------------------------------ email results (migrations/0111)
// Resend reports deliveries, bounces, spam reports, opens and clicks on list and breeder emails here
// (lib/email-results.js). RESEND_WEBHOOK_SECRET is the endpoint's signing secret from Resend's Webhooks page.

async function resendWebhook(request, env, ctx) {
  if (!env.RESEND_WEBHOOK_SECRET) return json({ error: 'Email results are not set up.' }, 503);
  const raw = await request.text();
  if (!(await verifyResendSignature(env.RESEND_WEBHOOK_SECRET, request.headers, raw))) {
    ctx.waitUntil(alertOnce(env, 'resend_webhook', 'A Resend notice was refused',
      'The portal refused a call to /resend/webhook because its signature did not check out. One refusal can be a stranger. Repeated refusals mean RESEND_WEBHOOK_SECRET no longer matches the signing secret of the webhook in Resend, and the Mailing list stops counting deliveries, bounces, opens and clicks.')
      .catch(() => {}));
    return json({ error: 'Bad signature.' }, 400);
  }
  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: 'Not JSON.' }, 400); }
  return json({ ok: true, ...(await recordResendEvent(env, event)) });
}

// ------------------------------------------------------------------ health guarantee (migrations/0105)
// Alex, 2026-11-27, approved by the client 2026-11-28. One guarantee per kennel on its profile, and a
// private signing link the breeder sends a family from the puppy they are buying (lib/guarantees.js).

const GUARANTEE_FILE = '/api/profile/guarantee/file';
const SIGNING_BASE = '/api/guarantee-signings';
const MAX_WAITING_PER_PUPPY = 10;

async function guaranteeState(env, breederId) {
  return guaranteeView(await loadGuarantee(env, breederId), GUARANTEE_FILE);
}

/** Upload or replace the kennel's guarantee. Links already sent keep the copy they were sent with. */
async function uploadGuarantee(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  if (Number(request.headers.get('content-length') || 0) > MAX_GUARANTEE_BYTES) throw bad('Your guarantee can be up to 10 MB. A scan at a lower resolution will fit.');
  const url = new URL(request.url);
  const raw = new Uint8Array(await request.arrayBuffer());
  const g = await storeGuarantee(env, breeder.id, raw, { title: url.searchParams.get('title'), visibility: url.searchParams.get('visibility') });
  const stmts = [g.stmt, auditStmt(env, ...who(breeder), g.old ? 'guarantee.replace' : 'guarantee.add', 'breeder', breeder.id, null,
    { visibility: g.row.visibility, bytes: g.row.bytes, type: g.row.content_type })];
  if ((g.row.visibility === 'public' || (g.old && g.old.visibility === 'public')) && await isPublicBreeder(env, breeder.id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  if (g.oldKey) await env.FILES.delete(g.oldKey);
  return json({ guarantee: await guaranteeState(env, breeder.id) }, 201);
}

/** Show the guarantee to families on the site or keep it private, or rename it. */
async function updateGuarantee(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const g = await loadGuarantee(env, breeder.id);
  if (!g) throw notFound();
  const body = await readJson(request);
  const visibility = visibilityOf(body.visibility, g.visibility);
  const title = body.title == null ? g.title : (clean(body.title, 120) || 'Health guarantee');
  const stmts = [
    env.DB.prepare('UPDATE breeder_guarantees SET visibility = ?, title = ?, updated_at = ? WHERE breeder_id = ?').bind(visibility, title, now(), breeder.id),
    auditStmt(env, ...who(breeder), 'guarantee.update', 'breeder', breeder.id, { visibility: g.visibility, title: g.title }, { visibility, title }),
  ];
  if ((visibility === 'public' || g.visibility === 'public') && await isPublicBreeder(env, breeder.id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  return json({ guarantee: await guaranteeState(env, breeder.id) });
}

/** Remove the guarantee from the profile. Signed guarantees and links already sent keep their copies. */
async function removeGuarantee(request, env) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const g = await loadGuarantee(env, breeder.id);
  if (!g) throw notFound();
  const stmts = [
    env.DB.prepare('DELETE FROM breeder_guarantees WHERE breeder_id = ?').bind(breeder.id),
    auditStmt(env, ...who(breeder), 'guarantee.remove', 'breeder', breeder.id, { title: g.title }, null),
  ];
  if (g.visibility === 'public' && await isPublicBreeder(env, breeder.id)) stmts.push(dirtyStmt(env));
  await env.DB.batch(stmts);
  await env.FILES.delete(g.r2_key);
  return json({ guarantee: null });
}

async function ownGuaranteeFile(request, env) {
  const { breeder } = await needSession(request, env);
  const res = await guaranteeFile(env, await loadGuarantee(env, breeder.id));
  if (!res) throw notFound();
  return res;
}

/** The guarantee families see on the site, while it is marked for them and the kennel is public. */
async function publicGuaranteeFile(request, env, ctx, breederId) {
  const res = await serveGuarantee(env, breederId);
  if (!res) throw notFound();
  return res;
}

/** Send a family the signing link for one puppy. The link is shown once and never stored. */
async function sendSigning(request, env, ctx, puppyId) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const puppy = await owned(env, 'puppy', puppyId, breeder.id);
  const guarantee = await loadGuarantee(env, breeder.id);
  if (!guarantee) throw bad('Upload your health guarantee on your profile first.');
  const body = await readJson(request);
  const family = familyFields(body);
  const waiting = await env.DB.prepare('SELECT COUNT(*) AS n FROM guarantee_signings WHERE puppy_id = ? AND signed_at IS NULL AND expires_at > ?').bind(puppy.id, now()).first();
  if (waiting.n >= MAX_WAITING_PER_PUPPY) throw bad(`${puppy.name} already has ${MAX_WAITING_PER_PUPPY} links waiting. Cancel one first.`);
  const s = await createSigning(env, { breeder, puppy, guarantee, family, sentBy: who(breeder)[1] });
  // The audit log names the signing only, never the family.
  await env.DB.batch([s.stmt, auditStmt(env, ...who(breeder), 'guarantee.send', 'puppy', puppy.id, null, { signing: s.row.id })]);
  const link = `${env.PORTAL_ORIGIN || new URL(request.url).origin}/guarantee/${s.token}`;
  let emailed = false;
  if (body.send_email !== false) {
    try {
      await sendMail(env, family.email, 'guarantee_request', { business: s.row.business_name, puppy: puppy.name, name: family.name, link, days: SIGN_DAYS });
      emailed = true;
    } catch (e) {
      console.error('guarantee_request', String(e.message || e).slice(0, 160));
    }
  }
  return json({ signing: signingView(s.row, SIGNING_BASE), link, emailed }, 201);
}

/** Cancel a link that has not been signed. It is deleted at once, with its copy. */
async function cancelSigning(request, env, ctx, id) {
  requireSameOrigin(request);
  const { breeder } = await needSession(request, env);
  requireDrafting(breeder);
  const row = await owned(env, 'signing', id, breeder.id);
  if (row.signed_at) throw bad('A signed guarantee stays on record and cannot be canceled.');
  await deleteSignings(env, 'id = ? AND signed_at IS NULL', [id]);
  await auditStmt(env, ...who(breeder), 'guarantee.cancel', 'puppy', row.puppy_id, { signing: id }, null).run();
  return json({ ok: true });
}

async function breederSignedCopy(request, env, ctx, id) {
  const { breeder } = await needSession(request, env);
  const row = await owned(env, 'signing', id, breeder.id);
  const res = await signedCopy(env, row, `${SIGNING_BASE}/${id}/file`);
  if (!res) throw notFound();
  return res;
}

async function breederSentFile(request, env, ctx, id) {
  const { breeder } = await needSession(request, env);
  const res = await sentFile(env, await owned(env, 'signing', id, breeder.id));
  if (!res) throw notFound();
  return res;
}

function signingGone() {
  return html(page('Link not available', '<h1>This signing link is not available</h1><p>It may have run out, been canceled, or been copied only in part. Ask the breeder to send you a new one.</p>'), 404);
}

/** The family's page. Opening it changes nothing, because mail scanners open links first. */
function signingPage(row, token, { error = '', name = '' } = {}) {
  const base = `/guarantee/${encodeURIComponent(token)}`;
  const pdf = row.content_type === 'application/pdf';
  const doc = pdf
    // A phone shows a framed PDF as an empty box, so there the button alone opens it.
    ? `<style>@media (max-width:760px){.sg-frame{display:none}}</style>
<p><a class="btn btn-ghost" href="${base}/document" target="_blank" rel="noopener">Open the guarantee (PDF)</a></p>
<iframe class="sg-frame" src="${base}/document" title="${esc(row.business_name)}'s health guarantee" style="width:100%;height:70vh;border:1px solid #e2ddd1;border-radius:4px;background:#fff"></iframe>`
    : `<p><a href="${base}/document" target="_blank" rel="noopener"><img src="${base}/document" alt="${esc(row.business_name)}'s health guarantee" style="display:block;max-width:100%;height:auto;border:1px solid #e2ddd1;border-radius:4px"></a></p>`;
  if (row.signed_at) {
    return page('Signed health guarantee', `<h1>Your health guarantee for ${esc(row.puppy_name)} is signed</h1>
<p>${esc(row.signed_name)} signed ${esc(row.business_name)}'s health guarantee on ${esc(longTime(row.signed_at))}.</p>
<p><a class="btn btn-primary" href="${base}/copy" target="_blank" rel="noopener">Save or print your signed copy</a></p>
<p class="hint">The guarantee is between you and ${esc(row.business_name)}, so any question about it goes to them. ${esc(NOT_THE_SELLER)}</p>`, { wide: true });
  }
  return page('Health guarantee to sign', `<h1>Health guarantee for ${esc(row.puppy_name)}, from ${esc(row.business_name)}</h1>
<p>${esc(row.business_name)} sent ${esc(row.family_name)} their health guarantee to read and sign.</p>
${doc}
<p class="hint">The guarantee is between you and ${esc(row.business_name)}. ${esc(NOT_THE_SELLER)}</p>
<form method="post" action="${base}" novalidate style="margin-top:1.2rem">
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
<div class="field"><label for="sg-name">Your full name</label><input id="sg-name" name="name" type="text" autocomplete="name" maxlength="120" required value="${esc(name)}"></div>
<label class="check" for="sg-agree"><input type="checkbox" id="sg-agree" name="agree" value="1"> I have read this health guarantee and agree to it.</label>
<div class="btn-row" style="margin-top:1rem"><button class="btn btn-primary" type="submit">Sign</button></div>
</form>
<p class="hint">The link works until ${esc(longTime(row.expires_at))}.</p>`, { wide: true });
}

async function liveSigning(env, token) {
  const row = await signingByToken(env, token);
  if (!row) return null;
  return signingStatus(row) === 'expired' ? null : row;
}

async function signingView_(request, env, ctx, token) {
  const row = await liveSigning(env, token);
  return row ? html(signingPage(row, token)) : signingGone();
}

async function signGuarantee(request, env, ctx, token) {
  requireSameOrigin(request);
  await limit(env, `guarantee:${request.headers.get('cf-connecting-ip') || 'local'}`, 'Too many tries just now. Please wait a minute and try again.');
  const row = await liveSigning(env, token);
  if (!row) return signingGone();
  if (row.signed_at) return html(signingPage(row, token));
  const form = await request.formData().catch(() => null);
  const typed = String(form?.get('name') || '');
  let name;
  try {
    name = typedName(typed);
    if (String(form?.get('agree') || '') !== '1') throw bad('Tick the box to agree to the guarantee.');
  } catch (e) {
    return html(signingPage(row, token, { error: e.message, name: typed }), 400);
  }
  const signed = await recordSignature(env, row, name);
  if (!signed) return signingGone();
  await auditStmt(env, 'system', 'signing link', 'guarantee.signed', 'puppy', row.puppy_id, null, { signing: row.id, copy: !!signed.signed_copy_key }).run();
  const link = `${env.PORTAL_ORIGIN || new URL(request.url).origin}/guarantee/${token}/copy`;
  const data = { business: row.business_name, puppy: row.puppy_name, signedName: name, signedAt: longTime(signed.signed_at), familyEmail: row.family_email, link };
  const breeder = await loadBreeder(env, row.breeder_id);
  for (const [to, template] of [[row.family_email, 'guarantee_signed_family'], [breeder && breeder.email, 'guarantee_signed_breeder']]) {
    if (!to) continue;
    try { await sendMail(env, to, template, data); } catch (e) { console.error(template, String(e.message || e).slice(0, 160)); }
  }
  return html(signingPage(signed, token));
}

async function familyDocument(request, env, ctx, token) {
  const row = await liveSigning(env, token);
  const res = row && await sentFile(env, row);
  if (!res) throw notFound();
  return res;
}

async function familyCopy(request, env, ctx, token) {
  const row = await liveSigning(env, token);
  const res = row && await signedCopy(env, row, `/guarantee/${encodeURIComponent(token)}/document`);
  if (!res) throw notFound();
  return res;
}

// ------------------------------------------------------------------ router

const ROUTES = [
  ['POST', /^\/api\/profile\/guarantee$/, uploadGuarantee],
  ['PUT', /^\/api\/profile\/guarantee$/, updateGuarantee],
  ['DELETE', /^\/api\/profile\/guarantee$/, removeGuarantee],
  ['GET', /^\/api\/profile\/guarantee\/file$/, ownGuaranteeFile],
  ['POST', /^\/api\/puppies\/([\w-]+)\/guarantee-signings$/, sendSigning],
  ['POST', /^\/api\/guarantee-signings\/([\w-]+)\/cancel$/, cancelSigning],
  ['GET', /^\/api\/guarantee-signings\/([\w-]+)\/copy$/, breederSignedCopy],
  ['GET', /^\/api\/guarantee-signings\/([\w-]+)\/file$/, breederSentFile],
  ['GET', /^\/guarantee\/([\w-]+)$/, signingView_],
  ['POST', /^\/guarantee\/([\w-]+)$/, signGuarantee],
  ['GET', /^\/guarantee\/([\w-]+)\/document$/, familyDocument],
  ['GET', /^\/guarantee\/([\w-]+)\/copy$/, familyCopy],
  ['GET', /^\/media\/guarantee\/([\w-]+)$/, publicGuaranteeFile],
  // Launch workplan A26. Emailed sign-in codes and links are off, and these answer so.
  ['POST', /^\/auth\/start$/, emailSigninGone],
  ['POST', /^\/auth\/code$/, emailSigninGone],
  ['GET', /^\/auth\/verify$/, oldLinkPage],
  ['POST', /^\/auth\/verify$/, oldLinkPage],
  ['POST', /^\/auth\/signup$/, authSignup],
  ['POST', /^\/auth\/forgot$/, authForgot],
  ['POST', /^\/auth\/password$/, authPassword],
  ['POST', /^\/auth\/totp$/, authTotp],
  ['GET', /^\/auth\/set-password$/, setPasswordPage],
  ['POST', /^\/auth\/set-password$/, setPassword],
  ['GET', /^\/auth\/handoff$/, authHandoff],
  ['POST', /^\/auth\/signout$/, signOut],
  ['POST', /^\/auth\/signout-all$/, signOutAll],
  ['GET', /^\/choose$/, choosePage],
  ['POST', /^\/choose$/, chooseKennel],
  ['POST', /^\/api\/kennels$/, addKennel],
  ['GET', /^\/auth\/google$/, googleStart],
  ['GET', /^\/auth\/google\/callback$/, googleCallback],
  ['GET', /^\/auth\/google\/nonce$/, oneTapNonce],
  ['POST', /^\/auth\/google\/onetap$/, oneTapSignIn],
  ['GET', /^\/api\/config$/, config],
  ['POST', /^\/subscribe$/, subscribe],
  ['POST', /^\/alerts\/signup$/, alertSignup],
  ['GET', /^\/alerts$/, alertPage],
  ['POST', /^\/alerts$/, alertSave],
  ['GET', /^\/report$/, reportPage],
  ['POST', /^\/report$/, reportSubmit],
  ['GET', /^\/unsubscribe$/, (r) => unsubscribePage(r)],
  ['POST', /^\/unsubscribe$/, unsubscribe],
  ['GET', /^\/breeder-emails\/stop$/, (r, e) => breederStopPage(r, e)],
  ['POST', /^\/breeder-emails\/stop$/, breederStop],
  ['GET', /^\/draft-reminders\/stop$/, (r, e) => draftStopPage(r, e)],
  ['POST', /^\/draft-reminders\/stop$/, draftStop],
  ['POST', /^\/resend\/webhook$/, resendWebhook],
  ['GET', /^\/privacy$/, (r, e) => html(page('Privacy policy', privacyPage(e), { wide: true }))],
  ['GET', /^\/terms$/, async (r, e) => html(page('Listing terms', termsPage(await currentTerms(e)), { wide: true }))],
  ['POST', /^\/api\/terms\/accept$/, acceptTerms],
  ['GET', /^\/api\/me$/, me],
  ['PUT', /^\/api\/profile$/, saveProfile],
  ['POST', /^\/api\/profile\/submit$/, submitProfile],
  ['POST', /^\/api\/profile\/reference$/, saveReference],
  ['PUT', /^\/api\/profile\/extras$/, saveExtras],
  ['POST', /^\/api\/profile\/(logo|kennel)$/, uploadBrand],
  ['POST', /^\/api\/profile\/(logo|kennel)\/card$/, uploadBrandCard],
  ['DELETE', /^\/api\/profile\/(logo|kennel)$/, removeBrand],
  ['GET', /^\/brand\/([\w-]+)\/logo$/, brandLogo],
  ['GET', /^\/brand\/([\w-]+)\/kennel$/, brandKennel],
  ['GET', /^\/api\/account$/, account],
  ['POST', /^\/api\/account\/close$/, askToClose],
  ['POST', /^\/api\/account\/members$/, addMember],
  ['DELETE', /^\/api\/account\/members\/([\w-]+)$/, removeMember],
  ['POST', /^\/api\/account\/close\/withdraw$/, withdrawClose],
  ['POST', /^\/api\/account\/members\/([\w-]+)\/main$/, makeMain],
  ['PUT', /^\/api\/account\/access$/, setAccess],
  ['PUT', /^\/api\/account\/draft-reminders$/, setDraftRemindersRoute],
  ['PUT', /^\/api\/account\/password$/, changePassword],
  ['POST', /^\/api\/account\/authenticator$/, authenticatorStart],
  ['POST', /^\/api\/account\/authenticator\/confirm$/, authenticatorConfirm],
  ['POST', /^\/api\/account\/authenticator\/off$/, authenticatorOff],
  ['POST', /^\/api\/account\/authenticator\/dismiss$/, authenticatorDismiss],
  ['POST', /^\/api\/walkthrough\/seen$/, walkthroughSeen],
  ['GET', /^\/api\/stats$/, myStats],
  ['GET', /^\/api\/breeds$/, (r, e) => listBreeds(e)],
  ['GET', /^\/api\/listings$/, listings],
  ['GET', /^\/api\/parents$/, parentsScreen],
  ['POST', /^\/api\/parents$/, createParent],
  ['PUT', /^\/api\/parents\/([\w-]+)$/, updateParent],
  ['POST', /^\/api\/parents\/([\w-]+)\/archive$/, archiveParent],
  ['POST', /^\/api\/parents\/([\w-]+)\/photo$/, uploadParentPhoto],
  ['POST', /^\/api\/parents\/([\w-]+)\/photo\/card$/, uploadParentCard],
  ['DELETE', /^\/api\/parents\/([\w-]+)\/photo$/, removeParentPhoto],
  ['PUT', /^\/api\/parents\/([\w-]+)\/photo\/focus$/, setParentFocus],
  ['POST', /^\/api\/parents\/([\w-]+)\/documents$/, uploadParentDocument],
  ['POST', /^\/api\/puppies\/([\w-]+)\/documents$/, uploadPuppyDocument],
  ['PUT', /^\/api\/documents\/([\w-]+)$/, updateDocument],
  ['DELETE', /^\/api\/documents\/([\w-]+)$/, deleteDocument],
  ['GET', /^\/api\/documents\/([\w-]+)\/file$/, ownDocumentFile],
  ['POST', /^\/api\/documents\/([\w-]+)\/rotate$/, rotateDocument],
  ['POST', /^\/api\/extract$/, extractDocument],
  ['GET', /^\/media\/parent\/([\w-]+)$/, parentPhoto],
  ['GET', /^\/media\/parent\/([\w-]+)\/card$/, (r, e, c, id) => parentPhoto(r, e, c, id, true)],
  ['GET', /^\/media\/doc\/([\w-]+)$/, documentFile],
  ['POST', /^\/api\/litters$/, createLitter],
  ['PUT', /^\/api\/litters\/([\w-]+)$/, updateLitter],
  ['POST', /^\/api\/litters\/([\w-]+)\/archive$/, archiveLitter],
  ['POST', /^\/api\/litters\/([\w-]+)\/puppies$/, addPuppies],
  ['POST', /^\/api\/puppies$/, createPuppy],
  ['POST', /^\/api\/puppies\/([\w-]+)\/duplicate$/, duplicatePuppy],
  ['PUT', /^\/api\/puppies\/([\w-]+)\/availability$/, setAvailability],
  ['PUT', /^\/api\/puppies\/([\w-]+)$/, updatePuppy],
  ['POST', /^\/api\/puppies\/([\w-]+)\/archive$/, archivePuppy],
  ['POST', /^\/api\/puppies\/([\w-]+)\/move$/, movePuppy],
  ['POST', /^\/api\/puppies\/([\w-]+)\/photos$/, uploadPhoto],
  ['PUT', /^\/api\/puppies\/([\w-]+)\/photo-order$/, orderPhotos],
  ['DELETE', /^\/api\/photos\/([\w-]+)$/, deletePhoto],
  ['POST', /^\/api\/puppies\/([\w-]+)\/videos$/, startVideo],
  ['POST', /^\/api\/videos\/([\w-]+)\/check$/, checkVideo],
  ['DELETE', /^\/api\/videos\/([\w-]+)$/, deleteVideo],
  ['POST', /^\/dev\/stream\/upload\/(\w+)$/, (r, e, c, uid) => simUpload(r, e, uid)],
  // A page on another address, such as the admin, checks first because it reports upload progress, as Stream answers too.
  ['OPTIONS', /^\/dev\/stream\/upload\/(\w+)$/, (r, e) => (streamMode(e) === 'sim' ? new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'Content-Type' } }) : new Response(null, { status: 404 }))],
  ['GET', /^\/dev\/stream\/(\w+)\/(iframe|video)$/, (r, e, c, uid, what) => simServe(e, uid, what)],
  ['POST', /^\/api\/photos\/([\w-]+)\/card$/, uploadCard],
  ['PUT', /^\/api\/photos\/([\w-]+)\/focus$/, setPhotoFocus],
  ['POST', /^\/api\/photos\/([\w-]+)\/check$/, checkMyPhoto],
  ['POST', /^\/api\/photos\/([\w-]+)\/use$/, useMyPhoto],
  ['GET', /^\/still-available$/, () => stillAvailablePage()],
  ['GET', /^\/media\/([\w-]+)$/, media],
  // A picture in a list email, at the full address mail clients load (lib/campaigns.js).
  ['GET', /^\/email-image\/([0-9A-Za-z]+)$/, async (r, e, c, id) => (await serveEmailPicture(e, id)) || new Response('Not found', { status: 404 })],
  ['GET', /^\/media\/([\w-]+)\/card$/, (r, e, c, id) => media(r, e, c, id, true)],
  // Automated listing (lib/autolist.js, migrations/0130). A kennel's owner editor calls these with the kennel's
  // key and no session, so none of them asks for the same origin. A local test may choose the photo verdict.
  ['GET', /^\/api\/auto\/listings$/, autoListings],
  ['PUT', /^\/api\/auto\/puppies\/([\w-]+)$/, autoPuppy],
  ['POST', /^\/api\/auto\/puppies\/([\w-]+)\/publish$/, autoPublish],
  ['POST', /^\/api\/auto\/puppies\/([\w-]+)\/unlist$/, autoUnlist],
  ['POST', /^\/api\/auto\/puppies\/([\w-]+)\/order$/, autoOrder],
  ['POST', /^\/api\/auto\/checkout$/, autoCheckout],
  ['POST', /^\/api\/auto\/puppies\/([\w-]+)\/photos$/, (r, e, c, id) => autoPhoto(r, e, c, id, { sim: isLocal(r, e) ? r.headers.get('x-sim-photo-check') : null })],
  ['POST', /^\/api\/auto\/parents\/([\w-]+)\/photo$/, (r, e, c, id) => autoParentPhoto(r, e, c, id, { sim: isLocal(r, e) ? r.headers.get('x-sim-photo-check') : null })],
  ['POST', /^\/api\/auto\/parents\/([\w-]+)\/documents$/, autoParentDocument],
  ['POST', /^\/api\/checkouts$/, startCheckout],
  ['POST', /^\/api\/listings\/comp$/, compListings],
  ['GET', /^\/api\/plan$/, planGet],
  ['POST', /^\/api\/listings\/plan$/, planList],
  ['POST', /^\/api\/plan\/checkout$/, planStart],
  ['POST', /^\/api\/plan\/change$/, planChange],
  ['POST', /^\/api\/plan\/stop$/, (r, e, c) => planStop(r, e, c, true)],
  ['POST', /^\/api\/plan\/keep$/, (r, e, c) => planStop(r, e, c, false)],
  ['POST', /^\/api\/plan\/card$/, planCard],
  ['GET', /^\/plan\/success$/, planSuccess],
  ['GET', /^\/sim\/plan\/([\w-]+)$/, simPlanPage],
  ['POST', /^\/sim\/plan\/([\w-]+)\/pay$/, simPlanPay],
  ['POST', /^\/sim\/plan-event$/, simPlanEvent],
  ['GET', /^\/api\/checkouts$/, myCheckouts],
  ['GET', /^\/checkout\/success$/, checkoutSuccess],
  ['GET', /^\/checkout\/cancel$/, checkoutCancel],
  ['GET', /^\/sim\/checkout\/([\w-]+)$/, simCheckoutPage],
  ['POST', /^\/sim\/checkout\/([\w-]+)\/pay$/, simPay],
  ['POST', /^\/sim\/checkout\/([\w-]+)\/cancel$/, simCancel],
  ['POST', /^\/stripe\/webhook$/, stripeWebhook],
  ['GET', /^\/api\/stripe-connect$/, connectScreen],
  ['POST', /^\/api\/stripe-connect\/link$/, connectLink],
  ['POST', /^\/api\/stripe-connect\/new$/, connectNew],
  ['POST', /^\/api\/stripe-connect\/unlink$/, connectUnlink],
  ['POST', /^\/api\/stripe-connect\/balance-link$/, connectBalanceLink],
  ['POST', /^\/api\/stripe-connect\/settings$/, connectPaySettings],
  ['GET', /^\/stripe\/connect\/oauth-return$/, connectOauthReturn],
  ['GET', /^\/stripe\/connect\/return$/, connectReturn],
  ['GET', /^\/stripe\/connect\/refresh$/, connectRefresh],
  ['POST', /^\/stripe\/connect-webhook$/, connectWebhook],
  ['GET', /^\/reserve\/done$/, reserveDone],
  ['GET', /^\/reserve\/canceled$/, reserveCanceled],
  ['GET', /^\/reserve\/balance\/([\w-]+)$/, (r, e, c, token) => balancePage(r, e, c, token)],
  ['POST', /^\/reserve\/balance\/([\w-]+)$/, balanceStart],
  ['GET', /^\/reserve\/([\w-]+)$/, (r, e, c, slug) => reservePage(r, e, c, slug)],
  ['POST', /^\/reserve\/([\w-]+)$/, reserveStart],
  ['GET', /^\/sim\/connect\/oauth$/, simOauthPage],
  ['POST', /^\/sim\/connect\/oauth$/, simOauthPost],
  ['GET', /^\/sim\/connect\/onboard\/([\w-]+)$/, simOnboardPage],
  ['POST', /^\/sim\/connect\/onboard\/([\w-]+)$/, simOnboardPost],
  ['GET', /^\/sim\/family\/([\w-]+)$/, simFamilyPage],
  ['POST', /^\/sim\/family\/([\w-]+)\/pay$/, simFamilyPay],
  ['POST', /^\/sim\/family\/([\w-]+)\/cancel$/, simFamilyCancel],
  ['GET', /^\/dev\/mail$/, devMail],
  ['GET', /^\/dev\/mail\.json$/, devMailJson],
  ['POST', /^\/internal\/publish$/, internalPublish],
  ['POST', /^\/internal\/publish-soon$/, internalPublishSoon],
  ['GET', /^\/data\/export\.json$/, dataExport],
  ['GET', /^\/data\/published\.json$/, dataPublished],
];

// Plan P2.2. A generated site (PUBLISH_MODE hook or commit) names pages puppy-<slug>.html and
// breeder-<profile slug>.html, as build/generate.mjs writes them. The live-data site Worker used
// before that reads breeder.html?slug=<website slug> instead.
function sitePage(env, kind, slug, liveSlug) {
  if (env.PUBLISH_MODE === 'hook' || env.PUBLISH_MODE === 'commit') return `${siteOrigin(env)}/${kind}-${encodeURIComponent(slug)}.html`;
  return `${siteOrigin(env)}/${kind}.html?slug=${encodeURIComponent(liveSlug)}`;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const locked = gate(request, env);
    if (locked) return locked;
    PAGE_SITE = siteOrigin(env);
    try {
      for (const [method, rx, fn] of ROUTES) {
        const m = url.pathname.match(rx);
        if (!m) continue;
        if (request.method !== method) continue;
        // Every handler takes (request, env, ctx, id), with id from the route when it has one.
        const res = withHeaders(await fn(request, env, ctx, m[1], m[2]), SECURITY_HEADERS);
        // A save that changed the site publishes about 15 seconds later (lib/publish.js, publishSoon).
        if (request.method !== 'GET' && request.method !== 'HEAD' && res.status < 400) publishSoon(env, ctx);
        // A renewed session refreshes its cookie (plan P6.3), unless the handler set or
        // cleared the session cookie itself, or the response may be cached publicly.
        const renewed = RENEWED.get(request);
        if (renewed && !(res.headers.get('set-cookie') || '').includes(`${sessionCookieName(request)}=`)
          && !/public/.test(res.headers.get('cache-control') || '')) res.headers.append('set-cookie', renewed);
        return res;
      }
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) throw notFound();
      const asset = await env.ASSETS.fetch(new Request(new URL(url.pathname === '/' ? '/index.html' : url.pathname, url), request));
      const out = withHeaders(asset, SECURITY_HEADERS);
      // Alex, 2026-11-27. A browser that opens the portal belongs to a breeder or to staff, so the
      // public site leaves its visits out of the view and click counts, as the admin does for
      // operators (admin/worker.js). The cookie keeps the name the site already reads.
      if (url.hostname.endsWith('puppy-connection.com') && (url.pathname === '/' || url.pathname.endsWith('.html'))) {
        out.headers.append('set-cookie', 'pc_staff=1; Domain=puppy-connection.com; Path=/; Max-Age=34560000; Secure; SameSite=Lax');
      }
      return out;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.extra || {}) }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
  },
  // The two cron triggers in wrangler.jsonc (lib/jobs.js says which job runs when).
  async scheduled(event, env, ctx) {
    // Each job alerts on its own failure (lib/jobs.js). This catches a run that fails outside them.
    ctx.waitUntil(runScheduled(event, env).then((r) => console.log('jobs', JSON.stringify(r)))
      .catch((e) => alertOnce(env, 'cron', `The scheduled run ${event.cron} failed`, String(e.stack || e)).catch((x) => console.error('alert failed', x))));
  },
};
