// Called by the app right after a Google Play purchase, and on launch for any
// purchase it holds that the server has not confirmed yet.
//
// The device's word is never taken for it: the token is checked with Google
// (_shared/play.ts), and only an active admin of the organisation the purchase
// was made for can attach it. Returns the organisation's new entitlement, so
// the app can unlock without a second round trip.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { PlayError, syncToken } from '../_shared/play.ts';

// Google can take a moment to know a purchase the device has just completed.
const NOT_FOUND_RETRIES = 3;
const RETRY_DELAY_MS = 1500;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) {
    console.error('project environment is incomplete');
    return jsonResponse({ error: 'Purchases are not configured.' }, 503);
  }

  let body: { purchase_token?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'Expected a JSON body.' }, 400);
  }
  const purchaseToken = body.purchase_token?.trim();
  if (!purchaseToken) return jsonResponse({ error: 'No purchase was given.' }, 400);

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await caller.auth.getUser();
  if (!auth?.user) return jsonResponse({ error: 'Not signed in.' }, 401);

  // Read through the caller's own token: RLS lets them see their own profile.
  const { data: profile } = await caller
    .from('profiles')
    .select('organization_id, role, status')
    .eq('id', auth.user.id)
    .maybeSingle();
  if (!profile || profile.status !== 'active' || profile.role !== 'admin') {
    return jsonResponse({ error: 'Only an admin can buy or change the plan.' }, 403);
  }

  try {
    for (let attempt = 0; ; attempt++) {
      const result = await syncToken(purchaseToken, profile.organization_id);
      if (result.ok) return jsonResponse({ entitlement: result.entitlement });

      if (result.reason === 'not_found' && attempt < NOT_FOUND_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }

      console.error('play-verify', result);
      switch (result.reason) {
        case 'not_found':
          return jsonResponse(
            { error: "Google hasn't confirmed this purchase yet. It will unlock as soon as it does.", retryable: true },
            409
          );
        case 'wrong_organisation':
          return jsonResponse({ error: 'This purchase belongs to a different organisation.' }, 403);
        case 'unknown_product':
          return jsonResponse({ error: 'That is not a Yieldd plan.' }, 400);
        default:
          return jsonResponse({ error: "Couldn't attach this purchase.", retryable: true }, 409);
      }
    }
  } catch (e) {
    console.error('play-verify', e);
    const status = e instanceof PlayError ? e.status : 500;
    return jsonResponse(
      { error: "Couldn't confirm the purchase with Google. Try again in a moment.", retryable: true },
      status >= 500 ? 503 : status
    );
  }
});
