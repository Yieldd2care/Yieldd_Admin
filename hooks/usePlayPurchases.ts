import { useEffect } from 'react';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { heldPurchases, listenForPurchases, verifyPurchaseToken } from '../lib/billing';
import { useSessionStore } from '../stores/useSessionStore';
import { refreshEntitlement } from './useEntitlement';

/**
 * Where a purchase has got to, for the plans screen to show.
 *
 * Not persisted: a purchase in flight when the app dies is picked up again on
 * the next launch by `reconcile()` below, from Google's own list.
 */
type Phase = 'idle' | 'buying' | 'pending' | 'verifying' | 'done' | 'failed';

type PurchaseFlowState = {
  phase: Phase;
  message: string | null;
  set: (phase: Phase, message?: string | null) => void;
};

export const usePurchaseFlowStore = create<PurchaseFlowState>()((set) => ({
  phase: 'idle',
  message: null,
  set: (phase, message = null) => set({ phase, message }),
}));

async function verify(purchaseToken: string, finish?: () => Promise<void>) {
  const flow = usePurchaseFlowStore.getState();
  flow.set('verifying');
  const outcome = await verifyPurchaseToken(purchaseToken);
  if (outcome.ok) {
    if (finish) await finish();
    await refreshEntitlement();
    usePurchaseFlowStore.getState().set('done');
  } else {
    usePurchaseFlowStore.getState().set('failed', outcome.message);
  }
}

/**
 * Anything Google holds for this account that the server has not confirmed:
 * the app was killed between paying and verifying, or a pending payment
 * completed while it was closed. Google refunds an unacknowledged purchase
 * after three days, so this runs on every launch.
 */
async function reconcile() {
  try {
    for (const held of await heldPurchases()) {
      if (!held.acknowledged) await verify(held.purchaseToken);
    }
  } catch (err) {
    if (__DEV__) console.warn('[billing] reconcile', err);
  }
}

/** Mounted once, in the signed-in layout. Only an admin's Android device buys. */
export function usePlayPurchases() {
  const isAdmin = useSessionStore((s) => s.user?.role === 'admin');

  useEffect(() => {
    if (Platform.OS !== 'android' || !isAdmin) return;

    const stop = listenForPurchases({
      onPurchase: (purchase, finish) => {
        if (!purchase.purchaseToken) return;
        if (purchase.purchaseState === 'pending') {
          // A UPI mandate or a bank's approval in progress. Nothing is granted
          // or acknowledged until Google says it is paid.
          usePurchaseFlowStore
            .getState()
            .set('pending', 'Waiting for your payment to complete. Your plan starts as soon as it does.');
          return;
        }
        if (purchase.purchaseState === 'purchased') void verify(purchase.purchaseToken, finish);
      },
      onError: (error) => {
        if (error.code === 'user-cancelled') {
          usePurchaseFlowStore.getState().set('idle');
          return;
        }
        usePurchaseFlowStore
          .getState()
          .set('failed', error.message || "The purchase didn't go through. No money was taken.");
      },
    });

    void reconcile();
    return stop;
  }, [isAdmin]);
}

/** "Restore purchases": verify whatever this Google account holds. */
export async function restorePurchases(): Promise<number> {
  const held = await heldPurchases();
  for (const purchase of held) await verify(purchase.purchaseToken);
  return held.length;
}
