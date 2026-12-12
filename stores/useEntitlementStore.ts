import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Entitlement } from '../lib/api/entitlement';

/**
 * The last plan the server reported, kept on the device.
 *
 * Only so that a cold start in an exhibition hall with no signal still knows
 * the organisation is paying: React Query's cache is not persisted, and a lock
 * shown to a paying customer is the worst way for this to fail. Never the
 * source of a refusal on its own — see hooks/useEntitlement.ts.
 *
 * `yieldd-` prefix, so sign-out's storage sweep (lib/localData.ts) removes it.
 */
type EntitlementState = {
  last: Entitlement | null;
  /** Whose plan `last` is, so one account's plan never shows for the next. */
  userId: string | null;
  remember: (userId: string, entitlement: Entitlement | null) => void;
  clear: () => void;
};

export const useEntitlementStore = create<EntitlementState>()(
  persist(
    (set) => ({
      last: null,
      userId: null,
      remember: (userId, entitlement) => set({ userId, last: entitlement }),
      clear: () => set({ last: null, userId: null }),
    }),
    {
      name: 'yieldd-entitlement',
      storage: createJSONStorage(() => AsyncStorage),
      version: 1,
    }
  )
);
