import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { Typography } from '../../../components/ui/Typography';
import { SheetShell } from '../../../components/app/SheetShell';
import { CheckIcon } from '../../../components/ui/icons';
import { useSessionStore } from '../../../stores/useSessionStore';
import { refreshEntitlement, useEntitlement } from '../../../hooks/useEntitlement';
import { restorePurchases, usePurchaseFlowStore } from '../../../hooks/usePlayPurchases';
import {
  TEAM_SIZES,
  basePlanId,
  billingAvailable,
  heldPurchases,
  loadOffers,
  openManageSubscription,
  startPurchase,
  type Cycle,
  type HeldPurchase,
  type PlanOffer,
  type TeamSize,
} from '../../../lib/billing';
import { describePlan, formatCount } from '../../../lib/planText';
import { TrialBar } from '../../../components/app/TrialBar';
import { proFeature } from '../../../lib/plan';

/** Per user. The server's numbers (org_entitlement); shown so the choice is concrete. */
const LEADS_PER_USER: Record<Cycle, number> = { yearly: 2500, monthly: 400 };

/**
 * The plans screen. Every lock in the app opens it, named for the feature that
 * was tapped.
 *
 * Only an admin, on the Android app, buys — through Google Play, whose sheet
 * takes the money. This screen never says a purchase worked: it waits for the
 * server (play-verify, which asks Google) and moves to the confirmation only
 * then. Prices are Google's own strings for this account, GST included, so the
 * figure here is the figure charged.
 */
