// Outgoing email (spec section 11).
//
// EMAIL_MODE=log   the local simulation. Nothing leaves the machine. The message is written
//                  to dev_mailbox so /dev/mail can show it, and printed to the console.
// EMAIL_MODE=resend  real delivery through Resend's API, bolted in later. It needs the
//                  RESEND_API_KEY secret and a verified sending domain, and on staging it
//                  sends only to addresses listed in EMAIL_ALLOWLIST. EMAIL_REPLY_TO, when set,
//                  is where replies go (info@puppy-connection.com, Alex 2026-10-24).
// Anything else refuses to send, so a misconfigured Worker cannot mail anyone by accident.
//
// Every email goes out with two parts, the plain text below as `text` and the branded HTML from
// lib/email-html.js as `html` (Alex 2026-10-25). The local mailbox keeps the text only, because
// dev_mailbox has no column for HTML. dev/email-samples/ holds rendered copies to open.

import { now } from './util.js';
import { templateHtml } from './email-html.js';

const SITE = 'Puppy Connection';

// 2026-11-16 as November 16, 2026.
function longDay(d) {
  const t = new Date(`${String(d).slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(t.getTime()) ? String(d) : t.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function signOff() {
  return `\n\n${SITE}\nThis is an automatic message from the breeder portal.`;
}

// Alex, 2026-10-31: the one-password note for someone invited to more than one kennel. Since the same day a person
// with no password yet is never held back on a kennel, so the one password they choose here opens every kennel named.
// Alex, 2026-11-01: more than two go one per line, because the network's address is main contact of 15 kennels.
const oneAccount = (business, others) => (others && others.length
  ? (others.length > 2
    ? `\n\nThis address is also set up to manage these ${others.length} kennels.\n\n${others.map((k) => `  ${k}`).join('\n')}\n\n`
    : `\n\nThis address is also set up to manage ${others.join(' and ')}. `) +
    'It is one account with one password for all of your kennels, so once you choose your password, every kennel sits under the one sign-in and any other invitation can be ignored.\n\n'
  : '');

// Alex, 2026-10-31: one email for several kennels given in one step. The subject counts them and the body lists them.
const several = (kennels) => kennels && kennels.length > 1;
const whatKennels = (business, kennels) => (several(kennels) ? `${kennels.length} kennels` : business);
const kennelLines = (kennels) => (several(kennels) ? `\n\n${kennels.map((k) => `  ${k}`).join('\n')}` : '');

export const TEMPLATES = {
  // Launch workplan A26. Email carries only invitations and password resets. Sign-in is a
  // password (with an authenticator app if the person set one up) or Google, never an emailed code.
  // A new breeder proves the address first, and the link opens the page that sets the password.
  signup_verify: ({ link }) => ({
    subject: 'Confirm your email to finish creating your Puppy Connection account',
    text: 'Thanks for signing up to list with Puppy Connection.\n\nOpen this link to confirm this is your email address and choose your password.\n\n' +
      `${link}\n\nThe link works once and stops working after 24 hours. If you did not sign up, you can ignore this email and nothing will change.` + signOff(),
    link,
  }),
  password_reset: ({ link }) => ({
    subject: 'Set your Puppy Connection password',
    text: 'Here is the link to set a new password for the breeder portal. If you have never had a password, this sets your first one.\n\n' +
      `${link}\n\nThe link works once and stops working after 1 hour. If you did not ask for this, you can ignore it and your password stays as it is.` + signOff(),
    link,
  }),
  // Workplan A25. Puppy Connection invites someone to a kennel from the admin.
  invitation: ({ business, kennels, link, days, others }) => ({
    subject: `You are invited to manage ${whatKennels(business, kennels)} on Puppy Connection`,
    text: `Puppy Connection has invited you to manage ${several(kennels) ? 'these kennels' : business} in the breeder portal, where you can keep ${several(kennels) ? 'each one\'s' : 'its'} profile, litters and puppies up to date.` +
      kennelLines(kennels) + '\n\n' +
      `Open this link to choose your password and sign in.\n\n${link}\n\nThe link works once and stops working after ${days} days. ` +
      'After that you sign in with this email address and your password, or with Continue with Google if this address is a Google account. ' +
      (several(kennels) ? 'One password covers every kennel above, and each time you sign in you choose which one to open. ' : '') +
      oneAccount(business, others) +
      'If you were not expecting this, you can ignore it, or reply and let us know.' + signOff(),
    link,
  }),
  // A breeder added this person to their kennel. The link sets their password, as an invitation does.
  member_added: ({ business, by, link, days, others }) => ({
    subject: `You can now sign in to ${business} on Puppy Connection`,
    text: `${by} added you to ${business} on Puppy Connection, so you can manage its profile, litters and puppies.\n\n` +
      `Open this link to choose your password and sign in.\n\n${link}\n\nThe link works once and stops working after ${days} days. ` +
      'After that you sign in with this email address and your password, or with Continue with Google if this address is a Google account. ' +
      oneAccount(business, others) +
      'If you were not expecting this, you can ignore it, or reply and let us know.' + signOff(),
    link,
  }),
  // Launch workplan A27. Someone who already signs in to Puppy Connection was added to another
  // kennel. The link asks for their current password, or their authenticator code, and adds it.
  kennel_added: ({ business, by, link, days }) => ({
    subject: `You can now manage ${business} on Puppy Connection`,
    text: `${by} added you to ${business} on Puppy Connection, so you can manage its profile, litters and puppies with the email address and password you already use.\n\n` +
      `Open this link and confirm with your current password, or with your authenticator code if you set one up, to add ${business} to your sign-in.\n\n${link}\n\n` +
      `The link works once and stops working after ${days} days. After that, each time you sign in you choose which kennel to open. ` +
      'If you were not expecting this, you can ignore it, or reply and let us know.' + signOff(),
    link,
  }),
  // Alex, 2026-10-31. Puppy Connection gave someone who already has a password one or more kennels, which open at
  // once. Nothing to confirm, so the link is the portal's front door rather than a one-time link.
  kennel_access: ({ business, kennels, by, link }) => ({
    subject: `You can now manage ${whatKennels(business, kennels)} on Puppy Connection`,
    text: `${by} has added ${several(kennels) ? 'these kennels' : business} to your Puppy Connection sign-in, so you can manage ${several(kennels) ? 'each one\'s' : 'its'} profile, litters and puppies with the email address and password you already use.` +
      kennelLines(kennels) + '\n\n' +
      `There is nothing to confirm. Next time you sign in, choose ${several(kennels) ? 'a kennel' : business} from your list of kennels, or use Switch kennel at the top of the portal if you are already signed in.\n\n${link}\n\n` +
      'If you were not expecting this, reply and let us know.' + signOff(),
    link,
  }),
  // Plan P6.6. Sent to the sign-in address, so the real owner hears about a change they did not make.
  contact_changed: ({ business, changes, by, portalUrl }) => ({
    subject: 'Your Puppy Connection contact details were changed',
    text: `The contact details buyers see for ${business || 'your kennel'} on Puppy Connection were just changed ` +
      `${by === 'operator' ? 'by the Puppy Connection team' : 'in the breeder portal'}.\n\n` +
      changes.map((c) => `  ${c.label}\n    was ${c.from || '(blank)'}\n    now ${c.to || '(blank)'}`).join('\n\n') +
      '\n\nIf you made this change, there is nothing to do. If you did not, please contact Puppy Connection right away ' +
      'by replying to this email, so we can put your details back and keep your account safe.' +
      (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: portalUrl || undefined,
  }),
  // Alex, 2026-11-09. A kennel added in the portal names who added it and how many approved kennels they run.
  profile_submitted: ({ business, adminUrl, addedBy, runs }) => ({
    subject: addedBy ? `New kennel waiting for approval: ${business}, added by ${addedBy}` : `New breeder waiting for approval: ${business}`,
    text: (addedBy
      ? `${addedBy}, the main contact of ${runs === 1 ? 'an approved kennel' : `${runs} approved kennels`}, added ${business} in the breeder portal and submitted it for approval.`
      : `${business} has finished their profile and submitted it for approval.`) +
      `\n\nReview it here:\n${adminUrl}` + signOff(),
    link: adminUrl,
  }),
  // `added` marks a kennel added in the portal by someone who already runs an approved one (Alex, 2026-11-09).
  approved: ({ business, portalUrl, added }) => ({
    subject: added ? `${business} is approved on Puppy Connection` : 'Your Puppy Connection account is approved',
    text: (added
      ? `Good news, ${business} is approved. Any litters and puppies you prepared for it are waiting in the breeder portal, ready to pay for and list.`
      : `Good news, ${business} is approved. You can now add litters and puppies and publish your listings.`) + `\n\n${portalUrl}` + signOff(),
    link: portalUrl,
  }),
  declined: ({ business, message, added }) => ({
    subject: added ? `About ${business} on Puppy Connection` : 'About your Puppy Connection application',
    text: (added
      ? `Thank you for adding ${business} to Puppy Connection. We are not able to approve it at this time. Your other kennels are not affected.`
      : `Thank you for applying to list ${business} on Puppy Connection. We are not able to approve the account at this time.`) +
      (message ? `\n\n${message}` : '') + signOff(),
  }),
  suspended: ({ business }) => ({
    subject: 'Your Puppy Connection account is paused',
    text: `The account for ${business} has been paused. You can still sign in and see your listings, but changes and payments are on hold. Reply to this email if you have questions.` + signOff(),
  }),
  reinstated: ({ business, portalUrl }) => ({
    subject: 'Your Puppy Connection account is active again',
    text: `The account for ${business} is active again.\n\n${portalUrl}` + signOff(),
    link: portalUrl,
  }),
  listings_live: ({ names, portalUrl }) => ({
    subject: names.length === 1 ? `${names[0]} is now listed` : `${names.length} puppies are now listed`,
    text: `Your payment went through and these listings are going live on the site within a few minutes:\n\n` +
      names.map((n) => `  ${n}`).join('\n') + `\n\n${portalUrl}` + signOff(),
    link: portalUrl,
  }),
  expiring_soon: ({ items, portalUrl }) => ({
    subject: items.length === 1 ? `${items[0].name}'s listing ends soon` : `${items.length} of your listings end soon`,
    text: 'These listings come off Puppy Connection on the date shown. Renew them from the portal to keep them up:\n\n' +
      items.map((i) => `  ${i.name}, until ${i.until}`).join('\n') + `\n\n${portalUrl}` + signOff(),
    link: portalUrl,
  }),
  expired: ({ names, portalUrl }) => ({
    subject: names.length === 1 ? `${names[0]}'s listing has ended` : `${names.length} of your listings have ended`,
    text: 'These listings have come off Puppy Connection. You can renew them from the portal and they go back up as soon as payment goes through:\n\n' +
      names.map((n) => `  ${n}`).join('\n') + `\n\n${portalUrl}` + signOff(),
    link: portalUrl,
  }),
  // Subscription plans (lib/plans.js).
  plan_started: ({ plan, limit, priceCents, portalUrl }) => ({
    subject: `Your ${plan} plan has started`,
    text: `Your ${plan} plan is active. It lists up to ${limit} puppies at the same time for $${(priceCents / 100).toFixed(0)} a month, with nothing to pay per puppy.\n\n` +
      'Add a puppy and press List, and it goes on the site with no checkout while the plan has room. Marking a puppy placed frees its place for the next one. ' +
      'You can change plan, update your card or stop the plan on the Plan page.' + (portalUrl ? `\n\n${portalUrl}/#/plan` : '') + signOff(),
    link: portalUrl ? `${portalUrl}/#/plan` : undefined,
  }),
  plan_ended: ({ plan, names, feeCents, portalUrl }) => ({
    subject: `Your ${plan} plan has ended`,
    text: `Your ${plan} plan on Puppy Connection has ended` + (names.length
      ? `, so ${names.length === 1 ? 'this puppy is' : 'these puppies are'} no longer on the site:\n\n` + names.map((n) => `  ${n}`).join('\n') +
        `\n\nEverything is kept in your breeder portal. You can list ${names.length === 1 ? 'it' : 'each one'} again for $${(feeCents / 100).toFixed(2)}, or start a plan again on the Plan page.`
      : '. You can start a plan again at any time on the Plan page.') +
      ' Puppies you paid a single listing for stay on the site.' + (portalUrl ? `\n\n${portalUrl}/#/plan` : '') + signOff(),
    link: portalUrl ? `${portalUrl}/#/plan` : undefined,
  }),
  // Plan P3.8. A refunded listing payment takes its puppies off the site.
  listing_refunded: ({ names, amountCents, portalUrl }) => ({
    subject: 'Your Puppy Connection listing payment was refunded',
    text: `Your listing payment${amountCents ? ` of $${(amountCents / 100).toFixed(2)}` : ''} was refunded, so ` +
      `${names.length === 1 ? 'this puppy is' : 'these puppies are'} no longer listed on Puppy Connection:\n\n` +
      names.map((n) => `  ${n}`).join('\n') +
      `\n\n${names.length === 1 ? 'It is' : 'They are'} still in your breeder portal as ${names.length === 1 ? 'a draft' : 'drafts'}. ` +
      'If you have a question about this, reply to this email.' + (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: portalUrl || undefined,
  }),
  // Stripe Connect (lib/connect.js). A family paid a deposit, the full price or the balance into the
  // breeder's own Stripe account.
  family_deposit: ({ puppy, amountCents, baseCents, reserved, moved = reserved, portalUrl, kind = 'deposit' }) => ({
    subject: `A family paid ${kind === 'full' ? 'the full price' : kind === 'balance' ? 'the balance' : 'a deposit'} for ${puppy}`,
    text: `A family paid ${kind === 'full' ? `the full price of $${(amountCents / 100).toFixed(2)}` : kind === 'balance' ? `the $${(amountCents / 100).toFixed(2)} balance`
      : `a $${(amountCents / 100).toFixed(2)} deposit`} for ${puppy} through Puppy Connection` +
      (baseCents && baseCents !== amountCents ? `, which is $${(baseCents / 100).toFixed(2)} plus the card fee and sales tax you set. ` : '. ') +
      'The money went straight to your Stripe account, and the family\'s name, email and phone number are with the payment in your Stripe Dashboard.\n\n' +
      (kind === 'balance'
        ? (moved
          ? `${puppy} is now paid in full and marked placed on the site. Change it in your breeder portal if the payment is refunded.`
          : `${puppy} is now paid in full.`)
        : kind === 'full' && reserved
          ? `${puppy} is now marked placed on the site. Change it in your breeder portal if the payment is refunded.`
        : reserved
          ? `${puppy} is now marked pending on the site, and it changes to placed when the family pays the balance through Puppy Connection. ` +
            `Change it in your breeder portal if the family pays the rest another way, or if the payment is refunded.` +
            ' When the family is ready to pay the rest, get a balance link from Take payments online on your Account page and send it to them.'
          : `${puppy} was no longer marked available when the payment finished, so please check the payment in Stripe and contact the family.`) +
      (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: portalUrl || undefined,
  }),
  // Workplan A12, the photo-based listing schedule (lib/inactivity.js). Pre-written and automatic,
  // the wording lives here in code. Each email explains the rule, what happens next and why a
  // current listing helps, and links straight to each puppy's photos in the portal.
  // held: the photo clock is stopped at this warning (lib/inactivity.js), so no offline date is given.
  photo_reminder: ({ items, first, held, offlineOn, portalUrl }) => (held ? {
    subject: items.length === 1 ? `Add a new photo of ${items[0].name} to keep the listing up` : 'Add new photos to keep your listings up',
    text: `${items.length === 1 ? 'This listing has' : 'These listings have'} had no new photo for more than four weeks:\n\n` +
      items.map((i) => `${i.name}\nAdd a photo: ${i.link}`).join('\n\n') +
      `\n\nPuppy Connection keeps a listing on the site while it has a new photo at least every four weeks. ` +
      `Puppies change fast, and families are far more likely to get in touch about a puppy when the photos show how it looks today.\n\n` +
      'Please add a new photo of each puppy that is still available. One photo of a puppy is enough, and nothing else changes. ' +
      'If a puppy has gone home, mark it placed in the breeder portal and it stops getting reminders.' +
      (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: items[0] && items[0].link,
  } : {
    subject: first
      ? (items.length === 1 ? `Add a new photo of ${items[0].name} to keep the listing up` : 'Add new photos to keep your listings up')
      : (items.length === 1 ? `${items[0].name} goes offline next week without a new photo` : 'Your listings go offline next week without new photos'),
    text: `${items.length === 1 ? 'This listing has' : 'These listings have'} had no new photo for ${first ? 'four' : 'five'} weeks:\n\n` +
      items.map((i) => `${i.name}\nAdd a photo: ${i.link}`).join('\n\n') +
      `\n\nPuppy Connection keeps a listing on the site for as long as it has a new photo at least every four weeks. ` +
      `Puppies change fast, and families are far more likely to get in touch about a puppy when the photos show how it looks today.\n\n` +
      `${first ? `If no new photo is added, ${items.length === 1 ? 'the listing goes' : 'the listings go'} offline in two weeks, on ${longDay(offlineOn)}.`
        : `This is the last reminder. Without a new photo, ${items.length === 1 ? 'the listing goes' : 'the listings go'} offline next week, on ${longDay(offlineOn)}.`} ` +
      'Adding one photo of a puppy keeps that listing up, and nothing else changes. Changing the price or marking a puppy still available does not count, because the photo is what families look at. ' +
      'If a puppy has gone home, mark it placed in the breeder portal and it stops getting reminders.' +
      (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: items[0] && items[0].link,
  }),
  listing_offline: ({ items, freeUntil, portalUrl }) => ({
    subject: items.length === 1 ? `${items[0].name} is off Puppy Connection until a new photo is added` : `${items.length} listings are off Puppy Connection until new photos are added`,
    text: `${items.length === 1 ? 'This listing has' : 'These listings have'} had no new photo for six weeks, so ${items.length === 1 ? 'it has' : 'they have'} come off the site for now:\n\n` +
      items.map((i) => `${i.name}\nAdd a photo: ${i.link}`).join('\n\n') +
      `\n\nNothing is lost. Add a new photo and the listing goes straight back on the site, free, until ${longDay(freeUntil)}. ` +
      'After that it stays in your breeder portal and can be listed again for the normal listing fee, without entering it again.' +
      (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: items[0] && items[0].link,
  }),
  listing_removed: ({ names, feeCents, portalUrl }) => ({
    subject: names.length === 1 ? `${names[0]} has been removed from Puppy Connection` : `${names.length} listings have been removed from Puppy Connection`,
    text: `${names.length === 1 ? 'This listing has' : 'These listings have'} had no new photo for twelve weeks, so ${names.length === 1 ? 'it has' : 'they have'} been removed from the site:\n\n${names.map((n) => `  ${n}`).join('\n')}\n\n` +
      `Every detail is kept in your breeder portal under Litters and puppies. To list one again, press Relist there and pay the listing fee${feeCents ? ` of $${(feeCents / 100).toFixed(2)}` : ''}, and it goes back up without entering it again. ` +
      'Adding a new photo first gives families the best picture of the puppy today.' + (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: portalUrl || undefined,
  }),
  // Draft reminders (lib/drafts.js, migrations/0115, Amber via Alex 2026-12-12). Pre-written and automatic, like the
  // photo reminders. ready are drafts that can be paid for now, waiting are the others with what each still needs,
  // in the portal's own words. Each copy carries the person's own stop link, and the one-click unsubscribe headers.
  draft_reminder: ({ ready = [], waiting = [], feeCents, portalUrl, stopUrl }) => {
    const all = [...ready, ...waiting], one = all.length === 1;
    const fee = feeCents ? ` for $${(feeCents / 100).toFixed(2)}${ready.length > 1 ? ' each' : ''}` : '';
    return {
      subject: one ? `${all[0].name} is not on Puppy Connection yet` : `${all.length} of your puppies are not on Puppy Connection yet`,
      text: `Families cannot see a puppy saved as a draft, so ${one ? 'this puppy is' : 'these puppies are'} not on the site until ${one ? 'it is' : 'they are'} paid for and listed.\n\n` +
        (ready.length ? `Ready to list now${fee}:\n\n${ready.map((p) => `  ${p.name}`).join('\n')}\n\n` : '') +
        (waiting.length ? `Not ready to list yet:\n\n${waiting.map((p) => `  ${p.name}\n    ${p.needs}`).join('\n')}\n\n` : '') +
        (ready.length
          ? `Open your Overview in the breeder portal and press Pay to list, and ${ready.length === 1 ? 'it goes' : 'they go'} on the site within a few minutes.`
          : `Open your Overview in the breeder portal to finish ${one ? 'it' : 'them'}, and then ${one ? 'it' : 'they'} can be paid for and listed.`) +
        `\n\n${portalUrl}\n\n` +
        'If a puppy has gone home, mark it placed, and if you do not plan to list a puppy, remove it. Either way it comes off these reminders.\n\n' +
        `You can turn these reminders off on the Account page in the breeder portal, or with this link: ${stopUrl}` + signOff(),
      link: portalUrl,
      headers: stopUrl ? { 'List-Unsubscribe': `<${stopUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
    };
  },
  // Workplan A14. To the breeder, when an operator takes a listing offline until new photos arrive.
  photo_hold: ({ puppy, reason, link }) => ({
    subject: `${puppy} is off Puppy Connection until new photos are added`,
    text: `Puppy Connection has taken the listing for ${puppy} off the site until new photos are uploaded.\n\nThe reason: ${reason}\n\n` +
      'Photos on Puppy Connection need to be high quality, not blurry, and show the puppy clearly with no signs of illness or distress. ' +
      'Upload a photo that meets this and passes the photo check, and the listing goes back on the site by itself.' +
      (link ? `\n\nAdd a photo: ${link}` : '') + signOff(),
    link: link || undefined,
  }),
  // Workplan A9. To the breeder, when Puppy Connection sends a held photo back.
  photo_sent_back: ({ puppy, messages, portalUrl }) => ({
    subject: `Please replace a photo of ${puppy}`,
    text: `Puppy Connection looked at a photo you added for ${puppy} and it is not shown on the site.\n\n` +
      (messages.length ? `${messages.join('\n')}\n\n` : '') +
      'Remove it in the breeder portal and upload a clearer one where the puppy can be seen.' + (portalUrl ? `\n\n${portalUrl}` : '') + signOff(),
    link: portalUrl || undefined,
  }),
  // Workplan A5. To each owner, for a report from the site's Report a listing form.
  listing_report: ({ business, puppy, reason, details, reporter, adminUrl }) => ({
    subject: `Listing reported: ${puppy ? `${puppy} from ` : ''}${business}`,
    text: `Someone reported ${puppy ? `the listing for ${puppy} from ${business}` : `the breeder ${business}`} on Puppy Connection.\n\n` +
      `Reason: ${reason}\n\n${details}\n\n` +
      (reporter ? `They would like a reply at ${reporter}.\n\n` : 'They did not leave an email address.\n\n') +
      `Open the report in the admin:\n${adminUrl}` + signOff(),
    link: adminUrl,
  }),
  // Health guarantees families sign (migrations/0105). The breeder sends the first from a puppy in
  // the portal, and the two after it go out when the family signs.
  guarantee_request: ({ business, puppy, link, days }) => ({
    subject: `${business} sent you their health guarantee for ${puppy} to sign`,
    text: `${business} has sent you their health guarantee for ${puppy}. Open this link to read it and sign it online.\n\n${link}\n\n` +
      `The link works for ${days} days. The guarantee is between you and ${business}. Puppy Connection does not sell puppies and is not part of the sale.\n\n` +
      'If you were not expecting this, you can ignore this email and nothing will be signed.' + signOff(),
    link,
  }),
  guarantee_signed_family: ({ business, puppy, signedName, signedAt, link }) => ({
    subject: `Your signed health guarantee for ${puppy}`,
    text: `Here is your signed copy of ${business}'s health guarantee for ${puppy}.\n\nSigned by ${signedName} on ${signedAt}.\n\n` +
      `Open this link to save or print your signed copy. Keep this email, because the link is how you reach your copy.\n\n${link}\n\n` +
      `The guarantee is between you and ${business}, so any question about it goes to them. Puppy Connection does not sell puppies and is not part of the sale.` + signOff(),
    link,
  }),
  guarantee_signed_breeder: ({ puppy, signedName, familyEmail, signedAt, link }) => ({
    subject: `${signedName} signed your health guarantee for ${puppy}`,
    text: `${signedName} signed your health guarantee for ${puppy} on ${signedAt}. The signing link went to ${familyEmail}.\n\n` +
      `Open this link to save or print the signed copy. It is also on ${puppy} in the breeder portal.\n\n${link}` + signOff(),
    link,
  }),
  ops_alert: ({ title, detail }) => ({
    subject: `Puppy Connection alert: ${title}`,
    text: `${detail}` + signOff(),
  }),
};

export async function sendMail(env, to, template, data) {
  const make = TEMPLATES[template];
  if (!make) throw new Error(`Unknown email template ${template}`);
  const msg = make(data);
  // The branded HTML part (lib/email-html.js), built from the text part, which goes out unchanged.
  const html = templateHtml(env, template, msg, data);
  const mode = env.EMAIL_MODE;

  if (mode === 'log') {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO dev_mailbox (to_addr, subject, body, link, sent_at) VALUES (?, ?, ?, ?, ?)')
        .bind(to, msg.subject, msg.text, msg.link || null, now()),
      env.DB.prepare('INSERT INTO email_log (to_addr, template, sent_at, status) VALUES (?, ?, ?, ?)')
        .bind(to, template, now(), 'logged'),
    ]);
    console.log(`[mail:${template}] to ${to}: ${msg.subject}${msg.link ? `\n  ${msg.link}` : ''}`);
    return { ok: true, mode };
  }

  if (mode === 'resend') {
    const allow = (env.EMAIL_ALLOWLIST || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (allow.length && !allow.includes(String(to).toLowerCase())) {
      await logSend(env, to, template, null, 'skipped-allowlist');
      return { ok: true, skipped: true };
    }
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error('Email is set to resend but RESEND_API_KEY or EMAIL_FROM is missing.');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject: msg.subject, text: msg.text, html, ...(env.EMAIL_REPLY_TO ? { reply_to: env.EMAIL_REPLY_TO } : {}),
        ...(msg.headers ? { headers: msg.headers } : {}) }),
    });
    const body = await res.json().catch(() => ({}));
    await logSend(env, to, template, body.id || null, res.ok ? 'sent' : `failed-${res.status}`);
    if (!res.ok) throw new Error(`Resend refused the message (${res.status}).`);
    return { ok: true, id: body.id };
  }

  throw new Error(`EMAIL_MODE "${mode || ''}" is not set up, so no email was sent.`);
}

async function logSend(env, to, template, id, status) {
  await env.DB.prepare('INSERT INTO email_log (to_addr, template, sent_at, provider_id, status) VALUES (?, ?, ?, ?, ?)')
    .bind(to, template, now(), id, status).run();
}

/**
 * Who gets a business notice, meaning a new breeder waiting for approval or a listing report
 * (launch workplan B9, Amber 2026-10-25). NOTICE_TO, a comma-separated list such as
 * info@puppy-connection.com, replaces the people table for these notices. Unset, each notice keeps
 * its earlier recipients, which `fallback` selects from people. System alerts (alertOps) never
 * use it and stay with the owners.
 */
export async function noticeTo(env, fallback) {
  const set = String(env.NOTICE_TO || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (set.length) return [...new Set(set)];
  return (await env.DB.prepare(fallback).all()).results.map((r) => r.email);
}

/**
 * Alerts go to every owner in people, and to OPS_EXTRA (Alex) when it is set. Staff get none.
 * NOTICE_TO does not change them, because a failed payment or job is for the owners (B9).
 */
export async function alertOps(env, title, detail) {
  const { results } = await env.DB.prepare("SELECT email FROM people WHERE role = 'owner'").all();
  const to = new Set(results.map((r) => r.email));
  for (const e of (env.OPS_EXTRA || '').split(',').map((s) => s.trim()).filter(Boolean)) to.add(e);
  for (const addr of to) {
    try { await sendMail(env, addr, 'ops_alert', { title, detail }); } catch (e) { console.error('alert failed', e); }
  }
}

/**
 * A notice about one breeder that someone should act on, such as a request to close an account.
 * It goes to NOTICE_TO (info@, Alex 2026-10-25) and to the owners when that is unset, in the
 * alert's plain layout.
 */
export async function noticeOps(env, title, detail) {
  for (const addr of await noticeTo(env, "SELECT email FROM people WHERE role = 'owner'")) {
    try { await sendMail(env, addr, 'ops_alert', { title, detail }); } catch (e) { console.error('notice failed', e); }
  }
}

// Failure alerts (launch workplan B10). A failure that repeats, such as a job that fails every
// fifteen minutes, sends at most one alert of its kind an hour. The ones held back are counted in
// alert_state (migrations/0040) and sent as one summary by flushHeldAlerts once the hour is up,
// from the portal's */15 run, so a held alert is late but never lost.
export const ALERT_QUIET_MS = 3600000;

const hourAgo = () => now(new Date(Date.now() - ALERT_QUIET_MS));

/** Send an alert of this kind unless one went out in the last hour, in which case hold it. */
export async function alertOnce(env, kind, title, detail) {
  const t = now();
  await env.DB.prepare('INSERT OR IGNORE INTO alert_state (kind, last_sent_at, held) VALUES (?, NULL, 0)').bind(kind).run();
  const before = await env.DB.prepare('SELECT held, held_since FROM alert_state WHERE kind = ?').bind(kind).first();
  // The claim is one conditional update, so two runs at once cannot both send.
  const claim = await env.DB.prepare(
    'UPDATE alert_state SET last_sent_at = ?, held = 0, held_since = NULL, last_title = ?, last_detail = ? WHERE kind = ? AND (last_sent_at IS NULL OR last_sent_at <= ?)',
  ).bind(t, title, String(detail).slice(0, 2000), kind, hourAgo()).run();
  if (claim.meta.changes >= 1) {
    const extra = before && before.held ? `\n\n${before.held} more alert${before.held === 1 ? '' : 's'} of this kind were held back since ${before.held_since}.` : '';
    await alertOps(env, title, `${detail}${extra}`);
    return { sent: true };
  }
  await env.DB.prepare('UPDATE alert_state SET held = held + 1, held_since = COALESCE(held_since, ?), last_title = ?, last_detail = ? WHERE kind = ?')
    .bind(t, title, String(detail).slice(0, 2000), kind).run();
  return { sent: false, held: true };
}

/** One summary for each kind whose held alerts have waited out the hour. */
export async function flushHeldAlerts(env) {
  const { results } = await env.DB.prepare('SELECT * FROM alert_state WHERE held > 0 AND last_sent_at <= ?').bind(hourAgo()).all();
  let sent = 0;
  for (const r of results) {
    const claim = await env.DB.prepare('UPDATE alert_state SET last_sent_at = ?, held = 0, held_since = NULL WHERE kind = ? AND held = ? AND last_sent_at <= ?')
      .bind(now(), r.kind, r.held, hourAgo()).run();
    if (claim.meta.changes < 1) continue;
    await alertOps(env, `${r.last_title} (${r.held} more since ${r.held_since})`,
      `This failure happened ${r.held} more time${r.held === 1 ? '' : 's'} after the last alert, which were held back so the inbox is not flooded. The latest one:\n\n${r.last_detail}`);
    sent += 1;
  }
  return { sent };
}

/**
 * Forced failures for testing (FAIL_TEST, a comma list), honored only on local and staging. A job
 * name (reconcile, backup, ...) fails that job before it runs. publish_hook fails the publish where
 * the deploy hook would be called, build_late makes the build check find a build that did not
 * finish, and stripe fails the webhook handler after the signature passes.
 */
export function failTest(env, kind) {
  if (env.DEV_MODE !== 'local' && env.DEV_MODE !== 'staging') return false;
  return String(env.FAIL_TEST || '').split(',').map((s) => s.trim()).includes(kind);
}
