/**
 * Checks for supabase/functions/_shared/play.ts, offline.
 *
 *   npm run verify:play-billing
 *
 * Runs under Deno, the runtime the Edge Functions use. No network, no key:
 *
 *   - the service-account JWT is signed with a throwaway RSA key generated here
 *     and verified with its public half, so a PEM-parsing or encoding mistake
 *     fails here instead of as a 400 from Google on launch day;
 *   - Google's subscription states are mapped through toRecord(), the pure
 *     half of syncToken(), using responses shaped exactly like
 *     purchases.subscriptionsv2.get's.
 *
 * The database half (record_play_subscription, sync_org_plan, entitlement) is
 * checked by the rehearsal probes and verify:entitlement.
 */
import { BASE_PLANS, PRODUCT_ID, signedAssertion, toRecord } from '../supabase/functions/_shared/play.ts';

let failures = 0;
function eq(label: string, actual: unknown, expected: unknown) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}`);
  if (!pass) {
    console.log(`        expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    failures += 1;
  }
}

// --- the signed assertion ---------------------------------------------------
const pair = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
);
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
let bin = '';
for (const b of pkcs8) bin += String.fromCharCode(b);
const b64 = btoa(bin).match(/.{1,64}/g)!.join('\n');
// The shape Google's downloaded key file uses: PEM with literal newlines.
const pem = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;

const now = 1_800_000_000;
const jwt = await signedAssertion({ client_email: 'play@yieldd.iam.gserviceaccount.com', private_key: pem }, now);
const [h, c, s] = jwt.split('.');
const fromB64url = (part: string) => {
  const padded = part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
};
const header = JSON.parse(new TextDecoder().decode(fromB64url(h)));
const claims = JSON.parse(new TextDecoder().decode(fromB64url(c)));
const verified = await crypto.subtle.verify(
  'RSASSA-PKCS1-v1_5',
  pair.publicKey,
  fromB64url(s),
  new TextEncoder().encode(`${h}.${c}`)
);
eq('the assertion verifies with the matching public key', verified, true);
eq('header is RS256 JWT', header, { alg: 'RS256', typ: 'JWT' });
eq('issuer is the service account', claims.iss, 'play@yieldd.iam.gserviceaccount.com');
eq('scope is androidpublisher', claims.scope, 'https://www.googleapis.com/auth/androidpublisher');
eq("audience is Google's token endpoint", claims.aud, 'https://oauth2.googleapis.com/token');
eq('valid for exactly one hour', claims.exp - claims.iat, 3600);
eq('no padding or + / in any part (base64url)', /[=+/]/.test(jwt), false);

// --- catalogue --------------------------------------------------------------
eq('ten base plans: 1, 2, 3, 5, 10 users, yearly and monthly',
  Object.keys(BASE_PLANS).sort(),
  ['monthly-1', 'monthly-10', 'monthly-2', 'monthly-3', 'monthly-5',
   'yearly-1', 'yearly-10', 'yearly-2', 'yearly-3', 'yearly-5']);
eq('a base plan id names its seats', BASE_PLANS['yearly-5'].seats, 5);

// --- Google's responses -----------------------------------------------------
const ORG = '3f2a9c1e-8b7d-4e6f-9a0b-1c2d3e4f5a6b';
function purchase(overrides: Record<string, unknown> = {}, item: Record<string, unknown> = {}) {
  return {
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    startTime: '2026-12-12T10:00:00Z',
    externalAccountIdentifiers: { obfuscatedExternalAccountId: ORG },
    lineItems: [{
      productId: PRODUCT_ID,
      expiryTime: '2027-12-12T10:00:00Z',
      latestSuccessfulOrderId: 'GPA.1111-2222-3333-44444',
      autoRenewingPlan: {
        autoRenewEnabled: true,
        // Google: "the current recurring price … excludes discounts and taxes".
        recurringPrice: { currencyCode: 'INR', units: '31995', nanos: 0 },
      },
      offerDetails: { basePlanId: 'yearly-5' },
      ...item,
    }],
    ...overrides,
  };
}

const NOW = new Date('2026-12-12T10:00:05Z');

const active = toRecord(purchase(), NOW)!;
eq('active yearly-5: five seats, annual', [active.p_seats, active.p_cycle], [5, 'annual']);
eq('period ends at Google\'s expiry', active.p_period_end, '2027-12-12T10:00:00.000Z');
eq('period starts one year earlier', active.p_period_start, '2026-12-12T10:00:00.000Z');
eq('price in paise, from units', active.p_amount_paisa, 3199500);
eq('the order becomes a payments row', active.p_order_id, 'GPA.1111-2222-3333-44444');
eq('auto-renewing', active.p_auto_renewing, true);

const monthly = toRecord(purchase({}, {
  offerDetails: { basePlanId: 'monthly-2' },
  expiryTime: '2027-01-12T10:00:00Z',
  autoRenewingPlan: { autoRenewEnabled: true, recurringPrice: { currencyCode: 'INR', units: '3498', nanos: 500000000 } },
}), NOW)!;
eq('monthly-2: two seats, monthly', [monthly.p_seats, monthly.p_cycle], [2, 'monthly']);
eq('monthly period starts one month earlier', monthly.p_period_start, '2026-12-12T10:00:00.000Z');
eq('nanos are counted (₹3,498.50 → 349850 paise)', monthly.p_amount_paisa, 349850);

const pending = toRecord(purchase({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING', startTime: undefined }, {
  expiryTime: undefined, latestSuccessfulOrderId: undefined,
}), NOW)!;
eq('pending: state kept verbatim', pending.p_play_state, 'SUBSCRIPTION_STATE_PENDING');
eq('pending: period ends NOW, which grants nothing', pending.p_period_end, NOW.toISOString());
eq('pending: no payments row', pending.p_order_id, null);

const pendingWithOrder = toRecord(purchase({ subscriptionState: 'SUBSCRIPTION_STATE_PENDING' }), NOW)!;
eq('pending never writes a payment, even if an order id is present', pendingWithOrder.p_order_id, null);

eq('grace period passes through', toRecord(purchase({ subscriptionState: 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' }), NOW)!.p_play_state,
  'SUBSCRIPTION_STATE_IN_GRACE_PERIOD');
eq('cancelled (still inside its period) passes through', toRecord(purchase({ subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }, {
  autoRenewingPlan: { autoRenewEnabled: false, recurringPrice: { currencyCode: 'INR', units: '31995' } },
}), NOW)!.p_auto_renewing, false);
eq('a replacement carries the token it replaced', toRecord(purchase({ linkedPurchaseToken: 'old-token' }), NOW)!.p_linked_token,
  'old-token');

eq('an unknown base plan is refused, never guessed', toRecord(purchase({}, { offerDetails: { basePlanId: 'yearly-7' } }), NOW), null);
eq('another product is refused', toRecord(purchase({}, { productId: 'something_else' }), NOW), null);
eq('a purchase with no line items is refused', toRecord(purchase({ lineItems: [] }), NOW), null);

const prepaid = toRecord(purchase({}, { autoRenewingPlan: undefined, prepaidPlan: { allowExtendAfterTime: '2027-11-12T10:00:00Z' } }), NOW)!;
eq('a prepaid plan (no recurring price) still records, at ₹0 and not auto-renewing',
  [prepaid.p_amount_paisa, prepaid.p_auto_renewing], [0, false]);

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} failed`);
if (failures) Deno.exit(1);
