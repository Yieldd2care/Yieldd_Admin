-- Google Play billing and the new plan model (decided 2026-12-12).
--
--   Free trial   the organisation's first 50 leads, every feature, one person.
--                Every saved lead counts, scanned or typed.
--   After it     no new captures until an admin buys a plan. Saved leads stay
--                readable and exportable.
--   Paid         per-user Play subscription, monthly or yearly. Limits per
--                user: 2,500 leads a year (yearly), 400 a month (monthly),
--                pooled across the organisation. At the limit, card reading
--                stops; typing a lead in still works.
--
-- The numbers above live in org_entitlement() and nowhere else on the server.
-- public/terms.html states them to customers; change both together.
--
-- What this replaces: Free used to mean "1 active event, 3 voice notes", with
-- the voice-note limit inside the voice_notes INSERT policy. That policy is
-- what made sync throw away a recording the rep had already made
-- (stores/useLeadsStore.ts, the 'limit' branch). Nothing that reaches the
-- device is refused on upload any more: leads and voice notes always insert,
-- and the money is protected where it is spent — the AI Edge Functions ask
-- ai_allowance() first.

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

-- When the current paid period ends. Display only: entitlement is computed
-- from `subscriptions`, so a missed expiry notification cannot leave anyone on
-- Pro for free. Null for a plan granted by hand (the demo organisation).
alter table public.organizations
  add column if not exists plan_expires_at timestamptz;

alter table public.subscriptions
  add column if not exists product_id text,
  add column if not exists base_plan_id text,
  -- Google's own state string, verbatim (SUBSCRIPTION_STATE_ACTIVE, …). The
  -- coarse `status` enum cannot tell grace from hold, which matters for access.
  add column if not exists play_state text,
  add column if not exists linked_purchase_token text,
  -- A team-size change issues a NEW purchase token that links back to the old
  -- one. The old row is kept for the record and marked replaced, so it can
  -- never be the one that decides access.
  add column if not exists replaced boolean not null default false;

-- One Play purchase token can belong to one organisation, once. NULLs stay
-- distinct, so rows from any other provider are unaffected.
alter table public.subscriptions
  add constraint subscriptions_provider_token_key unique (provider, provider_subscription_id);

-- ---------------------------------------------------------------------------
-- 2. Usage: what the trial and the limits count
-- ---------------------------------------------------------------------------

-- One row per lead ever saved. Written by a trigger, stamped with the
-- server's clock (leads.created_at is set by the device, so it could be
-- backdated), and never deleted with the lead — deleting leads must not
-- refill a trial. No foreign key to leads for exactly that reason.
create table public.lead_usage (
  lead_id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index lead_usage_org_time on public.lead_usage (organization_id, created_at);
alter table public.lead_usage enable row level security;
revoke all on public.lead_usage from public, anon, authenticated;

-- One row per billed AI call, written by the Edge Functions after the provider
-- answered. Card reads count towards the limits as well as leads (whichever is
-- higher), so reading cards without saving them is not a way round the trial.
create table public.ai_usage (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('card_scan_lead', 'card_scan_profile', 'transcription', 'company_summary')),
  created_at timestamptz not null default now()
);
create index ai_usage_org_kind_time on public.ai_usage (organization_id, kind, created_at);
create index ai_usage_profile_kind_time on public.ai_usage (profile_id, kind, created_at);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from public, anon, authenticated;

create or replace function public.record_lead_usage()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.lead_usage (lead_id, organization_id, profile_id)
  values (new.id, new.organization_id, new.captured_by)
  on conflict (lead_id) do nothing;
  return null;
end;
$$;
revoke execute on function public.record_lead_usage() from public, anon, authenticated;

-- AFTER INSERT, so a replayed insert that hits the primary key (the outbox
-- treats 23505 as success) aborts before this fires and counts nothing.
create trigger trg_leads_record_usage
  after insert on public.leads
  for each row execute function public.record_lead_usage();

-- Backfill from the leads that already exist, with their original dates.
-- Exception: an organisation on the old Free plan that already holds more than
-- 50 leads signed up under "Free: 100 leads". Counting its history would lock
-- it out the moment this commits, so it starts its 50 from today instead.
insert into public.lead_usage (lead_id, organization_id, profile_id, created_at)
select l.id, l.organization_id, l.captured_by, l.created_at
  from public.leads l
  join public.organizations o on o.id = l.organization_id
 where not (
   o.plan_tier = 'free'
   and (select count(*) from public.leads x where x.organization_id = o.id) > 50
 )
