import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { router } from 'expo-router';

import { Typography } from '../../../components/ui/Typography';
import { RadialGlow } from '../../../components/ui/RadialGlow';
import { CheckIcon } from '../../../components/ui/icons';
import { useEntitlement } from '../../../hooks/useEntitlement';
import { formatCount, formatPlanDate } from '../../../lib/planText';

/**
 * Shown only after the server has confirmed the purchase with Google
 * (play-verify), never on the device's own say-so. Every figure on it is the
 * organisation's plan as the server now reports it.
 */
export default function PaymentSuccessScreen() {
  const { entitlement } = useEntitlement();

  const seats = entitlement?.seats ?? 1;
  const period = entitlement?.cycle === 'monthly' ? 'month' : 'year';
  const renews = formatPlanDate(entitlement?.periodEnd ?? null);

  const lines = [
    `${seats} ${seats === 1 ? 'user' : 'users'} on the plan`,
    entitlement?.cardsAllowed ? `Up to ${formatCount(entitlement.cardsAllowed)} leads a ${period}` : null,
    'Card reading, voice notes, follow-ups and event ROI',
    seats > 1 ? 'Invite your team from Settings › Team' : null,
  ].filter((line): line is string => Boolean(line));

  return (
    <SafeAreaView className="flex-1 bg-navy" edges={['top', 'bottom']}>
      <StatusBar style="light" />
      <RadialGlow color="#F4B000" size={480} style={{ top: -200, left: '50%', marginLeft: -240, opacity: 0.6 }} />

      <View className="flex-1 items-center justify-center px-9">
        <View className="w-[84px] h-[84px] rounded-full bg-gold items-center justify-center shadow-[0_16px_36px_rgba(244,176,0,0.38)]">
          <CheckIcon size={34} color="#0B132B" strokeWidth={2.5} />
        </View>
        <Typography className="text-[27px] font-extrabold text-white text-center mt-[26px]">You&apos;re on Pro</Typography>
        {renews ? (
          <Typography className="text-[14px] text-white/[0.60] font-medium mt-2">
            Renews {renews}
          </Typography>
        ) : null}

        <View className="w-full bg-white/[0.06] border border-white/[0.10] rounded-2xl px-5 py-[18px] mt-[30px] gap-3">
          {lines.map((line) => (
            <View key={line} className="flex-row items-center gap-[10px]">
              <CheckIcon size={16} color="#F4B000" strokeWidth={2.25} />
              <Typography className="text-[13.5px] font-semibold text-white flex-1">{line}</Typography>
            </View>
          ))}
        </View>

        <Typography className="text-[12px] text-white/[0.45] text-center mt-[22px]" style={{ lineHeight: 18 }}>
          Google Play emails your receipt. For a GST invoice in your company&apos;s name, write to care@yieldd.co.
        </Typography>
      </View>

      <View className="px-8 pb-11">
        <Pressable
          onPress={() => router.replace('/(app)/(tabs)')}
          className="h-14 rounded-full bg-gold items-center justify-center shadow-[0_12px_28px_rgba(244,176,0,0.36)]"
        >
          <Typography className="text-[16px] font-bold text-navy">Back to scanning</Typography>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
