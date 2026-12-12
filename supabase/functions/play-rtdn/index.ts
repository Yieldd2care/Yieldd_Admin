// Google Play's real-time developer notifications, pushed by Cloud Pub/Sub:
// renewals, cancellations, grace, hold, expiry, refunds.
//
// Deployed with --no-verify-jwt: Pub/Sub cannot send a Supabase token. It is
// authenticated instead by a shared secret in the push URL
// (…/play-rtdn?token=<PLAY_RTDN_TOKEN>). A forged message could only ever cause
// a re-read, because the notification is never trusted — Google tells us that
// itself: "These notifications tell you only that the purchase state changed."
// Every one ends in a fresh subscriptionsv2.get (_shared/play.ts).
//
// Reply 2xx to everything that retrying cannot fix (tests, other apps, tokens
// not ours yet), or Pub/Sub redelivers it for days. Reply 5xx only when Google
// or the database was briefly unavailable, so it is redelivered.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { PACKAGE_NAME, PlayError, syncToken } from '../_shared/play.ts';

function ok(detail: string) {
  return new Response(JSON.stringify({ ok: true, detail }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Same length and every byte compared, so the secret cannot be timed out. */
function sameSecret(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

type DeveloperNotification = {
  packageName?: string;
  subscriptionNotification?: { notificationType?: number; purchaseToken?: string };
  voidedPurchaseNotification?: { purchaseToken?: string; productType?: number };
  testNotification?: unknown;
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const expected = Deno.env.get('PLAY_RTDN_TOKEN');
  const given = new URL(req.url).searchParams.get('token') ?? '';
  if (!expected || !sameSecret(given, expected)) return new Response('Forbidden', { status: 403 });

  let envelope: { message?: { data?: string; messageId?: string; message_id?: string } };
  try {
    envelope = await req.json();
  } catch {
    return ok('not json');
  }
  const messageId = envelope.message?.messageId ?? envelope.message?.message_id ?? '';
  let note: DeveloperNotification;
  try {
    note = JSON.parse(atob(envelope.message?.data ?? ''));
  } catch {
    return ok('undecodable');
  }

  if (note.packageName !== PACKAGE_NAME) return ok('other package');
  if (note.testNotification) return ok('test notification');

  // A refunded subscription is re-read like any change: Google's own state
  // for it is what ends access.
  const purchaseToken =
    note.subscriptionNotification?.purchaseToken ??
    (note.voidedPurchaseNotification?.productType === 1
      ? note.voidedPurchaseNotification.purchaseToken
      : undefined);
  if (!purchaseToken) return ok('nothing to sync');

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // Pub/Sub delivers at least once. A message already processed is not
  // re-processed; one that arrived but could not be bound is tried again.
  if (messageId) {
    const { data: seen } = await db
      .from('play_notifications')
      .select('processed')
      .eq('message_id', messageId)
      .maybeSingle();
    if (seen?.processed) return ok('duplicate');
    if (!seen) {
      await db.from('play_notifications').insert({
        message_id: messageId,
        purchase_token: purchaseToken,
        notification_type: note.subscriptionNotification?.notificationType ?? null,
      });
    }
  }

  try {
    const result = await syncToken(purchaseToken);
    if (result.ok) {
      if (messageId) {
        await db.from('play_notifications').update({ processed: true }).eq('message_id', messageId);
      }
      return ok('synced');
    }
    // `unbound`: a purchase with no account id that no organisation holds yet.
    // It stays unprocessed; play-verify binds it when the admin's app checks in.
    console.warn('play-rtdn', result);
    return ok(result.reason);
  } catch (e) {
    console.error('play-rtdn', e);
    const transient = !(e instanceof PlayError) || e.status >= 500;
    return transient ? new Response('Retry', { status: 503 }) : ok('permanent failure');
  }
});
