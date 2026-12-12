// "May this caller spend money on AI right now?" — asked by every function that
// calls a paid provider, before it calls it.
//
// The rule itself lives in the database (ai_allowance() in
// supabase/migrations/20261212110000_play_billing_entitlement.sql), not here:
// it is asked through the CALLER's token, so it answers for their organisation
// and nobody else's. This file only turns the answer into a reply, and records
// the use once the provider has actually been paid for it.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { jsonResponse } from './cors.ts';

export type AiKind = 'card_scan_lead' | 'card_scan_profile' | 'transcription' | 'company_summary';

type Allowance = {
  allowed: boolean;
  reason: string | null;
  organization_id?: string;
  profile_id?: string;
};

/** What the app shows. `reason` is what it branches on. */
const REFUSALS: Record<string, string> = {
  trial_over: 'Your 50 free leads are used. Upgrade to keep capturing.',
  limit_reached:
    "Your plan's lead limit for this period is used. Card reading starts again when the plan renews, or when you add users.",
  profile_limit: "You've read your own card five times this month. Type the details in instead.",
};

export type Grant = { organizationId: string; profileId: string };

/**
 * Returns the grant, or the Response to send instead.
 *
 * 402 for a plan refusal, so the app can tell "pay" from "broken". Always
 * `retryable: false`: trying again changes nothing until the plan does.
 */
export async function askAllowance(req: Request, kind: AiKind): Promise<Grant | Response> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) {
    console.error('project environment is incomplete');
    return jsonResponse({ error: 'This feature is not configured.' }, 503);
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });

  // getUser() checks the token with the auth server. The anon key is itself a
  // valid JWT, so the platform's JWT check alone let anyone holding it in.
  const { data: auth } = await caller.auth.getUser();
  if (!auth?.user) return jsonResponse({ error: 'Not signed in.' }, 401);

  const { data, error } = await caller.rpc('ai_allowance', { p_kind: kind });
  if (error || !data) {
    console.error('ai_allowance', error);
    // Closed, not open: an unanswered question is not permission to spend.
    return jsonResponse({ error: 'Could not check your plan. Try again.', retryable: true }, 503);
  }

  const allowance = data as Allowance;
  if (!allowance.allowed) {
    const reason = allowance.reason ?? 'not_allowed';
    if (reason === 'not_signed_in') return jsonResponse({ error: 'Not signed in.' }, 401);
    return jsonResponse(
      { error: REFUSALS[reason] ?? 'Your plan does not include this.', reason, retryable: false },
      402
    );
  }

  return { organizationId: allowance.organization_id!, profileId: allowance.profile_id! };
}

/**
 * Records one billed call. Called only after the provider answered, so a call
 * that failed never counts against anybody. Never throws: losing one usage row
 * is better than failing a read the customer has already been served.
 */
export async function recordUse(grant: Grant, kind: AiKind): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return;
  try {
    const service = createClient(supabaseUrl, serviceKey);
    const { error } = await service.from('ai_usage').insert({
      organization_id: grant.organizationId,
      profile_id: grant.profileId,
      kind,
    });
    if (error) console.error('ai_usage insert', error);
  } catch (e) {
    console.error('ai_usage insert', e);
  }
}
