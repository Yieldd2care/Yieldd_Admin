/**
 * The plan model, run for real against the LIVE database and the deployed
 * Edge Functions.
 *
 *   node --env-file=.env scripts/verify-entitlement.mjs
 *
 * Decided 2026-12-12: a free trial of the organisation's first 50 leads with
 * every feature, for one person; after it, no new captures without a plan;
 * paid plans per user through Google Play with a lead limit per period.
 * The rules live in supabase/migrations/20261212110000_play_billing_entitlement.sql;
 * this checks them through the doors the app actually uses — a signed-in
 * user's own client, and the functions over HTTP.
 *
 * It never spends money on AI: every call to extract-card,
 * transcribe-voice-note and summarise-company is made AFTER the trial is used
 * up, where the refusal comes before the provider is called. A pass therefore
 * also proves the refusal is in the right place.
 *
 * SAFETY: every account it touches is created here, as
 * `enttest-<tag>-<timestamp>@yieldd-test.local`, and removed at the end. Real
 * accounts are asserted untouched. Needs SUPABASE_ACCESS_TOKEN and
 * PLAY_RTDN_TOKEN in .env. Safe to re-run.
 */
import { createClient } from '@supabase/supabase-js';

const URL_ = process.env.EXPO_PUBLIC_SUPABASE_URL;
const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const RTDN = process.env.PLAY_RTDN_TOKEN;
const REF = 'azpanagwuskruelbwtvb';

let failed = 0;
const eq = (name, actual, expected) => {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  if (!pass) failed++;
  console.log(
    `${pass ? 'PASS' : 'FAIL'}  ${name}` +
      (pass ? '' : `\n        got  ${JSON.stringify(actual)}\n        want ${JSON.stringify(expected)}`)
  );
};
const ok = (name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond || !detail ? '' : `\n        ${detail}`}`);
};

async function adminSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text}`);
  return JSON.parse(text);
}

