import { Platform } from 'react-native';

import { supabase } from './supabase';
import { toEntitlement, type Entitlement } from './api/entitlement';

/**
 * Google Play billing on the device.
 *
 * The device only ever starts a purchase and hands the token to the server.
 * Whether the organisation has paid is decided by play-verify, which asks Google
 * itself (supabase/functions/_shared/play.ts) — never by anything on this side.
 *
 * expo-iap is a native module. It is loaded lazily and only on Android, so the
 * website, iOS and Expo Go (none of which have it) never import it.
 */

/** The one subscription product. Permanent once created in Play Console. */
export const PRODUCT_ID = 'yieldd_pro';
export const PACKAGE_NAME = 'co.yieldd.app';

/** Team sizes sold (decided 2026-12-12). Above 10, a quote. */
export const TEAM_SIZES = [1, 2, 3, 5, 10] as const;
export type TeamSize = (typeof TEAM_SIZES)[number];
export type Cycle = 'yearly' | 'monthly';

/** Base plan id in Play Console. Mirrored in supabase/functions/_shared/play.ts. */
export function basePlanId(cycle: Cycle, seats: TeamSize): string {
  return `${cycle}-${seats}`;
}

type ExpoIap = typeof import('expo-iap');

let iapModule: ExpoIap | null | undefined;
function iap(): ExpoIap | null {
  if (iapModule !== undefined) return iapModule;
  if (Platform.OS !== 'android') return (iapModule = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    iapModule = require('expo-iap') as ExpoIap;
  } catch {
    // Expo Go, or a build made before the module was added.
    iapModule = null;
  }
  return iapModule;
}

let connecting: Promise<boolean> | null = null;
async function connect(): Promise<ExpoIap | null> {
  const mod = iap();
  if (!mod) return null;
  if (!connecting) {
    connecting = mod.initConnection().then(
      () => true,
      (err) => {
        if (__DEV__) console.warn('[billing] initConnection', err);
        connecting = null;
        return false;
      }
    );
  }
  return (await connecting) ? mod : null;
}

/** False on web, iOS, Expo Go, or when Play cannot be reached. */
export async function billingAvailable(): Promise<boolean> {
  return (await connect()) !== null;
}

export type PlanOffer = {
  basePlanId: string;
  cycle: Cycle;
  seats: TeamSize;
  /** Google's own price string, tax included, exactly as Play will charge it. */
  displayPrice: string;
  offerToken: string;
};

/**
 * The plans Play Console actually has on sale, with Google's prices.
 *
 * Empty until the subscription and its base plans exist in Play Console, which
 * cannot happen before a build with billing is uploaded. The paywall says so
 * rather than inventing a price.
 */
export async function loadOffers(): Promise<PlanOffer[]> {
  const mod = await connect();
  if (!mod) return [];
  const products = await mod.fetchProducts({ skus: [PRODUCT_ID], type: 'subs' });
  const product = (products ?? []).find((p) => p.id === PRODUCT_ID) as
    | { subscriptionOffers?: { id: string; basePlanIdAndroid?: string | null; offerTokenAndroid?: string | null; displayPrice: string }[] }
    | undefined;

  const offers: PlanOffer[] = [];
  for (const cycle of ['yearly', 'monthly'] as const) {
    for (const seats of TEAM_SIZES) {
      const id = basePlanId(cycle, seats);
      const candidates = (product?.subscriptionOffers ?? []).filter(
        (o) => o.basePlanIdAndroid === id && o.offerTokenAndroid
      );
      // The base plan itself, not a promotional offer layered on it: its entry
      // carries the base plan's own id.
      const offer = candidates.find((o) => o.id === id) ?? candidates[0];
      if (offer?.offerTokenAndroid) {
        offers.push({ basePlanId: id, cycle, seats, displayPrice: offer.displayPrice, offerToken: offer.offerTokenAndroid });
      }
    }
  }
  return offers;
}

export type HeldPurchase = { purchaseToken: string; basePlanId: string | null; acknowledged: boolean };

/** Yieldd purchases held by the Google account signed in to Play on this phone. */
export async function heldPurchases(): Promise<HeldPurchase[]> {
  const mod = await connect();
  if (!mod) return [];
  const purchases = await mod.getAvailablePurchases();
  return purchases
    .filter((p) => p.productId === PRODUCT_ID && p.purchaseToken && p.purchaseState === 'purchased')
    .map((p) => ({
      purchaseToken: p.purchaseToken!,
      basePlanId: (p as { currentPlanId?: string | null }).currentPlanId ?? null,
      acknowledged: Boolean((p as { isAcknowledgedAndroid?: boolean | null }).isAcknowledgedAndroid),
    }));
}

