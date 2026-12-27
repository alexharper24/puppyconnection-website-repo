// The breed alert sign-up forms (Alex, 2026-12-27, migrations/0131). Plain forms posting to the portal's
// /alerts/signup, so they need no script. None shows unless the portal's export says the form is on
// (breed_alert_form_on), and then only in the places named here. The breed page, puppy page and footer versions wait
// for the January 18, 2027 search reading, so nothing on those pages changes before it.
export const ALERT_PLACES = { arrivals: true, breed: false, puppy: false, footer: false };

const NEWS = 'Also send me news from Puppy Connection';
const NOTE = 'We send one email a day at most, and only when a breeder lists a puppy of a breed you picked. Every email has a link to change your breeds and a link to stop.';

export function alertForm(kind, { esc, portal, breed = null, breeds = [], listed = [] }) {
  const id = `alert-${kind}`;
  const honeypot = `<div class="hp" aria-hidden="true"><label for="${id}-website">Leave this empty</label><input id="${id}-website" name="website" type="text" tabindex="-1" autocomplete="off"></div>`;
  const email = `<label for="${id}-email">Your email</label>
      <div class="alert-row"><input id="${id}-email" name="email" type="email" autocomplete="email" required maxlength="200"><button class="btn btn-primary" type="submit">Email me</button></div>`;
  const news = `<label class="alert-check alert-news"><input type="checkbox" name="news" value="1"> ${NEWS}</label>`;
  const open = `<form class="alert-form" id="${id}" method="post" action="${esc(portal)}/alerts/signup">`;
  const on = new Set(listed.map((b) => b.slug));
  const rest = breeds.filter((b) => !on.has(b.slug));
  const pick = (n, label) => `<div><label for="${id}-more${n}">${label}</label><select id="${id}-more${n}" name="breed"><option value="">Choose a breed</option>${rest.map((b) => `<option value="${esc(b.slug)}">${esc(b.name)}</option>`).join('')}</select></div>`;
  if (kind === 'arrivals') {
    return `<section class="band" id="breed-alerts">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Breed alerts</p><h2>Get an email when your breed is listed</h2></div></div>
    ${open}
      <fieldset><legend>Pick one breed or several</legend>
      <div class="alert-breeds">${listed.map((b) => `<label class="alert-check"><input type="checkbox" name="breed" value="${esc(b.slug)}"> ${esc(b.name)}</label>`).join('')}</div></fieldset>
      ${rest.length ? `<div class="alert-more">${pick(1, 'A breed not shown above')}${pick(2, 'One more breed')}</div>` : ''}
      ${email}
      ${news}
      <p class="alert-note">${NOTE}</p>
      ${honeypot}
    </form>
  </div>
</section>`;
  }
  if (kind === 'footer') {
    const all = breeds.map((b) => `<option value="${esc(b.slug)}">${esc(b.name)}</option>`).join('');
    return `${open}
      <label for="${id}-breed">Email me when this breed is listed</label><select id="${id}-breed" name="breed" required><option value="">Choose a breed</option>${all}</select>
      ${email}
      ${honeypot}
    </form>`;
  }
  // The breed page and the puppy page ask about the one breed the family is looking at.
  return `<section class="band" id="breed-alerts">
  <div class="wrap">
    <div class="sec-head"><div><p class="eyebrow">Breed alerts</p><h2>${kind === 'puppy' ? `Looking for another ${esc(breed.name)}?` : `Get an email when a ${esc(breed.name)} is listed`}</h2></div></div>
    ${open}
      <input type="hidden" name="breed" value="${esc(breed.slug)}">
      ${email}
      ${news}
      <p class="alert-note">${NOTE}</p>
      ${honeypot}
    </form>
  </div>
</section>`;
}
