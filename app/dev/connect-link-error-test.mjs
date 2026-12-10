// What a breeder reads when Stripe sends back a code the live key cannot redeem, which is what
// happens when they pick one of their Stripe sandboxes on the sign-in page (Amber, 2026-12-10).
// Runs on its own, with Stripe's answer stubbed:
//
//   node app/dev/connect-link-error-test.mjs

import { finishLink } from '../lib/connect.js';

let fails = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (!ok) fails += 1;
}

const env = {
  PAYMENTS_MODE: 'stripe', STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'sk_live_stub', STRIPE_API_VERSION: '2026-09-30.endive',
  STRIPE_CONNECT_CLIENT_ID: 'ca_stub',
  DB: { prepare: () => ({ bind: () => ({ run: async () => ({ meta: { changes: 1 } }) }) }) },
};
const sess = { email: 'kennel@example.com', breeder: { id: 'b1', email: 'kennel@example.com' } };

async function attempt(answer) {
  globalThis.fetch = async () => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  try { await finishLink(env, sess, { code: 'ac_stub', state: 'st_stub' }); return null; } catch (e) { return e; }
}

let e = await attempt({ status: 401, body: { error: 'invalid_request', error_description: 'Unable to authenticate the request.' } });
check('a sandbox code tells the breeder to pick their live account', e && e.status === 400 && /test sandbox/.test(e.message) && /live business account/.test(e.message), e && e.message);
check('the sandbox message carries no em dash', e && !/—/.test(e.message));

e = await attempt({ status: 200, body: { stripe_user_id: 'acct_test', livemode: false } });
check('a test-mode account on the live site gets the same message', e && /test sandbox/.test(e.message), e && e.message);

e = await attempt({ status: 400, body: { error: 'invalid_grant', error_description: 'This authorization code has already been used.' } });
check('any other Stripe refusal keeps Stripe\'s own words', e && /already been used/.test(e.message), e && e.message);

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