on conflict (lead_id) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Google Play bookkeeping
-- ---------------------------------------------------------------------------

-- Real-time developer notifications, deduplicated by Pub/Sub message id. A
-- token that cannot be tied to an organisation yet (no account id on the
-- purchase) waits here until the admin's device verifies it.
create table public.play_notifications (
  message_id text primary key,
  purchase_token text,
  notification_type int,
  received_at timestamptz not null default now(),
  processed boolean not null default false
);
alter table public.play_notifications enable row level security;
revoke all on public.play_notifications from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Entitlement — the one place the plan is decided
-- ---------------------------------------------------------------------------

-- The subscription that currently grants access, if any. Grace and a cancelled
-- plan still inside its paid period both keep access; hold, pause, pending and
-- expired do not.
create or replace function public.entitled_play_subscription(p_org uuid)
returns public.subscriptions
language sql
stable
security definer
set search_path = public
as $$
  select s.*
    from public.subscriptions s
   where s.organization_id = p_org
     and s.provider = 'google_play'
     and not s.replaced
     and s.play_state in ('SUBSCRIPTION_STATE_ACTIVE',
                          'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
                          'SUBSCRIPTION_STATE_CANCELED')
     and s.current_period_end > now()
   order by s.current_period_end desc
   limit 1;
$$;
revoke execute on function public.entitled_play_subscription(uuid) from public, anon, authenticated;

create or replace function public.org_entitlement(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c_trial    constant int := 50;    -- leads, for the whole organisation
  c_yearly   constant int := 2500;  -- leads per user per year
  c_monthly  constant int := 400;   -- leads per user per month
  v_org      record;
  v_has_play boolean;
  v_sub      public.subscriptions;
  v_leads    int;
  v_scans    int;
  v_used     int;
  v_allowed  int;
begin
  select id, plan_tier, seats_included, seats_purchased
    into v_org
    from public.organizations
   where id = p_org;
  if not found then
    return null;
  end if;

  select exists (
    select 1 from public.subscriptions
     where organization_id = p_org and provider = 'google_play'
  ) into v_has_play;

  -- Pro granted by hand, with no Play purchase behind it (the demo
  -- organisation). The only route to unlimited. A Play row never is one.
  if v_org.plan_tier = 'pro' and not v_has_play then
    return jsonb_build_object(
      'status', 'pro', 'paid', true, 'unlimited', true,
      'cards_used', null, 'cards_allowed', null,
      'period_end', null, 'cycle', null, 'play_state', null,
      'seats', v_org.seats_included + v_org.seats_purchased);
  end if;

  v_sub := public.entitled_play_subscription(p_org);

  if v_sub.id is not null then
    v_allowed := v_sub.seats
      * case when v_sub.billing_cycle::text = 'monthly' then c_monthly else c_yearly end;
    select count(*) into v_leads from public.lead_usage
     where organization_id = p_org and created_at >= v_sub.current_period_start;
    select count(*) into v_scans from public.ai_usage
     where organization_id = p_org and kind = 'card_scan_lead'
       and created_at >= v_sub.current_period_start;
    v_used := greatest(v_leads, v_scans);
    return jsonb_build_object(
      'status', case when v_used >= v_allowed then 'limit_reached' else 'pro' end,
      'paid', true, 'unlimited', false,
      'cards_used', v_used, 'cards_allowed', v_allowed,
      'period_end', v_sub.current_period_end,
      'cycle', v_sub.billing_cycle::text,
      'play_state', v_sub.play_state,
      'seats', v_sub.seats);
  end if;

  -- No paid plan: the trial, counted over the organisation's whole life.
  select count(*) into v_leads from public.lead_usage where organization_id = p_org;
  select count(*) into v_scans from public.ai_usage
   where organization_id = p_org and kind = 'card_scan_lead';
  v_used := greatest(v_leads, v_scans);
  return jsonb_build_object(
    'status', case when v_used >= c_trial then 'trial_over' else 'trial' end,
    'paid', false, 'unlimited', false,
    'cards_used', v_used, 'cards_allowed', c_trial,
    'period_end', null, 'cycle', null, 'play_state', null,
    'seats', v_org.seats_included + v_org.seats_purchased);
end;
$$;
-- Takes any organisation id, so it must never be callable by a signed-in user:
-- they would read another company's usage. my_entitlement() is their door.
revoke execute on function public.org_entitlement(uuid) from public, anon, authenticated;
grant execute on function public.org_entitlement(uuid) to service_role;

create or replace function public.my_entitlement()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.org_entitlement(public.current_organization_id());
$$;
revoke execute on function public.my_entitlement() from public, anon;
grant execute on function public.my_entitlement() to authenticated;

comment on function public.my_entitlement() is
  'The caller''s plan: {status: pro|trial|trial_over|limit_reached, paid, unlimited, cards_used, cards_allowed, period_end, cycle, play_state, seats}. Read by hooks/useEntitlement.ts.';

-- Features are open on Pro, at the limit (still a paying customer) and during
-- the trial. Same OID as before (create or replace), so events_admin_insert and
-- can_use_ai() keep pointing at it.
create or replace function public.is_pro_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (public.my_entitlement() ->> 'status') in ('pro', 'limit_reached', 'trial'),
    false);
