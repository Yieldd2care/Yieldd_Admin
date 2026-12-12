-- Google Play billing sells monthly plans as well as yearly ones (pricing
-- settled 2026-12-12). billing_cycle only knew 'annual' and 'single_event'.
--
-- Its own migration, pushed before the next one: Postgres refuses to use an
-- enum value inside the transaction that added it (SQLSTATE 55P04), and
-- 20261212110000_play_billing_entitlement.sql writes 'monthly' rows.
alter type public.billing_cycle add value if not exists 'monthly';
