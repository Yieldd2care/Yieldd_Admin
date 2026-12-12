import { router } from 'expo-router';

import type { ProFeatureId } from '../lib/plan';
import { featuresOpen } from '../lib/api/entitlement';
import { useEntitlement } from './useEntitlement';

/**
 * Are the paid features open to this account?
 *
 * Every lock reads this rather than assembling the check itself. Open on a paid
 * plan, at a paid plan's limit, and during the 50-lead trial (which includes
 * every feature). Closed only once the trial is used up with no plan.
 *
 * When nothing is known yet — a first launch offline — it answers open. A lock
 * shown to someone who has paid is the worst version of this feature, and the
 * server still decides what costs money (ai_allowance).
 */
export function useIsPro(): boolean {
  const { entitlement } = useEntitlement();
  return entitlement ? featuresOpen(entitlement) : true;
}

/**
 * What a locked control needs: whether to draw the lock, and what to do when
 * it is pressed.
 *
 * `gate` returns true when the tap should go through. So a call site reads:
 *
 *     onPress={() => { if (gate('roi')) router.push(...) }}
 *
 * which keeps the real destination visible in the screen rather than hidden
 * behind a wrapper, and means a screen can be read to find out where a button
 * goes. When the feature is locked it opens the plans screen, named for the
 * feature, and returns false.
 *
 * The team is the one feature the trial does not include: the trial is for the
 * person who signed up (decided 2026-12-12), and the database refuses an invite
 * past the organisation's seats anyway.
 *
 * Note it never blocks silently. A control that is drawn, tapped, and does
 * nothing is the complaint this whole batch exists to fix.
 */
export function useProGate() {
  const isPro = useIsPro();
  const { entitlement } = useEntitlement();
  const teamLocked = entitlement ? !entitlement.paid : false;

  const lockedFor = (feature: ProFeatureId) => (feature === 'team' ? teamLocked : !isPro);

  const gate = (feature: ProFeatureId): boolean => {
    if (!lockedFor(feature)) return true;
    router.push({ pathname: '/(app)/(modals)/upgrade', params: { feature } });
    return false;
  };

  return { isPro, locked: !isPro, lockedFor, gate };
}
