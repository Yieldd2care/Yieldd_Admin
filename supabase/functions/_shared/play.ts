// Google Play billing, server side. Used by play-verify (the app, right after a
// purchase) and play-rtdn (Google's real-time notifications).
//
// Never trust the device about a purchase: every decision here is made from
// Google's own answer to `purchases.subscriptionsv2.get`, read with the
// service-account key (secret GOOGLE_PLAY_SERVICE_ACCOUNT_JSON). Rows are
// written through record_play_subscription() in one transaction, which also
// recomputes the organisation's plan from ALL its subscriptions — see
// supabase/migrations/20261212110000_play_billing_entitlement.sql.
import { createClient } from 'jsr:@supabase/supabase-js@2';

export const PACKAGE_NAME = 'co.yieldd.app';

/** The one subscription product. Its id is permanent once created in Play Console. */
export const PRODUCT_ID = 'yieldd_pro';

/**
 * Base plans, as created in Play Console under PRODUCT_ID. The id decides the
 * seats and the cycle; the price is whatever Play Console says. Ids are
 * permanent, so this list only ever grows. Mirrored in lib/billing.ts.
 */
export const BASE_PLANS: Record<string, { seats: number; cycle: 'annual' | 'monthly' }> = {
  'yearly-1': { seats: 1, cycle: 'annual' },
  'yearly-2': { seats: 2, cycle: 'annual' },
  'yearly-3': { seats: 3, cycle: 'annual' },
  'yearly-5': { seats: 5, cycle: 'annual' },
  'yearly-10': { seats: 10, cycle: 'annual' },
  'monthly-1': { seats: 1, cycle: 'monthly' },
  'monthly-2': { seats: 2, cycle: 'monthly' },
  'monthly-3': { seats: 3, cycle: 'monthly' },
  'monthly-5': { seats: 5, cycle: 'monthly' },
  'monthly-10': { seats: 10, cycle: 'monthly' },
};

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Service-account access token (OAuth 2.0 JWT bearer, RS256)
// ---------------------------------------------------------------------------

let cachedToken: { value: string; expiresAt: number } | null = null;

function base64url(bytes: Uint8Array | string): string {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  let binary = '';
  for (const b of data) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToDer(pem: string): ArrayBuffer {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(body);
  const der = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) der[i] = binary.charCodeAt(i);
  return der.buffer;
}

/** The signed JWT Google's token endpoint takes. Exported for verify:play-billing. */
export async function signedAssertion(
  account: { client_email: string; private_key: string },
  now: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`))
  );
  return `${header}.${claims}.${base64url(signature)}`;
}

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;

  const raw = Deno.env.get('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON');
  if (!raw) throw new PlayError('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not set', 503);
  const assertion = await signedAssertion(JSON.parse(raw));

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) {
    throw new PlayError(`token exchange failed: ${response.status} ${(await response.text()).slice(0, 300)}`, 503);
  }
  const json = (await response.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

export class PlayError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Google's view of one purchase
// ---------------------------------------------------------------------------

/** The fields of SubscriptionPurchaseV2 this file reads. Names are Google's. */
export type SubscriptionV2 = {
  subscriptionState?: string;
  acknowledgementState?: string;
  linkedPurchaseToken?: string;
  startTime?: string;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  testPurchase?: Record<string, never>;
  lineItems?: {
    productId?: string;
    expiryTime?: string;
    latestSuccessfulOrderId?: string;
    autoRenewingPlan?: {
      autoRenewEnabled?: boolean;
      recurringPrice?: { currencyCode?: string; units?: string; nanos?: number };
    };
    prepaidPlan?: Record<string, unknown>;
    offerDetails?: { basePlanId?: string; offerId?: string };
  }[];
};

/** null when Google does not (yet) know the token: 404/410. */
export async function getSubscription(purchaseToken: string): Promise<SubscriptionV2 | null> {
  const response = await fetch(
    `${API}/${PACKAGE_NAME}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`,
    { headers: { Authorization: `Bearer ${await accessToken()}` } }
  );
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) {
    throw new PlayError(`subscriptionsv2.get ${response.status} ${(await response.text()).slice(0, 300)}`, 502);
  }
  return (await response.json()) as SubscriptionV2;
}

/**
 * v1's acknowledge: subscriptionsv2 has no acknowledge method. An initial
 * purchase not acknowledged within three days is refunded by Google.
 */
async function acknowledge(productId: string, purchaseToken: string): Promise<void> {
  const response = await fetch(
    `${API}/${PACKAGE_NAME}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
      body: '{}',
    }
  );
  if (!response.ok) {
    throw new PlayError(`acknowledge ${response.status} ${(await response.text()).slice(0, 300)}`, 502);
  }
}

// ---------------------------------------------------------------------------
// Purchase → database
// ---------------------------------------------------------------------------

export type SyncResult =
  | { ok: true; organizationId: string; entitlement: unknown }
  | { ok: false; reason: 'not_found' | 'unbound' | 'wrong_organisation' | 'unknown_product'; detail?: string };

