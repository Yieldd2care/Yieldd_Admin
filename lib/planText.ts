import type { Entitlement } from './api/entitlement';

/**
 * How the plan is described to a person, in one place.
 *
 * The profile card, the plans screen and the capture block all say what the
 * plan is; three wordings of the same state is how a customer ends up reading
 * "12 of 50" on one screen and "38 left" on the next. Pure, so it can be read
 * against the server's rules (org_entitlement) in one sitting.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 12 Dec 2027. Built by hand: Hermes' Intl is not something to rely on for this. */
export function formatPlanDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** 12,500 → "12,500"; 125000 → "1,25,000" (Indian grouping). */
export function formatCount(n: number): string {
  const s = String(Math.round(Math.abs(n)));
  if (s.length <= 3) return (n < 0 ? '-' : '') + s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (n < 0 ? '-' : '') + `${rest},${last3}`;
}

function usersLabel(seats: number) {
  return `${seats} ${seats === 1 ? 'user' : 'users'}`;
}

export type PlanDescription = {
  title: string;
  detail: string;
  /** The one thing to do about it, if anything. */
  action: 'upgrade' | 'manage' | 'add_users' | 'fix_payment' | null;
  /** Something is wrong or closed (drawn with attention, not alarm). */
  attention: boolean;
  /**
   * The free trial only: how much of it is used, 0 to 1, drawn as a bar under
   * the detail line. Undefined for every paid state.
   */
  trialUsed?: number;
};

export function describePlan(e: Entitlement): PlanDescription {
  const used = e.cardsUsed ?? 0;
  const allowed = e.cardsAllowed ?? 0;
  const period = e.cycle === 'monthly' ? 'this month' : 'this year';

  if (e.status === 'trial') {
    // Counted down, as decided 2026-12-13: what is LEFT is what a person plans
    // around, and the bar shows the used part.
    const left = Math.max(allowed - used, 0);
    return {
      title: 'Free trial',
      detail: `${formatCount(left)} of ${formatCount(allowed)} free leads left`,
      action: 'upgrade',
      attention: false,
      trialUsed: allowed > 0 ? Math.min(used / allowed, 1) : 0,
    };
  }

  if (e.status === 'trial_over') {
    return {
      title: 'Free trial used',
      detail: `All ${formatCount(allowed)} free leads are used. Upgrade to keep capturing.`,
      action: 'upgrade',
      attention: true,
      trialUsed: 1,
    };
  }

  if (e.unlimited) {
    return { title: 'Pro', detail: usersLabel(e.seats), action: null, attention: false };
  }

  const ends = formatPlanDate(e.periodEnd);

  if (e.playState === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD') {
    return {
      title: `Pro · ${usersLabel(e.seats)}`,
      detail: 'Google Play could not take the last payment. Update it to keep your plan.',
      action: 'fix_payment',
      attention: true,
    };
  }

  if (e.status === 'limit_reached') {
    return {
      title: `Pro · ${usersLabel(e.seats)}`,
      detail: `All ${formatCount(allowed)} leads ${period} are used. Card reading starts again ${ends ? `on ${ends}` : 'at renewal'}, or add users.`,
      action: 'add_users',
      attention: true,
    };
  }

  return {
    title: `Pro · ${usersLabel(e.seats)}`,
    detail: `${formatCount(used)} of ${formatCount(allowed)} leads ${period}${
      ends
        ? e.playState === 'SUBSCRIPTION_STATE_CANCELED'
          ? ` · ends ${ends}`
          : ` · renews ${ends}`
        : ''
    }`,
    action: 'manage',
    attention: false,
  };
}
