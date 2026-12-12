import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import { fetchEntitlement, type Entitlement } from '../lib/api/entitlement';
import { queryClient } from '../lib/queryClient';
import { useSessionStore } from '../stores/useSessionStore';
import { useEntitlementStore } from '../stores/useEntitlementStore';

export const ENTITLEMENT_KEY = ['entitlement'] as const;

/** Ask the server again — after leads sync, after a purchase, on return to the app. */
export function refreshEntitlement() {
  return queryClient.invalidateQueries({ queryKey: ENTITLEMENT_KEY });
}

/**
 * The organisation's plan.
 *
 * Three sources, in order: the server's answer from this session, the last
 * answer saved on the device, then nothing. Callers decide what "nothing"
 * means, and the rule everywhere is the same — **never refuse on a guess.**
 * A refusal needs `confirmed`: an answer the server gave in this session.
 * Offline at a stall, with only a remembered "trial_over", the capture goes
 * ahead; the server still refuses to spend money on it, and the lead waits to
 * be read once there is a plan.
 */
export function useEntitlement(): {
  entitlement: Entitlement | null;
  confirmed: boolean;
} {
  const userId = useSessionStore((s) => s.user?.id ?? null);
  const rememberedFor = useEntitlementStore((s) => s.userId);
  const remembered = useEntitlementStore((s) => s.last);

  const query = useQuery({
    queryKey: ENTITLEMENT_KEY,
    queryFn: fetchEntitlement,
    enabled: Boolean(userId),
    staleTime: 30_000,
  });

  useEffect(() => {
    if (userId && query.isSuccess) {
      useEntitlementStore.getState().remember(userId, query.data);
    }
  }, [userId, query.isSuccess, query.data]);

  if (query.isSuccess) return { entitlement: query.data, confirmed: true };
  return {
    entitlement: userId && rememberedFor === userId ? remembered : null,
    confirmed: false,
  };
}

/**
 * Mounted once, in the signed-in layout.
 *
 * - Asks again whenever the app comes back to the foreground, so a rep sees
 *   the plan their admin bought on another phone without restarting.
 * - When card reading reopens (a plan bought, a limit renewed), re-reads the cards and
 *   voice notes this device captured while the plan was closed.
 */
export function useEntitlementSync(onScanReopened: () => void) {
  const { entitlement, confirmed } = useEntitlement();
  // null until the first confirmed answer. The first "open" answer counts as a
  // reopening too: the plan may have been bought before this session began,
  // while captures from a closed spell still wait on this device. The retry
  // only touches items flagged as waiting on the plan, so it is safe to run.
  const couldScan = useRef<boolean | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshEntitlement();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!confirmed || !entitlement) return;
    const open = entitlement.status === 'pro' || entitlement.status === 'trial';
    if (open && couldScan.current !== true) onScanReopened();
    couldScan.current = open;
  }, [confirmed, entitlement, onScanReopened]);
}
