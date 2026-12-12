/**
 * The paid features, and how to name them to the person who tapped one.
 *
 * One catalogue rather than a sentence written at each lock: the wording has to
 * agree across screens — a rep who meets the same lock in two places and reads
 * two different explanations concludes the app is guessing. The plans screen
 * (app/(app)/(modals)/upgrade.tsx) titles itself from this when a lock opens it.
 *
 * The plan model (decided 2026-12-12, sold through Google Play billing): a free
 * trial of the organisation's first 50 leads with every feature for the person
 * who signed up, then a paid plan per user. So these locks are only ever drawn
 * once the trial is used up with no plan — and `team` also while on the trial,
 * which is for one person. Whether a lock applies is decided by hooks/usePlan.ts
 * from the server's answer (my_entitlement); this file only names things.
 *
 * Deliberately NOT in here: a price. Prices are Google Play's own strings for
 * the buyer's account, read live on the plans screen, so the figure shown is
 * the figure charged.
 */

export type ProFeatureId =
  | 'follow-ups'
  | 'roi'
  | 'team'
  | 'custom-fields'
  | 'event-templates'
  | 'lead-status'
  | 'reassign';

export type ProFeature = {
  /** Used as the sheet's heading, so it names the thing, not the screen. */
  title: string;
  /** What it does, for someone who has never had it. One sentence. */
  what: string;
};

/**
 * Excel export is deliberately absent: the terms published on the website
 * promise it at any time, on any plan (PENDING 27g: export stays free).
 *
 * The organisation-wide WhatsApp and email templates in Settings are also
 * absent: one-click WhatsApp and email are open to everyone, *per-event*
 * templates are the paid feature.
 */
export const PRO_FEATURES: Record<ProFeatureId, ProFeature> = {
  'follow-ups': {
    title: 'Follow-ups',
    what: 'Set a date to chase a lead, and get a list each morning of who is due today.',
  },
  roi: {
    title: 'Event ROI',
    what: 'Put in what the stand cost and see your cost per lead and the value won against it.',
  },
  team: {
    title: 'Your team',
    what: 'Invite colleagues, give them roles, and see who captured what. The free trial is for one person.',
  },
  'custom-fields': {
    title: 'Custom fields',
    what: 'Add your own questions to the capture form, so every lead is asked the same thing.',
  },
  'event-templates': {
    title: 'Templates for this event',
    what: 'Write a different WhatsApp and email message for each event you exhibit at.',
  },
  'lead-status': {
    title: 'Lead status and deal value',
    what: 'Move a lead through qualified, won and lost, and record what the deal was worth.',
  },
  reassign: {
    title: 'Reassigning leads',
    what: 'Hand a lead to a colleague without re-typing it.',
  },
};

export const PRO_CONTACT_EMAIL = 'care@yieldd.co';

export function proFeature(id: string | undefined): ProFeature | null {
  if (!id) return null;
  return PRO_FEATURES[id as ProFeatureId] ?? null;
}
