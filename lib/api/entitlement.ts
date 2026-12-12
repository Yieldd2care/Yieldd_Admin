import { supabase } from '../supabase';

/**
 * The organisation's plan, as the server decides it.
 *
 * Counted on the server, never here: a rep's device can only see that rep's
 * leads (RLS), so any count made on the phone would be a fraction of the
 * organisation's real usage. `my_entitlement()` in
 * supabase/migrations/20261212110000_play_billing_entitlement.sql is the one
 * place the trial and the limits are decided; this only reads its answer.
 */
export type PlanStatus = 'pro' | 'trial' | 'trial_over' | 'limit_reached';

export type Entitlement = {
  /**
   * - trial: under 50 leads, every feature open.
   * - trial_over: 50 leads used and no plan; capture is closed.
   * - pro: a paid (or hand-granted) plan with room left.
   * - limit_reached: paid, but this period's leads are used; card reading
   *   stops, typing a lead in still works.
   */
  status: PlanStatus;
  /** A paid plan (or Pro granted by hand). False during and after the trial. */
  paid: boolean;
  /** Pro granted by hand, with no limit (the demo organisation). */
  unlimited: boolean;
  cardsUsed: number | null;
  cardsAllowed: number | null;
  /** When the paid period ends or renews. */
  periodEnd: string | null;
  cycle: 'annual' | 'monthly' | null;
  /** Google's own state, verbatim, e.g. SUBSCRIPTION_STATE_IN_GRACE_PERIOD. */
  playState: string | null;
  seats: number;
};

type Row = {
  status: PlanStatus;
  paid: boolean;
  unlimited: boolean;
  cards_used: number | null;
  cards_allowed: number | null;
  period_end: string | null;
  cycle: 'annual' | 'monthly' | null;
  play_state: string | null;
  seats: number;
};

export function toEntitlement(row: Row): Entitlement {
  return {
    status: row.status,
    paid: row.paid,
    unlimited: row.unlimited,
    cardsUsed: row.cards_used,
    cardsAllowed: row.cards_allowed,
    periodEnd: row.period_end,
    cycle: row.cycle,
    playState: row.play_state,
    seats: row.seats,
  };
}

/** null when the server has no organisation for this account (not signed in, deactivated). */
export async function fetchEntitlement(): Promise<Entitlement | null> {
  const { data, error } = await supabase.rpc('my_entitlement');
  if (error) throw error;
  return data ? toEntitlement(data as unknown as Row) : null;
}

/** Features open: the trial, a paid plan, and a paid plan at its limit. */
export function featuresOpen(e: Entitlement): boolean {
  return e.status !== 'trial_over';
}

/** Whether a new card can be READ. Typing a lead in is only closed by trial_over. */
export function canScanCards(e: Entitlement): boolean {
  return e.status === 'trial' || e.status === 'pro';
}
