import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router } from 'expo-router';

import { Typography } from '../../../../components/ui/Typography';
import { Button } from '../../../../components/ui/Button';
import { NavyGlowBackdrop } from '../../../../components/app/NavyGlowBackdrop';
import { CheckIcon, WifiIcon } from '../../../../components/ui/icons';
import {
  COST_KEYS,
  draftTotalCost,
  formatDateRange,
  useEventDraftStore,
} from '../../../../stores/useEventDraftStore';
import { useEvent } from '../../../../hooks/useEvents';
import { fetchEventInvites } from '../../../../lib/api/invites';
import { homeRoute } from '../../../../lib/auth/nextRoute';

export default function EventSetupCompleteScreen() {
  // Read one field at a time rather than deriving inside a selector — a
  // selector that builds a new array or object returns a fresh reference on
  // every render and loops.
  const draftName = useEventDraftStore((s) => s.name);
  const draftCity = useEventDraftStore((s) => s.city);
  const startDate = useEventDraftStore((s) => s.startDate);
  const endDate = useEventDraftStore((s) => s.endDate);
  const costs = useEventDraftStore((s) => s.costs);
  const invitedReps = useEventDraftStore((s) => s.invitedReps);
  const eventId = useEventDraftStore((s) => s.eventId);

  // The saved row is the truth; the draft is the fallback for the moment
  // before it arrives, and for a wizard that never reached the database.
  const { data: saved } = useEvent(eventId ?? undefined);

  const [inviteCount, setInviteCount] = useState<number | null>(null);
  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    fetchEventInvites(eventId)
      .then((rows) => {
        if (!cancelled) setInviteCount(rows.filter((i) => i.status !== 'revoked').length);
      })
      .catch(() => {
        /* Falls back to what the wizard recorded. */
      });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  const name = saved?.name || draftName;
  const city = saved?.city || draftCity;
  const totalCost = saved ? saved.totalCost : draftTotalCost(costs);
  /**
   * Whether a cost was RECORDED, which the total cannot answer: `totalCost` is
   * the generated column and reads 0 both for a show nobody costed and for one
   * costed at zero on every line. A skipped step shows a dash; a deliberate zero
   * shows ₹0, because that is a real answer the person gave.
   */
  const costRecorded = saved
    ? saved.isPriced
    : COST_KEYS.some((key) => costs[key] != null);
  const dates = saved
    ? formatDateRange(saved.startDate, saved.endDate)
    : formatDateRange(startDate, endDate);
  const repCount = inviteCount ?? invitedReps.length;

  // Every row shows what was actually submitted (PENDING.md #3). A step that
  // was skipped says so plainly rather than borrowing an example value —
  // "₹0" would read as a real answer, and "not added yet" is the truth.
  const summary = [
    { label: 'EVENT', value: [name, city].filter(Boolean).join(' · ') || 'Not named yet' },
    { label: 'DATES', value: dates || 'Not set' },
    {
      label: 'TEAM',
      value:
        repCount === 0
          ? 'No reps invited yet'
          : `${repCount} rep${repCount === 1 ? '' : 's'} invited`,
    },
    {
      label: 'EVENT COST',
      value: costRecorded ? `₹${totalCost.toLocaleString('en-IN')}` : '-',
    },
  ];

  const goHome = () => {
    // The draft has served its purpose. Leaving it behind would pre-fill the
    // next event with this one's answers.
    useEventDraftStore.getState().reset();
    router.replace(homeRoute());
  };

  return (
    <SafeAreaView className="flex-1 bg-navy" edges={['top', 'bottom']}>
      <StatusBar style="light" />
      <NavyGlowBackdrop />
      {/* pt was 76, and with the row text drawn at Typography's 14.5px instead
          of 12.5 the summary card ran under the fixed buttons and looked cut
          through the EVENT COST row. Less air on top, sizes through style. */}
      <ScrollView contentContainerClassName="items-center px-8 pt-10 pb-4" showsVerticalScrollIndicator={false}>
        <View className="w-[76px] h-[76px] rounded-full bg-gold items-center justify-center">
          <CheckIcon />
        </View>
        <Typography className="mt-6 text-[25px] font-extrabold tracking-[-0.01em] text-white text-center leading-[1.28]">
          {name ? `You're set up for\n${name}` : "You're all set up"}
        </Typography>
        <Typography className="mt-[10px] text-[14px] text-white/[0.62] text-center leading-[1.5] max-w-[270px]">
          Your team can start scanning the moment they sign in. Nothing here needs a network.
        </Typography>

        <View className="w-full bg-white/[0.05] border border-white/[0.12] rounded-lg mt-8 overflow-hidden">
          {summary.map((row, i) => (
            <View
              key={row.label}
              className={`flex-row items-center justify-between gap-4 px-[18px] py-[14px] ${
                i < summary.length - 1 ? 'border-b border-white/[0.08]' : ''
              }`}
            >
              <Typography className="text-white/[0.55]" style={{ fontSize: 12, lineHeight: 16 }}>
                {row.label}
              </Typography>
              <Typography className="font-bold text-white flex-1 text-right" style={{ fontSize: 13.5, lineHeight: 18 }}>
                {row.value}
              </Typography>
            </View>
          ))}
        </View>

        <View className="flex-row items-center gap-2 mt-5">
          <WifiIcon size={14} color="#F4B000" />
          <Typography className="font-semibold text-gold" style={{ fontSize: 12.5, lineHeight: 17 }}>
            Works fully offline from here on
          </Typography>
        </View>
      </ScrollView>

      <View className="items-center gap-[14px] px-8 pb-8 pt-4">
        <Button label="Go to home" shape="pill" onPress={goHome} className="w-full" />
        {/*
          `?eventId=` is what makes this NOT the wizard, and it is load-bearing.

          invite.tsx reads that param as `editingOne`, which sets `standalone`,
          which decides what its button does: Done goes back here, where a
          Continue would push on to /fields and march the person through cost,
          custom fields and templates a second time. Without the param the
          event is finished and set up, and tapping "Invite more reps" restarted
          the setup wizard from the middle. Reported 2026-09-14.

          It also attaches the invite to THIS event by id rather than to
          whatever the draft store still happens to be holding, which is the
          case invite.tsx's own header describes.
        */}
        <Pressable
          onPress={() =>
            router.push(
              eventId
                ? `/(app)/events/new/invite?eventId=${eventId}`
                : '/(app)/events/new/invite'
            )
          }
        >
          <Typography className="text-[13px] font-semibold text-white/[0.75]">Invite more reps</Typography>
        </Pressable>
        <Pressable onPress={() => router.push('/(app)/events/new')}>
          <Typography className="text-[13px] font-semibold text-white/[0.75]">Edit event details</Typography>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