/**
 * Opens Google's purchase sheet. The outcome arrives through
 * `listenForPurchases`, not this promise.
 *
 * `organizationId` goes on the purchase as Google's obfuscated account id: a
 * UUID, no personal data, 36 of the 64 characters allowed. The server checks
 * it, so a purchase can only ever unlock the organisation it was made for.
 *
 * `replacing` changes the team size of a plan this Google account already
 * holds. Both modes take effect immediately: a bigger team is charged the
 * prorated difference now; a smaller one is credited as extra time. A deferred
 * change would leave the old plan in force until renewal while the admin
 * believes it changed.
 */
export async function startPurchase(input: {
  offer: PlanOffer;
  organizationId: string;
  replacing?: { purchaseToken: string; growing: boolean };
}): Promise<void> {
  const mod = await connect();
  if (!mod) throw new Error('Google Play is not available on this device.');
  await mod.requestPurchase({
    type: 'subs',
    request: {
      google: {
        skus: [PRODUCT_ID],
        subscriptionOffers: [{ sku: PRODUCT_ID, offerToken: input.offer.offerToken }],
        obfuscatedAccountId: input.organizationId,
        ...(input.replacing
          ? {
              purchaseToken: input.replacing.purchaseToken,
              subscriptionProductReplacementParams: {
                oldProductId: PRODUCT_ID,
                replacementMode: input.replacing.growing ? 'charge-prorated-price' : 'with-time-proration',
              },
            }
          : {}),
      },
    },
  });
}

export type VerifyOutcome =
  | { ok: true; entitlement: Entitlement | null }
  | { ok: false; message: string; retryable: boolean };

/**
 * Hands a purchase to the server, which checks it with Google, records it,
 * acknowledges it, and returns the organisation's new plan.
 */
export async function verifyPurchaseToken(purchaseToken: string): Promise<VerifyOutcome> {
  const { data, error } = await supabase.functions.invoke<{ entitlement?: unknown; error?: string }>(
    'play-verify',
    { body: { purchase_token: purchaseToken } }
  );
  if (error) {
    // supabase-js hides the function's own message on .context; read it back.
    let message = "Couldn't confirm the purchase. It will unlock as soon as Google confirms it.";
    let retryable = true;
    try {
      const context = (error as { context?: Response }).context;
      const body = context ? ((await context.json()) as { error?: string; retryable?: boolean }) : null;
      if (body?.error) message = body.error;
      if (typeof body?.retryable === 'boolean') retryable = body.retryable;
    } catch {
      // keep the generic message
    }
    return { ok: false, message, retryable };
  }
  const raw = data?.entitlement;
  return {
    ok: true,
    entitlement: raw ? toEntitlement(raw as Parameters<typeof toEntitlement>[0]) : null,
  };
}

type PurchaseLike = { productId: string; purchaseToken?: string | null; purchaseState: string };

/**
 * Listens for purchases completing (including ones finished while the app was
 * closed, or approved later — a UPI mandate, a family purchase approval).
 * Returns the unsubscribe.
 */
export function listenForPurchases(handlers: {
  onPurchase: (purchase: PurchaseLike, finish: () => Promise<void>) => void;
  onError: (error: { code: string; message: string }) => void;
}): () => void {
  const mod = iap();
  if (!mod) return () => {};
  const updated = mod.purchaseUpdatedListener((purchase) => {
    if (purchase.productId !== PRODUCT_ID) return;
    handlers.onPurchase(purchase, async () => {
      try {
        // The server has already acknowledged it with Google; this clears the
        // device's own queue. A second acknowledgement is harmless, so its
        // failure is not one.
        await mod.finishTransaction({ purchase, isConsumable: false });
      } catch (err) {
        if (__DEV__) console.warn('[billing] finishTransaction', err);
      }
    });
  });
  const failed = mod.purchaseErrorListener((error) => {
    handlers.onError({ code: String(error.code), message: error.message });
  });
  return () => {
    updated.remove();
    failed.remove();
  };
}

/** Google Play's own subscription screen, where a plan is cancelled or its payment fixed. */
export async function openManageSubscription(): Promise<void> {
  const mod = await connect();
  if (mod) {
    try {
      await mod.deepLinkToSubscriptions({ skuAndroid: PRODUCT_ID, packageNameAndroid: PACKAGE_NAME });
      return;
    } catch (err) {
      if (__DEV__) console.warn('[billing] deepLinkToSubscriptions', err);
    }
  }
  const { Linking } = await import('react-native');
  await Linking.openURL(
    `https://play.google.com/store/account/subscriptions?sku=${PRODUCT_ID}&package=${PACKAGE_NAME}`
  );
}