export default function PlansScreen() {
  const { feature } = useLocalSearchParams<{ feature?: string }>();
  const featureCopy = proFeature(feature);

  const user = useSessionStore((s) => s.user);
  const isAdmin = user?.role === 'admin';
  const { entitlement } = useEntitlement();

  const phase = usePurchaseFlowStore((s) => s.phase);
  const flowMessage = usePurchaseFlowStore((s) => s.message);

  const [available, setAvailable] = useState<boolean | null>(null);
  const [offers, setOffers] = useState<PlanOffer[]>([]);
  const [held, setHeld] = useState<HeldPurchase[]>([]);
  const [cycle, setCycle] = useState<Cycle>('yearly');
  const [seats, setSeats] = useState<TeamSize>(1);
  const [restoring, setRestoring] = useState(false);

  // Fresh plan every time the screen opens, and a clean slate for the flow.
  useEffect(() => {
    void refreshEntitlement();
    usePurchaseFlowStore.getState().set('idle');
  }, []);

  useEffect(() => {
    if (!isAdmin || Platform.OS !== 'android') {
      setAvailable(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const ok = await billingAvailable();
      if (cancelled) return;
      setAvailable(ok);
      if (!ok) return;
      try {
        const [loaded, owned] = await Promise.all([loadOffers(), heldPurchases()]);
        if (cancelled) return;
        setOffers(loaded);
        setHeld(owned);
      } catch (err) {
        if (__DEV__) console.warn('[plans] load', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  // Start the pickers on the plan the organisation already has.
  useEffect(() => {
    if (!entitlement?.paid || entitlement.unlimited) return;
    if (entitlement.cycle) setCycle(entitlement.cycle === 'monthly' ? 'monthly' : 'yearly');
    if ((TEAM_SIZES as readonly number[]).includes(entitlement.seats)) setSeats(entitlement.seats as TeamSize);
  }, [entitlement?.paid, entitlement?.unlimited, entitlement?.cycle, entitlement?.seats]);

  // Only a purchase (or restore) started from THIS screen moves on to the
  // confirmation. A background confirmation that finished earlier — a pending
  // UPI payment completing at launch — must not hijack the screen when it is
  // next opened.
  const startedHere = useRef(false);
  useEffect(() => {
    if (phase === 'done' && startedHere.current) {
      startedHere.current = false;
      usePurchaseFlowStore.getState().set('idle');
      router.replace('/(app)/payment/success');
    }
  }, [phase]);

  const offer = useMemo(
    () => offers.find((o) => o.basePlanId === basePlanId(cycle, seats)) ?? null,
    [offers, cycle, seats]
  );

  // A Play plan this Google account holds can be resized from here. One held
  // by a colleague's Google account cannot: Google only lets the buyer change it.
  const paidOnPlay = Boolean(entitlement?.paid && !entitlement.unlimited);
  const heldHere = held[0] ?? null;
  const currentPlanId =
    heldHere?.basePlanId ??
    (paidOnPlay && entitlement?.cycle ? basePlanId(entitlement.cycle === 'monthly' ? 'monthly' : 'yearly', entitlement.seats as TeamSize) : null);
  const choosingCurrent = paidOnPlay && currentPlanId === basePlanId(cycle, seats);
  const heldElsewhere = paidOnPlay && !heldHere;

  const busy = phase === 'buying' || phase === 'verifying';

  const buy = async () => {
    if (!offer || !user || busy) return;
    startedHere.current = true;
    usePurchaseFlowStore.getState().set('buying');
    try {
      await startPurchase({
        offer,
        organizationId: user.organizationId,
        replacing:
          paidOnPlay && heldHere
            ? { purchaseToken: heldHere.purchaseToken, growing: seats > (entitlement?.seats ?? 0) }
            : undefined,
      });
      // The outcome arrives through usePlayPurchases' listener.
    } catch (err) {
      usePurchaseFlowStore
        .getState()
        .set('failed', err instanceof Error ? err.message : "The purchase didn't go through. No money was taken.");
    }
  };

  const restore = async () => {
    startedHere.current = true;
    setRestoring(true);
    try {
      const found = await restorePurchases();
      if (found === 0) {
        usePurchaseFlowStore.getState().set('failed', 'No Yieldd plan was found on the Google account on this phone.');
      }
    } finally {
      setRestoring(false);
    }
  };

  const description = entitlement ? describePlan(entitlement) : null;

  const buttonLabel = paidOnPlay
    ? choosingCurrent
      ? 'This is your current plan'
      : `Change to ${seats} ${seats === 1 ? 'user' : 'users'}`
    : 'Subscribe';
  const buttonDisabled = busy || !offer || choosingCurrent || heldElsewhere;

  return (
    <SheetShell>
      <Typography className="text-[21px] font-extrabold text-navy tracking-[-0.01em]" style={{ lineHeight: 27 }}>
        {featureCopy ? `${featureCopy.title} needs a plan` : 'Yieldd plans'}
      </Typography>
      {featureCopy ? (
        <Typography className="text-[13.5px] text-slate mt-2" style={{ lineHeight: 20 }}>
          {featureCopy.what}
        </Typography>
      ) : null}

      {description ? (
        <View
          className={`rounded-2xl px-4 py-[14px] mt-4 border ${
            description.attention ? 'bg-gold/[0.10] border-gold/[0.45]' : 'bg-section border-hairline'
          }`}
        >
          <Typography className="text-[13.5px] font-bold text-navy">{description.title}</Typography>
          {/* fontSize in `style` with its line height, for the reason given on
              the Settings plan card: the class alone loses to Typography's 14.5. */}
          <Typography className="text-slate mt-[3px]" style={{ fontSize: 12.5, lineHeight: 18 }}>
            {description.detail}
          </Typography>
          {description.trialUsed !== undefined ? (
            <View className="mt-[10px]">
              <TrialBar used={description.trialUsed} tone="onLight" />
            </View>
          ) : null}
        </View>
      ) : null}

      {entitlement?.unlimited ? (
        <Typography className="text-[13px] text-slate mt-5" style={{ lineHeight: 19 }}>
          Your plan was set up by Yieldd directly, so there is nothing to buy here. Write to care@yieldd.co to change it.
        </Typography>
      ) : !isAdmin ? (
        <Typography className="text-[13px] text-slate mt-5" style={{ lineHeight: 19 }}>
          Only an admin of your organisation can buy or change the plan. Ask your admin to open Settings › Plan &amp;
          billing in their Yieldd app.
        </Typography>
      ) : available === null ? (
        <View className="items-center py-8">
          <ActivityIndicator color="#0B132B" />
        </View>
      ) : !available ? (
        <Typography className="text-[13px] text-slate mt-5" style={{ lineHeight: 19 }}>
          Plans are bought in the Yieldd app for Android, through Google Play. Open Yieldd on an Android phone, go to
          Settings › Plan &amp; billing, and choose your plan there.
        </Typography>
      ) : (
        <>
          <Typography className="text-[11.5px] font-bold text-slate uppercase mt-6" style={{ letterSpacing: 0.6 }}>
            Billing
          </Typography>
          <View className="flex-row gap-2 mt-2">
            {(['yearly', 'monthly'] as const).map((c) => (
              <Pressable
                key={c}
                onPress={() => setCycle(c)}
                className={`flex-1 h-[44px] rounded-xl items-center justify-center border ${
                  cycle === c ? 'bg-navy border-navy' : 'bg-white border-hairline'
                }`}
              >
                <Typography className={`text-[13.5px] font-bold ${cycle === c ? 'text-white' : 'text-navy'}`}>
                  {c === 'yearly' ? 'Yearly' : 'Monthly'}
                </Typography>
              </Pressable>
            ))}
          </View>

          <Typography className="text-[11.5px] font-bold text-slate uppercase mt-5" style={{ letterSpacing: 0.6 }}>
            Users
          </Typography>
          <View className="flex-row gap-2 mt-2">
            {TEAM_SIZES.map((n) => (
              <Pressable
                key={n}
                onPress={() => setSeats(n)}
                className={`flex-1 h-[44px] rounded-xl items-center justify-center border ${
                  seats === n ? 'bg-navy border-navy' : 'bg-white border-hairline'
                }`}
              >
                <Typography className={`text-[14px] font-bold ${seats === n ? 'text-white' : 'text-navy'}`}>{n}</Typography>
              </Pressable>
            ))}
          </View>

          <View className="gap-[9px] mt-5">
            {[
              `Every feature, for ${seats} ${seats === 1 ? 'user' : 'users'}`,
              `Up to ${formatCount(LEADS_PER_USER[cycle] * seats)} leads a ${cycle === 'yearly' ? 'year' : 'month'}`,
              'Card reading, voice notes, follow-ups and event ROI',
            ].map((line) => (
              <View key={line} className="flex-row items-center gap-[10px]">
                <CheckIcon size={16} color="#F4B000" strokeWidth={2.25} />
                <Typography className="text-[13px] font-semibold text-navy flex-1">{line}</Typography>
              </View>
            ))}
          </View>

          <View className="bg-section rounded-2xl px-[18px] py-4 mt-5">
            {offer ? (
              <>
                <Typography className="text-[22px] font-extrabold text-navy tracking-[-0.01em]">
                  {offer.displayPrice}
                  <Typography className="text-[13px] font-semibold text-slate">
                    {cycle === 'yearly' ? ' / year' : ' / month'}
                  </Typography>
                </Typography>
                <Typography className="text-[12px] text-slate mt-[2px]">Includes GST · charged by Google Play</Typography>
              </>
            ) : (
              <Typography className="text-[13px] text-slate" style={{ lineHeight: 19 }}>
                This plan isn&apos;t on sale yet. Please try again a little later.
              </Typography>
            )}
          </View>

          {heldElsewhere ? (
            <Typography className="text-[12.5px] text-slate mt-3" style={{ lineHeight: 18 }}>
              Your plan was bought with a different Google account. Change it from the phone it was bought on, or
              manage it in Google Play.
            </Typography>
          ) : null}

          <Pressable
            onPress={buy}
            disabled={buttonDisabled}
            className={`h-[54px] rounded-md bg-gold items-center justify-center mt-5 ${buttonDisabled ? 'opacity-50' : ''}`}
          >
            {busy ? (
              <ActivityIndicator color="#0B132B" />
            ) : (
              <Typography className="text-[15px] font-bold text-navy">{buttonLabel}</Typography>
            )}
          </Pressable>

          {phase === 'pending' || phase === 'failed' ? (
            <Typography className="text-[12.5px] text-navy text-center mt-3" style={{ lineHeight: 18 }}>
              {flowMessage}
            </Typography>
          ) : null}

          <Typography className="text-[11.5px] text-slate text-center mt-3" style={{ lineHeight: 17 }}>
            Renews automatically every {cycle === 'yearly' ? 'year' : 'month'} until you cancel. Cancel any time in the
            Play Store under Payments &amp; subscriptions. A renewal above ₹15,000 may need your approval.
          </Typography>

          <View className="flex-row justify-center gap-5 mt-4">
            <Pressable onPress={restore} disabled={restoring}>
              <Typography className="text-[12.5px] font-bold text-slate">
                {restoring ? 'Checking…' : 'Restore purchase'}
              </Typography>
            </Pressable>
            {paidOnPlay ? (
              <Pressable onPress={() => void openManageSubscription()}>
                <Typography className="text-[12.5px] font-bold text-slate">Manage in Google Play</Typography>
              </Pressable>
            ) : null}
          </View>

          <Pressable onPress={() => void Linking.openURL('mailto:care@yieldd.co?subject=Yieldd%20for%20more%20than%2010%20users')}>
            <Typography className="text-[12px] text-slate text-center mt-4">
              More than 10 users? <Typography className="text-[12px] font-bold text-navy">Ask us for a quote</Typography>
            </Typography>
          </Pressable>
        </>
      )}

      <Pressable onPress={() => router.back()} className="items-center mt-5">
        <Typography className="text-[13px] font-bold text-slate">Not now</Typography>
      </Pressable>
    </SheetShell>
  );
}