const client = () =>
  createClient(URL_, ANON, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

const stamp = Date.now();
const password = `Test-${stamp}-aA1!`;
const mk = (tag) => `enttest-${tag}-${stamp}@yieldd-test.local`;

async function signUp(tag, extra = {}) {
  const c = client();
  const { data, error } = await c.auth.signUp({
    email: mk(tag),
    password,
    options: { data: { full_name: `Ent ${tag}`, ...extra } },
  });
  if (error) throw new Error(`signup ${tag}: ${error.message}`);
  return { client: c, id: data.user.id, token: data.session?.access_token };
}

/** A function call over plain HTTP, so the status code is ours to read. */
async function callFunction(name, body, bearer) {
  const res = await fetch(`${URL_}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${bearer ?? ANON}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    // some replies are plain text
  }
  return { status: res.status, body: json };
}

const countOf = async (sql) => Number((await adminSql(sql))[0].n);
const isoDay = (d) => d.toISOString().slice(0, 10);

const realUsersBefore = await countOf(
  `select count(*)::int as n from auth.users where email not like 'enttest-%@yieldd-test.local';`
);

try {
  // =======================================================================
  console.log('\n--- Doors that must be shut to anyone not signed in ---');
  for (const fn of ['extract-card', 'summarise-company', 'play-verify']) {
    const r = await callFunction(fn, { image_base64: 'aGVsbG8=', website: 'https://example.com', purchase_token: 'x' });
    eq(`${fn} with only the public key → 401`, r.status, 401);
  }
  // Its first check is RLS on the note itself, so an anonymous caller is told
  // the note does not exist (404) before anything is spent.
  const anonTranscribe = await callFunction('transcribe-voice-note', { voice_note_id: '00000000-0000-0000-0000-000000000000' });
  ok('transcribe-voice-note with only the public key is refused (401/404)',
    [401, 404].includes(anonTranscribe.status), `got ${anonTranscribe.status}`);
  eq('play-rtdn without its secret → 403', (await callFunction('play-rtdn', {}, ANON)).status, 403);

  // =======================================================================
  console.log('\n--- A new organisation starts on the trial ---');
  const owner = await signUp('owner', {
    company_name: `Ent Co ${stamp}`,
    phone: `+9198${String(stamp).slice(-8)}`,
  });
  const { data: ownerProfile } = await owner.client
    .from('profiles')
    .select('organization_id')
    .eq('id', owner.id)
    .single();
  const org = ownerProfile.organization_id;

  let { data: ent } = await owner.client.rpc('my_entitlement');
  eq('status trial, 0 of 50 used', [ent.status, ent.cards_used, ent.cards_allowed, ent.paid], ['trial', 0, 50, false]);
  eq('features are open during the trial', (await owner.client.rpc('is_pro_user')).data, true);

  const { error: orgEntErr } = await owner.client.rpc('org_entitlement', { p_org: org });
  ok("a user cannot read any organisation's usage by id", Boolean(orgEntErr));

  const { error: inviteErr } = await owner.client.from('invites').insert({
    organization_id: org,
    invited_by: owner.id,
    email: mk('invitee'),
    role: 'rep',
  });
  ok('the trial is for one person: an invite is refused', inviteErr?.code === '54000', inviteErr?.message);

  const { data: event, error: eventErr } = await owner.client
    .from('events')
    .insert({
      organization_id: org,
      created_by: owner.id,
      name: 'Ent Expo',
      city: 'Surat',
      start_date: isoDay(new Date()),
      end_date: isoDay(new Date()),
      timezone: 'Asia/Kolkata',
    })
    .select()
    .single();
  ok('an event can be created during the trial', !eventErr, eventErr?.message);

  // =======================================================================
  console.log('\n--- The 50th lead ends the trial ---');
  const rows = (n, from) =>
    Array.from({ length: n }, (_, i) => ({
      organization_id: org,
      event_id: event.id,
      captured_by: owner.id,
      full_name: `Ent lead ${from + i}`,
    }));
  const { error: firstErr } = await owner.client.from('leads').insert(rows(49, 1));
  ok('49 leads save through RLS', !firstErr, firstErr?.message);
  ({ data: ent } = await owner.client.rpc('my_entitlement'));
  eq('49 used, still on the trial', [ent.status, ent.cards_used], ['trial', 49]);

  const { data: lastLead, error: lastErr } = await owner.client.from('leads').insert(rows(1, 50)).select().single();
  ok('the 50th lead saves', !lastErr, lastErr?.message);
  ({ data: ent } = await owner.client.rpc('my_entitlement'));
  eq('50 used: trial_over', [ent.status, ent.cards_used], ['trial_over', 50]);
  eq('features close after the trial', (await owner.client.rpc('is_pro_user')).data, false);
  eq('the microphone pre-check says no', (await owner.client.rpc('can_use_ai')).data, false);

  const { error: afterErr } = await owner.client.from('leads').insert(rows(1, 51));
  ok('a lead captured offline before the block still saves (never stranded)', !afterErr, afterErr?.message);

  // =======================================================================
  console.log('\n--- After the trial, money is refused before it is spent ---');
  const scan = await callFunction('extract-card', { image_base64: 'aGVsbG8=', mime_type: 'image/jpeg' }, owner.token);
  eq('extract-card (a lead) → 402 trial_over', [scan.status, scan.body?.reason, scan.body?.retryable], [402, 'trial_over', false]);

  const { data: profileAllow } = await owner.client.rpc('ai_allowance', { p_kind: 'card_scan_profile' });
  eq('reading your own card is still allowed', profileAllow.allowed, true);
  await adminSql(
    `insert into public.ai_usage (organization_id, profile_id, kind)
     select '${org}', '${owner.id}', 'card_scan_profile' from generate_series(1, 5);`
  );
  const { data: profileCapped } = await owner.client.rpc('ai_allowance', { p_kind: 'card_scan_profile' });
  eq('...but capped at five a month', [profileCapped.allowed, profileCapped.reason], [false, 'profile_limit']);

  const { data: note, error: noteErr } = await owner.client
    .from('voice_notes')
    .insert({ lead_id: lastLead.id, recorded_by: owner.id, audio_path: `${org}/enttest.m4a`, duration_seconds: 3 })
    .select()
    .single();
  ok('a voice note recorded during the trial still uploads after it', !noteErr, noteErr?.message);
  const tr = await callFunction('transcribe-voice-note', { voice_note_id: note?.id }, owner.token);
  eq('transcribe-voice-note → 402 trial_over', [tr.status, tr.body?.reason], [402, 'trial_over']);
  const [{ s: noteState }] = await adminSql(`select transcription_status::text as s from public.voice_notes where id = '${note?.id}';`);
  eq('...and the note stays pending, to be transcribed after purchase', noteState, 'pending');

  const sum = await callFunction(
    'summarise-company',
    { website: `https://enttest-${stamp}.yieldd.co`, company_name: 'Ent' },
    owner.token
  );
  ok('summarise-company refuses a new summary (402), or the site is unusable (400)',
    sum.status === 402 || sum.status === 400, `got ${sum.status} ${JSON.stringify(sum.body)}`);

  await adminSql(`delete from public.leads where organization_id = '${org}' and full_name like 'Ent lead 1_';`);
  ({ data: ent } = await owner.client.rpc('my_entitlement'));
  eq('deleting leads does not refill the trial', ent.status, 'trial_over');

  // =======================================================================
  console.log('\n--- A Play purchase (recorded as play-verify would) ---');
  await adminSql(
    `select public.record_play_subscription('${org}', 'enttest-tok-${stamp}', 'yieldd_pro', 'yearly-2',
       'SUBSCRIPTION_STATE_ACTIVE', 2, 'annual', now(), now() + interval '1 year', 1399800, 'INR', true,
       null, 'GPA.enttest.${stamp}');`
  );
  ({ data: ent } = await owner.client.rpc('my_entitlement'));
  eq('paid: 2 users, 5,000 leads a year', [ent.status, ent.paid, ent.seats, ent.cards_allowed, ent.cycle], ['pro', true, 2, 5000, 'annual']);
  eq('features open again', (await owner.client.rpc('is_pro_user')).data, true);
  const [{ tier, bought }] = await adminSql(`select plan_tier::text as tier, seats_purchased as bought from public.organizations where id = '${org}';`);
  eq('organisation row follows: pro, one extra seat', [tier, bought], ['pro', 1]);
  const { error: invite2Err } = await owner.client.from('invites').insert({
    organization_id: org,
    invited_by: owner.id,
    email: mk('invitee'),
    role: 'rep',
  });
  ok('now one invite fits', !invite2Err, invite2Err?.message);

  // =======================================================================
  console.log('\n--- Google Play endpoints ---');
  const pv = await callFunction('play-verify', { purchase_token: 'not-a-real-token' }, owner.token);
  ok('play-verify as the admin reaches Google (503 until the Play key is set, then 409 for a fake token)',
    pv.status === 503 || pv.status === 409, `got ${pv.status} ${JSON.stringify(pv.body)}`);
  if (RTDN) {
    const data = Buffer.from(JSON.stringify({ packageName: 'co.yieldd.app', testNotification: { version: '1.0' } })).toString('base64');
    const r = await fetch(`${URL_}/functions/v1/play-rtdn?token=${RTDN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: { messageId: `enttest-${stamp}`, data } }),
    });
    eq("play-rtdn accepts Google's test notification", r.status, 200);
  } else {
    console.log('SKIP  play-rtdn — PLAY_RTDN_TOKEN is not in .env');
  }

  // =======================================================================
  console.log('\n--- Safety ---');
  eq(
    'every real account is untouched',
    await countOf(`select count(*)::int as n from auth.users where email not like 'enttest-%@yieldd-test.local';`),
    realUsersBefore
  );
} catch (err) {
  failed++;
  console.log(`FAIL  threw — ${err.message}`);
} finally {
  try {
    await adminSql(`
      do $$
      declare r record;
      begin
        for r in select id, organization_id from public.profiles
                 where email like 'enttest-%@yieldd-test.local' loop
          delete from public.voice_notes where lead_id in (select id from public.leads where organization_id = r.organization_id);
          delete from public.lead_activity where lead_id in (select id from public.leads where organization_id = r.organization_id);
          delete from public.leads where organization_id = r.organization_id;
          delete from public.invites where organization_id = r.organization_id;
          delete from public.message_templates where organization_id = r.organization_id;
          delete from public.event_members where event_id in (select id from public.events where organization_id = r.organization_id);
          delete from public.events where organization_id = r.organization_id;
          delete from public.profiles where organization_id = r.organization_id;
          delete from public.organizations where id = r.organization_id;
        end loop;
        delete from auth.users where email like 'enttest-%@yieldd-test.local';
        delete from public.play_notifications where message_id like 'enttest-%';
      end $$;
    `);
    const [state] = await adminSql(
      `select (select count(*) from auth.users where email like 'enttest-%') as leftover_users,
              (select count(*) from public.subscriptions where provider_subscription_id like 'enttest-%') as leftover_subs,
              (select count(*) from public.payments where provider_payment_id like 'GPA.enttest.%') as leftover_payments;`
    );
    console.log('\ncleaned up →', JSON.stringify(state));
  } catch (e) {
    console.log('\nCLEANUP FAILED — check for enttest- accounts:', e.message);
  }
}

console.log(failed ? `\n${failed} failed` : '\nall checks passed');
process.exitCode = failed ? 1 : 0;