$$;

-- Now only the microphone's pre-check (lib/api/voiceNotes.ts). The old "three
-- free voice notes" clause is gone with the old Free plan.
create or replace function public.can_use_ai()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_pro_user();
$$;

-- A recording that reached the device is never refused on upload. Transcribing
-- it is what costs money, and transcribe-voice-note asks ai_allowance() first.
alter policy "voice_notes_insert" on public.voice_notes
with check (
  recorded_by = auth.uid()
  and exists (
    select 1 from public.leads l
     where l.id = voice_notes.lead_id
       and l.organization_id = public.current_organization_id()
  )
);

-- Asked by the AI Edge Functions, through the caller's own token, before they
-- spend money. Read-only: the function records the use with the service role
-- only once the provider has answered, so a failed call costs the customer
-- nothing.
create or replace function public.ai_allowance(p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c_profile_scans constant int := 5;  -- own-card reads per person per 30 days
  v_org     uuid := public.current_organization_id();
  v_ent     jsonb;
  v_status  text;
  v_recent  int;
begin
  if v_org is null then
    return jsonb_build_object('allowed', false, 'reason', 'not_signed_in');
  end if;

  if p_kind = 'card_scan_profile' then
    -- Reading your own card for your digital business card is not a lead and
    -- is free on every plan, but capped so it is not a back door.
    select count(*) into v_recent from public.ai_usage
     where profile_id = auth.uid() and kind = 'card_scan_profile'
       and created_at > now() - interval '30 days';
    return jsonb_build_object(
      'allowed', v_recent < c_profile_scans,
      'reason', case when v_recent < c_profile_scans then null else 'profile_limit' end,
      'organization_id', v_org, 'profile_id', auth.uid());
  end if;

  v_ent := public.org_entitlement(v_org);
  v_status := v_ent ->> 'status';

  if p_kind = 'card_scan_lead' then
    return jsonb_build_object(
      'allowed', v_status in ('pro', 'trial'),
      'reason', case when v_status in ('pro', 'trial') then null else v_status end,
      'organization_id', v_org, 'profile_id', auth.uid());
  end if;

  if p_kind in ('transcription', 'company_summary') then
    return jsonb_build_object(
      'allowed', v_status in ('pro', 'limit_reached', 'trial'),
      'reason', case when v_status in ('pro', 'limit_reached', 'trial') then null else v_status end,
      'organization_id', v_org, 'profile_id', auth.uid());
  end if;

  return jsonb_build_object('allowed', false, 'reason', 'unknown_kind');
end;
$$;
revoke execute on function public.ai_allowance(text) from public, anon;
grant execute on function public.ai_allowance(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Writing a Play purchase (service role only — the Edge Functions)
-- ---------------------------------------------------------------------------

-- The organisation's plan columns, recomputed from ALL of its Play rows. Never
-- written from a single token: notifications arrive in any order, and a late
-- "expired" for the plan a team-size change replaced must not switch off the
-- plan that replaced it.
create or replace function public.sync_org_plan(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub      public.subscriptions;
  v_included int;
begin
  select seats_included into v_included from public.organizations where id = p_org;
  v_sub := public.entitled_play_subscription(p_org);

  if v_sub.id is not null then
    update public.organizations
       set plan_tier = 'pro',
           seats_purchased = greatest(v_sub.seats - v_included, 0),
           plan_expires_at = v_sub.current_period_end,
           updated_at = now()
     where id = p_org;
  else
    -- Members and invites stay; the seat trigger only stops NEW invites. The
    -- organisation shows as over its seats until it buys again.
    update public.organizations
       set plan_tier = 'free',
           seats_purchased = 0,
           plan_expires_at = (select max(current_period_end) from public.subscriptions
                               where organization_id = p_org and provider = 'google_play'),
           updated_at = now()
     where id = p_org;
  end if;
end;
$$;
revoke execute on function public.sync_org_plan(uuid) from public, anon, authenticated;
grant execute on function public.sync_org_plan(uuid) to service_role;

create or replace function public.record_play_subscription(
  p_org            uuid,
  p_token          text,
  p_product_id     text,
  p_base_plan_id   text,
  p_play_state     text,
  p_seats          int,
  p_cycle          text,
  p_period_start   timestamptz,
  p_period_end     timestamptz,
  p_amount_paisa   bigint,
  p_currency       text,
  p_auto_renewing  boolean,
  p_linked_token   text,
  p_order_id       text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner  uuid;
  v_sub_id uuid;
  v_status public.subscription_status;
begin
  -- A token already bound to another organisation is never moved.
  select organization_id into v_owner
    from public.subscriptions
   where provider = 'google_play' and provider_subscription_id = p_token;
  if v_owner is not null and v_owner <> p_org then
    raise exception 'purchase token belongs to another organisation' using errcode = '42501';
  end if;

  v_status := case p_play_state
    when 'SUBSCRIPTION_STATE_ACTIVE' then 'active'
    when 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' then 'past_due'
    when 'SUBSCRIPTION_STATE_ON_HOLD' then 'past_due'
    when 'SUBSCRIPTION_STATE_PENDING' then 'incomplete'
    else 'canceled'
  end::public.subscription_status;

  insert into public.subscriptions (
    organization_id, plan, status, billing_cycle, seats, amount_paisa, currency,
    provider, provider_subscription_id, current_period_start, current_period_end,
    cancel_at_period_end, product_id, base_plan_id, play_state, linked_purchase_token)
  values (
    p_org, 'pro', v_status, p_cycle::public.billing_cycle, p_seats, coalesce(p_amount_paisa, 0),
    coalesce(p_currency, 'INR'), 'google_play', p_token, p_period_start, p_period_end,
    not coalesce(p_auto_renewing, true), p_product_id, p_base_plan_id, p_play_state, p_linked_token)
  on conflict (provider, provider_subscription_id) do update set
    status = excluded.status,
    billing_cycle = excluded.billing_cycle,
    seats = excluded.seats,
    amount_paisa = excluded.amount_paisa,
    currency = excluded.currency,
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end,
    product_id = excluded.product_id,
    base_plan_id = excluded.base_plan_id,
    play_state = excluded.play_state,
    linked_purchase_token = excluded.linked_purchase_token,
    updated_at = now()
  returning id into v_sub_id;

  -- The plan this purchase replaced (team-size change, re-signup) stops
  -- counting, whatever state a late notification later reports for it.
  if p_linked_token is not null then
    update public.subscriptions
       set replaced = true, updated_at = now()
     where provider = 'google_play'
       and provider_subscription_id = p_linked_token
       and organization_id = p_org;
  end if;

  -- One payments row per Google order (a renewal is a new order id).
  if p_order_id is not null and not exists (
    select 1 from public.payments where provider_payment_id = p_order_id
  ) then
    insert into public.payments (organization_id, subscription_id, amount_paisa, currency, status, provider_payment_id)
    values (p_org, v_sub_id, coalesce(p_amount_paisa, 0), coalesce(p_currency, 'INR'), 'success', p_order_id);
  end if;

  perform public.sync_org_plan(p_org);
  return public.org_entitlement(p_org);
end;
$$;
revoke execute on function public.record_play_subscription(uuid, text, text, text, text, int, text, timestamptz, timestamptz, bigint, text, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.record_play_subscription(uuid, text, text, text, text, int, text, timestamptz, timestamptz, bigint, text, boolean, text, text)
  to service_role;

-- Which organisation owns a token, for the Edge Functions' fallback when a
-- purchase carries no account id (a resubscribe from the Play Store itself).
create or replace function public.play_token_owner(p_token text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select organization_id from public.subscriptions
   where provider = 'google_play' and provider_subscription_id = p_token;
$$;
revoke execute on function public.play_token_owner(text) from public, anon, authenticated;
grant execute on function public.play_token_owner(text) to service_role;