/** Pure: the row record_play_subscription() takes. Exported for verify:play-billing. */
export function toRecord(sub: SubscriptionV2, now: Date = new Date()) {
  const item = sub.lineItems?.[0];
  const basePlanId = item?.offerDetails?.basePlanId ?? '';
  const plan = BASE_PLANS[basePlanId];
  if (!item || item.productId !== PRODUCT_ID || !plan) return null;

  const state = sub.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED';
  // No expiry on a pending purchase. Never invent one: "now" grants nothing,
  // because entitlement needs current_period_end to be in the future.
  const periodEnd = item.expiryTime ? new Date(item.expiryTime) : now;
  const periodStart = new Date(periodEnd);
  if (item.expiryTime) {
    periodStart.setUTCMonth(periodStart.getUTCMonth() - (plan.cycle === 'monthly' ? 1 : 12));
  }

  const price = item.autoRenewingPlan?.recurringPrice;
  const amountPaisa = price
    ? Number(price.units ?? 0) * 100 + Math.round((price.nanos ?? 0) / 10_000_000)
    : 0;

  return {
    p_product_id: item.productId!,
    p_base_plan_id: basePlanId,
    p_play_state: state,
    p_seats: plan.seats,
    p_cycle: plan.cycle,
    p_period_start: periodStart.toISOString(),
    p_period_end: periodEnd.toISOString(),
    p_amount_paisa: amountPaisa,
    p_currency: price?.currencyCode ?? 'INR',
    p_auto_renewing: item.autoRenewingPlan?.autoRenewEnabled ?? false,
    p_linked_token: sub.linkedPurchaseToken ?? null,
    // Only a real charge becomes a payments row; a pending purchase has none.
    p_order_id: state === 'SUBSCRIPTION_STATE_PENDING' ? null : item.latestSuccessfulOrderId ?? null,
  };
}

function service() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
}

/**
 * Reads one purchase from Google and records it.
 *
 * Which organisation it belongs to, in order:
 *   1. the account id the app attached at purchase (the organisation's UUID);
 *   2. the organisation that owns the purchase this one replaced
 *      (a team-size change, or a resubscribe from the Play Store itself, may
 *      arrive without an account id);
 *   3. the organisation already holding this exact token;
 *   4. `callerOrganization`, when an admin's device is verifying it and the
 *      token is bound nowhere yet.
 * A token bound to one organisation is never moved to another (the database
 * refuses), and a purchase tagged for one organisation is never accepted from
 * an admin of another.
 */
export async function syncToken(
  purchaseToken: string,
  callerOrganization?: string
): Promise<SyncResult> {
  const sub = await getSubscription(purchaseToken);
  if (!sub) return { ok: false, reason: 'not_found' };

  const record = toRecord(sub);
  if (!record) {
    return {
      ok: false,
      reason: 'unknown_product',
      detail: `${sub.lineItems?.[0]?.productId} / ${sub.lineItems?.[0]?.offerDetails?.basePlanId}`,
    };
  }

  const db = service();
  const tagged = sub.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  let organizationId: string | null = tagged && UUID.test(tagged) ? tagged : null;

  if (organizationId && callerOrganization && organizationId !== callerOrganization) {
    return { ok: false, reason: 'wrong_organisation' };
  }
  if (!organizationId && sub.linkedPurchaseToken) {
    const { data } = await db.rpc('play_token_owner', { p_token: sub.linkedPurchaseToken });
    organizationId = (data as string | null) ?? null;
  }
  if (!organizationId) {
    const { data } = await db.rpc('play_token_owner', { p_token: purchaseToken });
    organizationId = (data as string | null) ?? null;
  }
  if (!organizationId && callerOrganization) organizationId = callerOrganization;
  if (!organizationId) return { ok: false, reason: 'unbound' };
  if (callerOrganization && organizationId !== callerOrganization) {
    return { ok: false, reason: 'wrong_organisation' };
  }

  const { data: entitlement, error } = await db.rpc('record_play_subscription', {
    p_org: organizationId,
    p_token: purchaseToken,
    ...record,
  });
  if (error) {
    if (error.code === '42501') return { ok: false, reason: 'wrong_organisation' };
    // An account id naming no organisation (deleted since, or never ours).
    if (error.code === '23503') return { ok: false, reason: 'unbound', detail: 'no such organisation' };
    throw new PlayError(`record_play_subscription: ${error.message}`, 500);
  }

  // Access is granted above, THEN Google is told the purchase was processed —
  // Google's own order. Only a paid, active purchase is acknowledged; a
  // pending one never is (its three days start when it completes).
  const grants =
    record.p_play_state === 'SUBSCRIPTION_STATE_ACTIVE' ||
    record.p_play_state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD';
  if (grants && sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING') {
    await acknowledge(record.p_product_id, purchaseToken);
  }

  return { ok: true, organizationId, entitlement };
}
